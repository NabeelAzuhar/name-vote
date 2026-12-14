// Game rules, shared by the Node server (server.js) and the Cloudflare Durable Object (worker/room.js).
// A room is a plain JSON object so it can be saved and restored. All functions take `now` (ms) so they are deterministic.
// Every function that can fail returns { status, body }.

export const LIMITS = {
  guests: 500,
  names: 100,
  questions: 30,
  ttlMs: 12 * 60 * 60 * 1000,
};
const CODE_CHARS = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';

// ---------- helpers ----------
const clean = (s, max) => String(s ?? '').replace(/\s+/g, ' ').trim().slice(0, max);

export function randInt(n) {
  const a = new Uint32Array(1);
  const limit = Math.floor(2 ** 32 / n) * n;
  do crypto.getRandomValues(a); while (a[0] >= limit);
  return a[0] % n;
}

export const randHex = (bytes) =>
  [...crypto.getRandomValues(new Uint8Array(bytes))].map((b) => b.toString(16).padStart(2, '0')).join('');

export function newCode() {
  let c = '';
  for (let i = 0; i < 5; i++) c += CODE_CHARS[randInt(CODE_CHARS.length)];
  return c;
}

export function safeEqual(a, b) {
  a = String(a);
  b = String(b);
  if (a.length !== b.length) return false;
  let d = 0;
  for (let i = 0; i < a.length; i++) d |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return d === 0;
}

export function cleanNames(list) {
  const seen = new Set();
  const out = [];
  for (const raw of Array.isArray(list) ? list : []) {
    const n = clean(raw, 40);
    if (n && !seen.has(n.toLowerCase())) {
      seen.add(n.toLowerCase());
      out.push(n);
    }
  }
  return out.slice(0, LIMITS.names);
}

export function cleanQuestion(q) {
  const seconds = Math.round(Number(q && q.seconds));
  return {
    text: clean(q && q.text, 140) || 'Which name is best?',
    seconds: Number.isFinite(seconds) ? Math.min(600, Math.max(5, seconds)) : 30,
  };
}

const fail = (status, error) => ({ status, body: { error } });
const ok = (extra = {}) => ({ status: 200, body: { ok: true, ...extra } });

// ---------- rooms ----------
export function createRoomState(code, names, questions, now) {
  const room = {
    code,
    hostToken: randHex(18),
    names: cleanNames(names),
    questions: (Array.isArray(questions) ? questions : []).slice(0, LIMITS.questions).map(cleanQuestion),
    phase: 'lobby', // lobby | voting | results | finished
    qIndex: -1,
    endsAt: 0,
    votes: [], // per question: { guestId: nameIndex }
    history: [], // closed questions: { text, top, podium, total }
    guests: {}, // guestId -> { nick, avatar, n }
    guestSeq: 0,
    kicked: {}, // guestIds removed by the organiser
    locked: false, // organiser can stop new players joining (stops vote stuffing by outsiders)
    version: 1,
    created: now,
  };
  if (!room.questions.length) room.questions.push(cleanQuestion({}));
  return room;
}

export const isExpired = (room, now) => now - room.created > LIMITS.ttlMs;

export const wasKicked = (room, guestId) => !!room.kicked && Object.hasOwn(room.kicked, guestId);

export function authRole(room, token, guestId) {
  if (token && safeEqual(token, room.hostToken)) return 'host';
  if (guestId && Object.hasOwn(room.guests, guestId)) return 'guest';
  return null;
}

// Dense ranking (1, 1, 2): tied names share a podium place. Only names with votes are listed.
export function ranking(room, qi) {
  const counts = new Array(room.names.length).fill(0);
  for (const idx of Object.values(room.votes[qi])) counts[idx]++;
  const sorted = counts
    .map((votes, i) => ({ name: room.names[i], votes }))
    .filter((r) => r.votes > 0)
    .sort((a, b) => b.votes - a.votes || a.name.localeCompare(b.name));
  let rank = 0;
  return sorted.map((r, i) => {
    if (i === 0 || r.votes !== sorted[i - 1].votes) rank++;
    return { ...r, rank };
  });
}

const podiumOf = (rk) => [1, 2, 3].map((p) => rk.filter((r) => r.rank === p));

function openQuestion(room, i, now) {
  room.qIndex = i;
  room.phase = 'voting';
  room.votes[i] = {};
  room.endsAt = now + room.questions[i].seconds * 1000;
}

// Safe to call more than once: only acts while a question is open.
export function closeQuestion(room) {
  if (room.phase !== 'voting') return false;
  const i = room.qIndex;
  const rk = ranking(room, i);
  room.history.push({
    text: room.questions[i].text,
    top: rk.slice(0, 5),
    podium: podiumOf(rk),
    total: Object.keys(room.votes[i]).length,
  });
  room.phase = 'results';
  room.version++;
  return true;
}

// What a given viewer is allowed to see.
export function stateFor(room, role, guestId, now) {
  const inGame = room.phase === 'voting' || room.phase === 'results';
  const s = {
    code: room.code,
    role,
    phase: room.phase,
    now,
    endsAt: room.endsAt,
    qIndex: room.qIndex,
    qCount: room.questions.length,
    guestCount: Object.keys(room.guests).length,
    locked: room.locked,
    history: room.phase === 'finished' ? room.history : undefined,
    version: room.version,
  };
  if (inGame) {
    s.question = room.questions[room.qIndex];
    s.names = room.names;
    const rk = ranking(room, room.qIndex);
    s.top = rk.slice(0, 5);
    s.podium = podiumOf(rk);
    s.total = Object.keys(room.votes[room.qIndex]).length;
    if (role === 'guest') {
      const v = room.votes[room.qIndex][guestId];
      s.myVote = v === undefined ? null : v;
    }
  }
  if (role === 'host') {
    s.names = room.names;
    s.questions = room.questions;
  } else if (role === 'guest') {
    const me = room.guests[guestId];
    s.nickname = me.nick;
    s.avatar = me.avatar;
  }
  if (room.phase === 'lobby') {
    s.guests = Object.values(room.guests).map((g) => ({ id: g.n, nick: g.nick, avatar: g.avatar }));
  }
  return s;
}

// ---------- actions ----------
export function join(room, b) {
  if (room.locked) return fail(403, 'This game is not accepting new players.');
  if (Object.keys(room.guests).length >= LIMITS.guests) return fail(400, 'This room is full.');
  const nick = clean(b.nickname, 20);
  if (!nick) return fail(400, 'Enter a nickname.');
  const guestId = randHex(12);
  const avatar = Number.isInteger(b.avatar) && b.avatar >= 0 && b.avatar < 2 ** 31 ? b.avatar : randInt(2 ** 31);
  room.guests[guestId] = { nick, avatar, n: ++room.guestSeq };
  room.version++;
  return ok({ guestId, nickname: nick, avatar });
}

export function vote(room, b, now) {
  if (!Object.hasOwn(room.guests, b.guestId)) return fail(403, 'Join the room first.');
  if (room.phase !== 'voting' || now >= room.endsAt) return fail(400, 'Voting is closed.');
  if (!Number.isInteger(b.index) || b.index < 0 || b.index >= room.names.length) return fail(400, 'Unknown name.');
  room.votes[room.qIndex][b.guestId] = b.index;
  room.version++;
  return ok();
}

export function hostAction(room, b, now) {
  if (!safeEqual(b.token || '', room.hostToken)) return fail(403, 'Not the organiser.');
  const lobbyOnly = (what) => (room.phase !== 'lobby' ? fail(400, `${what} are locked once voting starts.`) : null);
  let err;
  switch (b.action) {
    case 'addName': {
      if ((err = lobbyOnly('Names'))) return err;
      const n = clean(b.name, 40);
      if (!n) return fail(400, 'Enter a name.');
      if (room.names.some((x) => x.toLowerCase() === n.toLowerCase())) return fail(400, 'That name is already in the list.');
      if (room.names.length >= LIMITS.names) return fail(400, 'Too many names.');
      room.names.push(n);
      break;
    }
    case 'removeName': {
      if ((err = lobbyOnly('Names'))) return err;
      if (!Number.isInteger(b.index) || !room.names[b.index]) return fail(400, 'Unknown name.');
      room.names.splice(b.index, 1);
      break;
    }
    case 'addQuestion': {
      if ((err = lobbyOnly('Questions'))) return err;
      if (room.questions.length >= LIMITS.questions) return fail(400, 'Too many questions.');
      room.questions.push(cleanQuestion(b));
      break;
    }
    case 'removeQuestion': {
      if ((err = lobbyOnly('Questions'))) return err;
      if (!Number.isInteger(b.index) || !room.questions[b.index]) return fail(400, 'Unknown question.');
      if (room.questions.length === 1) return fail(400, 'Keep at least one question.');
      room.questions.splice(b.index, 1);
      break;
    }
    case 'kick': {
      if (room.phase !== 'lobby') return fail(400, 'Guests can only be removed before the game starts.');
      const gid = Object.keys(room.guests).find((k) => room.guests[k].n === b.id);
      if (!gid) return fail(400, 'That guest has already left.');
      delete room.guests[gid];
      (room.kicked ||= {})[gid] = true;
      break;
    }
    case 'setLocked': {
      room.locked = b.locked === true;
      break;
    }
    case 'moveQuestion': {
      if ((err = lobbyOnly('Questions'))) return err;
      const n = room.questions.length;
      if (![b.from, b.to].every((i) => Number.isInteger(i) && i >= 0 && i < n)) return fail(400, 'Unknown question.');
      room.questions.splice(b.to, 0, room.questions.splice(b.from, 1)[0]);
      break;
    }
    case 'start': {
      if (room.phase !== 'lobby') return fail(400, 'Already started.');
      if (room.names.length < 2) return fail(400, 'Add at least two names first.');
      openQuestion(room, 0, now);
      break;
    }
    case 'end': {
      if (room.phase !== 'voting') return fail(400, 'No question is open.');
      closeQuestion(room);
      return ok();
    }
    case 'next': {
      if (room.phase !== 'results') return fail(400, 'Wait for the question to finish.');
      if (room.qIndex + 1 < room.questions.length) openQuestion(room, room.qIndex + 1, now);
      else room.phase = 'finished';
      break;
    }
    default:
      return fail(400, 'Unknown action.');
  }
  room.version++;
  return ok();
}

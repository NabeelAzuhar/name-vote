'use strict';
// Shared helpers for the host and player pages.

const $ = (sel, el = document) => el.querySelector(sel);

function h(tag, props = {}, ...kids) {
  const e = document.createElement(tag);
  for (const [k, v] of Object.entries(props)) {
    if (k === 'class') e.className = v;
    else if (k.startsWith('on')) e.addEventListener(k.slice(2), v);
    else if (v !== false && v != null) e.setAttribute(k, v === true ? '' : v);
  }
  for (const k of kids.flat()) {
    if (k == null || k === false) continue;
    e.append(k.nodeType ? k : document.createTextNode(String(k)));
  }
  return e;
}

async function api(path, body) {
  let r;
  try {
    r = await fetch(path, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(body || {}),
    });
  } catch (_) {
    throw new Error('Cannot reach the server.');
  }
  const d = await r.json().catch(() => ({}));
  if (!r.ok) throw new Error(d.error || 'Something went wrong.');
  return d;
}

function store(key, value) {
  try {
    if (value === undefined) return localStorage.getItem(key);
    if (value === null) localStorage.removeItem(key);
    else localStorage.setItem(key, value);
  } catch (_) {
    return null;
  }
  return value;
}

let toastTimer;
function toast(msg) {
  document.querySelectorAll('.toast').forEach((t) => t.remove());
  const t = h('div', { class: 'toast', role: 'status' }, msg);
  document.body.append(t);
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => t.remove(), 3000);
}

// ---------- avatars (deterministic from a seed, Jackbox-style) ----------
function rng(seed) {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

const AV_COLORS = ['#FF4DA6', '#8A65BA', '#FFC21A', '#2EC4B6', '#4CC9F0', '#FF7A59', '#9BE15D', '#C77DFF', '#FF8FC0'];
const AV_INK = '#2a1a45';

function avatarSvg(seed) {
  const r = rng(seed);
  const pick = (arr) => arr[Math.floor(r() * arr.length)];
  const col = pick(AV_COLORS);
  const shape = pick(['circle', 'square', 'tall', 'wide']);
  const top = { circle: 20, square: 20, tall: 14, wide: 30 }[shape];
  const bodies = {
    circle: `<circle cx="50" cy="56" r="36" fill="${col}"/>`,
    square: `<rect x="14" y="20" width="72" height="72" rx="24" fill="${col}"/>`,
    tall: `<rect x="20" y="14" width="60" height="80" rx="30" fill="${col}"/>`,
    wide: `<rect x="10" y="30" width="80" height="62" rx="30" fill="${col}"/>`,
  };
  const acc = pick(['none', 'antenna', 'bunny', 'cat', 'horns', 'crown', 'party', 'sprout', 'none']);
  const t = top;
  const behind = {
    antenna: `<line x1="50" y1="${t + 4}" x2="50" y2="${t - 12}" stroke="${AV_INK}" stroke-width="3"/><circle cx="50" cy="${t - 14}" r="5" fill="#FF4DA6"/>`,
    bunny: `<ellipse cx="34" cy="${t - 6}" rx="8" ry="18" fill="${col}"/><ellipse cx="66" cy="${t - 6}" rx="8" ry="18" fill="${col}"/><ellipse cx="34" cy="${t - 4}" rx="4" ry="12" fill="#FFB3D6"/><ellipse cx="66" cy="${t - 4}" rx="4" ry="12" fill="#FFB3D6"/>`,
    cat: `<polygon points="22,${t + 12} 24,${t - 10} 42,${t + 4}" fill="${col}"/><polygon points="78,${t + 12} 76,${t - 10} 58,${t + 4}" fill="${col}"/>`,
    horns: `<path d="M28 ${t + 6} q-8 -10 -2 -18 q4 8 12 10z M72 ${t + 6} q8 -10 2 -18 q-4 8 -12 10z" fill="${AV_INK}"/>`,
  }[acc] || '';
  const front = {
    crown: `<path d="M32 ${t + 4} l0 -14 l9 8 l9 -12 l9 12 l9 -8 l0 14z" fill="#FFC21A" stroke="${AV_INK}" stroke-width="2" stroke-linejoin="round"/>`,
    party: `<path d="M36 ${t + 4} L50 ${t - 22} L64 ${t + 4}z" fill="#FF4DA6" stroke="${AV_INK}" stroke-width="2" stroke-linejoin="round"/><circle cx="50" cy="${t - 24}" r="4" fill="#fff"/>`,
    sprout: `<path d="M50 ${t + 2} q0 -12 -2 -16 M48 ${t - 10} q-12 -4 -14 4 q10 4 14 -4 M48 ${t - 10} q12 -8 14 0 q-10 6 -14 0" fill="#9BE15D" stroke="${AV_INK}" stroke-width="2" stroke-linecap="round"/>`,
  }[acc] || '';

  const eyeKind = pick(['dots', 'googly', 'happy', 'sleepy', 'cyclops', 'wink']);
  const dot = (x) => `<circle cx="${x}" cy="48" r="4.5" fill="${AV_INK}"/>`;
  const googly = (x, rad) => {
    const dx = (r() - 0.5) * rad * 0.7;
    const dy = (r() - 0.5) * rad * 0.7;
    return `<circle cx="${x}" cy="48" r="${rad}" fill="#fff" stroke="${AV_INK}" stroke-width="2"/><circle cx="${x + dx}" cy="${48 + dy}" r="${rad * 0.45}" fill="${AV_INK}"/>`;
  };
  const arc = (x, up) => `<path d="M${x - 6} 50 q6 ${up ? -9 : 7} 12 0" fill="none" stroke="${AV_INK}" stroke-width="3" stroke-linecap="round"/>`;
  const eyes = {
    dots: dot(36) + dot(64),
    googly: googly(36, 9) + googly(64, 9),
    happy: arc(36, true) + arc(64, true),
    sleepy: arc(36, false) + arc(64, false),
    cyclops: googly(50, 14),
    wink: dot(36) + arc(64, true),
  }[eyeKind];

  const brows = r() < 0.3 && eyeKind !== 'cyclops'
    ? `<path d="M28 36 l16 4 M72 36 l-16 4" stroke="${AV_INK}" stroke-width="3" stroke-linecap="round"/>`
    : '';
  const mouthKind = pick(['smile', 'open', 'tongue', 'teeth', 'o', 'meh', 'cat']);
  const mouth = {
    smile: `<path d="M36 66 q14 14 28 0" fill="none" stroke="${AV_INK}" stroke-width="3.5" stroke-linecap="round"/>`,
    open: `<path d="M35 64 q15 24 30 0z" fill="${AV_INK}"/><ellipse cx="50" cy="73" rx="7" ry="4" fill="#FF8FC0"/>`,
    tongue: `<path d="M36 66 q14 12 28 0" fill="none" stroke="${AV_INK}" stroke-width="3.5" stroke-linecap="round"/><path d="M45 73 q5 12 10 0z" fill="#FF4DA6" stroke="${AV_INK}" stroke-width="2"/>`,
    teeth: `<rect x="36" y="64" width="28" height="12" rx="4" fill="#fff" stroke="${AV_INK}" stroke-width="3"/><line x1="50" y1="64" x2="50" y2="76" stroke="${AV_INK}" stroke-width="2"/>`,
    o: `<ellipse cx="50" cy="70" rx="6" ry="7" fill="${AV_INK}"/>`,
    meh: `<line x1="38" y1="70" x2="62" y2="70" stroke="${AV_INK}" stroke-width="3.5" stroke-linecap="round"/>`,
    cat: `<path d="M36 66 q7 9 14 0 q7 9 14 0" fill="none" stroke="${AV_INK}" stroke-width="3.5" stroke-linecap="round"/>`,
  }[mouthKind];
  const cheeks = r() < 0.6
    ? '<circle cx="26" cy="62" r="5" fill="#fff" opacity=".45"/><circle cx="74" cy="62" r="5" fill="#fff" opacity=".45"/>'
    : '';
  return `<svg viewBox="-4 -18 108 118" xmlns="http://www.w3.org/2000/svg" aria-hidden="true">${behind}${bodies[shape]}${cheeks}${brows}${eyes}${mouth}${front}</svg>`;
}

function avatar(seed, cls = '') {
  const el = h('span', { class: `avatar ${cls}`.trim() });
  el.innerHTML = avatarSvg(Number(seed) || 0);
  return el;
}

// Keeps the guest tiles in step with the list: new guests pop in, removed guests disappear,
// and existing tiles are left alone so they do not replay the animation.
// If onKick is given, each tile gets a button to remove that guest.
function renderGuests(grid, guests, tiles, onKick) {
  const ids = new Set((guests || []).map((g) => g.id));
  for (const [id, el] of tiles) {
    if (!ids.has(id)) {
      el.remove();
      tiles.delete(id);
    }
  }
  for (const g of guests || []) {
    if (tiles.has(g.id)) continue;
    const tile = h('div', { class: 'gtile pop' }, avatar(g.avatar), h('span', { class: 'gname' }, g.nick));
    if (onKick) {
      tile.append(h('button', { type: 'button', class: 'kick', 'aria-label': `Remove ${g.nick}`, title: `Remove ${g.nick}`, onclick: () => onKick(g) }, '×'));
    }
    tiles.set(g.id, tile);
    grid.append(tile);
  }
}

// ---------- drag to reorder ----------
// Makes the children of `list` reorderable by dragging their grip (mouse or touch) or by pressing
// the up and down arrow keys on it. Calls onDrop(from, to, viaKeyboard) once per finished move.
// onStart and onEnd let the caller pause re-rendering while a drag is in progress.
function makeSortable(list, { item: itemSel, grip: gripSel, onDrop, onStart, onEnd }) {
  const kids = () => [...list.children];

  list.addEventListener('pointerdown', (e) => {
    const grip = e.target.closest(gripSel);
    const item = grip && grip.closest(itemSel);
    if (!item || item.parentElement !== list || (e.pointerType === 'mouse' && e.button !== 0)) return;
    e.preventDefault();
    const from = kids().indexOf(item);
    let startY = e.clientY;
    item.classList.add('dragging');
    document.body.style.userSelect = 'none';
    onStart && onStart();

    const move = (ev) => {
      item.style.transform = `translateY(${ev.clientY - startY}px)`;
      const r = item.getBoundingClientRect();
      const centre = r.top + r.height / 2;
      for (;;) {
        const before = item.offsetTop;
        const next = item.nextElementSibling;
        const prev = item.previousElementSibling;
        const nr = next && next.getBoundingClientRect();
        const pr = prev && prev.getBoundingClientRect();
        if (next && centre > nr.top + nr.height / 2) list.insertBefore(next, item);
        else if (prev && centre < pr.top + pr.height / 2) list.insertBefore(prev, item.nextSibling);
        else break;
        // Moving a neighbour shifts the item's layout position; keep it under the pointer.
        startY += item.offsetTop - before;
        item.style.transform = `translateY(${ev.clientY - startY}px)`;
      }
    };
    const end = () => {
      window.removeEventListener('pointermove', move);
      window.removeEventListener('pointerup', end);
      window.removeEventListener('pointercancel', end);
      item.classList.remove('dragging');
      item.style.transform = '';
      document.body.style.userSelect = '';
      const to = kids().indexOf(item);
      onEnd && onEnd();
      if (to !== from) onDrop(from, to, false);
    };
    window.addEventListener('pointermove', move);
    window.addEventListener('pointerup', end);
    window.addEventListener('pointercancel', end);
  });

  list.addEventListener('keydown', (e) => {
    const grip = e.target.closest(gripSel);
    const item = grip && grip.closest(itemSel);
    if (!item || (e.key !== 'ArrowUp' && e.key !== 'ArrowDown')) return;
    e.preventDefault();
    const from = kids().indexOf(item);
    const to = from + (e.key === 'ArrowUp' ? -1 : 1);
    if (to < 0 || to >= kids().length) return;
    const other = kids()[to];
    list.insertBefore(item, e.key === 'ArrowUp' ? other : other.nextSibling);
    grip.focus();
    onDrop(from, to, true);
  });
}

const gripButton = () =>
  h('button', { type: 'button', class: 'grip', 'aria-label': 'Reorder question. Drag, or press the up and down arrow keys.', title: 'Drag to reorder' }, '⋮⋮');

// ---------- results ----------
const votesText = (n) => (n === 1 ? '1 vote' : `${n} votes`);

// Top-5 list. Ranks 1-3 are emphasised, the rest are smaller.
function leaderboard(top) {
  if (!top || !top.length) return h('p', { class: 'muted' }, 'No votes yet.');
  const max = top[0].votes || 1;
  return h(
    'ol',
    { class: 'lb' },
    top.map((r, i) =>
      h(
        'li',
        { class: `r${r.rank}${i >= 3 ? ' minor' : ''}` },
        h('span', { class: 'rank' }, r.rank),
        h('span', { class: 'nm' }, r.name),
        h('span', { class: 'vt' }, votesText(r.votes)),
        h('span', { class: 'meter' }, h('i', { style: `width:${Math.round((r.votes / max) * 100)}%` })),
      ),
    ),
  );
}

// Podium: places 1, 2 and 3. Names tied on a place all stand on it.
function podium(tiers) {
  const el = h('div', { class: 'podium', role: 'group', 'aria-label': 'Podium' });
  for (const i of [1, 0, 2]) {
    const names = (tiers && tiers[i]) || [];
    el.append(
      h(
        'div',
        { class: `pcol p${i + 1}` },
        h(
          'div',
          { class: 'pnames' },
          names.length
            ? names.map((n) => h('div', { class: 'pname' }, h('span', { class: 'pn' }, n.name), h('span', { class: 'pv' }, votesText(n.votes))))
            : h('div', { class: 'pempty' }, '–'),
        ),
        h('div', { class: 'pblock' }, h('span', {}, i + 1)),
      ),
    );
  }
  return el;
}

// Podium plus the top-5 list, used live, at the end of a round and in the summary.
function results(data) {
  const any = data.top && data.top.length;
  return h(
    'div',
    {},
    podium(data.podium),
    any ? h('h3', { class: 'top5title' }, 'Top 5') : null,
    leaderboard(data.top),
  );
}

// Countdown driven by the server clock (offset measured when state arrives).
function makeTimer(timeEl, barEl) {
  let endsAt = 0;
  let total = 1;
  let offset = 0;
  let id = null;
  function tick() {
    const left = Math.max(0, endsAt - (Date.now() + offset));
    const secs = Math.ceil(left / 1000);
    timeEl.textContent = `${Math.floor(secs / 60)}:${String(secs % 60).padStart(2, '0')}`;
    timeEl.classList.toggle('low', secs <= 5 && secs > 0);
    barEl.style.width = `${Math.max(0, Math.min(100, (left / (total * 1000)) * 100))}%`;
    if (left <= 0 && id) {
      clearInterval(id);
      id = null;
    }
  }
  return {
    set(state) {
      offset = state.now - Date.now();
      endsAt = state.endsAt;
      total = state.question.seconds;
      clearInterval(id);
      id = null;
      tick();
      if (state.phase === 'voting') id = setInterval(tick, 200);
    },
    stop() {
      clearInterval(id);
      id = null;
    },
  };
}

// Final summary: podium and top 5 for every question.
function summary(history) {
  return h(
    'div',
    { class: 'summary' },
    history.map((q, i) =>
      h('div', {}, h('h3', {}, `${i + 1}. ${q.text}`), q.top.length ? results(q) : h('p', { class: 'muted' }, 'No votes were cast.')),
    ),
  );
}

// Live updates. Tries a WebSocket first (Cloudflare). If the server has none (the Node server),
// it falls back to asking for changes once a second; an "unchanged" reply is tiny.
// Calls onState for each change and onGone if the server rejects us (game ended or not allowed).
function connect(url, onState, onGone, onStatus) {
  let stopped = false;
  let version = -1;
  let everOpened = false;
  let retry = 0;
  let ws = null;
  const status = (ok) => onStatus && onStatus(ok);

  async function poll() {
    while (!stopped) {
      try {
        const r = await fetch(`${url}&v=${version}`, { cache: 'no-store' });
        if (r.status === 403 || r.status === 404) {
          stopped = true;
          const body = await r.json().catch(() => ({}));
          onGone(body.error);
          return;
        }
        if (!r.ok) throw new Error('bad status');
        const d = await r.json();
        status(true);
        if (!d.unchanged) {
          version = d.version;
          onState(d);
        }
      } catch (_) {
        status(false);
      }
      await new Promise((res) => setTimeout(res, document.hidden ? 3000 : 1000));
    }
  }

  function open() {
    if (stopped) return;
    let opened = false;
    let ping = null;
    try {
      ws = new WebSocket((location.protocol === 'https:' ? 'wss://' : 'ws://') + location.host + url.replace('/state?', '/ws?'));
    } catch (_) {
      poll();
      return;
    }
    ws.onopen = () => {
      opened = everOpened = true;
      retry = 0;
      status(true);
      ping = setInterval(() => { try { ws.send('ping'); } catch (_) { /* closing */ } }, 30000);
    };
    ws.onmessage = (e) => {
      if (e.data === 'pong') return;
      status(true);
      const d = JSON.parse(e.data);
      if (d.removed) {
        stopped = true;
        ws.close();
        onGone('removed');
        return;
      }
      onState(d);
    };
    ws.onclose = (ev) => {
      clearInterval(ping);
      if (stopped) return;
      if (ev.code === 4403 || ev.code === 4404) {
        stopped = true;
        onGone();
      } else if (!opened && !everOpened) {
        poll();
      } else {
        status(false);
        setTimeout(open, Math.min(5000, 500 * 2 ** retry++));
      }
    };
  }

  open();
  return { close: () => { stopped = true; if (ws) ws.close(); } };
}

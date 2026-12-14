// Smoke test for the Cloudflare version. Start it first with `npm run dev:cf`, then:
//   node test-worker.js [baseUrl]      (default http://localhost:8787)
import assert from 'node:assert';

const BASE = process.argv[2] || 'http://localhost:8787';
const WS = BASE.replace(/^http/, 'ws');
const wait = (ms) => new Promise((r) => setTimeout(r, ms));
const post = async (path, body) => {
  const r = await fetch(BASE + path, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) });
  return { status: r.status, body: await r.json() };
};

function socket(path) {
  const out = { states: [], closed: null };
  const ws = new WebSocket(WS + path);
  ws.onmessage = (e) => out.states.push(JSON.parse(e.data));
  ws.onclose = (e) => (out.closed = e.code);
  out.latest = () => out.states[out.states.length - 1];
  out.ws = ws;
  return out;
}

assert.strictEqual((await post('/api/rooms', { names: ['one'] })).status, 400);
const { code, hostToken } = (await post('/api/rooms', {
  names: ['Aurora', 'Nimbus', 'Pulse'],
  questions: [{ text: 'Round one', seconds: 5 }],
})).body;
assert.match(code, /^[A-Z2-9]{5}$/);

const host = socket(`/api/rooms/${code}/ws?token=${hostToken}`);
const bad = socket(`/api/rooms/${code}/ws?token=nope`);
await wait(800);
assert.strictEqual(host.latest().phase, 'lobby');
assert.ok(bad.closed !== null && bad.states.length === 0, 'bad token is refused at the handshake');
assert.strictEqual((await fetch(`${BASE}/api/rooms/${code}/state?token=nope&v=-1`)).status, 403);

const ids = [];
for (let i = 0; i < 4; i++) ids.push((await post(`/api/rooms/${code}/join`, { nickname: `G${i}`, avatar: i })).body.guestId);
const g0 = socket(`/api/rooms/${code}/ws?guest=${ids[0]}`);
await wait(800);
assert.strictEqual(host.latest().guestCount, 4, 'host sees guests join live');
assert.strictEqual(host.latest().guests.length, 4);
assert.strictEqual(g0.latest().nickname, 'G0');

assert.strictEqual((await post(`/api/rooms/${code}/host`, { token: 'x', action: 'start' })).status, 403);
assert.strictEqual((await post(`/api/rooms/${code}/host`, { token: hostToken, action: 'start' })).status, 200);
[2, 2, 0, 1].forEach((idx, i) => post(`/api/rooms/${code}/vote`, { guestId: ids[i], index: idx }));
await wait(900);
assert.strictEqual(host.latest().phase, 'voting');
assert.deepStrictEqual(host.latest().podium.map((t) => t.map((r) => r.name)), [['Pulse'], ['Aurora', 'Nimbus'], []]);
assert.strictEqual(g0.latest().myVote, 2);

// The alarm must close the question by itself at the time limit
await wait(5500);
assert.strictEqual(host.latest().phase, 'results', 'question closed by the alarm');
assert.strictEqual((await post(`/api/rooms/${code}/vote`, { guestId: ids[0], index: 0 })).status, 400, 'late vote refused');

// Polling fallback still works, and a missing game is reported
const poll = await (await fetch(`${BASE}/api/rooms/${code}/state?token=${hostToken}&v=-1`)).json();
assert.strictEqual(poll.phase, 'results');
assert.strictEqual((await fetch(`${BASE}/api/rooms/ZZZZZ`)).status, 404);
assert.strictEqual((await fetch(`${BASE}/api/rooms/${code}/init`, { method: 'POST' })).status, 404, 'init is not public');

// Kicking: a connected guest is told once and disconnected
const c3 = (await post('/api/rooms', { names: ['A', 'B'] })).body;
const kid = (await post(`/api/rooms/${c3.code}/join`, { nickname: 'Doomed', avatar: 1 })).body.guestId;
const kicked = socket(`/api/rooms/${c3.code}/ws?guest=${kid}`);
const kh = socket(`/api/rooms/${c3.code}/ws?token=${c3.hostToken}`);
await wait(800);
assert.strictEqual(kicked.latest().nickname, 'Doomed');
const gid = kh.latest().guests[0].id;
assert.strictEqual((await post(`/api/rooms/${c3.code}/host`, { token: c3.hostToken, action: 'kick', id: gid })).status, 200);
await wait(800);
assert.ok(kicked.states.some((s) => s.removed), 'kicked guest gets a removed message');
assert.strictEqual(kh.latest().guestCount, 0, 'organiser sees them go');
const again = await (await fetch(`${BASE}/api/rooms/${c3.code}/state?guest=${kid}&v=-1`)).json();
assert.strictEqual(again.error, 'removed');
kicked.ws.close(); kh.ws.close();

// Reordering questions
const c6 = (await post('/api/rooms', { names: ['A', 'B'], questions: [{ text: 'one' }, { text: 'two' }, { text: 'three' }] })).body;
assert.strictEqual((await post(`/api/rooms/${c6.code}/host`, { token: c6.hostToken, action: 'moveQuestion', from: 0, to: 2 })).status, 200);
const st6 = await (await fetch(`${BASE}/api/rooms/${c6.code}/state?token=${c6.hostToken}&v=-1`)).json();
assert.deepStrictEqual(st6.questions.map((q) => q.text), ['two', 'three', 'one']);

// Hardening
const plain = await fetch(`${BASE}/api/rooms/${code}/join`, { method: 'POST', headers: { 'Content-Type': 'text/plain' }, body: '{"nickname":"x"}' });
assert.strictEqual(plain.status, 415, 'non-JSON posts are refused');
assert.strictEqual((await fetch(`${BASE}/api/rooms/${code}`)).status, 404, 'no public existence check');
const c2 = (await post("/api/rooms", { names: ["A", "B"] })).body;
assert.strictEqual((await post(`/api/rooms/${c2.code}/host`, { token: c2.hostToken, action: 'setLocked', locked: true })).status, 200);
assert.strictEqual((await post(`/api/rooms/${c2.code}/join`, { nickname: 'late' })).status, 403, 'locked game refuses joins');
const csp = (await fetch(BASE + '/')).headers.get('content-security-policy') || '';
assert.match(csp, /object-src 'none'/, 'security headers are served with the pages');

// Static pages, with and without the .html redirect
for (const p of ['/', '/host.html', '/play.html', '/common.js', '/style.css', '/vendor/qrcode.min.js']) {
  assert.strictEqual((await fetch(BASE + p)).status, 200, p);
}
console.log('Cloudflare smoke test passed');
for (const s of [host, bad, g0]) s.ws.close();
process.exit(0);

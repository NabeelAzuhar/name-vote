// End-to-end test: starts the Node server on a random port and plays a full game.
import assert from 'node:assert';
import http from 'node:http';

process.env.PORT = '0';
const { server } = await import('./server.js');

const wait = (ms) => new Promise((r) => setTimeout(r, ms));

function request(port, method, path, body) {
  return new Promise((resolve, reject) => {
    const data = body ? JSON.stringify(body) : null;
    const req = http.request({ port, method, path, headers: { 'Content-Type': 'application/json' } }, (res) => {
      let t = '';
      res.on('data', (c) => (t += c));
      res.on('end', () => resolve({ status: res.statusCode, body: t ? JSON.parse(t) : {} }));
    });
    req.on('error', reject);
    if (data) req.write(data);
    req.end();
  });
}

// Polls the state endpoint like the browser does and records every change.
function listen(port, path) {
  const out = { states: [] };
  let v = -1;
  const timer = setInterval(async () => {
    const r = await request(port, 'GET', `${path}&v=${v}`);
    if (r.status === 200 && !r.body.unchanged) {
      v = r.body.version;
      out.states.push(r.body);
    }
  }, 100);
  out.req = { destroy: () => clearInterval(timer) };
  out.latest = () => out.states[out.states.length - 1];
  return out;
}

(async () => {
  await new Promise((r) => (server.listening ? r() : server.once('listening', r)));
  const port = server.address().port;
  const api = (m, p, b) => request(port, m, p, b);

  // Validation
  assert.strictEqual((await api('POST', '/api/rooms', { names: ['Only one'] })).status, 400);

  const created = await api('POST', '/api/rooms', {
    names: ['Aurora', 'Nimbus', 'Pulse', 'Echo', 'Zenith', 'Orbit', 'aurora'],
    questions: [{ text: 'Round one', seconds: 5 }, { text: 'Round two', seconds: 5 }],
  });
  assert.strictEqual(created.status, 200);
  const { code, hostToken } = created.body;
  assert.match(code, /^[A-Z2-9]{5}$/);

  const host = listen(port, `/api/rooms/${code}/state?token=${hostToken}`);
  assert.strictEqual((await api('GET', `/api/rooms/${code}/state?token=bad`)).status, 403);
  await wait(350);
  assert.strictEqual(host.latest().phase, 'lobby');
  assert.deepStrictEqual(host.latest().names.length, 6, 'duplicate name removed (case-insensitive)');

  // Guests join
  const guests = [];
  for (let i = 0; i < 6; i++) {
    const j = await api('POST', `/api/rooms/${code}/join`, { nickname: `Guest ${i}`, avatar: 1000 + i });
    assert.strictEqual(j.status, 200);
    assert.strictEqual(j.body.avatar, 1000 + i, 'chosen avatar is kept');
    guests.push(j.body.guestId);
  }
  const g0 = listen(port, `/api/rooms/${code}/state?guest=${guests[0]}`);
  await wait(500);
  assert.strictEqual(host.latest().guestCount, 6);
  assert.strictEqual(g0.latest().names, undefined, 'guests do not see names in the lobby');
  assert.strictEqual(host.latest().guests.length, 6, 'host sees every guest with avatar');
  assert.deepStrictEqual(Object.keys(host.latest().guests[0]).sort(), ['avatar', 'id', 'nick'], 'no secret ids leak');
  assert.strictEqual(g0.latest().avatar, 1000);
  const rnd = await api('POST', `/api/rooms/${code}/join`, { nickname: 'NoAvatar' });
  assert.ok(Number.isInteger(rnd.body.avatar), 'server assigns a random avatar if none is sent');
  await wait(500);
  assert.strictEqual(host.latest().guestCount, 7);

  // Guests cannot act as host, cannot vote before start
  assert.strictEqual((await api('POST', `/api/rooms/${code}/host`, { token: 'x', action: 'start' })).status, 403);
  assert.strictEqual((await api('POST', `/api/rooms/${code}/vote`, { guestId: guests[0], index: 0 })).status, 400);

  // Lobby edits
  assert.strictEqual((await api('POST', `/api/rooms/${code}/host`, { token: hostToken, action: 'addName', name: 'Vertex' })).status, 200);
  assert.strictEqual((await api('POST', `/api/rooms/${code}/host`, { token: hostToken, action: 'addName', name: 'vertex' })).status, 400);

  // Start. Names: Aurora0 Nimbus1 Pulse2 Echo3 Zenith4 Orbit5 Vertex6
  assert.strictEqual((await api('POST', `/api/rooms/${code}/host`, { token: hostToken, action: 'start' })).status, 200);
  assert.strictEqual((await api('POST', `/api/rooms/${code}/host`, { token: hostToken, action: 'addName', name: 'Late' })).status, 400);

  const votes = [2, 2, 2, 0, 0, 1]; // Pulse 3, Aurora 2, Nimbus 1
  for (let i = 0; i < 6; i++) {
    assert.strictEqual((await api('POST', `/api/rooms/${code}/vote`, { guestId: guests[i], index: votes[i] })).status, 200);
  }
  // Changing a vote replaces it rather than adding one
  assert.strictEqual((await api('POST', `/api/rooms/${code}/vote`, { guestId: guests[5], index: 1 })).status, 200);
  assert.strictEqual((await api('POST', `/api/rooms/${code}/vote`, { guestId: guests[0], index: 99 })).status, 400);
  assert.strictEqual((await api('POST', `/api/rooms/${code}/vote`, { guestId: 'nope', index: 0 })).status, 403);
  await wait(500);

  let s = host.latest();
  assert.strictEqual(s.phase, 'voting');
  assert.strictEqual(s.total, 6);
  assert.deepStrictEqual(s.top.map((r) => [r.rank, r.name, r.votes]), [[1, 'Pulse', 3], [2, 'Aurora', 2], [3, 'Nimbus', 1]]);
  assert.deepStrictEqual(s.podium.map((t) => t.map((r) => r.name)), [['Pulse'], ['Aurora'], ['Nimbus']]);
  assert.strictEqual(g0.latest().myVote, 2);
  assert.strictEqual(g0.latest().top.length, 3, 'guests see the live top names');

  // Time limit: wait for the 5 s question to close itself
  await wait(5300);
  s = host.latest();
  assert.strictEqual(s.phase, 'results');
  assert.strictEqual((await api('POST', `/api/rooms/${code}/vote`, { guestId: guests[0], index: 0 })).status, 400, 'late vote refused');

  // Round two: end early with a tie
  assert.strictEqual((await api('POST', `/api/rooms/${code}/host`, { token: hostToken, action: 'next' })).status, 200);
  await api('POST', `/api/rooms/${code}/vote`, { guestId: guests[0], index: 3 });
  await api('POST', `/api/rooms/${code}/vote`, { guestId: guests[1], index: 4 });
  assert.strictEqual((await api('POST', `/api/rooms/${code}/host`, { token: hostToken, action: 'end' })).status, 200);
  await wait(350);
  s = host.latest();
  assert.strictEqual(s.phase, 'results');
  assert.deepStrictEqual(s.top.map((r) => r.rank), [1, 1], 'ties share a rank');
  assert.deepStrictEqual(s.podium.map((t) => t.length), [2, 0, 0], 'both tied names stand on the first place');

  assert.strictEqual((await api('POST', `/api/rooms/${code}/host`, { token: hostToken, action: 'next' })).status, 200);
  await wait(350);
  s = host.latest();
  assert.strictEqual(s.phase, 'finished');
  assert.strictEqual(s.history.length, 2);
  assert.strictEqual(s.history[0].top[0].name, 'Pulse');
  assert.strictEqual(s.history[0].podium[0][0].votes, 3);
  assert.strictEqual(g0.latest().phase, 'finished');

  // Hardening: JSON only, no existence probe, joining can be locked
  const plain = await new Promise((res) => {
    const rq = http.request({ port, method: 'POST', path: `/api/rooms/${code}/join`, headers: { 'Content-Type': 'text/plain' } }, (x) => { x.resume(); res(x.statusCode); });
    rq.end('{"nickname":"x"}');
  });
  assert.strictEqual(plain, 415, 'non-JSON posts are refused');
  assert.strictEqual((await api('GET', `/api/rooms/${code}`)).status, 404, 'no public existence check');

  // Podium with ties and the top-5 cap: 7 names, votes 3,3,2,2,1,1,1 -> places 1,1,2,2,3,3,3
  const c2 = (await api('POST', '/api/rooms', { names: ['A', 'B', 'C', 'D', 'E', 'F', 'G'], questions: [{ text: 'q', seconds: 30 }] })).body;
  const h2 = listen(port, `/api/rooms/${c2.code}/state?token=${c2.hostToken}`);
  const gs = [];
  for (let i = 0; i < 12; i++) gs.push((await api('POST', `/api/rooms/${c2.code}/join`, { nickname: 'g' + i })).body.guestId);
  await api('POST', `/api/rooms/${c2.code}/host`, { token: c2.hostToken, action: 'start' });
  [0, 0, 0, 1, 1, 1, 2, 2, 3, 3, 4, 5].forEach((idx, i) => api('POST', `/api/rooms/${c2.code}/vote`, { guestId: gs[i], index: idx }));
  await wait(700);
  s = h2.latest();
  assert.strictEqual(s.top.length, 5, 'top list is capped at five');
  assert.deepStrictEqual(s.podium.map((t) => t.map((r) => r.name)), [['A', 'B'], ['C', 'D'], ['E', 'F']]);
  assert.strictEqual(s.podium[0][0].votes, 3);
  h2.req.destroy();

  // Kicking: lobby only, organiser only, and the removed guest is told why
  const c4 = (await api('POST', '/api/rooms', { names: ['A', 'B'] })).body;
  const k = [];
  for (let i = 0; i < 3; i++) k.push((await api('POST', `/api/rooms/${c4.code}/join`, { nickname: `K${i}` })).body.guestId);
  const kick = (id, token = c4.hostToken) => api('POST', `/api/rooms/${c4.code}/host`, { token, action: 'kick', id });
  assert.strictEqual((await kick(2, 'bad')).status, 403, 'only the organiser can kick');
  assert.strictEqual((await kick(99)).status, 400, 'unknown guest');
  assert.strictEqual((await kick(2)).status, 200);
  const after = (await api('GET', `/api/rooms/${c4.code}/state?token=${c4.hostToken}&v=-1`)).body;
  assert.deepStrictEqual(after.guests.map((g) => g.nick), ['K0', 'K2'], 'removed guest leaves the list');
  assert.strictEqual(after.guestCount, 2);
  const gone = await api('GET', `/api/rooms/${c4.code}/state?guest=${k[1]}&v=-1`);
  assert.strictEqual(gone.status, 403);
  assert.strictEqual(gone.body.error, 'removed', 'removed guest is told why');
  assert.strictEqual((await api('POST', `/api/rooms/${c4.code}/vote`, { guestId: k[1], index: 0 })).status, 403);
  assert.strictEqual((await api('GET', `/api/rooms/${c4.code}/state?guest=${k[0]}&v=-1`)).status, 200, 'other guests are unaffected');
  await api('POST', `/api/rooms/${c4.code}/host`, { token: c4.hostToken, action: 'start' });
  assert.strictEqual((await kick(3)).status, 400, 'no kicking once the game has started');

  // Reordering questions: lobby only, organiser only, validated
  const c5 = (await api('POST', '/api/rooms', { names: ['A', 'B'], questions: [{ text: 'one' }, { text: 'two' }, { text: 'three' }] })).body;
  const mv = (from, to, token = c5.hostToken) => api('POST', `/api/rooms/${c5.code}/host`, { token, action: 'moveQuestion', from, to });
  const order = async () => (await api('GET', `/api/rooms/${c5.code}/state?token=${c5.hostToken}&v=-1`)).body.questions.map((q) => q.text);
  assert.strictEqual((await mv(0, 2, 'bad')).status, 403, 'only the organiser can reorder');
  assert.strictEqual((await mv(0, 5)).status, 400, 'out of range');
  assert.strictEqual((await mv(-1, 1)).status, 400);
  assert.strictEqual((await mv('0', 1)).status, 400, 'indexes must be integers');
  assert.strictEqual((await mv(0, 2)).status, 200);
  assert.deepStrictEqual(await order(), ['two', 'three', 'one'], 'first question moved to the end');
  assert.strictEqual((await mv(2, 0)).status, 200);
  assert.deepStrictEqual(await order(), ['one', 'two', 'three'], 'and back again');
  await api('POST', `/api/rooms/${c5.code}/host`, { token: c5.hostToken, action: 'start' });
  assert.strictEqual((await mv(0, 1)).status, 400, 'no reordering once the game has started');

  // Locking: new players are refused, existing ones are unaffected
  const c3 = (await api('POST', '/api/rooms', { names: ['A', 'B'] })).body;
  assert.strictEqual((await api('POST', `/api/rooms/${c3.code}/host`, { token: c3.hostToken, action: 'setLocked', locked: true })).status, 200);
  assert.strictEqual((await api('POST', `/api/rooms/${c3.code}/join`, { nickname: 'late' })).status, 403, 'locked room refuses joins');
  assert.strictEqual((await api('POST', `/api/rooms/${c3.code}/host`, { token: 'bad', action: 'setLocked', locked: false })).status, 403);
  assert.strictEqual((await api('POST', `/api/rooms/${c3.code}/host`, { token: c3.hostToken, action: 'setLocked', locked: false })).status, 200);
  assert.strictEqual((await api('POST', `/api/rooms/${c3.code}/join`, { nickname: 'ok' })).status, 200);

  // Static pages and security headers
  for (const p of ['/', '/host.html', '/play.html', '/vendor/qrcode.min.js', '/host.js', '/play.js', '/common.js', '/index.js', '/style.css']) {
    const r = await new Promise((res) => http.get({ port, path: p }, (x) => { x.resume(); res(x); }));
    assert.strictEqual(r.statusCode, 200, p);
  }
  assert.strictEqual((await api('GET', '/../../etc/passwd')).status, 404);
  const hdr = await new Promise((res) => http.get({ port, path: '/' }, (x) => { x.resume(); res(x.headers); }));
  assert.match(hdr['content-security-policy'], /object-src 'none'/);

  console.log('All tests passed');
  host.req.destroy();
  g0.req.destroy();
  server.close();
  process.exit(0);
})().catch((e) => {
  console.error(e);
  process.exit(1);
});

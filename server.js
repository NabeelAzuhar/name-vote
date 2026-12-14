// Name Vote: Node server for local use and Docker hosts. No dependencies.
// Clients poll for changes (see public/common.js). The Cloudflare version in worker/ uses WebSockets instead.
import http from 'node:http';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import * as G from './game.js';

const PORT = process.env.PORT === undefined ? 3000 : Number(process.env.PORT);
const PUBLIC_URL = process.env.PUBLIC_URL || '';
const TRUST_PROXY = process.env.TRUST_PROXY === '1';
const PUBLIC_DIR = path.join(path.dirname(fileURLToPath(import.meta.url)), 'public');
const MAX_ROOMS = 300;

const rooms = new Map(); // code -> { room, timer }

// Close the question automatically when its time limit ends.
function reschedule(entry) {
  clearTimeout(entry.timer);
  const { room } = entry;
  if (room.phase === 'voting') {
    entry.timer = setTimeout(() => G.closeQuestion(room), Math.max(0, room.endsAt - Date.now()));
  }
}

// Small fixed-window rate limiter keyed by client IP.
const hits = new Map();
function limited(req, bucket, max, windowMs = 60000) {
  let ip = req.socket.remoteAddress || '';
  if (TRUST_PROXY) ip = String(req.headers['x-forwarded-for'] || ip).split(',')[0].trim();
  const key = bucket + '|' + ip;
  const now = Date.now();
  let h = hits.get(key);
  if (!h || now - h.start > windowMs) h = { start: now, n: 0 };
  h.n++;
  hits.set(key, h);
  return h.n > max;
}

// ---------- http ----------
const TYPES = {
  '.html': 'text/html; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
};
const PAGES = new Set([
  'index.html', 'host.html', 'play.html', 'style.css', 'common.js', 'index.js', 'host.js', 'play.js', 'vendor/qrcode.min.js',
]);

const SEC_HEADERS = {
  'X-Content-Type-Options': 'nosniff',
  'Referrer-Policy': 'no-referrer',
  'Content-Security-Policy':
    "default-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data:; connect-src 'self'; base-uri 'none'; form-action 'self'; object-src 'none'; frame-ancestors 'none'",
};

function json(res, code, obj) {
  res.writeHead(code, { 'Content-Type': 'application/json', 'Cache-Control': 'no-store', ...SEC_HEADERS });
  res.end(JSON.stringify(obj));
}
const reply = (res, r) => json(res, r.status, r.body);
// Requiring JSON forces browsers to preflight cross-site requests, so other websites cannot post to us.
const isJson = (req) => String(req.headers['content-type'] || '').startsWith('application/json');

function readBody(req) {
  return new Promise((resolve, reject) => {
    let n = 0;
    const chunks = [];
    req.on('data', (c) => {
      n += c.length;
      if (n > 100000) {
        reject(new Error('Request too large'));
        req.destroy();
        return;
      }
      chunks.push(c);
    });
    req.on('end', () => {
      try {
        resolve(chunks.length ? JSON.parse(Buffer.concat(chunks).toString()) : {});
      } catch (_) {
        reject(new Error('Bad request'));
      }
    });
    req.on('error', reject);
  });
}

function lanAddresses() {
  const out = [];
  for (const list of Object.values(os.networkInterfaces())) {
    for (const i of list || []) if (i.family === 'IPv4' && !i.internal) out.push(i.address);
  }
  return out;
}

async function handle(req, res) {
  const url = new URL(req.url, 'http://x');
  const p = url.pathname;

  if (req.method === 'GET' && (p === '/' || PAGES.has(p.slice(1)))) {
    const file = p === '/' ? 'index.html' : p.slice(1);
    fs.readFile(path.join(PUBLIC_DIR, file), (err, data) => {
      if (err) return json(res, 404, { error: 'Not found' });
      res.writeHead(200, {
        'Content-Type': TYPES[path.extname(file)] || 'application/octet-stream',
        'Cache-Control': 'no-cache',
        ...SEC_HEADERS,
      });
      res.end(data);
    });
    return;
  }

  if (req.method === 'GET' && p === '/api/info') {
    return json(res, 200, { publicUrl: PUBLIC_URL, lan: lanAddresses(), port: server.address().port });
  }

  if (req.method === 'POST' && p === '/api/rooms') {
    if (!isJson(req)) return json(res, 415, { error: 'Send JSON.' });
    if (limited(req, 'create', 10)) return json(res, 429, { error: 'Too many games created. Try again in a minute.' });
    if (rooms.size >= MAX_ROOMS) return json(res, 503, { error: 'The server is busy. Try again later.' });
    const b = await readBody(req);
    if (G.cleanNames(b.names).length < 2) return json(res, 400, { error: 'Add at least two names.' });
    let code;
    do code = G.newCode(); while (rooms.has(code));
    const room = G.createRoomState(code, b.names, b.questions, Date.now());
    rooms.set(code, { room, timer: null });
    return json(res, 200, { code, hostToken: room.hostToken });
  }

  const m = p.match(/^\/api\/rooms\/([A-Za-z0-9]{5})(?:\/(\w+))?$/);
  if (!m) return json(res, 404, { error: 'Not found' });
  const entry = rooms.get(m[1].toUpperCase());
  if (!entry) return json(res, 404, { error: 'Room not found. Check the code.' });
  const { room } = entry;
  const sub = m[2];
  if (!sub) return json(res, 404, { error: 'Not found' });

  if (req.method === 'GET' && sub === 'state') {
    const role = G.authRole(room, url.searchParams.get('token'), url.searchParams.get('guest'));
    if (!role) return json(res, 403, { error: G.wasKicked(room, url.searchParams.get('guest')) ? 'removed' : 'Not allowed' });
    if (Number(url.searchParams.get('v')) === room.version) return json(res, 200, { unchanged: true });
    return json(res, 200, G.stateFor(room, role, url.searchParams.get('guest'), Date.now()));
  }

  if (req.method !== 'POST') return json(res, 405, { error: 'Method not allowed' });
  if (!isJson(req)) return json(res, 415, { error: 'Send JSON.' });
  const b = await readBody(req);

  if (sub === 'join') {
    if (limited(req, 'join', 300)) return json(res, 429, { error: 'Too many joins from this network. Try again in a minute.' });
    return reply(res, G.join(room, b));
  }
  if (sub === 'vote') return reply(res, G.vote(room, b, Date.now()));
  if (sub === 'host') {
    const r = G.hostAction(room, b, Date.now());
    reschedule(entry);
    return reply(res, r);
  }
  return json(res, 404, { error: 'Not found' });
}

export const server = http.createServer((req, res) => {
  handle(req, res).catch((e) => {
    if (!res.headersSent) json(res, 400, { error: e.message || 'Bad request' });
    else res.end();
  });
});

// Drop old rooms and expired rate-limit entries.
setInterval(() => {
  const now = Date.now();
  for (const [k, h] of hits) if (now - h.start > 60000) hits.delete(k);
  for (const [code, entry] of rooms) {
    if (G.isExpired(entry.room, now)) {
      clearTimeout(entry.timer);
      rooms.delete(code);
    }
  }
}, 25000).unref();

server.listen(PORT, '0.0.0.0', () => {
  const port = server.address().port;
  console.log(`Name Vote running on http://localhost:${port}`);
  for (const ip of lanAddresses()) console.log(`  On your network: http://${ip}:${port}`);
});

export { rooms };

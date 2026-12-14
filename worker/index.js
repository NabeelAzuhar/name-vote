// Cloudflare Worker entry. Static pages are served by Workers Assets (free, unmetered).
// Only /api/* reaches this code, and each game lives in its own Durable Object (see room.js).
import { newCode, cleanNames } from '../game.js';
export { Room } from './room.js';

const json = (status, body) =>
  new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' } });

// Cloudflare's rate-limit bindings (see wrangler.toml) count per client IP across all Worker instances.
// If a binding is missing (for example in a bare local run) the request is simply not limited.
async function overLimit(limiter, req) {
  if (!limiter) return false;
  const { success } = await limiter.limit({ key: req.headers.get('CF-Connecting-IP') || 'unknown' });
  return !success;
}

const isJson = (req) => (req.headers.get('Content-Type') || '').startsWith('application/json');
const tooBig = (req) => Number(req.headers.get('Content-Length') || 0) > 100000;

const PUBLIC_SUBS = new Set(['join', 'vote', 'host', 'state', 'ws']);

export default {
  async fetch(req, env) {
    const url = new URL(req.url);
    const p = url.pathname;

    if (req.method === 'GET' && p === '/api/info') return json(200, { publicUrl: '', lan: [], port: 0 });

    if (req.method === 'POST' && p === '/api/rooms') {
      if (!isJson(req)) return json(415, { error: 'Send JSON.' });
      if (tooBig(req)) return json(413, { error: 'Request too large' });
      if (await overLimit(env.CREATE_LIMITER, req)) return json(429, { error: 'Too many games created. Try again in a minute.' });
      const text = await req.text();
      if (text.length > 100000) return json(413, { error: 'Request too large' });
      let body;
      try {
        body = text ? JSON.parse(text) : {};
      } catch (_) {
        return json(400, { error: 'Bad request' });
      }
      if (cleanNames(body.names).length < 2) return json(400, { error: 'Add at least two names.' });
      for (let i = 0; i < 5; i++) {
        const code = newCode();
        const stub = env.ROOM.get(env.ROOM.idFromName(code));
        const r = await stub.fetch(
          new Request(`https://room/api/rooms/${code}/init`, { method: 'POST', body: JSON.stringify(body) }),
        );
        if (r.status !== 409) return new Response(r.body, { status: r.status, headers: { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' } });
      }
      return json(503, { error: 'Could not create a game. Try again.' });
    }

    const m = p.match(/^\/api\/rooms\/([A-Za-z0-9]{5})(?:\/(\w+))?$/);
    if (!m || !PUBLIC_SUBS.has(m[2])) return json(404, { error: 'Not found' });
    if (req.method === 'POST') {
      if (!isJson(req)) return json(415, { error: 'Send JSON.' });
      if (tooBig(req)) return json(413, { error: 'Request too large' });
    }
    if (m[2] === 'join' && (await overLimit(env.JOIN_LIMITER, req))) {
      return json(429, { error: 'Too many joins from this network. Try again in a minute.' });
    }
    const code = m[1].toUpperCase();
    const target = new URL(`/api/rooms/${code}/${m[2]}`, url);
    target.search = url.search;
    return env.ROOM.get(env.ROOM.idFromName(code)).fetch(new Request(target, req));
  },
};

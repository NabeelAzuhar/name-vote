// One Durable Object per game. It holds the game state, saves it after every change,
// pushes updates to connected WebSockets, and closes each question with an alarm.
import { DurableObject } from 'cloudflare:workers';
import * as G from '../game.js';

const json = (status, body) =>
  new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' } });

export class Room extends DurableObject {
  constructor(ctx, env) {
    super(ctx, env);
    this.room = null;
    this.flushTimer = null;
    // Keep-alive pings are answered without waking the object.
    ctx.setWebSocketAutoResponse(new WebSocketRequestResponsePair('ping', 'pong'));
    ctx.blockConcurrencyWhile(async () => {
      this.room = (await ctx.storage.get('room')) || null;
    });
  }

  async save() {
    await this.ctx.storage.put('room', this.room);
    const r = this.room;
    await this.ctx.storage.setAlarm(r.phase === 'voting' ? r.endsAt : r.created + G.LIMITS.ttlMs);
  }

  // Send each connected person the state they are allowed to see.
  flush() {
    this.flushTimer = null;
    const now = Date.now();
    for (const ws of this.ctx.getWebSockets()) {
      const a = ws.deserializeAttachment() || {};
      try {
        // A guest the organiser removed is told once, then disconnected.
        if (a.role === 'guest' && !G.authRole(this.room, null, a.guestId)) {
          ws.send(JSON.stringify({ removed: true }));
          ws.close(1000, 'Removed');
          continue;
        }
        ws.send(JSON.stringify(G.stateFor(this.room, a.role, a.guestId, now)));
      } catch (_) { /* socket already closed */ }
    }
  }

  // Votes arrive in bursts, so batch the pushes. Other changes go out straight away.
  push(soon) {
    if (!soon) {
      clearTimeout(this.flushTimer);
      this.flush();
    } else if (!this.flushTimer) {
      this.flushTimer = setTimeout(() => this.flush(), 250);
    }
  }

  async alarm() {
    const r = this.room;
    if (!r) return;
    const now = Date.now();
    if (G.isExpired(r, now)) {
      for (const ws of this.ctx.getWebSockets()) ws.close(4404, 'Game ended');
      await this.ctx.storage.deleteAll();
      this.room = null;
      return;
    }
    if (r.phase === 'voting' && now >= r.endsAt) {
      G.closeQuestion(r);
      await this.save();
      this.push(false);
    }
  }

  async webSocketClose(ws, code) {
    try { ws.close(code); } catch (_) { /* already closed */ }
  }

  async fetch(req) {
    const url = new URL(req.url);
    const m = url.pathname.match(/^\/api\/rooms\/([A-Z0-9]{5})(?:\/(\w+))?$/);
    if (!m) return json(404, { error: 'Not found' });
    const sub = m[2];

    if (sub === 'init') {
      if (this.room) return json(409, { error: 'exists' });
      const b = await req.json();
      this.room = G.createRoomState(m[1], b.names, b.questions, Date.now());
      await this.save();
      return json(200, { code: m[1], hostToken: this.room.hostToken });
    }

    if (this.room && G.isExpired(this.room, Date.now())) {
      await this.ctx.storage.deleteAll();
      this.room = null;
    }
    if (!this.room) return json(404, { error: 'Room not found. Check the code.' });
    const room = this.room;

    const token = url.searchParams.get('token');
    const guestId = url.searchParams.get('guest');

    if (req.method === 'GET' && sub === 'state') {
      const role = G.authRole(room, token, guestId);
      if (!role) return json(403, { error: G.wasKicked(room, guestId) ? 'removed' : 'Not allowed' });
      if (Number(url.searchParams.get('v')) === room.version) return json(200, { unchanged: true });
      return json(200, G.stateFor(room, role, guestId, Date.now()));
    }

    if (req.method === 'GET' && sub === 'ws') {
      if (req.headers.get('Upgrade') !== 'websocket') return json(426, { error: 'Expected a WebSocket' });
      const role = G.authRole(room, token, guestId);
      // Refused at the handshake; the browser then falls back to polling, which reports "not allowed".
      if (!role) return json(403, { error: 'Not allowed' });
      const { 0: client, 1: server } = new WebSocketPair();
      this.ctx.acceptWebSocket(server);
      server.serializeAttachment({ role, guestId });
      server.send(JSON.stringify(G.stateFor(room, role, guestId, Date.now())));
      return new Response(null, { status: 101, webSocket: client });
    }

    if (req.method !== 'POST') return json(405, { error: 'Method not allowed' });
    const text = await req.text();
    if (text.length > 100000) return json(400, { error: 'Request too large' });
    let b;
    try {
      b = text ? JSON.parse(text) : {};
    } catch (_) {
      return json(400, { error: 'Bad request' });
    }

    let r;
    if (sub === 'join') r = G.join(room, b);
    else if (sub === 'vote') r = G.vote(room, b, Date.now());
    else if (sub === 'host') r = G.hostAction(room, b, Date.now());
    else return json(404, { error: 'Not found' });

    if (r.status === 200) {
      await this.save();
      this.push(sub !== 'host');
    }
    return json(r.status, r.body);
  }
}

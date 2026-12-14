# Name Vote

A live, Kahoot-style voting game for choosing a name. The organiser adds the candidate names and some timed questions, everyone else joins from their phone with a QR code or a short game code, and the whole room watches the votes come in on a podium.

## Features

- **Organiser sets up the game:** a list of candidate names plus one or more questions, each with its own time limit.
- **Join in seconds:** guests scan a QR code or type a five-character game code. No accounts or sign-up.
- **Live podium:** places 1, 2 and 3, updated as votes arrive. If names tie, they all stand on the same place with their vote counts.
- **Top 5 list:** the five leading names with their votes.
- **Time limit:** each question closes automatically when the timer ends. The organiser can also end a question early.
- **Change your mind:** each guest has one vote per question, which they can change until time runs out.
- **Jackbox-style lobby:** every guest gets a random cartoon avatar (with a shuffle button) and appears on the organiser's screen as they join.
- **Works on any connection:** guests do not need to be on the same wifi as the organiser.
- **Final summary:** after the last question, everyone sees the podium and top 5 for every round.

## How a game runs

1. The organiser opens `/host.html`, adds names and questions, and creates the game.
2. The lobby shows the game code and QR code. Guests join and pick a nickname. The organiser can keep editing names and questions until the first question starts.
3. The organiser starts a question. Guests tap a name to vote and see the podium and top 5 live.
4. When the timer ends, the result stays on screen until the organiser moves to the next question.
5. After the last question, the final results for every round are shown.

## Quick start (local)

Needs Node.js 20 or later. There are no runtime dependencies.

```sh
npm start        # http://localhost:3000
npm test         # plays a full game against the Node server
```

Open `http://localhost:3000/host.html` to create a game. Phones on the same wifi can join through the QR code, which uses your computer's network address automatically.

## Deploy to Cloudflare (free plan)

The Cloudflare version needs no always-on computer. Each game lives in its own [Durable Object](https://developers.cloudflare.com/durable-objects/), is saved after every change, and pushes updates to everyone over WebSockets. The static pages are served by Workers Assets.

```sh
npm install
npm run dev:cf       # try it locally at http://localhost:8787
npm run test:cf      # smoke test against it (run in a second terminal)
npx wrangler login   # once; opens your browser
npm run deploy:cf    # publishes to https://name-vote.<your-subdomain>.workers.dev
```

Check Cloudflare's current free-plan limits for Workers and Durable Objects before running a very large event.

## Other hosts (Node or Docker)

The included `Dockerfile` and `fly.toml` run the Node server. It must be a single always-on instance, because games are held in memory and a restart ends them. Hosts that sleep when idle will lose games. Set `TRUST_PROXY=1` behind a proxy so rate limits see the real client address (the Dockerfile does this).

| Variable | Default | Purpose |
| --- | --- | --- |
| `PORT` | `3000` | Port the Node server listens on |
| `PUBLIC_URL` | none | Address used for the QR code when you open the host page via `localhost` |
| `TRUST_PROXY` | off | Set to `1` to read the client address from `X-Forwarded-For` |

## How it works

```
 Browser (host or guest)
   │  HTTPS: join, vote, host actions     ┌─ Cloudflare: Worker ─▶ Durable Object (one per game)
   ├─────────────────────────────────────▶│
   │  Live updates                        └─ Node: server.js (in memory)
   ◀─────────────────────────────────────
      WebSocket on Cloudflare, polling on Node
```

- `game.js` holds all the rules: ranking, the podium, what each person may see, and every action. It is plain data in and out, so the Node server and the Cloudflare Worker share it.
- The server decides what each viewer sees. Guests never receive other guests' secret IDs, and the candidate names stay hidden from guests until voting starts.
- Ranking is dense: names with the same votes share a place, and the next place is the next vote count down.
- Browsers try a WebSocket first and fall back to asking for changes once a second, which works through any proxy or tunnel. The Node server uses the fallback.
- Games expire 12 hours after they are created.

## Project layout

| Path | What it is |
| --- | --- |
| `game.js` | Shared game rules |
| `server.js` | Node server (local use and Docker hosts) |
| `worker/index.js` | Cloudflare Worker entry and routing |
| `worker/room.js` | Durable Object: one game, saved state, WebSockets, question timer |
| `public/` | Pages, styles and scripts (`host.*`, `play.*`, `common.js`) and the bundled QR code library |
| `test.js` | End-to-end test for the Node server |
| `test-worker.js` | Smoke test for the Cloudflare version |
| `wrangler.toml` | Cloudflare configuration |

## Limits and safety

- 500 guests, 100 names and 30 questions per game.
- Nicknames are up to 20 characters, names up to 40, and questions up to 140.
- Time limits range from 5 to 600 seconds.
- The Node server limits each network address to 10 new games and 300 joins a minute. The Worker applies a best-effort limit on creating games.
- Anyone with the link can create games. If you publish the address widely, add a Cloudflare rate-limiting rule or an Access policy.
- The organiser's control key is stored in their browser. If they switch device or clear browser data, they lose control of that game.
- There are no accounts and no tracking. The only personal data is the nicknames guests type, kept for the life of a game.

## Licence

No licence has been chosen yet, so all rights are reserved by default. Add a `LICENSE` file if you want others to use or change the code.

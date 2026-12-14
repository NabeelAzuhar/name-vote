# Name Vote

A Kahoot-style live game for choosing a name. No dependencies; needs Node 18+.

```
npm start          # http://localhost:3000
npm test           # plays a full game against the server
```

## How it works
1. The organiser opens `/host.html`, adds the candidate names and one or more questions (each with a time limit), and creates the game.
2. The lobby shows a game code and QR code. Guests scan it or enter the code on the home page, pick a nickname and wait.
3. The organiser starts a question. Everyone votes (one vote each, changeable until time runs out) and sees the top 5 names live. Ranks 1 to 3 are highlighted.
4. When the timer ends, or the organiser ends it early, the result stays on screen until the organiser moves on. After the last question everyone sees the winners of every round.

## Notes
- Phones must reach the server. On the same wifi, open the host page and the QR code will use your LAN address automatically when you browse via `localhost`. For the internet, deploy it and set `PUBLIC_URL=https://your-host` so the QR code uses that address.
- State is in memory. Restarting the server ends all games. Games expire after 12 hours.
- Run a single server instance (rooms are not shared between instances).
- Limits: 500 guests, 100 names, 30 questions per game.

## Putting it on the internet

### Cloudflare (free plan, recommended)
Runs without your computer. Each game lives in a Durable Object, which is saved after every change and survives restarts. Updates are pushed over WebSockets.

```
npm install
npm run dev:cf        # try it locally at http://localhost:8787
npm run test:cf       # smoke test against the local worker (second terminal)
npx wrangler login    # once, opens your browser
npm run deploy:cf     # publishes to https://name-vote.<your-account>.workers.dev
```
- Static pages are served free by Workers Assets. Only `/api/*` runs Worker code.
- Check Cloudflare's current free-plan limits for Workers and Durable Objects before a big event.
- Anyone with the link can create games. Add a Cloudflare rate-limiting rule or Access policy if that matters.

### Any Node or Docker host
The `Dockerfile` and `fly.toml` run the Node version (clients poll once a second). It must be a single always-on instance with `TRUST_PROXY=1` behind a proxy. Free tiers that sleep will lose games.

Built-in protection (Node version): 10 games per minute and 300 joins per minute per address, 300 games at once, 500 guests per game.

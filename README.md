# Ludo Nova

Ludo Nova is a 2v2 team Ludo game I built for the browser. Two teams — Red + Yellow against Green + Blue — each race all eight of their tokens home, with the usual dice rolls, captures, safe squares and home lanes.

I wanted it to feel like a complete game rather than just a board with dice, so it has offline play, local pass-and-play, AI opponents, online matchmaking, private rooms with friends, profiles, match history and reconnect handling.

## What's included

- **Offline vs Computer** — play a full match against AI opponents on Easy, Medium or Hard.
- **Pass & Play** — share one device; a pass screen hides the board between turns so the next player can take over.
- **Online matchmaking** — join the queue and get seated into a four-player room. Quick-match rooms use Classic rules.
- **Private rooms** — create a room, share the six-character code or invite link, and start once all four seats are full. The host can pick Classic or Arrow rules.
- **Reconnect support** — if someone drops mid-match, their seat is held for a grace period and AI covers their turns so the game doesn't stall. They can jump back in when they return.
- **Profiles and history** — pick a name and avatar; online results and stats are stored on the server, while offline stats and history stay in the browser.
- **Small extras** — turn timer, emoji reactions, sound toggle, light/dark theme, in-game rules sheet and an installable PWA build.

## Classic and Arrow modes

Classic is the default Ludo ruleset.

Arrow follows the Ludo Star reference board (`docs/reference/ludo-star-arrow.png`). Each color has one curved arrow on the track, three squares before its home-lane entry (position 48). When that color's own token finishes its dice move exactly on its curved arrow square, it automatically jumps into the first square of its own home lane (position 51), skipping positions 49 and 50, and grants that player an extra roll. Only the matching color can use the arrow, skipped squares are never landed on (so nothing there is captured), and the jump ends on a safe home-lane square. The arrow bonus is tracked as a separate bonus reason from the six bonus (multiple conditions still grant only one extra roll per action). The four small diagonal arrows at the inner corners are visual direction guides for the normal clockwise step only — they never add movement or extra turns. The AI values the shortcuts and bonus turns, and Classic mode has no curved shortcuts or arrow bonuses.

## How it's put together

This is an npm-workspaces monorepo:

- `shared/` — framework-free TypeScript game code: board geometry, rules engine, move generation, AI and shared types. Used by both the client and the server.
- `server/` — Express REST API plus Socket.IO game server. Handles rooms, matchmaking, authoritative move validation, turn timers, reconnect grace periods and storage (Postgres or in-memory).
- `client/` — React + Vite app with the board, animations, screens, local storage and service worker/PWA setup.

Because the same engine runs in both places, legal moves and shortcut resolution are computed identically, and the server only ever accepts a token choice that exists in its own authoritative legal-move list.

## Running locally

You'll need Node.js 20.19 or newer and npm.

```bash
npm install
npm run dev
```

That starts both apps together:

- Client: `http://localhost:5173`
- Server: `http://localhost:4000`

The Vite dev server proxies `/api` and `/socket.io` to the server, so you can open the client URL and everything just works.

## Configuration

The server reads these environment variables from the shell or a `.env` file in `server/` (or the folder you start it from):

| Variable | Default | Purpose |
| --- | --- | --- |
| `PORT` | `4000` | HTTP / Socket.IO port |
| `HOST` | `0.0.0.0` | Interface to bind |
| `DATABASE_URL` | unset | Postgres connection string; falls back to in-memory storage if unset or unreachable |
| `CLIENT_ORIGIN` | allow all | Comma-separated allowed origins for CORS |
| `TURN_SECONDS` | `30` | Seconds allowed per turn |
| `RECONNECT_GRACE_SECONDS` | `30` | How long a disconnected player's seat is held |

On the client side, `VITE_DEV_SERVER` changes the dev proxy target if your server isn't on `http://localhost:4000`.

Without `DATABASE_URL`, the server uses an in-memory store — handy for development, but profiles and match history reset whenever it restarts. With Postgres configured, the server creates its tables on startup.

## Scripts

Run these from the repo root:

```bash
npm run dev            # client + server in watch mode
npm run dev:client     # client only
npm run dev:server     # server only
npm run typecheck      # type-check all three workspaces
npm test               # shared engine tests + server tests
npm run test:engine    # shared tests only
npm run test:server    # server tests only
npm run build          # build client and type-check server
npm start              # run server; serves client/dist if it exists
```

For a single-origin production-style run, `npm run build` followed by `npm start` serves the built client from the server at `http://localhost:4000`.

## Tests

The shared suite covers the rules engine, Arrow Mode shortcuts and guards, Classic regression checks, AI move choices and full AI-vs-AI match simulations.

The server suite boots real Socket.IO servers and covers matchmaking, private rooms, authoritative moves, rematches, reconnect takeover, turn timers and the REST profile endpoints. The Postgres integration test is skipped unless `TEST_DATABASE_URL` points at a test database.

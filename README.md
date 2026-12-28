# Ludo Nova

A 2v2 team Ludo game for the browser. You can play against the computer, pass the device around, or hop into a private room or online matchmaking with friends.

The board rules, AI and move validation live in a shared TypeScript package, so the client and server stay in sync. There are two rule sets: Classic and Arrow. Arrow adds shortcut squares to the track — I couldn't find an official Ludo Star rule sheet for it, so that layout is my own take and is explained in the in-game rules.

## Stack

React + Vite on the front, Express + Socket.IO on the back, and a shared package in `shared/` for the engine and AI. It uses Postgres when `DATABASE_URL` is set, otherwise it falls back to in-memory storage.

## Running locally

```bash
npm install
npm run dev
```

Client runs on `http://localhost:5173` and the server on `http://localhost:4000`.

```bash
npm test
npm run typecheck
npm run build
```

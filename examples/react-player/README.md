# React live player (example)

A React component that plays a kino composition **live from its composition
data** — no exported MP4 involved.

`Player.tsx` fetches the normalized composition from a running kino
`serve()` server (`GET /api/live-comp`), then draws every frame in the
browser with the same `FrameDraw` code the frame-engine export uses
(`dist/browser/frame-draw.js`). Scrubbing is free because a frame is a pure
function of time; audio is the server's one global mix WAV
(`/api/mix.wav`), synced to the clock. Fonts and images are loaded from the
server's `/api/font` / `/api/asset` endpoints.

## Run

1. Build kino once (so `dist/browser/frame-draw.js` exists):

   ```bash
   pnpm exec tsup   # in the kino repo root
   ```

2. Serve a composition (watch is on by default — edits restart the server
   and this player will pick them up on reload):

   ```bash
   npx kino preview my-composition.ts --port 3401
   ```

3. Install and start this example:

   ```bash
   npm install
   npm run dev
   ```

4. Open the Vite URL with the server base as a query param (default
   `http://localhost:3401`):

   ```
   http://localhost:5173/?server=http://localhost:3401
   ```

## Embedding

`LivePlayer` needs only a `server` base URL prop. The server must be
reachable from the browser (same host or CORS-enabled); in production,
serve the API and the app from one origin or proxy `/api/*` to kino.

This folder is intentionally self-contained (its own `package.json`) so the
React dependency never lands in kino itself.

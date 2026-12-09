# Live preview

`serve()` puts a composition in a browser and keeps it there while you edit.

```ts
import { composition, serve } from "@glitchoff/kino";

const video = composition({ width: 1080, height: 1920 })
  .scene({ duration: 5 }, (s) => s.text("Hello", { x: "center", y: "center" }))
  .build();

await serve(video, { port: 3333 });
```

```bash
npx tsx watch my-composition.ts   # edit, save, the page reloads
```

Or from the CLI, against a composition file:

```bash
npx kino preview composition.ts
npx kino preview composition.ts --port 4000 --height 480
```

## One player: the live canvas (`/live`)

There used to be a second player that sought a small all-keyframe proxy; it is
gone. `/live` is the preview: the browser draws every frame itself, so scrubbing
is free and nothing is rendered until you ask for a frame. The **Export** button
(top right) renders the full-size MP4 through cached segments — a re-export
after an edit only re-encodes what changed.

`/live` skips the proxy entirely: the browser draws every frame itself on a
canvas, using the same `FrameDraw` code as the frame-engine export (served at
`/api/frame-draw.js` from `dist/browser/frame-draw.js`). The server resolves
the composition exactly like `render()` — TTS, isolation, Takumi — normalizes
it, and rewrites local image and font files to localhost URLs
(`/api/live-comp`, `/api/asset/:n`, `/api/font/:n`, plus `/api/font/default`
for the bundled Inter). Scrubbing is free because a frame is a pure function
of time.

Audio is one global mix WAV (`/api/mix.wav`), rendered once through the usual
mix graph and kept in sync with the clock: seeking sets its position.

Because the drawing code is the frame engine's, its
[limits](./rendering.md#frame-engine-v1-limits) apply — video elements and
scene transitions are outside the subset and error in the page, with no
fallback player behind them. Render those with `render()` instead.

There is no proxy build to wait for: the browser draws the frame you ask
for, when you ask for it.

## HMR

`serve()` writes a boot id on start, and the page polls it. When the id changes
the page reloads. `npx kino preview <file>` watches the composition's folder
itself (code files only; `--no-watch` disables): saving restarts the server
child, the new boot id reloads the page in place — playhead position included —
and the audio mix re-keys by content hash so a stale mix is never served
against a new cut. Under `serve()` called from your own script, an external
watcher (`tsx watch`, `node --watch`, `nodemon`) does the same job.

On `/live`, narration lines whose TTS audio is not in the cache yet do not
block the preview: their caption chips show as dashed **TTS not rendered**
placeholders, and clicking one synthesizes just that line (Piper by default, or
the line's own command engine) and reloads the preview with its audio.

### TTS modes in preview (`ttsMode`)

| Mode | Behaviour |
| --- | --- |
| `"skip"` (default) | Unrendered lines stay dashed placeholders; no synthesis blocks the preview. Click a chip to render one line. |
| `"background"` | Like `"skip"`, plus a background queue synthesizes the missing lines right away. Each finished batch invalidates the cached live build, so lines appear in the mix without a restart. Synthesis is incremental — rendered audio lands in the shared cache and survives restarts. |
| `"preview"` | Unrendered lines are synthesized with `previewTts` (default built-in Piper) — a cheap local stand-in voice so every line is audible without touching the real engines. Point `previewTts` at e.g. a local KittenTTS command engine. Preview audio never marks a real line rendered. |
| `"await"` | Synthesize everything before the first `/live` response. Render-equivalent behaviour; slow on a cold cache. |

```ts
await serve(video, { port: 3333, ttsMode: "background" });
```

Keep heavy TTS servers (remote GPU boxes) running and pointed at by
`serverUrl` + `headers`: background mode reuses the same long-lived
server for every line, and cached lines are never re-spoken.

This governs specs still present in the composition at serve time. A
script that `await`s `voice()` handles while building synthesizes
eagerly at import — before `serve()` runs — so for preview-first
scripts prefer declarative `say(text, spec)` lines and let sizing
happen at render time.

The composition is rebuilt when the process restarts, so what you see is always
what the file says.

Pass `reload: false` to turn the poll off, which is what you want behind a
reverse proxy or when you drive the page yourself.

## Options

| Option | Default | Meaning |
| --- | --- | --- |
| `port` | `3333` | First port tried; the next 20 are used if it is taken |
| `height` | `360` | Height for `POST /api/render` without `?full=1` (the Export button always renders full size) |
| `dir` | `.kino-serve` | Where the segment cache and live mix live |
| `reload` | `true` | Poll for a restart and reload the page |
| `ttsMode` | `"skip"` | `"skip"` / `"background"` / `"await"` — see [TTS modes](#tts-modes-in-preview-ttsmode) |
| `encoder`, `crf`, `preset`, `engine` | — | Passed through to the Export render. `engine` does not change the preview: `/live` always uses the frame-draw code |

`serve()` resolves to a handle:

```ts
const handle = await serve(video, { port: 3333 });
console.log(handle.url);   // http://localhost:3333
await handle.close();      // stops the server
```

## What it is not

No editor, no file tree, no project management. It serves one composition and
shows it. Editing happens in your editor, which already has syntax highlighting,
go-to-definition and everything else a text box in a browser would have to
reinvent.

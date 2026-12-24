# Getting started

Kino is a TypeScript library that renders a composition to MP4. You describe
scenes, elements and timing; by default kino compiles that to an FFmpeg filter
graph, and the optional frame engine (`engine: "frames"`) draws each frame
itself instead — see [Rendering](./rendering.md#render-engines).

Every page here ends with a cheaper way to see the result before a full encode:
a dry run, a text measurement, or a scrubbed frame.

# Installation

```bash
pnpm add @glitchoff/kino   # or: npm install @glitchoff/kino
```

FFmpeg is resolved automatically, in this order:

1. an explicit `ffmpegPath` / `--ffmpeg-path`,
2. the `FFMPEG_PATH` environment variable,
3. the `ffmpeg-static` binary imported from `node_modules` (installed with
   kino — normally the one that runs),
4. a system-installed `ffmpeg` on `PATH`.

Point it somewhere else with `--ffmpeg-path` or `FFMPEG_PATH`. Run
`npx kino setup ffmpeg` to verify the binary kino will use. There is no
bundled drawtext build to download any more: the frames engine draws text
itself (skia-canvas). `drawtext` is only needed by text elements rendered
through the ffmpeg filtergraph engine and by `captionImages()` — those
paths error clearly if the resolved binary lacks the filter; pass a
drawtext-capable build (libfreetype + libharfbuzz) via `--ffmpeg-path` for
them.

## Optional pieces

Nothing below is required. Each one enables a single feature.

| Feature | Needs | Setup |
| --- | --- | --- |
| `s.html()` | Chrome or Chromium | `npx puppeteer browsers install chrome` |
| `s.html()` without a browser | nothing extra | already installed with kino (`takumi-js`) |
| `s.tak()` | nothing | built in |
| Narration (`tts()`, `s.say()`) | [Piper](https://github.com/OHF-Voice/piper1-gpl) on `PATH` | see [Sound](#sound) |
| Word-level caption alignment | an aligner | see [Captions](#captions) |
| GPU caption text (`render: "gpu"`) | the `gpucap` binary | `npx kino setup gpucap` |

Using Obscura instead of Chrome is covered in [Rendering](#rendering).

### GPU caption text

`gpucap` is a small Rust binary that draws caption text through a GPU glyph
atlas instead of ffmpeg's `drawtext`.

```bash
npx kino setup gpucap      # downloads the binary for this platform
```

It is not automatically faster. On a real 5:16 chapter it rendered 10%
*slower* than `drawtext` (238 s against 216 s), because each caption becomes a
PNG that is written, read back, decoded and uploaded. Measure before switching a
chapter over. See [Content](./content.md#measure-before-you-switch).

Without it, captions render with `drawtext` exactly as before. The feature is
opt-in and its absence is never an error. To build it yourself:

```bash
cd rust/gpucap && cargo build --release   # needs Rust; see rust-toolchain.toml
```

Then either put `gpucap` on `PATH`, or point `gpuTextPath` at it. The toolchain
is pinned in `rust-toolchain.toml` and the crates in `Cargo.lock`, so a local
build matches the released one.

See [Content](./content.md#gpu-text-opt-in) for the options.

---

---

## Your first video

```typescript
import { composition, fadeIn, render } from "@glitchoff/kino";

const video = composition({ width: 1920, height: 1080, fps: 30 })
  .scene({ duration: 5, background: "#0f172a" }, (scene) =>
    scene.text("Welcome to Kino", {
      fontSize: 64,
      color: "#38bdf8",
      x: "center",
      y: "center",
      animation: { opacity: fadeIn(0.6) },
    })
  )
  .build();

await render(video, { output: "./welcome.mp4" });
```

The same file runs from the command line as `npx kino welcome.ts -o out.mp4`, as
long as it has a default export. To iterate before rendering, use
`npx kino preview welcome.ts`: it opens the `/live` player in the browser, where
the browser draws each frame itself (no proxy build), and by default watches the
code files beside the composition — saving one restarts the preview and the
page reloads in place, playhead preserved. Pass `--no-watch` to disable the watcher.

---

## Where to go next

The rest of the guide is in reading order. Each page stands alone if you already
know what you are looking for.

| Page | Covers |
| --- | --- |
| [Compositions](./compositions.md) | Scenes, the builder, reusable parts |
| [Content](./content.md) | Text, images, video, shapes, HTML, captions |
| [Look](./look.md) | Colour grading, compositing, animation, transitions |
| [Sound](./sound.md) | Narration, music, ducking |
| [Checking your work](./checking.md) | Dry runs, `inspect()`, `measureText()`, preview |
| [Rendering](./rendering.md) | Render engines, the CLI, from code, hardware, browsers |

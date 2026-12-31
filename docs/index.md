# Kino Documentation

Kino is a TypeScript library that renders video compositions to MP4 through
FFmpeg. By default it compiles a composition to a filter graph; with the frame
engine (`engine: "frames"`) it draws each frame itself. See
[Rendering](./rendering.md#render-engines).

A composition can be checked before it is rendered. `inspect()` reports what is
wrong with it, `measureText()` measures text exactly without a render, and
`Preview` scrubs one at ~30 ms a frame, so a mistake costs a second rather than
a full encode.

## Topics, in reading order

The guides build on each other, and the reference pages sit at the end.

Start with [Getting started](./getting-started.md), which covers install and
your first render.

The guides that follow cover [Compositions](./compositions.md) (scenes, the
builder, reusable pieces), [Content](./content.md) (text, images, video,
shapes, HTML, captions), [Look](./look.md) (grades, blends, masks, animation
helpers, keyframes), [Sound](./sound.md) (narration from TTS, music tracks,
ducking, loudnorm), [Checking your work](./checking.md) (`inspect()`,
measurement and previews before a full encode), [Folder structure guide](./folder-compositions.md) (project folders: scaffold, auto-registered media, git save points), [Rendering](./rendering.md)
(the frame and ffmpeg engines, incremental renders, post-render passes such as
`loudnorm`, and low-level `ffmpeg()`), and the [Command line](./cli.md) (every
flag, the segment cache, `kino docs`).

The reference pages are the [Programmatic API](./api-reference.md) (every
exported function and option), the [Composition shape](./schema-reference.md)
(the underlying data shape: scenes, elements, compositing, grading, animation,
audio), [Live preview](./studio.md) (the local `/live` canvas preview: scrub in
the browser, export the full-size MP4), and [Previews](./previews/) (every
transition and animation helper, rendered).

Every feature on this site has a clip beside it, rendered by the engine from a
real composition. Nothing is a mockup.

Every page is also served as raw markdown. Append `.md` to any URL
(`/content.md`, `/api-reference.md`, …) and `/llms.txt` indexes them all
for agents and scripts.

## Quick example

```typescript
import { composition, render, fadeIn } from "@glitchoff/kino";

const video = composition({ width: 1080, height: 1920, fps: 30 })
  .scene({ duration: 5, background: "#000000" }, (s) =>
    s.text("Hello Kino", {
      fontSize: 72,
      color: "white",
      x: "center",
      y: "center",
      animation: { opacity: fadeIn(0.6) },
    })
  )
  .build();

await render(video, { output: "./out.mp4" });
```

The same file runs from the command line:

```bash
npx kino hello.ts -o out.mp4
```

> **JSON is not an input format.** A composition is authored in code, so options
> are typed, defaults are resolved, and helpers such as `voice()` can be awaited.
> `.json` files are rejected by the CLI. The data shape the builder produces is
> documented in the [Composition Reference](./schema-reference.md).

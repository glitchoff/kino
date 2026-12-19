# Kino

TypeScript video engine. Write compositions in code, render frames with skia-canvas, and encode video with FFmpeg.

[![npm](https://img.shields.io/npm/v/@glitchoff/kino)](https://www.npmjs.com/package/@glitchoff/kino)
[![CI](https://github.com/glitchoff/kino/actions/workflows/ci.yml/badge.svg)](https://github.com/glitchoff/kino/actions/workflows/ci.yml)
[![License: MIT](https://img.shields.io/badge/license-MIT-blue.svg)](./LICENSE)

<p align="center">
  <img src="./assets/readme-demo.gif" alt="Kino demo render" width="640" />
</p>

Kino lets you define video scenes in TypeScript instead of editing a timeline by hand. A composition can include text, images, video, shapes, HTML, audio, captions, transitions, and animations. You can render it from code or from the CLI.

```typescript
import { composition, fadeIn, render } from "@glitchoff/kino";

const video = composition({ width: 1280, height: 720, fps: 30 })
  .scene({ duration: 2.5, background: { type: "gradient", from: "#0f172a", to: "#1e293b" } }, (s) =>
    s.text("Kino", {
      fontSize: 120,
      color: "#38bdf8",
      x: "center",
      y: "(h-text_h)/2-40",
      animation: { opacity: fadeIn(0.5) },
    }).text("Video compositions in TypeScript", {
      fontSize: 42,
      color: "#cbd5e1",
      x: "center",
      y: "(h-text_h)/2+70",
      startAt: 0.4,
      animation: { opacity: fadeIn(0.5) },
    })
  )
  .scene({ duration: 2, background: "#0f172a", transition: { type: "fade", duration: 0.5 } }, (s) =>
    s.text("Scenes. Text. Audio. Captions.", {
      fontSize: 52,
      color: "#f8fafc",
      x: "center",
      y: "center",
      animation: { opacity: fadeIn(0.4) },
    })
  )
  .build();

await render(video, { output: "./out.mp4" });
```

## What it includes

- Composition API with typed scenes and elements
- Text, image, video, shape, and HTML elements
- Audio, captions, TTS, and voice helpers
- Transitions, animations, templates, and z-index layering
- Two render paths: the frame engine (`skia-canvas`) and the FFmpeg filtergraph engine
- CLI for rendering, live preview/serve, docs, setup, and doctor
- `.kino` artifacts for compiled compositions
- Docs site and a large automated test suite

## Install

```bash
pnpm add @glitchoff/kino
# or
npm install @glitchoff/kino
```

FFmpeg is bundled. A browser is only needed for `html` elements. Kino can download Chrome on first use, or you can install it ahead of time:

```bash
npx kino setup
```

## CLI

```bash
npx kino scene.ts -o out.mp4      # render a composition
npx kino scene.ts --dry-run       # compile to a .kino artifact and print the ffmpeg command
npx kino preview scene.ts         # live browser preview
npx kino preview my-video.ts      # open the live preview
```

Render a compiled artifact:

```bash
npx kino scene.kino -o out.mp4
```

## Rendering

`render()` defaults to `auto`. The frame engine draws frames with `skia-canvas` when the composition uses supported features. If a composition needs FFmpeg-only features (for example scene transitions or browser HTML), use `engine: "ffmpeg"`.

For encoder selection, use `encoder` in code or `--encoder` / `--gpu` in the CLI. See [Rendering](./docs/rendering.md).

## Docs

- [Getting started](./docs/getting-started.md)
- [Compositions](./docs/compositions.md)
- [Content](./docs/content.md)
- [Rendering](./docs/rendering.md)
- [API reference](./docs/api-reference.md)
- [Schema reference](./docs/schema-reference.md)

Full docs site source lives in [`docs-site/`](./docs-site/).

## Development

```bash
pnpm install
pnpm build
pnpm typecheck
pnpm test
```

## License

[MIT](./LICENSE)



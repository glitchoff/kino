# Kino

TypeScript library for building videos in code and rendering them to MP4 with FFmpeg.

[![npm](https://img.shields.io/npm/v/@glitchoff/kino)](https://www.npmjs.com/package/@glitchoff/kino)
[![License: MIT](https://img.shields.io/badge/license-MIT-blue.svg)](./LICENSE)

Kino lets you write video compositions as TypeScript. Scenes can contain text, images, video, shapes, HTML, and audio. You get typed options, loops, computed values, transitions, animations, templates, and z-index layering.

GPU hardware encoding is used by default, with CPU fallback. A composition can also be compiled to a self-contained `.kino` artifact and rendered later.

## Install

```bash
pnpm add @glitchoff/kino
# or
npm install @glitchoff/kino
```

FFmpeg is bundled with the package. A browser is only needed for `html` elements. Kino downloads Chrome lazily on first use, or you can install it ahead of time with `npx kino setup`. Use `--browser-path` to point at an existing Chrome.

## Quick example

```typescript
import { composition, fadeIn, render } from "@glitchoff/kino";

const video = composition({ width: 1080, height: 1920, fps: 30 })
  .scene({ duration: 5, background: "#0f172a" }, (s) =>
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

## CLI

```bash
npx kino scene.ts -o out.mp4      # render a composition
npx kino scene.ts --dry-run       # compile to a .kino artifact and print the ffmpeg command
npx kino preview scene.ts         # live browser preview (watched by default; --no-watch disables)
npx kino studio                   # open the visual editor
npx kino setup                    # pre-download Chrome for html elements
```

`.kino` artifacts can also be rendered directly:

```bash
npx kino scene.kino -o out.mp4
```

## Docs

- [Getting started](./docs/getting-started.md)
- [Schema reference](./docs/schema-reference.md)
- [API reference](./docs/api-reference.md)
- [Kino Studio guide](./docs/studio.md)

## Docs site

The docs in `docs/` are also published as an Astro site from `docs-site/`.

```bash
cd docs-site
pnpm install
pnpm dev
pnpm build
```

Cloudflare Pages settings:

- Root directory: `docs-site`
- Build command: `pnpm build`
- Deploy command: leave the default (`npx wrangler deploy`)

## License

MIT

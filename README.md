# Kino

A TypeScript library that compiles video compositions to MP4 through FFmpeg.

Compositions are written in TypeScript, with types, loops and computed values, rather than edited as JSON. Scenes hold elements (text / image / video / shape / html) and audio, with 11 built-in transitions, per-element animations, reusable templates, and z-index layering. GPU hardware encoding is the default, with automatic CPU fallback. A composition can also be compiled to a self-contained `.kino` artifact and rendered offline anywhere.

> JSON is not an input format. Compositions are authored in TypeScript so
> options are typed, defaults resolve, and helpers like `voice()` can be awaited.
> See [Code Compositions](./docs/getting-started.md#-code-compositions).

## Installation

```bash
pnpm add @glitchoff/kino   # or: npm install @glitchoff/kino
```

Nothing is downloaded at install time. FFmpeg is bundled with the package (drawtext-enabled on Linux). A browser is only needed for `html` elements — Kino downloads Chrome lazily on first use, or you can pre-install it with `npx kino setup`. Use `--browser-path` to point at an existing Chrome instead.

## Usage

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

CLI:

```bash
npx kino scene.ts -o out.mp4      # render a code composition
npx kino scene.json -o out.mp4    # JSON still works
npx kino scene.ts --dry-run       # compile to a .kino artifact, print the ffmpeg command
npx kino preview scene.ts         # /live browser preview, watched by default (--no-watch disables)
npx kino studio                   # open the visual editor
npx kino setup                     # pre-download Chrome for html elements
```

## Documentation

- [Getting Started](./docs/getting-started.md)
- [Schema Reference](./docs/schema-reference.md)
- [API Reference](./docs/api-reference.md)
- [Kino Studio Guide](./docs/studio.md)

## Docs site

The documentation is also published as a static site (Astro) from `docs-site/`, deployed to Cloudflare Pages via Git integration — no CI workflow needed. `docs-site/` is an isolated workspace with its own `pnpm-lock.yaml`, so it never pulls the library's dependencies.

```bash
cd docs-site
pnpm install     # one-time setup
pnpm dev         # local preview
pnpm build       # produce ./dist
```

Cloudflare Pages build settings (connect this repo in the dashboard):

- **Root directory:** `docs-site`
- **Build command:** `pnpm build`
- **Deploy command:** leave default (`npx wrangler deploy`)

## License

MIT

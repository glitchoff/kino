# Sources

External references this project depends on. Verify these when something breaks.

## Upstream

| Source | Used for |
| --- | --- |
| [BtbN/FFmpeg-Builds](https://github.com/BtbN/FFmpeg-Builds) | Static Linux FFmpeg with `drawtext` (libfreetype + libharfbuzz). We track the rolling `n8.1` assets under the `latest` tag. |
| [FFmpeg documentation](https://ffmpeg.org/ffmpeg-filters.html) | Filter behaviour, especially `drawtext` |
| [ffmpeg-static](https://www.npmjs.com/package/ffmpeg-static) | Fallback binary on Windows/macOS |

## Packages we build on

| Package | Role |
| --- | --- |
| `puppeteer-core` + `@puppeteer/browsers` | Rendering `html` elements to PNG; lazy Chrome download |
| `adm-zip` | `.kino` artifact container |
| `xz-decompress` + `tar` | Extracting the bundled FFmpeg without system `tar`/`xz` |
| `hono` + `@hono/node-server` | Studio server |
| `zustand`, `react`, `vite` | Studio UI |
| `tsup` | Library + CLI build |
| `vitest` | Tests |

## CI / delivery

| Source | Used for |
| --- | --- |
| [GitHub Actions](https://docs.github.com/actions) | `ci.yml` (the only workflow) |

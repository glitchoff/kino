# Command line

Kino's CLI renders a composition without writing a script around it. Everything
here is also available programmatically — see the
[API reference](./api-reference.md) — but the CLI is the fastest way to go from
a `.ts` file to an MP4.

```bash
npx kino <file> [options]
```

The input can be:

| Extension | What it is |
| --- | --- |
| `.ts` / `.js` / `.mjs` | A code composition, e.g. `export default composition(...).build()` |
| `.kino` | A pre-compiled artifact, which renders without recompiling |

The CLI does not support JSON compositions. Author in code so options are typed,
defaults resolve, and helpers such as `voice()` can be awaited.

## Folder compositions

A composition can also be a project folder. `kino new <folder>` scaffolds one
(it asks about initializing git for save points on a terminal; `--git` /
`--no-git` decide upfront, non-interactive runs skip it): `index.ts` holds the settings and the
composition, `serve.ts` previews it, and media lives in conventional subfolders.

```bash
npx kino new my-video
npx kino my-video            # render (default output: renders/out.mp4)
npx kino preview my-video    # live studio
npx kino import ~/footage/clip.mp4 --dir my-video   # copies into clips/raw/, prints clips.raw.clip
npx kino version save --dir my-video "first cut"
npx kino version list --dir my-video
npx kino version restore <commit> --dir my-video
```

```
my-video/
├── index.ts       settings (output dir) + the composition (default export)
├── serve.ts       import { serve } …; await serve(comp)
├── assets/        images/ audio/ fonts/ data/
├── clips/         raw/ selects/
├── tts/           per-voice subfolders
├── renders/       finished MP4s (gitignored)
└── cache/         render caches (gitignored)
```

Files under `assets/`, `clips/` and `tts/` are auto-detected and importable
directly — folders mirror into nested objects, filenames are camelCased, and
the values are paths relative to the folder (media is referenced, never copied):

```ts
import { assets, clips, composition, text } from "@glitchoff/kino";

clips.raw.source;    // "clips/raw/source.mp4"
assets.images.poster; // "assets/images/poster.jpg"
```

`index.ts` may export `settings: CompositionSettings` — `output` (default
render path) or `outputDir` (default `renders/`). Precedence: `render()`
options > CLI `-o` > settings > `renders/out.mp4`.

Save points are git commits (`kino version save/list/restore`); restore
auto-saves the current state first, so it is itself undoable. (TTS renders
register as `ttsMedia` — `tts` is the builder function.) See
[Folder structure guide](./folder-compositions.md) for the full guide.

## Doctor

`doctor` checks the local Kino setup and reports what is ready:

```bash
npx kino doctor
```

It prints `PASS`/`WARN`/`FAIL` for the Kino version, FFmpeg, Chrome/Chromium,
and optional Piper/caption/GPU-caption tools. Each warning or failure includes
the exact fix command. The command exits non-zero only when a required check
fails (for example, FFmpeg is missing or cannot run).

## Preview while you work

`preview` serves a live view of a composition in the browser. There is one
player, `/live`, where the browser draws each frame itself with no proxy build.
`/` redirects there. Use it while tuning type, timing or colour, since a full
render per tweak is far too slow to iterate on.

By default `preview` watches the code files beside the composition (debounced,
code extensions only). Saving one restarts the preview server (a crashed child
stays down until the next save), and the page reloads in place with the
playhead preserved. Pass `--no-watch` to turn the watcher off.

The Export button at the top right of `/live` renders the full-size MP4
through cached segments, with a progress bar and elapsed timer while it runs,
then becomes Download. Narration lines whose TTS audio is not rendered yet
do not block the preview: their caption chips show dashed amber TTS not
rendered placeholders, and clicking one synthesizes just that line (Piper by
default, or the line's own command engine).

```bash
npx kino preview composition.ts
npx kino preview composition.ts --port 4000
npx kino preview composition.ts --no-watch
```

| Flag | Default | What it does |
| --- | --- | --- |
| `-p, --port <number>` | `3333` | Port for the preview server |
| `--height <px>` | `360` | Height for `POST /api/render` without `?full=1` (the Export button always renders full size) |
| `--no-watch` | — | Don't restart the preview when a code file beside the composition changes |

`serve` is an alias for `preview`.

## Reading the docs from the terminal

The documentation ships with the package, so it can be read without a browser:

```bash
npx kino docs                          # list every topic
npx kino docs rendering                # print a page
npx kino docs rendering --section "Incremental renders"
npx kino docs sound --section ducking  # case-insensitive, prefix match
```

`kino docs api-reference` is the fastest way to check an option's exact shape,
since guessing from memory gets answers wrong. A missing topic exits
non-zero and lists the topics that do exist; a missing section lists the sections
on that page.

`--preview [height]` on a render is a different thing: it downscales the output
and switches to the ultrafast preset, so you get a rough MP4 in a fraction of
the time. Use `preview` while composing, `--preview` when you want a shareable
file quickly.

```bash
npx kino composition.ts --preview 144     # rough and fast
```

## Render flags

| Flag | Description |
| --- | --- |
| `-o, --output <path>` | Output file (default `./out.mp4`) |
| `-e, --encoder <name>` | `libx264`, `h264_nvenc`, `hevc_nvenc`, `h264_qsv`, `h264_amf`, `h264_videotoolbox`, `auto` |
| `--preset <name>` | Encoder preset, per-encoder — NVENC `p1`–`p7`, x264 `veryfast`/`slow` |
| `--crf <n>` | Quality, `0`–`51`, lower is better (default `20`) |
| `--gpu` | Alias for `--encoder auto`, with CPU fallback |
| `--scene <id>` | Render one scene only, rebased to zero |
| `--cache` | Incremental render: cache each scene segment, re-encode only what changed |
| `--no-cache` | Turn the segment cache off |
| `--cache-dir <path>` | Segment cache location (default `.kino-cache` beside the output) |
| `--preview [height]` | Fast downscaled preview (default `144`) |
| `--dry-run` | Compile and print the FFmpeg command without rendering |
| `--ffmpeg-path <path>` | Use a specific ffmpeg binary |
| `--browser-path <path>` | Chrome/Chromium executable for HTML elements |
| `--no-asset-cache` | Re-download remote assets |
| `--asset-cache-dir <path>` | Remote asset cache location (default `./.kino-cache`) |
| `--unsafe-inline-text` | Disable textfile delivery (apostrophes may render blank) |
| `--verbose` | Show full FFmpeg logs |
| `-h, --help` | Show help |

Rendering a single scene with `--scene` lets you iterate on one beat without
waiting for the whole chapter.

## Setup

Some features need something installed once.

```bash
npx kino setup            # core setup: browser + ffmpeg + gpucap
npx kino setup browser    # Chrome, for HTML elements
npx kino setup ffmpeg     # verify the ffmpeg kino will use (ffmpeg-static from node_modules, FFMPEG_PATH, or system ffmpeg)
npx kino setup gpucap     # optional GPU text renderer for captions
npx kino setup tts        # check for Piper and download voices
npx kino setup captions   # the optional aligner + its model (~317 MB)
```

At render time ffmpeg is resolved in this order: `--ffmpeg-path`, then
`FFMPEG_PATH`, then the `ffmpeg-static` binary imported from
`node_modules`, then system `ffmpeg` on `PATH`. See
[Getting started](./getting-started.md#installation).

Bare `kino setup` runs the core downloadable pieces (browser, ffmpeg, gpucap).
TTS and captions are optional and run separately because they need Piper or a
large model download.

`setup captions` installs `mms-forced-align`, which times captions against real
audio instead of spreading words evenly across the line. Captions work without
it — see [Content](./content.md#captions).

The browser is also installed automatically on the first render that contains an
HTML element, so `setup browser` is only needed if you would rather not have that
download happen mid-render.

## A full example

```bash
# Iterate on one beat.
npx kino preview clips/ch01/ch01.ts

# Check what will actually be run.
npx kino clips/ch01/ch01.ts --dry-run

# Render one scene on the GPU.
npx kino clips/ch01/ch01.ts --scene p04 --gpu -o out/p04.mp4

# Render the chapter.
npx kino clips/ch01/ch01.ts -e h264_nvenc --crf 20 -o out/ch01.mp4
```

---

Next: [Rendering](./rendering.md) covers encoders, quality and how the pipeline
assembles a frame.

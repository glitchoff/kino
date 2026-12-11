# Rendering

The CLI and the `render()` function call the same code. Neither is required by
the other — pick whichever fits how you work.

## Render engines

`render()` composes the picture with one of two engines:

```typescript
await render(comp, { output: "out.mp4" });                    // auto — frame engine, ffmpeg fallback
await render(comp, { output: "out.mp4", engine: "frames" });  // frame engine, always
await render(comp, { output: "out.mp4", engine: "ffmpeg" });  // filtergraph compiler, always
```

The default is `auto`, and auto is frames-only. The frame engine draws each
frame itself, one `t` at a time, on a canvas (skia-canvas in Node). `draw(ctx, t)`
is a pure function of time, so a frame is exact and seekable rather than
whatever a filtergraph produced, and it is fast (no filtergraph graph build or
per-element resampling per frame). ffmpeg then only decodes, encodes and muxes;
the audio still mixes through the existing graph to one WAV. When a composition
uses features the frame engine cannot draw yet (scene transitions,
browser HTML), auto fails with an error naming
the blocker. There is no silent fallback. Pass `engine: "ffmpeg"` explicitly
for those compositions. An explicit `cache: true` also selects the ffmpeg
segmented path (see below), unless `engine: "frames"` is set too. Everything
else on this page — the segment cache, GPU text, hardware acceleration —
describes the ffmpeg engine unless stated otherwise.

The frame engine's v1 scope is colour, gradient and image backgrounds, image,
shape, text and video elements (including karaoke `captionWords`), and `tak:` HTML via
its pre-rendered PNGs. Video elements are drawn from ffmpeg-decoded stills at each
timestamp. The CLI takes `--engine <frames|ffmpeg|auto>`.

### Frame engine v1 limits

| Feature | Behaviour |
| --- | --- |
| Video elements | drawn from ffmpeg-decoded stills (the `/live` browser draws a seeked `HTMLVideoElement`); `trimStart`/`speed` honoured, `cuts`/`keep` remapping and `loop` warn and are skipped. `yt:` video throws |
| Video backgrounds | drawn from ffmpeg-decoded stills at scene-local time (cover fit); `loop` warns and is skipped |
| Scene transitions | throws — use hard cuts or the ffmpeg engine |
| Layer transitions, blends, masks, grades, chroma key, `blur`, `motionBlur` | warns once and skips the effect |
| `transitionTo` paired handovers (slides) | supported: resolved per scene in the frame draw, same shared clock/easing as the ffmpeg path |
| Remote `http(s)://` and `data:` sources — images, backgrounds, audio, fonts | supported: prestaged to disk through the shared downloader/cache before drawing/mixing (the browser preview loads URLs directly) |
| `yt:` sources | prestaged through yt-dlp when `ytdlp: true` (images, video, backgrounds, audio); without it, throws the same enable-`--ytdlp` error as compile |
| Browser `html` elements (non-`tak:`) | throws — use `tak:` markup or the ffmpeg engine |
| Expression-string positions, e.g. `"(h-text_h)/2+320"` | not evaluated — use numbers, percentages, or named positions such as `"center"` and `"bottom-140"` |

Post-render `passes` still run after a frame-engine render. The scene segment
cache does not apply there: the audio mixes once globally and there are no
per-scene segments to reuse, so `cache: true` selects the ffmpeg segmented
path instead — unless `engine: "frames"` is also set, which wins and ignores
the cache. See [Incremental renders](#incremental-renders).

The same limits apply at `/live`, the one preview player `serve()` serves
(`/` redirects there): the browser draws frames with the frame-engine code and
there is no proxy player behind it, so a composition outside this subset errors
in the page — render it with `render()` instead. The audio mix there is keyed
by content hash, so an edit never serves a stale mix. See
[Live preview](./studio.md).

## The CLI

```bash
npx kino composition.ts -o out.mp4
npx kino composition.ts --dry-run          # print the ffmpeg command
npx kino composition.ts --preview          # fast 144p render
npx kino composition.ts --crf 18           # higher quality (default 20)
npx kino composition.ts --scene intro      # one scene only, by id
npx kino out.kino -o out.mp4               # a pre-compiled artifact
```

| Flag | Purpose |
| --- | --- |
| `-o, --output <path>` | Where the video goes |
| `--dry-run` | Print the ffmpeg command and exit |
| `--preview [height]` | Downscaled render — composites at that height, not full size |
| `--crf <n>` | Encoder quality, 0–51, lower is better. Default 20 |
| `--preset <name>` | Encoder preset (x264, NVENC p1–p7, …) |
| `-e, --encoder <name>` | Video encoder (`libx264`, `h264_nvenc`, `h264_qsv`, `h264_amf`, `h264_videotoolbox`, `auto`). `auto` probes for a GPU encoder and falls back to `libx264` — see [Hardware acceleration](#hardware-acceleration) |
| `--gpu` | Alias for `--encoder auto` |
| `--scale-cuda` | Resample scaled elements and key chroma-keyed elements on the GPU (`scale_cuda` / `chromakey_cuda`). Default off — see [Hardware acceleration](#hardware-acceleration) |
| `--no-prescale-stills` | Disable pre-scaling still image elements to their drawn size at staging. On by default: a looped still is resampled once instead of on every frame |
| `--scene <id>` | Render only this scene, by id (its timeline is rebased to zero) |
| `--ffmpeg-path <path>` | Override the ffmpeg binary |
| `--browser <engine>` | `chrome`, `obscura`, or `auto` for `html` elements |
| `--browser-url <url>` | CDP endpoint for Obscura |
| `--browser-path <path>` | Chrome/Chromium executable for `html` elements |
| `--no-asset-cache` | Re-download remote assets instead of using the on-disk cache (caching downloaded assets is on by default) |
| `--asset-cache-dir <path>` | Directory for the remote asset cache (default `./.kino-cache`) |
| `--cache` | Incremental render — see [Incremental renders](#incremental-renders) |
| `--no-cache` | Disable the segment cache |
| `--cache-dir <path>` | Where cached scene segments live |
| `--ytdlp` | Allow `yt:` sources |
| `--ytdlp-cookies <file>` | Netscape cookie jar passed to yt-dlp as `--cookies` |
| `--unsafe-inline-text` | Disable textfile delivery for text (apostrophes may render blank) |
| `--verbose` | Show the ffmpeg command and its output |

`--preview` composites at the preview size. Backgrounds, images, text and
overlays are all built for the smaller frame, so the work per frame scales down
with the resolution. Earlier versions did full-resolution work and downscaled at
the very end, which made a 144p preview cost as much as a 1080p render.

The scene graph is unchanged: same elements, same order, same timing, same
grade. A preview shows what the full render will, at a lower pixel grid.
Fine detail (a 1.5px stroke, a sub-pixel text offset) can round differently.

## Incremental renders

The segment cache belongs to the ffmpeg engine; the frame engine ignores it
(see [Render engines](#render-engines)).

```bash
npx kino composition.ts --cache              # cache each scene segment
npx kino composition.ts --cache --cache-dir .segments
```

```typescript
await render(comp, { output: "out.mp4", cache: true });
// second run after editing one scene:
// [kino] cached render: 1 segment(s) reused, 2 rendered
```

`cache: true` (or `--cache`) renders each scene as its own segment, keyed by a
hash of that scene's content, and joins the segments with `-f concat -c copy`.
Re-running after an edit re-encodes only the segments that changed.

A transition makes a scene and its neighbour one unit. A fade draws from
both scenes, so segment N renders scenes N-1 and N together and keeps only the
slice it owns. Editing scene N therefore invalidates segment N and segment N+1,
never the whole timeline. Segments own abutting slices `[start_i, start_{i+1})`,
so the join reproduces the timeline exactly.

A one-shot render is slower with the cache, since it runs one ffmpeg per segment
plus a concat pass. It pays off from the second render onward.
- Not compatible with `preview`, which composites at a smaller frame.
- The cache never garbage-collects. It lives in `cacheDir` (default
  `.kino-cache/` beside the output); delete that directory to reclaim space.

`render()` returns `{ output, reused, rendered }` so a caller can report what
was skipped.

## Post-render passes

A pass is an extra FFmpeg run applied to the finished file. Video is
stream-copied, so a pass costs seconds, not a re-encode.

```typescript
await render(comp, {
  output: "out.mp4",
  passes: [{ type: "loudnorm", i: -16, tp: -1.5 }],
});
```

Passes run in order, each reading the previous pass's output. A failed pass
leaves the original render untouched: every pass writes to scratch and the
result is moved into place only on success.

| Pass | What it does |
| --- | --- |
| `{ type: "loudnorm", i?, tp?, lra? }` | EBU R128 loudness normalisation, **two-pass** |
| `{ type: "audioFilter", filter }` | Any audio-only filter chain, e.g. `alimiter=limit=0.9` |
| `{ type: "raw", args }` | Arbitrary FFmpeg arguments — the escape hatch |
| `{ type: "speed", factor }` | Retimes the whole file — **the only pass that re-encodes video** |

`loudnorm` measures before it applies. Single-pass loudnorm guesses from the
start of the file and drifts; that is how a clip ships 19 dB quiet while its
duration and peak both look right. The pass runs `-f null` first, reads the
measured I/TP/LRA/threshold, then applies them with `linear=true`.

With `cache: true`, passes run on the joined file rather than per segment.
Normalising each segment separately would give every scene its own target.

## Low-level FFmpeg

`ffmpeg()` runs arbitrary FFmpeg arguments through kino's own binary — the
bundled, drawtext-enabled build — so a command that works here works in a
composition.

```typescript
import { ffmpeg } from "@glitchoff/kino";

await ffmpeg({ input: "in.mp4", output: "out.mp4", args: ["-c:v", "libx264", "-crf", "18"] });

// A command that only measures has no output.
const { stderr } = await ffmpeg({ input: "in.mp4", args: ["-af", "ebur128", "-f", "null", "-"] });

// Print the command instead of running it.
const { command } = await ffmpeg({ input: "in.mp4", output: "out.mp4", args: ["-c", "copy"], dryRun: true });
```

Order is fixed: `-hide_banner`, `-y`, input, your args, output. It does not
compile, validate or cache — it is a spawn with kino's conventions attached. If
you reach for it on every render, that is a signal the feature belongs in
`passes`.

## From code

```typescript
import { render, exportComposition } from "@glitchoff/kino";

await render(comp, { output: "out.mp4" });

// Or take what you need — each output is independent
const { frames, video, preview } = await exportComposition(comp, {
  frames: [0, 1.5, { at: 3, name: "title" }],
  video: "out.mp4",
  preview: 144,
});
```

Stills are cheap — a frame costs a seek, not a render. Each comes back as
`{ at, path, data }` with `data` a `data:image/png;base64,…` URL.

## Hardware acceleration

`encoder: "auto"` probes the machine and picks the best available GPU encoder
(NVENC, QSV, AMF, VideoToolbox, VAAPI), falling back to `libx264`.

`scaleCuda: true` (or `--scale-cuda`) additionally resamples scaled elements
with `scale_cuda` and keys chroma-keyed elements with `chromakey_cuda`, each
behind a runtime probe of the actual ffmpeg binary. It is **off by default**:
on graphs with CPU-only filters (`drawtext`, `zoompan`) the per-element
upload/download round trip costs more than the resize saves, and a 36 s 1080p bench measured slower with it on (44.5 s vs 39.1 s). A pure
still-image composite with no CPU-only filters is where it pays. The key step
alone is the exception — `chromakey_cuda` measured ~4× faster than the CPU
`chromakey` at 1080p to null — but it converts to yuv420p before upload, so it
stays opt-in rather than silently changing keyed edges, and end to end at
720×1280 a 3 s keyed-element render measured slower with it (3.48 s vs 2.68 s
CPU with NVENC at full power; 6.1 s vs 4.4 s on a weak charger). `KINO_SCALE_CUDA=0` disables both probes.

## Browsers for `html` elements

| `--browser` | Behaviour |
| --- | --- |
| `chrome` (default) | Chrome or Chromium via Puppeteer |
| `obscura` | Connect to a running [Obscura](https://docs.obscura.sh/) over CDP |
| `auto` | Obscura when one is reachable, Chrome otherwise |

`npx kino setup obscura` installs one locally. Obscura speaks the Chrome DevTools
Protocol, so the page code is unchanged; kino connects and disconnects rather
than launching, so a render never kills your instance.

Remember that `s.tak()` needs none of this.

---
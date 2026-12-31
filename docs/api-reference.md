# Programmatic API Reference

```typescript
import {
  composition, render, compile, exportComposition,
  inspect, measureText, Preview,
} from "@glitchoff/kino";
import type { KinoComposition, RenderOptions, CompileResult, VideoEncoder } from "@glitchoff/kino";
```

`render()` and `compile()` accept a plain `KinoComposition` — whether parsed from
JSON, built with `composition()`, or wrapped in `defineComposition()`. They all
produce the same data shape.

**Contents**

| Section | What it covers |
| --- | --- |
| [Builder](#builder) | `composition()`, scenes, element factories, animation |
| [Rendering](#rendering) | `render()`, `compile()`, `exportComposition()`, `RenderOptions` |
| [Checking a composition](#checking-a-composition) | `inspect()`, `measureText()` — no render |
| [Live preview](#live-preview) | `Preview.open()` — proxy scrubbing; `serve()` — the `/live` canvas player |
| [Captions](#captions) | `captions()`, `captionElements()`, `captionImages()`, `toSrt()` |
| [Audio tracks](#audio-tracks) | Tracks, ducking, narration |
| [Artifacts](#the-kino-artifact-format) | The `.kino` zip format |
| [Validation](#validatecompositioncomposition) | `validateComposition()`, errors |

---

## Builder

A small, chainable API that emits a plain `KinoComposition`, indistinguishable
downstream from JSON-parsed data.

```typescript
import { composition, text, image, fadeIn } from "@glitchoff/kino";

const video = composition({ width: 1080, height: 1920, fps: 30 })
  .scene({ duration: 8, background: "#0f172a" }, (s) =>
    s
      .text("Title", { fontSize: 84, color: "#fff", x: "center", animation: { opacity: fadeIn(0.6) } })
      .image("./a.jpg", { width: 640, x: "center", startAt: 2 })
  )
  // Transitions belong to the arriving scene; the first scene cannot have one.
  .scene({ duration: 3, background: "#111827", transition: { type: "fade", duration: 0.6 } }, (s) =>
    s.text("End", { fontSize: 72, color: "#fff", x: "center", y: "center" })
  )
  .build();
```

### `composition(options)`

| Option | Type | Notes |
| --- | --- | --- |
| `width` | `number \| string` | Canvas width |
| `height` | `number \| string` | Canvas height |
| `fps` | `number \| string` | Frame rate |
| `audio` | `AudioTrack \| AudioTrack[]` | Audio bed |
| `templates` | `KinoTemplate[]` | Reusable element templates |

Returns a `CompositionBuilder`.

### `CompositionBuilder`

| Method | Description |
| --- | --- |
| `.scene(options, cb?)` | Add a scene; `cb` receives a `SceneBuilder` |
| `.addScene(scene)` | Append a raw `KinoScene` |
| `.addScenes(scenes)` | Append several raw scenes |
| `.audio(tracks)` | Set the audio bed |
| `.template(t)` | Register a template |
| `.build()` | Return the `KinoComposition` |

`SceneOptions` accepts `id`, `duration`, `background`, `transition` (either a
`KinoTransitionType` string, which expands to `{ type, duration: 0.5 }`, or a full
`KinoTransition` object), and `align`.

`align` decides where a transition's time comes from: `"overlap"` (default) pulls
the arriving scene earlier so the two blend, shortening the composition;
`"after"` keeps every scene at its planned start and runs the transition in the
gap, lengthening it. Use `"after"` when narration or captions were timed against
the scene plan — under `"overlap"` every later cue shifts earlier by the sum of
the transitions before it.

### Layer transitions

Every element accepts `transition`, which is independent of the scene transition:

```typescript
s.image("./panel.jpg", { transition: { in: "pageFlip", duration: 0.6 } });
```

Types: `fade`, `slideLeft|Right|Up|Down`, `pushLeft|Right|Up|Down`,
`wipeLeft|Right|Up|Down`, `zoomIn`, `zoomOut`, `pageFlip`, `pageFlipUp`. Each end
is set separately (`in` / `out`), and a bare string sets both. `anchor: "scene"`
measures the ramps from the scene rather than the element's own window. See
[look.md](./look.md#layer-transitions) for how each one reads.

### Paired handovers

`transition` moves one layer against its backdrop. To make two layers replace
each other as a single motion, give the outgoing one a `transitionTo` naming the
incoming layer by `id`:

```typescript
s.image("./a.jpg", { id: "shot1", duration: 2,
                     transitionTo: { id: "shot2", type: "slideLeft", duration: 0.2 } });
s.image("./b.jpg", { id: "shot2", startAt: 1.8 });
```

The move runs over the last `duration` seconds of the outgoing layer's window.
Both layers share one clock and one easing, so their displacements always sum to
one frame extent — the frame is covered throughout, with no gap and no backdrop
showing through. Only the four slides pair. See
[look.md](./look.md#paired-transitions).

### Audio tracks

```typescript
composition()
  .audio([
    { src: "./music.mp3", id: "music", volume: 0.6, loop: true, duck: true },
    { src: "./voice.wav", id: "voice" },
  ]);
```

| Field | Type | Description |
| --- | --- | --- |
| `src` | `string \| TtsSpec` | File, URL, or `tts()` spec |
| `id` | `string` | Names the track so another can duck under it |
| `startTime` | `number \| string` | When it begins in the composition |
| `offset` | `number \| string` | Where to start inside the source |
| `duration` | `number \| string` | How much of the source to use |
| `volume` | `number \| string` | Gain. `1` is unchanged |
| `loop` | `boolean` | Repeat the source to fill the composition |
| `fadeIn` / `fadeOut` | `number \| string` | Seconds |
| `duck` | `boolean \| DuckConfig` | Drop this track under speech |

**Ducking.** `duck: true` lowers a track whenever a speech track — anything from
`tts()` or `s.say()` — is audible. Name specific tracks instead:

```typescript
{ src: "./music.mp3", id: "music", duck: { by: "voice", amount: 0.25 } }
```

| `DuckConfig` | Default | Description |
| --- | --- | --- |
| `by` | every speech track | Track id, or an array of them |
| `amount` | `0.3` | Level to drop **to**, so `0.3` means 30% |
| `attack` | `0.02` | Seconds to ramp down when speech starts |
| `release` | `0.4` | Seconds to ramp back up. Longer stops it pumping between sentences |
| `threshold` | `0.02` | Sidechain level that counts as speech (sidechain mode) |
| `vad` | off | `true` or `{ threshold, minSilence, minSpeech, pad }` for VAD-gated (real) ducking |

It uses `sidechaincompress`, so it follows the actual speech envelope and needs
no word timings. With `vad: true`, Silero VAD (ONNX, ~2 MB, cached under
`KINO_CACHE/vad`) detects speech presence and gates the key — cleaner than raw
level (no pumping on breaths/noise). Requires optional `onnxruntime-node`. `amount` is a target, not a guarantee; deeper `amount` always ducks further.

### `SceneBuilder`

| Method | Description |
| --- | --- |
| `.text(content, options?)` | Add a text element |
| `.image(src, options?)` | Add an image element |
| `.video(src, options?)` | Add a video element |
| `.html(markup, options)` | Add an HTML element (`width`/`height` required) |
| `.add(element)` | Add any raw element |
| `.addAll(elements)` | Add several elements |

### Element factories

The same helpers are exported standalone and return the element directly, which
is convenient with `map`:

```typescript
import { composition, text } from "@glitchoff/kino";

composition().scene({ duration: 3 }, (s) =>
  s.addAll(["One", "Two"].map((label, i) => text(label, { startAt: i, duration: 1 })))
);
```

`text()`, `image()`, `video()`, `html()` — options mirror the composition fields,
with `color` → `fontColor` and `align` → `textAlign`.

#### Chroma key

`image()` and `video()` accept `chromaKey` to key out a background colour
(green/blue screen). The layer is composited in RGBA, so the keyed pixels become
transparent instead of black.

```typescript
s.video("./greenscreen.mp4", {
  width: 1280,
  height: 720,
  fit: "cover",
  chromaKey: { color: "#00ff00", similarity: 0.15, blend: 0.1, despill: true },
});
```

| Field | Default | Meaning |
| --- | --- | --- |
| `color` | `"#00ff00"` | Key colour to remove. `true` keys green with defaults. |
| `similarity` | `0.01` | How close to the key colour counts as background (0–1). Raise for uneven lighting. |
| `blend` | `0` | Softens the edge between keyed and kept pixels (0–1). |
| `despill` | `false` | Removes colour bleed from the key colour on the subject. |

#### Background removal

`image()` accepts `removeBg` to cut the subject out and keep alpha. The model is
downloaded on first use and cached (not bundled). See [Background removal](./bg-remove.md).

```typescript
s.image("./photo.jpg", { removeBg: true });
s.image("./photo.jpg", { removeBg: "silueta" });
s.image("./photo.jpg", { removeBg: { engine: "birefnet-lite" } });
```

Engines: `u2net` (default, fast), `silueta` (smaller), `birefnet-lite` (best edge on busy backgrounds). Standalone: `import { removeBackground } from "@glitchoff/kino/bg-remove"`.

For the "cutout slides in, then full image reveals" pattern, `s.popOver()` builds the layers for you:

```typescript
s.popOver({
  base: "./a.jpg",
  over: "./b.jpg",
  x: 0, y: 0, width: 720, height: 1280, fit: "cover",
  direction: "left", // left | right | up | down
  duration: 0.25,
  at: 0.4,
  removeBg: "u2net",
});
```

### Blending and masks

Every element accepts `blend` and `mask` (see `BaseElement`).

```typescript
export type BlendMode =
  | "normal" | "multiply" | "screen" | "overlay" | "softlight" | "hardlight"
  | "difference" | "exclusion" | "darken" | "lighten" | "add";

export interface ElementMask {
  shape?: "rect" | "ellipse" | "linear";
  src?: string;                                  // luma matte
  direction?: "up" | "down" | "left" | "right";  // for `linear`
  feather?: number;                              // pixels
  invert?: boolean;
}
```

An element with either option is compiled as its own subgraph: it is placed on
a transparent full-frame canvas, masked, then blended or alpha-composited onto
the frame. An unknown `blend` mode, or a `mask` with neither `shape` nor `src`,
is rejected by validation rather than reaching ffmpeg.

### Colour grading

`ColorAdjust` is used by `BaseElement.grade` and by `KinoComposition.grade`.
`composition({ grade })` and `.grade(color)` set the composition-level one.

```typescript
export interface ColorAdjust {
  brightness?: number;      // -1..1
  contrast?: number;        // 0..3
  saturation?: number;      // 0..3
  hue?: number;             // degrees
  gamma?: number;           // 0.1..10
  lift?: number | [number, number, number];
  gain?: number | [number, number, number];
  lut?: string;             // .cube file or URL
  lutInterp?: "nearest" | "trilinear" | "tetrahedral" | "pyramid" | "prism";
  curves?: { master?: CurvePoints; red?: CurvePoints; green?: CurvePoints; blue?: CurvePoints };
  balance?: {
    shadows?: [number, number, number];
    midtones?: [number, number, number];
    highlights?: [number, number, number];
    preserveLightness?: boolean;
  };
}
```

Filters are emitted in a fixed order — `lut3d` → `curves` → `colorlevels` →
`colorbalance` → `eq` → `hue` — so the same numbers look the same wherever they
are used. `isNeutralColor()` reports whether a grade would change nothing, and
a neutral grade emits no filter.

`buildColorFilter(grade, stageAsset?)`, `buildCurvesFilter(curves)` and
`curvePointsExpression(points)` are exported for building graphs by hand.

### Blur

`BaseElement.blur` — a Gaussian radius in pixels, or `{ sigma, layers }` to
chain passes instead of raising the radius.

```typescript
s.image("./page.png", { width: 1400, blur: 30 });
s.image("./page.png", { width: 1400, blur: { sigma: 2, layers: 3 } });
```

Emitted as `gblur=sigma=N`, chained after the scale filter so the radius is in
drawn pixels, and before any chroma key. A blurred element is forced onto the
RGBA path: on an opaque layer `gblur` softens the element's edges into a black
rectangle rather than into transparency.

`resolveBlur(value)` and `buildBlurFilter(blur)` are exported for callers that
need the same normalisation. Preview renders skip the filter — the frame is
smaller, so the same sigma would read as a heavier blur.

### Motion blur

`BaseElement.motionBlur` — a sample count, or `{ samples, shutter }` where
`shutter` is the open fraction of a frame (`0.5` = 180°).

```typescript
s.text("Title", { animation: { x: { from: -400, to: 0 } }, motionBlur: 8 });
```

The element is rendered to its own layer as usual and `tmix` averages the last
N frames of that layer. Sampling N sub-frame positions and combining them with
`blend` was tried first and abandoned: ffmpeg smears the whole frame past two
RGBA inputs, and `mix` averages alpha too, making the element translucent
rather than smeared.

`resolveMotionBlur(value)` and `shutterFromDegrees(deg)` are exported for
callers that need the same normalisation.

### Animation helpers

| Helper | Returns | Preview |
| --- | --- | --- |
| `animate({ from, to, duration, delay?, easing? })` | `AnimationValue` | — |
| `fadeIn(duration = 0.5, easing = "easeOut")` | opacity 0 → 1 | <video src="/previews/animation-fadeIn.mp4" muted loop autoplay playsinline width="160"></video> |
| `fadeOut(duration = 0.5, easing = "easeIn")` | opacity 1 → 0 | <video src="/previews/animation-fadeOut.mp4" muted loop autoplay playsinline width="160"></video> |
| `slideIn(axis, distance, duration = 0.5, easing = "easeOut")` | position offset → 0 | <video src="/previews/animation-slideIn.mp4" muted loop autoplay playsinline width="160"></video> |
| `popIn(duration = 0.4, easing = "easeOut")` | scale 0.8 → 1 | <video src="/previews/animation-popIn.mp4" muted loop autoplay playsinline width="160"></video> |

### `defineComposition(composition)`

Identity function that types a plain object literal as `KinoComposition`:

```typescript
import { defineComposition } from "@glitchoff/kino";

export default defineComposition({
  width: 1080,
  scenes: [{ duration: 5, elements: [{ type: "text", content: "Hi" }] }],
});
```

### `toComposition(input)`

Accepts a builder or a plain object and always returns a `KinoComposition`
(calling `.build()` when needed).

## Live preview

### `Preview.open(composition, options?)`

Compiles once and renders a small proxy, so frames can be pulled one at a time
without paying for a compile or a full-size decode each time. This is the
scrubbing API.

```typescript
import { Preview } from "@glitchoff/kino";

const preview = await Preview.open(comp, { height: 360 });

const frame = await preview.frame(3.2);
frame.url;   // data:image/png;base64,… — drop straight into an <img>
frame.data;  // the same bytes as a Buffer
frame.ms;    // how long that frame took

await preview.frames([1, 2, 3]);  // several, reusing the session
preview.close();
```

| Option | Type | Description |
| --- | --- | --- |
| `height` | `number` | Proxy height in pixels. Default 360 |
| `format` | `"png" \| "jpg"` | Default `png` |
| `ffmpegPath` | `string` | Override the binary |
| `frameCacheMB` | `number` | RAM budget (MB) for the decoded-frame cache, so a resident seek is an array lookup; a clip larger than the budget keeps its first part resident and seeks the proxy for the rest. Default 512; `0` disables the cache |
| `scratchDir` | `string` | Where scratch (proxy, extracted assets) may live. Defaults to `.kino/` in the cwd |
| `live` | `boolean` | **Experimental.** Composite frames live with ffmpeg instead of building a proxy. Default `false` — the proxy path is the recommended one. Not the `serve()` `/live` page |

**Cost.** Measured on a 10-second 640×360 composition: opening a session is
~570 ms (compile plus proxy render), then each frame is ~30 ms. `exportComposition({ frames })`
costs ~200 ms per frame for the same composition, so a session is roughly 5×
cheaper from the second frame onward.

The proxy is deliberately small and lossy — a preview is for judging layout and
timing, not colour. Render with `render()` when it looks right.

`previewFrames(comp, timestamps, options)` is the one-shot form: open, sample,
close.

### `serve(composition, options?)`

Serves a composition for browser preview and resolves to a handle
(`{ port, url, close() }`) once listening. One player: `/live` draws frames in
the browser with the frame-engine draw code — no proxy build — with audio as
one global mix WAV synced to the clock; `/` redirects there. Unrendered TTS
lines appear as click-to-render placeholders in the timeline instead of
blocking the preview. The
[frame-engine limits](./rendering.md#frame-engine-v1-limits) apply at `/live`;
compositions outside that subset error in the page (render them with
`render()`). See [Live preview](./studio.md).

```typescript
import { serve } from "@glitchoff/kino";

const handle = await serve(comp, { port: 3333 });
console.log(handle.url);   // http://localhost:3333
await handle.close();      // stops the server
```

| Option | Type | Description |
| --- | --- | --- |
| `port` | `number` | First port tried; the next 20 are tried if it is taken. Default 3333 |
| `height` | `number` | Height for `POST /api/render` without `?full=1`, in pixels. Default 360 |
| `reload` | `boolean` | Poll the boot id and reload the page when the server restarts (HMR under a watcher). Default `true` |
| `dir` | `string` | Directory for the segment cache and live mix. Default `.kino-serve` beside the cwd |

`ServeOptions` extends `RenderOptions` without `output`, `cache` and
`cacheDir` — serve chooses those itself. Picture-affecting options
(`encoder`, `crf`, `preset`, `engine`, …) pass through to the Export render;
`engine` does not change the preview — `/live` always uses the frame-draw
code.

---

## Folder compositions

A composition may be a project folder (see [Folder structure guide](./folder-compositions.md)):
`index.ts` holds settings and the composition, and files under `assets/`,
`clips/` and `tts/` auto-register as importable variables. CLI equivalent:
`kino new <folder>`, `kino <folder>`, `kino preview <folder>`.

### `assets`, `clips`, `ttsMedia`

Lazy media registries over the project root (see `registerProject`), scanned
recursively on first access. Folders mirror into nested objects, filenames
are camelCased, values are root-relative paths. Media is referenced, never
copied. A name collision is a load-time error.

```ts
import { assets, clips, ttsMedia } from "@glitchoff/kino";

clips.raw.source;          // "clips/raw/source.mp4"
assets.images.poster;      // "assets/images/poster.jpg"
ttsMedia.enUs.intro;       // "tts/en-us/intro.wav"
```

`ttsMedia` is named distinctly because `tts` is the TTS builder function.

### `registerProject(dir)` / `projectRoot()`

Set (or read) the active project root. The CLI/preview do this automatically
before importing the entry — the folder itself, or a file's folder in
single-file mode. In hand-written scripts, call it (or set
`KINO_PROJECT_ROOT`) before importing anything that reads the registries.

### `scanMediaGroup(root, group)` / `mediaVarName(name)`

`scanMediaGroup` runs the scan for one group (`"assets" | "clips" | "tts"`)
and returns the nested registry object. `mediaVarName` is the filename →
variable-name conversion (`my-clip.mp4` → `myClip`).

### `initCompositionFolder(dir)`

Scaffolds a folder composition: conventional subdirectories
(`assets/images|audio|fonts|data`, `clips/raw|selects`, `tts/`, `renders/`,
`cache/`), starter `index.ts` + `serve.ts`, and a `.gitignore`. A git repo is
created **only** with `{ git: true }` — scaffolding never initializes one
implicitly (the CLI asks on a TTY, honors `--git`/`--no-git`, and skips
otherwise). Returns `{ root, createdDirs, starterEntry, gitInitialized }`.
Backs `kino new <folder>`.

### `resolveCompositionInput(input)` / `compositionPaths(root)`

Resolve a file-or-folder input to `{ entry, root, isFolder }` (folder entries
tried in order: `index.*`, `composition.*`, `main.*`). `compositionPaths`
returns the absolute conventional locations under a root.

### `CompositionSettings`

What `index.ts` may export as `settings`: `output` (default render path,
root-relative) and `outputDir` (default `"renders"`). Precedence: `render()`
options > CLI `-o` > settings > `<outputDir>/out.mp4`.

### `versionSave(dir, message?)` / `versionList(dir)` / `versionRestore(dir, ref)`

Git-backed save points. `versionSave` commits current sources (index.ts,
serve.ts, comp.ts, assets/, clips/, tts/) and returns the short hash (HEAD if
nothing changed). `versionList` returns `git log --oneline` (empty on a fresh
repo). `versionRestore` auto-saves dirty state first, then checks out the
ref — commit the restore with `versionSave` to make it a new save point.
CLI equivalents: `kino version save|list|restore [--dir <folder>]`.

---

## Checking a composition

### `inspect(composition, options?)`

Describes a composition without rendering it: scene timing, element geometry in
frame pixels, and the layout problems that would otherwise only show up as a bad
frame.

```typescript
import { composition, inspect } from "@glitchoff/kino";

const report = await inspect(comp);

report.width;      // 1920
report.duration;   // 12.5
report.scenes;     // [{ id, start, duration, transition?, elements: [...] }]
report.issues;     // [{ severity, code, message, sceneId?, elementId? }]
```

Each element reports its resolved bounding box, timing, and — for text — the
measured width of its widest line and how many lines it wrapped to:

```typescript
report.scenes[0].elements[0];
// {
//   type: "text",
//   box: { x: 258, y: 142, width: 125, height: 77 },
//   position: { x: "center", y: "center" },   // what you wrote
//   start: 0, end: 3, duration: 3,
//   text: { lines: 1, widestLine: 128, measured: "font" },
// }
```

`position` keeps the value you wrote; `box` is what it resolves to. Boxes are
checked against a real render: a left-aligned element lands exactly on its `x`
and `y`, and centred text is within the width of the glyph side bearings.

**Issues reported**

| Code | Severity | Meaning |
| --- | --- | --- |
| `text-wider-than-frame` | error | A line is wider than the frame |
| `text-outside-frame` | warning | The text box crosses a frame edge |
| `element-outside-frame` | warning | An image, video or HTML box crosses an edge |
| `element-outlives-scene` | warning | The element ends after its scene and gets cut off |
| `element-overlap` | warning | Two elements in one scene collide |
| `missing-source` | error | An image or video path does not exist |
| `transition-longer-than-scene` | error | A transition cannot complete |
| `invalid-composition` | error | Schema errors; geometry is not reported |

Text width is read from the font's own advance tables, which is the number
drawtext uses for `text_w` — so the boxes line up with the render rather than
approximating it. `inspect()` is synchronous and never starts ffmpeg or a
browser.

`inspect` never writes a file and never starts a browser.

### `measureText(text, options?)`

The measurement behind `inspect`, exposed for laying out text yourself.

```typescript
const { width, height, source } = measureText("Maybe", { fontSize: 64 });
// { width: 202.9, height: 76.8, source: "font" }
```

| Option | Type | Description |
| --- | --- | --- |
| `fontSize` | `number` | Pixels. Default 48 |
| `fontFile` | `string` | Defaults to the bundled Inter, matching the renderer |

Synchronous and exact: it sums the glyph advance widths out of the font file,
so it costs microseconds rather than an ffmpeg process per string. `width` is
the *advance* drawtext reports as `text_w`, which includes the side bearings —
not the ink extent, which is a couple of pixels narrower.

`source` is `"font"` when the advance was read from the file, or `"estimate"`
when the font could not be loaded and it fell back to the character-class
estimator. The estimator is visibly wrong: on `"WWWW"` at 64px it reports 205px
where the real advance is 250px.

Also exported: `measureTexts(texts, options)` for many strings at once,
`measureSpace(options)` for the width of a single space, and
`defaultFontFile()`.

Use `estimateTextWidth` when you want a rough number with no font file at hand;
use `measureText` when the number has to match the render.

### `listBundledFonts()`

Display names of the bundled font families available in this build, sorted —
the names `fontFamily` accepts on a text element (see [Content](./content.md#fonts)).

```typescript
import { listBundledFonts } from "@glitchoff/kino";

listBundledFonts(); // ["Alfa Slab One", "Anton", "Archivo Black", …]
```

Only families whose default font file is present in the bundle are listed.

### `resolveBundledFont(name)`

Resolves a bundled family name (`"Bebas Neue"`, case-insensitive) or a bare
bundled filename (`"Poppins-Bold.ttf"`, for an exact weight or italic) to an
absolute path. Returns `undefined` when nothing bundled matches — callers
then treat the value as an ordinary user path. This is the resolution the
normalizer applies to `fontFamily` (and to a bundled `fontFile`) before
either engine draws the text.

```typescript
import { resolveBundledFont } from "@glitchoff/kino";

resolveBundledFont("Poppins");        // …/assets/fonts/Poppins-Regular.ttf
resolveBundledFont("Poppins-Bold.ttf"); // …/assets/fonts/Poppins-Bold.ttf
resolveBundledFont("./fonts/mine.ttf"); // undefined — not bundled
```

---

## Captions

### `captions(source, options?)`

Turns a measured line or `WordTiming[]` into timed caption elements. Returns
`TextElement[]` using `drawtext`, with `karaoke` as the default style.

### `captionsAsync(source, options?)`

Same, but aligns words to real audio first when the optional aligner is
installed, and falls back to even timing when it is not.

### `captionImages(timings, options)`

Word-level karaoke as pre-rendered images. Returns `ImageElement[]`, one per
word, timed to that word's span. Use this instead of `style: "karaoke"` when the
caption track is long: `karaoke` re-renders the line for every word, which
stalls past roughly six lines, while swapping images costs the same per frame
regardless of word count.

```typescript
import { captionImages } from "@glitchoff/kino";

const frames = await captionImages(timings, {
  width: 2560, height: 280,
  displayWidth: 1280, displayHeight: 140,
  dir: "/tmp/karaoke-frames",
  fontSize: 132,
  wordsPerLine: 5,
  color: "#ffffff",
  highlight: "#f5b544",
});
```

| Option | Type | Default | Description |
| --- | --- | --- | --- |
| `width` | `number` | — | PNG width. Rasterise at 2x the display size for crisp text |
| `height` | `number` | — | PNG height |
| `displayWidth` | `number` | `width` | On-screen width |
| `displayHeight` | `number` | `height` | On-screen height |
| `dir` | `string` | — | Where the PNGs are written |
| `fontFile` | `string` | system font | Font used to draw the line |
| `ffmpegPath` | `string` | bundled ffmpeg | Binary used for rendering |
| `x` | `number` | `0` | Strip position on the frame |
| `y` | `number` | `0` | Strip position on the frame |

Also accepts the `CaptionOptions` shared with `captions()`: `wordsPerLine`
(4), `fontSize` (56), `color` (`#f8fafc`), `highlight` (`#38bdf8`), `hold`,
`zIndex`, `at`, plus the per-word animation options `highlightScale`,
`highlightScramble`, `wordAnim`, `highlightWords` and `fontGradient` (see "Per-word
animation" in [content](./content.md#per-word-animation-wordanim)).

Pass every timing at once. Lines are grouped and each line's hold is trimmed
against the following line, so calling this per line stacks captions on screen.

### SRT export

#### `toSrt(elements)`

Formats caption elements as an SRT document — one cue per element, numbered
sequentially, with `HH:MM:SS,mmm` stamps. Feed it the output of `captions()` /
`captionsAsync()`; grouping and per-word timing are already resolved there.
Empty input yields an empty string.

```typescript
import { toSrt, captionsAsync } from "@glitchoff/kino";

const cap = await captionsAsync(line);
const srt = toSrt(cap);   // "1\n00:00:00,000 --> 00:00:01,520\nWhere the\n\n…"
```

#### `exportSrt(elements, out)`

Writes the SRT to `out`, creating parent directories, and returns the document.
Nothing is written when there are no cues.

```typescript
exportSrt(cap, "narration.srt");
```

#### `srtTimestamp(seconds)`

The stamp formatter on its own: `srtTimestamp(61.234)` → `"00:01:01,234"`.

### Presets

#### `CAPTION_PRESETS`

The built-in looks: `shout`, `shout-band`, `karaoke-pop`, `band-green`,
`band-white`, `billboard`, `plain`. Each is a `CaptionPreset` -
a `CaptionOptions` bundle plus a bundled `fontFile`.

#### `captions(line, { preset })`

`preset` is accepted by `captions()`, `captionsAsync()` and `captionElements()`.
It resolves *under* the other options, so anything you pass explicitly wins.

#### `resolveCaptionPreset(name, options?, frameWidth?, text?)`

Merges a preset under `options`. Pass `frameWidth` and `text` to also fit the
result; without them the preset still resolves, but a large font can overflow.

#### `fitFontSize(words, fontSize, frameWidth, fontFile?, widthRatio?)`

Largest size at or below `fontSize` at which the widest word fits. Returns
`fontSize` unchanged when it already fits.

#### `isCaptionPresetName(name)`

Type guard. Unknown preset names throw at render time rather than silently
falling back.

### `widthRatio`

Builder-only field on `TextElement`, in `(0, 1]`. The normalizer resolves it to
a pixel `maxWidth` once the canvas size is known — captions are built inside a
scene callback, before `build()`, so the frame width is not available when the
element is created. Prefer it over `maxWidth` when the same element may render
at more than one frame size, since previews composite on a smaller frame.

---

## Rendering

### `exportComposition(composition, options)`

Exports a composition in whichever forms you ask for. Each output is
independent, so asking for stills never encodes a video.

```typescript
import { composition, exportComposition } from "@glitchoff/kino";

const { frames, video, preview } = await exportComposition(comp, {
  frames: [0, 1.5, { at: 3, name: "title" }],  // stills, by seek
  video: "out.mp4",                             // full quality
  preview: 144,                                 // 144p, `previewOutput` names it
});
```

| Option | Type | Description |
| --- | --- | --- |
| `video` | `string` | Output path for the full-quality render |
| `preview` | `boolean \| number` | Fast downscaled render, by height |
| `previewOutput` | `string` | Preview path. Default `preview.mp4` |
| `frames` | `(number \| { at, name?, format? })[]` | Stills to write |
| `frameDir` | `string` | Where stills go. Default the working directory |

Returns `{ video?, preview?, frames? }` — only what you asked for.

Each still comes back as `{ at, path, data }`. `data` is a
`data:image/png;base64,…` URL, ready to pass to a vision model or an upload
without reading the file again.

**Stills are cheap.** A frame costs a seek, not a render: on a 20-second
640×360 composition, one frame took ~75–190 ms against ~1.1 s for the video.
The cost is compiling, not seeking, so ask for several timestamps in one call
rather than calling repeatedly.

`frames` needs a composition, not a `.kino` path — a compiled artifact cannot be
seeked by scene.

---

### `compile(composition, options?)`

Compiles a `KinoComposition` object into a portable **`.kino` artifact** (a zip archive) containing the full FFmpeg command, all text files, and every asset file the composition references — using relative paths only.

Any `http(s)` asset or font URLs referenced by the composition (backgrounds, image/video elements, `fontFile`, audio tracks) are **downloaded at compile time** into the archive (their MIME type determines the staged extension). Local paths are copied in as-is. The resulting artifact is fully self-contained and renders **offline**, with no network access at render time. If `encoder` is omitted or `"auto"`, `compile()` probes the host ffmpeg binary and selects the best available GPU encoder (NVENC → QSV → AMF on Windows, VideoToolbox on macOS, NVENC → QSV → VAAPI on Linux), falling back to `libx264` if none works.

### Signature
```typescript
function compile(
  composition: KinoComposition,
  options?: Partial<RenderOptions>
): CompileResult
```

### Return Value (`CompileResult`)
- `kinoFilePath: string` — Path to the written `.kino` artifact. Defaults to `<output>.kino` (e.g. `out.mp4` → `out.kino`) unless `options.kinoPath` is set.
- `args: string[]` — The portable FFmpeg argument array stored in the artifact (relative paths; the final output element is a portable placeholder filename).
- `filtergraph?: string` — Generated FFmpeg filter complex string.

`compile()` has a filesystem side effect: it creates an ephemeral staging directory, zips it into the `.kino` file, and removes the staging directory — including when it throws partway through.

---

### `render(compositionOrKinoPath, options)`

Accepts either a `KinoComposition` object (compiles it to a `.kino` first) or a path to an existing `.kino` file (extracts and renders without recompiling). Extracts the artifact to a fresh temp directory, spawns `ffmpeg` with that directory as the child process's **cwd** (so the relative paths resolve with zero rewriting), and cleans up afterward. Automatically falls back to CPU `libx264` if a requested GPU hardware encoder is unavailable.

### Signature
```typescript
async function render(
  compositionOrKinoPath: KinoComposition | string,
  options: RenderOptions
): Promise<{ output: string; reused?: number; rendered?: number; passesApplied?: number }>
```

`reused`/`rendered` are present only with `cache: true`; `passesApplied` only when `passes` were requested.

### `RenderOptions`
- `output: string` — Output video file path (e.g., `./out.mp4`).
- `engine?: "ffmpeg" | "frames" | "auto"` — Which renderer composes the picture. Default `"auto"`: the frame engine (draws each frame on a canvas — skia-canvas in Node — with ffmpeg only decoding, encoding and muxing, so frames are exact and seekable), falling back to the ffmpeg filtergraph compiler for compositions it cannot draw yet (scene transitions, remote sources, browser HTML); an explicit `cache: true` also selects the ffmpeg segmented path unless `engine: "frames"` is set. `"frames"` forces the frame engine (v1 limits: video elements and backgrounds drawn from ffmpeg-decoded stills — `trimStart`/`speed` honoured, `cuts`/`keep` and `loop` skipped; no scene transitions, blends, masks or grades; `yt:` sources are not supported). See [Rendering](./rendering.md#render-engines).
- `encoder?: VideoEncoder` — Target video encoder (`"libx264"`, `"h264_nvenc"`, `"hevc_nvenc"`, `"h264_qsv"`, `"h264_amf"`, `"h264_videotoolbox"`, or `"auto"`). Defaults to `"auto"`. With `"auto"`, Kino probes the host's ffmpeg binary and hardware (NVENC → QSV → AMF on Windows, VideoToolbox on macOS, NVENC → QSV → VAAPI on Linux) and picks the first GPU encoder that actually works, falling back to `"libx264"` if none does.
- `preset?: string` — Encoder speed/quality preset. Presets are validated per encoder: NVENC accepts `p1`–`p7` (defaults to `"p2"` when unset or when given an x264-only name like `"veryfast"`), AMF maps to `"speed"`/`"balanced"`/`"quality"` (default `"speed"`), QSV and `libx264` accept x264-style presets (`"veryfast"`, `"ultrafast"`, `"medium"`, `"slow"`, …; default `"veryfast"`), VideoToolbox ignores it.
- `crf?: number` — Encoder quality, 0–51 for libx264 where lower is better. Default `20`, which keeps text crisp; hardware encoders map this to their own quality control.
- `scaleCuda?: boolean` — Resample scaled elements with `scale_cuda` and key chroma-keyed elements with `chromakey_cuda`, each behind a runtime probe of the ffmpeg binary. **Default off**: on graphs with CPU-only filters (`drawtext`, `zoompan`) the per-element GPU round trip measured slower end to end. `KINO_SCALE_CUDA=0` disables both probes.
- `zoomMode?: "auto" | "scale" | "zoompan"` — Which path scale animations take. Unset/`"auto"` uses `zoompan` only when the total scale delta is at least `0.12` and the fractional `scale` path below that (slow ramps judder under `zoompan`'s integer offsets); `"scale"` never uses `zoompan` (smoothest, slowest), `"zoompan"` prefers it whenever a ramp qualifies. `KINO_ZOOM_MODE=scale|zoompan` overrides this from the environment.
- `ffmpegPath?: string` — Custom path to `ffmpeg` binary. Resolution order: explicit `ffmpegPath`, then `FFMPEG_PATH`, then the `ffmpeg-static` binary imported from `node_modules`, then system `ffmpeg` on `PATH`. Run `npx kino setup ffmpeg` to verify the binary kino will use.
- `verbose?: boolean` — Set to `true` to log FFmpeg command and stream output.
- `kinoPath?: string` — Where `compile()` writes the `.kino` artifact. Defaults to `<output>.kino`.
- `unsafeInlineText?: boolean` — **Dangerous.** When set, text is passed to drawtext inline via the `text=` option instead of a `textfile`, bypassing the `.kino` text mechanism. Text containing apostrophes (or other special characters) may render blank on some platforms with no error. Only use if you cannot write temp files. `render()` prints a warning when enabled.
- `browserPath?: string` — Custom Chrome/Chromium executable path for `HtmlElement` compilation. If omitted, Puppeteer uses its bundled browser or automatically installs Chrome when needed.
- `browser?: "chrome" | "obscura" | "auto"` — Which engine rasterises `HtmlElement`s. Defaults to `"chrome"`. `"obscura"` connects to a running [Obscura](https://docs.obscura.sh/) instance; `"auto"` uses Obscura when one is reachable and Chrome otherwise.
- `browserUrl?: string` — Obscura's CDP endpoint. Defaults to `OBSCURA_URL`, then `http://127.0.0.1:9222`.
- `takumiRenders?: Map<unknown, string>` — Pre-rendered PNGs for `tak:` markup, keyed by element. `compile()` is synchronous and Takumi is not, so `render()`/`exportComposition()` produce these automatically; direct `compile()` callers pass their own.
- `gpuText?: boolean | number` — Render caption text through a GPU glyph atlas instead of `drawtext`. `false` (default) keeps every caption on `drawtext`; `true` sends every caption to the GPU; a **number is a cap**, so only a caption track with more lines than that switches. A caption's own `render` option wins over this. Needs the `gpucap` binary — see `gpuTextPath`. Without it, the GPU path falls back to `drawtext` and logs once.
- `gpuTextThreshold?: number` — Line count at which `render: "auto"` picks the GPU path. Default `20`.
- `gpuTextPath?: string` — Path to the `gpucap` binary. Defaults to `gpucap` on `PATH`, then the binary shipped in `bin/<platform>-<arch>/`. A path given here that does not exist **throws**, because it is a configuration mistake; every other failure falls back to `drawtext`.

> **The GPU path is not automatically faster.** Measured on a 5:16 chapter at 720×1280 it was 10% *slower* than `drawtext` (238 s against 216 s) — a caption costs 22 ms plus a PNG round-trip, against a filtergraph that runs entirely inside ffmpeg. Time both before switching. See [Content](./content.md#measure-before-you-switch).
- `preview?: boolean | number` — Fast preview mode. `true` means 144p; a number sets the height in pixels (width follows the source aspect). The composition **composites at the preview size**, so per-frame cost scales with the resolution, while the scene graph is otherwise unchanged; fine detail (a 1.5px stroke, a sub-pixel text offset) can round differently. The encoder also switches to `ultrafast` unless `preset` is given.
- `assetCache?: boolean` — Cache remote assets on disk, keyed by a SHA-256 of the URL, so re-renders skip the download. Defaults to `true`.
- `assetCacheDir?: string` — Where the asset cache lives. Defaults to `.kino-cache/` in the working directory, falling back to `~/.cache/kino/assets` if that is not writable.
- `cache?: boolean` — Render as cached scene segments and join them with `-c copy`. **Opt-in**, and ffmpeg-engine only (`engine: "frames"` ignores it). Each segment is keyed by a hash of its scene, so editing one scene re-renders only the segments containing it (a transition couples neighbouring scenes, so at most two). Costs a second pass, so a one-shot render is faster without it; not compatible with `preview`.
- `cacheDir?: string` — Where cached scene segments live. Default `.kino-cache/` beside the output; the cache never garbage-collects, so delete the directory to reclaim space.
- `passes?: Pass[]` — Post-render passes applied in order to the finished file (video is stream-copied, so a pass costs seconds; the `speed` pass is the exception and re-encodes). With `cache: true` they run on the joined file, not per segment. See [Rendering](./rendering.md#post-render-passes).
- `scene?: string` — Render only this scene, by id; its timeline is rebased to zero.
- `ram?: boolean` — Keep render scratch (staging files, caption PNGs, extracted artifacts) in memory instead of on disk. **Opt-in, default off.** On Windows there is no built-in RAM disk, so `KINO_RAMDISK` must name one or this falls back to disk with a warning.
- `prescaleStills?: boolean` — Pre-scale still image elements to their drawn size once at staging time instead of resampling the looped source every frame. **Default on**; `false` (or `KINO_PRESCALE_STILLS=0`) disables it, and anything the pre-pass cannot handle (remote sources, videos, `fit: "none"`, failures) falls back to the original source.
- `prescaledAssets?: Map<unknown, string>` — Pre-scaled still assets, keyed by element index. Set by `render()`/`exportComposition()`; direct `compile()` callers may pass their own. See `prescaleStills`.

```typescript
// ~2x faster iteration while authoring
await render(video, { output: "./preview.mp4", preview: true });
await render(video, { output: "./preview.mp4", preview: 480 }); // readable text
```

Puppeteer (via `puppeteer-core`) is an optional capability in practice: it is only invoked when the composition contains an `HtmlElement`, and **no browser is downloaded at install time**. The first time such a composition is compiled, Kino downloads Chrome into the shared cache (`~/.cache/puppeteer`) automatically; run `npx kino setup` (or `npx kino setup browser`) to pre-install it ahead of time. Passing `browserPath` uses the given executable directly and disables the automatic download.

After compilation, an `HtmlElement` is an image asset inside the `.kino` archive. Its `startAt` and `duration` are evaluated by FFmpeg during rendering, so the archived artifact remains portable and offline. Position and scale animations work on the generated image layer; opacity animation is currently not supported reliably for HTML layers.

---

### GPU acceleration and fallback

With `encoder: "auto"` (the default), Kino probes the host ffmpeg binary and hardware before compiling, and selects the best available GPU encoder for the machine (NVENC → QSV → AMF on Windows, VideoToolbox on macOS, NVENC → QSV → VAAPI on Linux). If a requested GPU encoder is unavailable or fails mid-render — or no GPU encoder works at all — Kino logs a warning and falls back to CPU (`libx264`):

```typescript
await render(composition, {
  output: "./out.mp4",
  encoder: "auto" // picks NVENC on NVIDIA machines, falls back to libx264 on CPU-only machines
});
```

---

## The `.kino` artifact format

A `.kino` file is a self-contained zip archive:

```
manifest.json       — { ffmpegArgs: string[], output: string, kinoVersion: string }
text-1.txt, ...     — one file per text element (verbatim UTF-8 content)
asset-1.<ext>, ...  — local image/video/audio/font assets referenced by the composition
remote-1.<ext>, ... — remote http(s) assets downloaded into the archive at compile time (extension from Content-Type)
```

- **Relative paths only.** All `textfile=` and `-i` references inside `manifest.json` are relative filenames (e.g. `text-1.txt`, `asset-1.jpg`, `remote-1.jpg`). No absolute paths, temp-dir names, machine-specific strings, or live URLs live inside the archive, so a `.kino` can be copied across machines and OSes and re-rendered as-is — and renders never touch the network.
- `manifest.ffmpegArgs` ends with a portable output placeholder (e.g. `out.mp4`); `render()` substitutes the real destination when spawning.

### Text Delivery

Text elements are delivered to drawtext via a **textfile** (`textfile='text-N.txt'`) baked into the `.kino` archive. This avoids all drawtext escaping pitfalls — apostrophes, colons, backslashes, and newlines are passed through verbatim and survive platform changes. Only `unsafeInlineText` reverts to inline `text=` delivery.

---

## `validateComposition(composition)`

Validates an unknown or untrusted JSON composition before normalization or compilation. Collects all structural, finite number, range, and property errors across scenes, elements, and animations.

```typescript
import { validateComposition, KinoValidationError } from "@glitchoff/kino";

try {
  validateComposition(userComposition);
} catch (error) {
  if (error instanceof KinoValidationError) {
    // Array of structured path-indexed issues: [{ path: "scenes[2].elements[4].width", message: "Expected a positive number, received -500" }]
    console.log(error.issues);
    console.error(error.message); // Human / agent readable formatted string
  }
}
```

---

### Error handling and schema validation

`normalizeComposition()`, `compile()`, and `render()` run `validateComposition()` at the entry of the pipeline (**unknown JSON → validate → normalize → compile → FFmpeg**). Malformed inputs throw `KinoValidationError` immediately with path-indexed issues without spawning FFmpeg:

```typescript
try {
  await render(composition, { output: "./out.mp4" });
} catch (error) {
  if (error instanceof KinoValidationError) {
    console.error("Invalid composition format:", error.issues);
  } else {
    console.error("Render failed:", error.message);
  }
}
```

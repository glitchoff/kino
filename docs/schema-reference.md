# Composition Reference

The data shape behind everything: what `composition()` builds, what `render()`
takes, and what a `.kino` artifact carries.

> This is the data shape. Build compositions with the builder to get types,
> loops and computed values. The object below is what comes out, and it is plain
> JSON-safe data, so writing it by hand still works. See
> [Getting Started](./getting-started.md) for the authoring side.

**Contents**

- [Shape of a composition](#shape-of-a-composition)
- [Scene](#scene)
- [Background](#background)
- [Transitions](#transitions)
- [Elements](#elements)
- [Compositing: blend, mask, blur, motion blur](#compositing-blend-mask-blur-motion-blur)
- [Colour grading](#colour-grading)
- [Animation](#animation)
- [Captions](#captions)
- [Templates](#templates)
- [Audio](#audio)

---

## Shape of a composition

```typescript
interface KinoComposition {
  width?: number | string;        // default 1920
  height?: number | string;       // default 1080
  fps?: number | string;          // default 30
  scenes: KinoScene[];            // required, at least one
  audio?: AudioTrack | AudioTrack[];
  templates?: KinoTemplate[];
  grade?: ColorAdjust;            // applied once to the finished frame
}
```

| Field | Default | Notes |
| --- | --- | --- |
| `width`, `height` | `1920`, `1080` | Pixels. Accept `"1920px"` too |
| `fps` | `30` | Accepts `"30fps"` |
| `scenes` | — | Required, non-empty |
| `audio` | — | One track or many |
| `templates` | `[]` | Reusable property bags |
| `grade` | — | See [Colour grading](#colour-grading) |

**The model in one paragraph.** A composition holds scenes. Scenes play in
order and own their background and timing. Elements are layers inside a scene,
positioned in frame coordinates and starting at `startAt` seconds relative to
their scene.

---

## Scene

```typescript
interface KinoScene {
  id?: string;
  duration: number | string | { fit: Voice };   // required
  background?: string | BackgroundConfig;
  elements?: ElementInput[];
  transition?: { type: KinoTransitionType; duration: number | string };
  align?: "overlap" | "after";                  // default "overlap"
}
```

`duration` is seconds, or `{ fit: await voice("…") }` to size the scene to a
measured line of speech.

---

## Background

A scene background is a colour string or a config object:

```typescript
"#0f172a"                                                    // colour
{ type: "gradient", from: "#1e1b4b", to: "#000", direction: "vertical" }
{ type: "image", src: "./photo.jpg" }
{ type: "video", src: "./loop.mp4", loop: true }
```

| `type` | Fields |
| --- | --- |
| `color` | `value` |
| `gradient` | `from`, `to`, `direction` (`vertical` default, or `horizontal`) |
| `image` | `src` |
| `video` | `src`, `loop` |

---

## Transitions

A transition belongs to the **entering** scene. The first scene cannot have one.

```typescript
{ duration: 2, transition: { type: "fade", duration: 0.5 } }
```

Types: `fade`, `slideLeft`, `slideRight`, `slideUp`, `slideDown`, `wipeLeft`,
`wipeRight`, `wipeUp`, `wipeDown`, `zoomIn`, `zoomOut`. `zoomIn`/`zoomOut` render
as `circleopen`/`circleclose`.

`align` decides where the transition's time comes from:

| `align` | Composition length | Cue timing |
| --- | --- | --- |
| `"overlap"` (default) | sum − transitions | every later cue pulled earlier |
| `"after"` | sum + transitions | unchanged |

Use `"after"` when narration or captions were timed against the scene plan.

A **layer** transition is a different option on any element — see
[`transition`](#transition) under compositing.

---

## Elements

Every element shares `BaseElement`:

```typescript
interface BaseElement {
  id?: string;                    // names the layer, so another can pair with it
  x?: number | string;            // frame coordinates
  y?: number | string;
  offsetX?: number | string;
  offsetY?: number | string;
  startAt?: number | string;      // seconds from the scene's start
  duration?: number | string;
  zIndex?: number | string;
  sfx?: string | AudioTrack;
  animation?: ElementAnimation;
  grade?: ColorAdjust;
  blend?: BlendMode;
  mask?: ElementMask;
  motionBlur?: number | { samples?: number; shutter?: number };
}
```

`x` and `y` accept numbers, percentages, and shorthands like `"center"`,
`"bottom-140"`, `"top-10%"`. Percentages measure travel between the two
edges: `"0%"` top/left, `"50%"` centre, `"100%"` bottom/right.

### Text

```typescript
{
  type: "text",
  content: string,
  fontSize?, fontColor?, fontGradient?: FontGradient, fontFile?, fontFamily?,
  box?, boxColor?, boxPadding?,
  maxWidth?, widthRatio?, textAlign?, lineHeight?,
  stroke?: { color, width },
  shadow?: { color, x?, y? },
  captionWords?: CaptionWord[],
  highlight?: string,
  highlightScale?: number,
  highlightScramble?: number,
  wordAnim?: WordAnimSpec | ((word, index) => WordAnimSpec),
  highlightWords?: string[],
  render?: "drawtext" | "gpu" | "auto",
  fontStyle?, letterSpacing?, uppercase?, underline?,
}
```

Builder options use `color` and `align`, which map to `fontColor` and
`textAlign`. A non-string `color` (gradient object or stop list, i.e.
`color: {}` / `color: ["#a","#b"]`) maps to `fontGradient` instead — see
"Gradient text" in [content](./content.md#gradient-text-color-).

`fontFamily` names a bundled family (`"Bebas Neue"` — see
`listBundledFonts()`); the normalizer resolves it to a bundled `fontFile`, so
both engines draw the same face, and an explicit `fontFile` wins.
`widthRatio` is a fraction of the frame width (`0`–`1`) resolved to a pixel
`maxWidth` by the normalizer — prefer it over `maxWidth` when the same element
may render at more than one frame size. `render` selects the caption text
renderer; unset defers to the render options, which default to `drawtext`.
`fontStyle` (CSS style/weight shorthand such as `"italic"` or `"700"`),
`letterSpacing` (extra pixels after each character), `uppercase` and
`underline` are frame-engine only — the ffmpeg engine warns and ignores them.

### Image

```typescript
{ type: "image", src, width?, height?, fit?, chromaKey? }
```

`fit` is `contain` (default), `cover`, `fill` or `none`. `chromaKey` is `true`
for green with defaults, or `{ color, similarity, blend, despill }`.

### Video

```typescript
{ type: "video", src, width?, height?, fit?, trimStart?, trimEnd?, loop?, volume?, chromaKey?,
  cuts?, keep? }
```

`trimEnd` sets the duration when `duration` is unset, so
`{ trimStart: 2, trimEnd: 8 }` plays six seconds. `volume` mixes the clip's own
audio into the output.

`startAt` (inherited from `BaseElement`) is a separate clock: it delays the
clip's appearance *in the scene* and never seeks the source. Seeking into the
source is `trimStart`'s job.

#### Removing part of a clip

`cuts` removes ranges from the middle and closes the gap. **Picture and sound
are cut at the same points**, so a cut clip stays in sync.

```typescript
// Drop 45s-50s; the clip now runs 50s long, 45s and 50s joined.
s.video("./clip.mp4", { cuts: [[45, 50]] });

// Several cuts.
s.video("./clip.mp4", { cuts: [[10, 12], [30, 31]] });

// The same thing stated positively: keep these ranges.
s.video("./clip.mp4", { keep: [[0, 45], [50, 55]] });
```

`keep` wins when both are given. Ranges are `[start, end)` in seconds or
`"mm:ss"` strings; overlapping cuts merge, ranges past the end of the clip are
clamped, and a cut that removes everything is an error rather than an empty
video. An open-ended last range runs to the end of the source.

For a single cut at the end of a clip, `trimStart`/`trimEnd` says it more
simply; `cuts` is for removing something from the middle.

#### Speed

`speed` retimes a clip. `2` is twice as fast, `0.5` is slow motion.

```typescript
s.video("./clip.mp4", { speed: 2 });    // 6s of source plays in 3s
s.video("./clip.mp4", { speed: 0.5 });  // 6s of source plays in 12s
```

- **Picture and sound are retimed together.** The audio is *time-stretched*
  (`atempo`), not resampled, so a sped-up voice keeps its pitch — it sounds
  faster, not higher.
- **The element's duration shrinks by the factor.** 10s at 2× occupies 5s of
  the timeline. Leave `duration` unset and it is derived; set it and the
  explicit value wins.
- `speed` applies **after** `cuts`/`keep`: cut the clip, then retime what is
  left.
- Factors outside 0.5–2 are chained internally (`4× = atempo=2,atempo=2`), so
  any value between 0.01 and 100 works.

### HTML

```typescript
{ type: "html", html, css?, width, height, fit?, backgroundColor?, deviceScaleFactor? }
```

`html` starting with `tak:` renders through Takumi instead of a browser. The
builder's `s.tak(markup, opts)` is sugar for that, so the marker travels with
the element.

### Shape

```typescript
{ type: "shape", shape: "rect" | "ellipse" | "line", width, height, fill?, stroke?, strokeWidth?, radius?, x1?, y1?, x2?, y2? }
```

Rasterised to a PNG at compile time — no browser. `radius` applies to `rect`;
`x1…y2` to `line`, relative to the shape's own box.

---

## Compositing: blend, mask, blur, motion blur

These sit on `BaseElement`, so they work on text and shapes as well as media.

### `blend`

```typescript
type BlendMode =
  | "normal" | "multiply" | "screen" | "overlay" | "softlight" | "hardlight"
  | "difference" | "exclusion" | "darken" | "lighten" | "add";
```

`normal` is a plain alpha overlay. Any other mode composites the element
against what is already beneath it.

### `mask`

```typescript
interface ElementMask {
  shape?: "rect" | "ellipse" | "linear" | "polygon";
  points?: Array<[number, number]>;              // polygon only, element-local 0-1 coords
  src?: string;                                   // luma matte
  direction?: "up" | "down" | "left" | "right";   // for `linear`
  feather?: number;                               // pixels
  invert?: boolean;
}
```

Masks apply **after** the element is positioned, so their coordinates are frame
coordinates. `polygon` uses element-local points (0 to 1), so the mask follows
the element when it moves or scales. `feather` blurs the mask, not the element.

### `blur`

Blur this element's own layer. A number is the Gaussian radius in pixels;
`{ sigma, layers }` repeats the filter.

```typescript
blur: 20                                    // a soft backdrop
blur: { sigma: 2, layers: 3 }               // stacked passes, cheap and heavy
```

Blur runs after scaling, so `sigma` is in pixels **as drawn** — `blur: 20` means
the same thing on a 640px page and a 1080px one. The layer keeps its alpha, so a
blurred image fades at its edges instead of sitting in a black box. It applies
to images, video and shapes; `drawtext` has no blur, and blurring a full-frame
text layer would blur the picture under the words.

Layers are worth knowing about: a chained Gaussian costs less than one large
sigma. Measured edge energy at sigma 2 was **1.61** for one pass, **1.24** for
two and **1.13** for three. Past sigma ~20 the result saturates — 24 and 40 look
the same — so reach for `layers` instead of a bigger number.

:::preview name="feature-blur" caption="blur: 30 on a backdrop behind a sharp panel"
:::

### `motionBlur`

A sample count, or `{ samples, shutter }` where `shutter` is the open fraction
of a frame (`0.5` is the film-standard 180°). Off by default.

### `transition`

How the layer enters and leaves, independently at each end. Every
`KinoTransitionType` is implemented per layer.
```typescript
transition?: KinoTransitionType | {
  in?: KinoTransitionType | "both" | { type: KinoTransitionType; duration?: number | string };
  out?: KinoTransitionType | "both" | { type: KinoTransitionType; duration?: number | string };
  duration?: number | string;      // default 0.5
  anchor?: "element" | "scene";    // default "element"
};
```

A bare string sets both ends. The ramp covers the element's own window
(`startAt` to `startAt + duration`) and multiplies with `animation.opacity`.

`anchor: "scene"` measures the ramps from the scene instead, so a layer with its
own `duration` still fades out with the scene rather than early. It extends the
layer's effective window to the scene end; `startAt` still decides when it
appears.

| Type | Effect |
| --- | --- |
| `fade` | alpha ramp |
| `slideLeft`/`Right`/`Up`/`Down` | travels in from, or out to, that edge |
| `pushLeft`/`Right`/`Up`/`Down` | as `slide`, with a fast shove that settles |
| `wipeLeft`/`Right`/`Up`/`Down` | a straight edge sweeps across the layer |
| `zoomIn` / `zoomOut` | a circle opens from, or closes to, the centre |
| `pageFlip` / `pageFlipUp` | turns about the vertical or horizontal axis, edge-on at the midpoint, dimming as it goes |

Slides and pushes need an offset-animation path, which text layers do not have:
on text they apply the alpha ramp and not the travel.

### `transitionTo`

Hand this layer over to another one, by id, with a single continuous motion. The
outgoing layer and its replacement share one clock and one easing, so the frame
is never empty between them. See
[look.md](./look.md#paired-transitions).

```typescript
transitionTo?: {
  id: string;                 // the layer being handed over to
  type: KinoTransitionType;   // slides only
  duration?: number | string; // default 0.2
};
```

```typescript
s.image("./a.jpg", { id: "shot1", duration: 2, transitionTo: { id: "shot2", type: "slideLeft", duration: 0.2 } });
s.image("./b.jpg", { id: "shot2", startAt: 1.8 });
```

Only `slideLeft`/`Right`/`Up`/`Down` can pair. An element may both arrive on one
link and leave on another; each half is applied to its own axis.

---

## Colour grading

The same object on an element or the composition:

```typescript
interface ColorAdjust {
  brightness?: number;      // -1..1
  contrast?: number;        // 0..3
  saturation?: number;      // 0..3
  hue?: number;             // degrees
  gamma?: number;           // 0.1..10
  lift?: number | [number, number, number];
  gain?: number | [number, number, number];
  lut?: string;             // .cube file or URL
  lutInterp?: "nearest" | "trilinear" | "tetrahedral" | "pyramid" | "prism";
  curves?: {
    master?: Array<[number, number]>;
    red?: Array<[number, number]>;
    green?: Array<[number, number]>;
    blue?: Array<[number, number]>;
  };
  balance?: {
    shadows?: [number, number, number];
    midtones?: [number, number, number];
    highlights?: [number, number, number];
    preserveLightness?: boolean;
  };
}
```

Filters are emitted in a fixed order: **LUT → curves → lift/gain → balance →
eq → hue**. The same numbers in a different order look different, so the order
is the contract.

---

## Animation

```typescript
interface ElementAnimation {
  opacity?: AnimatableValue;
  x?: AnimatableValue;
  y?: AnimatableValue;
  scale?: AnimatableValue;
}
```

`AnimatableValue` is either a two-point animation or a keyframe list:

```typescript
{ from: 0, to: 1, duration: 0.6, delay?: 0.2, easing?: "easeOut" }

{ keyframes: [
    { at: 0, value: 0.8, easing: "easeOutBack" },
    { at: 0.4, value: 1.1 },
    { at: 0.7, value: 1.0 },
  ],
  easing?: "easeInOut" }
```

`at` is seconds from the element's `startAt`. A keyframe's `easing` describes
the segment *arriving* at it, so the first one is unused.

### Easings

`linear`, `easeIn`, `easeOut`, `easeInOut` · `easeInSine`, `easeOutSine`,
`easeInOutSine` · `easeInExpo`, `easeOutExpo`, `easeInOutExpo` · `easeInCirc`,
`easeOutCirc`, `easeInOutCirc` · `easeInBack`, `easeOutBack`, `easeInOutBack` ·
`easeOutElastic`, `easeOutBounce`.

---

## Captions

```typescript
interface CaptionWord {
  word: string;
  at: number;        // seconds from the element's startAt
  duration: number;
}
```

When `captionWords` is set, the element draws `content` in `fontColor` and then
re-draws it clipped to each word, in `highlight`, while that word is spoken.

---

## Templates

A template is a named bag of element properties, with the element type it
applies to:

```typescript
interface KinoTemplate {
  id: string;
  type: "text" | "image" | "html" | "video";
  props: TemplateProps;   // the same fields an element accepts
}

templates: [{
  id: "title",
  type: "text",
  props: { fontSize: 96, fontColor: "#fff", x: "center", y: "center" },
}]
```

An element references one with `template: "title"` and must still set its own
`type`. Element properties win over template properties; `stroke` and `shadow`
replace wholesale rather than merging key by key. Shapes have no template type —
they were added after templates and take properties directly.

---

## Audio

```typescript
interface AudioTrack {
  src: string | TtsSpec;    // file, URL, or tts() spec
  segments?: AudioSegment[]; // several cuts joined into one track
  id?: string;              // names the track so another can duck under it
  startTime?: number | string;
  offset?: number | string;
  duration?: number | string;
  speed?: number;           // time-stretch: shorter, same pitch
  isolate?: IsolateConfig;  // split into stems and keep one
  volume?: number | string;
  loop?: boolean;
  fadeIn?: number | string;
  fadeOut?: number | string;
  duck?: boolean | DuckConfig;
}
```

`duck: true` lowers the track whenever a speech track is audible. The object
form picks which tracks and how hard:

```typescript
{ src: "./music.mp3", id: "music", duck: { by: "voice", amount: 0.25, release: 0.4 } }
```

| `DuckConfig` | Default | Meaning |
| --- | --- | --- |
| `by` | every speech track | Track id, or an array of them |
| `amount` | `0.3` | Level to drop **to** |
| `release` | `0.4` | Seconds to ramp back up |
| `attack` | `0.02` | Seconds to ramp down |
| `threshold` | `0.02` | Sidechain level that counts as speech |

`segments` joins pieces of one or more files into a single track, so a bed
assembled from two cuts is still one track for ducking:

```typescript
audio({
  segments: [
    { src: "bed.mp3", offset: "00:30", duration: "00:15" },
    { src: "bed.mp3", offset: "00:50", duration: "00:05" },
  ],
  volume: 0.5,
  duck: true,
})
```

`speed` retimes a track by time stretching rather than resampling, so duration
changes and pitch does not. It applies after `segments` are joined and after
`offset`/`duration`, so those still describe the source.

`isolate` splits a mixed track into stems and keeps one:

```typescript
{ src: "./song.mp3", isolate: "instrumental" }
{ src: "./song.mp3", isolate: { mode: "split", save: "./stems", format: "mp3" } }
```

The stems are `"vocals"`, `"instrumental"`, `"drums"`, `"bass"`, `"other"`,
`"guitar"`, `"piano"`, or `"split"` to keep the source and write the stems out.
It needs a model, downloaded once. See [Sound](./sound.md#splitting-a-track-into-stems).

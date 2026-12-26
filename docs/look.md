# Look

Grading, compositing and motion. These apply to any element, text and shapes
included, or to the whole composition.

## Colour

A grade can go on any element, to match one clip to the rest, or on the
whole composition, for a look that holds across the video:

```typescript
composition({ width: 1920, height: 1080, fps: 30, grade: { lut: "./looks/teal-orange.cube" } })

s.video("./clip.mp4", { grade: { lut: "./looks/log-to-rec709.cube" } });
```

The two compose: element grades run before the element is composited, the
composition grade runs once over the finished frame.

### The controls

```typescript
s.image("./clip.mp4", {
  grade: {
    lut: "./looks/film.cube",                    // .cube 3D LUT
    lutInterp: "tetrahedral",                    // or nearest, trilinear, pyramid, prism
    curves: {
      master: [[0, 0], [0.5, 0.62], [1, 1]],     // all channels
      blue: [[0, 0.05], [1, 0.95]],              // or one at a time
    },
    lift: [0.02, 0, -0.01],                      // per-channel black point
    gain: [1.05, 1.0, 0.95],                     // per-channel white point
    balance: {
      shadows: [0.05, 0, 0],                     // per-channel, -1..1
      midtones: [0, 0.02, 0],
      highlights: [0, 0, 0.05],
    },
    brightness: 0.05,
    contrast: 1.15,
    saturation: 1.2,
    gamma: 1.1,
    hue: -8,
  },
});
```

| Control | Range | Unchanged at | Effect |
| --- | --- | --- | --- |
| `lut` | `.cube` path or URL | — | A look, applied first |
| `curves` | points in 0..1 | identity | Tonal shaping, per channel |
| `lift` | −1…1 | `0` | Output black point |
| `gain` | 0…2 | `1` | Output white point |
| `balance` | −1…1 per channel | `0` | Shadows / midtones / highlights colour |
| `brightness` | −1…1 | `0` | Adds to every channel |
| `contrast` | 0…3 | `1` | Pivots around mid-grey |
| `saturation` | 0…3 | `1` | `0` is greyscale |
| `hue` | −180…180 | `0` | Degrees of rotation |
| `gamma` | 0.1…10 | `1` | Midtone response |

**Curve points** are `[input, output]` pairs. Missing endpoints are filled in, so
`[[0.5, 0.7]]` means "0 stays 0, 0.5 becomes 0.7, 1 stays 1".

**Order is fixed**, and the same for element and composition grades: LUT →
curves → lift/gain → balance → brightness/contrast/saturation/gamma → hue. The
same numbers in a different order look different, so the order is the contract.

Called `grade`, not `color`, because `color` already means font colour on text.
A neutral grade adds no filter at all.

**Frame engine:** an element `grade` warns once and is skipped, as does a
composition-level grade — grades are an ffmpeg-engine feature for now. See
[Render engines](./rendering.md#frame-engine-v1-limits).

:::preview name="feature-grade-curves" caption="curves — a contrast S-curve on a grey ramp"
:::

:::preview name="feature-grade-balance" caption="balance — teal shadows, orange highlights"
:::

### LUTs

Kino ships none — licensing a look is a trap. Where to get them:

- [FreshLUTs](https://freshluts.com/) and [IWLTBAP](https://iwltbap.com/) both
  have free packs
- DaVinci Resolve exports `.cube` files directly
- Any `.cube` works; kino reads only enough of the header to validate it

## Blending and masks

Two options on **every** element, not just images:

```typescript
s.image("./logo.png", {
  x: "center", y: "center",
  blend: "screen",                               // composite onto what's beneath
  mask: { shape: "ellipse", feather: 20 },       // or a matte from a file
});

s.text("Long paragraph…", {
  mask: { shape: "linear", direction: "down" },  // fade out towards the bottom
});

s.image("./photo.jpg", { mask: { src: "./gradient.png" } });  // luma matte
```

**Blend modes**

| | | |
| --- | --- | --- |
| `normal` (default) | `multiply` | `screen` |
| `overlay` | `softlight` | `hardlight` |
| `difference` | `exclusion` | `darken` |
| `lighten` | `add` | |

**Masks**

| Option | Description |
| --- | --- |
| `shape` | `rect`, `ellipse`, or `linear` (a gradient across the frame) |
| `direction` | For `linear`: `up`, `down` (default), `left`, `right` |
| `src` | A file whose **luma** becomes the element's alpha |
| `feather` | Pixels to soften the edge. Blurs the mask, not the element |
| `invert` | Swap inside and outside |

Masks are applied **after** the element is positioned, so their coordinates are
frame coordinates: a `linear` mask fades the bottom of the frame wherever the
element sits.

**Frame engine:** `blend` and `mask` warn once and are skipped — the element
draws with normal compositing and no matte. See
[Render engines](./rendering.md#frame-engine-v1-limits).

> **Cost.** A blended or masked element is a subgraph, not a single overlay —
> it is laid onto a transparent full-frame canvas first, because ffmpeg's
> `blend` requires both inputs to be the same size. Sequential passes are
> linear in the number of such elements. Elements without either option keep
> the fast single-pass path.

:::preview name="feature-blend" caption="screen and multiply"
:::

:::preview name="feature-mask" caption="an ellipse mask and a linear gradient"
:::

## Text behind the subject

The classic poster effect — big type that disappears *behind* the person:

```typescript
s.textBehind({
  photo: "./me.jpg",
  lines: ["GYM", "DAY"],
  cutout: "./me_cutout.png",   // ready-made transparent PNG of the subject
});
```

Kino layers the photo, the text, then the same photo again with its
background removed, so the subject's own alpha is the matte that covers the
text where they overlap. Two ways to get that foreground layer:

| Option | What happens |
| --- | --- |
| `cutout` | A transparent PNG you supply. No model runs — the reliable option. Must be the same size and framing as `photo` |
| `engine` / `removeBg` | Kino removes the background with ML (`"birefnet-lite"` by default, or `"u2net"` / `"silueta"`). Quality varies by photo — check the render |

Other options: `width`/`height` (default 1080×1440 — both photo layers share
the same box, so they stay registered), `fit`, `x`/`y`, `startAt`, `duration`,
`fontSize` (150), `top` (first line's y, default 35.5% of the height),
`color`, `fontFamily`/`fontFile`, `lineHeight` (1.3×), `align`, and
`animation` for the text lines.

For a one-shot render without building a composition, the standalone helper
does the same thing with sensible defaults (1080×1440, 30 fps, 3 s):

```typescript
import { textBehind } from "@glitchoff/kino";

await textBehind({
  photo: "./me.jpg",
  lines: ["GYM", "DAY"],
  cutout: "./me_cutout.png",
  output: "./out.mp4",
});
```

As plain elements, `textBehindElements({...})` returns the four layers so you
can interleave your own elements between them.

> **Cost.** The foreground mask needs a background-removal pass (`removeBg`)
> unless you pass `cutout`. The model downloads once and caches in
> `KINO_CACHE`.

## Blur

Blur one element's own layer. The number is a Gaussian radius in pixels, and it
is measured **after** scaling, so `blur: 20` softens by the same amount whether
the source page is 640px or 1080px wide.

```typescript
s.image("./page.png", { width: 1400, blur: 30 });          // a backdrop
s.image("./panel.jpg", { x: "center", y: "center" });      // stays sharp
```

`{ sigma, layers }` chains the filter instead of raising the radius. That is the
cheap way to a heavy blur: at sigma 2, one pass measures 1.61 edge energy, two
passes 1.24, three 1.13. Past sigma ~20 the result flattens — 24 and 40 look the
same — so `layers` is what to reach for.

Images, video and shapes take it. `drawtext` has no blur, and blurring a
full-frame text layer would blur the picture underneath the words instead of the
letters.

**Frame engine:** `blur` warns once and is skipped — the element draws sharp.
See [Render engines](./rendering.md#frame-engine-v1-limits).

:::preview name="feature-blur" caption="blur: 40 on a backdrop behind a sharp block"
:::

## Animation

| Helper | Produces |
| --- | --- |
| `animate({ from, to, duration, easing })` | Arbitrary value animation |
| `fadeIn(duration?, easing?)` | `opacity` 0 → 1 |
| `fadeOut(duration?, easing?)` | `opacity` 1 → 0 |
| `slideIn("x" \| "y", distance, duration?, easing?)` | Position offset → 0 |
| `popIn(duration?, easing?)` | `scale` 0.8 → 1 |
| `stagger(elements, step)` | Adds a growing `delay` to each element |

### Keyframes

For anything with more than one beat, give a channel a keyframe list:

```typescript
s.text("Title", {
  animation: {
    scale: {
      keyframes: [
        { at: 0, value: 0.8, easing: "easeOutBack" },
        { at: 0.4, value: 1.1 },
        { at: 0.7, value: 1.0 },
      ],
    },
  },
});
```

`at` is seconds from the element's `startAt`. `easing` on a keyframe describes
the segment *arriving* at it, so the first one is unused and the last applies on
the way in. Omit it to inherit the track's `easing`, defaulting to `easeInOut`.

### Stagger

A list of elements that all appear at once reads as a block. `stagger` starts
each one a beat after the one before it:

```typescript
s.addAll(captions(line, CAP), { stagger: 0.12 });
```

A number is the step in seconds. It applies to every channel the element already
animates, so a caption that fades and slides does both, one caption at a time.
The delay is added to whatever the element already had: an element with
`delay: 0.5` starts at `0.5 + i * step`.

Narrow it to particular channels when the others should still move together:

```typescript
s.addAll(rows.map((r) => image(r)), { stagger: { step: 0.2, channels: ["opacity"] } });
```

`stagger(elements, step)` returns the shifted list, so it also works outside the
builder:

```typescript
s.addAll(stagger(badges, 0.15));
```

Elements without an animation are left alone. The input is not mutated, so the
same list can be staggered twice with different steps.

A `scale` track is clamped to a floor of 1% and both rendered dimensions to a
minimum of 2px, so animating from `0` is safe even for wide, thin elements —
a 1100×3 rule at 1% scale renders as 11×2 rather than an invalid 11×0 frame.

**A slow push or pull on a full-frame image gets a faster path.** When an image
covers its frame, is opaque, and its scale ramps linearly between 1 and 10 with
no opacity animation, kino compiles it to `zoompan` instead of a per-frame
`scale`. That is about 2× faster and produces the same picture (verified to
within 1–2 px). Anything outside that — `popIn` (which starts at 0.8), keyframed
scale, overshooting easings, anything with alpha — keeps the general path.
`{ from, to, duration }` is sugar for two keyframes.

**Easings**

| | |
| --- | --- |
| `linear`, `easeIn`, `easeOut`, `easeInOut` | Basic polynomial |
| `easeInSine`, `easeOutSine`, `easeInOutSine` | Gentle |
| `easeInExpo`, `easeOutExpo`, `easeInOutExpo` | Sharp |
| `easeInCirc`, `easeOutCirc`, `easeInOutCirc` | Curved |
| `easeInBack`, `easeOutBack`, `easeInOutBack` | Wind up / overshoot, then settle |
| `easeOutElastic` | Springy oscillation |
| `easeOutBounce` | Bounces into place |

The overshooting curves intentionally pass the end value before settling.

:::preview name="feature-keyframes" caption="keyframes — overshoot, settle, and a bounce"
:::

## Motion blur

Fast movement looks mechanical without it. Any element can be blurred the way a
camera would:

```typescript
s.text("Title", {
  animation: { x: { from: -400, to: 0, duration: 0.6 } },
  motionBlur: 8,                                   // 8 samples, 180° shutter
});

s.image("./logo.png", {
  animation: { scale: { from: 0.6, to: 1, duration: 0.4 } },
  motionBlur: { samples: 8, shutter: 0.25 },       // a shorter exposure
});
```

| Value | Meaning |
| --- | --- |
| `4` | A good default when it is on |
| `8` | Smooth |
| `16` | Diminishing returns, 16× the cost for that element |
| `{ samples, shutter }` | `shutter` is the fraction of a frame the shutter is open, 0–1. `0.5` is the film-standard 180° |

Off by default, and only worth turning on for elements that actually move — a
stationary element costs the same and looks identical.

**Frame engine:** `motionBlur` warns once and is skipped — moving elements
stay sharp-edged, with no smear. See
[Render engines](./rendering.md#frame-engine-v1-limits).

> **Cost.** Blur samples the element's own layer, not the frame, so the extra
> work scales with the number of blurred elements rather than the composition.
> A blurred element also fades in over its first few frames, because the running
> average needs that many frames to fill.

:::preview name="feature-motion-blur" caption="motionBlur: 8 on a fast-moving block"
:::

## Transitions

Two independent things share the name, and they are not interchangeable.

| | Applies to | Implemented types | Built with |
| --- | --- | --- | --- |
| **Scene transition** | a scene arriving after another | all eleven | `xfade` between two scene pads |
| **Layer transition** | any single element | every `KinoTransitionType` | the layer's own alpha (plus position for slides/pushes), in one `geq` pass |

**Frame engine:** scene transitions **throw** — use hard cuts or the ffmpeg
engine. Layer transitions warn once and are skipped: the layer simply
appears and disappears at the edges of its window. Paired `transitionTo`
slides are supported — the frame draw resolves them per scene with the same
shared clock and easing as the ffmpeg path. See
[Render engines](./rendering.md#frame-engine-v1-limits).

### Scene transitions

Set on the scene that is arriving:

```typescript
.scene({ duration: 3, transition: "fade" }, …)                       // 0.5s default
.scene({ duration: 3, transition: { type: "slideLeft", duration: 1 } }, …)
```

The first scene cannot have one.

**Supported types**

| | | |
| --- | --- | --- |
| `fade` | `slideLeft` | `slideRight` |
| `slideUp` | `slideDown` | `wipeLeft` |
| `wipeRight` | `wipeUp` | `wipeDown` |
| `zoomIn` | `zoomOut` | |

`zoomIn` and `zoomOut` render as `circleopen` and `circleclose`. The names they
used before (`zoomin`, `rectcrop`) were not xfade transitions at all and failed
at render time.

#### Overlap or after — where the transition time comes from

A transition takes time, and that time has to come from somewhere. `align` says
where from:

```typescript
.scene({ duration: 3, transition: { type: "fade", duration: 0.5 } }, …)              // "overlap" (default)
.scene({ duration: 3, transition: { type: "fade", duration: 0.5 }, align: "after" }, …)
```

| `align` | Scene start | Composition length | Cue timing |
| --- | --- | --- | --- |
| `"overlap"` (default) | previous end − duration | sum − transitions | every later cue pulled earlier |
| `"after"` | previous end + duration | sum + transitions | **unchanged** |

Under `"overlap"` the scenes blend into each other, so the second starts before
the first has finished, and everything after it moves earlier by that amount. A
`s.say()` line or caption timed against the scene plan drifts by the sum of every
transition before it.

Under `"after"` the previous scene plays out in full, the transition runs in the
gap, then the next scene starts. Absolute times are preserved, at the cost of a
longer video. **Use `"after"` whenever audio was timed against the plan.**

Both sides of an `"after"` transition are held on their last frame for the
transition's length, so the blend reads from real picture rather than cutting to
black. This matters for the output length: `xfade` ends with its *second* input,
so without the hold on both sides the video comes out short.

### Layer transitions

Any element — image, video, text, shape — can transition in, out, or both, with
each end controlled separately:

```typescript
s.image("./panel.jpg", { transition: "fade" });                          // in and out
s.image("./panel.jpg", { transition: { in: "fade" } });                  // in only, hard cut out
s.image("./panel.jpg", { transition: { out: "fade", duration: 0.8 } });  // out only
s.image("./panel.jpg", { transition: { in: "pageFlip" } });              // turns in like a page
s.text("…", { transition: { in: "fade", out: { type: "fade", duration: 0.2 } } });
```

| Value | Meaning |
| --- | --- |
| `"fade"` | shorthand for `{ in: "fade", out: "fade" }` |
| `{ in }` / `{ out }` | that end only; the other end is a hard cut |
| `{ duration }` | default length for ends that set none (0.5s) |
| `{ in: { type, duration } }` | per-end length |
| `{ anchor }` | what the ramps are measured against, see below |

#### Types

| Type | How it looks |
| --- | --- |
| `fade` | alpha ramp |
| `slideLeft` / `slideRight` / `slideUp` / `slideDown` | the layer travels in from that edge, or out to it |
| `pushLeft` / `pushRight` / `pushUp` / `pushDown` | as `slide`, with a fast shove that settles |
| `wipeLeft` / `wipeRight` / `wipeUp` / `wipeDown` | a straight edge sweeps across the layer |
| `zoomIn` / `zoomOut` | a circle opens from the centre, or closes to it |
| `pageFlip` | turns on its **bottom-right corner**, like a sheet being lifted and turned |
| `pageFlipUp` | turns on its **bottom edge**, like a sheet lifted upwards |

Every type is implemented per layer. They are built from the layer's own alpha
and position, not from `xfade` — a layer's backdrop is the accumulated frame, not
a second input — so all of it rides the one `geq` pass the compositor already
emits and costs nothing extra.

A page flip is a flat approximation, not a 3D remap: the fold line runs from the
layer's bottom-right corner, and the layer is revealed on the far side of it, so
the visible region grows from that corner as the page turns over. It darkens as
it swings away. The mask *reveals* the layer rather than resampling it, so panel
pixels stay sharp instead of squashing into a smear at edge-on.

#### Timing

By default the ramp runs over the element's own window — `startAt` to
`startAt + duration`. If the element is shorter than both ramps, each is halved
so they meet; it still reaches full opacity at the midpoint rather than never
arriving.

`anchor: "scene"` measures the ramps from the scene instead:

```typescript
s.image("./panel.jpg", { duration: 2, transition: { in: "fade", out: "fade", anchor: "scene" } });
```

Without it, a 2s element in a 4s scene finishes its fade-out at 2s and then
vanishes. With it the layer stays to the scene's end and fades out with it. The
element's `startAt` still decides when it appears.

It **composes with `animation.opacity`** — the two multiply, so a `fadeIn()`
animation plus a transition fade both apply. Slides and pushes add to any
authored `animation.x`/`y` rather than replacing it. It works alongside `blend`,
`mask` and `motionBlur`.

> **Text layers fade, but do not move.** `drawtext` has no offset-animation path,
> so a `slide*` on text applies its alpha ramp and not its travel.

### Paired transitions

A layer `transition` moves one layer against whatever is beneath it. When two
layers are meant to *replace* each other — a panel leaving as the next arrives —
pair them instead, so they travel as one motion:

```typescript
s.image("./panelA.jpg", {
  id: "shot1",
  duration: 2,
  transitionTo: { id: "shot2", type: "slideLeft", duration: 0.2 },
});
s.image("./panelB.jpg", { id: "shot2", startAt: 1.8 });
```

The outgoing layer declares the move and names its replacement by `id`. The
handover runs over the **last `duration` seconds of the outgoing layer's
window**, and the incoming layer should start at that same moment.

```typescript
transitionTo?: {
  id: string;                 // the layer being handed over to
  type: KinoTransitionType;   // slides only, for now
  duration?: number;          // default 0.2
};
```

| | `transition` | `transitionTo` |
| --- | --- | --- |
| Layers involved | one | **two** |
| Clock | the layer's own window | one clock, shared by both |
| Outgoing layer | fades as it slides | stays **opaque**, travels off |
| Frame between them | can show the backdrop | always covered |

**Why the pair is one motion.** Both layers read the same eased progress, so the
outgoing displacement plus the incoming one always sums to exactly one frame
extent. The pair covers the frame at every instant: no gap, no overlap, no
moment where the backdrop shows through.

**It decelerates.** The shared progress is eased out, so the move starts fast and
lands soft — measured on a 0.20 s handover, 220 → 182 → 138 → 100 → 62 → 18 px
per frame.

**Slides only.** `slideLeft`/`Right`/`Up`/`Down` pair because "A leaves while B
arrives" has one obvious meaning. Every other type is a single-layer effect; a
`transitionTo` naming one is rejected at validation and skipped at compile with a
warning rather than rendering a half-move.

**A layer can do both.** An element that arrives on one link and leaves on
another gets both halves, on their own axes — it can slide up into frame and
leave sideways. Each half is applied to its own axis.


## Option aliases

Builder options mirror the composition fields with friendlier names:

| Builder option | Composition field |
| --- | --- |
| `color` | `fontColor` |
| `align` | `textAlign` |

Unset options are omitted entirely, so the emitted object is clean, JSON-safe
data.

---
---

Next: [Sound](./sound.md) covers narration, music and ducking.

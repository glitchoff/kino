# Content

Everything that can sit inside a scene: text, images, video, shapes, HTML and
captions. Each is a method on the scene builder and returns the element, so calls
chain.

## Text

```typescript
s.text("Title", {
  fontSize: 72,
  color: "#fff",
  x: "center",              // or "left", "right", "50%", "bottom-240"
  y: "center",
  maxWidth: 900,            // wraps
  align: "center",
  lineHeight: 1.2,
  stroke: { color: "#000", width: 2 },
  shadow: { color: "#000", x: 2, y: 2 },
});
```

`x` and `y` accept numbers, percentages, and shorthands like `bottom-240` or
`top-10%`. A percentage measures the element's travel: `0%` is the
top/left edge, `50%` dead centre, `100%` the bottom/right edge. So `y: "60%"`
sits slightly below the middle whatever the element's size.

### Fonts

Name a bundled family with `fontFamily` — no font file to stage yourself:

```typescript
import { listBundledFonts } from "@glitchoff/kino";

s.text("Title", { fontFamily: "Bebas Neue", fontSize: 96 });
listBundledFonts(); // every bundled family name available in this build
```

Families include Anton, Bebas Neue, Alfa Slab One, Archivo Black and Oswald
(display); Inter, Poppins, Montserrat, DM Sans and Manrope (sans);
Playfair Display, Lora and Merriweather (serif); JetBrains Mono, Fira Code
and Space Mono (mono); and Caveat, Kalam and Permanent Marker (hand) —
`listBundledFonts()` is the authoritative list. Matching is case-insensitive.
The normalizer resolves the name to a bundled `fontFile` once, so both engines
draw the same face. `resolveBundledFont(name)` returns the absolute path for a
family name or a bare bundled filename, or `undefined` when nothing bundled
matches.

`fontFile` picks an exact face — your own file, or a bare bundled filename
when you want a specific weight or italic:

```typescript
s.text("Title", { fontFile: "Poppins-Bold.ttf" });
s.text("Title", { fontFile: "./fonts/MyDisplay.ttf" });
```

Weights and italics are separate TTF files in the bundle; an explicit
`fontFile` wins over `fontFamily`. No Japanese faces are bundled — pass your
own `fontFile` for CJK text.

### Frame engine text options

Four more options exist only in the [frame engine](./rendering.md#render-engines):

| Option | What it does |
| --- | --- |
| `fontStyle` | CSS style/weight shorthand — `"italic"`, `"700"`, `"italic 700"` — resolved against the `fontFile` face |
| `letterSpacing` | Extra space after each character, in pixels |
| `uppercase` | Draw the text in ALL CAPS |
| `underline` | Underline each word |

The ffmpeg engine warns about each of these and ignores it, because `drawtext`
has no axis for them — set `engine: "frames"` to use them. The `/live` preview
draws with the same frame code, so these options apply there too.

`s.text()` also accepts `captionWords` and `highlight`: `content` is the full
line, and each word is redrawn in `highlight` while it is being spoken — the
karaoke sweep `captions()` builds for you.

## Images and video

```typescript
s.image("./photo.jpg", { width: 800, x: "center", y: "center", fit: "cover" });
s.video("./clip.mp4", { width: 1920, height: 1080, trimStart: 2, trimEnd: 8 });
```

`startAt` and `trimStart` are different clocks. `startAt` — on every element —
says **when the element appears in its scene**. `trimStart`/`trimEnd` choose
**where in the source file** playback begins. So `{ startAt: 6 }` in a
two-second scene legitimately never appears: that is placement, not a seek.
To play a clip from its sixth second, write `trimStart: 6`.

Remote `http(s)` URLs work too and are downloaded at compile time. The `yt:` prefix is **not** supported — use a local file or a direct URL.

Green-screen footage can be keyed:

```typescript
s.video("./greenscreen.mp4", { chromaKey: true });            // key green
s.image("./logo.png", { chromaKey: { color: "#00ff00", similarity: 0.1 } });
```

## Shapes

Rectangles, ellipses and lines, drawn to a PNG at compile time — no browser:

:::preview name="feature-shapes" caption="rect, ellipse and line — no browser"
:::

```typescript
import { rect, ellipse, line } from "@glitchoff/kino";

s.add(rect({ width: 400, height: 120, x: 80, y: 80, fill: "#38bdf8", radius: 24 }));
s.add(ellipse({ width: 200, height: 200, x: 80, y: 260, fill: "transparent", stroke: "#fff", strokeWidth: 4 }));
s.add(line({ width: 400, height: 200, x: 80, y: 520, x1: 0, y1: 0, x2: 400, y2: 200, stroke: "#f472b6", strokeWidth: 6 }));
```

| Option | Applies to | Description |
| --- | --- | --- |
| `width`, `height` | all | The shape's box. Required, must be positive |
| `fill` | all | Interior colour. `"transparent"` for an outline only |
| `stroke`, `strokeWidth` | all | Border colour and thickness |
| `radius` | `rect` | Corner radius, clamped to half the shorter side |
| `x1`, `y1`, `x2`, `y2` | `line` | End points, relative to the shape's own box |

A shape with neither fill nor stroke is rejected rather than drawing nothing.

When the kind is data rather than literal — a list of callouts, say — `shape()`
takes it as an argument:

```typescript
import { shape } from "@glitchoff/kino";

const kinds = ["rect", "ellipse", "line"] as const;
kinds.forEach((kind, i) => {
  s.add(shape(kind, { width: 120, height: 80, x: 40 + i * 140, y: 60, fill: "#38bdf8" }));
});
```

## HTML

Two engines, same element type. `s.html()` uses a browser; `s.tak()` does not.

```typescript
s.html("<div class='card'>…</div>", { width: 600, height: 300 });  // Chrome or Obscura
s.tak("<div class='card'>…</div>", { width: 600, height: 300 });   // Takumi, no browser
```

`s.tak()` is sugar for `s.html("tak:" + markup, options)`, so the marker travels
with the markup — `html("tak:…")` works through `.add()` too.

:::preview name="feature-takumi" caption="s.tak() — HTML with no browser"
:::

**Prefer `tak` unless you need something only a browser can do.**

| | `s.html()` | `s.tak()` |
| --- | --- | --- |
| Engine | Chrome or Obscura | Takumi (Rust) |
| Needs a browser | yes | **no** |
| Scripts | yes | no |
| CSS coverage | complete | Flexbox/Grid/block/inline/table/float |
| Same output everywhere | no (Chrome vs Obscura differ) | yes |

Takumi supports Flexbox, Grid, block, inline, table and float layout, gradients,
masks, filters, blend modes, `@keyframes` and Tailwind utilities, and reads local
fonts, SVG and PNG. It never reads system fonts, so kino passes its bundled
Inter explicitly — text renders with no setup.

## Captions

Two renderers, one pipeline. `captionElements` draws with ffmpeg's `drawtext`;
`captionImages` rasterises each word state to a PNG.

```typescript
import { captionElements, captionImages } from "@glitchoff/kino";

// drawtext: crisp and cheap, but stalls past a handful of lines
s.addAll(captionElements(timings, { style: "karaoke", fontSize: 56 }));

// rasterised: scales to a whole song
s.addAll(await captionImages(timings, {
  width: 3840, height: 216, displayWidth: 1920, displayHeight: 108,
  dir: "./.captions", wordsPerLine: 6,
}));
```

| Style | What it does |
| --- | --- |
| `karaoke` | One line, the sung word highlighted |
| `reveal` | Words appear one at a time and stay |
| `word` | One word on screen at a time |
| `block` | Static subtitle blocks |

Pass **every** word timing in one call. Line holds are trimmed against the next
line, which only works when all lines are built together — calling per line
stacks captions on screen.

Word-level alignment to real audio is optional and cache-based; see
`captionsAsync`.

In the [`/live` preview](./studio.md), a line whose TTS audio is not rendered
yet shows as a click-to-render placeholder caption chip instead of blocking
the preview (Piper by default; command engines by their own cache keys).

### Presets

A style says *how words appear*; a preset says *what they look like*. Presets
bundle both, because a recognisable caption look is the whole package — Anton
with a hairline stroke is a different thing from Inter with a fat one.

```typescript
s.addAll(captions(line, { preset: "shout" }));

// Anything passed explicitly wins over the preset.
s.addAll(captions(line, { preset: "shout", fontSize: 120 }));

// `text` merges one level deep, so this adds a shadow and keeps the stroke.
s.addAll(captions(line, { preset: "shout", text: { shadow: { color: "#000", x: 2, y: 2 } } }));
```

| Preset | Look | Font |
| --- | --- | --- |
| `shout` | All caps, thick black stroke, centred on the art, one word at a time | Anton |
| `shout-band` | The same face as a bottom-band line with a karaoke sweep | Anton |
| `karaoke-pop` | Giant karaoke, 2–3 words, vivid-yellow spoken word — place it per line | Anton |
| `band-green` | White Archivo Black caps, fat black stroke, spoken word larger and vivid green — the "reacts" band | Archivo Black |
| `band-white` | The same band with no sweep: every word white and the same size | Archivo Black |
| `billboard` | One giant word at a time, high in frame — made to sit behind the subject's head | Anton |
| `plain` | Conventional subtitles: sentence case, thin outline, bottom-centre | Inter |
| `subtitle` | Standard subtitle on a dark translucent box, bottom-centre | Inter |
| `clean` | Modern caption: Inter Bold with a soft shadow, bottom band | Inter |
| `comic` | Manga/comic punch word: one word at a time, thick outline | Bangers |
| `pop-pink` | Short-form karaoke caption with a hot-pink sweep | Bebas Neue |
| `shout-red` | Red impact word for alarms and callouts | Anton |

:::preview name="feature-caption-preset" caption="preset: shout"
:::

#### Billboard words behind the subject

`billboard` renders one giant word at a time, high in the frame. On its own it
is just a very large shout caption; the look comes from layering — plate, then
the billboard captions, then a cut-out layer on top, so the head occludes
the middle of every word:

```typescript
comp.scene({ duration: line.seconds + 0.4 }, (s) => {
  s.image("./plate.png", { x: 0, y: 0, width: 720, height: 1280, fit: "fill" });
  s.addAll(captions(line, { preset: "billboard" }));
  s.image("./subject-cutout.png", { x: 0, y: 0, width: 720, height: 1280, fit: "fill" });
});
```

The top layer needs alpha, not a chroma key — supply it as a precomputed
transparent PNG/WebM (for real footage, segment the subject yourself first),
or chroma-key the top element. Video elements take the ffmpeg engine —
`auto` falls back automatically for this stack. With a still alpha PNG on
top, the frame engine draws the same stack (`examples/billboard.ts`).

#### Karaoke-pop captions

`karaoke-pop` is the Shorts grammar as a preset: Anton at 84px, 2–3 words
per group, the spoken word sweeping in vivid yellow (`#ffd60a`), snappy
0.08s fades. No position is pinned — pass `y` per line for the art under
it (the reference band is ~60% of frame height):

```typescript
s.addAll(captions(line, { preset: "karaoke-pop", y: "60%" }));
```

Override `fontSize`/`highlight` per call as usual. See
`examples/karaoke-pop.ts` for the preset at two heights plus the
`elastic-word` template's overshoot pop.

#### Band-green / band-white captions

`band-green` is the white-on-black reaction-caption band: Archivo Black caps
at 64px, a fat black stroke, the spoken word filled vivid green **and drawn
14% larger** — the size bump is what makes the word pop rather than just
recolour. Four words per cue at 94% of the frame width,
so a four-word phrase wraps into the two stacked lines this style is known
for. `band-white` is the same band with no sweep at all, for narration or for
art where a colour flash would fight the panel. Both sit at `60%` of the frame
and are overridable per line.

```typescript
s.addAll(captions(line, { preset: "band-green" }));
s.addAll(captions(line, { preset: "band-white", y: "bottom-320" }));

// The bump is its own option, so any karaoke preset can have it.
s.addAll(captions(line, { preset: "karaoke-pop", highlightScale: 1.2 }));
```

`highlightScale` scales the spoken word around its own centre, so the rest of
the line does not reflow as the hot word advances. It is a frame-engine
feature; the `gpu` caption renderer draws every word at one size.

See `examples/band-captions.ts` for both presets side by side.

#### Per-word animation (`wordAnim`)

One option animates a word — entrance pop, hop, tilt, scramble-in, letter
stagger — without giving up layout stability. A number channel is the
`from` value settling to identity; `[from, to]` is explicit.

Scramble is a **keyword highlight, not a karaoke sweep**: it marks the one
word that matters in a sentence (the "stop" in "why not just hit stop and
resend?"), in any caption style — `reveal`/`plain` included. Two knobs:
`highlightWords` selects *which* words, `wordAnim` chooses *what kind* of
highlight they get:

```typescript
// simplest: name the word, get the default keyword scramble + bump
s.addAll(captions(line, { preset: "plain", highlight: "#38bdf8",
  highlightWords: ["stop"] }));

// same selection, your choice of animation
s.addAll(captions(line, { preset: "plain", highlight: "#38bdf8",
  highlightWords: ["stop"],
  wordAnim: { scramble: 0.35, y: -12, duration: 0.3, easing: "easeOutBack" } }));

```typescript
// whole line: every hot word pops as it's spoken
s.addAll(captions(line, { preset: "band-green",
  wordAnim: { scale: 1.18, y: -10, duration: 0.22 } }));

// letter wave on the hot word only
s.addAll(captions(line, { preset: "karaoke-pop",
  wordAnim: { stagger: 0.045, y: -14, duration: 0.3, easing: "easeOutBack" } }));

// rotating text: this keyword cycles phrases inside a pill; the rest of
// the line shifts to fit each phrase as it changes
s.addAll(captions(line, { preset: "plain",
  highlightWords: ["coding"],
  wordAnim: { rotateWords: ["coding", "thinking", "design"], interval: 1.6, pill: "#a855f7", duration: 0.35 } }));
```

| Field | Meaning |
| --- | --- |
| `duration` / `delay` | Entrance length / start offset, seconds (default 0.2 / 0) |
| `scale`, `y`, `rotate`, `opacity` | Entrance channels; number = `from` settling to 1/0/0/1 |
| `activeScale` | Constant multiplier while spoken (what `highlightScale` meant) |
| `highlightWords` (caption option) | Restricts `wordAnim` to these words (case/punctuation-insensitive); alone defaults to `{ scramble: 0.3, activeScale: 1.12 }` |
| `scramble` | Glyph-noise lock-in, seconds (`true` = `duration`) — a keyword highlight, not karaoke |
| `rotateWords` / `interval` / `pill` | Rotating-text slot: cycle phrases every `interval`s with a flip squash, optional pill fill behind |
| `stagger` | Seconds between letters inside the hot word |
| `easing` | Any kino easing name |

Sugar fields remain: `highlightScale` = `activeScale`, `highlightScramble` =
`scramble`. A preset can pin `wordAnim`; a call-site value replaces it.
Frame engine only — the ffmpeg/gpu caption paths ignore it.

#### Gradient text (`color: {}`)

`color` takes a gradient object or stop list — same option everywhere
(`s.text()`, `captions()`, presets, templates). A string is still a solid
colour. The gradient spans the whole text box; the spoken word keeps its
`highlight` colour. (`fontGradient` remains as sugar.)

```typescript
s.addAll(captions(line, { preset: "plain", color: ["#f0abfc", "#818cf8"] }));
s.text("Big title", { color: { from: "#f0abfc", to: "#818cf8", direction: "diagonal" } });
```

Directions: `"horizontal"` (default), `"vertical"`, `"diagonal"`. Frame engine only.

### Text templates

For words you place yourself — hooks, titles, one-off shouts — built-in
**text templates** pin the look with no position attached:

```typescript
import { HOOK_WORD_TEMPLATE } from "@glitchoff/kino";

composition({ width: 720, height: 1280 })
  .template(HOOK_WORD_TEMPLATE)
  .scene({ duration: 2 }, (s) => {
    s.text("BOOM", { template: "hook-word", x: "center", y: "30%" });
  });
```

Register with `.template()`, apply by id with `{ template: "…" }`, and
anything passed on the element wins over the template. Templates carry
**no `x`/`y`** on purpose: where a word sits depends on the art under it —
dodging a face, clearing a speech balloon, sitting in a Short's 58–62%
caption band — so placement is always yours, per element. Sizes are pixels
for a 720-wide frame; override `fontSize`/`maxWidth` per element elsewhere.

| Template | Look | Font |
| --- | --- | --- |
| `hook-word` | Cold-open impact: huge, heavy stroke + shadow, pop-in | Anton |
| `shout-word` | The `shout` look for one hand-placed word | Anton |
| `billboard-word` | Giant word meant for a cut-out layer on top (head height) | Anton |
| `bold-block` | Bold sentence block for narration lines | Inter Bold |
| `soft-line` | Quiet regular line, thin outline | Inter |
| `title-card` | Title / end-card word with a settled shadow | Anton |
| `elastic-word` | Impact word with an elastic overshoot pop-in | Anton |
| `billboard-serif` | Giant serif-italic word behind the subject, pale lime, soft glow | Playfair Display Italic |
| `billboard-script` | Giant formal-script word behind the subject, pale lime with halo glow | Great Vibes |
| `pill-caption` | Navy text on white; pair with a rounded-rect shape for a true pill | Montserrat |
| `eyebrow` | Small sans label, no stroke | Inter |

Every built-in template is also in the `TEXT_TEMPLATES` record, keyed by id.
For a true pill (fully rounded), layer a rounded-rect shape behind a
`pill-caption` text with `box: false` — text `box` corners are square in
both engines: `rect({ radius: height / 2, fill: "#ffffff", width, height })`.
`examples/billboard-serif.ts` stacks the whole reference look — eyebrow,
giant serif word, subject silhouette over it, pill caption.
Glow is `shadow: { color, blur }` on the frame engine (the ffmpeg path
draws the hard shadow and ignores `blur`); `billboard-script` is the
flowing-cursive variant with the halo built in.
An unknown template id throws at build time rather than rendering plain text.

#### Bouncy letters

For a word whose letters fly in one by one — launching from a shared
point, arcing up spinning, and settling into their slots with a bounce —
`bouncyLetters()` builds one text element per letter:

```typescript
import { bouncyLetters } from "@glitchoff/kino";

comp.scene({ duration: 4, background: "#f5efdd" }, (s) => {
  s.addAll(bouncyLetters("bouncy", { fontSize: 150 }));
});
```

Slots are absolute pixels (720×1280 by default): pass `x`/`y` for the
word centre, `stagger`/`flight`/`hold` for timing, and
`arcHeight`/`launchDrop` for the arc. The spin needs the frame engine —
`engine: "auto"` picks it for text compositions; the ffmpeg path draws
the arcs without rotation. See `examples/bouncy.ts`.

#### Letter control

For letters that animate in place — each glyph popping into its slot with
an overshoot, staggered one after another — `letterControl()` builds one
text element per letter with the motion as options:

```typescript
import { letterControl } from "@glitchoff/kino";

comp.scene({ duration: 4, background: "#f5efdd" }, (s) => {
  s.addAll(letterControl("bouncy", { fontSize: 150, rise: 34, tilt: 14 }));
});
```

Defaults are the plain pop: scale 0→1 over 0.4 s with `easeOutBack`
(~10% overshoot), 0.07 s between letters. `fromScale`/`scaleEasing`
retune the pop, `rise` (px) adds a drop-in settle, `tilt` (degrees) a
launch lean that alternates sign per letter, `rotate` (degrees) turns
the whole word around its centre for ring layouts, `at` shifts the
entrance later, and `order`
(`"ltr"`/`"rtl"`/`"center-out"`) changes which letter leads. `bounce`
(px) keeps the word moving after the entrance: a hop travels across the
letters in stagger order and loops until the elements end (size the
scene, or `hold`, accordingly). The pop and bounce render in both
engines; the tilt needs the frame engine, as with `bouncyLetters`. See
`examples/letter-control.ts` for the pop, drop-in, tilt and centre-out
variants.

`examples/text-ring-replication.ts` puts the pieces together as a full
six-second study of a ring-text animation: a centre word pops in inside
a hand-drawn ellipse, words pop in around it along the ellipse
(`rotate` turns each to its arc tangent), the ring swaps to a new
sentence, then hard cuts swap the centre word — white on dark, a
glowing question on black, and blue centre-word swaps on white. The
ellipse is a plain `ellipse` shape element whose stroke fades out as
the ring completes; per-word `at`/`hold` timing makes each word enter
and leave on its beat.

### GPU text (opt-in)

`drawtext` is ffmpeg's text filter, and each karaoke word costs it about four
filters — a `split`, a `crop` to the word box, a second `drawtext` in the
highlight colour, and an `overlay` to paste it back. That is fine for a handful
of lines and it is **not** fine for a chapter: a 100-line track emits thousands
of filters in one serial chain, and the render stalls on the text rather than on
the encoder.

`render: "gpu"` swaps that for a glyph atlas. Text is laid out with
cosmic-text, each glyph is rasterised once, and every word becomes a quad — so
word count stops mattering.

```typescript
// Opt in per call.
s.addAll(captions(line, { preset: "shout-band", render: "gpu" }));
```

It is **off by default and never switches on its own**. Three ways to enable it:

```typescript
// 1. per caption call
captions(line, { render: "gpu" })

// 2. every caption in a render
await render(comp, { output: "out.mp4", gpuText: true })

// 3. a cap: only tracks longer than N lines take the GPU path
await render(comp, { output: "out.mp4", gpuText: 20 })
```

A caption's own `render` wins over the render options. `render: "auto"` picks
`gpu` when the track exceeds `gpuTextThreshold` (default 20 lines) and
`drawtext` otherwise.

**Requires the `gpucap` binary** on `PATH`, or `gpuTextPath` pointing at it. It
is not a dependency of kino; without it, `render: "gpu"` falls back to
`drawtext` and logs once.

**Strokes are supported.** The outline is drawn as the text at N points around
a circle of the stroke radius, which stays even at any width. It costs about
11% of a frame (1.24 against 1.12 ms for `shout-band`).

### Measure before you switch

The GPU path is **not automatically faster**. On a 105-beat, 5:16 chapter at
720×1280 the whole render came out **10% slower** than `drawtext`:

| render | time |
|---|---|
| `drawtext` | **216 s** |
| GPU, one PNG per caption frame | 532 s |
| GPU, one process per caption | 396 s |
| GPU, batch mode (current) | 238 s |

The reason: a frame costs 1.1 ms, but a *caption* costs 22 ms plus a PNG that
is written to disk, read back, decoded and uploaded. That round-trip is larger
than the filtergraph it replaces at this size. `drawtext` runs entirely inside
the ffmpeg process, with no I/O at all.

Where the GPU path is likely to win: many more captions, a larger frame, or a
machine where the filtergraph is the measured bottleneck. Time both before
switching a chapter over — and count frames afterwards, because a render that
loses captions still exits 0.


:::preview name="feature-caption-shout-band" caption="preset: shout-band"
:::

:::preview name="feature-caption-plain" caption="preset: plain"
:::

The four built-in styles, for comparison:

:::preview name="feature-caption-karaoke" caption="style: karaoke"
:::

:::preview name="feature-caption-reveal" caption="style: reveal"
:::

:::preview name="feature-caption-word" caption="style: word"
:::

An unknown preset name **throws** rather than falling back to the default style,
so a typo like `"shoutt"` cannot quietly render something else.

#### Fitting is automatic

A preset measures itself against the frame and fits, so you do not size text by
hand:

- **It wraps** to `widthRatio` of the frame width (default `0.9`).
- **It shrinks** when a single word is still too wide, because a word cannot be
  wrapped and clipped text is worse than small text.

Both use the font's real advance table, not a character-class estimate. That
distinction is not pedantry: the estimate prices every lowercase letter at
`0.52em`, where Anton runs closer to `0.38em`, so a line it reports as fitting
is visibly cut off at both edges.

Override the margin with `widthRatio`, or pin an exact width with `maxWidth`:

```typescript
captions(line, { preset: "plain", widthRatio: 0.8 });
```

### How `word` timing works

`style: "word"` shows one word at a time. Each word holds **until the next word
starts**, not until its own speech ends. Both simpler rules fail:

- *its own duration only* — the frame goes blank during a pause, and the final
  word disappears before the audio does;
- *its own duration plus `hold`* — two words are on screen at once, and since
  every element is centred at the same point they draw as stacked glyphs.

Holding to the next start means exactly one word is always visible. The last
word gets the trailing `hold`.

:::preview name="feature-captions" caption="karaoke captions"
:::

---
---

Next: [Look](./look.md) covers how that content is graded, blended and animated.

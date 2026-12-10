# Findings — durable technical discoveries

Hard-won facts about this stack that are **not obvious from the code** and that we
don't want to rediscover the hard way. Each entry is a fact + the evidence that
proved it + what it means for future work.

Newest on top. One fact per entry. Keep the evidence — a finding without a
reproduction is a rumour.

Tickets hold the *work*; this file holds the *facts* the work established. When a
ticket teaches something that will outlive it, it belongs here.

---

## 2026-12-10 — frame engine scaled `"50%"` positions by half the travel; the compiler did not

**Claim:** `resolvePos` in `frame-draw.ts` computed a percentage position as
`((frame - elem)/2) * pct/100`, while `formatPosition` in `pipeline/position.ts`
emits `(frame - elem) * pct/100`. So `y: "60%"` landed at 30% of the frame in
the frame engine, `y: "100%"` could never reach the bottom, and the two engines
disagreed on every percentage position. "50%" was a quarter, not the centre.

**Evidence:** a 720×1280 render with `y: "60%"` measured its two-line caption
block at y 347–461 (first pixel of white/green text, scanned from a frame at
t=1.3 s). The same panel after the fix measured 692–805 — 54–63% of the frame,
where `"60%"` belongs. `docs/content.md` had already been claiming "60% is the
reference band" for `karaoke-pop`, which was only true by accident of that box
height.

**Implication:** percentages now mean travel — `0%` top/left, `50%` centre,
`100%` bottom/right — in both engines, matching the compiler's text expression
(`(h-text_h)*(pct/100)`). A mid-frame caption band can be written as `"60%"`
instead of a `bottom-N` offset whose meaning changes with box height. Anything
written against the old (halved) behaviour moves down by half the remaining
travel; grep `y:`/`x:` for `%"` before re-rendering old work.

**Cross-refs:** `src/pipeline/frame-draw.ts` (`resolvePos`),
`src/pipeline/position.ts` (`formatPosition`), `docs/content.md` positions,
`docs/schema-reference.md`.

**Follow-up, same day — a bigger hot word needs a bigger slot.** Drawing the
spoken word at `highlightScale` without changing the layout made it sit on top
of its neighbour ("DEGREES" ran into "CELSIUS"). Reserving the scaled width for
*every* word fixes the collision but wraps a phrase that fits on one line into
three cramped ones. What works: wrap at the natural widths, then if the widest
line × `highlightScale` crosses `maxWidth`, shrink the font just enough that
the natural break survives, and lay every word out in a slot of
`measure × highlightScale`, drawing it centred. Verified on a 720×1280 render:
2 lines, nearest green→white pixel gap 29–45 px at every hot-word position.

---

## 2026-12-09 — frame engine `write EOF` at close on a 720×1280@60 nvenc render (3/3)

**Claim:** on a 60 fps vertical composition (18 scenes, image panels with
`grade`, `h264_nvenc`), the frame engine's encode dies at the end with an
unhandled socket error: `Error: write EOF` (errno -4095) from the frame
pipe, exit 1 — every time (3/3 runs, different TTS engines, no other change).
The output MP4 is nonetheless complete and decodes cleanly (frame count
exact: 3480 @ 60 fps = 58.0 s; full decode `-v error` silent), but the
failure happens before `passes` run, so an in-render loudnorm pass never
applies (measured −27 LUFS on the raw file).

**Evidence:** three consecutive renders of the same composition (per-line command TTS,
HTTP server TTS, stdio child TTS) all end the same way after
`[kino] auto: using hardware encoder 'h264_nvenc'` and the grade-skip
warning. Same composition rehearsed on the ffmpeg engine completes,
grade applied, loudnorm pass applied.

**Implication:** until root-caused (suspect: frame pipe writer vs ffmpeg
stdin close ordering under nvenc at 60 fps), compositions that need
`grade` or in-render passes should render `engine: "ffmpeg"`, and any
frames-engine output must be verified by decode + frame count, never by
exit code. The error is also unhandled (crashes the process with a stack
instead of a clean render error) — worth a handler at the pipe site.

**Cross-refs:** `src/pipeline/render-frames.ts` (frame pipe),
`docs/sound.md` loudnorm pass section. Also observed same day: `grade` on
image elements is warned-and-skipped by the frame engine (documented
limitation, backdrop panels render ungraded).

---

## 2026-12-08 — rotate animation channel (frame engine, text) + bouncyLetters

`animation.rotate` (degrees, around the text box centre) is drawn by the frame engine's `drawText` only; the ffmpeg compiler has no text rotation and ignores the channel, like `letterSpacing`. `bouncyLetters()` uses it for per-letter arc flights: x/y deltas from each letter's slot (shared launch point → apex → slot with an `easeOutBounce` landing), spin settling to 0. Note frame-engine text `scale` animation does not scale glyphs (box only) — the pop there comes from the arcs, not scale.

## 2026-12-08 — shadow.blur glow (frame engine) + billboard-script template

`shadow: { color, blur }` now renders a canvas `shadowBlur` halo in the frame engine (hard offset copy suppressed when blur > 0); the ffmpeg path ignores `blur` and draws the hard shadow — same frame-only pattern as `letterSpacing`. Great Vibes (OFL, `assets/fonts/GreatVibes-Regular.ttf`) backs `billboard-script`: formal script, pale lime, built-in lime glow. `billboard-serif` gained the same glow at blur 22.

## 2026-12-08 — billboard-serif / pill-caption / eyebrow templates (reference-look pass)

Playfair Display Italic is already bundled (`assets/fonts/PlayfairDisplay-700Italic.ttf`), so the giant behind-subject serif word needs no font-style axis — the file itself is the italic face and draws on both engines. Text `box` corners are square in both engines; the pill look is a rounded-rect shape (`radius` = height/2) behind `pill-caption` text with `box: false`. Gradient text remains unsupported — solid pale lime (`#d9f99d`) stands in for the reference's lime gradient.

## 2026-12-08 — karaoke-pop preset + elastic-word template (motion-first)

`karaoke-pop` caption preset: Anton 84 karaoke, 3 words/group, `#ffd60a` spoken-word sweep, `fade: 0.08`, stroke 7 + shadow — and no `y`/`x`, so placement is per line (reference Shorts band ~60%: `y: "60%"`). `elastic-word` text template: Anton 116 with `easeOutElastic` scale-in (0.5s) — a timid ease-out reads as nothing at Shorts cut rates. Demo: `examples/karaoke-pop.ts`.

## 2026-12-08 — text templates carry no position

Built-in text templates (`hook-word`, `shout-word`, `bold-block`, `soft-line`, `title-card`, plus `billboard-word`) pin the *look* only — font, size, stroke, shadow, animation. No `x`/`y`/`offsetX`/`offsetY` in any template props; placement is per element so the same look can dodge faces/panels at a Short's 58–62% caption band or anywhere else. `billboard-word` previously pinned `x:"center", y:"center-180"` — removed; place it at head height yourself (~`center-180` on 720×1280). Regression test: `test/text-templates.test.ts` asserts position-freedom for every template in `TEXT_TEMPLATES`.

## 2026-12-08 — matte:true: builder dropped the option, VP9 drops alpha, captions sit at zIndex 100

Three bugs stacked to make the first billboard render wrong (word drawn *over*
the face, background black):

1. **Builder factories drop unknown options.** `video()` destructures known
   fields only, so `matte: true` (and `template:`) silently vanished before
   render() ever saw them. Fixed passthroughs in `video()`/`baseFrom()`.
   Lesson: a new element option is not done until the factory copies it.
2. **libvpx-vp9 drops alpha on encode in this ffmpeg.** `yuva420p` in,
   `yuv420p` out (verified on a synthetic alpha gradient). ProRes 4444
   (`prores_ks`, `yuva444p10le`, `.mov`) keeps alpha — the matte cache now
   writes `.mov`. The opaque fg layer also explained the black background:
   its RGB is black where the subject was removed.
3. **Captions default to `zIndex: 100`.** A subject matte on top of billboard
   captions must outrank that; the resolver sets matte elements to
   `zIndex: 9999` unless the author set one.

Also: matte inference device is selectable (`matteProvider`, script
`--provider auto|cpu|cuda`, default auto → CUDA when onnxruntime-gpu is
installed). The billboard look is saved two ways: the `billboard` caption
preset and `BILLBOARD_TEXT_TEMPLATE` (`billboard-word`) for hand-placed
`text()` elements via composition templates.

---

## 2026-12-08 — matte:true billboard on real footage: FAILED acceptance

Honest record, user verdict on the real talking-head clip: **failed**. Do
not present `matte: true` as solved for real footage.

What was proven: builder passthrough, FFV1 alpha round-trip, caption zIndex
and compile `preserveAlpha` bugs found and fixed; GPU matte runs (~22 s/60
frames at 720×1280 after registering pip CUDA DLL dirs before the
onnxruntime import); pixel counts on the real clip showed the word occluded
at centre. What was not achieved: a clean visual result — word over the
forehead in early frames, rembg sweeping the wall hat into the mask (black
spot over a letter), face coverage inconsistent. The synthetic CI fixture
(flat drawing) is not segmented as human at all, so the integration test
asserts alpha presence/shirt-vs-bg only, not face occlusion. A
largest-component + hole-fill cleanup was added to the matte script;
treat as unproven until a human accepts a full real-footage render.

---

## 2026-12-08 — frame engine is the default renderer; billboard preset

`engine` defaults to `"auto"`: the frame engine when the composition is inside
its v1 scope, ffmpeg fallback (with a log line naming the blocker) for video
elements/backgrounds, scene transitions, remote sources and browser HTML.
`frameEngineBlocker()` in render-frames.ts mirrors frame-draw's throws.
Explicit `cache: true` still selects the ffmpeg segmented path; explicit
`"frames"` wins over the cache. CLI gained `--engine`.

Also shipped: `billboard` caption preset (Anton, fitted to 0.96 width, flat
lime, head height) — one giant word at a time meant to sit *behind* the
subject. The occlusion is layering, not the preset: plate → billboard
captions → subject matte (alpha PNG/WebM from segmentation, or chroma key).
`examples/billboard.ts` proves the stack with generated plate/matte PNGs;
`test/billboard.test.ts` pixel-verifies lime visible both sides of the head
and gone at centre. The cosmetic `<video>` toggle on `/live`
(`captureStream` re-presenting the same draw) was removed the same day —
same pixels, no timeline of its own.

---

## 2026-12-08 — `kino preview` watches files itself; unrendered TTS is click-to-render in `/live`

`kino preview <file>` now runs the server as a hidden `__serve` child and
restarts it when a code file beside the composition changes (debounced,
extension-filtered, so `.kino-serve/` caches and logs never trigger it).
Restart = new boot id = the page's poll reloads it in place; the playhead is
preserved via `sessionStorage`. `--no-watch` opts out. A child that dies on a
composition error stays down until the next save.

Two sync bugs this exposed:

- **Stale mix:** `/api/mix.wav` was cached by fixed filename in a directory
  that survives restarts, so after an edit the old cut's audio played against
  the new picture. The filename is now keyed by a hash of the resolved audio
  tracks.
- **Cold TTS blocked the preview:** `ensureLive` resolved every `tts()` line
  before serving. It now resolves with `skipUnrendered`, so cold lines become
  `tts-pending.wav` placeholders; their caption chips render dashed amber
  ("TTS not rendered") and clicking one POSTs `/api/tts-render`, which
  synthesizes that single line through its own spec (Piper by default;
  command engines by their command cache key) and drops the live cache so
  the mix re-keys. Pending detection follows the code as written: `say()`
  stores specs (a `Voice` stores its spec), collected audio-first then
  narration, zipped against placeholder tracks in normalized order.

Limit that remains: a composition that `await voice()`s at import (the usual
generated pattern) still blocks on synthesis before any server starts when
the cache is cold — placeholders cover lazily resolved lines (`tts()` tracks,
`say("text")`, a Voice cache cleared after import), not import-time awaits.

---

## 2026-12-08 — `renderAudioWav` doubled its input indices; `/live` served no audio at all

**Claim:** `renderAudioWav` (`src/pipeline/render-frames.ts`) passed
`inputs.length` — the argv entry count, +2 per `-i` file — as each track's
input index. `buildAudioMix` pads are `[<ordinal>:a]`, so from the second
track on the graph referenced inputs that do not exist (`[22:a]` in a
16-input graph) and ffmpeg died at graph init with EINVAL
(4294967274). Single-track compositions worked, which is how it shipped.
In the browser the failure was silent: `/api/mix.wav` returned 500, the
`<audio>` element never loaded, and the preview simply had no sound.

**Evidence:** lifefromhell-1min (16 Chatterbox mono tracks): server error
graph showed a_track_10 fed from `[22:a]`. Rebuilding the same graph with
ordinals 0..15 inits cleanly. Mono `adelay=X|X` was ruled out first — both
ffmpeg 6.1 and 8.1 accept it.

**Fix:** count input ordinals (`inputCount++` per piece) in
`renderAudioWav`. Regression test `test/audio-mix-wav.test.ts`: three
delayed mono tones through `renderAudioWav`, asserting it resolves and the
mix is not silent. The main compile path computes indices correctly; only
the frame-engine/live mix builder had the bug.

---

## 2026-12-08 — the `/live` editor UI: absolute timeline rows collapse; backticks in CSS comments end the shell template

The editor UI (scene rail, multi-track timeline) lived only as a prototype
(`.kino/ffmpeg-probe/livepage-v3.ts`) served from a long-running tsx process;
`src/` still had the minimal player. Merged properly into
`src/pipeline/serve-pages.ts`: editor CSS appended to the shared shell (before
`</style>`), a `topmeta` span in the header, and the new `livePage` replacing
the old one as the file tail. Proxy (`/`) and render (`/render`) pages keep
working off the same shell.

Two bugs in the prototype, both visible in one screenshot:

- `.trackrow { position:absolute }` inside `.tlinner` whose height came only
  from the ruler: all four rows took overlapping static positions and the
  timeline collapsed to the ruler's 22 px. Rows must be in-flow
  (`position:relative`); chips/blocks inside them stay absolute. The playhead
  then spans the container's real height.
- A backtick in a CSS comment (`` `/live` ``) terminated the shell's template
  literal, producing `Cannot find name 'live'` at the comment and nonsense
  errors at the function head. No backticks anywhere inside the shell
  template — CSS comments included.

Verified: `tsc --noEmit`, `tsup`, fast tier 495 passed / 58 skipped, and the
server restarted on the new code — `/live` serves the editor markup,
`/api/live-comp` returns the normalized composition (scenes derived from
`norm.scenes`, not the raw markers), and the served module script passes
`node --check`.

---

## 2026-12-07 — the segment cache rendered every scene after the first **silent**

`renderSegmented` rebased scene `startTime`s to zero per segment but passed the
composition's audio tracks through unchanged. A narration track at `startTime:
2` therefore compiled to `adelay=2000` inside a 2 s segment and fell outside
the slice; every segment whose base was non-zero produced no audio for it.
Measured on a 3-scene probe: cached multi-track **-91 dBFS** against one-shot
**-33 dBFS**. This is also the 2026-11-21 "cached -55 vs one-shot -28 LUFS"
finding — that was this bug, not a gain problem.

The fix (`rebaseAudioTracks`) shifts each track by the segment's base, trims at
the segment edge through the source offset, gives a duration-less track the
slice's remaining length (otherwise `atrim=offset:totalDuration` empties it),
and prunes duck references to tracks that start after the segment. Fades are
dropped where a segment cannot reproduce them (a fade-in that already played; a
duration-less fade-out that is relative to the full composition end).

**The cache key does not version render logic**, so after fixing render code,
clear `.kino-cache` or old silent segments will be reused.

`test/segment-cache-audio.test.ts` (heavy tier, ~14 s) renders the same
composition one-shot and cached and compares per-window dBFS; verified it fails
with the fix reverted (5.7 dB gap at the 2 s window).

---

## 2026-12-07 — pre-scaling stills once at staging is a real win; GPU filters are not

A still that is scaled/keyframed used to be resampled on every looped frame.
`prescale.ts` now resamples each looped still **once** at staging, at the peak
size any animation will ask for, so the per-frame path only crops/overlays.
Measured 3 s scene at 720×1280: **2073 ms vs 3048 ms**. Default on; the graph is
unchanged.

`chromakey_cuda` is behind the same `scaleCuda` opt-in (default off). In
isolation it keys 1080p in **2.1 s vs 9.1 s** CPU, but end to end at 720×1280 it
is **3.48 s vs 2.68 s** — the per-frame upload/download round trip costs more
than the kernel saves, the same pattern as `overlay_cuda` and GPU captions. The
CUDA branch also must not serve `fit: "contain"`: there is no `pad_cuda` in the
bundled ffmpeg, so it stretched instead of letterboxing.

**NVENC encode remains the only GPU path that wins end to end on this card.**

---

## 2026-11-28 — layer transitions: `T` and `t` are not interchangeable

Layer transitions (slide, wipe, zoom, page flip) emit ffmpeg expressions in two
different places, and each place has its own time variable:

| Where the expression lands | Time variable | Set by |
| --- | --- | --- |
| the `geq` alpha pass | `T` | the geq filter |
| `overlay`'s `x=` / `y=` | `t` | the overlay filter |

Emitting `T` in an overlay expression fails at render time with

    [Eval] Undefined constant or missing '(' in 'T-0.0000)/0.7500,0),1))))))'
    Error when evaluating the expression … for x

and the process exits **4294967274** (i.e. −22, `EINVAL`), which looks like a
crash rather than a filter error. `progress()` therefore takes a `timeVar`
argument and slides/pushes pass `"t"`; everything else passes `"T"`.

Also: `overlay` escapes commas itself (`escapeExpr`), so a geometry expression
must contain **no** pre-escaped commas. The `geq` path is the opposite — the
writer escapes once, so its input must be unescaped. Both directions of that
mistake have now bitten once.

---

## 2026-11-28 — `anchor: "scene"` first shipped as a no-op

The first implementation measured the ramps from the scene but then **clamped
them back inside the element window**, so `anchor: "scene"` and `"element"`
produced byte-identical output. The probe caught it only because it printed both
variants side by side: identical numbers.

The bug it was meant to fix: an element with `duration: 2` in a 4s scene has its
whole window inside the scene, so "fade out with the scene" is meaningless
unless the **window** moves, not just the ramp. Scene anchoring now extends the
element's effective window to the scene end.

That has a second half. The overlay's `enable='between(t,…)'` and the `trim` are
computed from the element's own `startAt`/`duration`, so extending the ramp
alone leaves the layer cut off at its authored end and the fade never renders.
The compiler now computes one effective window and passes it down as
`transitionWindow`, which the overlay reads. **Two places that must agree should
read one value, not each recompute it.**

---

## 2026-11-28 — a page flip is a corner hinge, not a centred band

`xfade` has no page flip. A real 3D turn needs `perspective` or `remap` per
frame, which is far too slow for a per-layer filtergraph, and squashing the
layer with `scale` turns the panel into an unreadable smear at edge-on.

The first version revealed the layer as a **centred** band — `|cos(π·t)|` about
the middle. It measured correctly and looked wrong: a band in the middle of the
screen is a wipe, not a sheet of paper. The human asked for the corner.

It is now hinged on the **bottom-right corner**. The fold's normal is
`(-1,-1)/√2`, so the distance past it is `(W-X)+(H-Y)` — 0 at that corner,
`W+H` at the top-left — and the layer is revealed where that is below
`(W+H)·e`. The visible region therefore grows diagonally from the corner.

Measured coverage of the layer's four quadrants across the ramp:

| frame | BR | TR | BL | TL |
| --- | --- | --- | --- | --- |
| 2 | 13% | 0 | 0 | 0 |
| 3 | 40% | 15% | 0 | 0 |
| 4 | 50% | 43% | 19% | 1% |
| 6 | 50% | 50% | 50% | 45% |

The mask alone still reads as a wipe, so the same `geq` pass multiplies r/g/b by
`0.35 + 0.65·|cos|`. Peak luma stays at 42–64 through the turn against 255 when
settled.

`pageFlipUp` hinges on the bottom edge for a sheet lifted upward.

---

## 2026-11-28 — `easeOutBack` is wrong for a push

A push eased with `easeOutBack` overshoots and comes back. Measured on the
leftmost lit column: `90 → 40 → 50 → 60` — it travelled past its mark and
reversed, reading as a bounce. Slides use `easeInOut`, pushes `easeOut`. The
render test now asserts monotonicity, because "it moves" and "it moves the right
way" are different claims.

---

## 2026-11-28 — render tests were Linux-only, which is why they never ran

`layer-transition-render.test.ts` was gated `skipIf(process.platform !== "linux")`.
The transitions were developed on Windows, so the only tests that sample frames —
the only ones that catch a wrong picture — were skipped on every run that
mattered. Three bugs passed the unit tests that way.

The gate is now `KINO_SKIP_RENDER_TESTS=1`, an explicit opt-out for machines
without ffmpeg, rather than a platform guess.

---

## 2026-11-28 — `isAlignmentAvailable()` downloaded the model it was asking about

`isAlignmentAvailable()` is documented as "true when word alignment is usable (the
package is installed)". It was implemented as `(await loadAligner()) !== undefined`,
and `loadAligner()` calls `createAligner()`, which **fetches a ~317 MB model on
first use**.

Consequences, both observed:

- **The captions test suite hung.** Two tests call it to decide whether to skip;
  on a machine with the package installed but the model not yet downloaded, each
  run started a fresh fetch and the test timed out at 5 s with no output. The
  cache held three abandoned partial `.download` files (17–34 MB) from earlier
  attempts.
- **Any caller asking "is this installed?" paid for the install.** A cheap
  predicate is exactly what you use to *avoid* the expensive thing.

**Fixed** by making availability a filesystem question: `resolveAlignerEntry()`
returns the entry path from `import.meta.resolve` (which throws when absent and
does not load) or the cache copy's `existsSync`, and `loadAligner()` reuses it.
Measured **35 ms** where it previously ran for minutes.

**The general lesson:** a function named `isXAvailable` must not have side
effects. If it needs to *load* something to answer, it is `loadX`, and callers
that only want to branch should not be made to pay for it.

**Related test smell, fixed the same day:** both caption tests did
`if (await isAlignmentAvailable()) return;` — so on a machine with the aligner
installed they asserted **nothing**, and the suite was green everywhere except
where it mattered. They now exercise the fallback path in both install states.

**And CI must never need the aligner.** The optional model is 317 MB; a caption
path test must not depend on it. The two behaviour tests were rewritten to hold
whether or not the package is installed (no audio file → `auto` falls back to
even timing, `align` refuses with the `setup captions` message), and the one test
that genuinely needs the model is gated behind `KINO_TEST_ALIGNER=1`, which CI
never sets.

---

## 2026-11-28 — `xfade` needs BOTH inputs long enough, and `tpad`/`trim` round against you

Building `align: "after"` (scene transitions that run *between* scenes rather
than overlapping them) produced a video that was 12 frames long when 23 were
planned — with exit code 0.

Three separate traps, each measured on a 320x180 10fps composition:

| trap | measured |
| --- | --- |
| `xfade` output ends with its **second** input | 1.3s + 1.0s, `offset=1.0 d=0.3` → **20 frames (1.9s)**, not 23 |
| `tpad=stop_mode=clone:stop_duration=0.3` at 10fps | **13 frames (1.2s)**, not 1.3s — it pads whole frames and rounds down |
| `trim=end=1.3` at 10fps | **13 frames (1.2s)** — `end` is half-open, the frame stamped exactly at `end` is dropped |

**What works:** hold one frame past the target and trim half a frame past the
exact length:

```text
tpad=stop_mode=clone:stop_duration=<ceil(dur*fps)+1 / fps>,trim=end=<target + 0.5/fps>
```

and apply it to **both** scenes involved — the outgoing one so the blend has
material at `offset`, the incoming one so the blend is not cut off at the end.
With both held: **23/23 frames**.

**Also:** `xfade` transitions are a fixed list. `zoomin` and `rectcrop` are not
in it; `circleopen`/`circleclose` are. A bogus name fails at render time, not at
validation.

**Why this is worth remembering:** the graph looked right in the text and every
unit test passed. Only counting frames found it.

---

## 2026-11-28 — `applyBlendAndMask` never applies opacity; a fade must use `applyMediaOverlay`

A layer transition built as an alpha ramp was added to `ax.opacity`, and the
compiled graph contained **no `geq` at all** — the element rendered at full
opacity for the whole clip.

Cause: the media branch routes to `applyBlendAndMask` whenever it decides the
element is "special". That function handles `blend` and `mask` only; it takes an
`ax` argument and **passes `{}` instead of it** at the call site. Opacity is
applied exclusively by `applyMediaOverlay`'s `format=rgba,geq=…:a='255*(…)`'`
pass.

So the rule is: **anything that changes alpha goes through `applyMediaOverlay`**;
`applyBlendAndMask` is for compositing modes and mattes, not for transparency.

Second trap in the same code: `hasAnimation` was computed from `ax` *before* the
transition folded into `ax.opacity`, so a transition-only element took the
static path. Compute it after.

Third: the expression must **not** pre-escape its commas. `applyMediaOverlay`
escapes them when it writes the `geq`, so escaping here produced `\\,`, which
ffmpeg parsed as a literal backslash — `Missing ')' or too many args`.

---

## 2026-11-21 — On Windows, `.EXE` beats `.CMD` on PATH regardless of order

**Claim:** putting a stub directory first on `PATH` does **not** make a `.cmd`
stub win over an installed `.exe` of the same name. Windows resolves a bare name
through PATHEXT (`.COM;.EXE;.BAT;.CMD;…`), and the extension order decides — not
the directory order.

**Evidence:** `test/ytdlp.test.ts` put a stub dir first on PATH and still ran the
real `C:\Users\Abhay\.bun\bin\yt-dlp.exe`:

```
where yt-dlp -> C:\Users\Abhay\.bun\bin\yt-dlp.exe
                ...\Scripts\yt-dlp.exe
```

with `PATH has tmp: false` — the stub dir was not even reached. Before a real
yt-dlp existed the same test failed with `ENOENT`; installing one changed the
failure to a live network call to `example.com`, which is how it was caught.

**What it means:** never rely on PATH precedence to shadow a Windows binary.
Give the code an explicit override (`KINO_YTDLP` in `src/remote/ytdlp.ts`) and
have the test point at the stub directly. Also: a `#!/usr/bin/env node` script
with no extension cannot run on Windows at all, `chmod 0o755` is a no-op there,
and `spawnSync` needs `shell: true` before it can launch a `.cmd`.

---

## 2026-11-21 — A stateful frame server was the wrong shape; the stateless probe was right

**Claim:** compositing frames on demand through a long-lived ffmpeg looked like
the fix for the multi-minute proxy build, but it was never made to serve a frame
reliably over HTTP. The stateless shape — spawn, read N frames, exit — worked on
the first try and is what the class now does.

**Evidence:** the pruned video-only graph (1,838/2,057 chains) produced **120
correct frames, exit 0**, at ~67 ms/frame, first frame 10.5–14.5 s, on the
70-scene chapter at 144p. The same graph behind a stateful `LiveRenderer` failed
four times in sequence: a listener leak (`MaxListenersExceededWarning: 11 data
listeners on Socket`, then ECONNRESET), then consumed frames never re-served
(`ended at frame 5351 before 300`), then a skip loop that pruned the frame it
was waiting for, then every request returning 500.

**What it means:** the proxy path stays the recommended preview (0.5–5 ms/frame
after one build, verified end to end this session). The build wait is the real
problem, and the answer is a **segment cache**, not another live renderer. Full
post-mortem in `.memory/findings-live-render.md`.

---

## 2026-11-21 — `node:sqlite` cannot be statically imported into a tsup bundle

**Claim:** `import { DatabaseSync } from "node:sqlite"` produces a bundle that
dies at load with `ERR_MODULE_NOT_FOUND: Cannot find package 'sqlite'`. esbuild
strips the `node:` scheme.

**Evidence:** four attempts, each failing differently:

| attempt | failure |
| --- | --- |
| static import | `from "sqlite"` in output → `ERR_MODULE_NOT_FOUND` |
| `external: ["node:sqlite"]` | prefix still stripped, same error |
| `onResolve` plugin marking it external | prefix still stripped |
| `require("node:" + "sqlite")` | ESM bundle throws `Dynamic require of "node:sqlite" is not supported` |
| top-level `await import(...)` | `Top-level await is currently not supported with the "cjs" output format` |

**What works:**

```ts
import { createRequire } from "node:module";
function loadSqlite() {
  return createRequire(import.meta.url)("node:" + "sqlite");
}
```

Called lazily from the constructor, so the built-in is only touched when a
database is actually opened.

**What it means:** any Node built-in added after `@types/node` was pinned will
also need a local `.d.ts`. `src/types/node-sqlite.d.ts` exists for that reason
and should be deleted if the types are ever raised to v22+.

---

## 2026-11-21 — A bad escape in a template literal kills the page silently

**Claim:** when HTML is generated from a template literal, `"\n"` inside the
inline `<script>` becomes a real newline, the script fails to parse, and **every
line of it stops running** — with no visible error unless you open the console.

**Evidence:** the showcase page rendered two empty `<select>`s. The markup
contained both elements, so a presence check passed. Parsing the served script
in `vm` gave the real cause:

```
page.js:268
        hint.textContent = msg.split("
                                     ^
SyntaxError: Invalid or unexpected token
```

The source said `msg.split("\n")`; the served page had a literal newline. The
fix is `"\\n"`.

**What it means:** for generated pages, check that the script **parses and
runs**, not that the markup contains the elements. `scripts/showcase/verify-page.mjs`
does this: `new vm.Script(...)` then `vm.runInContext` against a DOM shim, then
asserts the selects actually filled. Its shim must also copy the browser rule
that a `<select>` takes the first option's value, or it reports a false failure.

---

## 2026-11-20 — An absolute Windows path in a `drawtext` option breaks the filtergraph

**Claim:** `drawtext=textfile='C:\Users\…\w.txt'` fails with
`Both text and text file provided`, because `:` separates filter options. The
parser splits `textfile` from its value, and the leftover is read as a bare
`text` argument.

**Evidence:** reproduced directly against ffmpeg 6.1.1:

```
drawtext=textfile='C:\…\w.txt':fontfile='D:\…\Inter-Regular.ttf':…
→ [Parsed_drawtext_0] Both text and text file provided. Please provide only one
```

Forward slashes alone do **not** help — `C:/…` still has the colon. Escaping it
does: `C\:/Users/…` renders (exit 0, PNG written).

**Implication:** every path reaching a `drawtext` option must go through
`escapeFFmpegStr()` (`src/pipeline/position.ts`), which escapes `\`, `'` and `:`.
`text.ts` already did; `captions/index.ts` hand-rolled its `fontfile` and
`textfile` arguments and was broken on Windows for any absolute font path. Fixed
in `captionImages` for all three sites.

**Cross-refs:** `tickets/031`.

---

## 2026-11-20 — `C:` has 3.1 GB free, and that is where every scratch file goes

**Claim:** all kino intermediates land in `os.tmpdir()`, which on this machine is
`C:\Users\Abhay\AppData\Local\Temp` — and `C:` had **3.1 GB free** at the time of
writing. A long captioned render writes one PNG per caption word plus a staging
copy of every panel.

**Evidence:**

```
C:  OS         236.4 GB total,  3.1 GB free
D:  New Volume 237.7 GB total, 61.2 GB free
```

Scratch paths found in the source: `compile.ts:199`, `export.ts:223,257`,
`preview.ts:58`, `render.ts:89,100,126`, `takumi-elements.ts:31` — every one uses
`tmpdir()` directly.

**Implication:** scratch now lives in `<output dir>/.kino/`, next to the render
(see `tickets/029`). Same filesystem as the output, so nothing crosses a disk
boundary, and it is visible and deletable without hunting through
`%LOCALAPPDATA%`. `KINO_TMP` overrides it — `/dev/shm` on Linux, a RAM-disk
drive letter on Windows. The segment cache (027) must **not** follow it to a RAM
disk, since that cache is meant to persist between runs.

**Cross-refs:** `tickets/029`, `tickets/030`.

---

## 2026-11-20 — CUDA wins in isolation and loses in the pipeline

**Claim:** `scale_cuda` is ~3× faster than CPU `scale` when measured alone, but
**slower end to end**. Do not ship a filter-level speedup on the filter-level
number.

**Evidence:**

Isolated, 300 frames at 1080p, `-f null`:

| Chain | Time |
| --- | --- |
| CPU `scale` + CPU `overlay` | 10,949 ms |
| `scale_cuda` + CPU `overlay` | 3,613 ms |
| `scale_cuda` + `overlay_cuda` | 12,312 ms |

End to end, 36 s composition at 1080p, real encode:

| Build | Time |
| --- | --- |
| CPU scale | **39.1 s** |
| `scale_cuda` auto | 44.5 s |

**Why:** `zoompan` and `drawtext` have no CUDA variants, so every element pays
an upload *and* a download per frame. That round trip costs more than the resize
it saves. The isolated benchmark had no CPU-only filter in the chain; a real
composition always does.

**Implication:** `scaleCuda` ships **default off**. A filter-level win is not a
render-level win, and the gap here was large enough to invert the sign. Parity
was fine (1.5–3.7/255) — the problem was purely the round trip.

**Cross-refs:** `tickets/026`.

---

## 2026-11-21 — A frame cost was process spawn, not render cost

**Claim:** kino's per-frame cost was almost entirely Windows process startup, not
decoding or compositing.

**Evidence,** 640×360 proxy, best of several:

| shape | cost |
| --- | --- |
| spawn per frame (old `Preview.frame`) | 623 ms |
| `ffmpeg -version` alone, no decode | **641 ms** |
| 30 frames in one process | 531 ms total (17.7 ms/frame) |
| decode the whole proxy once | 0.0004 ms/frame |

`ffmpeg -version` does no work and costs the same as a full frame. A spawn on
this machine is ~640 ms — more than decoding 30 frames.

**Implication:** never put a process on a per-frame path. The fix is to decode
the proxy once into RAM and serve frames from memory: 4.75 ms/frame over HTTP,
211 fps, on a real 21.5 s composition.

**Trap hit once:** caching frames but still encoding each to JPEG measured
**662 ms — no gain at all**, because the encode was another spawn. The win only
arrives when ffmpeg leaves the per-frame path completely.

**Cross-refs:** `src/pipeline/frame-cache.ts`, `docs/studio.md`.

---

## 2026-11-21 — Preview must resolve TTS before compile, or every voice() clip fails

`compile()` is synchronous and `prestageRemoteAssets` expects every `src` to be
a path string. `render()` resolves TTS first; `Preview.open` did not, so a raw
`{ __kinoTts: true, text, options }` spec reached it and:

```
TypeError: src.startsWith is not a function
```

Any composition using `voice()` therefore failed to preview. Fixed by resolving
TTS in `Preview.open` exactly as `render()` does, plus a guard in `isRemote` so a
non-string cannot take down the whole compile.

**Rule:** anything that calls `compile()` on a user composition must run
`resolveTtsTracks()` first when `compositionHasTts()` is true.

**Cross-refs:** `src/pipeline/preview.ts`, `src/tts/resolve.ts`.

---

## 2026-11-21 — An animated element skipped its fit filter entirely

An element with a `scale` animation emitted
`scale=w='max(2,iw*<expr>)':h='max(2,ih*<expr>)'` straight onto the raw input,
**replacing** the fit/downscale filter. `iw`/`ih` are the *source* size, so:

- in a preview, a 870 px panel went into a 640 px frame undownscaled and hung off
  the right edge — every animated panel, because nearly every panel is animated;
- the target `width`/`height` were computed and then thrown away.

Fixed by applying the fit first, then the animated scale. Verified by pixel
bounding box, not by eye: 2 px worst edge error at 640×360.

**Second half of the same bug:** `previewScale` was applied to the scale filter
but not to the overlay position, so a panel was drawn at the right size in the
wrong place. One `previewMedia` value now feeds scale, position, animation and
the still-window trim, so they cannot disagree about coordinate space.

**Cross-refs:** `src/pipeline/compile.ts`, `src/pipeline/elements/media.ts`.

---

## 2026-11-21 — `reveal` captions: estimate for layout, and per-word `text_h`

Two bugs, one cause: `reveal` emitted **one element per word**.

**Gaps.** Each word's x came from `estimateTextWidth`, whose lowercase price is
0.52em where the font draws closer to 0.25em. That estimate is the advance, so
the error became a gap, and because each word's error differed the gaps were
uneven — 15, 40 and 14 px in one line. A line read `Whathas`.

**Baseline.** `bottom-N` compiles to `h - text_h - N`, and `text_h` is *that
element's* height. Per-word elements each got their own baseline, so a word with
an ascender (`have`) sat higher than one without (`you`). That reads as
inconsistent font size; the size was never different.

**Fix:** one element per line, full text, with `captionWords` driving the
highlight. One `text_h`, and the font does the layout. Word gaps 16/18/14/19 px,
baseline spread 0 px.

**Wrong turn worth recording:** the first fix kept per-word elements and measured
real glyph widths with ffmpeg (batched, ~700 ms per line). Gaps became correct
but the baseline stayed broken — per-word elements still each got their own
`text_h` — and the caption suite went from seconds to **411 s**. When a font is
doing the drawing, let it do the measuring.

**Cross-refs:** `src/captions/index.ts`, `src/pipeline/elements/text.ts`.

---

## 2026-11-20 — A true live preview is not possible with a filtergraph batch renderer

**Claim:** kino cannot preview like a video editor (play instantly, no encode)
because one composited frame on demand costs **654 ms**, and an editor needs
24–30 fps.

**Evidence:** 640×360, one scene, text only. Compile the composition, extract
the artifact, run the compiled filtergraph with `-frames:v 1 -f rawvideo`, and
time it:

```
compile:  1654 ms   (once)
one frame: 654 ms   (cold — spawn + graph build + decode + composite)
```

**How an editor differs.** Premiere or Resolve keeps a process alive, keeps
decoded sources cached, and composites only the frame under the playhead. That
is the same work as an export minus the encode and minus the file write, which
is why it is instant. kino compiles the whole timeline into one ffmpeg
filtergraph: asking for one frame means spawning ffmpeg, building the graph,
decoding from the start of the relevant inputs, compositing, and exiting.

**Implication:** a proxy is the only shape that gives smooth playback, because
by the time you watch it, it *is* a video file. `serve()` does that: the proxy is
an all-keyframe mp4, so `<video>` plays it at full speed and seeks instantly.
The "instant" part is the seek, not the build. Calling the proxy build "live
preview" is wrong — it is an export at proxy size.

A real live preview would need a persistent renderer that keeps state between
frames. That is a different engine, not a feature.

**Cross-refs:** `tickets/021`, `src/pipeline/serve.ts`.

---

## 2026-11-20 — `overlay_cuda` is slower than CPU overlay

**Claim:** `overlay_cuda` loses to CPU `overlay` on a 4 GB laptop card, and the
winning shape is GPU-resample then CPU-composite, not all-GPU.

**Evidence:** 300 frames, 1920×1080, two inputs, `-f null` (no encode), RTX 3050
4 GB, ffmpeg 6.1.1 gyan.dev:

| Chain | Time |
| --- | --- |
| CPU `scale` + CPU `overlay` | 10,949 ms |
| `scale_cuda` + CPU `overlay` | **3,613 ms** |
| `scale_cuda` + `overlay_cuda` | 12,312 ms |

**Why:** `overlay_cuda` needs two uploads plus a download per frame. On a 4 GB
card that round trip costs more than the composite it saves.

**Implication:** do not reach for "all GPU" as an optimisation. Upload for the
resample, download, and composite on the CPU. Also note `drawtext`, `zoompan` and
`geq` have **no CUDA variants** — any of them in a chain forces a download
anyway, so a whole-scene GPU graph is never achievable for a typical composition.

**Cross-refs:** `tickets/026`.

### Correction (same day) — the mechanism was wrong, the conclusion was right

The table above changed **two** variables per row, so it never measured
`overlay_cuda` on its own. Re-measured with one variable per row, decoded inputs,
best of 3, every chain gated on actually emitting 300 frames:

| Chain | 1080p | 720p | 360p |
| --- | --- | --- | --- |
| CPU scale + CPU overlay | 1,528 ms | 1,434 ms | 1,436 ms |
| CPU scale + **overlay_cuda** | 2,196 ms | 1,881 ms | 1,830 ms |
| *upload+download only, no filter* | *1,712 ms* | *1,482 ms* | *1,452 ms* |

`overlay_cuda` loses at every size, so the conclusion stands. But **the cost is
not bandwidth.** The bare round trip costs ~1,450 ms even at 640×360 — one ninth
the pixels of 1080p — so it is **fixed per-frame overhead** (allocation,
synchronisation, context switching), not data volume. Resolution cannot rescue
it.

GPU use was verified, not assumed: `nvidia-smi` showed utilisation 0% → ~50% and
VRAM 689 → 872 MiB during a CUDA chain. The filters do run on the card; they
spend their time on bookkeeping.

Two traps this exposed, both worth remembering:

- **A crashed ffmpeg looks like a fast ffmpeg.** Three of my benchmark rounds
  timed processes that had failed with `Filter format:default has an unconnected
  output`. Gate every chain on emitting the expected frame count before timing
  it.
- **My absolute numbers do not match the ones above** (1,528 ms vs 10,949 ms for
  the same shape). Something in the original setup differed and could not be
  reconstructed. Treat the original absolute figures as unreproduced; only the
  relative ordering survived.

**Cross-refs:** `tickets/026`.

---

## 2026-11-20 — `zoompan` flattens alpha and only zooms 1–10

**Claim:** `zoompan` cannot stand in for `scale=…:eval=frame` in general. It
returns an opaque frame regardless of input format, its output size is fixed at
`s=WxH`, and its `z` option is documented as **range 1–10**.

**Evidence:**

- Alpha: an RGBA source (red/blue halves) rendered through
  `format=rgba,zoompan=z=1:d=1:s=64x64` came back every pixel `0,0,255,255`.
  Adding `format=rgba` *before* the filter does not help.
- Range: `ffmpeg-filters.html` §zoompan — "Set the zoom expression. Range is
  1-10." So `popIn` (starts at 0.8) and any shrink-out are out of range.
- Size: `s` is the output size, so a 640×360 element on a 1920×1080 frame would
  be **cropped**, not scaled.

**Implication:** only opaque, full-frame elements with a linear ramp inside 1–10
and no opacity animation may use it. Everything else keeps `scale`. Each of these
guards prevents a silently wrong picture rather than a slow one — never clamp to
make one fit.

**Cross-refs:** `tickets/025`.

---

## 2026-11-20 — `zoompan` matches `scale` only when both are anchored the same

**Claim:** the two paths zoom about different origins unless you match the
anchor, and a mismatched comparison looks like the motion is *inverted*.

**Evidence:** a bright dot tracked across a 6 s ramp.

With `scale` (top-left anchor) vs `zoompan` centred, the dot moved +5 px one way
and −7 px the other — apparently opposite directions. With `scale` **plus a
centred overlay** vs `zoompan` centred, they agreed to 0–2 px at every timestep.

**Why:** a point at distance `d` from centre lands at `d·z` under `scale` with a
centred overlay, and at `d/z` under a `zoompan` that crops inward about the
centre. They coincide only when the origins match.

**Implication:** when comparing two render paths, make sure both are anchored the
same way before concluding they differ. This cost two wrong conclusions — the
first said "opposite direction", the second said "cannot work".

**Cross-refs:** `tickets/025`.

---

## 2026-11-20 — `--preview` must composite small, not downscale at the end

**Claim:** appending `scale=-2:H` after the whole graph does full-resolution work
and throws it away, so a 144p preview costs as much as a 1080p render.

**Evidence:** a 3:58 composition with 75 panels showed no `scale=` before the
encoder in `--preview 144 --dry-run`, and a render burned 2,135 CPU-seconds.
After moving the downscale to element entry, a 36 s 6-scene bench at 144p took
20.4 s.

**Implication:** a preview has to change the frame the composition runs on, not
just the frame it writes. The scene graph stays identical — same elements, same
timing — only the pixel grid differs.

**Cross-refs:** `tickets/024`.

---

## 2026-11-20 — A still keeps decoding until it is trimmed

**Claim:** `-loop 1 -i panel.jpg` runs for the whole timeline. `enable='between()'`
in the overlay hides the result but does not stop the work.

**Evidence:** a panel on screen for 6 s in a 238 s composition paid for 238 s of
decode; single-input cost measured at 27 ms/frame, multiplied by 75 live inputs.

**Implication:** bound each still with `trim=end` on its own branch. Keep the trim
on the filter, not `-t` on the input: inputs stay byte-identical, so a mis-sized
window can only shorten one layer and cannot starve a later scene.

**Cross-refs:** `tickets/023`.

---

## 2026-11-20 — Tests must not depend on the host GPU

**Claim:** any test that compiles a composition without pinning `encoder` gets a
different filtergraph on a machine with a GPU.

**Evidence:** `resolveEncoderSync` falls through to `detectBestEncoderSync`, which
probes the card. On an RTX 3050 it returns `h264_nvenc`; the tests asserted on
`libx264` flags and failed with `-c:v h264_nvenc -preset p2 -rc:v vbr -cq 20`.

**Implication:** `vitest.config.ts` sets `KINO_ENCODER=libx264` for the whole
suite, and `resolveEncoderSync` honours it. Tests that care pass `encoder`
explicitly. A filtergraph assertion that passes locally and fails on CI (or the
reverse) is almost always this.

---

## 2026-12-07 — FFmpeg 8 changed `overlay`'s alpha default, and it silently killed motion blur

**Claim:** `overlay` without `alpha=straight` blends an RGBA source as
*premultiplied* on FFmpeg 8.x, while 6.1 can only do straight. Any layer built
from our premultiplied transparent canvas therefore renders differently on the
bundled Linux ffmpeg (8.1) than on `ffmpeg-static` (6.1, Windows).

**Evidence:** motion blur's smear went dark and vanished past 8 samples on 8.1
while looking right on 6.1. `-h filter=overlay` shows `alpha` (default `auto`)
on 8.1 and no such option on 6.1. Replaying the exact args kino spawned, with an
RGBA still, reproduced it; adding `alpha=straight` made 6.1 and 8.1 output
identical (16-sample smear span ramp `40..416` on both).

**Implication:** pin alpha mode on every `overlay` that composites a layer with
an alpha channel. `auto` is a version-dependent guess. Same class of bug lurks
in the text-blur path (`compile.ts`, `tmix` with no unpremultiply).

**Cross-refs:** commit `6bba8f0`; `findings.md` 2026-12-07 install entry below.

---

## 2026-12-07 — BtbN's rolling archive outgrew the pure-JS xz extractor

**Claim:** the Linux ffmpeg postinstall died with
`get_next_output failed with error code 4` (XZ_MEMLIMIT_ERROR) after 64 KB of a
valid archive, on every fresh install and in CI.

**Evidence:** reproduced on Windows with the same `xz-decompress` deps while the
system `tar -xJ` read the same file fine; the archive is now 59.6 MB and its
dictionary exceeds xz-embedded's cap. CI had been green only because the
`vendor/` action cache was still warm; once it expired (7 days), install broke.

**Implication:** extract with the platform `tar` first and keep pure-JS as a
fallback; check downloaded bytes against `Content-Length`. Prefer pinning the
archive (immutable URL + SHA-256) over BtbN's `latest` — the rolling asset
changed both its compression and, via FFmpeg 8, its filter behaviour.

---

## 2026-12-08 — `amix` normalizes by default, so loudness depended on track count

**Claim:** every `amix` without `normalize=0` divides the programme by its
input count. A mix's level therefore changed with how many tracks existed,
and one-shot vs per-segment renders inherited different divisors.

**Evidence:** identical sine at volume 0.5 rendered through kino: 1 track and
8 sequential tracks now measure the same (`mean -27.1 dB, max -24 dB` both).
Before the fix the 8-track render sat ~9 dB lower; on real chapters the
collapse reached tens of dB (paper-ghost measured −2.3 dB per doubling,
−65 dB on a 116-track chapter, worked around with an external loudnorm).

**Implication:** both `amix` sites in `src/pipeline/audio.ts` (final mix,
duck sidechain keys) carry `normalize=0`. Track volumes already state the
intended levels. Overlapping peaks can now exceed full scale at the mix
point — the `loudnorm` pass measures and targets the finished file, and a
standalone PCM mixer (frame-engine work) must sum, never average.

**Cross-refs:** commit `4857e62`.

# Done

Newest first. Detail lives below each summary; the summaries are what to read if
you only want the shape of a day.

## 2026-12-08

**Audio mix fixed at the root (`normalize=0`); frame-engine direction decided.**

- `amix` was dividing the programme by its input count (ffmpeg default
  `normalize=1`) at both mix sites in `src/pipeline/audio.ts`. Now sums;
  1-track vs 8-track identical sine renders measure equal (−27.1 dB mean).
  Commit `4857e62`.
- Direction (human, 2026-12-08): a `renderFrame(t)` compositor becomes the
  single source of truth for export and live browser preview; ffmpeg keeps
  decode/encode/mux only. Segment cache is out of v1 (audio is mixed once,
  globally, absolute timeline); browser preview draws live on canvas — no
  proxy pre-render. Rust/wgpu renderer rejected in favour of the Canvas API
  (same draw code must run in the browser).
- Frame engine v1 shipped (`6cc9c01`): `engine: "frames"` draws on
  skia-canvas and pipes raw RGBA to ffmpeg; audio via the existing
  `buildAudioMix` graph to one WAV. Supported: colour/gradient/image
  backgrounds, images (cover/contain/fill), shapes, text incl. karaoke
  words, `tak:` PNGs. Not yet: video elements, transitions, blends/masks,
  grades, chroma key, expression positions — loud errors or warnings.
  Measured: 60 s @ 720×1280 (6 scenes, pushes, karaoke, loudnorm) in
  **25.5 s**, exactly 1800 frames; pans smoother than ffmpeg's `zoompan`.
  Also fixed in the same commit: builder `text()` silently dropped
  `captionWords`/`highlight` (the blur/id class of bug) — now typed+copied.
  Frame-only text options added: `fontStyle`, `letterSpacing`,
  `uppercase`, `underline` (ffmpeg engine warns and ignores).
- Bundled fonts (`e5710c9`): 106 free TTFs in `assets/fonts/` (~7.4 MB,
  OFL/Apache texts alongside; no Japanese faces). `fontFamily: "Bebas Neue"`
  resolves in the normalizer to a bundled `fontFile` for both engines;
  `listBundledFonts()` exported. Frame engine registers a bundled family's
  weights as one Skia family, so `fontStyle: "700"` picks the real bold.
  `THIRD_PARTY_LICENSES.md` added (`546c151`).
- Live browser preview (`b739b36`): draw core split into
  `src/pipeline/frame-draw.ts` (no Node imports, injected deps) with a
  tsup browser entry (`dist/browser/frame-draw.js`). `serve()` gains
  `/live`: browser draws every frame itself on canvas — master clock,
  play/pause/scrub, one global mix WAV synced to the clock — for the
  frame-engine subset; proxy preview at `/` unchanged as fallback.
  Smoke-verified endpoints live (`/api/live-comp`, `/api/asset`, `/api/font`,
  `/api/mix.wav`, `/api/frame-draw.js`). Docs overhaul running in a
  background subagent (slices 1–3 committed).
- Live editor redesign (uncommitted at time of writing): `/live` rebuilt
  from scratch as an editor bench — scene rail with thumbnails + search,
  fitted canvas with Fit/100%/200%, transport with frame stepping and loop,
  multi-track timeline (Captions word chips, Graphics chips, Video scene
  blocks with thumbnails, Music waveform from the decoded mix) with zoom.
  Also fixed in passing: canvas overflowed the stage (captions hidden
  behind chrome) — fitted explicitly in JS now.

---

## 2026-12-07

**The segment cache was silently dropping delayed audio; GPU filters lose end to end; stills are pre-scaled once; 2.0.0 shipped.**

- **Released `@glitchoff/kino@2.0.0`** (tag `v2.0.0`, annotated, on `41ba2f1`).
  First release since 1.4.0 on 2026-08-07. Carries the deliberate breaking
  change: JSON compositions are gone, the CLI reads `.ts`/`.mjs`/`.kino` only.
  `npm publish` via OIDC trusted publishing; the registry took ~20 minutes to
  serve 2.0.0 while the workflow had already printed `+ @glitchoff/kino@2.0.0`,
  which briefly looked like a phantom publish.
- Linux install was broken on every fresh machine: BtbN's rolling n8.1 archive
  now exceeds xz-embedded's dictionary cap, so the pure-JS extractor died with
  `get_next_output failed with error code 4` after 64 KB. Extraction now tries
  the platform `tar -xJ` first and keeps WASM as the fallback; the download is
  length-checked. CI had only been green because the `vendor/` action cache was
  warm. Commit `0f96097`.
- Motion blur was broken on FFmpeg 8.1 but fine on 6.1 (ffmpeg-static, Windows).
  FFmpeg 8 gave `overlay` an `alpha` option defaulting to `auto`, which resolves
  to *premultiplied* for our RGBA stills, so the averaged layer came out dark and
  vanished past 8 samples. Fixed by pinning `alpha=straight`, which makes 6.1 and
  8.1 produce identical output. Commit `6bba8f0`, after `cb843bf` which added
  `unpremultiply` (still needed for the double-alpha, but a no-op on 8.1).
- `publish.yml` ran `pnpm test` before `tsup`, so two suites importing
  `@glitchoff/kino` failed to resolve the package on the release run. Build now
  runs before test, matching `ci.yml`. Commit `41ba2f1`.
- `renderSegmented` rebased scene times but not audio `startTime`s, so a
  narration track at t=2 s landed outside every segment after the first. Cached
  multi-track renders measured **-91 dBFS** vs **-33 dBFS** one-shot. Fixed with
  `rebaseAudioTracks` (shift, edge trim, duration-less length, duck pruning,
  fade drops). New heavy test `test/segment-cache-audio.test.ts` compares
  one-shot and cached windows and fails (5.7 dB gap) with the fix reverted.
  Commit `91c37ca`. Fast suite after: **544 passed, 9 skipped** (the nine are
  platform/render guards).
- Pre-scale stills at staging (`30e2cc7`): 3 s scene at 720×1280 **2073 ms vs
  3048 ms**, graph unchanged, default on.
- GPU (battery re-checked plugged in): `chromakey_cuda` keys 1080p in 2.1 s vs
  9.1 s isolated, but end to end at 720×1280 is 3.48 s vs 2.68 s. Wired behind
  `--scale-cuda`, default off, commit `af42d9b`. `fit: "contain"` excluded from
  the CUDA branch (no `pad_cuda`; it was stretching). NVENC encode remains the
  only end-to-end GPU win.

---

## 2026-12-05

**`startAt` vs `trimStart` — two clocks, now stated plainly and locked by a render test.**

- `startAt` (every element) is when the element appears *in its scene*;
  `trimStart`/`trimEnd` choose where *in the source* playback begins. A video
  with `startAt: 6` in a 2 s scene never appears, and that is placement working
  as documented — not a seek failing. A downstream report called exactly that a
  black-render bug; measuring rendered pixels on a gray-per-second source
  showed all three combinations correct (timeline offset, source seek, both).
- No engine change. `docs/content.md` and `docs/schema-reference.md` now
  contrast the two clocks explicitly, and `test/video-startat-trim.test.ts`
  (heavy tier, ~5 s) asserts the luma at sampled times for all three cases.

---

## 2026-11-28

**`speed` — time stretching on clips and audio, plus a speed pass.**

```typescript
s.video("./clip.mp4", { speed: 2 });        // picture + sound retimed together
audio({ src: "line.wav", speed: 1.25 });    // shorter, same pitch
passes: [{ type: "speed", factor: 1.25 }]   // whole finished file; re-encodes
```

`src/pipeline/speed.ts` holds the arithmetic (`atempoChain`, `setptsExpr`,
`retimedDuration`, `speedFor`) with 20 tests.

- **It is time stretching, not resampling.** `atempo` changes duration and keeps
  pitch. `asetrate` would halve the length and transpose an octave up, turning
  narration into a chipmunk. `TIME_STRETCH_CONTRACT` exports the intent so it is
  checked, not remembered.
- **`atempo` caps at 2 per instance**, so 4× is `atempo=2,atempo=2`. Clamping
  instead of chaining would silently render the wrong speed.
- **Duration shrinks by the factor** — 10s at 2× occupies 5s. That is what makes
  speed compose with `cuts`: cut first, then retime.
- **Two things share the name.** Layer `speed` is free (inside the normal
  encode); a **speed pass** is the only pass that re-encodes video, so it costs
  what a render costs.
- **Measured:** 6s clip at 2× → 3.00s, pitch ratio 0.997 (tone did not shift).
  `scripts/probe/speed-proof.ts`.

Bugs hit while building it, both caught before shipping:

- **The speed pass emitted `-filter:v "PTS/1.25"`** — an expression, not a
  filter. FFmpeg needs `setpts=PTS/1.25` and failed with
  `No such filter: 'PTS/1.25'`, writing no file. **The unit tests passed anyway**
  because they checked `setptsExpr()`'s return value, not that the pass wrapped
  it. Fixed, and four tests now assert the filter starts with `setpts=`, that the
  audio stage matches the factor, and that the video is *not* stream-copied.
  The lesson: test the **arguments handed to ffmpeg**, not the helper that
  produced one of them.
- The cut path applied speed **twice** — once per piece, again after the concat
  join. Caught by reading the filter graph, not by a test.
- `compile.ts` is **not valid UTF-8** (cp1252 box-drawing bytes in comments), so
  the edit tool refuses it. It needs byte-preserving edits (PowerShell
  `ReadAllText`/`WriteAllText`), and a `cd` in the same shell call does not
  stick for `[System.IO.File]` — use absolute paths.

---

**`cuts` / `keep` — removing part of a video clip.**

```typescript
s.video("./clip.mp4", { cuts: [[45, 50]] });          // drop 45s-50s, gap closes
s.video("./clip.mp4", { keep: [[0, 45], [50, 55]] }); // same, stated positively
```

`src/pipeline/cut-ranges.ts` is pure arithmetic (17 tests) and the filter graph
renders its output. **Picture and sound are cut from the same kept ranges** —
cutting one and not the other is a desync no frame check catches. A cut clip
compiles to `atrim` per piece → `concat` → the normal scale/trim/setpts chain.

- The **`Range` type collided with the DOM global**; it is `CutRange`.
- A bug the tests caught: clamping with `min`/`max` *normalised* an inverted
  range `[12, 9]` into `[9, 12]` instead of dropping it.
- **Measured:** 6 s clip cut 2–4 s → 4.00 s exactly, both streams, audio −21 dB.

**Audio `segments` — one track from several cuts.**

```typescript
audio({ segments: [{ src: "bed.mp3", offset: "00:30", duration: "00:15" },
                   { src: "bed.mp3", offset: "00:50", duration: "00:05" }], duck: true });
```

Sits beside `src`; wins when both given. One ffmpeg input per piece. Joined,
then the track's volume/fades/startTime/duck apply to the joined result, so it
stays one track for ducking.

Docs: `schema-reference.md` §Removing part of a clip, `sound.md` §Building a
track from several cuts. Paper-ghost's `kino-updates.md` carries the clip view.

---

**Post-render passes + low-level FFmpeg mode.**

```typescript
await render(comp, { output: "out.mp4", passes: [{ type: "loudnorm", i: -16, tp: -1.5 }] });

await ffmpeg({ input: "in.mp4", output: "out.mp4", args: ["-c:v", "libx264", "-crf", "18"] });
```

- **`passes`** runs extra FFmpeg passes on the finished file. Video is
  stream-copied (`-c:v copy`), only audio is filtered, so a pass costs seconds.
  Three types: `loudnorm`, `audioFilter` (any audio filter chain), and `raw`
  (arbitrary args — the escape hatch).
- **`loudnorm` is two-pass by design.** It measures with `-f null` first, then
  applies with `measured_I/TP/LRA/thresh` and `linear=true`. A single-pass
  loudnorm drifts from a guess at the head of the file — that is how a clip
  shipped 19 dB quiet while duration and peak both looked right.
- **Proven by measurement, not by exit code:** a −47.8 LUFS test clip came out
  at −16.0 LUFS, off by 0.00 LU. `scripts/probe/pass-proof.ts` reproduces it.
- **With `cache: true`, passes run on the joined file**, never per segment:
  normalising segments separately would give every scene its own target.
- **A failed pass leaves the original render intact.** Every pass writes to
  scratch and the result is moved into place only on success.
- **`ffmpeg()`** is the low-level escape hatch: same bundled binary as
  `render()`, fixed order (`-hide_banner -y -i <in> <args> <out>`), `dryRun`
  returns the command. It does not compile, validate or cache.

Docs: `docs/rendering.md` §Post-render passes, §Low-level FFmpeg.

---

**`kino docs` — the documentation is readable from the shell.**

```bash
npx kino docs                              # 12 topics, one line each
npx kino docs rendering                    # a whole page
npx kino docs rendering --section "Incremental renders"
```

Resolves `docs/` relative to the running module, so it works in a checkout and
from the published package — `docs` is now in `package.json` `files` for that
reason. Unknown topics exit non-zero and suggest near matches; an unknown section
lists the sections the page does have. `src/cli-docs.ts`, 11 tests.

**`--cache` / `--no-cache` / `--cache-dir` on the CLI.**

Incremental rendering shipped in `render()` but the CLI never set the option, so
the feature was unreachable from the command line — every render of a multi-scene
composition paid full price. `parseRenderArgs` now accepts the three flags,
`RENDER_FLAGS` documents them, and `docs/cli.md` / `docs/rendering.md` show them.
5 tests.

**`AGENTS.md` rewritten as a router.** It said "see readme.md" and never pointed
at `docs/` or `.memory/`. It now carries the read order, the gates, the red-suite
baseline (5 known failures), the optimisation traps, the pixel-verification rule,
and a correction that incremental rendering is no longer blocked on transitions.

---

**Every layer transition type, including a page flip.**

```typescript
s.image("./panel.jpg", { transition: { in: "pageFlip", duration: 0.7 } });
s.image("./panel.jpg", { transition: { in: "slideLeft", out: "fade" } });
s.image("./panel.jpg", { transition: { in: "fade", out: "fade", anchor: "scene" } });
```

`fade`, `slideLeft|Right|Up|Down`, `pushLeft|Right|Up|Down`,
`wipeLeft|Right|Up|Down`, `zoomIn`, `zoomOut`, `pageFlip`, `pageFlipUp` — all
implemented per layer, each independent on `in` and `out`.

- **`pageFlip` hinges on the bottom-right corner**, the way a sheet is actually
  turned. The fold's distance is `(W-X)+(H-Y)`, so the reveal grows diagonally
  from that corner. Measured quadrant coverage: BR 13% → 40% → 50% while TL stays
  0% until the turn is half done. `pageFlipUp` hinges on the bottom edge.
- **A flip also shades.** The mask alone reads as a wipe, so the same `geq` pass
  multiplies r/g/b by `0.35 + 0.65·|cos|`. Peak luma stays 42–64 through the turn
  against 255 when settled.
- **`anchor: "scene"`** extends the layer's window to the scene end, so a panel
  with its own `duration` still fades out *with* the scene. Without it a 2s
  element in a 4s scene faded out at 2s and then vanished.
- **All of it rides the existing `geq` alpha pass.** No extra filter passes; slides
  and pushes reuse the overlay's `eval=frame` offset path.

**Bugs found by rendering, not reasoning:**

1. **`geq` sees `T`, `overlay` sees `t`.** Emitting `T` in an `x=` expression
   failed with exit −22 and "Undefined constant or missing '('".
2. **`easeOutBack` overshoots**, so a push travelled past its mark and reversed
   (90 → 40 → 50 → 60). Slides ease `easeInOut`, pushes `easeOut`.
3. **`anchor: "scene"` first shipped as a no-op** — it measured the ramps from the
   scene then clamped them back inside the element window, producing byte-identical
   output. Only caught by printing both variants side by side.
4. **The render tests were Linux-only**, so the machine they were written on never
   ran the only tests that sample frames. Now `KINO_SKIP_RENDER_TESTS=1` is the
   opt-out instead of a platform guess.

Tests: 33 unit + 14 render (geometry, monotonicity, flip dimming, anchor).
Docs: `look.md`, `schema-reference.md`, `api-reference.md`.
Memory: `guide/layer-transitions.md` is new.

---

**Layer transitions (`in` / `out` per element) and a scene `align` option.**

```typescript
s.image("./panel.jpg", { transition: "fade" });                         // in and out
s.image("./panel.jpg", { transition: { in: "fade" } });                 // in only
s.image("./panel.jpg", { transition: { out: { type: "fade", duration: 0.8 } } });
.scene({ duration: 3, transition: "fade", align: "after" }, …)
```

- **Layer transitions are an alpha ramp, not `xfade`.** A layer's backdrop is the
  accumulated frame, not a sibling input, so `xfade` cannot touch it. The ramp
  folds into the same `geq` alpha pass `animation.opacity` uses and multiplies
  with it. Works for images, video, text and shapes; composes with `blend`,
  `mask` and `motionBlur`.
- **Only `fade` was implemented per layer at the time.** (Superseded later the
  same day: every type is now built — see the entry above.) `slide*`/`wipe*`/`zoom*`
  resolved to fade and logged once. Validation rejects an unknown type rather than
  fading silently.
- **`align: "after"` keeps narration where it was written.** Under the default
  `"overlap"`, each transition pulls every later scene (and its `s.say()` line)
  earlier by its own duration. `"after"` runs the transition in the gap instead
  and lengthens the composition. Default unchanged — no existing render moves.

**Four bugs found by measuring, not by reasoning** — every one of them exited 0
or passed the unit tests while rendering the wrong picture:

1. **`zoomIn`/`zoomOut` mapped to `zoomin`/`rectcrop`**, which are not xfade
   transitions. Now `circleopen`/`circleclose`.
2. **The fade was routed through `applyBlendAndMask`,** which handles blend and
   mask but never applies `ax.opacity`. The graph emitted no `geq` at all and the
   render was flat white. A transition must go through `applyMediaOverlay`.
3. **Double comma escaping.** The expression escaped its own commas, then the
   `geq` writer escaped them again, producing `\\,` — ffmpeg read a literal
   backslash and refused the graph.
4. **`align: "after"` truncated the video** (12 frames of an expected 23).
   `xfade` ends with its *second* input and needs `offset + duration` inside its
   first, so **both** scenes need a held tail. `tpad` freezes whole frames and
   rounds down, and `trim=end` is half-open, so the hold is one frame long and
   the trim sits half a frame past the target. Measured 23/23 after the fix.

**Verified by pixel, not by exit code.** 10fps 1s clip, fade-in over 0.5s:

```
mean luma: 0 → 50 → 101 → 153 → 203 → 255 → 255 …
```

fade-out ramps the other way, `"both"` does both, no transition stays flat, and
`align:"after"` (1s + 0.3s + 1s) renders 23 frames.

**Gate:** `tsc --noEmit` clean; 20 unit tests in `test/layer-transition.test.ts`.
Render tests in `test/layer-transition-render.test.ts` are gated to Linux like
`motion-blur.test.ts`, so the Windows measurements above were run by hand.

## 2026-11-11

**Sailor Moon "powers" episode (`episodes/moon.ts`, `anim3d/scenes/moon.html`).**
The Sketchfab figure is a **static T-pose with no rig and no animations**, so
every beat is procedural: float, spin, scale-pulse, plus wand / ribbon / orbit
rings / dust / beam effects doing the acting. Five acts (girl → wand → ribbon →
pose → blast), 30s, camera on an arc that pushes in for the pose and pulls back
for the blast. Framing verified numerically (`anim3d/probe-moon.mjs`): she spans
NDC x −0.45..0.47 early, −0.65..0.67 at the pose, never clips.

- **Sketchfab Download API works with `Token <t>`** (not `Bearer`). The signed
  S3 archive URL 403s if PowerShell mangles it — fetch the whole thing in Node.
  `sketchfab-get.mjs` now streams with progress and a 240s abort.
- **Sketchfab exports arrive `metalness=1` with no metal map** → black mirror
  under point lights. Clamp to `metalness≈0.08, roughness≈0.55`.
- **Vertical 9:16 has a narrow horizontal FOV.** At 540x960 a 3.2-unit figure
  needs ~11.5 units of camera distance to sit inside the frame; 8.6 clipped her.
  Same trap as Dave.
- **Script was factually wrong and got rewritten.** The first draft claimed
  transformations *freeze* enemies. Sources say the opposite — transformations
  happen in real time and can be seen by bystanders. Replaced with the real
  mechanic: the **tiara** is her first weapon, becomes a thrown disc, and
  disintegrates youma into *moondust*; episode 184 she throws a **pizza**.
  Credit required (CC-BY, Ruben Moreau) — it's on the end card.

**In one paragraph.** TTS stopped being Piper-only. A `command` engine runs any
external synthesiser, so a model Kino has never heard of — DhVaani, edge-tts,
a local script — plugs in through the same `synthesizeToWav()` seam with no
changes to the package. Building it surfaced a **pre-existing bug that broke
every TTS render on Windows**: `synthesizeToWav` fed piper its text on stdin,
which `spawnSync` does not deliver to this Python build, so piper opened the
WAV, synthesised nothing and died with `wave.Error: # channels not specified`.
The text now goes through a temp file with `-i`, and the exit check requires a
non-empty output. 18 new tests; typecheck clean.

- **`command` engine** — `src/tts/command.ts`, `engine: "command"` with a
  template (`{text}`, `{out}`, `{rate}`, `{voice}`, `{reference}`,
  `{referenceText}`). Spawned, never imported, for the same licence reason as
  Piper. Cache keyed on template + voice + reference + rate + text. Writes
  `.part.wav` then renames. A clean exit that writes no file is an error, not
  a cache miss. See `tickets/008`.
- **Windows argument quoting** — the program is spawned without a shell, so
  arguments use the MSVCRT/`CommandLineToArgvW` rule (backslash-escape the
  quote), not cmd.exe's double-the-quote rule. The first version used cmd.exe's
  and left a literal backslash in any argument containing a quote; a test
  caught it.
- **Piper stdin is broken on Windows** — measured: stdin (string, Buffer, or
  Buffer+newline) gives exit 1 and a 0-byte file; `-i` gives exit 0 and 52,268
  bytes. Not encoding (`PYTHONIOENCODING=utf-8` changed nothing); `cmd /c "echo
  ... | piper"` works, so it is specific to `spawnSync` stdin. Fixed by writing
  the text to `<cache>/<key>.txt` and passing `-i`.
- **`tsx` runs `dist/`, not `src/`** — an example imports `@glitchoff/kino`,
  whose `main` is `dist/index.cjs`, so a source fix looked like it did nothing
  and the stack trace kept naming the old line. Run `pnpm exec tsup` before
  testing a source change through an example.
- **Verified end to end** — `examples/tts-command-engine.ts` synthesises the
  same Hindi line through built-in Piper and through the command engine driving
  the same binary: 4.31s / 190 KB against 4.16s / 183 KB. Piper is
  non-deterministic, so the check asserts both produced real speech and agree
  within 25%.

## 2026-11-08

**In one paragraph.** Kino became something an agent can author against without
guessing. It can now describe a composition before rendering (`inspect`), measure
text exactly and synchronously (`measureText`, from font tables rather than a
render), and scrub a composition at ~30 ms a frame (`Preview`). Authoring gained
shapes, browserless HTML via Takumi (`s.tak()`), per-element colour grading, keyframed
animation with curves, and audio ducking. Five silent bugs that had shipped for
days were found and fixed — still images rendering as nothing, transparent PNGs
losing alpha, the bundled font never being used, `frames` returning t=0 for every
still, and four wrong-depth path bugs. The suite went from 201 to 317 tests, and
now also runs against the built bundle, which is where those bugs lived.

**Shipped:** `exportComposition` · blend modes and masks · motion blur · colour grading · audio ducking · keyframes + 5 easings ·
`inspect()` · font-metric `measureText()` · `test-dist/` · shapes · `s.tak()` ·
colour grading · `Preview` · `--crf` · docs rewritten task-first

**Serious bugs found:** still images invisible (no `-loop`) · transparent PNGs
losing alpha through `scale=` · bundled font never loaded (wrong depth *and*
wrong filename) · `frames` returning t=0 always · four relative-path bugs from
`dist/`


- **Reusable pieces.** `preset()`, `withOptions()`, `elements()`, `shift()`,
  `repeat()` and `variants()` (2026-11-09), extending scenes-as-values to
  elements, looks and sets of scenes. 34 tests. Two silent-failure bugs were
  found by pixel-checking the render rather than the test: `withOptions` wrote
  `color` instead of `fontColor`, and stored a bare animation where the schema
  expects `{ opacity }` — both dropped the option without any error. The
  preview clip `feature-reusable` is built from all six.
- **Scenes as values.** `scene()` and `merge()` (2026-11-08). The chained
  builder could not reuse a scene: `.scene()` appends and returns the
  composition, so a chorus used three times had to be written three times or
  wrapped in a `SceneBuilder` and `.build()`ed. `scene()` returns a plain
  `KinoScene`, so a scene is a variable, and `merge()` flattens scenes,
  compositions, builders and arrays. Verified two ways: the merged form
  compiles to the identical filtergraph as the chained one, and the preview
  clip shows the chorus background at 2.2s and 3.7s.
- **Docs site responsive + unslop redesign.** `getting-started.md` (787 lines)
  split into five topic pages — compositions, content, look, sound, checking,
  rendering — with `docs-site/src/nav.ts` owning sidebar order and prev/next so
  the three never disagree. Grouped sidebar (Start / Guide / Reference), a real
  mobile drawer with scrim, Escape and focus handling, sticky contents rail,
  prev/next footer. Design passes: one Ink neutral ramp, one accent, Geist +
  Geist Mono self-hosted, 4px spacing scale, code blocks on the page ramp, no
  emoji headings, no hype words. Verified with headless Chrome at 390 / 900 /
  1240 / 1440 / 1920: no horizontal overflow at any width.
- **Docs: previews embedded in the pages, schema reference rewritten.** Ten
  feature clips (shapes, `tak:`, curves, balance, blend, mask, motion blur,
  keyframes, captions, preview API) now sit next to the text that describes
  them, via a `:::preview` directive. `schema-reference.md` was 415 lines of
  JSON examples covering nothing shipped after the first release; rewritten
  against the real types. Running the doc examples through `--dry-run` caught
  two that set a transition on the first scene, which the engine rejects.
- **`--dry-run` on `tak:` compositions** — the flag called `compile()` directly,
  skipping the Takumi pre-render, so any `s.tak()` composition failed with
  "reached compile() without a pre-rendered PNG". It now renders markup first,
  as `render()` does. The test was checked by re-introducing the bug.
- **Colour grading** — `lut` (`.cube`), `curves`, `balance` and a
  composition-level `grade`. The filter order is pinned in one function and
  tested, so element and composition grades cannot drift.
- **Motion blur** — `motionBlur` on every element, via `tmix` on the element's
  own layer. The ticket's proposed design (N sub-frame renders combined with
  `blend`) does not work — ffmpeg smears the whole frame past two RGBA inputs —
  but the tool it dismissed does, because on an isolated layer there is nothing
  else to blur.
- **Blend modes and masks** — `blend` (11 modes) and `mask` (rect, ellipse,
  linear gradient, luma matte from a file, feather, invert) on every element,
  including text. Each such element compiles as a subgraph: laid on a
  transparent full-frame canvas, masked with `alphamerge`, then blended. The
  ticket asked whether a blended element needs a background — it does, and that
  is what makes positioned blending possible without flattening the frame.
- **Live preview** — `Preview.open(comp)` compiles once, renders a small
  all-keyframe proxy, then serves `frame(t)` on demand at ~30 ms each, with a
  `data:` URL ready for an `<img>` or a vision model. `previewFrames()` is the
  one-shot form. The ticket asked for a spike first and it changed the design:
  the 60–200 ms per-still cost was almost all process spawn, so the fix is a
  **proxy file**, not a persistent process — a long-lived ffmpeg only reaches
  ~10 ms and is not worth the lifetime complexity.
- **`-vf` cannot be added to a compiled graph** — the args already use
  `-filter_complex`, and ffmpeg refuses simple and complex filtering on one
  stream. The proxy scale uses the existing `preview` compile option, which bakes
  it into the graph.
- **Per-element colour grading** — `grade` on any element: `brightness`,
  `contrast`, `saturation`, `hue`, `gamma`, `lift` and `gain`, the last two
  per-channel. Named `grade` because `color` already means font colour on text.
  Verified by rendering flat colours and reading the centre pixel: brightness
  ±0.2 moves 128 to 186/64, contrast 2 takes 64 to 0, hue 120 turns red to green,
  lift 0.3 takes black to 75, gain 0.5 takes white to 128.
- **Two `colorlevels` traps, both hit** — `rimin`/`rimax` are *input* thresholds
  that clip rather than lift or darken, so the first version did nothing for
  `lift` and made `gain` clip more of the image to white. Lifting blacks is
  `romin`; darkening is `romax`.
- **`tak:` markup — browserless HTML** — `s.tak(markup, opts)` is sugar for
  `s.html("tak:" + markup, opts)`, mirroring the `yt:` convention. Markup with
  the prefix renders through [Takumi](https://takumi.kane.tw/) (Rust, Blink-ported
  text layout); everything else takes the existing Chrome/Obscura path. `tak` and
  `html` coexist in the same scene. Verified by render: a panel plus its
  Inter-set text drew 1,562 text-coloured pixels with no browser. `compile()` is
  synchronous and Takumi is not, so `render()`/`exportComposition()` pre-render
  the elements and pass a map keyed by index in `norm.elements` — identity cannot
  be used because compile normalizes independently.
- **Shapes** — `rect`, `ellipse`, `line` (and `shape(kind, opts)`), rasterised to
  a PNG at compile time and overlaid by the existing image path. No browser.
  Rounded corners, strokes and arbitrary-angle lines are drawn with `geq`,
  because `drawbox` cannot round corners *and* does not write alpha: drawing a
  fill onto a transparent canvas gave an invisible image with the right colour
  in it.
- **Two pre-existing overlay bugs, found while wiring shapes** — both made
  images silently invisible, and neither had anything to do with shapes:
  - A still image input was not looped, so it was one frame at t=0 and the
    `fps=` filter resampled it into nothing. Every static image with an explicit
    size rendered as nothing at all. Now `-loop 1`.
  - `scale=w:h` outputs yuv420p, which has no alpha channel, so any PNG with
    transparency became a fully transparent overlay. Now `format=rgba` whenever
    alpha matters.
- **Caption seam** — `resolveCaptions()` now produces the lines, trimmed holds,
  resolved defaults, parsed font size and z-index for both caption renderers.
  `captionImages` consumed none of that before: it rebuilt lines, re-derived
  `color`/`highlight`/`at`/`zIndex` and re-implemented centring. The duplicated
  hold-trimming is what caused the stacked-captions bug. Four tests assert the
  two paths agree on line ends, z-index (default and explicit) and `"40px"` font
  sizes. Note the caption suite takes ~145s — `captionImages` rasterises one
  PNG per word.
- **Tests against the bundled build** — `test-dist/bundled.test.ts`, run by
  `pnpm test:dist` (builds first) and by CI as its own step. The main suite
  imports from `src/`, so `__dirname` is always the source layout and the
  `dist/` layout was never exercised; four bugs shipped that way, all silent.
  The suite checks that the vendored ffmpeg resolves inside the package and has
  `drawtext`, that the bundled font is found, that the compiled graph carries
  `fontfile=`, and renders a real frame. Verified by reintroducing each bug: the
  depth one fails three tests including the render, the filename one fails the
  `fontfile=` assertion.
- **`getFFmpegBinaryPath` exported** — needed by the bundled tests and useful to
  anyone shelling out to the same binary kino uses.
- **Font-metric text measurement** — `measureText()` now reads advance widths
  out of the font file (`head`/`hhea`/`hmtx`/`cmap`, plus `kern` format 0)
  instead of rasterising with ffmpeg. Synchronous, no subprocess, and it returns
  the same number drawtext calls `text_w` — verified by rendering: centred
  "Title" at 64px predicts ink at 258.9, drawtext puts it at 258. `inspect()`
  became synchronous too and lost its `measure` option. The measure suite went
  from ~400ms of ffmpeg spawns to 14ms.
- **The bundled font was never being used** — found while checking the above.
  `DEFAULT_FONT_PATH` in `compile.ts` assumed `src/pipeline/` depth (wrong from
  `dist/`) *and* named the file `inter-regular.ttf` when it is
  `Inter-Regular.ttf`. So `defaultFontRef` was always `undefined` and every
  render silently fell back to drawtext's default font. Now walks up to the
  package root and matches the real name; the compiled graph carries
  `fontfile='inter-regular.ttf'`. This is the fourth depth bug of the same
  shape — see `tickets/010`.
- **Keyframed animation** — any animated channel accepts
  `{ keyframes: [{ at, value, easing? }] }` alongside `{ from, to }`. `at` is
  seconds from the element's `startAt`; a keyframe's `easing` describes the
  segment arriving at it. Compiles to a nested `if(lt(t, end), seg, rest)` chain,
  built back-to-front, so two keyframes give the same shape as `{ from, to }`.
  Five new easings: `easeInBack`, `easeOutBack`, `easeInOutBack`,
  `easeOutElastic`, `easeOutBounce` — verified rendered: `easeOutBack` overshoots
  to 112 on the way to 100, `easeInBack` winds back to -1 first.
- **`frames` returned t=0 for every still** — `-ss` was an input option, and the
  background is a lavfi `color=...:d=N` generator, which cannot be seeked.
  ffmpeg silently produced from t=0 and `-frames:v 1` captured the first frame,
  so animations looked frozen and the still timings in `done.md` were misleading
  about *which* frame they measured. Now an output option, so the graph runs to
  `at` and the frame is dropped downstream. Also clamps a request at or past the
  duration to the last whole frame: seeking there produces no file at all
  (ffmpeg exits 0 and writes nothing).
- **Audio ducking** — `duck` on an audio track lowers it under speech, via
  `sidechaincompress`. `duck: true` listens to every `tts()`/`s.say()` track;
  `duck: { by, amount, attack, release, threshold }` names them. Two things
  about the filter cost time to find: it ends when the **sidechain** ends (a
  1.5s voice truncated a 4s bed until the key was `apad`ed), and it attenuates
  by a level ratio rather than to a target, so depth is driven by sidechain
  gain. That curve was measured (gain 0.3 → 73%, 1.0 → 25%, 8.0 → 3.5%) and
  fitted to a power law, `duckGain()`. Also: a pad can only be consumed once, so
  a sidechain track is `asplit` — without it ffmpeg fails with "Invalid
  argument". Ducking resolves *last* in normalization, because narration and sfx
  tracks are appended after `normalizeAudio()`.
- **`inspect()` and `measureText()`** — `inspect(comp)` describes a composition
  without rendering: scene timing, element boxes in frame pixels, and issues
  (`text-wider-than-frame`, `element-outlives-scene`, `missing-source`,
  `element-overlap`, …). `measureText()` exposes the rasterised measurement
  `captionImages` already used internally. Both live in `src/measure/` and
  `src/inspect/`. Verified against real renders: left-aligned elements land
  exactly on their `x`/`y`; centred text is within glyph side bearings; the
  reported `y` sits ~13px above the ink because drawtext's `text_h` includes
  ascender leading, which makes the box conservative for overflow checks.
- **Third and fourth depth bugs, plus a new class of them** — the walk-ups were
  returning *relative* paths (tsup emits a relative `__dirname`), so `spawn`
  looked for `vendor/...` from the caller's cwd and failed with `ENOENT` unless
  you happened to run from the package root. All four now `resolve()` first:
  `resolveVendoredFFmpeg`, `findDrawtextFfmpeg`, `findRenderHelper`, and the new
  font lookup. `inspect` also had a real bug: it measured every element at the
  default 48px because one `measureTexts` batch takes one size — it now groups
  by font size.
- **Docs site** — `docs-site/` is an Astro app that reads `docs/*.md` in place
  (no duplicated content) and publishes to GitHub Pages on every push to main.
  Sidebar order is fixed in the layout; `/previews/` is added by hand since it is
  an Astro page, not a markdown doc. Live at
  https://moviea849w.github.io/kino/. Two link bugs on the way: `BASE_URL` is
  `/kino` with no trailing slash, and markdown `./x.md` links were never
  rewritten — a remark plugin maps them to absolute `/kino/x/`.
- **Feature previews** — every transition (11) and animation helper (4) has a
  looping clip, generated by `docs-site/scripts/build-previews.mjs` and embedded
  in the tables. ~104K for all 15. They use the vendored ffmpeg, not
  `ffmpeg-static` (no drawtext). CI fails if fewer than 15 render.
- **Obscura support** — `--browser chrome|obscura|auto` plus
  `npx kino setup obscura`. Obscura speaks CDP, so Puppeteer `connect`s to it and
  the page code is unchanged. `disconnect()` not `close()`, or a render kills the
  user's instance.
- **Bundled-build path bug** — `renderHtmlBatchSync` resolved
  `../../../scripts/render-html.mjs` from `__dirname`, which is `dist/` in the
  tsup bundle, so every HTML element render failed with a missing module. Only
  worked from `src/`. Now walks up to the package root, like `findDrawtextFfmpeg`.
- **`exportComposition`** — one call, three independent outputs, destructured
  so you take what you asked for: `{ frames, video, preview }`. Asking only for
  `frames` never encodes a video — ffmpeg seeks to each timestamp on the same
  filtergraph and takes one frame. Measured on a 20s 640×360 composition: a
  still costs 74–187 ms against 1126 ms for the video, so it is cheap enough for
  a feedback loop. Each still returns `{ at, path, data }`, `data` being a
  `data:image/png;base64,…` URL already in memory when the file is written.
  Compile happens once and is shared; `video` and `preview` still need one
  ffmpeg run each, because a preview is a different filtergraph *and* encoder
  setting — there is no single invocation that produces both correctly.
- **Bundled-build path bugs (two, same shape)** — `renderHtmlBatchSync`
  resolved `../../../scripts/render-html.mjs` and `resolveVendoredFFmpeg`
  resolved `../../vendor` from `__dirname`. Both are right from `src/` and wrong
  from `dist/`, where they landed on `/scripts/…` and `/workspaces/vendor`.
  The ffmpeg one was the dangerous case: it *silently* fell back to
  `ffmpeg-static`, which has no `drawtext`, so every text render from the bundle
  failed. Tests never saw either because vitest imports from `src/`. Both now
  walk up to the package root. Verified: vendored ffmpeg has drawtext (1 match),
  `ffmpeg-static` has none (0), and a `dist/` dry-run emits `drawtext=textfile=`.
  See `tickets/010`.
- **`groupWords` grouping options** — takes `{ wordsPerLine, gap, breakOn }`, and
  `CaptionOptions` exposes `gap`/`breakOn`. The lyric example had re-implemented
  grouping by hand (gap + comma), diverged from the library, and then called
  `captionElements` per line — the exact bug that stacks captions. It now passes
  every word once.

- **Word highlight as pre-rasterised images** — `captionImages()` renders each
  word state to a PNG once and returns one `ImageElement` per word timed to its
  span, so the composition only swaps images instead of rebuilding a drawtext
  chain per word. A 163s song with word-level highlight renders in ~2 minutes;
  the `karaoke` style never finished at 12 lines. Widths come from the
  rasterised ink extent, not the character estimator, so gaps stay even
  ("Maybe" 411px at fontsize 132 vs the old ~194 estimate at 64 — roughly 2x,
  as expected). All timings must be passed at once: `buildCaptionLines` trims
  each line's hold against the *following* line, and calling it per line stacked
  captions on screen. `examples/lyrics.ts` gains a `frames` style rasterising at
  2x and displaying at 1x (`displayWidth`/`displayHeight`); no entrance
  animation on word frames or the line flickers on every swap. 36 caption tests,
  192 total. `karaoke` kept for compatibility.
- **`telegram-render.yml` offers `frames`** — the manual workflow's `lyrics_style`
  choice list only had `block` and `karaoke`, so a dispatch asking for word
  highlight failed validation with a 422 before it could run.
- **Token scope notes** — a `ghu_` App token can push but cannot dispatch
  workflows ("Resource not accessible by integration"); a classic `ghp_` token
  with the `workflow` scope can. The Telegram group was upgraded to a
  supergroup, so the chat ID is now `-1004377515630`, not the old `-5371873302`.

## 2026-11-07

- **Word-by-word `reveal` caption style** — each word is its own element,
  appearing when sung and staying until the line ends, so the line builds up.
  The sung word is highlighted, then an overlapping element redraws it in the
  resting colour (drawtext has no per-glyph colour). Positions are explicit
  pixels from the same width estimator the renderer wraps with.
  `x` must be emitted as `w/2 ± n`: drawtext resolves `w-210` from the *right*
  edge and treats a bare negative number as a literal offset, both of which push
  words off-screen. 32 tests in `test/captions.test.ts`.
  Known gap: the estimator is a per-character approximation and can
  under-measure by ~6px per word ("Maybe" 126.7 vs 133 rendered), so with many
  words per line neighbours can touch. Fix is to calibrate advances from the
  font; the real per-character advances are 0.28–1.07em (measured).
- **`trimEnd` + `mm:ss` clock times** — `{ trimStart: "0:32", trimEnd: "0:45" }`
  plays 13s; an explicit `duration` wins. `parseDuration` accepts `mm:ss` and
  `hh:mm:ss`, throws on malformed clocks, and allows a leading component over 59
  ("90:00"). Verified the cut is real: the first output frame is pixel-identical
  to the source at 2s, not just a shortened element. 188 tests pass.
- **Full-song alignment needs chunking** — one wav2vec2 pass over a whole track
  is O(n²) in audio length and gets OOM-killed (no swap; `exit=143`). Align in
  24s windows with 4s overlap and stitch. Each window must also be given only
  ~3.2 words/second of transcript, or the model reports "no valid alignment
  path exists". A 2:43 track aligns in ~8 windows.
- **Karaoke highlight renders at ~2.6x realtime** — the highlight used to draw
  the whole line again per word and crop afterwards, so each word cost a
  full-resolution drawtext; a minute of captions was ~550 full-frame passes and
  ffmpeg sat at `frame=0` indefinitely. Now each word is cropped to its box
  *first* and the highlight is drawn into that small region, which drops
  per-word cost ~50x. Measured: 10s of captions with 23 words renders in 3.8s.
  Verified by frame inspection (the spoken word lights up in the right place).
  Still true: cost scales with line count, so a 72-line song takes several
  minutes. `block` remains much faster when the highlight is not needed.
- **Long filtergraphs are passed as a script file** — past 100 KB the graph is
  written into the `.kino` staging dir and handed to ffmpeg with
  `-filter_complex_script`, so graph size no longer hits `E2BIG` at spawn. The
  script travels inside the artifact and is referenced by basename, matching the
  extraction dir ffmpeg runs in.
- **Scratch files live in `.work/`, not `/tmp`** — a machine restart wiped
  `/tmp` mid-task and lost a full alignment pass plus both source tracks.
  `.work/` is gitignored and survives restarts.
- **Word-level captions** — `captions()` (even timing, no deps) and
  `captionsAsync()` (forced alignment when `mms-forced-align` is present, even
  timing otherwise). Styles: `karaoke` (default), `word`, `block`. Timing
  weights words by length and pauses at punctuation. The aligner is optional —
  `npx kino setup captions` installs it and its model caches in
  `~/.cache/kino/captions`; nothing is required for captions to work.
  Rendering: drawtext colours a whole string, so the highlight is a second copy
  of the line cropped to the active word's box and overlaid — works with any
  font and with wrapped lines. `npx kino setup captions` installs the aligner
  into `~/.cache/kino/captions` (never the project's manifest). 24 tests in
  `test/captions.test.ts`.
  Verified by rendering and inspecting frames (karaoke on wrapped and
  single-line captions). Docs: "Word-level captions"; example
  `examples/captions.ts`.
- **Scenes sized from narration** — `await voice(text, opts)` synthesises now and
  returns a measured `Voice` (`seconds`, `path`, `spec`). `duration: { fit: voice }`
  sizes a scene to speech + `pad` (0.6s default), with `lead` and `min`; fits are
  resolved in normalization before validation, so the schema only sees numbers.
  `s.say(voice)` reuses the audio instead of re-synthesising. `wavDuration()` reads
  the length from the WAV header. 16 tests in `test/voice-duration.test.ts`
  (including a real Piper round-trip, skipped when Piper is absent). Verified by
  rendering: 1.63s + 0.60 = 2.23s scene, 4.20s total → 4.21s MP4.
  Docs: "Sizing a scene from its narration"; example `examples/narration-fit.ts`.
- **TTS via Piper** (2026-11-06 work, recorded late) — `src/tts/`, `s.say()`,
  `kino setup tts`, global voice/audio cache. — `tickets/008`
- **Reusable components** — `withDefaults()`, `.scene(scene)`, `SceneInput`
  exported. — `tickets/007`
- **yt-dlp behind `yt:`** — personal use only, `yt-dlp` must be on PATH.
  — `tickets/006`
- **`--scene <id>`** — render one scene, timeline rebased to zero.

## 2026-11-06

- **CI on push/PR** — `.github/workflows/ci.yml` runs typecheck, tests, build,
  a `--dry-run` compile of every example, and the ffmpeg `drawtext` check.
  Shares cache keys with the render workflow. — `tickets/004`
- **Preview renders, chroma key, asset cache** — `--preview [height]` downscales
  the output stage only (144p default, ultrafast); `chromaKey` on image/video
  layers composites in RGBA with optional despill; remote assets cache on disk by
  URL hash and download in parallel. — `tickets/005`
- **Scripting-first compositions** — `src/builder/` (composition builder, element
  factories, animation helpers, `defineComposition`, `toComposition`), exported
  from the package root. CLI accepts `.ts` / `.mts` / `.js` / `.mjs`.
  16 builder tests including a JSON-equivalence check. Docs and README rewritten
  around scripting; JSON marked as the legacy/interop format. — `tickets/001`
- **All examples converted to TypeScript** — `scripts/json-to-ts.mjs` converts
  legacy JSON into builder-based modules. 11 examples migrated and verified;
  `templates.json` and `html-showcase.json` dropped (template refs need
  hand-written `s.add()`). Workflow example list now points at `.ts`. — `tickets/001`
- **Telegram helper scripts** — `scripts/telegram-send.mjs` (message/file),
  `telegram-poller.mjs` (getUpdates loop), `telegram-file-sender.mjs`
  (document by default, tmpfiles link opt-in, 50 MB fallback),
  `tmpfiles-upload.mjs`. — `tickets/002`
- **Manual render CI** — `.github/workflows/telegram-render.yml` renders a chosen
  example and posts the MP4 to Telegram. Caches `node_modules` and `vendor/`,
  skips the studio build. ~30s end to end. — `tickets/002`
- **FFmpeg download fix** — pinned dated autobuild tag was pruned upstream and
  404'd on fresh installs; switched to the rolling `n8.1` assets. — `tickets/003`
- **tmpfiles status fix** — API returns `"status":"success"`, not `true`; the
  uploader treated success as failure.

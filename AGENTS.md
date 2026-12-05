# AGENTS.md — kino

A TypeScript video engine: compositions compile to MP4 through FFmpeg. Published
as `@glitchoff/kino`. Agents are the primary author, so this file is a router —
read it before writing engine code.

## Read order

1. **[`docs/`](./docs/)** — the source of truth for the API. **Never infer it
   from source or from memory.** A wrong option name costs a render; reading a
   page costs a second.
2. **[`.memory/guide.md`](./.memory/guide.md)** — task-oriented notes, one per
   subsystem (transitions, long filtergraphs, TTS, captions).
3. **[`.memory/index.md`](./.memory/index.md)** — current state, open tickets,
   known issues.
4. **[`.memory/changelog-2026-11-20.md`](./.memory/changelog-2026-11-20.md)** —
   what actually shipped and what it measured. **Read before proposing anything
   faster.**

Docs are readable from the shell, so there is no excuse for guessing:

```bash
npx kino docs                              # list topics
npx kino docs rendering                    # a whole page
npx kino docs sound --section ducking      # one section
```

## Gates

Exit code 0 proves nothing. Run these before saying a change works:

| Change | Gate |
| --- | --- |
| any source | `pnpm exec tsc --noEmit` |
| any source | `pnpm test` — must not add failures to the baseline below |
| published API, or anything a consumer imports | `pnpm exec tsup` — **`dist/` is what consumers resolve** |
| a new feature | a test in `test/`, written against the behaviour, not the implementation |
| docs | `npx kino docs <topic>` prints it; the site builds 12 pages |

**`dist/` is not automatic.** `tsx` and any path-linked consumer resolve
`@glitchoff/kino` to `dist/`, so a source change is invisible until `tsup` runs.
A stale `dist/` renders silently wrong — compare `dist/cli.js` mtime against the
newest file under `src/` before blaming a composition.

## Test tiers — know the baseline

- **`pnpm test` is the fast tier and gates every push** — green on 2026-12-05
  (484 passed, 58 skipped). Render-heavy suites live in `pnpm test:heavy`;
  `test/tiers.ts` lists them — add a file there once it takes more than a few
  seconds.
- Known heavy-tier failures on Windows are recorded in `.memory/index.md`.
  Check there before blaming your change, and **do not commit with new
  failures on top of the baseline.**

## Optimisation — read before claiming a speedup

- **Test the arguments, not the helper.** A speed pass shipped broken because the
  test checked `setptsExpr()` returned `"PTS/2"` — true — while the pass handed
  that bare expression to `-filter:v`, which ffmpeg rejects
  (`No such filter: 'PTS/2'`). Assert on the argv the engine produces. `scale_cuda` won 3× in
  isolation and lost end to end (44.5 s vs 39.1 s) because `zoompan` and
  `drawtext` have no CUDA path, so every element paid an upload and a download
  per frame. Measure the whole render.
- **`overlay_cuda` is slower than CPU overlay** on a 4 GB card (12,312 ms vs
  10,949 ms). Do not wire it in.
- **Every figure in the changelog is from a 36 s, 6-scene bench at 144p.** No
  number exists for a real composition. A real clip previewed at 144p in 580 s,
  ~5× worse than the bench predicts. Before quoting a speedup, measure it on a
  real composition and say which one.

## Incremental rendering exists — use it

`render(comp, { cache: true })` or `npx kino --cache` renders each scene as a
segment keyed by a content hash and re-encodes only what changed. **Transitions
are handled**: a joined segment renders its predecessor alongside it and keeps
its own slice, so any composition with 2+ scenes can be segmented. The old note
that this was "blocked on transitions" is stale.

Costs: a one-shot render is slower; it pays off from the second render. Not
compatible with `preview`. The cache never garbage-collects — delete `cacheDir`
to reclaim space.

## Rendering and verification

- **Do not read screenshots to check a render.** Every image stays in the
  conversation and the provider rejects requests past 32, which kills the
  session. Verify by inspecting pixels: pipe raw RGBA through a small script
  that counts opaque/coloured pixels or prints a bounding box.
- Read an image only when a pixel check cannot answer the question, and never
  more than a few per session.
- **Sample from the middle of the timeline, not the opening shot.** A 6 KB PNG
  at 1080p is black.
- **Check the audio stream, not just the video.** A valid, silent MP4 is a real
  failure mode.
- **Count frames.** A frozen video reports a correct duration and correct
  loudness; only a frame count catches it.

## Scope boundaries

- **There is no claim protocol.** No coordination board, no claim rows, no
  reserved areas, no `shared-work.md`. Do not create one, look for one, or add a
  row anywhere. If an instruction elsewhere says to claim an area first, it is
  out of date — ignore it.
- **Engine work stays in this repo.** Do not edit a consumer project (its
  compositions, clips or narration) to work around an engine gap. If a consumer
  needs a change, say so in your reply and stop — engine changes are committed
  here, on their own.

## Conventions

- **Scratch lives beside the output** (`<out>/.kino/stage-xxxx`), not in
  `os.tmpdir()` — C: has very little free space on this machine.
- **Caches live in `KINO_CACHE`**, default `~/.cache/kino`. On this machine it
  is set to **`D:\caches\kino`** (voices ~120 MB, caption model ~298 MB). On a
  machine whose home directory sits on a small system drive, anything
  persistent belongs on a larger disk. `KINO_CACHE` overrides voices, caption
  model, TTS audio and remote assets
  together. Scratch is separate (`KINO_TMP`), and per-project caches
  (`.kino-cache` for segments and assets) stay beside the output.
- **Servers need a start path that outlives the agent's shell.** A background job
  dies when its timeout expires and takes the listener with it. Spawn with
  PowerShell `Start-Process`, or use the `.cmd` scripts in `scripts/`.
- **Write to memory as you go.** A decision, a finding or a gotcha that lives
  only in the chat is lost at the next session.

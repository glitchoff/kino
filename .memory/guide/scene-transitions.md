# Scene transitions and the timeline

A scene transition takes time. That time has to come from somewhere, and which
somewhere you pick decides whether your narration stays in sync.

## The two models

```typescript
// default — scenes blend into each other
.scene({ duration: 3, transition: { type: "fade", duration: 0.5 } }, …)

// transition runs in the gap between the scenes
.scene({ duration: 3, transition: { type: "fade", duration: 0.5 }, align: "after" }, …)
```

| | `"overlap"` (default) | `"after"` |
| --- | --- | --- |
| Scene 2 starts at | 3 − 0.5 = **2.5s** | 3 + 0.5 = **3.5s** |
| Total for two 3s scenes | **5.5s** | **6.5s** |
| Scene 1's content | trimmed by the blend | plays in full |
| Narration on scene 2 | **moves 0.5s earlier** | stays at 3.5s |

## Why it matters

`s.say()` lifts speech into composition audio at the scene's absolute start
(`normalize/composition.ts`, the `sceneStart` loop). Under `"overlap"` that start
is earlier than the scene plan says, so:

- every `s.say()` line after the first transition starts early;
- an SRT or caption track timed from the plan drifts;
- the error **accumulates** — five 0.5s transitions put the last line 2.5s early.

Nothing warns about it. The video is valid, the audio is present, and the words
are simply in the wrong place.

## The rule

> If the audio was timed against the scene plan, use `align: "after"`.

The cost is a longer video, which is almost always the right trade: a 0.5s gap
per transition is invisible, a line arriving 2.5s early is not.

## What `"after"` does under the hood

The blend needs picture on both sides, so both scenes are held:

```text
[v_layer_1] tpad=clone (one frame long), trim=end=(scene + trans + half frame)  → outgoing
[v_layer_2] tpad=clone (one frame long), trim=end=(scene + trans + half frame)  → incoming
… xfade duration=trans offset=(scene2.start − trans)
```

Three ffmpeg details make that exact expression necessary — `xfade` ends with
its second input, `tpad` rounds down to whole frames, and `trim=end` is
half-open. See `findings.md` 2026-11-28.

## Checking it

Count frames; do not trust the duration header.

```powershell
ffmpeg -hide_banner -i out.mp4 -map 0:v:0 -f null - 2>&1 | Select-String "frame="
```

Expected frames = composition duration × fps. A blend that is cut short shows up
here and nowhere else.

## Layer transitions are separate

`transition` on an *element* is not this. It animates that layer alone — it
cannot shorten the composition and it never moves the timeline.

Every type is implemented per layer: `fade`, `slide*`, `push*`, `wipe*`,
`zoomIn`/`zoomOut`, `pageFlip`/`pageFlipUp`. They are built from the layer's own
alpha and position rather than `xfade`, because a layer's backdrop is the
accumulated frame, not a second input. See `guide/layer-transitions.md`.

Two traps live in that path and both are recorded in `findings.md`: the `geq`
pass sees `T` while `overlay` sees `t`, and the two escape commas differently.

# Layer transitions

`transition` on an element animates that layer and nothing else. It never moves
the timeline and never shortens the composition — those are
[scene transitions](./scene-transitions.md).

## The API

```typescript
s.image("./panel.jpg", { transition: "fade" });                         // both ends
s.image("./panel.jpg", { transition: { in: "pageFlip" } });             // in only
s.image("./panel.jpg", { transition: { out: { type: "wipeUp", duration: 0.3 } } });
s.image("./panel.jpg", { transition: { in: "slideLeft", anchor: "scene" } });
```

| Field | Meaning |
| --- | --- |
| `in` / `out` | that end only; the other is a hard cut |
| `"both"` | take the other end's type |
| `duration` | default length for ends that set none (0.5s) |
| `anchor` | `"element"` (default) or `"scene"` |

## Types and what each one costs

| Type | Mechanism | Renders as |
| --- | --- | --- |
| `fade` | alpha ramp | a fade |
| `slide*` | overlay `x`/`y` offset | the layer travels from an edge |
| `push*` | same, `easeOut` | a shove that settles |
| `wipe*` | alpha mask on the layer's own box | a straight edge sweeping |
| `zoomIn`/`zoomOut` | radial alpha mask | a circle opening or closing |
| `pageFlip`/`pageFlipUp` | corner/edge fold mask + shading | a sheet being turned |

All of it rides the one `geq` alpha pass the compositor already emits, so a
transition adds no filter passes except for slides and pushes, which need the
overlay to be `eval=frame` (it already is whenever anything is animated).

## Why not `xfade`

`xfade` needs two full-length sibling inputs and consumes both. A layer's
backdrop is the accumulated frame, not an input, so "this panel wipes over the
one beneath it" cannot be expressed with it. Everything is built from the
layer's own alpha and position instead.

## The page flip

There is no 3D turn. A real one needs `perspective`/`remap` per frame, which is
far too slow per layer, and squashing the layer with `scale` turns the panel into
a smear at edge-on.

So the flip is a **corner hinge**: the fold line runs from the layer's
bottom-right corner, and the layer is revealed where it is on the far side of
that line — `(W-X)+(H-Y) < (W+H)·e`. The visible region grows diagonally from the
corner, the way a sheet actually gets turned. It is an alpha mask, so pixels stay
sharp rather than resampled.

The mask alone reads as a wipe, so the same pass multiplies r/g/b by
`0.35 + 0.65·|cos|` — the page darkens as it turns away.

An earlier version used a *centred* band (`|cos(π·t)|` about the middle). It
measured fine and looked wrong: a band in the middle is a wipe. That is the kind
of thing only the eye catches, which is why the flip was rebuilt against the
quadrant coverage table in `findings.md`.

`pageFlipUp` hinges on the bottom edge instead.

## Timing

By default the ramps sit at the element's own edges. If both ramps are longer
than the element, each is halved so they meet at full opacity.

`anchor: "scene"` moves the **window**, not just the ramps: an element with
`duration: 2` in a 4s scene stays to the scene's end and fades out with it. That
needs the overlay's `enable` and the ramp to agree, so the compiler computes one
effective window (`transitionWindow`) and both read it.

## Testing

Unit tests cannot catch a wrong picture here — three bugs passed them. The render
tests in `test/layer-transition-render.test.ts` sample frames and assert on
geometry (bounding box, peak luma, monotonicity). They run on every platform; set
`KINO_SKIP_RENDER_TESTS=1` only on a machine with no working ffmpeg.

## Traps

- `geq` sees `T`; `overlay`'s `x`/`y` see `t`. Emitting the wrong one fails at
  render time with a misleading exit code (−22).
- `overlay` escapes commas itself; the `geq` writer escapes once. Pre-escaping
  either one breaks the graph.
- `easeOutBack` overshoots — fine for an entrance pop, wrong for a push, which
  visibly travels past its mark and reverses.

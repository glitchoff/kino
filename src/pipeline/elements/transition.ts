import type { KinoTransitionType, LayerTransition, LayerTransitionDirection, LayerTransitionEnd, LayerHandover } from "../../types/index.js";
import { parseDuration } from "../../normalize/unit-parser.js";
import { easingExpression } from "../../animation/expressions.js";

/**
 * ffmpeg's `xfade` names, keyed by kino's names.
 *
 * Two of these are a correction. `zoomIn`/`zoomOut` were mapped to `zoomin` and
 * `rectcrop`; ffmpeg has no transition by either name, so a scene-level zoom
 * transition failed at render time. They map to the real filters that read as a
 * zoom: a growing and a shrinking circle.
 *
 * This table is for *scene* transitions, where two sibling inputs can be
 * cross-faded. Layer transitions are built from the layer's own alpha instead —
 * see {@link layerTransitionFilters} — because a layer's backdrop is the
 * accumulated frame, not a second input.
 */
const XFADE_TYPES: Record<string, string> = {
  fade: "fade",
  slideLeft: "slideleft",
  slideRight: "slideright",
  slideUp: "slideup",
  slideDown: "slidedown",
  pushLeft: "slideleft",
  pushRight: "slideright",
  pushUp: "slideup",
  pushDown: "slidedown",
  wipeLeft: "wipeleft",
  wipeRight: "wiperight",
  wipeUp: "wipeup",
  wipeDown: "wipedown",
  zoomIn: "circleopen",
  zoomOut: "circleclose",
  // There is no page flip in `xfade`. A horizontal squeeze is the closest thing
  // that reads as a page turning without a 3D remap.
  pageFlip: "squeezeh",
  pageFlipUp: "squeezev",
};

export function mapTransitionType(type: KinoTransitionType | string): string {
  return XFADE_TYPES[type] ?? "fade";
}

// ---------------------------------------------------------------------------
// Element-level transitions
// ---------------------------------------------------------------------------

/** What the compiler needs: a concrete type and length per end. */
export interface ResolvedLayerTransition {
  in?: { type: KinoTransitionType; duration: number };
  out?: { type: KinoTransitionType; duration: number };
  /** What the ramps are measured against. Defaults to the element's window. */
  anchor: "element" | "scene";
  /**
   * Types that were asked for but have no layer-level implementation, with the
   * type actually used. Empty for every name in `KinoTransitionType`; kept so a
   * future name that is declared but not built is reported rather than shipped
   * as a silent fade.
   */
  downgraded: { direction: "in" | "out"; from: KinoTransitionType; to: KinoTransitionType }[];
}

/**
 * Every transition type has a layer implementation.
 *
 * A layer cannot use `xfade` — the panel beneath it is the accumulated frame,
 * not a second input — so each type is expressed from the layer's own alpha and
 * position instead:
 *
 *   - `fade`             alpha ramp
 *   - `slide*`           the layer travels in from (or out to) one edge
 *   - `push*`            as `slide`, with an eased offset that reads as a shove
 *   - `wipe*`            a moving alpha edge uncovers (or covers) the layer
 *   - `zoomIn`/`zoomOut` alpha through a radial mask, so it opens/closes from
 *                        the centre like a lens rather than uniformly
 *   - `pageFlip`         a horizontal turn about the vertical axis: the layer
 *                        narrows to edge-on at the midpoint and widens again
 *   - `pageFlipUp`       the same turn about the horizontal axis
 *
 * All of it runs in the single `geq` alpha pass the compiler already emits, so
 * a transition costs nothing extra beyond the pass itself.
 */
const IMPLEMENTED: ReadonlySet<string> = new Set([
  "fade",
  "slideLeft", "slideRight", "slideUp", "slideDown",
  "pushLeft", "pushRight", "pushUp", "pushDown",
  "wipeLeft", "wipeRight", "wipeUp", "wipeDown",
  "zoomIn", "zoomOut",
  "pageFlip", "pageFlipUp",
]);

function endDuration(value: number | string | undefined, fallback: number): number {
  const d = parseDuration(value) ?? fallback;
  return d > 0 ? d : 0;
}

function resolveEnd(
  raw: LayerTransitionDirection | LayerTransitionEnd | undefined,
  fallbackDuration: number
): { type: KinoTransitionType; duration: number } | undefined {
  if (raw === undefined || raw === "both") return undefined;
  const type = typeof raw === "string" ? raw : raw.type;
  if (!type) return undefined;
  const duration = endDuration(typeof raw === "string" ? undefined : raw.duration, fallbackDuration);
  if (!(duration > 0)) return undefined;
  return { type: IMPLEMENTED.has(type) ? type : ("fade" as KinoTransitionType), duration };
}

/**
 * Normalise an element's `transition` option. Returns `undefined` when there is
 * nothing to animate, so the compiler keeps the cheap path.
 */
export function resolveLayerTransition(
  value: KinoTransitionType | LayerTransition | undefined
): ResolvedLayerTransition | undefined {
  if (value === undefined) return undefined;

  const fallback = 0.5;
  let inRaw: LayerTransitionDirection | LayerTransitionEnd | undefined;
  let outRaw: LayerTransitionDirection | LayerTransitionEnd | undefined;
  let baseDuration = fallback;
  let anchor: "element" | "scene" = "element";

  if (typeof value === "string") {
    inRaw = value;
    outRaw = value;
  } else {
    baseDuration = endDuration(value.duration, fallback);
    if (value.anchor === "scene") anchor = "scene";
    const { in: i, out: o } = value;
    // `"both"` means "the same type as the other end" — falling back to `fade`
    // only when neither end names a real type.
    const pick = (other: LayerTransitionDirection | LayerTransitionEnd | undefined): LayerTransitionDirection =>
      other === undefined || other === "both"
        ? "fade"
        : typeof other === "string"
          ? other
          : other.type;
    inRaw = i === "both" ? pick(o) : i;
    outRaw = o === "both" ? pick(i) : o;
  }

  const resolvedIn = resolveEnd(inRaw, baseDuration);
  const resolvedOut = resolveEnd(outRaw, baseDuration);
  if (!resolvedIn && !resolvedOut) return undefined;

  const downgraded: ResolvedLayerTransition["downgraded"] = [];
  const note = (direction: "in" | "out", raw: LayerTransitionDirection | LayerTransitionEnd | undefined) => {
    if (raw === undefined || raw === "both") return;
    const asked = typeof raw === "string" ? raw : raw.type;
    if (asked && !IMPLEMENTED.has(asked)) downgraded.push({ direction, from: asked, to: "fade" });
  };
  note("in", inRaw);
  note("out", outRaw);

  return {
    ...(resolvedIn ? { in: resolvedIn } : {}),
    ...(resolvedOut ? { out: resolvedOut } : {}),
    anchor,
    downgraded,
  };
}

/** Shorthand accepted on the `transition` option of any element. */
export type ElementTransitionInput = KinoTransitionType | LayerTransition;

/** Where the ramps sit on the element's clock, after clamping. */
interface Ramps {
  inFrom: number;
  inTo: number;
  outFrom: number;
  outTo: number;
  /** The element's visible window. */
  start: number;
  end: number;
}

/**
 * Resolve where each ramp sits.
 *
 * The element is on screen for `[start, end)`. The ramp lengths come from the
 * transition, but they are clamped to the window: an element that fades in *and*
 * out across 0.2 s is halved to `window / 2` each so they meet at full opacity
 * rather than overlapping into a permanent half-fade.
 *
 * `anchor: "element"` (the default) puts the ramps at the element's own edges.
 *
 * `anchor: "scene"` measures them from the scene's edges instead, so a panel
 * that appears partway through a scene fades out *with the scene* rather than
 * early. The ramp still cannot start before the element exists or run past its
 * end — a transition animates a layer, it does not conjure one — so the ramp is
 * clipped to the element window rather than moved outside it.
 */
function resolveRamps(
  transition: ResolvedLayerTransition,
  elementStart: number,
  elementEnd: number,
  sceneStart: number,
  sceneEnd: number
): Ramps {
  // `anchor: "scene"` re-anchors the *window*, not just the ramp lengths: a
  // panel that leaves at its own `duration` cannot fade out with the scene
  // unless the window reaches the scene's end. The element's `startAt` still
  // decides when it appears, so a panel that enters late enters late — it just
  // stays until the scene does.
  const start = elementStart;
  const end = transition.anchor === "scene" ? Math.max(elementEnd, sceneEnd) : elementEnd;
  const window = Math.max(0, end - start);
  const half = window / 2;
  const inLen = transition.in ? Math.min(transition.in.duration, half) : 0;
  const outLen = transition.out ? Math.min(transition.out.duration, half) : 0;

  if (transition.anchor === "scene") {
    const inFrom = Math.max(start, sceneStart);
    const inTo = Math.min(inFrom + inLen, end);
    const outTo = end;
    const outFrom = Math.max(outTo - outLen, inTo);
    return { inFrom, inTo, outFrom, outTo, start, end };
  }

  return {
    inFrom: start,
    inTo: start + inLen,
    outFrom: end - outLen,
    outTo: end,
    start,
    end,
  };
}

/** `0..1` progress across `[from, to]` at `T`, eased. */
function progress(from: number, to: number, easing = "easeInOut", timeVar = "T"): string {
  const span = to - from;
  if (!(span > 0)) return "1";
  const p = `min(max((${timeVar}-${from.toFixed(4)})/${span.toFixed(4)},0),1)`;
  return easingExpression(easing as never, p);
}

/**
 * The alpha ramp over the element's own clock, as an ffmpeg expression in `T`
 * (seconds from the scene start), returning 0..1.
 *
 * This is the fade half of every transition. The geometry types multiply it in
 * so a sliding layer is not fully solid while it is still arriving.
 */
export function layerFadeExpression(
  transition: ResolvedLayerTransition,
  elementStart: number,
  elementEnd: number,
  sceneStart = 0,
  sceneEnd = elementEnd
): string {
  const r = resolveRamps(transition, elementStart, elementEnd, sceneStart, sceneEnd);
  const window = r.end - r.start;
  if (!(window > 0)) return "1";

  const inExpr = transition.in ? progress(r.inFrom, r.inTo) : "1";
  const outExpr = transition.out ? `(1-${progress(r.outFrom, r.outTo)})` : "1";

  // The guard keeps a rounding error at the tail from leaving a fully
  // transparent layer enabled for one more frame. Commas are left unescaped:
  // every caller passes this through a `geq` whose options are quoted and
  // escaped once, and escaping here as well produced `\\,`, which ffmpeg read
  // as a literal backslash and rejected.
  return `if(lt(T,${r.end.toFixed(4)}),min(${inExpr},${outExpr}),0)`;
}

/** True when the expression is a no-op and should not be emitted. */
export function isIdentityFade(expr: string): boolean {
  return expr === "1";
}

// ---------------------------------------------------------------------------
// Geometry
// ---------------------------------------------------------------------------

/** What a layer transition adds on top of the layer's own placement. */
export interface LayerTransitionFilters {
  /**
   * A filter chain that must run on the layer before it is positioned. Only the
   * wipe needs this; every other type is expressed in the alpha `geq`.
   */
  pre: string[];
  /** Added to the overlay `x`, as an expression over `T`. */
  dx?: string;
  /** Added to the overlay `y`, as an expression over `T`. */
  dy?: string;
  /** Multiplier for the layer's alpha, 0..1. */
  alpha: string;
  /**
   * Multiplier for the colour channels, 0..1. Set by a page flip so the layer
   * darkens as it turns away; `undefined` leaves the colour untouched.
   */
  shade?: string;
}

/** Which axis a directional type moves along, and from which side. */
function directionOf(type: KinoTransitionType): { axis: "x" | "y"; from: 1 | -1; push: boolean } | undefined {
  switch (type) {
    case "slideLeft":
    case "pushLeft":
      // Arrives travelling left, so it comes from the right: +x.
      return { axis: "x", from: 1, push: type === "pushLeft" };
    case "slideRight":
    case "pushRight":
      return { axis: "x", from: -1, push: type === "pushRight" };
    case "slideUp":
    case "pushUp":
      return { axis: "y", from: 1, push: type === "pushUp" };
    case "slideDown":
    case "pushDown":
      return { axis: "y", from: -1, push: type === "pushDown" };
    default:
      return undefined;
  }
}

/**
 * The alpha mask for a wipe: everything past a moving edge.
 *
 * `X`/`Y`/`W`/`H` are the `geq` pixel and size variables, so the edge is
 * relative to the layer's own box and sweeps across the layer rather than the
 * frame.
 */
function wipeMask(type: KinoTransitionType, from: number, to: number, side: "in" | "out"): string | undefined {
  const axis = type.startsWith("wipeLeft") || type.startsWith("wipeRight")
    ? "x"
    : type.startsWith("wipeUp") || type.startsWith("wipeDown")
      ? "y"
      : undefined;
  if (!axis) return undefined;
  const fromFar = type === "wipeLeft" || type === "wipeUp";
  // Linear: a wipe that eases looks like a wobble rather than a clean edge.
  const p = progress(from, to, "linear");
  const e = side === "in" ? p : `(1-${p})`;
  const size = axis === "x" ? "W" : "H";
  const coord = axis === "x" ? "X" : "Y";
  // At p=0 the layer is fully hidden, at p=1 fully shown (for an in-wipe).
  return fromFar ? `gt(${coord},(${size})*(1-(${e})))` : `lt(${coord},(${size})*(${e}))`;
}

/** A radial mask, for `zoomIn`/`zoomOut`: a growing or shrinking circle. */
function radialMask(from: number, to: number, side: "in" | "out"): string {
  const p = progress(from, to);
  const e = side === "in" ? p : `(1-${p})`;
  // Distance from the layer's centre, normalised by its diagonal so the circle
  // always covers the whole box at p=1. The +1e-3 keeps the divisor non-zero.
  const dx = "(X-W/2)";
  const dy = "(Y-H/2)";
  const radius = "sqrt(W*W+H*H)/2";
  return `lte(sqrt(${dx}*${dx}+${dy}*${dy}),${radius}*(${e})+1e-3)`;
}

/**
 * A page turning about a hinge, as an alpha mask plus a shading ramp.
 *
 * A real 3D turn needs a per-frame perspective remap, which is far too slow for
 * a per-layer filtergraph. The flat approximation is what a motion designer uses
 * on a 2D layer: the page's projected area shrinks to nothing at edge-on and
 * grows back. Because it is a mask, the layer is *revealed* in a shrinking region
 * rather than resampled, which keeps the panel's pixels sharp instead of
 * squashing them into an unreadable smear at edge-on.
 *
 * `pageFlip` hinges on the **bottom-right corner**, which is how a sheet of paper
 * is actually turned: the fold line runs from the corner diagonally, so the
 * revealed region is the triangle on the far side of it. At e=0 the whole layer
 * is past the fold; at e=1 none of it is. `pageFlipUp` hinges on the bottom edge
 * instead, for a sheet lifted upwards.
 *
 * The mask alone reads as a wipe, though — the thing that makes it a *turn* is
 * that the page darkens as it swings away from the viewer. `shade` is that
 * multiplier (1 at the ends, ~0.35 edge-on), applied to the colour channels.
 */
function flipMask(type: KinoTransitionType, from: number, to: number, side: "in" | "out"): { mask: string; shade: string } {
  const p = progress(from, to);
  const e = side === "in" ? p : `(1-${p})`;
  const shade = `(0.35+0.65*abs(cos(PI*(${e}))))`;

  if (type === "pageFlip") {
    // Diagonal hinge through the bottom-right corner. The fold's normal is
    // (-1,-1)/sqrt(2), so `(W-X)+(H-Y)` is the distance past it, scaled by the
    // layer diagonal. At e=0 that distance must cover the whole layer (its
    // maximum is W+H at the top-left corner); at e=1 it must be 0.
    const dist = `((W-X)+(H-Y))`;
    return { mask: `lte(${dist},(W+H)*(${e})+1e-3)`, shade };
  }
  // Bottom-edge hinge: a horizontal fold that sweeps upward.
  return { mask: `lte(H-Y,H*(${e})+1e-3)`, shade };
}

/**
 * Build the alpha (and, for slides, the offset) for a layer transition.
 *
 * A layer has one `in` and one `out`, so the two ends are folded into a single
 * expression: each end's contribution is its own mask multiplied by the other
 * ends' being satisfied. The alpha is the product of the fade ramp and whichever
 * masks apply.
 */
export function layerTransitionFilters(
  transition: ResolvedLayerTransition,
  elementStart: number,
  elementEnd: number,
  sceneStart = 0,
  sceneEnd = elementEnd
): LayerTransitionFilters {
  const r = resolveRamps(transition, elementStart, elementEnd, sceneStart, sceneEnd);
  const inType = transition.in?.type;
  const outType = transition.out?.type;

  const masks: string[] = [];
  const shades: string[] = [];

  // Wipe and the shape masks live in the alpha pass.
  if (inType) {
    const m = wipeMask(inType, r.inFrom, r.inTo, "in");
    if (m) masks.push(m);
    if (inType === "zoomIn") masks.push(radialMask(r.inFrom, r.inTo, "in"));
    if (inType === "pageFlip" || inType === "pageFlipUp") {
      const f = flipMask(inType, r.inFrom, r.inTo, "in");
      masks.push(f.mask);
      shades.push(f.shade);
    }
  }
  if (outType) {
    const m = wipeMask(outType, r.outFrom, r.outTo, "out");
    if (m) masks.push(m);
    if (outType === "zoomOut") masks.push(radialMask(r.outFrom, r.outTo, "out"));
    if (outType === "pageFlip" || outType === "pageFlipUp") {
      const f = flipMask(outType, r.outFrom, r.outTo, "out");
      masks.push(f.mask);
      shades.push(f.shade);
    }
  }

  const fade = layerFadeExpression(transition, elementStart, elementEnd, sceneStart, sceneEnd);
  // A zoom also needs its alpha ramp, or the circle opens on a fully opaque
  // layer and the mask does all the work — which is correct, but combining both
  // gives the softer edge the eye expects from a lens.
  const alpha = masks.length ? `(${fade})*${masks.map((m) => `(${m})`).join("*")}` : fade;

  // Slides and pushes move the layer. `overlay_w`/`overlay_h` are usable in the
  // overlay's own `x`/`y` expressions — verified against ffmpeg.
  const out: LayerTransitionFilters = { pre: [], alpha };
  if (shades.length) out.shade = shades.join("*");
  const dIn = inType ? directionOf(inType) : undefined;
  const dOut = outType ? directionOf(outType) : undefined;

  const travel = (d: NonNullable<ReturnType<typeof directionOf>>, from: number, to: number, side: "in" | "out"): string => {
    // The overlay's `x`/`y` expressions see `t`, not `T`. A push is a fast
    // shove that settles — `easeOutCubic`, not `easeOutBack`: back overshoots
    // and comes back, which measured as the layer travelling past its mark and
    // reversing, reading as a bounce rather than a push.
    const p = progress(from, to, d.push ? "easeOut" : "easeInOut", "t");
    // In: offset starts at one layer-extent and eases to zero.
    // Out: offset starts at zero and eases to one layer-extent, away.
    const e = side === "in" ? `(1-${p})` : `(${p})`;
    const extent = d.axis === "x" ? "overlay_w" : "overlay_h";
    // `from` is the side the layer comes from. For the out end it leaves towards
    // the opposite side, so the sign flips.
    const sign = side === "in" ? d.from : -d.from;
    return `((${extent})*${sign}*${e})`;
  };

  if (dIn && inType) {
    const t = travel(dIn, r.inFrom, r.inTo, "in");
    if (dIn.axis === "x") out.dx = t;
    else out.dy = t;
  }
  if (dOut && outType) {
    const t = travel(dOut, r.outFrom, r.outTo, "out");
    if (dOut.axis === "x") out.dx = out.dx ? `(${out.dx})+${t}` : t;
    else out.dy = out.dy ? `(${out.dy})+${t}` : t;
  }

  return out;
}

/** True when a transition moves the layer rather than only changing its alpha. */
export function hasGeometry(t: ResolvedLayerTransition): boolean {
  return [t.in?.type, t.out?.type].some((type) => !!type && !!directionOf(type));
}

// ---------------------------------------------------------------------------
// Paired transitions (`transitionTo`)
// ---------------------------------------------------------------------------

/** Slides are the only types that pair on the ffmpeg path: one motion
 * carries both layers, and the overlay path has no anisotropic scale for a
 * flip squeeze. Flips pair in the frame engine only (see frame-draw.ts);
 * the compiler reports and skips them. */
export const PAIRABLE_TYPES: ReadonlySet<string> = new Set([
  "slideLeft", "slideRight", "slideUp", "slideDown",
]);

/** Flip handovers: frame-engine only paired types. */
export const FLIP_TYPES: ReadonlySet<string> = new Set(["pageFlip", "pageFlipUp"]);

/** What one layer needs to know to take part in a handover. */
export interface HandoverHalf {
  /** The type to run on this layer. */
  type: KinoTransitionType;
  duration: number;
  /** Absolute scene seconds the move starts and ends. */
  from: number;
  to: number;
  /**
   * How far this layer travels, as an ffmpeg expression. Paired slides travel
   * one **frame** extent, not one layer extent, so a narrow panel and a wide
   * one move together instead of at different speeds.
   */
  extent: string;
}

/** The resolved pair, as the compiler applies it. */
export interface ResolvedHandover {
  outgoing: HandoverHalf;
  incoming: HandoverHalf;
}

/**
 * Resolve a `transitionTo` link into the two halves each layer needs.
 *
 * The handover is measured from the **outgoing** layer's window: the move runs
 * over its last `duration` seconds, and the incoming layer is expected to start
 * at that moment. Keeping one clock for both is the whole point — two layers
 * each animating on their own window is what a per-layer transition already
 * does, and it is why an outgoing panel currently just sits there while the
 * incoming one slides over it.
 *
 * The extent is the frame size (`W`/`H` in the overlay's own expressions), so
 * both layers cross the same distance in the same time.
 */
export function resolveHandover(
  link: LayerHandover,
  outgoingStart: number,
  outgoingEnd: number
): ResolvedHandover | undefined {
  const type = PAIRABLE_TYPES.has(link.type) ? link.type : undefined;
  if (!type) return undefined;
  const duration = parseDuration(link.duration) ?? 0.2;
  if (!(duration > 0)) return undefined;
  const axis = directionOf(type)!.axis;
  const to = outgoingEnd;
  const from = Math.max(outgoingStart, to - duration);
  if (!(to > from)) return undefined;
  const extent = axis === "x" ? "W" : "H";
  return {
    outgoing: { type, duration: to - from, from, to, extent },
    incoming: { type, duration: to - from, from, to, extent },
  };
}

/**
 * The offset expression for one half of a handover.
 *
 * The outgoing layer travels *away* from the direction the incoming one comes
 * from, so the two form one continuous move across the frame. Both use the same
 * eased progress, so they stay locked together for the whole move.
 */
export function handoverOffset(half: HandoverHalf, side: "out" | "in"): string | undefined {
  const d = directionOf(half.type);
  if (!d) return undefined;
  // ONE linear ramp for both sides, then one shared easing applied to it.
  //
  // `progress` returns an ALREADY-EASED value, so it must not be used as the
  // out-end displacement: `easeOut` there gave `1-(1-p)^3`, which is 1 at p=0
  // and 0 at p=1 — the outgoing panel started at its full offset and jumped
  // back (measured 342px on frame one, then static).
  const p = progress(half.from, half.to, "linear", "t");
  // A handover is ONE motion: the two displacements always sum to one frame
  // extent, so the pair covers the frame at every instant with no gap.
  // out: 0 -> extent (leaves);  in: extent -> 0 (arrives).
  //
  // Easing is applied to the SHARED progress, not to each side, so the pair
  // stays locked. `easeOut` decelerates — each step smaller than the last,
  // which is what makes a slide read as settling rather than sliding. A linear
  // ramp measured a flat 120px per frame and reads as mechanical.
  const eased = `(1-(1-${p})*(1-${p}))`;
  const e = side === "in" ? `(1-${eased})` : `(${eased})`;
  const sign = side === "in" ? d.from : -d.from;
  return `((${half.extent})*${sign}*${e})`;
}

/**
 * The alpha for one half of a handover.
 *
 * Unlike a per-layer slide, the pair stays fully opaque for the whole move: the
 * outgoing layer is leaving the frame, not fading, and fading both would let the
 * backdrop show through mid-slide. Only the very end is cut, so a rounding error
 * does not leave a transparent layer enabled.
 */
export function handoverAlpha(half: HandoverHalf, side: "out" | "in"): string {
  if (side === "out") {
    // The outgoing layer stays fully opaque for the whole move. A plain layer
    // `slide*` also fades its out end, and measured on a two-panel handover that
    // produced a frame at 0.00 mean luma — both panels translucent at the
    // meeting point, black showing through. A panel leaving the frame is not
    // fading; it is travelling off it.
    return `if(lt(t,${half.to.toFixed(4)}),1,0)`;
  }
  // The incoming layer is hidden until its own ramp begins, then opaque. Without
  // the lower bound it was visible from the start of its window at a full-width
  // offset, which is off-frame — the panel then appeared to "slide in" at
  // whatever moment its offset happened to pass the edge.
  return `if(lt(t,${half.from.toFixed(4)}),0,1)`;
}

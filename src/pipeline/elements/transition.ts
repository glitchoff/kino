import type { KinoTransitionType, LayerTransition, LayerTransitionDirection, LayerTransitionEnd } from "../../types/index.js";
import { parseDuration } from "../../normalize/unit-parser.js";

/**
 * ffmpeg's `xfade` names, keyed by kino's names.
 *
 * Two of these are a correction. `zoomIn`/`zoomOut` were mapped to `zoomin` and
 * `rectcrop`; ffmpeg has no transition by either name, so a scene-level zoom
 * transition failed at render time. They map to the real filters that read as a
 * zoom: a growing and a shrinking circle.
 */
const XFADE_TYPES: Record<string, string> = {
  fade: "fade",
  slideLeft: "slideleft",
  slideRight: "slideright",
  slideUp: "slideup",
  slideDown: "slidedown",
  wipeLeft: "wipeleft",
  wipeRight: "wiperight",
  wipeUp: "wipeup",
  wipeDown: "wipedown",
  zoomIn: "circleopen",
  zoomOut: "circleclose",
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
  /**
   * Types that were asked for but have no layer-level implementation, with the
   * type actually used. Empty in the normal case.
   */
  downgraded: { direction: "in" | "out"; from: KinoTransitionType; to: KinoTransitionType }[];
}

/**
 * Only `fade` is implemented at layer level.
 *
 * `xfade` needs two full-length sibling inputs and consumes both, so it cannot
 * express "this layer wipes over the panel beneath it" — the panel is the
 * accumulated frame, not an input. What a layer *can* do is ramp its own alpha,
 * which is exactly a fade, in either direction, independently at each end.
 *
 * The movement types need a moving clip against a per-frame keyed mask. Until
 * that exists, they resolve to `fade` and are reported in `downgraded` so the
 * caller can warn instead of shipping a wipe that is secretly a fade.
 */
const IMPLEMENTED: ReadonlySet<string> = new Set(["fade"]);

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

  if (typeof value === "string") {
    inRaw = value;
    outRaw = value;
  } else {
    baseDuration = endDuration(value.duration, fallback);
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
    downgraded,
  };
}

/** Shorthand accepted on the `transition` option of any element. */
export type ElementTransitionInput = KinoTransitionType | LayerTransition;

/**
 * The alpha ramp over the element's own clock, as an ffmpeg expression in `T`
 * (seconds from the element's `startAt`), returning 0..1.
 *
 * The element is on screen for `[start, end)`. A fade-in covers the first
 * `in.duration`; a fade-out covers the last `out.duration`. When the element is
 * shorter than the ramps need, each is halved to `window / 2` so they meet
 * instead of overlapping — an element that fades in *and* out across 0.2 s is
 * still visible at its brightest, rather than never reaching full opacity.
 */
export function layerFadeExpression(
  transition: ResolvedLayerTransition,
  elementStart: number,
  elementEnd: number
): string {
  const window = Math.max(0, elementEnd - elementStart);
  if (!(window > 0)) return "1";

  const half = window / 2;
  const fadeIn = transition.in ? Math.min(transition.in.duration, half) : 0;
  const fadeOut = transition.out ? Math.min(transition.out.duration, half) : 0;

  const inExpr = fadeIn > 0 ? `min(max((T-${elementStart})/${fadeIn},0),1)` : "1";
  const outExpr = fadeOut > 0 ? `min(max((${elementEnd}-T)/${fadeOut},0),1)` : "1";

  // The guard keeps a rounding error at the tail from leaving a fully
  // transparent layer enabled for one more frame. Commas are left unescaped:
  // every caller passes this through a `geq` whose options are quoted and
  // escaped once, and escaping here as well produced `\\,`, which ffmpeg read
  // as a literal backslash and rejected.
  return `if(lt(T,${elementEnd.toFixed(4)}),min(${inExpr},${outExpr}),0)`;
}

/** True when the expression is a no-op and should not be emitted. */
export function isIdentityFade(expr: string): boolean {
  return expr === "1";
}

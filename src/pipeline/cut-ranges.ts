/**
 * Cut ranges: removing parts of a clip and closing the gap.
 *
 * A clip is described by the ranges you **keep**. `cuts` says which ranges to
 * drop, which is how people actually think about it — "this clip, minus 45 to
 * 50" — and `keep` says it positively. Both produce the same list of kept
 * ranges, and that list is what the filter graph renders.
 *
 * ```ts
 * // Drop 45-50s from the middle.
 * s.video({ src: "clip.mp4", cuts: [[45, 50]] });
 *
 * // The same thing, stated positively.
 * s.video({ src: "clip.mp4", keep: [[0, 45], [50, 55]] });
 * ```
 *
 * ## Why this is a pure module
 *
 * Cutting a video clip's middle must cut its **audio at the same points** or
 * the result desyncs — and a desync is invisible in a still frame and plausible
 * in a loudness reading. Keeping the arithmetic here, separate from the filter
 * graph, means it can be tested without rendering anything.
 *
 * Ranges are `[start, end)` in seconds. Overlapping cuts merge; a cut outside
 * the clip is clamped; a cut that covers everything leaves no ranges and is an
 * error, because a clip with no picture is almost never what was meant.
 */

/** A `[start, end)` range in seconds. */
export type CutRange = [number, number];

export interface ResolveCutsOptions {
  /** Ranges to remove. */
  cuts?: CutRange[];
  /** Ranges to keep. Wins over `cuts` when both are given. */
  keep?: CutRange[];
  /**
   * Total length of the source, when known.
   *
   * Used to close the last kept range at the end of the clip and to clamp
   * ranges that run past it. Without it, an open-ended last range is left open
   * and the compiler trims it to the element's duration instead.
   */
  sourceDuration?: number;
}

export interface KeptRange {
  /** Seconds into the source where this piece starts. */
  start: number;
  /** Seconds into the source where this piece ends. */
  end: number;
  /** Length of the piece: `end - start`. */
  duration: number;
}

/**
 * Turns `cuts`/`keep` into the ordered list of ranges to render.
 *
 * Returns `[]` when nothing is left, which the caller must treat as an error:
 * a silent empty clip is worse than a failed render.
 */
export function resolveKeptRanges(options: ResolveCutsOptions): KeptRange[] {
  const { cuts, keep, sourceDuration } = options;

  if (keep && keep.length > 0) {
    return normalise(keep, sourceDuration);
  }

  if (!cuts || cuts.length === 0) {
    // No cuts: one range covering the whole clip.
    const end = sourceDuration ?? Number.POSITIVE_INFINITY;
    return [{ start: 0, end, duration: end - 0 }];
  }

  // Complement of the merged cuts.
  const merged = mergeRanges(cuts, sourceDuration);
  const out: KeptRange[] = [];
  let cursor = 0;
  for (const [cs, ce] of merged) {
    if (cs > cursor) out.push(range(cursor, cs));
    cursor = Math.max(cursor, ce);
  }
  const end = sourceDuration ?? Number.POSITIVE_INFINITY;
  if (cursor < end) out.push(range(cursor, end));
  return out;
}

/** Sorts, clamps and merges overlapping or touching ranges. */
export function mergeRanges(ranges: CutRange[], sourceDuration?: number): CutRange[] {
  const clamped: CutRange[] = ranges
    .filter(([s, e]) => Number.isFinite(s) && Number.isFinite(e) && e > s)
    .map(([s, e]) => {
      const start = Math.max(0, s);
      const end = sourceDuration !== undefined ? Math.min(e, sourceDuration) : e;
      return [start, end] as CutRange;
    })
    .filter(([s, e]) => e > s)
    .sort((a, b) => a[0] - b[0]);

  const merged: CutRange[] = [];
  for (const r of clamped) {
    const last = merged[merged.length - 1];
    // Touching ranges merge too: `[0,5]` + `[5,9]` is one continuous piece and
    // rendering it as two would insert a frame boundary for no reason.
    if (last && r[0] <= last[1]) last[1] = Math.max(last[1], r[1]);
    else merged.push([...r] as CutRange);
  }
  return merged;
}

function normalise(ranges: CutRange[], sourceDuration?: number): KeptRange[] {
  return mergeRanges(ranges, sourceDuration).map(([s, e]) => range(s, e));
}

function range(start: number, end: number): KeptRange {
  return { start, end, duration: end - start };
}

/**
 * The kept ranges as a single source's `offset`/`duration` pair, for the
 * one-range case where a plain trim says it more simply.
 *
 * `undefined` when there is more than one range — a caller that can only trim
 * once cannot represent a cut, and must not silently play the whole clip.
 */
export function asSingleTrim(kept: KeptRange[]): { offset: number; duration: number } | undefined {
  if (kept.length !== 1) return undefined;
  const [only] = kept;
  if (!Number.isFinite(only.duration)) return { offset: only.start, duration: 0 };
  return { offset: only.start, duration: only.duration };
}

/** Total length of the kept ranges, or `Infinity` if one is open-ended. */
export function keptDuration(kept: KeptRange[]): number {
  return kept.reduce((sum, r) => sum + r.duration, 0);
}

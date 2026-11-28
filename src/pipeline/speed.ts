/**
 * Speed (retiming) for clips, audio and rendered files.
 *
 * ## The one rule
 *
 * Picture and sound must be retimed **together**. `setpts=PTS/2` doubles the
 * playback rate of the video and `atempo=2` does the same for the audio;
 * applying one without the other desyncs the clip, and a desync still looks
 * plausible in a still frame and still reports a sensible loudness. Every
 * caller here takes a single `speed` and applies both.
 *
 * ## Duration follows speed
 *
 * 10 seconds at 2× is 5 seconds. That is arithmetic, not a preference: the
 * retimed element occupies less of the timeline. `retimedDuration()` is the one
 * place that calculation lives.
 *
 * ## `atempo` caps at 2
 *
 * FFmpeg's `atempo` accepts 0.5–2.0 per instance. A factor outside that range
 * is expressed as a chain (`4× = atempo=2,atempo=2`, `0.25× = atempo=0.5` ×2).
 * Clamping to 2 instead would silently give the wrong speed.
 *
 * ## It is time stretching, not resampling
 *
 * `atempo` changes **duration without changing pitch**: a voice at 2× is faster
 * but still the same voice. The tempting alternative, `asetrate=48000*2`, also
 * halves the length but transposes everything an octave up — it turns narration
 * into a chipmunk. `asetrate` is only correct when the pitch shift *is* the
 * effect. Speed here is `atempo`.
 */

/** Range `atempo` accepts in one instance. */
const ATEMPO_MIN = 0.5;
const ATEMPO_MAX = 2.0;

/** Guards against a factor that would produce a zero-length clip. */
export const MIN_SPEED = 0.01;
export const MAX_SPEED = 100;

/** Throws for a speed that cannot be rendered, so a typo fails loudly. */
export function assertSpeed(speed: number, what = "speed"): void {
  if (!Number.isFinite(speed)) {
    throw new Error(`${what} must be a finite number (got ${speed}).`);
  }
  if (speed < MIN_SPEED || speed > MAX_SPEED) {
    throw new Error(
      `${what} must be between ${MIN_SPEED} and ${MAX_SPEED} (got ${speed}). ` +
        `A speed of 1 means unchanged.`
    );
  }
}

/**
 * The `atempo` chain for a speed factor.
 *
 * Returns an empty array for 1 (no-op), so callers can concatenate
 * unconditionally.
 */
export function atempoChain(speed: number): string[] {
  assertSpeed(speed);
  if (speed === 1) return [];

  const out: string[] = [];
  let remaining = speed;

  // Speed up in factors of 2 until what is left is inside the accepted range.
  while (remaining > ATEMPO_MAX) {
    out.push(`atempo=${ATEMPO_MAX}`);
    remaining /= ATEMPO_MAX;
  }
  // Slow down in factors of 0.5 for the same reason.
  while (remaining < ATEMPO_MIN) {
    out.push(`atempo=${ATEMPO_MIN}`);
    remaining /= ATEMPO_MIN;
  }
  // `remaining` is now within [0.5, 2]; anything left over is one more stage.
  // The epsilon keeps floating-point drift (0.9999999) from adding a no-op.
  if (Math.abs(remaining - 1) > 1e-9) {
    out.push(`atempo=${Number(remaining.toFixed(6))}`);
  }
  return out;
}

/**
 * The `setpts` expression for a speed factor.
 *
 * `PTS/speed` is the FFmpeg idiom: a 2× speed halves every timestamp. Returns
 * `undefined` for 1 so the caller can skip the filter entirely.
 */
export function setptsExpr(speed: number): string | undefined {
  assertSpeed(speed);
  if (speed === 1) return undefined;
  return `PTS/${Number(speed.toFixed(6))}`;
}

/** Length a clip occupies on the timeline once retimed. */
export function retimedDuration(sourceDuration: number, speed: number): number {
  assertSpeed(speed);
  return sourceDuration / speed;
}

/** The speed needed for `sourceDuration` to occupy `targetDuration`. */
export function speedFor(sourceDuration: number, targetDuration: number): number {
  if (targetDuration <= 0) {
    throw new Error(`A target duration must be positive (got ${targetDuration}).`);
  }
  return sourceDuration / targetDuration;
}

/**
 * What a speed change does to audio, stated as the contract it is.
 *
 * Exported so the intent is checked rather than remembered: a speed change
 * alters **duration** and leaves **pitch** alone. Anything that satisfies this
 * is correct; `asetrate` does not (it scales pitch with rate), `atempo` does.
 */
export const TIME_STRETCH_CONTRACT = {
  changesDuration: true,
  changesPitch: false,
} as const;

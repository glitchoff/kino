/**
 * Resolved element blur.
 *
 * `sigma` is the Gaussian radius in pixels. `layers` repeats the filter, which
 * is a cheaper route to a heavier blur than a single large sigma: chained
 * passes cost less than one wide kernel.
 */
export interface ElementBlur {
  sigma: number;
  layers: number;
}

/**
 * Normalise the user-facing `blur` option.
 *
 * Accepts a bare number (sigma in pixels) or `{ sigma, layers }`. Returns
 * `undefined` when the element should not be blurred, so callers can keep the
 * unfiltered path and pay nothing.
 *
 * A sigma below 0.5 is sub-pixel and does nothing visible, so it is treated as
 * "off" rather than emitted — otherwise a stray `blur: 0` would still cost a
 * filter pass and a format conversion on every frame.
 */
export function resolveBlur(
  value: number | { sigma?: number; layers?: number } | undefined
): ElementBlur | undefined {
  if (value === undefined) return undefined;
  const raw = typeof value === "number" ? { sigma: value } : value;
  const sigma = raw.sigma ?? 8;
  if (!Number.isFinite(sigma) || sigma < 0.5) return undefined;
  const layers = Math.round(raw.layers ?? 1);
  return {
    sigma: Math.min(200, sigma),
    layers: Math.min(4, Math.max(1, Number.isFinite(layers) ? layers : 1)),
  };
}

/**
 * Build the `gblur` chain for an element layer.
 *
 * The blur runs on the element's own input, after scaling and before any
 * chroma key, so `sigma` is in pixels of the element as it is drawn rather than
 * of the source file. That keeps `blur: 20` meaning the same thing on a 640px
 * page and a 1080px one.
 *
 * A blurred element must keep alpha, or the edges of the layer blur into an
 * opaque black rectangle instead of into transparency. `gblur` honours alpha
 * when the input carries it, so the caller is responsible for formatting to
 * `rgba` — `needsAlpha` is widened wherever a blur is present.
 */
export function buildBlurFilter(blur: ElementBlur): string {
  return Array.from({ length: blur.layers }, () => `gblur=sigma=${blur.sigma}`).join(",");
}

/**
 * Test suites split by cost, so CI can run the fast tier on every push.
 *
 * `HEAVY` suites spawn ffmpeg per frame or encode real video. They are the
 * reason a full run needs minutes rather than seconds, so they run separately
 * (`pnpm test:heavy`) — nightly, and before a release — instead of on every
 * push.
 *
 * Measured on a 12-core Windows box, 2026-11-30:
 *
 *   captions                 ~99 s   (one PNG per word)
 *   blur                     ~9 s    (eight rendered frames, measured)
 *   concurrent-export        ~20 s   (eight renders at once, by design)
 *   layer-transition-render  ~27 s   (samples frames out of real encodes)
 *   video-startat-trim       ~5 s    (three small renders, pixel-measured)
 *
 * Add a file here once it takes more than a few seconds. The point of the
 * split is that `pnpm test` stays fast enough to gate every push.
 */
export const HEAVY = [
  "test/blur.test.ts",
  "test/captions.test.ts",
  "test/concurrent-export.test.ts",
  "test/frame-engine.test.ts",
  "test/layer-transition-render.test.ts",
  "test/segment-cache-audio.test.ts",
  "test/shapes-render.test.ts",
  "test/video-startat-trim.test.ts",
];

/** The fast tier: everything that is not heavy. */
export const FAST_EXCLUDE = [
  "node_modules/**",
  "dist/**",
  "test-dist/**",
  ...HEAVY,
];

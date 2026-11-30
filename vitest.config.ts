import { defineConfig } from "vitest/config";
import { FAST_EXCLUDE } from "./test/tiers.js";

/**
 * `test-dist/` is deliberately excluded: those suites import the built bundle
 * and need `pnpm exec tsup` first, so they run under `vitest.dist.config.ts`
 * via `pnpm test:dist`. Without the exclusion the main suite picks them up,
 * finds a stale or missing `dist/`, and fails for the wrong reason.
 *
 * The heavy render suites are excluded too — see `test/tiers.ts`. They run
 * under `vitest.heavy.config.ts` via `pnpm test:heavy`.
 */
export default defineConfig({
  test: {
    include: ["test/**/*.test.ts"],
    exclude: FAST_EXCLUDE,
    // Every `os.tmpdir()` call in the suite lands in `.kino/test-tmp` and is
    // deleted after the run. Without this a full run leaves ~570 directories in
    // %TEMP% on C: — see test/setup-tmp.ts.
    globalSetup: ["./test/setup-tmp.ts"],
    // Encoder choice must not depend on the host GPU. Without this the probe
    // returns `h264_nvenc` on a machine with a card and `libx264` elsewhere, so
    // any assertion on encoder flags passes on one machine and fails on the
    // next. Tests that care pass `encoder` explicitly; the rest get x264.
    env: { KINO_ENCODER: "libx264" },
  },
});

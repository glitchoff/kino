import { defineConfig } from "vitest/config";
import { HEAVY } from "./test/tiers.js";

/**
 * The heavy render suites, on their own.
 *
 * These encode real video or spawn ffmpeg per frame, so they are slow and want
 * a machine to themselves. Run with `pnpm test:heavy` — nightly, or before a
 * release — not on every push. The fast tier is `pnpm test`.
 *
 * Same settings as the main config (font fallback, encoder pinning, temp
 * redirect) because they exercise the same code.
 */
export default defineConfig({
  test: {
    include: HEAVY,
    exclude: ["node_modules/**", "dist/**"],
    globalSetup: ["./test/setup-tmp.ts"],
    // Host-independent encoder, as in the main config.
    env: { KINO_ENCODER: "libx264" },
    // A render suite legitimately takes minutes; the per-test timeouts inside
    // the files still apply where they are set.
    testTimeout: 300_000,
  },
});

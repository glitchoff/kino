import { describe, test, expect } from "vitest";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { execFileSync, spawnSync } from "node:child_process";
import { composition, image } from "../src/builder/index.js";
import { exportComposition } from "../src/pipeline/export.js";
import { buildBlurFilter, resolveBlur } from "../src/pipeline/elements/blur.js";
import { getFFmpegBinaryPath } from "../src/encoder/probe.js";

/**
 * Run ffmpeg and return the `YAVG` it reports.
 *
 * `metadata=print` writes to **stderr**, not stdout — reading stdout returns an
 * empty string and every measurement silently becomes `NaN`, which reads as a
 * failed assertion rather than a broken harness.
 */
function signalAvg(file: string, vf: string): number {
  // `metadata=print` logs to **stderr**, not stdout, so `execFileSync`'s return
  // value is empty and every measurement silently becomes NaN. `spawnSync`
  // exposes `stderr` directly, which is the whole reason it is used here.
  //
  // The sink is `NUL` on Windows: a bare `-` is read as a filename there.
  const sink = process.platform === "win32" ? "NUL" : "/dev/null";
  const r = spawnSync(
    getFFmpegBinaryPath(),
    ["-v", "info", "-i", file, "-vf", vf, "-f", "null", sink],
    { encoding: "utf8", maxBuffer: 64 * 1024 * 1024 }
  );
  const m = String(r.stderr ?? "").match(/lavfi\.signalstats\.YAVG=([\d.]+)/);
  if (!m) {
    throw new Error(
      `no YAVG in ffmpeg output for ${file} (status ${r.status}): ${String(r.stderr ?? "").slice(-300)}`
    );
  }
  return Number(m[1]);
}

/** Mean luma of a `size`x`size` patch at `x,y` — used to prove alpha survived. */
function patchLuma(file: string, x: number, y: number, size = 20): number {
  return signalAvg(file, `crop=${size}:${size}:${x}:${y},signalstats,metadata=print`);
}

/**
 * Edge energy: convolve with a Laplacian and average the result.
 *
 * A blur removes high-frequency detail, so this number falls sharply when a
 * blur is actually applied. Comparing it between a plain and a blurred render
 * is what separates "the filter ran" from "the filter was silently dropped",
 * which is exactly how this feature first shipped broken.
 */
function edgeEnergy(file: string): number {
  return signalAvg(file, "convolution=0m='-1 -1 -1 -1 8 -1 -1 -1 -1',signalstats,metadata=print");
}

describe("resolveBlur", () => {
  test("a bare number is a sigma with one pass", () => {
    expect(resolveBlur(20)).toEqual({ sigma: 20, layers: 1 });
  });

  test("undefined stays undefined, so nothing is emitted", () => {
    expect(resolveBlur(undefined)).toBeUndefined();
  });

  test("a sub-pixel sigma is off, not a wasted filter pass", () => {
    expect(resolveBlur(0)).toBeUndefined();
    expect(resolveBlur(0.4)).toBeUndefined();
  });

  test("layers are clamped to a sane range", () => {
    expect(resolveBlur({ sigma: 10, layers: 99 })!.layers).toBe(4);
    expect(resolveBlur({ sigma: 10, layers: 0 })!.layers).toBe(1);
  });
});

describe("buildBlurFilter", () => {
  test("one pass per layer", () => {
    expect(buildBlurFilter({ sigma: 8, layers: 1 })).toBe("gblur=sigma=8");
    expect(buildBlurFilter({ sigma: 8, layers: 3 })).toBe("gblur=sigma=8,gblur=sigma=8,gblur=sigma=8");
  });
});

describe("blur renders", () => {
  const dir = mkdtempSync(join(tmpdir(), "kino-blur-"));
  const src = join(dir, "src.png");

  // A detailed test pattern, so "blurred" is measurable rather than assumed.
  execFileSync(
    getFFmpegBinaryPath(),
    ["-y", "-v", "error", "-f", "lavfi", "-i", "testsrc2=size=400x600", "-frames:v", "1", src],
    { stdio: "pipe" }
  );

  async function render(opts: Record<string, unknown>, name: string, bg = "#000000"): Promise<string> {
    const comp = composition({ width: 540, height: 960, fps: 12 })
      .scene({ duration: 1.5, background: bg }, (s) => {
        s.add(image(src, { width: 540, ...opts } as never));
      })
      .build();
    const { frames } = await exportComposition(comp, { frames: [0.7], frameDir: join(dir, name) });
    return frames![0].path;
  }

  test("a blurred element loses detail against the same element unblurred", async () => {
    const plain = edgeEnergy(await render({}, "plain"));
    const blurred = edgeEnergy(await render({ blur: 20 }, "blurred"));
    expect(Number.isFinite(plain)).toBe(true);
    // A strong blur should remove most of the detail. If `blur` were dropped by
    // the builder or the normaliser, the two numbers would be identical.
    expect(blurred).toBeLessThan(plain * 0.5);
  });

  test("layers reach a heavier blur than a single weak pass", async () => {
    // Edge energy saturates: every strong blur lands near 1.2, so it cannot
    // tell 8x3 from 24x1. It CAN tell a weak pass from a stacked one, which is
    // the claim the option makes. Measured at sigma 2: 1x = 1.61, 2x = 1.24,
    // 3x = 1.13.
    const once = edgeEnergy(await render({ blur: 2 }, "once"));
    const thrice = edgeEnergy(await render({ blur: { sigma: 2, layers: 3 } }, "thrice"));
    expect(thrice).toBeLessThan(once);
  });

  test("alpha survives, so the layer fades instead of sitting in a black box", async () => {
    // The image is 200px wide in a 540px frame on white, so the corners are
    // background. If blur had forced an opaque layer, they would go dark.
    const file = await render({ width: 200, blur: 20 }, "alpha", "#ffffff");
    expect(patchLuma(file, 5, 5)).toBeGreaterThan(200);
  });

  test("blur 0 is a no-op, not a crash", async () => {
    const plain = edgeEnergy(await render({}, "zero-plain"));
    const zero = edgeEnergy(await render({ blur: 0 }, "zero-blur"));
    expect(zero).toBeCloseTo(plain, 1);
  });

  test("cleanup", () => {
    rmSync(dir, { recursive: true, force: true });
  });
});

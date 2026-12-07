import { describe, test, expect, afterAll } from "vitest";
import { spawnSync } from "node:child_process";
import { existsSync, mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { prescaleTarget, renderPrescaledAssets } from "../src/pipeline/elements/prescale.js";
import { getFFmpegBinaryPath } from "../src/encoder/probe.js";
import { composition } from "../src/builder/index.js";
import { compile } from "../src/pipeline/index.js";

const made: string[] = [];
afterAll(() => {
  for (const d of made) rmSync(d, { recursive: true, force: true });
});

function tempPng(w: number, h: number): string {
  const dir = mkdtempSync(join(tmpdir(), "kino-prescale-"));
  made.push(dir);
  const path = join(dir, `src-${w}x${h}.png`);
  const bin = getFFmpegBinaryPath();
  const run = spawnSync(
    bin,
    ["-y", "-hide_banner", "-loglevel", "error", "-f", "lavfi", "-i", `color=c=red:s=${w}x${h}`, "-frames:v", "1", path],
    { encoding: "utf8" }
  );
  if (run.status !== 0) throw new Error(`seed png failed: ${run.stderr}`);
  return path;
}

function dimsOf(path: string): [number, number] {
  const run = spawnSync(getFFmpegBinaryPath(), ["-hide_banner", "-i", path], { encoding: "utf8" });
  const m = /Video:.*? (\d+)x(\d+)/.exec(`${run.stderr}`);
  if (!m) throw new Error(`could not read dims of ${path}: ${run.stderr}`);
  return [Number(m[1]), Number(m[2])];
}

describe("prescaleTarget", () => {
  test("declared size, no animation", () => {
    expect(prescaleTarget({ width: 640, height: 360 })).toEqual({ width: 640, height: 360, fit: undefined });
  });

  test("scale animation pre-scales to the peak", () => {
    const t = prescaleTarget({
      width: 640,
      height: 360,
      animation: { scale: { from: 1, to: 2, easing: "linear" } },
    });
    expect(t).toEqual({ width: 1280, height: 720, fit: undefined });
  });

  test("keyframes cannot be bounded, so factor stays 1", () => {
    const t = prescaleTarget({
      width: 640,
      height: 360,
      animation: { scale: { keyframes: [{ at: 0, value: 1 }, { at: 1, value: 2 }] } },
    });
    expect(t?.width).toBe(640);
  });

  test("fit none, missing dims, and huge peaks are skipped", () => {
    expect(prescaleTarget({ width: 640, height: 360, fit: "none" })).toBeUndefined();
    expect(prescaleTarget({ width: 640 })).toBeUndefined();
    expect(prescaleTarget({})).toBeUndefined();
    expect(
      prescaleTarget({ width: 640, height: 360, animation: { scale: { from: 1, to: 10, easing: "linear" } } })
    ).toBeUndefined();
  });

  test("fit is carried through", () => {
    expect(prescaleTarget({ width: 640, height: 360, fit: "cover" })?.fit).toBe("cover");
    expect(prescaleTarget({ width: 640, height: 360, fit: "contain" })?.fit).toBe("contain");
  });
});

describe("renderPrescaledAssets", () => {
  test("scales a still to its drawn size and cleans up", async () => {
    const src = tempPng(16, 16);
    const comp = composition({ width: 320, height: 240, fps: 30 })
      .scene({ duration: 1, background: "#000000" }, (s) => s.image(src, { width: 8, height: 8 }))
      .build();
    const out = await renderPrescaledAssets(comp as never, getFFmpegBinaryPath());
    expect(out.paths.size).toBe(1);
    const path = [...out.paths.values()][0];
    expect(dimsOf(path)).toEqual([8, 8]);
    out.cleanup();
    expect(existsSync(path)).toBe(false);
  });

  test("disabled option and remote sources produce nothing", async () => {
    const src = tempPng(16, 16);
    const comp = composition({ width: 320, height: 240, fps: 30 })
      .scene({ duration: 1, background: "#000000" }, (s) => s.image(src, { width: 8, height: 8 }))
      .build();
    const off = await renderPrescaledAssets(comp as never, getFFmpegBinaryPath(), { enabled: false });
    expect(off.paths.size).toBe(0);

    const remote = composition({ width: 320, height: 240, fps: 30 })
      .scene({ duration: 1, background: "#000000" }, (s) =>
        s.image("https://example.com/a.png", { width: 8, height: 8 })
      )
      .build();
    const skipped = await renderPrescaledAssets(remote as never, getFFmpegBinaryPath());
    expect(skipped.paths.size).toBe(0);
  });

  test("compile graph is unchanged by the prescaled map", async () => {
    const src = tempPng(16, 16);
    const comp = composition({ width: 320, height: 240, fps: 30 })
      .scene({ duration: 1, background: "#000000" }, (s) => s.image(src, { width: 8, height: 8 }))
      .build();
    const out = await renderPrescaledAssets(comp as never, getFFmpegBinaryPath());
    const withMap = compile(comp as never, { output: "x.mp4", prescaledAssets: out.paths });
    const without = compile(comp as never, { output: "x.mp4" });
    expect(withMap.filtergraph).toBe(without.filtergraph);
    out.cleanup();
  });
});

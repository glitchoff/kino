import { describe, test, expect, beforeAll, afterAll } from "vitest";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { execFileSync } from "node:child_process";
import { composition, rect } from "../src/builder/index.js";
import { render } from "../src/pipeline/render.js";
import { getFFmpegBinaryPath } from "../src/encoder/probe.js";
import type { KinoComposition } from "../src/types/index.js";

const W = 160;
const H = 90;
const CENTRE = (Math.floor(H/2) * W + Math.floor(W/2)) * 3;

let dir: string;
beforeAll(() => { dir = mkdtempSync(join(tmpdir(), "kino-grade-frame-")); });
afterAll(() => { rmSync(dir, { recursive: true, force: true }); });

async function centrePixel(comp: KinoComposition, name: string, engine: "frames" | "ffmpeg"): Promise<[number, number, number]> {
  const out = join(dir, `${name}-${engine}.mp4`);
  await render(comp, { output: out, engine, encoder: "libx264" });
  const raw = execFileSync(
    getFFmpegBinaryPath(),
    ["-hide_banner", "-loglevel", "error", "-i", out, "-frames:v", "1", "-f", "rawvideo", "-pix_fmt", "rgb24", "-"],
    { maxBuffer: 64 * 1024 * 1024 }
  );
  return [raw[CENTRE], raw[CENTRE + 1], raw[CENTRE + 2]];
}

function flat(grade?: Record<string, unknown>): KinoComposition {
  return composition({ width: W, height: H, fps: 24, ...(grade ? { grade } : {}) })
    .scene({ duration: 0.5, background: "#804020" }, () => {})
    .build();
}

function gradedRect(grade: Record<string, unknown>): KinoComposition {
  return composition({ width: W, height: H, fps: 24 })
    .scene({ duration: 0.5, background: "#000000" }, (s) => {
      s.add(rect({ width: W, height: H, x: 0, y: 0, fill: "#804020", grade: grade as never }));
    })
    .build();
}

const close = (a: number, b: number, tol = 18) => Math.abs(a - b) <= tol;

describe.skipIf(process.env.KINO_SKIP_RENDER_TESTS === "1")("frame engine grade", () => {
  test("no grade matches baseline", async () => {
    const px = await centrePixel(flat(), "baseline", "frames");
    expect(close(px[0], 128)).toBe(true);
    expect(close(px[1], 64)).toBe(true);
    expect(close(px[2], 32)).toBe(true);
  }, 120000);

  test("composition brightness lifts the frame (matches ffmpeg closely)", async () => {
    const comp = flat({ brightness: 0.2 });
    const frame = await centrePixel(comp, "bright", "frames");
    const ff = await centrePixel(comp, "bright", "ffmpeg");
    expect(frame[0]).toBeGreaterThan(160);
    expect(close(frame[0], ff[0])).toBe(true);
    expect(close(frame[1], ff[1])).toBe(true);
    expect(close(frame[2], ff[2])).toBe(true);
  }, 120000);

  test("saturation 0 makes channels equal (greyscale)", async () => {
    const frame = await centrePixel(flat({ saturation: 0 }), "sat0", "frames");
    expect(Math.abs(frame[0] - frame[1])).toBeLessThan(4);
    expect(Math.abs(frame[1] - frame[2])).toBeLessThan(4);
  }, 120000);

  test("hue rotation shifts channels", async () => {
    const base = await centrePixel(flat(), "huebase", "frames");
    const hue = await centrePixel(flat({ hue: 120 }), "hue120", "frames");
    // Rotated colour should differ meaningfully from base.
    const dist = Math.abs(hue[0] - base[0]) + Math.abs(hue[1] - base[1]) + Math.abs(hue[2] - base[2]);
    expect(dist).toBeGreaterThan(40);
  }, 120000);

  test("element grade applies to the element (not the background)", async () => {
    // Graded white rect on left half, black background on right half.
    const comp = composition({ width: W, height: H, fps: 24 })
      .scene({ duration: 0.5, background: "#000000" }, (s) => {
        s.add(rect({ width: W / 2, height: H, x: 0, y: 0, fill: "#804020", grade: { brightness: 0.2 } as never }));
      })
      .build();
    const out = join(dir, "element-grade.mp4");
    await render(comp, { output: out, engine: "frames", encoder: "libx264" });
    const raw = execFileSync(getFFmpegBinaryPath(),
      ["-hide_banner", "-loglevel", "error", "-i", out, "-frames:v", "1", "-f", "rawvideo", "-pix_fmt", "rgb24", "-"],
      { maxBuffer: 64 * 1024 * 1024 });
    const left = (Math.floor(H/2) * W + Math.floor(W/4)) * 3;   // inside graded rect
    const right = (Math.floor(H/2) * W + Math.floor(W*3/4)) * 3;  // background
    expect(raw[left]).toBeGreaterThan(160); // lifted red
    expect(raw[right]).toBeLessThan(10);    // background untouched
    expect(raw[right + 1]).toBeLessThan(10);
  }, 120000);

  test("curves change tone (gamma-like curve)", async () => {
    const base = await centrePixel(flat(), "curvebase", "frames");
    const curved = await centrePixel(flat({ curves: { master: [[0, 0], [0.5, 0.8], [1, 1]] } }), "curve", "frames");
    // Mid-lifted curve should brighten midtones.
    expect(curved[0]).toBeGreaterThan(base[0]);
    expect(curved[1]).toBeGreaterThan(base[1]);
  }, 120000);
});

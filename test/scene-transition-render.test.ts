import { describe, test, expect, beforeAll, afterAll } from "vitest";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { execFileSync } from "node:child_process";
import { composition } from "../src/builder/index.js";
import { render } from "../src/pipeline/render.js";
import { getFFmpegBinaryPath } from "../src/encoder/probe.js";
import type { KinoComposition } from "../src/types/index.js";

const W = 160;
const H = 90;
const FPS = 10;

let dir: string;
beforeAll(() => { dir = mkdtempSync(join(tmpdir(), "kino-strans-")); });
afterAll(() => { rmSync(dir, { recursive: true, force: true }); });

async function renderFrames(comp: KinoComposition, name: string, engine?: "frames" | "ffmpeg"): Promise<{ raw: Buffer; frames: number }> {
  const out = join(dir, `${name}.mp4`);
  await render(comp, { output: out, ...(engine ? { engine } : {}) });
  const raw = execFileSync(getFFmpegBinaryPath(),
    ["-hide_banner", "-loglevel", "error", "-i", out, "-f", "rawvideo", "-pix_fmt", "gray", "-"],
    { maxBuffer: 256 * 1024 * 1024 });
  return { raw, frames: raw.length / (W * H) };
}

function meanAt(raw: Buffer, f: number): number {
  const off = f * W * H;
  let sum = 0;
  for (let i = 0; i < W * H; i++) sum += raw[off + i];
  return sum / (W * H);
}

function fadeComp(type: string, align?: "after"): KinoComposition {
  return composition({ width: W, height: H, fps: FPS })
    .scene({ duration: 1, background: "#000000" }, () => {})
    .scene({ duration: 1, background: "#ffffff", transition: { type: type as never, duration: 0.5 }, ...(align ? { align } : {}) }, () => {})
    .build();
}

describe.skipIf(process.env.KINO_SKIP_RENDER_TESTS === "1")("scene transitions in the frame engine", () => {
  test("fade (overlap): midpoint frame blends black to white like the ffmpeg export", async () => {
    const frames = await renderFrames(fadeComp("fade"), "fade-frames", "frames");
    const ff = await renderFrames(fadeComp("fade"), "fade-ffmpeg", "ffmpeg");
    // Overlap: total 1.5s at 10fps = 15 frames; blend runs frames 5..10 (t=0.5..1.0).
    expect(frames.frames).toBeGreaterThanOrEqual(14);
    expect(meanAt(frames.raw, 2)).toBeLessThan(30);
    const midFrames = meanAt(frames.raw, 7);
    const midFf = meanAt(ff.raw, 7);
    expect(midFrames).toBeGreaterThan(60);
    expect(midFrames).toBeLessThan(200);
    expect(Math.abs(midFrames - midFf)).toBeLessThan(25);
    expect(meanAt(frames.raw, frames.frames - 1)).toBeGreaterThan(220);
  }, 120000);

  test("wipeRight (overlap): revealed region grows from the left, right stays black", async () => {
    const { raw } = await renderFrames(fadeComp("wipeRight"), "wipe", "frames");
    const f = 7; // t=0.7, p=0.4 of the blend
    const off = f * W * H;
    const leftMean = (() => { let s = 0, n = 0; for (let y = 0; y < H; y++) for (let x = 0; x < 20; x++) { s += raw[off + y * W + x]; n++; } return s / n; })();
    const rightMean = (() => { let s = 0, n = 0; for (let y = 0; y < H; y++) for (let x = W - 20; x < W; x++) { s += raw[off + y * W + x]; n++; } return s / n; })();
    // xfade wiperight: the edge sweeps rightward, revealed scene on its left.
    expect(leftMean).toBeGreaterThan(200);
    expect(rightMean).toBeLessThan(40);
  }, 120000);

  test("fade with align after: blend runs between the scenes and does not throw", async () => {
    const { raw, frames } = await renderFrames(fadeComp("fade", "after"), "fade-after", "frames");
    // after: 1 + 0.5 + 1 = 2.5s at 10fps = 25 frames.
    expect(frames).toBeGreaterThanOrEqual(24);
    expect(meanAt(raw, 2)).toBeLessThan(30);
    expect(meanAt(raw, frames - 1)).toBeGreaterThan(220);
  }, 120000);
});

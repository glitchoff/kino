import { describe, test, expect, beforeAll, afterAll } from "vitest";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { execFileSync, spawnSync } from "node:child_process";
import { composition } from "../src/builder/index.js";
import { render } from "../src/pipeline/render.js";
import { getFFmpegBinaryPath } from "../src/encoder/probe.js";
import type { KinoComposition } from "../src/types/index.js";

/**
 * `startAt` and `trimStart` are different clocks, and confusing them once
 * produced a false "renders black" bug report:
 *
 * - `startAt` — when the element appears *in its scene* (every element).
 * - `trimStart` — where *in the source file* playback begins (video only).
 *
 * A video with `startAt: 6` in a 2 s scene legitimately never appears.
 * These tests render a gray-per-second source (second s has luma ~16+16s)
 * three ways and read the source position back out of the pixels, so the
 * semantics are locked to rendered output, not to filter strings.
 */

const W = 320;
const H = 180;
const FPS = 10;

let dir: string;
let src: string;

beforeAll(() => {
  dir = mkdtempSync(join(tmpdir(), "kino-startat-"));
  src = join(dir, "src.mp4");
  const args: string[] = ["-y", "-hide_banner", "-loglevel", "error"];
  for (let s = 0; s < 15; s++) {
    const hex = (16 + s * 16).toString(16).padStart(2, "0");
    args.push("-f", "lavfi", "-i", `color=c=0x${hex}${hex}${hex}:s=${W}x${H}:r=${FPS}:d=1`);
  }
  const ins = Array.from({ length: 15 }, (_, i) => `[${i}:v]`).join("");
  args.push("-filter_complex", `${ins}concat=n=15:v=1:a=0[v]`, "-map", "[v]", "-c:v", "libx264", "-pix_fmt", "yuv420p", src);
  const r = spawnSync(getFFmpegBinaryPath(), args, { encoding: "utf8" });
  if (r.status !== 0) throw new Error(`source generation failed: ${String(r.stderr).slice(-400)}`);
}, 120_000);

afterAll(() => {
  rmSync(dir, { recursive: true, force: true });
});

/** Render and return the raw grayscale frames. */
async function renderRaw(comp: KinoComposition, name: string): Promise<Buffer> {
  const out = join(dir, `${name}.mp4`);
  await render(comp, { output: out });
  return execFileSync(
    getFFmpegBinaryPath(),
    ["-hide_banner", "-loglevel", "error", "-i", out, "-f", "rawvideo", "-pix_fmt", "gray", "-"],
    { maxBuffer: 256 * 1024 * 1024 }
  );
}

/** Mean luma of the frame at `t` seconds. */
function lumaAt(raw: Buffer, t: number): number {
  const off = Math.round(t * FPS) * W * H;
  let sum = 0;
  for (let i = 0; i < W * H; i++) sum += raw[off + i];
  return sum / (W * H);
}

function videoComp(sceneDur: number, opts: Record<string, unknown>): KinoComposition {
  return composition({ width: W, height: H, fps: FPS })
    .scene({ duration: sceneDur, background: "#000000" }, (s) =>
      s.video(src, { x: 0, y: 0, width: W, height: H, ...opts } as never)
    )
    .build();
}

describe("video startAt (scene placement) vs trimStart (source seek)", () => {
  test("startAt delays appearance in the scene; the source still plays from its head", async () => {
    const raw = await renderRaw(videoComp(10, { startAt: 6, duration: 3 }), "timeline");
    expect(lumaAt(raw, 1)).toBeLessThan(20); // before the window: scene background
    expect(lumaAt(raw, 7)).toBeGreaterThan(24); // 1 s into the element: source second 1 (~32)
    expect(lumaAt(raw, 7)).toBeLessThan(40);
    expect(lumaAt(raw, 9.5)).toBeLessThan(20); // after startAt+duration
  }, 120_000);

  test("trimStart seeks the source", async () => {
    const raw = await renderRaw(videoComp(3, { trimStart: 10, duration: 2 }), "seek");
    expect(lumaAt(raw, 0.5)).toBeGreaterThan(165); // source second 10 (~176)
    expect(lumaAt(raw, 0.5)).toBeLessThan(185);
    expect(lumaAt(raw, 2.5)).toBeLessThan(20); // element over: duration was 2
  }, 120_000);

  test("startAt and trimStart compose: placed later, playing from the seek point", async () => {
    const raw = await renderRaw(videoComp(10, { startAt: 6, trimStart: 10, duration: 2 }), "both");
    expect(lumaAt(raw, 1)).toBeLessThan(20);
    expect(lumaAt(raw, 7)).toBeGreaterThan(180); // source second 11 (~192)
    expect(lumaAt(raw, 7)).toBeLessThan(205);
  }, 120_000);
});

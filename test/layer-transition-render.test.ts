import { describe, test, expect, beforeAll, afterAll } from "vitest";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { execFileSync } from "node:child_process";
import { composition, rect } from "../src/builder/index.js";
import { render } from "../src/pipeline/render.js";
import { getFFmpegBinaryPath } from "../src/encoder/probe.js";
import type { KinoComposition } from "../src/types/index.js";

const W = 320;
const H = 180;
const FPS = 10;

let dir: string;
beforeAll(() => {
  dir = mkdtempSync(join(tmpdir(), "kino-ltrans-"));
});
afterAll(() => {
  rmSync(dir, { recursive: true, force: true });
});

/** Render and return raw grayscale frames plus the frame count. */
async function renderFrames(comp: KinoComposition, name: string): Promise<{ raw: Buffer; frames: number }> {
  const out = join(dir, `${name}.mp4`);
  await render(comp, { output: out });
  const raw = execFileSync(
    getFFmpegBinaryPath(),
    ["-hide_banner", "-loglevel", "error", "-i", out, "-f", "rawvideo", "-pix_fmt", "gray", "-"],
    { maxBuffer: 256 * 1024 * 1024 }
  );
  return { raw, frames: raw.length / (W * H) };
}

/** Mean luma of frame `f`. */
function meanAt(raw: Buffer, f: number): number {
  const offset = f * W * H;
  let sum = 0;
  for (let i = 0; i < W * H; i++) sum += raw[offset + i];
  return sum / (W * H);
}

/** A full-frame white rect with a layer transition over a black background. */
function layerFade(transition: unknown, duration = 1): KinoComposition {
  return composition({ width: W, height: H, fps: FPS })
    .scene({ duration, background: "#000000" }, (s) => {
      s.add(rect({ width: W, height: H, x: 0, y: 0, fill: "#ffffff", transition: transition as never }));
    })
    .build();
}

describe.skipIf(process.platform !== "linux")("layer transitions render", () => {
  test("a fade-in actually ramps brightness up from black", async () => {
    const { raw } = await renderFrames(layerFade({ in: "fade", duration: 0.5 }), "in");
    // Frame 0 is the very start of the ramp: dark.
    expect(meanAt(raw, 0)).toBeLessThan(40);
    // Halfway through the 0.5s ramp (frame 2 of 10fps) it is brighter.
    expect(meanAt(raw, 3)).toBeGreaterThan(meanAt(raw, 0));
    // After the ramp it holds full white.
    expect(meanAt(raw, 8)).toBeGreaterThan(240);
  }, 120_000);

  test("a fade-out ends dark while the clip is still running", async () => {
    const { raw, frames } = await renderFrames(layerFade({ out: "fade", duration: 0.5 }), "out");
    expect(meanAt(raw, 0)).toBeGreaterThan(240);
    expect(meanAt(raw, frames - 1)).toBeLessThan(40);
  }, 120_000);

  test("a fade with no transition stays flat", async () => {
    const { raw, frames } = await renderFrames(layerFade(undefined), "plain");
    expect(meanAt(raw, 0)).toBeGreaterThan(240);
    expect(meanAt(raw, frames - 1)).toBeGreaterThan(240);
  }, 120_000);

  test("the fade does not truncate the video", async () => {
    // The transition-on-scene bug produced exit 0 with ~200 frames. A layer
    // transition must not reproduce it: 1s at 10fps is 10 frames.
    const { frames } = await renderFrames(layerFade("fade"), "count");
    expect(frames).toBeGreaterThanOrEqual(9);
  }, 120_000);

  test("a scene transition with align:after renders every frame", async () => {
    const comp = composition({ width: W, height: H, fps: FPS })
      .scene({ duration: 1, background: "#000000" }, (s) => {
        s.add(rect({ width: W, height: H, x: 0, y: 0, fill: "#000000" }));
      })
      .scene(
        { duration: 1, background: "#ffffff", transition: { type: "fade", duration: 0.3 }, align: "after" },
        (s) => {
          s.add(rect({ width: W, height: H, x: 0, y: 0, fill: "#ffffff" }));
        }
      )
      .build();
    const { raw, frames } = await renderFrames(comp, "after");
    // 1s + 0.3s + 1s = 2.3s -> ~23 frames, not the ~200-frame truncation.
    expect(frames).toBeGreaterThanOrEqual(20);
    // It ends on the second scene.
    expect(meanAt(raw, frames - 1)).toBeGreaterThan(200);
  }, 120_000);
});

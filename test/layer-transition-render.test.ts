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

/** Bounding box and peak luma of the lit pixels in frame `f`. */
function litAt(raw: Buffer, f: number): { w: number; h: number; x0: number; y0: number; peak: number } {
  const off = f * W * H;
  let x0 = W, y0 = H, x1 = -1, y1 = -1, peak = 0;
  for (let y = 0; y < H; y++) {
    for (let x = 0; x < W; x++) {
      const v = raw[off + y * W + x];
      if (v > peak) peak = v;
      if (v > 20) {
        if (x < x0) x0 = x;
        if (x > x1) x1 = x;
        if (y < y0) y0 = y;
        if (y > y1) y1 = y;
      }
    }
  }
  return x1 < 0 ? { w: 0, h: 0, x0: 0, y0: 0, peak } : { w: x1 - x0 + 1, h: y1 - y0 + 1, x0, y0, peak };
}

/** A 200x100 white rect at 60,40 over black, with the given transition. */
function layerOnCanvas(transition: unknown, duration = 1.5): KinoComposition {
  return composition({ width: W, height: H, fps: FPS })
    .scene({ duration, background: "#000000" }, (s) => {
      s.add(
        rect({ width: 200, height: 100, x: 60, y: 40, fill: "#ffffff", transition: transition as never })
      );
    })
    .build();
}

/** A full-frame white rect with a layer transition over a black background. */
function layerFade(transition: unknown, duration = 1): KinoComposition {
  return composition({ width: W, height: H, fps: FPS })
    .scene({ duration, background: "#000000" }, (s) => {
      s.add(rect({ width: W, height: H, x: 0, y: 0, fill: "#ffffff", transition: transition as never }));
    })
    .build();
}

// These used to be Linux-only, which meant the machine the transitions were
// written on never ran them — three bugs passed the unit tests and rendered
// wrong pictures. They run everywhere now; set `KINO_SKIP_RENDER_TESTS=1` on a
// machine with no working ffmpeg.
describe.skipIf(process.env.KINO_SKIP_RENDER_TESTS === "1")("layer transitions render", () => {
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

  // --- geometry: every type must move the picture the way its name says ------
  // These are the tests that matter. Three earlier transition bugs passed the
  // unit tests and rendered wrong pictures; only frame sampling caught them.

  test("slideLeft enters from the right edge and settles at its position", async () => {
    const { raw, frames } = await renderFrames(layerOnCanvas({ in: "slideLeft", duration: 0.8 }), "slideLeft");
    const early = litAt(raw, 2);
    const late = litAt(raw, 9);
    expect(early.x0).toBeGreaterThan(150);
    expect(late.x0).toBe(60);
    expect(late.w).toBeGreaterThanOrEqual(198);
  }, 120_000);

  test("slideDown enters from above", async () => {
    const { raw } = await renderFrames(layerOnCanvas({ in: "slideDown", duration: 0.8 }), "slideDown");
    expect(litAt(raw, 2).y0).toBeLessThan(40);
    expect(litAt(raw, 9).y0).toBe(40);
  }, 120_000);

  test("push is monotonic: it never travels past its mark and comes back", async () => {
    const { raw, frames } = await renderFrames(layerOnCanvas({ in: "pushLeft", duration: 0.8 }), "pushLeft");
    const xs: number[] = [];
    for (let f = 0; f < frames; f++) {
      const l = litAt(raw, f);
      if (l.w > 0) xs.push(l.x0);
    }
    for (let i = 1; i < xs.length; i++) {
      // easeOutBack overshoots and reverses; a push must not.
      expect(xs[i], `frame ${i} moved back right`).toBeLessThanOrEqual(xs[i - 1]);
    }
  }, 120_000);

  test("wipeLeft uncovers the layer with a straight edge that grows", async () => {
    const { raw } = await renderFrames(layerOnCanvas({ in: "wipeLeft", duration: 0.8 }), "wipeLeft");
    const widths = [2, 4, 6, 9].map((f) => litAt(raw, f).w);
    for (let i = 1; i < widths.length; i++) expect(widths[i]).toBeGreaterThan(widths[i - 1]);
    // The uncovered part stays full height: an edge, not a shrink.
    expect(litAt(raw, 4).h).toBeGreaterThanOrEqual(99);
  }, 120_000);

  test("zoomIn opens from the centre rather than scaling uniformly", async () => {
    const { raw } = await renderFrames(layerOnCanvas({ in: "zoomIn", duration: 0.8 }), "zoomIn");
    const early = litAt(raw, 2);
    // A small circle: much shorter than the layer and roughly square.
    expect(early.h).toBeLessThan(80);
    expect(Math.abs(early.w - early.h)).toBeLessThan(15);
    expect(litAt(raw, 9).w).toBeGreaterThanOrEqual(198);
  }, 120_000);

  test("pageFlip reveals from the bottom-right corner, like turning a sheet", async () => {
    const { raw } = await renderFrames(layerOnCanvas({ in: "pageFlip", duration: 0.8 }), "pageFlip");
    const quad = (f: number) => {
      const o = f * W * H;
      const q = [0, 0, 0, 0];
      for (let y = 40; y < 140; y++) {
        for (let x = 60; x < 260; x++) {
          if (raw[o + y * W + x] > 20) q[(y < 90 ? 0 : 2) + (x < 160 ? 0 : 1)]++;
        }
      }
      return q;
    };
    // Early in the ramp the bottom-right quadrant is uncovered and the
    // top-left is not: the fold line runs diagonally from that corner.
    const early = quad(3);
    const TL = early[0], TR = early[1], BL = early[2], BR = early[3];
    expect(BR).toBeGreaterThan(0);
    expect(BR).toBeGreaterThan(TR);
    expect(TL).toBeLessThan(BL);
    expect(TL).toBe(0);
    // By the end the whole layer is shown.
    const settled = quad(9);
    expect(Math.min(...settled)).toBeGreaterThan(4000);
  }, 120_000);

  test("pageFlip dims the layer as it turns away", async () => {
    // The mask alone would be a wipe. The dimming is what makes it read as a
    // page turning: mid-turn the layer is partly revealed *and* dark.
    const { raw } = await renderFrames(layerOnCanvas({ in: "pageFlip", duration: 0.8 }), "pageFlip");
    const mid = litAt(raw, 4);
    const settled = litAt(raw, 9);
    expect(mid.w).toBeLessThan(settled.w);
    expect(mid.peak).toBeLessThan(settled.peak * 0.6);
  }, 120_000);

  test("pageFlipUp hinges on the bottom edge", async () => {
    const { raw } = await renderFrames(layerOnCanvas({ in: "pageFlipUp", duration: 0.8 }), "pageFlipUp");
    // Full width throughout, filling upward from the bottom edge.
    const early = litAt(raw, 2);
    expect(early.w).toBeGreaterThanOrEqual(198);
    expect(early.h).toBeLessThan(40);
    expect(litAt(raw, 9).h).toBeGreaterThanOrEqual(98);
  }, 120_000);

  test('anchor: "scene" keeps a short layer visible to the scene end', async () => {
    const build = (anchor: "element" | "scene") =>
      composition({ width: W, height: H, fps: FPS })
        .scene({ duration: 4, background: "#000000" }, (s) => {
          s.add(
            rect({
              width: 200, height: 100, x: 60, y: 40, fill: "#ffffff", duration: 2,
              transition: { in: "fade", out: "fade", duration: 1, anchor } as never,
            })
          );
        })
        .build();

    const element = await renderFrames(build("element"), "anchor-element");
    const scene = await renderFrames(build("scene"), "anchor-scene");
    // At t=1.9s the element-anchored layer is almost gone; the scene-anchored
    // one is still fully lit and only fades out with the scene.
    expect(meanAt(element.raw, 19)).toBeLessThan(20);
    expect(meanAt(scene.raw, 19)).toBeGreaterThan(80);
  }, 120_000);
});

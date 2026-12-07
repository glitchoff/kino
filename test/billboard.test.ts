import { describe, test, expect, afterAll } from "vitest";
import { spawnSync } from "node:child_process";
import { existsSync, mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { captions } from "../src/captions/index.js";
import { isCaptionPresetName, resolveCaptionPreset } from "../src/captions/presets.js";
import { composition, ellipse } from "../src/builder/index.js";
import { render } from "../src/pipeline/render.js";
import { getFFmpegBinaryPath } from "../src/encoder/probe.js";

const made: string[] = [];
afterAll(() => {
  for (const d of made) rmSync(d, { recursive: true, force: true });
});

const W = 360;
const H = 640;
const FPS = 10;
const LIME = { r: 0xd7, g: 0xf2, b: 0x4b };
const SKIN = { r: 0x9a, g: 0x6a, b: 0x4f };

function near(px: { r: number; g: number; b: number }, target: typeof LIME, tol = 40): boolean {
  return (
    Math.abs(px.r - target.r) <= tol &&
    Math.abs(px.g - target.g) <= tol &&
    Math.abs(px.b - target.b) <= tol
  );
}

describe("billboard preset", () => {
  test("resolves as a giant word-at-a-time preset fitted to the frame", () => {
    expect(isCaptionPresetName("billboard")).toBe(true);
    const resolved = resolveCaptionPreset("billboard", {}, 720, "orders");
    expect(resolved.style).toBe("word");
    expect(resolved.color).toBe("#d7f24b");
    // Declared size survives when the word fits the 0.96 width ratio.
    expect(resolved.fontSize).toBe(176);
  });

  test("the giant word sits behind the foreground layer (head occludes it)", async () => {
    const dir = mkdtempSync(join(tmpdir(), "kino-billboard-"));
    made.push(dir);
    const out = join(dir, "billboard.mp4");
    const comp = composition({ width: W, height: H, fps: FPS })
      .scene({ duration: 1, background: "#20242a" }, (s) => {
        // Billboard words first…
        s.addAll(
          captions(
            { text: "orders today", seconds: 1 },
            { preset: "billboard" }
          )
        );
        // …then the "head" on top of them.
        s.add(
          ellipse({
            width: 120,
            height: 150,
            fill: "#9a6a4f",
            x: 120,
            y: 65,
          })
        );
      })
      .build();
    await render(comp, { output: out, encoder: "libx264" });
    expect(existsSync(out)).toBe(true);

    const raw = spawnSync(
      getFFmpegBinaryPath(),
      ["-hide_banner", "-loglevel", "error", "-i", out, "-frames:v", String(FPS), "-f", "rawvideo", "-pix_fmt", "rgb24", "-"],
      { maxBuffer: 64 * 1024 * 1024 }
    ).stdout as Buffer;
    expect(raw.length).toBeGreaterThanOrEqual(FPS * W * H * 3);

    // Frame 2 (t=0.2s): "orders" is on screen. Billboard sits at center-180,
    // so on a 640px frame its band is around y=140 — where the ellipse is.
    const f = 2;
    const at = (x: number, y: number) => {
      const off = (f * W * H + y * W + x) * 3;
      return { r: raw[off], g: raw[off + 1], b: raw[off + 2] };
    };
    const countLime = (x0: number, x1: number, y0: number, y1: number) => {
      let n = 0;
      for (let y = y0; y < y1; y += 2)
        for (let x = x0; x < x1; x += 2) if (near(at(x, y), LIME)) n++;
      return n;
    };
    // Lime word visible on both sides of the head…
    expect(countLime(5, 110, 100, 185)).toBeGreaterThan(20);
    expect(countLime(W - 110, W - 5, 100, 185)).toBeGreaterThan(20);
    // …but the centre of the band is the head, not the word.
    expect(near(at(W / 2, 140), SKIN, 60)).toBe(true);
    expect(near(at(W / 2, 140), LIME)).toBe(false);
  }, 180_000);
});

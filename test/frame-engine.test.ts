import { describe, test, expect, beforeAll, afterAll } from "vitest";
import { mkdtempSync, rmSync, existsSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { spawnSync } from "node:child_process";
import { composition, rect } from "../src/builder/index.js";
import { normalizeComposition } from "../src/normalize/index.js";
import { render } from "../src/pipeline/render.js";
import { getFFmpegBinaryPath } from "../src/encoder/probe.js";

/**
 * The frame engine (`engine: "frames"`): frames are drawn in-process and
 * piped to ffmpeg for encode only. These tests pin the frame contract —
 * exact frame count, audio present, karaoke highlight landing on the word
 * being spoken — rather than pixels, because the two engines rasterise text
 * with different hinting and will never be byte-identical.
 */

const W = 640;
const H = 360;
const FPS = 30;
const DUR = 2;

let dir: string;
beforeAll(() => {
  dir = mkdtempSync(join(tmpdir(), "kino-fengine-"));
});
afterAll(() => {
  rmSync(dir, { recursive: true, force: true });
});

function frameCount(file: string): number {
  const r = spawnSync(getFFmpegBinaryPath(), ["-hide_banner", "-i", file, "-map", "0:v:0", "-f", "null", "-"], { encoding: "utf8" });
  const all = [...`${r.stdout ?? ""}${r.stderr ?? ""}`.matchAll(/frame=\s*(\d+)/g)];
  return all.length ? Number(all[all.length - 1][1]) : -1;
}

function smokeComp() {
  return composition({ width: W, height: H, fps: FPS })
    .scene({ duration: DUR, background: "#101018" }, (s) => {
      s.add(rect({ width: 480, height: 200, x: "center", y: 30, fill: "#8a7a5a" }));
      s.text("FRAME ENGINE", {
        fontSize: 44,
        x: "center",
        y: 250,
        color: "#ffffff",
        stroke: { color: "#000000", width: 4 },
      });
      s.text("hello frame world", {
        fontSize: 28,
        x: "center",
        y: 315,
        color: "#ffffff",
        highlight: "#f5b544",
        captionWords: [
          { word: "hello", at: 0.2, duration: 0.5 },
          { word: "frame", at: 0.7, duration: 0.5 },
          { word: "world", at: 1.2, duration: 0.5 },
        ],
      });
    })
    .build();
}

describe("frame engine", () => {
  test("renders exact frame count with audio", async () => {
    const out = join(dir, "smoke.mp4");
    await render(smokeComp(), { output: out, engine: "frames", encoder: "libx264" });
    expect(existsSync(out)).toBe(true);
    expect(frameCount(out)).toBe(FPS * DUR);

    const probe = spawnSync(getFFmpegBinaryPath(), ["-hide_banner", "-i", out, "-f", "null", "-"], { encoding: "utf8" });
    expect(`${probe.stdout ?? ""}${probe.stderr ?? ""}`).not.toContain("no audio");
  }, 180_000);

  test("karaoke highlight lands and moves", async () => {
    const out = join(dir, "karaoke.mp4");
    await render(smokeComp(), { output: out, engine: "frames", encoder: "libx264" });
    // Amber pixels (#f5b544 highlight) in the caption band: their centroid
    // must move right as later words are spoken. Greyscale cannot see this —
    // white and amber are both bright — so read RGB.
    const raw = spawnSync(
      getFFmpegBinaryPath(),
      ["-hide_banner", "-loglevel", "error", "-i", out, "-frames:v", String(FPS * DUR), "-f", "rawvideo", "-pix_fmt", "rgb24", "-"],
      { maxBuffer: 384 * 1024 * 1024 }
    ).stdout as Buffer;
    const amber = (f: number) => {
      const off = f * W * H * 3;
      let lit = 0;
      let sumX = 0;
      const y0 = Math.floor(H * 0.8);
      for (let y = y0; y < H; y++) {
        for (let x = 0; x < W; x++) {
          const i = off + (y * W + x) * 3;
          const r = raw[i];
          const g = raw[i + 1];
          const b = raw[i + 2];
          if (r > 180 && g > 110 && g < 220 && b < 140 && r > b + 60) {
            lit++;
            sumX += x;
          }
        }
      }
      return { lit, cx: lit ? sumX / lit : -1 };
    };
    const a = amber(Math.floor(0.45 * FPS));
    const b = amber(Math.floor(0.95 * FPS));
    const c = amber(Math.floor(1.45 * FPS));
    expect(a.lit).toBeGreaterThan(20);
    expect(b.lit).toBeGreaterThan(20);
    expect(c.lit).toBeGreaterThan(20);
    expect(b.cx).toBeGreaterThan(a.cx);
    expect(c.cx).toBeGreaterThan(b.cx);
  }, 180_000);

  test("powerful text options survive normalize and render", async () => {
    const comp = composition({ width: W, height: H, fps: FPS })
      .scene({ duration: FPS * DUR / FPS, background: "#101018" }, (s) => {
        s.text("power text", {
          fontSize: 40,
          x: "center",
          y: "center",
          color: "#ffffff",
          align: "center",
          fontStyle: "italic",
          letterSpacing: 3,
          uppercase: true,
          underline: true,
        });
      })
      .build();
    const norm = normalizeComposition(comp);
    const el = norm.scenes[0].elements[0] as unknown as Record<string, unknown>;
    expect(el.fontStyle).toBe("italic");
    expect(el.letterSpacing).toBe(3);
    expect(el.uppercase).toBe(true);
    expect(el.underline).toBe(true);
    expect(el.textAlign).toBe("center");

    const out = join(dir, "power.mp4");
    await render(comp, { output: out, engine: "frames", encoder: "libx264" });
    expect(frameCount(out)).toBe(FPS * DUR);
  }, 180_000);

  test("bundled fontFamily resolves and renders in the frame engine", async () => {
    const comp = composition({ width: W, height: H, fps: FPS })
      .scene({ duration: DUR, background: "#101018" }, (s) => {
        s.text("bebas headline", {
          fontSize: 56,
          x: "center",
          y: "center",
          color: "#ffffff",
          fontFamily: "Bebas Neue",
          align: "center",
        });
        s.text("poppins bold sub", {
          fontSize: 28,
          x: "center",
          y: 300,
          color: "#ffd75e",
          fontFamily: "Poppins",
          fontStyle: "700",
          align: "center",
        });
      })
      .build();
    const norm = normalizeComposition(comp);
    const [a, b] = norm.scenes[0].elements as unknown as Record<string, unknown>[];
    expect(String(a.fontFile)).toContain("BebasNeue-Regular.ttf");
    expect(String(b.fontFile)).toContain("Poppins-Regular.ttf");

    const out = join(dir, "fonts.mp4");
    await render(comp, { output: out, engine: "frames", encoder: "libx264" });
    expect(frameCount(out)).toBe(FPS * DUR);
  }, 180_000);

  test("video elements render from ffmpeg-decoded stills", async () => {
    const clip = join(dir, "clip.mp4");
    const gen = spawnSync(getFFmpegBinaryPath(), [
      "-hide_banner", "-loglevel", "error", "-y",
      "-f", "lavfi", "-i", "testsrc2=duration=1:size=320x180:rate=30",
      "-c:v", "libx264", "-pix_fmt", "yuv420p", clip,
    ]);
    expect(gen.status).toBe(0);
    const comp = composition({ width: W, height: H, fps: FPS })
      .scene({ duration: 1, background: "#000000" }, (s) => {
        s.video(clip, { width: 320, height: 180 });
      })
      .build();
    const out = join(dir, "v.mp4");
    await render(comp, { output: out, engine: "frames", encoder: "libx264" });
    expect(frameCount(out)).toBe(FPS * 1);
  }, 180_000);
});

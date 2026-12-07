import { describe, test, expect, afterAll } from "vitest";
import { spawnSync } from "node:child_process";
import { existsSync, mkdtempSync, readdirSync, rmSync, statSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { captions } from "../src/captions/index.js";
import { composition } from "../src/builder/index.js";
import { render } from "../src/pipeline/render.js";
import { compositionHasMatte } from "../src/pipeline/resolve-matte.js";
import { getFFmpegBinaryPath } from "../src/encoder/probe.js";
import { cacheRoot } from "../src/pipeline/scratch.js";

const made: string[] = [];
afterAll(() => {
  for (const d of made) rmSync(d, { recursive: true, force: true });
});

function findMattePython(): string | undefined {
  const candidates = [
    process.env.KINO_MATTE_PYTHON,
    resolve("../paper-ghost/matte-tools/.venv/Scripts/python.exe"),
    "python",
  ].filter((c): c is string => !!c);
  for (const py of candidates) {
    try {
      const r = spawnSync(py, ["-c", "import rembg, onnxruntime, PIL, numpy"], {
        timeout: 60_000,
        encoding: "utf8",
      });
      if (r.status === 0) return py;
    } catch {
      /* try next */
    }
  }
  return undefined;
}

const MATTE_PYTHON = findMattePython();

describe("compositionHasMatte", () => {
  test("detects matte video elements", () => {
    const withMatte = composition({ width: 160, height: 90 })
      .scene({ duration: 1 }, (s) => {
        s.video("clip.mp4", { matte: true });
      })
      .build();
    expect(compositionHasMatte(withMatte)).toBe(true);

    const without = composition({ width: 160, height: 90 })
      .scene({ duration: 1 }, (s) => {
        s.video("clip.mp4", {});
      })
      .build();
    expect(compositionHasMatte(without)).toBe(false);
  });
});

// One plate video (face + background together, no chroma): segment the
// subject out of the SAME footage and stack it over the billboard word.
describe.skipIf(!MATTE_PYTHON)("matte video element (rembg)", () => {
  test("giant word sits behind the head on a real single-plate video", async () => {
    const dir = mkdtempSync(join(tmpdir(), "kino-matte-"));
    made.push(dir);
    const ff = getFFmpegBinaryPath();
    const plate = join(dir, "plate.mp4");
    const assets = resolve("examples/assets");
    const gen = spawnSync(
      ff,
      [
        "-hide_banner", "-loglevel", "error", "-y",
        "-loop", "1", "-i", join(assets, "billboard-bg.png"),
        "-loop", "1", "-i", join(assets, "billboard-fg.png"),
        "-filter_complex", "[0:v][1:v]overlay=0:0",
        "-t", "2", "-r", "30", "-pix_fmt", "yuv420p", plate,
      ],
      { encoding: "utf8" }
    );
    if (gen.status !== 0) throw new Error(`plate gen failed: ${gen.stderr}`);

    const comp = composition({ width: 720, height: 1280, fps: 30 })
      .scene({ duration: 2 }, (s) => {
        s.video(plate, { x: 0, y: 0, width: 720, height: 1280, fit: "fill" });
        s.addAll(
          captions({ text: "orders today now", seconds: 2 }, { preset: "billboard" })
        );
        s.video(plate, { x: 0, y: 0, width: 720, height: 1280, fit: "fill", matte: true });
      })
      .build();

    const out = join(dir, "billboard-real.mp4");
    await render(comp, {
      output: out,
      engine: "ffmpeg",
      encoder: "libx264",
      mattePython: MATTE_PYTHON,
    });
    expect(existsSync(out)).toBe(true);

    const raw = spawnSync(
      ff,
      ["-hide_banner", "-loglevel", "error", "-ss", "0.4", "-i", out, "-frames:v", "1", "-f", "rawvideo", "-pix_fmt", "rgb24", "-"],
      { maxBuffer: 64 * 1024 * 1024 }
    ).stdout as Buffer;
    expect(raw.length).toBe(720 * 1280 * 3);
    const at = (x: number, y: number) => {
      const off = (y * 720 + x) * 3;
      return { r: raw[off], g: raw[off + 1], b: raw[off + 2] };
    };
    const isLime = (p: { r: number; g: number; b: number }) =>
      Math.abs(p.r - 0xd7) <= 45 && Math.abs(p.g - 0xf2) <= 45 && Math.abs(p.b - 0x4b) <= 45;

    let limeLeft = 0;
    let limeRight = 0;
    for (let y = 380; y < 540; y += 4) {
      for (let x = 10; x < 250; x += 4) if (isLime(at(x, y))) limeLeft++;
      for (let x = 470; x < 710; x += 4) if (isLime(at(x, y))) limeRight++;
    }
    // The word is visible beside the head (plate has no text of its own)…
    expect(limeLeft).toBeGreaterThan(50);
    expect(limeRight).toBeGreaterThan(50);
    // …and the head itself occludes the centre of the band. Counted over the
    // whole head box, not one pixel: a single centre pixel can fall in a
    // letter gap and pass while the word still sits on the forehead.
    expect(isLime(at(360, 460))).toBe(false);
    let limeCenter = 0;
    let centerSamples = 0;
    for (let y = 400; y < 480; y += 2) {
      for (let x = 300; x < 420; x += 2) {
        centerSamples++;
        if (isLime(at(x, y))) limeCenter++;
      }
    }
    expect(limeCenter / centerSamples).toBeLessThan(0.03);

    // The cached matte itself must carry alpha (pix_fmt yuva*): a yuv420p
    // matte is opaque black-backed and puts the word on top of the face.
    const mattes = readdirSync(join(cacheRoot(), "mattes"))
      .filter((f) => f.endsWith(".mov"))
      .map((f) => join(cacheRoot(), "mattes", f))
      .sort((a, b) => statSync(b).mtimeMs - statSync(a).mtimeMs);
    expect(mattes.length).toBeGreaterThan(0);
    const probe = spawnSync(
      getFFmpegBinaryPath(),
      ["-hide_banner", "-i", mattes[0], "-f", "null", "-"],
      { encoding: "utf8" }
    );
    expect(`${probe.stdout ?? ""}${probe.stderr ?? ""}`).toContain("yuva");
  }, 600_000);
});

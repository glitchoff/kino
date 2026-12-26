import { describe, test, expect, afterAll } from "vitest";
import { spawnSync } from "node:child_process";
import { existsSync, mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { composition, rect } from "../src/builder/index.js";
import { normalizeComposition } from "../src/normalize/index.js";
import { frameEngineBlocker } from "../src/pipeline/render-frames.js";
import { render } from "../src/pipeline/render.js";
import { getFFmpegBinaryPath } from "../src/encoder/probe.js";

const made: string[] = [];
afterAll(() => {
  for (const d of made) rmSync(d, { recursive: true, force: true });
});

function tempDir(): string {
  const dir = mkdtempSync(join(tmpdir(), "kino-engine-default-"));
  made.push(dir);
  return dir;
}

function tinyComp() {
  return composition({ width: 160, height: 90, fps: 10 })
    .scene({ duration: 1, background: "#101018" }, (s) => {
      s.text("hello", { x: "center", y: "center", fontSize: 24, color: "#ffffff" });
    })
    .build();
}

function frameCount(path: string): number {
  const r = spawnSync(
    getFFmpegBinaryPath(),
    ["-hide_banner", "-i", path, "-map", "0:v:0", "-f", "null", "-"],
    { encoding: "utf8" }
  );
  const matches = [...`${r.stdout ?? ""}${r.stderr ?? ""}`.matchAll(/frame=\s*(\d+)/g)];
  if (!matches.length) throw new Error(`no frame count for ${path}: ${r.stderr}`);
  return Number(matches[matches.length - 1][1]);
}

describe("frameEngineBlocker", () => {
  test("plain image/text composition is frame-engine ready", () => {
    const comp = composition({ width: 160, height: 90 })
      .scene({ duration: 1 }, (s) => {
        s.text("hi", {});
      })
      .build();
    expect(frameEngineBlocker(normalizeComposition(comp))).toBeUndefined();
  });

  test("local video elements do not block (drawn from ffmpeg-decoded stills)", () => {
    const comp = composition({ width: 160, height: 90 })
      .scene({ duration: 1 }, (s) => {
        s.video("clip.mp4", {});
      })
      .build();
    expect(frameEngineBlocker(normalizeComposition(comp))).toBeUndefined();
  });

  test("yt: video elements block (yt: is unsupported in both engines)", () => {
    const comp = composition({ width: 160, height: 90 })
      .scene({ duration: 1 }, (s) => {
        s.video("yt:https://example.com/watch?v=x", {});
      })
      .build();
    expect(frameEngineBlocker(normalizeComposition(comp))).toContain("yt:");
  });

  test("video backgrounds do not block", () => {
    const comp = composition({ width: 160, height: 90 })
      .scene({ duration: 1, background: { type: "video", src: "clip.mp4" } }, (s) => {
        s.text("hi", {});
      })
      .build();
    expect(frameEngineBlocker(normalizeComposition(comp))).toBeUndefined();
  });

  test("scene transitions do not block (drawn by the frame engine)", () => {
    const comp = composition({ width: 160, height: 90 })
      .scene({ duration: 1 }, (s) => {
        s.text("a", {});
      })
      .scene({ duration: 1, transition: { type: "fade", duration: 0.2 } }, (s) => {
        s.text("b", {});
      })
      .build();
    expect(frameEngineBlocker(normalizeComposition(comp))).toBeUndefined();
  });

  test("http(s) remote images do not block (prestaged by the renderer)", () => {
    const comp = composition({ width: 160, height: 90 })
      .scene({ duration: 1 }, (s) => {
        s.image("https://example.com/x.png", {});
      })
      .build();
    expect(frameEngineBlocker(normalizeComposition(comp))).toBeUndefined();
  });

  test("yt: images block (yt: is unsupported in both engines)", () => {
    const comp = composition({ width: 160, height: 90 })
      .scene({ duration: 1 }, (s) => {
        s.image("yt:https://example.com/watch?v=x", {});
      })
      .build();
    expect(frameEngineBlocker(normalizeComposition(comp))).toContain("yt:");
  });
});

describe("default engine (auto)", () => {
  test("renders through the frame engine without opting in", async () => {
    const dir = tempDir();
    const out = join(dir, "default.mp4");
    await render(tinyComp(), { output: out, encoder: "libx264" });
    expect(existsSync(out)).toBe(true);
    expect(frameCount(out)).toBe(10);
  }, 180_000);

  test("auto refuses compositions the frame engine cannot draw (no silent ffmpeg fallback)", async () => {
    const dir = tempDir();
    // Browser HTML is a remaining frame-engine blocker (scene transitions are drawn).
    const comp = composition({ width: 160, height: 90, fps: 10 })
      .scene({ duration: 1, background: "#101018" }, (s) => {
        s.html("<p>hi</p>", { x: 10, y: 10, width: 100, height: 50 });
      })
      .build();
    await expect(
      render(comp, { output: join(dir, "blocked.mp4"), encoder: "libx264" })
    ).rejects.toThrow(/frame engine cannot draw/);
  });

  test("explicit cache:true still selects the segmented ffmpeg path", async () => {
    const dir = tempDir();
    const out = join(dir, "cached.mp4");
    // No text element: the segmented path is the ffmpeg filtergraph engine,
    // whose text needs drawtext — absent from ffmpeg-static. A shape-only
    // comp exercises the same cache semantics on any ffmpeg build.
    const shapeComp = composition({ width: 160, height: 90, fps: 10 })
      .scene({ duration: 1, background: "#101018" }, (s) => {
        s.add(rect({ width: 80, height: 40, x: 40, y: 25, fill: "#ffffff" }));
      })
      .build();
    const first = await render(shapeComp, {
      output: out,
      encoder: "libx264",
      cache: true,
      cacheDir: join(dir, "cache"),
    });
    expect(first.reused).toBe(0);
    const second = await render(shapeComp, {
      output: out,
      encoder: "libx264",
      cache: true,
      cacheDir: join(dir, "cache"),
    });
    expect(second.reused).toBeGreaterThanOrEqual(1);
  }, 180_000);
});

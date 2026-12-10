import { describe, test, expect } from "vitest";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { execFileSync } from "node:child_process";
import { getFFmpegBinaryPath } from "../src/encoder/probe.js";
import { composition, rect, ellipse, line } from "../src/builder/index.js";
import { exportComposition } from "../src/pipeline/export.js";

// Heavy tier (see test/tiers.ts): renders real frames through the ffmpeg
// graph. Split out of shapes.test.ts because exportComposition races other
// parallel renders on staged filenames resolved via cwd (the
// concurrent-export race) — in the fast tier it failed intermittently on CI
// with "Cannot read file 'text-1.txt'".
describe("shapes render into the frame", () => {
  test("each shape appears at its own position and colour", async () => {
    const comp = composition({ width: 400, height: 300, fps: 12 })
      .scene({ duration: 1, background: "#000000" }, (s) => {
        s.add(rect({ width: 100, height: 60, x: 20, y: 20, fill: "#ff0000" }));
        s.add(ellipse({ width: 100, height: 100, x: 150, y: 20, fill: "#00ff00" }));
        s.add(line({ width: 100, height: 100, x: 280, y: 20, x1: 0, y1: 0, x2: 99, y2: 99, stroke: "#0000ff", strokeWidth: 6 }));
      })
      .build();
    const dir = mkdtempSync(join(tmpdir(), "kino-shape-render-"));
    try {
      const { frames } = await exportComposition(comp, { frames: [0.3], frameDir: dir });
      const d = execFileSync(
        getFFmpegBinaryPath(),
        ["-hide_banner", "-loglevel", "error", "-i", frames![0].path, "-f", "rawvideo", "-pix_fmt", "rgb24", "-"],
        { maxBuffer: 64 * 1024 * 1024 }
      );
      const px = (x: number, y: number) => {
        const i = (y * 400 + x) * 3;
        return [d[i], d[i + 1], d[i + 2]];
      };
      expect(px(70, 50)[0]).toBeGreaterThan(200);   // red rect
      expect(px(70, 50)[1]).toBeLessThan(40);
      expect(px(200, 70)[1]).toBeGreaterThan(200);  // green ellipse
      expect(px(200, 70)[0]).toBeLessThan(40);
      expect(px(330, 70)[2]).toBeGreaterThan(200);  // blue line
      expect(px(390, 280)).toEqual([0, 0, 0]);      // background untouched
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  }, 120_000);
});

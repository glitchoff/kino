import { describe, test, expect, afterAll } from "vitest";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { spawnSync } from "node:child_process";
import { composition } from "../src/builder/index.js";
import { render } from "../src/pipeline/render.js";
import { getFFmpegBinaryPath } from "../src/encoder/probe.js";
import type { KinoComposition } from "../src/types/index.js";

/**
 * A cached (segmented) render used to drop every track that started after the
 * first scene: scene times were rebased onto the segment's zero but audio
 * startTimes were not, so a narration track at t=2s landed outside every later
 * slice. The 2026-12-07 probe measured -91 dBFS cached against -33 dBFS
 * one-shot; the older 2026-11-21 finding of -55 vs -28 LUFS was the same bug.
 *
 * These tests render the same composition one-shot and cached, then compare
 * the level of fixed windows. A silent cached window is the regression.
 */
const FF = getFFmpegBinaryPath();

// Created at collection time: the fixtures below are built while the suite is
// being described, before any `beforeAll` hook runs.
const dir = mkdtempSync(join(tmpdir(), "kino-seg-audio-"));
afterAll(() => {
  rmSync(dir, { recursive: true, force: true });
});

/** Mean volume (dBFS) of a 1.8s window, optionally band-passed. */
function meanDb(file: string, at: number, filter = "volumedetect"): number {
  const res = spawnSync(
    FF,
    ["-hide_banner", "-nostats", "-ss", String(at), "-t", "1.8", "-i", file, "-af", filter, "-f", "null", "-"],
    { encoding: "utf8", timeout: 60_000 }
  );
  const raw = `${res.stderr}`;
  const m = /mean_volume:\s*(-?[\d.]+) dB/.exec(raw);
  if (res.status !== 0 || !m) throw new Error(`ffmpeg measure failed:\n${raw}`);
  return Number(m[1]);
}

/** Mean volume of only the 880Hz voice band, which the bed does not occupy. */
function voiceDb(file: string, at: number): number {
  return meanDb(file, at, "bandpass=f=880:width_type=o:width=2,volumedetect");
}

const SILENT = -80;

describe.skipIf(!FF || process.env.KINO_SKIP_RENDER_TESTS === "1")(
  "segment cache keeps composition-timeline audio",
  () => {
    const music = join(dir, "music.wav");
    const voice = join(dir, "voice.wav");

    const made = (() => {
      const a = spawnSync(FF, [
        "-y", "-hide_banner", "-loglevel", "error",
        "-f", "lavfi", "-i", "sine=frequency=220:duration=6:sample_rate=48000",
        "-c:a", "pcm_s16le", music,
      ]);
      const b = spawnSync(FF, [
        "-y", "-hide_banner", "-loglevel", "error",
        "-f", "lavfi", "-i", "sine=frequency=880:duration=1:sample_rate=48000",
        "-c:a", "pcm_s16le", voice,
      ]);
      return a.status === 0 && b.status === 0;
    })();

    /** 3 × 2s scenes; a voice burst sits at t=2 and again at t=4. */
    function build(): KinoComposition {
      return composition({ width: 320, height: 180, fps: 30 })
        .scene({ duration: 2, background: "#000" }, (s) => s.text("one", { fontSize: 40, color: "white" }))
        .scene({ duration: 2, background: "#111" }, (s) => s.text("two", { fontSize: 40, color: "white" }))
        .scene({ duration: 2, background: "#222" }, (s) => s.text("three", { fontSize: 40, color: "white" }))
        .audio([
          { src: music, id: "bed", startTime: 0, volume: 0.5 },
          // Deliberately after the first scene: this is the track the cache
          // used to lose. Same source twice so the shared-input path is used.
          { src: voice, id: "line-a", startTime: 2, volume: 1 },
          { src: voice, id: "line-b", startTime: 4, volume: 1 },
        ])
        .build();
    }

    let oneShot: { all: number[]; voice: number[] };
    let cached: { all: number[]; voice: number[] };

    const WINDOWS = [0.1, 2.1, 4.1];

    test.skipIf(!made)("one-shot and cached renders agree on every window", async () => {
      const oneShotOut = join(dir, "one-shot.mp4");
      const cachedOut = join(dir, "cached.mp4");
      await render(build(), { output: oneShotOut });
      await render(build(), { output: cachedOut, cache: true, cacheDir: join(dir, "segments") });

      oneShot = { all: WINDOWS.map((w) => meanDb(oneShotOut, w)), voice: WINDOWS.map((w) => voiceDb(oneShotOut, w)) };
      cached = { all: WINDOWS.map((w) => meanDb(cachedOut, w)), voice: WINDOWS.map((w) => voiceDb(cachedOut, w)) };

      // The reference render must actually carry the delayed voice, or the
      // comparison below would pass vacuously.
      expect(oneShot.voice[1]).toBeGreaterThan(SILENT);
      expect(oneShot.voice[2]).toBeGreaterThan(SILENT);

      // The cached render must carry it too (this is what was silent).
      expect(cached.voice[1]).toBeGreaterThan(SILENT);
      expect(cached.voice[2]).toBeGreaterThan(SILENT);

      for (let i = 0; i < WINDOWS.length; i++) {
        // Within 2.5 dB, matching the probe's measured agreement (0.1–0.2 dB).
        expect(Math.abs(cached.all[i] - oneShot.all[i]), `window ${WINDOWS[i]}s`).toBeLessThan(2.5);
      }
    }, 180_000);
  }
);

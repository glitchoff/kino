import { describe, test, expect, afterAll } from "vitest";
import { spawnSync } from "node:child_process";
import { existsSync, mkdtempSync, rmSync, statSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { renderAudioWav } from "../src/pipeline/render-frames.js";
import { getFFmpegBinaryPath } from "../src/encoder/probe.js";

const made: string[] = [];
afterAll(() => {
  for (const d of made) rmSync(d, { recursive: true, force: true });
});

function tone(freq: number, seconds: number): string {
  const dir = mkdtempSync(join(tmpdir(), "kino-mixwav-"));
  made.push(dir);
  const path = join(dir, `tone-${freq}.wav`);
  const run = spawnSync(
    getFFmpegBinaryPath(),
    [
      "-y", "-hide_banner", "-loglevel", "error",
      "-f", "lavfi", "-i", `sine=frequency=${freq}:duration=${seconds}:sample_rate=24000`,
      "-ac", "1", "-c:a", "pcm_s16le", path,
    ],
    { encoding: "utf8" }
  );
  if (run.status !== 0) throw new Error(`tone failed: ${run.stderr}`);
  return path;
}

describe("renderAudioWav", () => {
  // Regression: indices were argv-entry counts (0, 2, 4, …) instead of input
  // ordinals (0, 1, 2, …), so pads past the first track referenced inputs
  // that do not exist and ffmpeg died at graph init. The /live preview then
  // served no audio at all, silently.
  test("mixes several delayed tracks", async () => {
    const a = tone(440, 1);
    const b = tone(660, 1);
    const c = tone(880, 1);
    const dir = mkdtempSync(join(tmpdir(), "kino-mixwav-out-"));
    made.push(dir);
    const out = join(dir, "mix.wav");
    const norm = {
      audio: [
        { src: a, startTime: 0 },
        { src: b, startTime: 1 },
        { src: c, startTime: 2 },
      ],
      duration: 4,
    } as never;
    await expect(renderAudioWav(norm, getFFmpegBinaryPath(), out)).resolves.toBe(true);
    expect(existsSync(out) && statSync(out).size).toBeGreaterThan(10000);

    const r = spawnSync(
      getFFmpegBinaryPath(),
      ["-hide_banner", "-nostats", "-i", out, "-af", "volumedetect", "-f", "null", "-"],
      { encoding: "utf8" }
    );
    const m = /max_volume:\s*(-?[\d.]+|-inf)/.exec(`${r.stdout}${r.stderr}`);
    expect(m, `volumedetect found no max_volume: ${r.stderr}`).toBeTruthy();
    // lavfi sine peaks well below full scale in this chain; the bound only
    // has to prove the mix is not silence (the bug rejected before any file).
    expect(Number(m![1])).toBeGreaterThan(-30);
  });

  // Regression (Windows ENAMETOOLONG): hundreds of `-i` inputs plus one inline
  // `-filter_complex` exceed the OS command-line limit, so ffmpeg never
  // spawned and the live preview was silent. Large unducked mixes must go
  // through a filter script file in chunks and still produce a mix.
  test("mixes many tracks (chunked path, >16 inputs)", async () => {
    const a = tone(440, 0.25);
    const dir = mkdtempSync(join(tmpdir(), "kino-mixwav-many-"));
    made.push(dir);
    const out = join(dir, "mix.wav");
    const audio = Array.from({ length: 40 }, (_, i) => ({ src: a, startTime: i * 0.25 }));
    const norm = { audio, duration: 11 } as never;
    await expect(renderAudioWav(norm, getFFmpegBinaryPath(), out)).resolves.toBe(true);
    expect(existsSync(out) && statSync(out).size).toBeGreaterThan(10000);

    const r = spawnSync(
      getFFmpegBinaryPath(),
      ["-hide_banner", "-nostats", "-i", out, "-af", "volumedetect", "-f", "null", "-"],
      { encoding: "utf8" }
    );
    const m = /max_volume:\s*(-?[\d.]+|-inf)/.exec(`${r.stdout}${r.stderr}`);
    expect(m, `volumedetect found no max_volume: ${r.stderr}`).toBeTruthy();
    expect(Number(m![1])).toBeGreaterThan(-30);
  });
});

import { describe, expect, test } from "vitest";
import { existsSync, mkdirSync, statSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { composition, renderAudio } from "../src/index.js";

/** Minimal valid PCM WAV (0.25s of silence, 48kHz mono s16). */
function tinyWav(path: string): void {
  const samples = 12_000;
  const data = Buffer.alloc(samples * 2);
  const header = Buffer.alloc(44);
  header.write("RIFF", 0);
  header.writeUInt32LE(36 + data.length, 4);
  header.write("WAVE", 8);
  header.write("fmt ", 12);
  header.writeUInt32LE(16, 16);
  header.writeUInt16LE(1, 20); // PCM
  header.writeUInt16LE(1, 22); // mono
  header.writeUInt32LE(48_000, 24);
  header.writeUInt32LE(96_000, 28);
  header.writeUInt16LE(2, 32);
  header.writeUInt16LE(16, 34);
  header.write("data", 36);
  header.writeUInt32LE(data.length, 40);
  writeFileSync(path, Buffer.concat([header, data]));
}

describe("renderAudio", () => {
  test("mixes a plain audio track to a cached WAV", async () => {
    const dir = join(tmpdir(), `kino-render-audio-${Date.now()}`);
    mkdirSync(dir, { recursive: true });
    const tone = join(dir, "tone.wav");
    tinyWav(tone);

    const comp = composition({ width: 320, height: 180, fps: 30 })
      .audio({ src: tone })
      .scene({ duration: 1 })
      .build();

    const first = await renderAudio(comp, { dir });
    expect(first.lines).toBe(0);
    expect(first.fromCache).toBe(false);
    expect(first.duration).toBeGreaterThan(0);
    expect(existsSync(first.wav)).toBe(true);
    expect(statSync(first.wav).size).toBeGreaterThan(44);

    const second = await renderAudio(comp, { dir });
    expect(second.wav).toBe(first.wav);
    expect(second.fromCache).toBe(true);
  });

  test("honours an explicit output path", async () => {
    const dir = join(tmpdir(), `kino-render-audio-out-${Date.now()}`);
    mkdirSync(dir, { recursive: true });
    const tone = join(dir, "tone.wav");
    tinyWav(tone);
    const out = join(dir, "mix.wav");

    const comp = composition({ width: 320, height: 180, fps: 30 })
      .audio({ src: tone })
      .scene({ duration: 1 })
      .build();

    const result = await renderAudio(comp, { dir: join(dir, "cache"), output: out });
    expect(result.wav).toBe(out);
    expect(existsSync(out)).toBe(true);
  });
});

import { describe, test, expect, afterAll } from "vitest";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { tts } from "../src/tts/piper.js";
import { resolveTtsTracks, ttsSpecCacheKey, ttsSpecRendered } from "../src/tts/resolve.js";
import { composition } from "../src/builder/index.js";
import { previewWatchEnabled, serveChildCommand } from "../src/cli-args.js";

const made: string[] = [];
afterAll(() => {
  for (const d of made) rmSync(d, { recursive: true, force: true });
});

function tempDir(): string {
  const dir = mkdtempSync(join(tmpdir(), "kino-tts-pending-"));
  made.push(dir);
  return dir;
}

describe("ttsSpecRendered", () => {
  test("cold cache is not rendered; a cache file flips it", () => {
    const dir = tempDir();
    const spec = tts("a line that was never spoken", { cacheDir: dir });
    expect(ttsSpecRendered(spec)).toBe(false);
    writeFileSync(join(dir, `${ttsSpecCacheKey(spec)}.wav`), "RIFF");
    expect(ttsSpecRendered(spec)).toBe(true);
  });

  test("cache opt-outs are never reported rendered", () => {
    expect(ttsSpecRendered(tts("x", { cache: false }))).toBe(false);
    expect(ttsSpecRendered(tts("x", { cacheDir: false }))).toBe(false);
  });
});

describe("resolveTtsTracks skipUnrendered", () => {
  test("cold say() lines become placeholders; warm ones resolve to the cache file", async () => {
    const dir = tempDir();
    const text = "placeholder, please";
    const make = () =>
      composition({ width: 320, height: 180 })
        .scene({ duration: 2 }, (s) => {
          s.say(text, { cacheDir: dir });
          s.text("hi", { x: 10, y: 10 });
        })
        .build();

    const cold = await resolveTtsTracks(make(), { skipUnrendered: true });
    const coldNarration = cold.scenes[0].narration as unknown[];
    expect(coldNarration[0]).toBe("tts-pending.wav");

    const key = ttsSpecCacheKey(tts(text, { cacheDir: dir }));
    writeFileSync(join(dir, `${key}.wav`), "RIFF");
    const warm = await resolveTtsTracks(make(), { skipUnrendered: true });
    const warmNarration = warm.scenes[0].narration as unknown[];
    expect(warmNarration[0]).toBe(join(dir, `${key}.wav`));
  });
});

describe("preview watch helpers", () => {
  test("watch is on by default and --no-watch disables it", () => {
    expect(previewWatchEnabled([])).toBe(true);
    expect(previewWatchEnabled(["--port", "3401"])).toBe(true);
    expect(previewWatchEnabled(["--no-watch"])).toBe(false);
  });

  test("child command: JS entry plain, TS entry via tsx loader", () => {
    expect(serveChildCommand("/x/cli.js", "node", ["__serve", "a.ts"])).toEqual({
      command: "node",
      args: ["/x/cli.js", "__serve", "a.ts"],
    });
    expect(serveChildCommand("/x/cli.ts", "node", ["__serve", "a.ts"])).toEqual({
      command: "node",
      args: ["--import", "tsx", "/x/cli.ts", "__serve", "a.ts"],
    });
  });
});

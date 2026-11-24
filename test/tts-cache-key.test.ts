import { describe, expect, test } from "vitest";
import { mkdtempSync, rmSync, utimesSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { commandCacheKey } from "../src/tts/command.js";

describe("commandCacheKey", () => {
  let dir: string;

  test("editing the script changes the key", () => {
    dir = mkdtempSync(join(tmpdir(), "kino-tts-key-"));
    try {
      const script = join(dir, "wrapper.py");
      writeFileSync(script, "print('old')");
      const options = {
        engine: "command" as const,
        command: `python "${script}" --text {text} --out {out}`,
      };
      const before = commandCacheKey("hello", options, 1);
      writeFileSync(script, "print('a different program with different bytes')");
      const after = commandCacheKey("hello", options, 1);
      expect(after).not.toEqual(before);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  test("a touched script does NOT change the key when its bytes do not", () => {
    dir = mkdtempSync(join(tmpdir(), "kino-tts-key-"));
    try {
      const script = join(dir, "wrapper.py");
      writeFileSync(script, "print('same')");
      const options = {
        engine: "command" as const,
        command: `python "${script}" --text {text} --out {out}`,
      };
      const before = commandCacheKey("hello", options, 1);
      const now = new Date();
      utimesSync(script, new Date(now.getTime() + 5000), new Date(now.getTime() + 5000));
      const after = commandCacheKey("hello", options, 1);
      // The stamp hashes CONTENT, not mtime: a touch that changes no bytes is
      // not an edit, and must not invalidate the bank.
      expect(after).toEqual(before);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  test("the same command, text and script produce the same key", () => {
    dir = mkdtempSync(join(tmpdir(), "kino-tts-key-"));
    try {
      const script = join(dir, "wrapper.py");
      writeFileSync(script, "print('stable')");
      const options = {
        engine: "command" as const,
        command: `python "${script}" --text {text} --out {out}`,
      };
      expect(commandCacheKey("hello", options, 1)).toEqual(commandCacheKey("hello", options, 1));
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  test("a bare binary on PATH still keys, without a stamp", () => {
    const key = commandCacheKey(
      "hello",
      { engine: "command", command: "piper --text {text} --out {out}", voice: "eleanor" },
      1,
    );
    expect(key).toMatch(/^[0-9a-f]{32}$/);
  });
});

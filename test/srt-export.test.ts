import { describe, test, expect } from "vitest";
import { mkdtempSync, existsSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { toSrt, exportSrt, srtTimestamp } from "../src/captions/srt.js";
import { captions, buildCaptionLines, groupWords, evenTimings } from "../src/captions/index.js";
import type { TextElement } from "../src/types/elements.js";

/** A measured voice without spawning Piper. */
const fakeVoice = (text: string, seconds: number) => ({ text, seconds });

/** A text element with explicit times, outside any builder. */
const cue = (content: string, startAt: number, duration: number): TextElement =>
  ({ type: "text", content, startAt, duration }) as TextElement;

describe("srt: timestamps", () => {
  test("formats HH:MM:SS,mmm with a comma", () => {
    expect(srtTimestamp(0)).toBe("00:00:00,000");
    expect(srtTimestamp(1.5)).toBe("00:00:01,500");
    expect(srtTimestamp(61.234)).toBe("00:01:01,234");
    expect(srtTimestamp(3600)).toBe("01:00:00,000");
  });

  test("rounds to milliseconds and never goes negative", () => {
    expect(srtTimestamp(1.0005)).toBe("00:00:01,001");
    expect(srtTimestamp(-2)).toBe("00:00:00,000");
  });
});

describe("srt: toSrt", () => {
  test("numbers cues sequentially and stamps them", () => {
    const srt = toSrt([cue("hello", 0, 1.5), cue("world", 2, 1)]);
    expect(srt).toBe(
      "1\n00:00:00,000 --> 00:00:01,500\nhello\n\n" +
        "2\n00:00:02,000 --> 00:00:03,000\nworld\n"
    );
  });

  test("sorts cues by start time", () => {
    const srt = toSrt([cue("second", 10, 1), cue("first", 1, 1)]);
    expect(srt.indexOf("first")).toBeLessThan(srt.indexOf("second"));
    expect(srt.startsWith("1\n")).toBe(true);
  });

  test("empty input yields an empty string", () => {
    expect(toSrt([])).toBe("");
    expect(toSrt([cue("  ", 0, 1)])).toBe("");
  });

  test("cue text matches the caption line grouping", () => {
    const line = fakeVoice("Where the mind is without fear. It is the sound of freedom.", 6);
    const elements = captions(line);
    const srt = toSrt(elements);

    const texts = srt
      .split("\n\n")
      .map((cueText) => cueText.split("\n")[2])
      .filter(Boolean);
    const expected = buildCaptionLines(
      groupWords(evenTimings(line.text, line.seconds), { wordsPerLine: 4 })
    ).map((l) => l.text);
    expect(texts).toEqual(expected);
  });
});

describe("srt: exportSrt", () => {
  test("writes the document with a trailing newline", () => {
    const dir = mkdtempSync(join(tmpdir(), "kino-srt-"));
    try {
      const out = join(dir, "nested", "out.srt");
      const written = exportSrt([cue("hi", 0.5, 1)], out);
      expect(written).toBe("1\n00:00:00,500 --> 00:00:01,500\nhi\n");
      expect(readFileSync(out, "utf8")).toBe(written);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  test("writes nothing for empty input", () => {
    const dir = mkdtempSync(join(tmpdir(), "kino-srt-"));
    try {
      const out = join(dir, "out.srt");
      expect(exportSrt([], out)).toBe("");
      expect(existsSync(out)).toBe(false);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });
});

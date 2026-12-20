import { describe, expect, test } from "vitest";
import { captions } from "../src/captions/index.js";
import {
  CAPTION_PRESETS,
  bundledAsset,
  captionMaxWidth,
  isCaptionPresetName,
  resolveCaptionPreset,
} from "../src/captions/presets.js";

const fakeVoice = (text: string, seconds: number) => ({ text, seconds, path: "/tmp/fake.wav" });

describe("caption presets", () => {
  test("exposes the built-in preset names", () => {
    const names = Object.keys(CAPTION_PRESETS);
    expect(names).toEqual(
      expect.arrayContaining([
        "shout",
        "shout-band",
        "karaoke-pop",
        "band-green",
        "band-white",
        "billboard",
        "plain",
        "subtitle",
        "clean",
        "comic",
        "pop-pink",
        "shout-red",
      ])
    );
  });

  test("recognizes known preset names", () => {
    expect(isCaptionPresetName("subtitle")).toBe(true);
    expect(isCaptionPresetName("comic")).toBe(true);
    expect(isCaptionPresetName("pop-pink")).toBe(true);
    expect(isCaptionPresetName("nope")).toBe(false);
  });

  test("resolves a preset with a bundled font path", () => {
    const resolved = resolveCaptionPreset("subtitle", {}, 720, "hello there");
    expect(resolved.style).toBe("reveal");
    expect(resolved.text?.fontFile).toBe(bundledAsset("Inter-Regular.ttf"));
    expect(resolved.text?.box).toBe(true);
    expect(resolved.text?.maxWidth).toBe(captionMaxWidth(720));
  });

  test("caller options override preset defaults", () => {
    const resolved = resolveCaptionPreset("pop-pink", { fontSize: 90, y: "top-100" });
    expect(resolved.fontSize).toBe(90);
    expect(resolved.y).toBe("top-100");
    expect(resolved.highlight).toBe("#ff4fa3");
  });

  test("unknown preset names throw", () => {
    expect(() => captions(fakeVoice("hello world", 2), { preset: "missing" as any })).toThrow(
      /Unknown caption preset/
    );
  });

  test("new presets produce caption elements", () => {
    for (const preset of ["subtitle", "clean", "comic", "pop-pink", "shout-red"] as const) {
      const els = captions(fakeVoice("hello world now", 2), { preset, timing: "even" });
      expect(els.length).toBeGreaterThan(0);
      expect(els[0].type).toBe("text");
    }
  });
});

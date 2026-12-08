import { describe, test, expect } from "vitest";
import { existsSync } from "node:fs";
import {
  TEXT_TEMPLATES,
  CAPTION_PRESETS,
  HOOK_WORD_TEMPLATE,
  BOLD_BLOCK_TEMPLATE,
  resolveCaptionPreset,
} from "../src/captions/presets.js";
import { composition } from "../src/builder/index.js";
import { normalizeComposition } from "../src/normalize/index.js";

describe("text templates", () => {
  test("every built-in template is position-free", () => {
    // Templates pin the look only. Placement belongs to the element, so the
    // same look can dodge a face or sit in a Short's caption band per shot.
    for (const [id, tmpl] of Object.entries(TEXT_TEMPLATES)) {
      expect(tmpl.id).toBe(id);
      expect(tmpl.type).toBe("text");
      for (const key of ["x", "y", "offsetX", "offsetY"] as const) {
        expect(tmpl.props, `${id} must not pin ${key}`).not.toHaveProperty(key);
      }
    }
  });

  test("bundled fonts resolve to files that exist", () => {
    for (const tmpl of Object.values(TEXT_TEMPLATES)) {
      const f = tmpl.props.fontFile;
      expect(f, tmpl.id).toBeTruthy();
      expect(existsSync(f as string), tmpl.id).toBe(true);
    }
  });

  test("template supplies the look, the element supplies the place", () => {
    const comp = composition({ width: 720, height: 1280 })
      .template(HOOK_WORD_TEMPLATE)
      .scene({ duration: 2 }, (s) => {
        s.text("BOOM", { template: "hook-word", x: "center", y: "30%", duration: 2 });
      })
      .build();
    const normalized = normalizeComposition(comp);
    const el = normalized.scenes[0].elements[0] as unknown as Record<string, unknown>;
    expect(el.fontSize).toBe(132);
    expect((el.stroke as { width?: number })?.width).toBe(8);
    // Position came from the element, not the template.
    expect(el.x).toBeDefined();
    expect(el.y).toBeDefined();
    expect(el.template).toBeUndefined();
  });

  test("per-element options win over the template", () => {
    const comp = composition({ width: 720, height: 1280 })
      .template(BOLD_BLOCK_TEMPLATE)
      .scene({ duration: 2 }, (s) => {
        s.text("smaller", {
          template: "bold-block",
          x: "center",
          y: "75%",
          fontSize: 40,
          duration: 2,
        });
      })
      .build();
    const normalized = normalizeComposition(comp);
    const el = normalized.scenes[0].elements[0] as unknown as Record<string, unknown>;
    expect(el.fontSize).toBe(40);
  });

  test("unknown template id throws at normalize", () => {
    const comp = composition({ width: 720, height: 1280 })
      .scene({ duration: 2 }, (s) => {
        s.text("BOOM", { template: "nope-word", x: "center", y: "30%", duration: 2 });
      })
      .build();
    expect(() => normalizeComposition(comp)).toThrow(/Unknown template/);
  });

  test("shadow blur survives normalization (glow)", () => {
    const comp = composition({ width: 720, height: 1280 })
      .scene({ duration: 2 }, (s) => {
        s.text("glow", {
          x: "center",
          y: "center",
          duration: 2,
          shadow: { color: "#a3e635", blur: 24 },
        });
      })
      .build();
    const normalized = normalizeComposition(comp);
    const el = normalized.scenes[0].elements[0] as unknown as Record<string, any>;
    expect(el.shadow?.blur).toBe(24);
    expect(el.shadow?.color).toBe("#a3e635");
  });
});

describe("karaoke-pop preset", () => {
  test("is a big yellow-sweep karaoke with no pinned position", () => {
    const preset = CAPTION_PRESETS["karaoke-pop"];
    expect(preset.style).toBe("karaoke");
    expect(preset.fontSize).toBe(84);
    expect(preset.wordsPerLine).toBe(3);
    expect(preset.highlight).toBe("#ffd60a");
    expect(preset).not.toHaveProperty("y");
    expect(preset).not.toHaveProperty("x");
    const resolved = resolveCaptionPreset("karaoke-pop", {}, 720, "believed");
    expect(resolved.fontSize).toBe(84);
    expect(existsSync(resolved.text?.fontFile as string)).toBe(true);
  });
});

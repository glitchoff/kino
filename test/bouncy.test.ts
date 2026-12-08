import { describe, test, expect } from "vitest";
import { bouncyLetters } from "../src/captions/bouncy.js";
import { composition } from "../src/builder/index.js";
import { normalizeComposition } from "../src/normalize/index.js";

describe("bouncyLetters", () => {
  test("one element per letter, staggered launches", () => {
    const els = bouncyLetters("bouncy", { fontSize: 150 });
    expect(els).toHaveLength(6);
    els.forEach((el, i) => {
      expect(el.content).toBe("bouncy"[i]);
      expect(el.startAt).toBeCloseTo(i * 0.09);
      expect(el.duration).toBeCloseTo(0.9 + 2.4);
    });
  });

  test("letters arc from a shared launch point and spin to rest", () => {
    const els = bouncyLetters("bo", { fontSize: 100, x: 360, y: 640 });
    const anim = els[0].animation as unknown as Record<string, any>;
    const xKf = anim.x.keyframes;
    const yKf = anim.y.keyframes;
    const rKf = anim.rotate.keyframes;
    expect(xKf[0].value).toBeGreaterThan(0); // launch right of the first slot
    expect(yKf[0].value).toBeGreaterThan(0); // launch below the slot
    expect(yKf[1].value).toBeLessThan(0); // apex above the slot
    expect(yKf[yKf.length - 1].value).toBe(0); // lands on the slot
    expect(rKf[0].value).not.toBe(0); // launches spinning
    expect(rKf[rKf.length - 1].value).toBe(0); // settles upright
  });

  test("normalizes (rotate channel survives validation)", () => {
    const comp = composition({ width: 720, height: 1280 })
      .scene({ duration: 4, background: "#f5efdd" }, (s) => {
        s.addAll(bouncyLetters("bouncy", { fontSize: 150 }));
      })
      .build();
    const normalized = normalizeComposition(comp);
    const el = normalized.scenes[0].elements[0] as unknown as Record<string, any>;
    expect(el.animation?.rotate).toBeDefined();
    expect(el.animation?.x?.keyframes?.length).toBeGreaterThan(0);
  });
});

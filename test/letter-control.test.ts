import { describe, test, expect } from "vitest";
import { letterControl } from "../src/captions/letter-control.js";
import { composition } from "../src/builder/index.js";
import { normalizeComposition } from "../src/normalize/index.js";

describe("letterControl", () => {
  test("one element per letter, staggered pops at the slot", () => {
    const els = letterControl("bouncy", { fontSize: 150 });
    expect(els).toHaveLength(6);
    els.forEach((el, i) => {
      expect(el.content).toBe("bouncy"[i]);
      expect(el.startAt).toBeCloseTo(i * 0.07);
      expect(el.duration).toBeCloseTo(0.4 + 2.4);
      const anim = el.animation as unknown as Record<string, any>;
      expect(anim.scale).toMatchObject({ from: 0, to: 1, duration: 0.4, easing: "easeOutBack" });
      // No rise/tilt by default: the letter stays in its slot.
      expect(anim.y).toBeUndefined();
      expect(anim.rotate).toBeUndefined();
    });
  });

  test("spaces take a slot but get no element and no stagger rank", () => {
    const els = letterControl("a b", { fontSize: 100 });
    expect(els.map((e) => e.content)).toEqual(["a", "b"]);
    expect(els[1].startAt).toBeCloseTo(0.07);
    expect(els[1].x).toBeGreaterThan(els[0].x as number);
  });

  test("rise adds a bounce-settle drop; tilt alternates sign and settles upright", () => {
    const els = letterControl("bob", { fontSize: 100, rise: 30, tilt: 12 });
    const anims = els.map((e) => e.animation as unknown as Record<string, any>);
    expect(anims[0].y.keyframes).toEqual([
      { at: 0, value: 30 },
      { at: 0.4, value: 0, easing: "easeOutBounce" },
    ]);
    const froms = anims.map((a) => a.rotate.from);
    expect(froms[0]).toBeGreaterThan(0);
    expect(froms[1]).toBeLessThan(0);
    anims.forEach((a) => expect(a.rotate.to).toBe(0));
  });

  test("at shifts the whole entrance; stagger 0 enters as one block", () => {
    const els = letterControl("bob", { fontSize: 100, at: 0.3, stagger: 0 });
    els.forEach((e) => expect(e.startAt).toBeCloseTo(0.3));
  });

  test("bounce adds looping wave hops after the entrance settles", () => {
    const els = letterControl("bob", { fontSize: 100, bounce: 28, bouncePeriod: 0.8, hold: 3 });
    const kfs = (els[0].animation as unknown as Record<string, any>).y.keyframes;
    const apexes = kfs.filter((k: any) => k.value === -28);
    expect(apexes.length).toBeGreaterThanOrEqual(3);
    expect(apexes[0].at).toBeGreaterThan(0.4); // after the entrance pop
    // The wave is phased by rank: letter 2 hops later than letter 0.
    const kfs2 = (els[2].animation as unknown as Record<string, any>).y.keyframes;
    const first2 = kfs2.find((k: any) => k.value === -28).at;
    expect(first2).toBeGreaterThan(apexes[0].at);
  });

  test("order reverses and centres the stagger", () => {
    const rtl = letterControl("abc", { fontSize: 100, order: "rtl" });
    expect(rtl.map((e) => e.startAt)).toEqual([0.14, 0.07, 0]);
    const mid = letterControl("abcde", { fontSize: 100, order: "center-out", stagger: 0.1 });
    const byLetter = Object.fromEntries(mid.map((e) => [e.content, e.startAt]));
    expect(byLetter.c).toBeCloseTo(0);
    expect(byLetter.b).toBeCloseTo(0.1);
    expect(byLetter.d).toBeCloseTo(0.2);
    expect(byLetter.a).toBeCloseTo(0.3);
    expect(byLetter.e).toBeCloseTo(0.4);
  });

  test("rotate turns the whole word around its centre (ring layout)", () => {
    const els = letterControl("you've", { fontSize: 100, x: 360, y: 640, rotate: -50 });
    const anim0 = els[0].animation as unknown as Record<string, any>;
    expect(anim0.rotate).toMatchObject({ from: -50, to: -50 });
    // Word reading bottom-to-top: first letter below centre, last above.
    expect(els[0].y).toBeGreaterThan(640 - 50);
    expect(els[els.length - 1].y).toBeLessThan(640 - 50);
  });

  test("normalizes (scale and keyframe channels survive with numeric values)", () => {
    const comp = composition({ width: 720, height: 1280 })
      .scene({ duration: 4, background: "#f5efdd" }, (s) => {
        s.addAll(letterControl("hi", { fontSize: 120, rise: 24, tilt: 10 }));
      })
      .build();
    const normalized = normalizeComposition(comp);
    const el = normalized.scenes[0].elements[0] as unknown as Record<string, any>;
    expect(el.animation?.scale).toMatchObject({ from: 0, to: 1 });
    expect(el.animation?.rotate?.to).toBe(0);
    expect(el.animation?.y?.keyframes).toEqual([
      { at: 0, value: 24 },
      { at: 0.4, value: 0, easing: "easeOutBounce" },
    ]);
  });
});

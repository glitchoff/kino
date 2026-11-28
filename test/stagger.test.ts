import { describe, expect, it } from "vitest";
import { composition, fadeIn, image, slideIn, stagger, text } from "../src/builder/index.js";
import { buildAnimationExpressions } from "../src/animation/expressions.js";
import type { AnimatableValue } from "../src/types/animation.js";

/** The `delay` of a `{ from, to }` value, or undefined when it is keyframed. */
function delayOf(value: AnimatableValue | undefined): number | undefined {
  if (!value || "keyframes" in value) return undefined;
  if (value.delay === undefined) return undefined;
  return typeof value.delay === "number" ? value.delay : Number(value.delay);
}

describe("stagger", () => {
  it("adds a growing delay to every animated channel", () => {
    const list = [
      image("./a.png", { animation: { opacity: fadeIn(0.3) } }),
      image("./b.png", { animation: { opacity: fadeIn(0.3) } }),
      image("./c.png", { animation: { opacity: fadeIn(0.3) } }),
    ];

    const out = stagger(list, 0.2);

    expect(out.map((e) => delayOf(e.animation?.opacity))).toEqual([undefined, 0.2, 0.4]);
  });

  it("keeps a delay the element already had", () => {
    const list = [
      text("one", { animation: { y: slideIn("y", 40, 0.4) } }),
      text("two", { animation: { y: { from: 40, to: 0, duration: 0.4, delay: 0.5 } } }),
    ];

    const out = stagger(list, { step: 0.1 });

    // The first element keeps its own timing; the stagger starts at the second.
    expect(delayOf(out[0].animation?.y)).toBeUndefined();
    expect(delayOf(out[1].animation?.y)).toBeCloseTo(0.6, 10);
  });

  it("shifts keyframe times instead of adding a delay", () => {
    const list = [
      text("a", { animation: { scale: { keyframes: [{ at: 0, value: 0.8 }, { at: 0.4, value: 1 }] } } }),
      text("b", { animation: { scale: { keyframes: [{ at: 0, value: 0.8 }, { at: 0.4, value: 1 }] } } }),
    ];

    const out = stagger(list, 0.25);
    const kfs = out[1].animation?.scale;

    expect(Array.isArray(kfs?.keyframes)).toBe(true);
    expect(kfs?.keyframes.map((k) => k.at)).toEqual([0.25, 0.65]);
    // No delay leaks onto the keyframed value; it would be ignored anyway.
    expect(kfs?.delay).toBeUndefined();
  });

  it("only touches the channels it is asked to", () => {
    const list = [
      image("./a.png", { animation: { opacity: fadeIn(0.3), x: slideIn("x", 100, 0.5) } }),
      image("./b.png", { animation: { opacity: fadeIn(0.3), x: slideIn("x", 100, 0.5) } }),
    ];

    const out = stagger(list, { step: 0.3, channels: ["opacity"] });

    expect(delayOf(out[1].animation?.opacity)).toBe(0.3);
    expect(delayOf(out[1].animation?.x)).toBeUndefined();
  });

  it("leaves elements without an animation alone", () => {
    const still = image("./still.png");
    const out = stagger([still, image("./b.png", { animation: { opacity: fadeIn() } })], 0.5);

    expect(out[0]).toBe(still);
  });

  it("does not mutate the input", () => {
    const original = image("./a.png", { animation: { opacity: fadeIn(0.3) } });
    const before = JSON.stringify(original);
    stagger([original, original], 0.5);
    expect(JSON.stringify(original)).toBe(before);
  });

  it("rejects a step that is not a duration", () => {
    expect(() => stagger([image("./a.png")], "soon" as unknown as number)).toThrow(/not a duration/);
  });

  it("compiles to an expression that starts later", () => {
    const [a, b] = stagger(
      [
        image("./a.png", { animation: { opacity: { from: 0, to: 1, duration: 1, easing: "linear" } } }),
        image("./b.png", { animation: { opacity: { from: 0, to: 1, duration: 1, easing: "linear" } } }),
      ],
      1
    );

    const exprA = buildAnimationExpressions(a, "t").opacity!;
    const exprB = buildAnimationExpressions(b, "t").opacity!;

    // Element b is held at 0 for its first second; a is already ramping.
    expect(exprB).toContain("(t - 1)/1");
    expect(exprA).toContain("(t - 0)/1");
  });
});

describe("addAll({ stagger })", () => {
  it("staggers what it adds", () => {
    const comp = composition()
      .scene({ duration: 3 }, (s) => {
        s.addAll(
          [0, 1, 2].map((i) => image(`./${i}.png`, { animation: { opacity: fadeIn(0.2) } })),
          { stagger: 0.15 }
        );
      })
      .build();

    const delays = comp.scenes[0].elements.map((e) => delayOf(e.animation?.opacity));
    expect(delays).toEqual([undefined, 0.15, 0.3]);
  });

  it("adds elements unchanged when no stagger is given", () => {
    const el = image("./a.png", { animation: { opacity: fadeIn() } });
    const comp = composition()
      .scene({ duration: 1 }, (s) => s.addAll([el]))
      .build();

    expect(comp.scenes[0].elements[0]).toBe(el);
  });
});

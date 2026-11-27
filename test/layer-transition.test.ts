import { describe, test, expect } from "vitest";
import { composition, rect, text } from "../src/builder/index.js";
import { normalizeComposition } from "../src/normalize/index.js";
import {
  resolveLayerTransition,
  layerFadeExpression,
  isIdentityFade,
  mapTransitionType,
} from "../src/pipeline/elements/transition.js";
import { validateComposition } from "../src/validate/index.js";

describe("resolveLayerTransition", () => {
  test("a bare type sets both ends at the 0.5s default", () => {
    expect(resolveLayerTransition("fade")).toEqual({
      in: { type: "fade", duration: 0.5 },
      out: { type: "fade", duration: 0.5 },
      downgraded: [],
    });
  });

  test("in and out are independent", () => {
    const r = resolveLayerTransition({ in: "fade" });
    expect(r?.in).toEqual({ type: "fade", duration: 0.5 });
    expect(r?.out).toBeUndefined();
  });

  test("per-end duration overrides the top-level one", () => {
    const r = resolveLayerTransition({ in: { type: "fade", duration: 1.2 }, out: "fade", duration: 0.4 });
    expect(r?.in?.duration).toBe(1.2);
    expect(r?.out?.duration).toBe(0.4);
  });

  test('"both" copies the other end\'s type', () => {
    const r = resolveLayerTransition({ in: "both", out: "slideLeft" });
    // slideLeft is not implemented, so both ends land on fade — but the point
    // is that `in` took `out`'s type rather than defaulting blind.
    expect(r?.in).toEqual({ type: "fade", duration: 0.5 });
    expect(r?.downgraded.map((d) => d.direction)).toEqual(["in", "out"]);
  });

  test("an unimplemented type is downgraded to fade and reported", () => {
    const r = resolveLayerTransition({ in: "wipeLeft" });
    expect(r?.in).toEqual({ type: "fade", duration: 0.5 });
    expect(r?.downgraded).toEqual([{ direction: "in", from: "wipeLeft", to: "fade" }]);
  });

  test("undefined and zero-length transitions disable the pass", () => {
    expect(resolveLayerTransition(undefined)).toBeUndefined();
    expect(resolveLayerTransition({ in: { type: "fade", duration: 0 } })).toBeUndefined();
  });
});

describe("layerFadeExpression", () => {
  const fade = resolveLayerTransition("fade")!;

  test("a whole-window fade ramps 0 to 1 to 0", () => {
    const expr = layerFadeExpression(fade, 0, 1);
    expect(isIdentityFade(expr)).toBe(false);
    expect(expr).toContain("(T-0)/0.5");
    expect(expr).toContain("(1-T)/0.5");
  });

  test("fade-in only leaves the out half at 1", () => {
    const expr = layerFadeExpression(resolveLayerTransition({ in: "fade" })!, 0, 2);
    expect(expr).toContain("(T-0)/0.5");
    // No out ramp: the second operand of min() is the constant 1. Commas stay
    // unescaped here — the `geq` writer escapes them once.
    expect(expr).toContain("min(max((T-0)/0.5,0),1),1)");
  });

  test("a window shorter than both ramps halves each so they meet", () => {
    // 0.4s window, 0.5s each end -> 0.2s each.
    const expr = layerFadeExpression(fade, 0, 0.4);
    expect(expr).toContain("/0.2");
  });

  test("an element starting later is ramped on its own clock", () => {
    const expr = layerFadeExpression(fade, 3, 4);
    expect(expr).toContain("(T-3)/0.5");
    expect(expr).toContain("(4-T)/0.5");
  });

  test("a zero-length element is a no-op rather than a divide by zero", () => {
    expect(isIdentityFade(layerFadeExpression(fade, 2, 2))).toBe(true);
  });
});

describe("scene transition type mapping", () => {
  test("zoom types map to transitions ffmpeg actually has", () => {
    // `zoomin` and `rectcrop` were not xfade transitions; a scene-level zoom
    // failed at render time.
    expect(mapTransitionType("zoomIn")).toBe("circleopen");
    expect(mapTransitionType("zoomOut")).toBe("circleclose");
  });

  test("unknown names fall back to fade rather than emitting a bogus filter", () => {
    expect(mapTransitionType("nope")).toBe("fade");
  });
});

describe("scene alignment keeps narration where it was authored", () => {
  const build = (align?: "overlap" | "after") =>
    composition({ width: 320, height: 180, fps: 10 })
      .scene({ duration: 2, background: "#000" }, (s) => {
        s.add(rect({ width: 10, height: 10, fill: "#fff" }));
      })
      .scene(
        {
          duration: 2,
          background: "#111",
          transition: { type: "fade", duration: 0.5 },
          ...(align ? { align } : {}),
        },
        (s) => {
          s.add(rect({ width: 10, height: 10, fill: "#fff" }));
        }
      )
      .build();

  test("overlap (default) pulls the second scene earlier", () => {
    const norm = normalizeComposition(build());
    expect(norm.scenes[1].startTime).toBe(1.5);
    expect(norm.duration).toBe(3.5);
  });

  test('"after" places the transition between the scenes and lengthens the composition', () => {
    const norm = normalizeComposition(build("after"));
    // Scene 1 plays 0-2s, the 0.5s transition runs 2-2.5s, scene 2 starts at 2.5.
    expect(norm.scenes[1].startTime).toBe(2.5);
    expect(norm.duration).toBe(4.5);
    expect(norm.scenes[1].align).toBe("after");
  });

  test("elements keep the time they were authored with, relative to their scene", () => {
    const overlap = normalizeComposition(build());
    const after = normalizeComposition(build("after"));
    // Under overlap scene 2 is pulled to 1.5s and its element moves with it.
    expect(overlap.scenes[1].startTime).toBe(1.5);
    // Under "after" nothing before scene 2 moved: scene 1 is untouched at 0-2s.
    expect(after.scenes[0].startTime).toBe(0);
    expect(after.scenes[0].elements[0].startTime).toBe(0);
    // The element sits at its scene's start in both cases — what changes is
    // that "after" never moved the earlier scenes.
    expect(overlap.scenes[0].startTime).toBe(0);
  });
});

describe("validation", () => {
  const base = () =>
    composition({ width: 320, height: 180 })
      .scene({ duration: 2 }, (s) => {
        s.add(rect({ width: 10, height: 10, fill: "#fff" }));
      })
      .build();

  // `validateComposition` throws `KinoValidationError`; it does not return a list.
  const issuesFor = (comp: ReturnType<typeof base>) => {
    try {
      validateComposition(comp);
      return [];
    } catch (err) {
      return (err as { issues?: { path: string; message: string }[] }).issues ?? [];
    }
  };

  test("a valid element transition passes", () => {
    const comp = base();
    (comp.scenes[0].elements![0] as any).transition = { in: "fade", duration: 0.3 };
    expect(issuesFor(comp)).toEqual([]);
  });

  test("an unknown element transition type is rejected", () => {
    const comp = base();
    (comp.scenes[0].elements![0] as any).transition = { in: "fadee" };
    expect(issuesFor(comp).some((i) => i.path.endsWith("transition.in"))).toBe(true);
  });

  test("an element transition with neither end is rejected", () => {
    const comp = base();
    (comp.scenes[0].elements![0] as any).transition = { duration: 0.4 };
    expect(issuesFor(comp).some((i) => i.message.includes("needs `in`, `out` or both"))).toBe(true);
  });

  test("text layers accept a transition too", () => {
    const comp = composition({ width: 320, height: 180 })
      .scene({ duration: 2 }, (s) => {
        s.add(text("hi", { fontSize: 20, transition: { out: "fade" } }));
      })
      .build();
    expect(issuesFor(comp)).toEqual([]);
  });
});

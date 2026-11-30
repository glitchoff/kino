import { describe, test, expect } from "vitest";
import { composition, rect, text } from "../src/builder/index.js";
import { normalizeComposition } from "../src/normalize/index.js";
import {
  resolveLayerTransition,
  layerFadeExpression,
  layerTransitionFilters,
  isIdentityFade,
  mapTransitionType,
  resolveHandover,
  handoverOffset,
  handoverAlpha,
  PAIRABLE_TYPES,
} from "../src/pipeline/elements/transition.js";
import { validateComposition } from "../src/validate/index.js";

describe("resolveLayerTransition", () => {
  test("a bare type sets both ends at the 0.5s default", () => {
    expect(resolveLayerTransition("fade")).toEqual({
      in: { type: "fade", duration: 0.5 },
      out: { type: "fade", duration: 0.5 },
      anchor: "element",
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
    expect(r?.in).toEqual({ type: "slideLeft", duration: 0.5 });
    expect(r?.out).toEqual({ type: "slideLeft", duration: 0.5 });
    expect(r?.downgraded).toEqual([]);
  });

  test("every declared type is implemented, so nothing is downgraded", () => {
    for (const type of [
      "fade", "slideLeft", "slideRight", "slideUp", "slideDown",
      "pushLeft", "pushRight", "pushUp", "pushDown",
      "wipeLeft", "wipeRight", "wipeUp", "wipeDown",
      "zoomIn", "zoomOut", "pageFlip", "pageFlipUp",
    ]) {
      const r = resolveLayerTransition({ in: type as never });
      expect(r?.in?.type, `${type} must keep its own type`).toBe(type);
      expect(r?.downgraded, `${type} must not downgrade`).toEqual([]);
    }
  });

  test("anchor defaults to the element and accepts scene", () => {
    expect(resolveLayerTransition({ in: "fade" })?.anchor).toBe("element");
    expect(resolveLayerTransition({ in: "fade", anchor: "scene" })?.anchor).toBe("scene");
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
    // Eased: the progress is `min(max((T-from)/span,0),1)`, so the ramp
    // boundaries are what the expression has to carry.
    expect(expr).toContain("(T-0.0000)/0.5000");
    expect(expr).toContain("(T-0.5000)/0.5000");
  });

  test("fade-in only leaves the out half at 1", () => {
    const expr = layerFadeExpression(resolveLayerTransition({ in: "fade" })!, 0, 2);
    // No out ramp: the second operand of min() is the constant 1. Commas stay
    // unescaped here — the `geq` writer escapes them once.
    expect(expr).toMatch(/min\(.*,1\)/);
  });

  test("a window shorter than both ramps halves each so they meet", () => {
    // 0.4s window, 0.5s each end -> 0.2s each.
    const expr = layerFadeExpression(fade, 0, 0.4);
    expect(expr).toContain("/0.2000");
  });

  test("an element starting later is ramped on its own clock", () => {
    const expr = layerFadeExpression(fade, 3, 4);
    expect(expr).toContain("(T-3.0000)/0.5000");
    expect(expr).toContain("(T-3.5000)/0.5000");
  });

  test("a zero-length element is a no-op rather than a divide by zero", () => {
    expect(isIdentityFade(layerFadeExpression(fade, 2, 2))).toBe(true);
  });

  test('anchor: "scene" keeps a short element alive to the scene end', () => {
    // The bug this fixes: a 2s element in a 4s scene faded out at 2s, so its
    // "fade out with the scene" finished early and then it vanished.
    const element = layerFadeExpression(resolveLayerTransition({ in: "fade", out: "fade" })!, 0, 2, 0, 4);
    const scene = layerFadeExpression(
      resolveLayerTransition({ in: "fade", out: "fade", anchor: "scene" })!,
      0, 2, 0, 4
    );
    // Element-anchored: the window ends at 2.
    expect(element).toContain("if(lt(T,2.0000)");
    // Scene-anchored: the window runs to the scene's 4.
    expect(scene).toContain("if(lt(T,4.0000)");
  });

  test('anchor: "scene" still never fades in before the element appears', () => {
    const expr = layerFadeExpression(
      resolveLayerTransition({ in: "fade", anchor: "scene" })!,
      1.5, 2, 0, 4
    );
    // The in-ramp starts at the element's start, not the scene's.
    expect(expr).toContain("(T-1.5000)");
  });
});

describe("layerTransitionFilters", () => {
  const geom = (value: unknown, start = 0, end = 2, sceneEnd = 2) =>
    layerTransitionFilters(resolveLayerTransition(value as never)!, start, end, 0, sceneEnd);

  test("a slide moves the layer along one axis and nothing else", () => {
    const x = geom({ in: "slideLeft" });
    expect(x.dx).toBeDefined();
    expect(x.dy).toBeUndefined();
    // `overlay_w` is the layer's own width — usable inside the overlay's `x`.
    expect(x.dx).toContain("overlay_w");

    const y = geom({ in: "slideDown" });
    expect(y.dy).toContain("overlay_h");
    expect(y.dx).toBeUndefined();
  });

  test("the overlay expression uses `t`, never `T`", () => {
    // `T` is the geq time variable; inside `overlay` only `t` exists. Emitting
    // `T` there failed at render time with "Undefined constant or missing '('".
    const f = geom({ in: "slideLeft" });
    expect(f.dx).toContain("t-");
    expect(f.dx).not.toContain("T-");
  });

  test("a wipe is an alpha mask on the layer's own box, not an offset", () => {
    const f = geom({ in: "wipeLeft" });
    expect(f.dx).toBeUndefined();
    expect(f.alpha).toContain("gt(X,");
    expect(f.alpha).toContain("W");
  });

  test("a vertical wipe masks on Y and H", () => {
    const f = geom({ in: "wipeUp" });
    expect(f.alpha).toContain("gt(Y,");
    expect(f.alpha).toContain("H");
  });

  test("zoom opens a circle from the centre", () => {
    const f = geom({ in: "zoomIn" });
    expect(f.alpha).toContain("sqrt(");
    // Centred: distance from W/2 and H/2.
    expect(f.alpha).toContain("(X-W/2)");
    expect(f.alpha).toContain("(Y-H/2)");
  });

  test("a page flip hinges on the bottom-right corner", () => {
    const f = geom({ in: "pageFlip" });
    // The fold's distance is (W-X)+(H-Y): zero at the bottom-right corner,
    // maximal at the top-left, so the reveal grows from that corner.
    expect(f.alpha).toContain("((W-X)+(H-Y))");
    expect(f.alpha).toContain("(W+H)*");
  });

  test("pageFlipUp hinges on the bottom edge", () => {
    const f = geom({ in: "pageFlipUp" });
    // Distance from the bottom edge is H-Y; it is revealed as that shrinks.
    expect(f.alpha).toContain("H-Y");
  });

  test("a page flip shades the layer as it turns away", () => {
    const f = geom({ in: "pageFlip" });
    // r/g/b are multiplied, not just alpha — otherwise it reads as a wipe.
    expect(f.shade).toContain("abs(cos(PI*");
  });

  test("a fade emits no geometry at all", () => {
    const f = geom("fade");
    expect(f.dx).toBeUndefined();
    expect(f.dy).toBeUndefined();
    expect(f.pre).toEqual([]);
  });

  test("an in and an out slide on the same axis combine rather than overwrite", () => {
    const f = geom({ in: "slideLeft", out: "slideRight" });
    // Two offsets summed, each zero outside its own ramp.
    expect(f.dx).toContain(")+(");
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

describe("paired handovers (transitionTo)", () => {
  const hBase = () =>
    composition({ width: 320, height: 180 })
      .scene({ duration: 2 }, (s) => {
        s.add(rect({ width: 10, height: 10, fill: "#fff" }));
      })
      .build();

  const hIssues = (comp: ReturnType<typeof hBase>) => {
    try {
      validateComposition(comp);
      return [];
    } catch (err) {
      return (err as { issues?: { path: string; message: string }[] }).issues ?? [];
    }
  };

  test("the outgoing half runs over the last `duration` of its window", () => {
    const pair = resolveHandover({ id: "b", type: "slideLeft", duration: 0.2 }, 0, 2);
    expect(pair).toBeDefined();
    expect(pair!.outgoing.from).toBeCloseTo(1.8);
    expect(pair!.outgoing.to).toBeCloseTo(2.0);
    // Both halves share the SAME clock — that is what makes it one motion.
    expect(pair!.incoming.from).toBeCloseTo(pair!.outgoing.from);
    expect(pair!.incoming.to).toBeCloseTo(pair!.outgoing.to);
  });

  test("the two halves travel opposite ways by one frame extent", () => {
    const half = { type: "slideLeft" as const, duration: 0.2, from: 1.8, to: 2.0, extent: "W" };
    const out = handoverOffset(half, "out")!;
    const inn = handoverOffset(half, "in")!;
    expect(out).toContain("(W)");
    expect(inn).toContain("(W)");
    // Opposite signs, so the displacements always sum to one extent.
    expect(out).toContain("*-1");
    expect(inn).toContain("*1");
  });

  test("the out end stays opaque; the in end gates on its ramp", () => {
    const half = { type: "slideLeft" as const, duration: 0.2, from: 1.8, to: 2.0, extent: "W" };
    // A slide-out that also faded left a black frame at the meeting point.
    expect(handoverAlpha(half, "out")).not.toMatch(/\(1-/);
    // Without the lower bound the incoming layer sits at a full-width offset
    // from the start of its window instead of arriving with its ramp.
    expect(handoverAlpha(half, "in")).toContain("lt(t,1.8000)");
  });

  test("only slides can pair", () => {
    expect(resolveHandover({ id: "b", type: "pageFlip", duration: 0.2 }, 0, 2)).toBeUndefined();
    expect(PAIRABLE_TYPES.has("slideUp")).toBe(true);
    expect(PAIRABLE_TYPES.has("wipeLeft")).toBe(false);
  });

  test("the element id survives normalisation", () => {
    const comp = composition({ width: 320, height: 180 })
      .scene({ duration: 3 }, (s) => {
        s.image("a.png", { id: "shot1", duration: 2, transitionTo: { id: "shot2", type: "slideLeft" } } as never);
        s.image("b.png", { id: "shot2", startAt: 1.8 } as never);
      })
      .build();
    const norm: any = normalizeComposition(comp as never);
    // Dropping `id` here made every handover fail its lookup by name.
    expect(norm.scenes[0].elements[0].id).toBe("shot1");
    expect(norm.scenes[0].elements[1].id).toBe("shot2");
    expect(norm.scenes[0].elements[0].transitionTo).toBeDefined();
  });

  test("validation rejects a non-slide type and a missing id", () => {
    const comp = hBase();
    (comp.scenes[0].elements![0] as any).transitionTo = { id: "x", type: "fade" };
    expect(hIssues(comp).some((i) => i.path.endsWith("transitionTo.type"))).toBe(true);

    const comp2 = hBase();
    (comp2.scenes[0].elements![0] as any).transitionTo = { type: "slideLeft" };
    expect(hIssues(comp2).some((i) => i.path.endsWith("transitionTo.id"))).toBe(true);
  });

  test("a valid handover validates clean", () => {
    const comp = hBase();
    (comp.scenes[0].elements![0] as any).transitionTo = { id: "b", type: "slideLeft", duration: 0.2 };
    expect(hIssues(comp)).toEqual([]);
  });
});

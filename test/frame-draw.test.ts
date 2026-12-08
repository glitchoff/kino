import { describe, test, expect } from "vitest";
import { FrameDraw } from "../src/pipeline/frame-draw.js";
import { composition } from "../src/builder/index.js";
import { normalizeComposition } from "../src/normalize/index.js";

/** A canvas stand-in that records the transforms and text draws. */
function mockCtx() {
  const calls: { scale?: [number, number]; rotate?: number; fillText: [string, number, number][] } = {
    fillText: [],
  };
  const ctx: any = {
    save() {},
    restore() {},
    fillRect() {},
    beginPath() {},
    ellipse() {},
    stroke() {},
    fill() {},
    measureText(s: string) {
      return { width: s.length * 10 };
    },
    fillText(text: string, x: number, y: number) {
      calls.fillText.push([text, x, y]);
    },
    translate() {},
    rotate(r: number) {
      calls.rotate = r;
    },
    scale(x: number, y: number) {
      calls.scale = [x, y];
    },
  };
  return { ctx, calls };
}

function frameFor(element: Record<string, unknown>) {
  const comp = composition({ width: 720, height: 1280, fps: 30 })
    .scene({ duration: 4, background: "#f5efdd" }, (s) => {
      s.addAll([element] as never);
    })
    .build();
  const norm = normalizeComposition(comp);
  return new FrameDraw(norm, {
    loadImage: async () => ({}),
    fontAliasFor: () => "test",
  });
}

describe("frame engine animation sampling", () => {
  test("keyframed x actually moves the glyph (multi-segment sampling)", async () => {
    const draw = frameFor({
      type: "text",
      content: "a",
      x: 10,
      y: 10,
      fontSize: 40,
      animation: {
        x: {
          keyframes: [
            { at: 0, value: 0 },
            { at: 1, value: 100, easing: "linear" },
          ],
        },
      },
    });
    const { ctx, calls } = mockCtx();
    await draw.draw(ctx, 0.5);
    expect(calls.fillText[0]?.[1]).toBeCloseTo(60);
  });

  test("shape rotate animation turns the shape around its centre", async () => {
    const draw = frameFor({
      type: "shape",
      shape: "ellipse",
      x: 100,
      y: 100,
      width: 200,
      height: 120,
      fill: "transparent",
      stroke: "#999999",
      strokeWidth: 3,
      animation: { rotate: { from: 0, to: -35, duration: 1, easing: "linear" } },
    });
    const { ctx, calls } = mockCtx();
    await draw.draw(ctx, 0.5);
    expect(calls.rotate).toBeCloseTo((-17.5 * Math.PI) / 180);
  });

  test("text scale animation scales the glyphs, not just the box", async () => {
    const draw = frameFor({
      type: "text",
      content: "a",
      x: 100,
      y: 100,
      fontSize: 40,
      animation: { scale: { from: 0, to: 1, duration: 1, easing: "linear" } },
    });
    const { ctx, calls } = mockCtx();
    await draw.draw(ctx, 0.5);
    expect(calls.scale).toEqual([0.5, 0.5]);
    // Transform is around the box centre, so the draw origin is unchanged.
    expect(calls.fillText[0]?.[1]).toBe(100);
  });
});

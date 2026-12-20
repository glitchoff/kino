import { describe, test, expect } from "vitest";
import { FrameDraw } from "../src/pipeline/frame-draw.js";
import { composition } from "../src/builder/index.js";
import { normalizeComposition } from "../src/normalize/index.js";

/** A canvas stand-in that records the transforms and text draws. */
function mockCtx() {
  const calls: { scale?: [number, number]; rotate?: number; fillText: [string, number, number][]; ellipse: number[][]; drawImage: unknown[][] } = {
    fillText: [],
    ellipse: [],
    drawImage: [],
  };
  const ctx: any = {
    save() {},
    restore() {},
    drawImage(...a: unknown[]) { (calls as any).drawImage.push(a); },
    fillRect() {},
    rect() {},
    clip() {},
    beginPath() {},
    ellipse(...a: number[]) { calls.ellipse.push(a); },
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

  test("transitionTo slideLeft hands over with one shared clock", async () => {
    const comp = composition({ width: 720, height: 1280, fps: 30 })
      .scene({ duration: 4, background: "#f5efdd" }, (s) => {
        s.addAll([
          { type: "text", content: "a", id: "shot1", x: 10, y: 10, fontSize: 40, transitionTo: { id: "shot2", type: "slideLeft", duration: 1 } },
          { type: "text", content: "b", id: "shot2", x: 20, y: 10, fontSize: 40, startAt: 3 },
        ] as never);
      })
      .build();
    const draw = new FrameDraw(normalizeComposition(comp), {
      loadImage: async () => ({}),
      fontAliasFor: () => "test",
    });
    const { ctx, calls } = mockCtx();
    // Before the handover: incoming hidden, outgoing at rest.
    await draw.draw(ctx, 2.5);
    expect(calls.fillText.map((c) => c[0])).toEqual(["a"]);
    expect(calls.fillText[0]?.[1]).toBe(10);
    // Mid-handover (t=3.5, p=0.5, easeOut quad eased=0.75):
    // out = -720*0.75 = -540 -> x=-530; in = +720*0.25 = +180 -> x=200.
    calls.fillText.length = 0;
    await draw.draw(ctx, 3.5);
    expect(calls.fillText.map((c) => c[0])).toEqual(["a", "b"]);
    expect(calls.fillText[0]?.[1]).toBeCloseTo(-530);
    expect(calls.fillText[1]?.[1]).toBeCloseTo(200);
  });

  test("transitionTo pageFlip squeezes both halves about the shared edge", async () => {
    const comp = composition({ width: 720, height: 1280, fps: 30 })
      .scene({ duration: 4, background: "#f5efdd" }, (s) => {
        s.addAll([
          { type: "shape", shape: "ellipse", id: "shot1", x: 100, y: 100, width: 200, height: 120, fill: "#111111", transitionTo: { id: "shot2", type: "pageFlip", duration: 1 } },
          { type: "shape", shape: "ellipse", id: "shot2", x: 120, y: 100, width: 200, height: 120, fill: "#222222", startAt: 3 },
        ] as never);
      })
      .build();
    const draw = new FrameDraw(normalizeComposition(comp), {
      loadImage: async () => ({}),
      fontAliasFor: () => "test",
    });
    const { ctx, calls } = mockCtx();
    // Before the handover: full-width outgoing, incoming hidden.
    await draw.draw(ctx, 2.5);
    expect(calls.ellipse.length).toBe(1);
    expect(calls.ellipse[0]?.[2]).toBeCloseTo(100);
    // Mid-flip (t=3.5, p=0.5): both at cos/sin(45deg)=0.7071 of full width.
    // Outgoing hinges on its right edge: centre x = 100+200-70.71 = 229.29.
    // Incoming hinges on its left edge: centre x = 120+70.71 = 190.71.
    calls.ellipse.length = 0;
    await draw.draw(ctx, 3.5);
    expect(calls.ellipse.length).toBe(2);
    expect(calls.ellipse[0]?.[2]).toBeCloseTo(70.71, 1);
    expect(calls.ellipse[0]?.[0]).toBeCloseTo(229.29, 1);
    expect(calls.ellipse[1]?.[2]).toBeCloseTo(70.71, 1);
    expect(calls.ellipse[1]?.[0]).toBeCloseTo(190.71, 1);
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

  test("video element draws the still at trimStart + local*speed", async () => {
    const seen: [string, number][] = [];
    const comp = composition({ width: 160, height: 90, fps: 30 })
      .scene({ duration: 4, background: "#000000" }, (s) => {
        s.video("clip.mp4", { x: 0, y: 0, width: 160, height: 90, startAt: 1, trimStart: 2, speed: 2 });
      })
      .build();
    const draw = new FrameDraw(normalizeComposition(comp), {
      loadImage: async () => ({}),
      loadVideoFrame: async (src: string, t: number) => {
        seen.push([src, t]);
        return { width: 160, height: 90, videoWidth: 160, videoHeight: 90 };
      },
      fontAliasFor: () => "test",
    });
    const { ctx, calls } = mockCtx();
    await draw.draw(ctx, 2); // local=1 -> srcT = 2 + 1*2 = 4
    expect(seen).toEqual([["clip.mp4", 4]]);
    expect(calls.drawImage.length).toBe(1);
  });

  test("video element without a loader throws the platform error", async () => {
    const comp = composition({ width: 160, height: 90, fps: 30 })
      .scene({ duration: 1, background: "#000000" }, (s) => {
        s.video("clip.mp4", { x: 0, y: 0, width: 160, height: 90 });
      })
      .build();
    const draw = new FrameDraw(normalizeComposition(comp), {
      loadImage: async () => ({}),
      fontAliasFor: () => "test",
    });
    const { ctx } = mockCtx();
    await expect(draw.draw(ctx, 0)).rejects.toThrow(/no video frame loader/);
  });

  test("yt: video element reaches the platform loader as-is (renderers reject yt: before drawing)", async () => {
    const seen: string[] = [];
    const comp = composition({ width: 160, height: 90, fps: 30 })
      .scene({ duration: 1, background: "#000000" }, (s) => {
        s.video("yt:https://example.com/watch?v=x", { x: 0, y: 0, width: 160, height: 90 });
      })
      .build();
    const draw = new FrameDraw(normalizeComposition(comp), {
      loadImage: async () => ({}),
      loadVideoFrame: async (src: string) => {
        seen.push(src);
        return { width: 160, height: 90, videoWidth: 160, videoHeight: 90 };
      },
      fontAliasFor: () => "test",
    });
    const { ctx } = mockCtx();
    await draw.draw(ctx, 0);
    expect(seen).toEqual(["yt:https://example.com/watch?v=x"]);
  });

  test("video background draws the still at scene-local time", async () => {
    const seen: [string, number][] = [];
    const comp = composition({ width: 160, height: 90, fps: 30 })
      .scene({ duration: 4, background: { type: "video", src: "bg.mp4" } }, (s) => {
        s.text("hi", { x: 0, y: 0 });
      })
      .build();
    const draw = new FrameDraw(normalizeComposition(comp), {
      loadImage: async () => ({}),
      loadVideoFrame: async (src: string, t: number) => {
        seen.push([src, t]);
        return { width: 160, height: 90, videoWidth: 160, videoHeight: 90 };
      },
      fontAliasFor: () => "test",
    });
    const { ctx, calls } = mockCtx();
    await draw.draw(ctx, 1.5);
    expect(seen).toEqual([["bg.mp4", 1.5]]);
    expect(calls.drawImage.length).toBeGreaterThanOrEqual(1);
  });

  test("browser fallback: no loader injected, a document builds the seeked-video loader", async () => {
    const listeners: Record<string, Array<() => void>> = {};
    const fakeVideo: any = {
      muted: false, playsInline: false, preload: "", src: "",
      currentTime: 0, videoWidth: 160, videoHeight: 90, width: 160, height: 90,
      onloadeddata: null, onerror: null,
      addEventListener(type: string, fn: () => void) { (listeners[type] ??= []).push(fn); },
      removeEventListener(type: string, fn: () => void) {
        listeners[type] = (listeners[type] ?? []).filter((f) => f !== fn);
      },
    };
    Object.defineProperty(fakeVideo, "src", {
      get() { return this._src; },
      set(v: string) {
        this._src = v;
        queueMicrotask(() => this.onloadeddata?.());
      },
    });
    Object.defineProperty(fakeVideo, "currentTime", {
      get() { return this._t ?? 0; },
      set(v: number) {
        this._t = v;
        queueMicrotask(() => [...(listeners["seeked"] ?? [])].forEach((f) => f()));
      },
    });
    const fakeDoc = { createElement: () => fakeVideo };
    (globalThis as any).document = fakeDoc;
    try {
      const comp = composition({ width: 160, height: 90, fps: 30 })
        .scene({ duration: 2, background: "#000000" }, (s) => {
          s.video("clip.mp4", { x: 0, y: 0, width: 160, height: 90 });
        })
        .build();
      const draw = new FrameDraw(normalizeComposition(comp), {
        loadImage: async () => ({}),
        fontAliasFor: () => "test",
      });
      const { ctx, calls } = mockCtx();
      await draw.draw(ctx, 0.5);
      expect(fakeVideo._src).toBe("clip.mp4");
      expect(fakeVideo._t).toBeCloseTo(0.5);
      expect(calls.drawImage.length).toBe(1);
    } finally {
      delete (globalThis as any).document;
    }
  });
});
import { Canvas } from "skia-canvas";

describe("frame engine masks", () => {
  test("polygon mask hides pixels outside polygon", async () => {
    const comp = composition({ width: 100, height: 100, fps: 30 })
      .scene({ duration: 1, background: "#000000" }, (s) => {
        s.add({
          type: "shape",
          shape: "rect",
          x: 0,
          y: 0,
          width: 100,
          height: 100,
          fill: "#ff0000",
          mask: {
            shape: "polygon",
            points: [[0,0],[0.5,0],[0.5,1],[0,1]],
          },
        } as any);
      })
      .build();

    const draw = new FrameDraw(normalizeComposition(comp), {
      loadImage: async () => ({ width: 100, height: 100 }),
      fontAliasFor: () => "test",
    });
    const canvas = new Canvas(100, 100);
    const ctx = canvas.getContext("2d");
    await draw.draw(ctx as any, 0);
    const data = ctx.getImageData(0, 0, 100, 100).data;
    // left side should be red
    const left = (50 * 100 + 10) * 4;
    expect(data[left]).toBeGreaterThan(200);
    expect(data[left + 1]).toBeLessThan(50);
    expect(data[left + 3]).toBeGreaterThan(200);
    // right side should be masked out (background shows through)
    const right = (50 * 100 + 90) * 4;
    expect(data[right]).toBeLessThan(20);
    expect(data[right + 3]).toBeGreaterThan(200);
  });

  test("linear mask with invert keeps opposite side", async () => {
    const comp = composition({ width: 100, height: 100, fps: 30 })
      .scene({ duration: 1, background: "#000000" }, (s) => {
        s.add({
          type: "shape",
          shape: "rect",
          x: 0,
          y: 0,
          width: 100,
          height: 100,
          fill: "#00ff00",
          mask: { shape: "linear", direction: "down", invert: true },
        } as any);
      })
      .build();
    const draw = new FrameDraw(normalizeComposition(comp), {
      loadImage: async () => ({ width: 100, height: 100 }),
      fontAliasFor: () => "test",
    });
    const canvas = new Canvas(100, 100);
    const ctx = canvas.getContext("2d");
    await draw.draw(ctx as any, 0);
    const data = ctx.getImageData(0, 0, 100, 100).data;
    const top = (5 * 100 + 50) * 4;
    const bottom = (95 * 100 + 50) * 4;
    expect(data[top + 1]).toBeGreaterThan(data[bottom + 1]); // inverted: top more visible
  });
});



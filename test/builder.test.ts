import { describe, expect, it } from "vitest";
import { compile } from "../src/pipeline/index.js";
import {
  animate,
  composition,
  defineComposition,
  fadeIn,
  html,
  image,
  popIn,
  text,
  textBehindElements,
  toComposition,
  video,
  withDefaults,
  SceneBuilder,
} from "../src/builder/index.js";

describe("builder: textBehind", () => {
  it("layers photo, text, then the removeBg foreground in that order", () => {
    const els = textBehindElements({ photo: "./me.jpg", lines: ["GYM", "DAY"] });
    expect(els.map((e) => e.type)).toEqual(["image", "text", "text", "image"]);
    const [bg, , , fg] = els as any[];
    expect(bg.src).toBe("./me.jpg");
    expect(bg.removeBg).toBeUndefined();
    expect(fg.src).toBe("./me.jpg");
    expect(fg.removeBg).toBe("birefnet-lite");
    // The matte must register exactly over the photo: same box, same position.
    expect({ x: fg.x, y: fg.y, width: fg.width, height: fg.height, fit: fg.fit })
      .toEqual({ x: bg.x, y: bg.y, width: bg.width, height: bg.height, fit: bg.fit });
  });

  it("uses a supplied cutout instead of running background removal", () => {
    const els = textBehindElements({ photo: "./me.jpg", lines: "HELLO", cutout: "./me_cutout.png" });
    const fg = els[els.length - 1] as any;
    expect(fg.src).toBe("./me_cutout.png");
    expect(fg.removeBg).toBeUndefined();
  });

  it("spaces lines from `top` and forwards engine and timing", () => {
    const els = textBehindElements({
      photo: "./me.jpg", lines: ["A", "B", "C"], engine: "u2net",
      fontSize: 100, top: 200, duration: 4, startAt: 1,
    }) as any[];
    expect(els[1].y).toBe(200);
    expect(els[2].y).toBe(330);
    expect(els[3].y).toBe(460);
    expect(els[4].removeBg).toBe("u2net");
    for (const el of els) { expect(el.startAt).toBe(1); expect(el.duration).toBe(4); }
  });

  it("adds the effect through the scene builder", () => {
    const comp = composition({ width: 1080, height: 1440 })
      .scene({ duration: 3 }, (s) =>
        s.textBehind({ photo: "./me.jpg", lines: ["GYM", "DAY"], cutout: "./c.png" }),
      )
      .build();
    expect(comp.scenes[0].elements?.map((e) => e.type)).toEqual(["image", "text", "text", "image"]);
  });

  it("shrinks the font so a long line fits the frame width", () => {
    const els = textBehindElements({
      photo: "./me.jpg", lines: ["BEGINNING"], fontSize: 300, width: 1080, height: 1440,
    }) as any[];
    expect(els[1].fontSize).toBeLessThan(300);
    const unfit = textBehindElements({
      photo: "./me.jpg", lines: ["BEGINNING"], fontSize: 300, width: 1080, fitText: false,
    }) as any[];
    expect(unfit[1].fontSize).toBe(300);
  });

  it("steps lines below a percentage `top` instead of stacking them", () => {
    const els = textBehindElements({
      photo: "./me.jpg", lines: ["A", "B"], top: "45%", height: 1440, fontSize: 100,
    }) as any[];
    expect(els[1].y).toBe(648);
    expect(els[2].y).toBe(648 + 130);
  });

  it("rejects an empty line list", () => {
    expect(() => textBehindElements({ photo: "./me.jpg", lines: [] })).toThrow(/at least one line/);
  });
});

describe("builder: composition", () => {
  it("builds a minimal composition", () => {
    const comp = composition({ width: 1080, height: 1920, fps: 30 })
      .scene({ duration: 5, background: "#0f172a" })
      .build();

    expect(comp).toEqual({
      width: 1080,
      height: 1920,
      fps: 30,
      scenes: [{ duration: 5, background: "#0f172a", elements: [] }],
    });
  });

  it("omits unset composition options", () => {
    const comp = composition().scene({ duration: 1 }).build();
    expect(Object.keys(comp)).toEqual(["scenes"]);
  });

  it("adds elements through the scene callback", () => {
    const comp = composition()
      .scene({ duration: 4 }, (s) => {
        s.text("Hello", { fontSize: 64, color: "#fff", x: "center", y: "center" });
        s.image("https://example.com/a.jpg", { width: 200 });
      })
      .build();

    expect(comp.scenes[0].elements).toEqual([
      {
        type: "text",
        content: "Hello",
        fontSize: 64,
        fontColor: "#fff",
        x: "center",
        y: "center",
      },
      { type: "image", src: "https://example.com/a.jpg", width: 200 },
    ]);
  });

  it("keeps elements added via addAll in order", () => {
    const cards = [text("A"), text("B"), text("C")];
    const comp = composition()
      .scene({ duration: 3 }, (s) => s.addAll(cards))
      .build();

    expect(comp.scenes[0].elements?.map((e) => (e as { content: string }).content)).toEqual([
      "A",
      "B",
      "C",
    ]);
  });

  it("expands a transition string to a default duration", () => {
    const comp = composition().scene({ duration: 5, transition: "fade" }).build();
    expect(comp.scenes[0].transition).toEqual({ type: "fade", duration: 0.5 });
  });

  it("keeps an explicit transition object", () => {
    const comp = composition()
      .scene({ duration: 5, transition: { type: "slideLeft", duration: 0.8 } })
      .build();
    expect(comp.scenes[0].transition).toEqual({ type: "slideLeft", duration: 0.8 });
  });

  it("supports audio, templates and prebuilt scenes", () => {
    const comp = composition({ templates: [] })
      .addScene({ duration: 1 })
      .addScenes([{ duration: 2 }, { duration: 3 }])
      .audio({ src: "https://example.com/bed.mp3", volume: 0.5 })
      .template({ id: "hero", type: "text", props: { fontSize: 120 } })
      .build();

    expect(comp.scenes).toHaveLength(3);
    expect(comp.audio).toEqual({ src: "https://example.com/bed.mp3", volume: 0.5 });
    expect(comp.templates).toEqual([{ id: "hero", type: "text", props: { fontSize: 120 } }]);
  });

  it("does not mutate the templates array passed in options", () => {
    const templates = [{ id: "a", type: "text" as const, props: {} }];
    const builder = composition({ templates });
    builder.template({ id: "b", type: "text", props: {} });
    expect(templates).toHaveLength(1);
  });
});

describe("builder: element factories", () => {
  it("maps builder aliases onto composition fields", () => {
    expect(text("x", { color: "#abc", align: "left", fontSize: 20 })).toEqual({
      type: "text",
      content: "x",
      fontColor: "#abc",
      textAlign: "left",
      fontSize: 20,
    });
  });

  it("omits undefined options instead of writing them", () => {
    const el = text("x", { fontSize: undefined, color: undefined });
    expect(Object.keys(el)).toEqual(["type", "content"]);
  });

  it("builds video and html elements", () => {
    expect(video("https://example.com/v.mp4", { loop: true, trimStart: 2 })).toEqual({
      type: "video",
      src: "https://example.com/v.mp4",
      loop: true,
      trimStart: 2,
    });

    expect(html("<b>hi</b>", { width: 400, height: 200, css: "b{}" })).toEqual({
      type: "html",
      html: "<b>hi</b>",
      width: 400,
      height: 200,
      css: "b{}",
    });
  });

  it("passes shared element options through", () => {
    const el = image("a.jpg", { startAt: 2, duration: 3, zIndex: 5, animation: { opacity: fadeIn(0.4) } });
    expect(el).toMatchObject({ startAt: 2, duration: 3, zIndex: 5 });
    expect(el.animation?.opacity).toEqual({ from: 0, to: 1, duration: 0.4, easing: "easeOut" });
  });
});

describe("builder: animation helpers", () => {
  it("produces the documented shapes", () => {
    expect(animate({ from: 0, to: 10, duration: 1 })).toEqual({ from: 0, to: 10, duration: 1 });
    expect(fadeIn()).toEqual({ from: 0, to: 1, duration: 0.5, easing: "easeOut" });
    expect(popIn()).toEqual({ from: 0.8, to: 1, duration: 0.4, easing: "easeOut" });
  });
});

describe("builder: helpers", () => {
  it("defineComposition is identity", () => {
    const comp = { scenes: [{ duration: 1 }] };
    expect(defineComposition(comp)).toBe(comp);
  });

  it("toComposition builds a builder and passes objects through", () => {
    const builder = composition().scene({ duration: 1 });
    expect(toComposition(builder)).toEqual({ scenes: [{ duration: 1, elements: [] }] });

    const plain = { scenes: [{ duration: 2 }] };
    expect(toComposition(plain)).toBe(plain);
  });
});

describe("builder: JSON equivalence", () => {
  it("emits the same object a hand-written JSON composition would", () => {
    const json = {
      width: 1080,
      height: 1920,
      fps: 30,
      scenes: [
        {
          duration: 5,
          background: "#0f172a",
          elements: [
            { type: "text", content: "Hi", fontSize: 64, fontColor: "#fff", x: "center" },
            { type: "image", src: "a.jpg", width: 300 },
          ],
        },
      ],
    } as const;

    const built = composition({ width: 1080, height: 1920, fps: 30 })
      .scene({ duration: 5, background: "#0f172a" }, (s) =>
        s.text("Hi", { fontSize: 64, color: "#fff", x: "center" }).image("a.jpg", { width: 300 })
      )
      .build();

    expect(built).toEqual(json);
    // Must survive a JSON round trip unchanged — it is a plain data object.
    expect(JSON.parse(JSON.stringify(built))).toEqual(json);
  });
});

describe("builder: reusable components", () => {
  it("withDefaults applies defaults to text", () => {
    const Title = withDefaults(text, { fontSize: 84, color: "#ffffff", x: "center", y: "center" });
    expect(Title("Hello")).toEqual({
      type: "text",
      content: "Hello",
      fontSize: 84,
      fontColor: "#ffffff",
      x: "center",
      y: "center",
    });
  });

  it("withDefaults lets per-call options win", () => {
    const Title = withDefaults(text, { fontSize: 84, color: "#ffffff" });
    const red = Title("Hello", { color: "#ff0000" });
    expect(red).toMatchObject({ fontSize: 84, fontColor: "#ff0000" });
  });

  it("withDefaults works for image, video and html", () => {
    const Thumb = withDefaults(image, { width: 320, fit: "cover" as const });
    expect(Thumb("a.jpg")).toMatchObject({ type: "image", src: "a.jpg", width: 320, fit: "cover" });
    expect(Thumb("a.jpg", { width: 640 })).toMatchObject({ width: 640, fit: "cover" });

    const Clip = withDefaults(video, { loop: true, volume: 0.5 });
    expect(Clip("v.mp4")).toMatchObject({ type: "video", loop: true, volume: 0.5 });

    const Card = withDefaults(html, { width: 400, height: 200, css: "color:red" });
    expect(Card("<b>hi</b>")).toMatchObject({ type: "html", width: 400, height: 200, css: "color:red" });
  });

  it("does not mutate the defaults between calls", () => {
    const Title = withDefaults(text, { fontSize: 84 });
    Title("A", { fontSize: 10 });
    expect(Title("B")).toMatchObject({ fontSize: 84 });
  });

  it("derived factories compose into scenes", () => {
    const Title = withDefaults(text, { fontSize: 84, color: "#ffffff", x: "center", y: "center" });
    const comp = composition({ width: 1080, height: 1920 })
      .scene({ duration: 3 }, (s) => s.add(Title("Intro")))
      .scene({ duration: 3 }, (s) => s.add(Title("Outro", { fontSize: 48 })))
      .build();

    expect(comp.scenes).toHaveLength(2);
    expect(comp.scenes[0].elements?.[0]).toMatchObject({ content: "Intro", fontSize: 84 });
    expect(comp.scenes[1].elements?.[0]).toMatchObject({ content: "Outro", fontSize: 48 });
  });

  it("scene() accepts a pre-built scene object", () => {
    const lowerThird = new SceneBuilder({ duration: 3 })
      .text("Alice", { x: 60, y: "bottom-80", fontSize: 36 })
      .text("KINO", { x: 60, y: "bottom-40", fontSize: 24 });

    const comp = composition({ width: 1080, height: 1920 })
      .scene(lowerThird.build())
      .scene(lowerThird.build())
      .build();

    expect(comp.scenes).toHaveLength(2);
    expect(comp.scenes[0].elements).toHaveLength(2);
    expect(comp.scenes[0]).toEqual(comp.scenes[1]);
  });

  it("scene() accepts a SceneBuilder directly", () => {
    const comp = composition()
      .scene(new SceneBuilder({ duration: 2 }).text("Hi"))
      .build();

    expect(comp.scenes).toEqual([{ duration: 2, elements: [{ type: "text", content: "Hi" }] }]);
  });

  it("a reused component still compiles to a filtergraph", () => {
    const Title = withDefaults(text, { fontSize: 84, color: "#ffffff", x: "center", y: "center" });
    const lowerThird = new SceneBuilder({ duration: 2 }).add(Title("Reused"));
    const comp = composition({ width: 640, height: 360 })
      .scene(lowerThird.build())
      .scene(lowerThird.build())
      .build();

    const { filtergraph } = compile(comp, { output: "reuse.mp4" });
    expect(filtergraph.match(/drawtext/g)).toHaveLength(2);
  });
});

describe("builder: popOver", () => {
  it("adds base, cutout, and reveal layers", () => {
    const comp = composition({ width: 720, height: 1280 })
      .scene({ id: "s", duration: 2 }, (s) => {
        s.popOver({
          base: "a.jpg",
          over: "b.jpg",
          x: 0,
          y: 0,
          width: 720,
          height: 1280,
          fit: "cover",
          direction: "left",
          duration: 0.25,
          at: 0.4,
          removeBg: "u2net",
        });
      })
      .build();

    const els = comp.scenes[0].elements ?? [];
    expect(els).toHaveLength(3);
    expect(els[0]).toMatchObject({ type: "image", src: "a.jpg", duration: 0.65 });
    expect(els[1]).toMatchObject({ type: "image", src: "b.jpg", startAt: 0.4, duration: 0.25, removeBg: "u2net" });
    expect((els[1] as any).animation?.x).toMatchObject({ from: -720, to: 0, duration: 0.25, easing: "easeOut" });
    expect(els[2]).toMatchObject({ type: "image", src: "b.jpg", startAt: 0.65 });
  });
});

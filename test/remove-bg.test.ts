import { describe, expect, it } from "vitest";
import { normalizeRemoveBg, normalizeRemoveBgConfig, bgExecutionProviders, BG_ENGINES } from "../src/pipeline/remove-bg.js";
import { image } from "../src/builder/index.js";
import { normalizeComposition } from "../src/normalize/index.js";

describe("removeBg", () => {
  it("normalizes engine aliases", () => {
    expect(normalizeRemoveBg(true)).toBe("u2net");
    expect(normalizeRemoveBg("u2net")).toBe("u2net");
    expect(normalizeRemoveBg("silueta")).toBe("silueta");
    expect(normalizeRemoveBg("birefnet-lite")).toBe("birefnet-lite");
    expect(normalizeRemoveBg("birefnet")).toBe("birefnet-lite");
    expect(normalizeRemoveBg({ engine: "silueta" })).toBe("silueta");
    expect(normalizeRemoveBg(undefined)).toBeUndefined();
    expect(normalizeRemoveBg(false)).toBeUndefined();
  });

  it("throws on unknown engine", () => {
    expect(() => normalizeRemoveBg("nope" as any)).toThrow(/unknown engine/);
  });

  it("exposes the 3 shipped engines", () => {
    expect(Object.keys(BG_ENGINES).sort()).toEqual(["birefnet-lite", "silueta", "u2net"]);
    expect(BG_ENGINES.u2net.normalize).toBe("clip");
    expect(BG_ENGINES["birefnet-lite"].normalize).toBe("sigmoid");
  });

  it("execution providers: auto/cuda prefer CUDA with CPU fallback, cpu is CPU-only", () => {
    const saved = process.env.KINO_BG_DEVICE;
    delete process.env.KINO_BG_DEVICE;
    try {
      expect(bgExecutionProviders()).toEqual(["cuda", "cpu"]);
      expect(bgExecutionProviders("auto")).toEqual(["cuda", "cpu"]);
      expect(bgExecutionProviders("cuda")).toEqual(["cuda", "cpu"]);
      expect(bgExecutionProviders("cpu")).toEqual(["cpu"]);
      process.env.KINO_BG_DEVICE = "cpu";
      expect(bgExecutionProviders()).toEqual(["cpu"]);
      expect(bgExecutionProviders("cuda")).toEqual(["cuda", "cpu"]); // explicit option wins over env
    } finally {
      if (saved === undefined) delete process.env.KINO_BG_DEVICE;
      else process.env.KINO_BG_DEVICE = saved;
    }
  });

  it("normalizes a config with a device, and rejects unknown devices", () => {
    expect(normalizeRemoveBgConfig({ engine: "birefnet-lite", device: "cuda" }))
      .toEqual({ engine: "birefnet-lite", device: "cuda" });
    expect(normalizeRemoveBgConfig("silueta")).toEqual({ engine: "silueta" });
    expect(normalizeRemoveBgConfig(undefined)).toBeUndefined();
    expect(() => normalizeRemoveBgConfig({ engine: "u2net", device: "gpu" as any })).toThrow(/unknown device/);
  });

  it("builder + normalize carry removeBg and preserveAlpha", () => {
    const comp = {
      width: 100,
      height: 100,
      fps: 30,
      scenes: [{ duration: 1, elements: [image("./photo.jpg", { removeBg: "silueta" })] }],
    };
    const norm = normalizeComposition(comp as any);
    const el = norm.scenes[0].elements[0] as any;
    expect(el.removeBg).toBe("silueta");
    expect(el.preserveAlpha).toBe(true);
  });
});

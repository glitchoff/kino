import { describe, expect, it } from "vitest";
import {
  atempoChain,
  assertSpeed,
  retimedDuration,
  setptsExpr,
  speedFor,
  TIME_STRETCH_CONTRACT,
} from "../src/pipeline/speed.js";

/**
 * `atempo` only accepts 0.5-2.0 per instance, so anything outside that range is
 * a chain. Getting this wrong does not error — it renders at the wrong speed,
 * which is the kind of bug that ships.
 */
describe("atempoChain", () => {
  it("is empty at 1x", () => {
    expect(atempoChain(1)).toEqual([]);
  });

  it("uses one stage inside the accepted range", () => {
    expect(atempoChain(1.5)).toEqual(["atempo=1.5"]);
    expect(atempoChain(0.75)).toEqual(["atempo=0.75"]);
  });

  it("accepts the boundaries in one stage", () => {
    expect(atempoChain(2)).toEqual(["atempo=2"]);
    expect(atempoChain(0.5)).toEqual(["atempo=0.5"]);
  });

  it("chains for 4x, and the product is 4", () => {
    const chain = atempoChain(4);
    expect(chain.length).toBe(2);
    const product = chain.reduce((p, c) => p * Number(c.split("=")[1]), 1);
    expect(product).toBeCloseTo(4, 5);
  });

  it("chains for 0.25x, and the product is 0.25", () => {
    const chain = atempoChain(0.25);
    const product = chain.reduce((p, c) => p * Number(c.split("=")[1]), 1);
    expect(product).toBeCloseTo(0.25, 5);
  });

  it("chains for an awkward factor like 3.7", () => {
    const chain = atempoChain(3.7);
    const product = chain.reduce((p, c) => p * Number(c.split("=")[1]), 1);
    expect(product).toBeCloseTo(3.7, 4);
  });

  it("every stage is within atempo's accepted range", () => {
    for (const speed of [0.1, 0.3, 1, 1.7, 2.5, 6, 12]) {
      for (const stage of atempoChain(speed)) {
        const v = Number(stage.split("=")[1]);
        expect(v).toBeGreaterThanOrEqual(0.5);
        expect(v).toBeLessThanOrEqual(2);
      }
    }
  });
});

describe("setptsExpr", () => {
  it("is undefined at 1x", () => {
    expect(setptsExpr(1)).toBeUndefined();
  });

  it("divides PTS by the factor", () => {
    expect(setptsExpr(2)).toBe("PTS/2");
    expect(setptsExpr(0.5)).toBe("PTS/0.5");
  });
});

describe("assertSpeed", () => {
  it("rejects zero, negative and non-finite values", () => {
    expect(() => assertSpeed(0)).toThrow();
    expect(() => assertSpeed(-1)).toThrow();
    expect(() => assertSpeed(NaN)).toThrow();
    expect(() => assertSpeed(Infinity)).toThrow();
  });

  it("accepts a normal range", () => {
    expect(() => assertSpeed(0.5)).not.toThrow();
    expect(() => assertSpeed(4)).not.toThrow();
  });
});

describe("duration follows speed", () => {
  it("halves at 2x", () => {
    expect(retimedDuration(10, 2)).toBe(5);
  });

  it("doubles at 0.5x", () => {
    expect(retimedDuration(10, 0.5)).toBe(20);
  });

  it("is unchanged at 1x", () => {
    expect(retimedDuration(10, 1)).toBe(10);
  });

  it("speedFor is the inverse", () => {
    expect(speedFor(10, 5)).toBe(2);
    expect(retimedDuration(10, speedFor(10, 5))).toBeCloseTo(5);
  });
});

describe("the time-stretch contract", () => {
  it("changes duration and leaves pitch alone", () => {
    // `asetrate` would satisfy the first and fail the second; `atempo` is why
    // a sped-up narrator still sounds like itself.
    expect(TIME_STRETCH_CONTRACT.changesDuration).toBe(true);
    expect(TIME_STRETCH_CONTRACT.changesPitch).toBe(false);
  });
});

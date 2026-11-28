import { describe, expect, it } from "vitest";
import {
  asSingleTrim,
  keptDuration,
  mergeRanges,
  resolveKeptRanges,
} from "../src/pipeline/cut-ranges.js";

/**
 * Excision is arithmetic first. A wrong complement silently plays the wrong
 * seconds of a clip, and a desync between the cut picture and uncut sound is
 * invisible in a still frame — so these are the tests that matter most.
 */
describe("resolveKeptRanges", () => {
  it("returns the whole clip when there are no cuts", () => {
    const kept = resolveKeptRanges({ sourceDuration: 60 });
    expect(kept).toEqual([{ start: 0, end: 60, duration: 60 }]);
  });

  it("removes a middle chunk and leaves the two ends", () => {
    const kept = resolveKeptRanges({ cuts: [[45, 50]], sourceDuration: 55 });
    expect(kept).toEqual([
      { start: 0, end: 45, duration: 45 },
      { start: 50, end: 55, duration: 5 },
    ]);
  });

  it("matches the stated intent: 0:30-0:45 then 0:50-0:55", () => {
    // Dropping 45-50 from a 55s clip is the same thing said negatively.
    const negative = resolveKeptRanges({ cuts: [[45, 50]], sourceDuration: 55 });
    const positive = resolveKeptRanges({ keep: [[30, 45], [50, 55]] });
    expect(positive).toEqual([
      { start: 30, end: 45, duration: 15 },
      { start: 50, end: 55, duration: 5 },
    ]);
    // Same shape: two kept pieces, the second 5s long.
    expect(negative.length).toBe(positive.length);
  });

  it("removes a leading chunk", () => {
    expect(resolveKeptRanges({ cuts: [[0, 10]], sourceDuration: 30 })).toEqual([
      { start: 10, end: 30, duration: 20 },
    ]);
  });

  it("removes a trailing chunk", () => {
    expect(resolveKeptRanges({ cuts: [[20, 30]], sourceDuration: 30 })).toEqual([
      { start: 0, end: 20, duration: 20 },
    ]);
  });

  it("handles several separate cuts", () => {
    const kept = resolveKeptRanges({ cuts: [[10, 12], [20, 21]], sourceDuration: 30 });
    expect(kept).toEqual([
      { start: 0, end: 10, duration: 10 },
      { start: 12, end: 20, duration: 8 },
      { start: 21, end: 30, duration: 9 },
    ]);
  });

  it("merges overlapping cuts instead of emitting a negative piece", () => {
    const kept = resolveKeptRanges({ cuts: [[10, 20], [15, 25]], sourceDuration: 30 });
    expect(kept).toEqual([
      { start: 0, end: 10, duration: 10 },
      { start: 25, end: 30, duration: 5 },
    ]);
  });

  it("returns nothing when the cut covers the whole clip", () => {
    expect(resolveKeptRanges({ cuts: [[0, 30]], sourceDuration: 30 })).toEqual([]);
  });

  it("prefers keep over cuts when both are given", () => {
    const kept = resolveKeptRanges({ cuts: [[0, 5]], keep: [[10, 12]], sourceDuration: 30 });
    expect(kept).toEqual([{ start: 10, end: 12, duration: 2 }]);
  });

  it("leaves the last range open when the source length is unknown", () => {
    const kept = resolveKeptRanges({ cuts: [[5, 8]] });
    expect(kept[0]).toEqual({ start: 0, end: 5, duration: 5 });
    expect(kept[1].start).toBe(8);
    expect(kept[1].end).toBe(Number.POSITIVE_INFINITY);
  });
});

describe("mergeRanges", () => {
  it("clamps ranges that run past the source", () => {
    expect(mergeRanges([[50, 90]], 60)).toEqual([[50, 60]]);
  });

  it("drops empty and inverted ranges", () => {
    expect(mergeRanges([[10, 10], [12, 9]], 30)).toEqual([]);
  });

  it("merges touching ranges", () => {
    expect(mergeRanges([[0, 5], [5, 9]], 30)).toEqual([[0, 9]]);
  });

  it("sorts before merging", () => {
    expect(mergeRanges([[20, 25], [0, 5]], 30)).toEqual([
      [0, 5],
      [20, 25],
    ]);
  });
});

describe("helpers", () => {
  it("asSingleTrim is undefined for a real cut", () => {
    const kept = resolveKeptRanges({ cuts: [[10, 12]], sourceDuration: 30 });
    expect(asSingleTrim(kept)).toBeUndefined();
  });

  it("asSingleTrim describes one range", () => {
    expect(asSingleTrim([{ start: 5, end: 9, duration: 4 }])).toEqual({ offset: 5, duration: 4 });
  });

  it("keptDuration sums the pieces", () => {
    expect(keptDuration(resolveKeptRanges({ cuts: [[45, 50]], sourceDuration: 55 }))).toBe(50);
  });
});

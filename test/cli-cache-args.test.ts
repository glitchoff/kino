import { describe, expect, it } from "vitest";
import { parseRenderArgs } from "../src/cli-args.js";

/**
 * `--cache` reaches the incremental renderer, which was API-only before this
 * flag existed. `render()` already honoured `options.cache`; the CLI simply
 * never set it, so the feature was unreachable from the command line.
 */
describe("--cache flags", () => {
  it("sets cache: true for --cache", () => {
    const { options } = parseRenderArgs(["clip.ts", "--cache"]);
    expect(options.cache).toBe(true);
  });

  it("sets cache: false for --no-cache", () => {
    const { options } = parseRenderArgs(["clip.ts", "--cache", "--no-cache"]);
    expect(options.cache).toBe(false);
  });

  it("reads a cache directory", () => {
    const { options } = parseRenderArgs(["clip.ts", "--cache", "--cache-dir", "./seg"]);
    expect(options.cacheDir).toBe("./seg");
  });

  it("leaves cache undefined when the flag is absent", () => {
    const { options } = parseRenderArgs(["clip.ts"]);
    expect(options.cache).toBeUndefined();
  });

  it("still parses the neighbouring flags", () => {
    const { options, input } = parseRenderArgs([
      "clip.ts",
      "--cache",
      "--scene",
      "p04",
      "--crf",
      "18",
      "-o",
      "out.mp4",
    ]);
    expect(input).toBe("clip.ts");
    expect(options.scene).toBe("p04");
    expect(options.crf).toBe(18);
    expect(options.cache).toBe(true);
  });
});

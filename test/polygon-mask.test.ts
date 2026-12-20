import { describe, expect, test } from "vitest";
import { compile, composition } from "../src/index.js";

describe("polygon mask", () => {
  test("compile adds a polygon matte input and alphamerge", () => {
    const comp = composition({ width: 320, height: 180 })
      .scene({ duration: 1, background: "#111" }, (s) =>
        s.add({
          type: "shape",
          shape: "rect",
          x: 20,
          y: 20,
          width: 100,
          height: 80,
          fill: "#ffcc00",
          mask: {
            shape: "polygon",
            points: [
              [0.1, 0.2],
              [0.9, 0.2],
              [0.8, 0.9],
              [0.2, 0.9],
            ],
            feather: 2,
          },
        } as any)
      )
      .build();

    const { args, filtergraph } = compile(comp, { output: "out.mp4" });
    const graph = (filtergraph ?? "") + " " + args.join(" ");
    expect(graph).toContain("alphamerge");
    expect(graph).toContain("boxblur=2:1");
    expect(graph).toContain("mask_poly_");
  });

  test("polygon mask supports invert", () => {
    const comp = composition({ width: 320, height: 180 })
      .scene({ duration: 1, background: "#111" }, (s) =>
        s.add({
          type: "shape",
          shape: "rect",
          x: 20,
          y: 20,
          width: 100,
          height: 80,
          fill: "#ffcc00",
          mask: {
            shape: "polygon",
            points: [
              [0, 0],
              [1, 0],
              [1, 1],
            ],
            invert: true,
          },
        } as any)
      )
      .build();

    const { args, filtergraph } = compile(comp, { output: "out.mp4" });
    const graph = (filtergraph ?? "") + " " + args.join(" ");
    expect(graph).toContain("alphamerge");
    expect(graph).toContain("mask_poly_");
  });
});

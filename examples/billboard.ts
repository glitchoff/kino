/**
 * Billboard captions — one giant word behind the subject's head, on every
 * phrase (the Orion Edits look).
 *
 * The layer stack is the whole trick:
 *
 *   1. the plate (here a generated room),
 *   2. the billboard captions — one huge word at a time,
 *   3. the subject matte on top (here a transparent PNG silhouette).
 *
 * The head occludes the middle of every word; the word still reads, but the
 * subject reads first. For real footage the matte comes from segmentation
 * (see matte_subject.py in paper-ghost, or a chroma-keyed element) — the
 * composition is identical either way.
 *
 * Render: `npx kino examples/billboard.ts -o billboard.mp4`
 * Preview: `npx kino preview examples/billboard.ts`
 */
import { captions, composition } from "@glitchoff/kino";

const phrase = {
  text: "Products payments orders it is all connected",
  seconds: 4,
};

const billboard = composition({ width: 720, height: 1280, fps: 30 })
  .scene({ duration: 4 }, (s) => {
    s.image("./examples/assets/billboard-bg.png", {
      x: 0,
      y: 0,
      width: 720,
      height: 1280,
      fit: "fill",
    });
    s.addAll(captions(phrase, { preset: "billboard" }));
    s.image("./examples/assets/billboard-fg.png", {
      x: 0,
      y: 0,
      width: 720,
      height: 1280,
      fit: "fill",
    });
  })
  .build();

export default billboard;

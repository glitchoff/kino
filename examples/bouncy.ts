/**
 * Bouncy letters — per-letter arc flight with spin and elastic settle.
 *
 * Each letter launches from the shared centre point below the word, arcs
 * up spinning, and lands in its slot left to right with a bounce. Needs
 * the frame engine for rotation (`engine: "auto"` selects it here).
 *
 * Render: `npx kino examples/bouncy.ts -o bouncy.mp4`
 * Preview: `npx kino preview examples/bouncy.ts`
 */
import { bouncyLetters, composition } from "@glitchoff/kino";

const demo = composition({ width: 720, height: 1280, fps: 30 })
  .scene({ duration: 4, background: "#f5efdd" }, (s) => {
    s.addAll(bouncyLetters("bouncy", { fontSize: 150 }));
  })
  .scene({ duration: 4, background: "#f5efdd" }, (s) => {
    s.addAll(
      bouncyLetters("amazing", {
        fontSize: 118,
        stagger: 0.07,
        flight: 0.8,
        arcHeight: 220,
      })
    );
  })
  .build();

export default demo;

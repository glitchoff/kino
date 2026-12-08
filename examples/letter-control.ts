/**
 * Letter control — the whole word entering as one block, then bobbing.
 *
 * Measured from the reference Short: both text lines start together
 * (~0.3 s in), settle slowly, and keep bobbing as one unit. So the demo
 * uses `stagger: 0` — every letter shares the same start, pop, and hop
 * phase, which reads as a single block motion (the wave collapses to an
 * in-phase bob). Letters never exit; `hold` outlasts each scene.
 *
 * Render: `npx kino examples/letter-control.ts -o letter-control.mp4`
 * Preview: `npx kino preview examples/letter-control.ts`
 */
import { composition, letterControl } from "@glitchoff/kino";

const block = {
  at: 0.3,
  stagger: 0,
  hold: 10,
} as const;

const demo = composition({ width: 720, height: 1280, fps: 30 })
  .scene({ duration: 4, background: "#f5efdd" }, (s) => {
    s.addAll(
      letterControl("bouncy", {
        ...block,
        fontSize: 150,
        duration: 0.9,
        scaleEasing: "easeOutElastic",
        bounce: 26,
        bouncePeriod: 0.95,
      })
    );
  })
  .scene({ duration: 4, background: "#f5efdd" }, (s) => {
    s.addAll(
      letterControl("amazing", {
        ...block,
        fontSize: 118,
        duration: 1.0,
        scaleEasing: "easeOutBack",
        bounce: 22,
        bouncePeriod: 1.05,
      })
    );
  })
  .scene({ duration: 4, background: "#f5efdd" }, (s) => {
    s.addAll(
      letterControl("wow", {
        ...block,
        fontSize: 190,
        duration: 0.85,
        scaleEasing: "easeOutElastic",
        bounce: 40,
        bouncePeriod: 0.85,
      })
    );
  })
  .build();

export default demo;

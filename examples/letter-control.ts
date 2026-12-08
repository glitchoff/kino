/**
 * Letter control — per-letter pop entrances, then a looping wave bounce.
 *
 * Each letter pops in with an overshoot, and once settled the word keeps
 * moving: a hop travels across the letters left to right and repeats for
 * the whole scene (letters never exit — `hold` outlasts the scene).
 * Rotation needs the frame engine (`engine: "auto"` selects it here); the
 * pop and bounce render in both engines.
 *
 * Render: `npx kino examples/letter-control.ts -o letter-control.mp4`
 * Preview: `npx kino preview examples/letter-control.ts`
 */
import { composition, letterControl } from "@glitchoff/kino";

const demo = composition({ width: 720, height: 1280, fps: 30 })
  .scene({ duration: 4, background: "#f5efdd" }, (s) => {
    s.addAll(
      letterControl("bouncy", {
        fontSize: 150,
        stagger: 0.08,
        duration: 0.6,
        scaleEasing: "easeOutElastic",
        bounce: 30,
        bouncePeriod: 1.15,
        hold: 10,
      })
    );
  })
  .scene({ duration: 4, background: "#f5efdd" }, (s) => {
    s.addAll(
      letterControl("amazing", {
        fontSize: 118,
        stagger: 0.07,
        duration: 0.5,
        rise: 34,
        tilt: 14,
        bounce: 24,
        bouncePeriod: 1.0,
        hold: 10,
      })
    );
  })
  .scene({ duration: 4, background: "#f5efdd" }, (s) => {
    s.addAll(
      letterControl("wow", {
        fontSize: 190,
        stagger: 0.12,
        duration: 0.55,
        tilt: 18,
        order: "center-out",
        bounce: 44,
        bouncePeriod: 0.9,
        hold: 10,
      })
    );
  })
  .build();

export default demo;

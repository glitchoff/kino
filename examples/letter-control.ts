/**
 * Letter control — per-letter pop entrances, in place.
 *
 * Each letter pops from scale 0 with an `easeOutBack` overshoot,
 * staggered left to right; the second scene adds a drop-in settle and a
 * launch tilt, the third a centre-out cascade. Rotation needs the frame
 * engine (`engine: "auto"` selects it here); the pop itself renders in
 * both engines.
 *
 * Render: `npx kino examples/letter-control.ts -o letter-control.mp4`
 * Preview: `npx kino preview examples/letter-control.ts`
 */
import { composition, letterControl } from "@glitchoff/kino";

const demo = composition({ width: 720, height: 1280, fps: 30 })
  .scene({ duration: 4, background: "#f5efdd" }, (s) => {
    s.addAll(letterControl("bouncy", { fontSize: 150 }));
  })
  .scene({ duration: 4, background: "#f5efdd" }, (s) => {
    s.addAll(
      letterControl("amazing", {
        fontSize: 118,
        stagger: 0.07,
        duration: 0.45,
        rise: 34,
        tilt: 14,
      })
    );
  })
  .scene({ duration: 4, background: "#f5efdd" }, (s) => {
    s.addAll(
      letterControl("wow", {
        fontSize: 190,
        stagger: 0.12,
        duration: 0.5,
        tilt: 18,
        order: "center-out",
      })
    );
  })
  .build();

export default demo;

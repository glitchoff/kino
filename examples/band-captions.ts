/**
 * band-green / band-white — the reaction-caption band.
 *
 * Scene 1–2: `band-green`, white Archivo Black caps over a fat black stroke,
 * with the spoken word green and 14% larger. Scene 3–4: `band-white`, the same
 * band with the sweep removed — every word white and the same size.
 *
 * The band sits at `60%` of the frame, which is the preset's own default —
 * just below the middle on a 9:16 frame. `y` is passed on scenes 2 and 4 only
 * to show it is overridable per line.
 *
 * Render: `npx kino examples/band-captions.ts -o band-captions.mp4`
 * Preview: `npx kino preview examples/band-captions.ts`
 */
import { captions, composition } from "@glitchoff/kino";

const BG = "#14161a";
const HOLD = 2.6;

const demo = composition({ width: 720, height: 1280, fps: 30 })
  .scene({ duration: HOLD, background: BG }, (s) => {
    s.addAll(captions({ text: "degrees celsius stone age", seconds: HOLD }, { preset: "band-green" }));
  })
  .scene({ duration: HOLD, background: BG }, (s) => {
    s.addAll(
      captions({ text: "get it up to a thousand", seconds: HOLD }, {
        preset: "band-green",
        y: "52%",
      })
    );
  })
  .scene({ duration: HOLD, background: BG }, (s) => {
    s.addAll(captions({ text: "degrees celsius stone age", seconds: HOLD }, { preset: "band-white" }));
  })
  .scene({ duration: HOLD, background: BG }, (s) => {
    s.addAll(
      captions({ text: "no sweep on this one", seconds: HOLD }, {
        preset: "band-white",
        y: "52%",
      })
    );
  })
  .build();

export default demo;

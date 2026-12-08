/**
 * Karaoke-pop + elastic-word — motion-first text.
 *
 * Scene 1–2: the `karaoke-pop` caption preset (Anton 84, 2–3 words, vivid
 * yellow spoken word). No position is pinned by the preset — `y` is passed
 * per line, at the reference Shorts band (~60%) and higher for scene 2.
 * Scene 3: `elastic-word`, an overshoot pop for the one impact word.
 * Scene 4: `hook-word` on a longer hold, for contrast.
 *
 * Render: `npx kino examples/karaoke-pop.ts -o karaoke-pop.mp4`
 * Preview: `npx kino preview examples/karaoke-pop.ts`
 */
import {
  captions,
  composition,
  HOOK_WORD_TEMPLATE,
  ELASTIC_WORD_TEMPLATE,
} from "@glitchoff/kino";

const BG = "#20242a";
const HOLD = 2.4;

const demo = composition({ width: 720, height: 1280, fps: 30 })
  .template(HOOK_WORD_TEMPLATE)
  .template(ELASTIC_WORD_TEMPLATE)
  .scene({ duration: HOLD, background: BG }, (s) => {
    s.addAll(
      captions(
        { text: "he lied to her every day", seconds: HOLD },
        { preset: "karaoke-pop", y: "60%" }
      )
    );
  })
  .scene({ duration: HOLD, background: BG }, (s) => {
    s.addAll(
      captions(
        { text: "and she believed him", seconds: HOLD },
        { preset: "karaoke-pop", y: "32%", fontSize: 64 }
      )
    );
  })
  .scene({ duration: HOLD, background: BG }, (s) => {
    s.text("WHAM", {
      template: "elastic-word",
      x: "center",
      y: "center",
      uppercase: true,
      duration: HOLD,
    });
  })
  .scene({ duration: HOLD, background: BG }, (s) => {
    s.text("BOOM", {
      template: "hook-word",
      x: "center",
      y: "30%",
      uppercase: true,
      duration: HOLD,
    });
  })
  .build();

export default demo;

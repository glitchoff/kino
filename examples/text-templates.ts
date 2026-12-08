/**
 * Text templates — the built-in looks, position-free.
 *
 * One scene per template. The template pins the look (font, size, stroke,
 * shadow, animation); the element pins the place, so the same look can sit
 * at a hook position, a Short's caption band, or dead centre depending on
 * the art under it.
 *
 * Render: `npx kino examples/text-templates.ts -o text-templates.mp4`
 * Preview: `npx kino preview examples/text-templates.ts`
 */
import {
  composition,
  ellipse,
  HOOK_WORD_TEMPLATE,
  SHOUT_WORD_TEMPLATE,
  BOLD_BLOCK_TEMPLATE,
  SOFT_LINE_TEMPLATE,
  TITLE_CARD_TEMPLATE,
  BILLBOARD_TEXT_TEMPLATE,
} from "@glitchoff/kino";

const BG = "#20242a";
const HOLD = 1.6;

const demo = composition({ width: 720, height: 1280, fps: 30 })
  .template(HOOK_WORD_TEMPLATE)
  .template(SHOUT_WORD_TEMPLATE)
  .template(BOLD_BLOCK_TEMPLATE)
  .template(SOFT_LINE_TEMPLATE)
  .template(TITLE_CARD_TEMPLATE)
  .template(BILLBOARD_TEXT_TEMPLATE)
  .scene({ duration: HOLD, background: BG }, (s) => {
    s.text("BOOM", {
      template: "hook-word",
      x: "center",
      y: "30%",
      uppercase: true,
      duration: HOLD,
    });
  })
  .scene({ duration: HOLD, background: BG }, (s) => {
    s.text("electric", {
      template: "shout-word",
      x: "center",
      y: "center",
      uppercase: true,
      duration: HOLD,
    });
  })
  .scene({ duration: HOLD, background: BG }, (s) => {
    s.text("He lied to her every single day, and she believed him.", {
      template: "bold-block",
      x: "center",
      y: "75%",
      maxWidth: 648,
      duration: HOLD,
    });
  })
  .scene({ duration: HOLD, background: BG }, (s) => {
    s.text("a quiet line, read once and gone", {
      template: "soft-line",
      x: "center",
      y: "62%",
      maxWidth: 648,
      duration: HOLD,
    });
  })
  .scene({ duration: HOLD, background: BG }, (s) => {
    s.text("PAPER GHOST", {
      template: "title-card",
      x: "center",
      y: "center",
      duration: HOLD,
    });
  })
  .scene({ duration: HOLD, background: BG }, (s) => {
    s.text("orders", {
      template: "billboard-word",
      x: "center",
      y: "center-180",
      duration: HOLD,
    });
    s.add(ellipse({ width: 200, height: 260, fill: "#9a6a4f", x: 260, y: 330 }));
  })
  .build();

export default demo;

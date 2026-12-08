/**
 * Billboard-serif — the reference talking-head look, rebuilt from templates.
 *
 * Scene 1 stacks the whole frame: eyebrow label top-left, a giant
 * serif-italic word high in frame, the subject silhouette over its middle
 * (the occlusion is the layering, not the preset), and a white pill caption
 * low centre — a rounded-rect shape behind `pill-caption` text with
 * `box: false` (text boxes are square in both engines; the pill is the
 * shape's radius).
 *
 * Scene 2 shows the word on its own, fully visible.
 *
 * Render: `npx kino examples/billboard-serif.ts -o billboard-serif.mp4`
 * Preview: `npx kino preview examples/billboard-serif.ts`
 */
import {
  composition,
  rect,
  BILLBOARD_SERIF_TEMPLATE,
  BILLBOARD_SCRIPT_TEMPLATE,
  PILL_CAPTION_TEMPLATE,
  EYEBROW_TEMPLATE,
} from "@glitchoff/kino";

const demo = composition({ width: 720, height: 1280, fps: 30 })
  .template(BILLBOARD_SERIF_TEMPLATE)
  .template(BILLBOARD_SCRIPT_TEMPLATE)
  .template(PILL_CAPTION_TEMPLATE)
  .template(EYEBROW_TEMPLATE)
  .scene({ duration: 3 }, (s) => {
    s.image("./examples/assets/billboard-bg.png", {
      x: 0,
      y: 0,
      width: 720,
      height: 1280,
      fit: "fill",
    });
    s.text("not weak", {
      template: "eyebrow",
      x: "9%",
      y: "13%",
      duration: 3,
    });
    s.text("coffee", {
      template: "billboard-script",
      x: "center",
      y: "20%",
      duration: 3,
    });
    s.image("./examples/assets/billboard-fg.png", {
      x: 0,
      y: 0,
      width: 720,
      height: 1280,
      fit: "fill",
      duration: 3,
    });
    s.add(
      rect({ width: 480, height: 88, radius: 44, fill: "#ffffff", x: 120, y: 886 })
    );
    s.text("Maybe your problem", {
      template: "pill-caption",
      box: false,
      x: "center",
      y: 905,
      duration: 3,
    });
  })
  .scene({ duration: 1.5 }, (s) => {
    s.image("./examples/assets/billboard-bg.png", {
      x: 0,
      y: 0,
      width: 720,
      height: 1280,
      fit: "fill",
    });
    s.text("coffee", {
      template: "billboard-serif",
      x: "center",
      y: "20%",
      duration: 1.5,
    });
  })
  .build();

export default demo;

/**
 * Bouncy letters — a word built from per-letter text elements that launch
 * from one shared point, arc through the air spinning, and settle into
 * their slots with a bounce. The text-animation staple: glyphs scattered
 * and tilted mid-flight, then a clean word.
 *
 * Geometry: slots are absolute pixels (720×1280 by default — override with
 * `frameWidth`/`x`/`y`). Each letter's element sits AT its slot; the flight
 * is expressed as x/y animation *deltas* from that slot (launch below
 * centre → apex above → slot, the last segment eased `easeOutBounce` for
 * the landing settle) plus a `rotate` spin that settles to 0.
 *
 * The spin needs the frame engine — `engine: "auto"` picks it for
 * text-only compositions. The ffmpeg path has no text rotation and draws
 * the arcs without spin (all other channels still animate).
 */
import type { TextElement } from "../types/elements.js";
import { measureText } from "../measure/index.js";
import { bundledAsset } from "./presets.js";

export interface BouncyLettersOptions {
  fontSize?: number;
  /** Bare bundled name (`"fonts/Poppins-ExtraBold.ttf"`) or a file path. */
  fontFile?: string;
  fontColor?: string;
  frameWidth?: number;
  frameHeight?: number;
  /** Word centre x (px). Default `frameWidth / 2`. */
  x?: number;
  /** Slot centre y (px). Default `frameHeight / 2`. */
  y?: number;
  /** Seconds between neighbouring letters launching. Default 0.09. */
  stagger?: number;
  /** Seconds for one letter's whole arc. Default 0.9. */
  flight?: number;
  /** Seconds the finished word holds after a letter lands. Default 2.4. */
  hold?: number;
  /** How high (px) letters arc above their slot. Default 280. */
  arcHeight?: number;
  /** How far below their slot (px) letters launch. Default 150. */
  launchDrop?: number;
}

/** Mid-flight spin per letter (degrees), cycled. Settles to 0 on landing. */
const SPINS = [-85, 65, -55, 95, -70, 50];

/**
 * One text element per character of `text`, each flying the same arc into
 * its slot. Add them all to one scene with `s.addAll(...)`; size the scene
 * to cover `stagger * (n - 1) + flight + hold`.
 */
export function bouncyLetters(
  text: string,
  opts: BouncyLettersOptions = {}
): TextElement[] {
  const fontSize = opts.fontSize ?? 150;
  const frameWidth = opts.frameWidth ?? 720;
  const frameHeight = opts.frameHeight ?? 1280;
  const centerX = opts.x ?? frameWidth / 2;
  const centerY = opts.y ?? frameHeight / 2;
  const stagger = opts.stagger ?? 0.09;
  const flight = opts.flight ?? 0.9;
  const hold = opts.hold ?? 2.4;
  const arcHeight = opts.arcHeight ?? 280;
  const launchDrop = opts.launchDrop ?? 150;
  const fontFile = opts.fontFile
    ? (bundledAsset(opts.fontFile) ?? opts.fontFile)
    : (bundledAsset("fonts/Poppins-ExtraBold.ttf") ??
      "fonts/Poppins-ExtraBold.ttf");
  const fontColor = opts.fontColor ?? "#141414";

  const chars = [...text];
  const widths = chars.map((ch) => measureText(ch, { fontSize, fontFile }).width);
  const total = widths.reduce((a, b) => a + b, 0);
  const apexAt = flight * 0.45;

  let cursor = centerX - total / 2;
  return chars.map((ch, i) => {
    const w = widths[i];
    const slotLeft = cursor;
    const slotCenter = cursor + w / 2;
    cursor += w;

    const launchLeft = centerX - w / 2;
    const apexCenterX = (centerX + slotCenter) / 2;
    const spin = SPINS[i % SPINS.length];

    const el = {
      type: "text",
      content: ch,
      x: slotLeft,
      y: centerY - fontSize / 2,
      startAt: i * stagger,
      duration: flight + hold,
      fontSize,
      fontColor,
      fontFile,
      lineHeight: 1,
      textAlign: "left",
      animation: {
        x: {
          keyframes: [
            { at: 0, value: launchLeft - slotLeft },
            { at: apexAt, value: apexCenterX - w / 2 - slotLeft, easing: "easeOut" },
            { at: flight, value: 0, easing: "easeOut" },
          ],
        },
        y: {
          keyframes: [
            { at: 0, value: launchDrop },
            { at: apexAt, value: -arcHeight, easing: "easeOut" },
            { at: flight, value: 0, easing: "easeOutBounce" },
          ],
        },
        rotate: {
          keyframes: [
            { at: 0, value: spin },
            { at: flight, value: 0, easing: "easeOutCirc" },
          ],
        },
        scale: { from: 0.5, to: 1, duration: flight, easing: "easeOutBack" },
        opacity: { from: 0, to: 1, duration: 0.12 },
      },
    };
    return el as unknown as TextElement;
  });
}

/**
 * Letter control — a word built from per-letter text elements that animate
 * in place: each glyph pops from a chosen scale with an overshoot ease,
 * optionally rising or tilting into its slot, staggered in a chosen order.
 *
 * This is the letter-by-letter entrance the Shorts text staple uses —
 * letters appear one after another, overshoot slightly, and settle into a
 * clean word — as opposed to {@link bouncyLetters}, which flies letters
 * through the air on arcs. Every channel is a plain option, so the same
 * helper covers a pure scale pop (`{}`), a drop-in (`rise`), a playful
 * wobble (`tilt`), or a centre-out cascade (`order`).
 *
 * Geometry matches `bouncyLetters`: slots are absolute pixels (720×1280 by
 * default — override with `frameWidth`/`x`/`y`), one element per character.
 * A space occupies its slot but gets no element (nothing to draw) and does
 * not consume a stagger rank.
 *
 * The pop needs the glyphs themselves to scale: the frame engine scales
 * text around its box centre and the ffmpeg path scales `fontsize`, so the
 * channel works in both engines. Rotation is frame-engine only (the ffmpeg
 * path ignores `rotate`, as with `bouncyLetters`).
 */
import type { TextElement } from "../types/elements.js";
import type { Easing } from "../types/animation.js";
import { measureText } from "../measure/index.js";
import { bundledAsset } from "./presets.js";

/** Which letter leads the stagger. */
export type LetterOrder = "ltr" | "rtl" | "center-out";

export interface LetterControlOptions {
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
  /** Seconds between neighbouring letters launching. Default 0.07. Set 0 for the whole word to enter as one block. */
  stagger?: number;
  /** Seconds to shift the whole entrance later. Default 0. */
  at?: number;
  /** Seconds for one letter's whole motion. Default 0.4. */
  duration?: number;
  /** Seconds the finished word holds after the last letter settles. Default 2.4. */
  hold?: number;
  /** Scale each letter launches from. Default 0 (grow from nothing). */
  fromScale?: number;
  /** Ease for the scale pop. Default `"easeOutBack"` (~10% overshoot). */
  scaleEasing?: Easing;
  /**
   * Pixels below the slot each letter starts at, settling with
   * `easeOutBounce`. Default 0 (no vertical motion).
   */
  rise?: number;
  /**
   * Launch tilt in degrees; the sign alternates per letter and each letter
   * settles upright. Default 0. Frame engine only.
   */
  tilt?: number;
  /** Ease for the tilt settle. Default `"easeOutBack"`. */
  tiltEasing?: Easing;
  /**
   * Persistent rotation of the whole word in degrees (canvas-clockwise
   * positive) around its centre: letter slots are placed along the rotated
   * baseline and the launch tilt settles *to* this angle instead of 0.
   * Default 0. This is what ring/circular text layouts need — each word
   * straight, but turned to its arc tangent. Frame engine only.
   */
  rotate?: number;
  /**
   * Hop height in pixels for the looping wave bounce: after its entrance
   * pop settles, each letter hops up by this much and lands, the wave
   * travelling across the word in stagger order and repeating until the
   * element ends. Default 0 (no hop). This is the motion that keeps the
   * word alive after entrance instead of freezing.
   */
  bounce?: number;
  /** Seconds between one letter's hops. Default 1.2. */
  bouncePeriod?: number;
  /** Stagger order. Default `"ltr"`. */
  order?: LetterOrder;
  /** Extra pixels between neighbouring letters. Default 0. */
  letterSpacing?: number;
}

/** Launch-tilt sign/magnitude cycle, so neighbouring letters lean differently. */
const TILTS = [1, -0.75, 0.55, -1, 0.75, -0.55];

/** Stagger rank of each drawn letter under the chosen order. */
function ranks(count: number, order: LetterOrder): number[] {
  const idx = Array.from({ length: count }, (_, i) => i);
  if (order === "rtl") return idx.map((i) => count - 1 - i);
  if (order === "center-out") {
    const mid = (count - 1) / 2;
    const sorted = [...idx].sort((a, b) => Math.abs(a - mid) - Math.abs(b - mid) || a - b);
    const out = new Array<number>(count);
    sorted.forEach((letter, rank) => {
      out[letter] = rank;
    });
    return out;
  }
  return idx;
}

/**
 * One text element per character of `text`, each popping into its slot.
 * Add them all to one scene with `s.addAll(...)`; size the scene to cover
 * `stagger * (drawnLetters - 1) + duration + hold`.
 */
export function letterControl(
  text: string,
  opts: LetterControlOptions = {}
): TextElement[] {
  const fontSize = opts.fontSize ?? 150;
  const frameWidth = opts.frameWidth ?? 720;
  const frameHeight = opts.frameHeight ?? 1280;
  const centerX = opts.x ?? frameWidth / 2;
  const centerY = opts.y ?? frameHeight / 2;
  const stagger = opts.stagger ?? 0.07;
  const at = opts.at ?? 0;
  const duration = opts.duration ?? 0.4;
  const hold = opts.hold ?? 2.4;
  const fromScale = opts.fromScale ?? 0;
  const scaleEasing = opts.scaleEasing ?? "easeOutBack";
  const rise = opts.rise ?? 0;
  const tilt = opts.tilt ?? 0;
  const tiltEasing = opts.tiltEasing ?? "easeOutBack";
  const rotate = opts.rotate ?? 0;
  const rotRad = (rotate * Math.PI) / 180;
  const bounce = opts.bounce ?? 0;
  const bouncePeriod = opts.bouncePeriod ?? 1.2;
  const spacing = opts.letterSpacing ?? 0;
  const fontFile = opts.fontFile
    ? (bundledAsset(opts.fontFile) ?? opts.fontFile)
    : (bundledAsset("fonts/Poppins-ExtraBold.ttf") ?? "fonts/Poppins-ExtraBold.ttf");
  const fontColor = opts.fontColor ?? "#141414";

  const chars = [...text];
  const widths = chars.map((ch) => measureText(ch, { fontSize, fontFile }).width);
  const total = widths.reduce((a, b) => a + b, 0) + spacing * Math.max(0, chars.length - 1);
  const order = ranks(chars.filter((ch) => ch !== " ").length, opts.order ?? "ltr");

  let cursor = centerX - total / 2;
  let drawn = 0;
  const out: TextElement[] = [];
  chars.forEach((ch, i) => {
    const slotLeft = cursor;
    cursor += widths[i] + spacing;
    if (ch === " ") return;

    const rank = order[drawn];
    // Persistent word rotation: the letter's slot centre swings around the
    // word centre onto the rotated baseline, and its glyph rotation settles
    // to `rotate` (see the rotate channel below).
    const dx = slotLeft + widths[i] / 2 - centerX;
    const nx = centerX + dx * Math.cos(rotRad);
    const ny = centerY + dx * Math.sin(rotRad);
    const animation: Record<string, unknown> = {
      scale: { from: fromScale, to: 1, duration, easing: scaleEasing },
      opacity: { from: 0, to: 1, duration: 0.12 },
    };
    if (rise || bounce) {
      // One y track: the entrance drop-in (if any) settles to the slot, then
      // the wave hops repeat — up fast, landing with a bounce — phased by
      // stagger rank so the hop travels across the word and loops.
      const kfs: { at: number; value: number; easing?: Easing }[] = [
        { at: 0, value: rise },
      ];
      if (rise) kfs.push({ at: duration, value: 0, easing: "easeOutBounce" });
      if (bounce) {
        const hopDur = Math.min(0.5, bouncePeriod * 0.45);
        const total = duration + hold;
        for (let t0 = duration + rank * stagger; t0 + hopDur <= total; t0 += bouncePeriod) {
          kfs.push({ at: t0, value: 0 });
          kfs.push({ at: t0 + hopDur * 0.45, value: -bounce, easing: "easeOut" });
          kfs.push({ at: t0 + hopDur, value: 0, easing: "easeOutBounce" });
        }
      }
      kfs.sort((a, b) => a.at - b.at);
      animation.y = { keyframes: kfs };
    }
    if (tilt || rotate) {
      animation.rotate = {
        from: rotate + tilt * TILTS[drawn % TILTS.length],
        to: rotate,
        duration,
        easing: tiltEasing,
      };
    }
    drawn++;

    out.push({
      type: "text",
      content: ch,
      x: nx - widths[i] / 2,
      y: ny - fontSize / 2,
      startAt: at + rank * stagger,
      duration: duration + hold,
      fontSize,
      fontColor,
      fontFile,
      lineHeight: 1,
      textAlign: "left",
      animation,
    } as unknown as TextElement);
  });
  return out;
}

/**
 * Named caption presets — the "CapCut look" without hand-writing an options
 * object every time.
 *
 * A preset is just a `CaptionOptions` bundle plus a bundled font. It is
 * resolved *under* the caller's options, so anything passed explicitly still
 * wins:
 *
 * ```ts
 * s.addAll(captions(line, { preset: "shout" }));
 * s.addAll(captions(line, { preset: "shout", fontSize: 92 }));  // bigger
 * ```
 *
 * Why a separate layer rather than more defaults: the existing styles
 * (`karaoke`, `reveal`, `word`, `block`) answer *how words appear*, and are
 * orthogonal to *what they look like*. A preset pins both, because a
 * recognisable caption style is the whole package — Anton with a hairline
 * stroke is a different thing from Inter with a fat one.
 *
 * ## Fonts
 *
 * `shout` uses Anton, bundled in `assets/`. kino's default drawtext font is
 * Inter-Regular, which is wide and soft; heavy condensed grotesque is the
 * entire visual signature of this style, so the font is not optional. A
 * preset's font is passed through `CaptionOptions.text.fontFile`, which the
 * normalizer and the drawtext compiler already honour.
 */
import { existsSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import type { CaptionOptions } from "./index.js";
import type { KinoTemplate } from "../types/template.js";
import { measureText } from "../measure/index.js";

/** A named look. Resolved under any options the caller passes. */
export interface CaptionPreset extends CaptionOptions {
  /**
   * Font file for the preset. Resolved against `assets/` when it is a bare
   * name, so `"Anton-Regular.ttf"` finds the bundled copy.
   */
  fontFile?: string;
  /**
   * Fraction of the frame width the text may occupy. Defaults to 0.9.
   *
   * Applied as `maxWidth` on every element, so the line wraps instead of
   * running off the edge, and as the ceiling for {@link fitFontSize}.
   */
  widthRatio?: number;
}

/**
 * Finds a bundled asset, walking up to the package root.
 *
 * Unbundled this module sits at `src/captions/`, in the tsup bundle at `dist/`.
 * Assuming either depth misses the other — and a missing font does not throw,
 * drawtext silently falls back to its own default, so the failure is a
 * quietly wrong-looking caption rather than an error. That is the same trap
 * `pipeline/compile.ts` documents for `defaultFontRef`.
 */
export function bundledAsset(name: string): string | undefined {
  let dir = resolve(
    typeof __dirname !== "undefined" ? __dirname : dirname(fileURLToPath(import.meta.url))
  );
  for (let i = 0; i < 5; i++) {
    const path = join(dir, "assets", name);
    if (existsSync(path)) return path;
    dir = dirname(dir);
  }
  return undefined;
}

/**
 * The built-in presets.
 *
 * `shout` is modelled on the heavy single-word captions used in Shorts: all
 * caps, one to three words, dead centre over the art, thick black stroke. It
 * deliberately does **not** sit in a bottom caption band — it covers the
 * picture, which is the point, and is why it suits clips whose speech balloons
 * are being dubbed over.
 */
export const CAPTION_PRESETS = {
  shout: {
    style: "word",
    fontFile: "Anton-Regular.ttf",
    fontSize: 96,
    y: "center",
    x: "center",
    color: "#ffffff",
    highlight: "#ffffff",
    // ~10% of cap height. Anton's caps are roughly 0.72em, so 96px text has
    // ~69px caps and a 7px stroke reads as heavy without eating the counters.
    text: {
      stroke: { color: "#000000", width: 7 },
      textAlign: "center",
    },
  },

  /**
   * The same face, but as a bottom-band subtitle line: smaller, more words,
   * with a shadow so it survives a busy panel without a box behind it.
   */
  "shout-band": {
    style: "karaoke",
    fontFile: "Anton-Regular.ttf",
    fontSize: 52,
    wordsPerLine: 4,
    y: "bottom-200",
    x: "center",
    color: "#ffffff",
    highlight: "#f5b544",
    text: {
      stroke: { color: "#000000", width: 5 },
      textAlign: "center",
    },
  },

  /**
   * Karaoke-pop: giant Anton karaoke at Shorts size — 2–3 words per group,
   * the spoken word sweeping in vivid yellow. The reference-Shorts grammar
   * (short clauses, one emphatic word, yellow keyword) at a size that
   * survives a phone screen.
   *
   * No position on purpose: captions dodge faces, so pass `y` per line for
   * the art under it (the reference band is ~60% of frame height).
   */
  "karaoke-pop": {
    style: "karaoke",
    fontFile: "Anton-Regular.ttf",
    fontSize: 84,
    wordsPerLine: 3,
    color: "#ffffff",
    highlight: "#ffd60a",
    fade: 0.08,
    text: {
      stroke: { color: "#000000", width: 7 },
      shadow: { color: "#000000", x: 0, y: 4 },
      textAlign: "center",
    },
  },

  /**
   * The short-form caption band, in the reference's green: white Archivo Black
   * caps with a fat black stroke, and the spoken word both filled vivid green
   * and drawn a little larger (`activeScale`), which is where the "pop" in
   * this style actually comes from.
   *
   * Wide and heavy rather than condensed, so two-to-four words fill the frame
   * edge to edge — the reference look. `wordsPerLine` is 4 like a TikTok cue,
   * which wraps a four-word phrase into the two stacked lines the style is
   * known for.
   */
  "band-green": {
    style: "karaoke",
    fontFile: "fonts/ArchivoBlack-Regular.ttf",
    fontSize: 64,
    wordsPerLine: 4,
    widthRatio: 0.94,
    y: "60%",
    x: "center",
    color: "#ffffff",
    highlight: "#2fe62f",
    // Bold enough to read as a different weight of word, small enough that the
    // neighbours are still legible underneath it.
    wordAnim: { activeScale: 1.14 },
    fade: 0.06,
    text: {
      stroke: { color: "#000000", width: 8 },
      textAlign: "center",
      uppercase: true,
      lineHeight: 1.04,
    },
  },

  /**
   * The same band with no sweep at all: every word white, every word the same
   * size. `reveal` is used rather than `karaoke` with a white highlight so the
   * caption is a single static picture per cue — for narration, or for art
   * where a colour flash would fight the panel.
   */
  "band-white": {
    style: "reveal",
    fontFile: "fonts/ArchivoBlack-Regular.ttf",
    fontSize: 64,
    wordsPerLine: 4,
    widthRatio: 0.94,
    y: "60%",
    x: "center",
    color: "#ffffff",
    highlight: "#ffffff",
    fade: 0.06,
    text: {
      stroke: { color: "#000000", width: 8 },
      textAlign: "center",
      uppercase: true,
      lineHeight: 1.04,
    },
  },

  /**
   * Billboard: one giant word at a time, meant to sit BEHIND the subject.
   *
   * Anton fitted to (almost) the full frame width, high in the frame where a
   * head is, in a flat lime with no stroke — the "one giant word behind your
   * head on every phrase" look. The occlusion is not the preset's doing:
   * stack plate → billboard captions → a cut-out layer (alpha PNG/WebM, or a
   * chroma-keyed element) and the head covers the middle of every word.
   * Without a cut-out on top it is simply a very large shout caption. Colour
   * and `y` are caller-overridable like every preset.
   */
  billboard: {
    style: "word",
    fontFile: "Anton-Regular.ttf",
    fontSize: 176,
    widthRatio: 0.96,
    y: "center-180",
    x: "center",
    color: "#d7f24b",
    highlight: "#d7f24b",
    text: {
      textAlign: "center",
    },
  },

  /**
   * Conventional subtitles: sentence case, regular weight, white with a thin
   * outline, bottom-centre.
   *
   * This is the style to reach for when the caption should be *read*, not
   * performed — long narration, or anything sitting in the letterbox bands
   * around a 4:3 panel. It uses kino's bundled Inter, so it needs no font
   * setup, and `reveal` keeps the words on screen once spoken rather than
   * colouring one at a time: a reading caption does not want a moving target.
   */
  plain: {
    style: "reveal",
    // Set explicitly rather than relying on the drawtext default: the accurate
    // wrap path only engages when a font file is known, and the estimator
    // misprices width badly enough to clip the line at both edges.
    fontFile: "Inter-Regular.ttf",
    fontSize: 44,
    wordsPerLine: 7,
    y: "bottom-120",
    x: "center",
    color: "#ffffff",
    highlight: "#ffffff",
    // Thin, because the outline is there to separate white text from a pale
    // panel — not to make the text look designed.
    text: {
      stroke: { color: "#000000", width: 3 },
      textAlign: "center",
    },
  },

  /**
   * Standard subtitle with a dark box: white Inter on a translucent bar.
   * The box keeps long lines readable over bright or busy footage where a
   * thin outline alone can disappear.
   */
  subtitle: {
    style: "reveal",
    fontFile: "Inter-Regular.ttf",
    fontSize: 42,
    wordsPerLine: 8,
    y: "bottom-120",
    x: "center",
    color: "#ffffff",
    highlight: "#ffffff",
    text: {
      box: true,
      boxColor: "#000000@0.65",
      boxPadding: 14,
      textAlign: "center",
    },
  },

  /**
   * Clean modern caption: Inter Bold, white with a soft shadow, bottom band.
   * Less aggressive than the black-stroke styles but still readable on video.
   */
  clean: {
    style: "reveal",
    fontFile: "Inter-Bold.ttf",
    fontSize: 46,
    wordsPerLine: 7,
    y: "bottom-140",
    x: "center",
    color: "#ffffff",
    highlight: "#ffffff",
    text: {
      shadow: { color: "#000000", x: 0, y: 2 },
      textAlign: "center",
    },
  },

  /**
   * Comic / manga punch word: Bangers, one word at a time, thick outline.
   * Built for short dramatic callouts over panels or fast cuts.
   */
  comic: {
    style: "word",
    fontFile: "fonts/Bangers-Regular.ttf",
    fontSize: 104,
    y: "center-120",
    x: "center",
    color: "#ffffff",
    highlight: "#ffffff",
    text: {
      stroke: { color: "#000000", width: 8 },
      textAlign: "center",
      uppercase: true,
    },
  },

  /**
   * Short-form pop caption: Bebas Neue with a hot-pink karaoke sweep.
   * A social-caption variant with a different face and colour from karaoke-pop.
   */
  "pop-pink": {
    style: "karaoke",
    fontFile: "fonts/BebasNeue-Regular.ttf",
    fontSize: 76,
    wordsPerLine: 3,
    y: "60%",
    x: "center",
    color: "#ffffff",
    highlight: "#ff4fa3",
    fade: 0.08,
    text: {
      stroke: { color: "#000000", width: 6 },
      shadow: { color: "#000000", x: 0, y: 4 },
      textAlign: "center",
    },
  },

  /**
   * Warning / impact shout: Anton word pop in red for alarms and callouts.
   */
  "shout-red": {
    style: "word",
    fontFile: "Anton-Regular.ttf",
    fontSize: 96,
    y: "center",
    x: "center",
    color: "#ff3b3b",
    highlight: "#ff3b3b",
    text: {
      stroke: { color: "#000000", width: 7 },
      textAlign: "center",
      uppercase: true,
    },
  },
} as const satisfies Record<string, CaptionPreset>;

/**
 * The billboard look as a composition text template, for hand-placed words
 * instead of `captions()`:
 *
 * ```ts
 * composition({ width: 720, height: 1280 })
 *   .template(BILLBOARD_TEXT_TEMPLATE)
 *   .scene({ duration: 2 }, (s) => {
 *     s.text("orders", { template: "billboard-word" });
 *   });
 * ```
 *
 * Like every template here it carries no position: place the word yourself
 * (for the billboard gag, head height is roughly `y: "center-180"` on a
 * 720×1280 frame). `maxWidth` is sized for a 720px-wide frame (0.96 × 720);
 * override it (and `fontSize`) per element for other frame sizes.
 * Per-element options win over the template, as usual.
 */
export const BILLBOARD_TEXT_TEMPLATE: KinoTemplate = {
  id: "billboard-word",
  type: "text",
  props: {
    fontSize: 176,
    fontColor: "#d7f24b",
    fontFile: bundledAsset("Anton-Regular.ttf") ?? "Anton-Regular.ttf",
    textAlign: "center",
    maxWidth: 691,
    animation: {
      scale: { from: 0.85, to: 1, duration: 0.18, easing: "easeOutBack" },
      opacity: { from: 0, to: 1, duration: 0.12 },
    },
  },
};

/**
 * Built-in text templates — a *look* for hand-placed `text()` elements, with
 * deliberately no position.
 *
 * A caption preset bundles timing with look and is applied per line; a text
 * template is for words you place yourself (hooks, titles, one-off shouts).
 * None of them carry `x`/`y`: where a word sits depends on the art underneath
 * it — dodging a face, clearing a speech balloon, sitting in the 58–62%
 * caption band of a Short — so placement is always the caller's, per
 * element. Sizes are for a 720px-wide frame; override `fontSize`/`maxWidth`
 * per element for other frames. Per-element options win over the template.
 *
 * ```ts
 * composition({ width: 720, height: 1280 })
 *   .template(HOOK_WORD_TEMPLATE)
 *   .scene({ duration: 2 }, (s) => {
 *     s.text("BOOM", { template: "hook-word", x: "center", y: "30%" });
 *   });
 * ```
 */

/** Cold-open impact word: huge Anton, heavy stroke + drop shadow, pop-in. */
export const HOOK_WORD_TEMPLATE: KinoTemplate = {
  id: "hook-word",
  type: "text",
  props: {
    fontSize: 132,
    fontColor: "#ffffff",
    fontFile: bundledAsset("Anton-Regular.ttf") ?? "Anton-Regular.ttf",
    textAlign: "center",
    stroke: { color: "#000000", width: 8 },
    shadow: { color: "#000000", x: 0, y: 6 },
    animation: {
      scale: { from: 0.8, to: 1, duration: 0.18, easing: "easeOutBack" },
      opacity: { from: 0, to: 1, duration: 0.12 },
    },
  },
};

/** The `shout` look for a single hand-placed word: Anton, thick stroke, pop. */
export const SHOUT_WORD_TEMPLATE: KinoTemplate = {
  id: "shout-word",
  type: "text",
  props: {
    fontSize: 96,
    fontColor: "#ffffff",
    fontFile: bundledAsset("Anton-Regular.ttf") ?? "Anton-Regular.ttf",
    textAlign: "center",
    stroke: { color: "#000000", width: 7 },
    animation: {
      scale: { from: 0.85, to: 1, duration: 0.18, easing: "easeOutBack" },
      opacity: { from: 0, to: 1, duration: 0.12 },
    },
  },
};

/**
 * Bold reading block: Inter Bold sentence text with a thin separating stroke.
 * The workhorse for narration lines you place yourself — pair with a
 * `maxWidth` (or let the element wrap at the frame width you pass).
 */
export const BOLD_BLOCK_TEMPLATE: KinoTemplate = {
  id: "bold-block",
  type: "text",
  props: {
    fontSize: 56,
    fontColor: "#ffffff",
    fontFile: bundledAsset("Inter-Bold.ttf") ?? "Inter-Bold.ttf",
    textAlign: "center",
    lineHeight: 1.15,
    stroke: { color: "#000000", width: 4 },
    animation: {
      opacity: { from: 0, to: 1, duration: 0.12 },
    },
  },
};

/** Quiet line: Inter regular, thin outline — the `plain` look for `text()`. */
export const SOFT_LINE_TEMPLATE: KinoTemplate = {
  id: "soft-line",
  type: "text",
  props: {
    fontSize: 44,
    fontColor: "#ffffff",
    fontFile: bundledAsset("Inter-Regular.ttf") ?? "Inter-Regular.ttf",
    textAlign: "center",
    lineHeight: 1.25,
    stroke: { color: "#000000", width: 3 },
    animation: {
      opacity: { from: 0, to: 1, duration: 0.12 },
    },
  },
};

/** Title / end-card word: Anton at card size, settled shadow, gentle settle. */
export const TITLE_CARD_TEMPLATE: KinoTemplate = {
  id: "title-card",
  type: "text",
  props: {
    fontSize: 84,
    fontColor: "#ffffff",
    fontFile: bundledAsset("Anton-Regular.ttf") ?? "Anton-Regular.ttf",
    textAlign: "center",
    stroke: { color: "#000000", width: 7 },
    shadow: { color: "#000000", x: 0, y: 6 },
    animation: {
      scale: { from: 0.95, to: 1, duration: 0.3, easing: "easeOut" },
      opacity: { from: 0, to: 1, duration: 0.2 },
    },
  },
};

/**
 * Impact word with teeth: Anton with an elastic overshoot scale-in, for the
 * one word a scene turns on. The overshoot is the point — a timid ease-out
 * reads as nothing at Shorts cut rates.
 */
export const ELASTIC_WORD_TEMPLATE: KinoTemplate = {
  id: "elastic-word",
  type: "text",
  props: {
    fontSize: 116,
    fontColor: "#ffffff",
    fontFile: bundledAsset("Anton-Regular.ttf") ?? "Anton-Regular.ttf",
    textAlign: "center",
    stroke: { color: "#000000", width: 8 },
    shadow: { color: "#000000", x: 0, y: 6 },
    animation: {
      scale: { from: 0.6, to: 1, duration: 0.5, easing: "easeOutElastic" },
      opacity: { from: 0, to: 1, duration: 0.12 },
    },
  },
};

/**
 * Giant serif-italic word for behind-subject stacks — the elegant
 * talking-head look ("coffee" behind the head). Pale lime, no stroke; the
 * bundled Playfair Display Italic file *is* the italic face, so it draws
 * correctly on both engines with no font-style axis. Place it high and run
 * the subject cut-out (or a still alpha PNG) over the middle.
 */
export const BILLBOARD_SERIF_TEMPLATE: KinoTemplate = {
  id: "billboard-serif",
  type: "text",
  props: {
    fontSize: 176,
    fontColor: "#d9f99d",
    fontFile:
      bundledAsset("fonts/PlayfairDisplay-700Italic.ttf") ??
      "fonts/PlayfairDisplay-700Italic.ttf",
    textAlign: "center",
    shadow: { color: "#a3e635", blur: 22 },
    animation: {
      scale: { from: 0.98, to: 1, duration: 0.45, easing: "easeOut" },
      opacity: { from: 0, to: 1, duration: 0.35 },
    },
  },
};

/**
 * Pill caption text: navy medium sans on white. With `box: true` the box
 * corners are square in both engines — for a true pill, layer a
 * rounded-rect shape (`radius` = half its height, white fill) behind the
 * text and pass `box: false` per element.
 */
export const PILL_CAPTION_TEMPLATE: KinoTemplate = {
  id: "pill-caption",
  type: "text",
  props: {
    fontSize: 42,
    fontColor: "#17203a",
    fontFile:
      bundledAsset("fonts/Montserrat-600.ttf") ?? "fonts/Montserrat-600.ttf",
    textAlign: "center",
    box: true,
    boxColor: "#ffffff",
    boxPadding: 16,
    animation: {
      opacity: { from: 0, to: 1, duration: 0.15 },
    },
  },
};

/** Small sans label — the quiet "not weak" eyebrow over a talking head. */
export const EYEBROW_TEMPLATE: KinoTemplate = {
  id: "eyebrow",
  type: "text",
  props: {
    fontSize: 34,
    fontColor: "#ffffff",
    fontFile: bundledAsset("Inter-Regular.ttf") ?? "Inter-Regular.ttf",
    textAlign: "left",
    animation: {
      opacity: { from: 0, to: 1, duration: 0.2 },
    },
  },
};

/**
 * Giant formal-script word for behind-subject stacks — the flowing cursive
 * alternative to `billboard-serif`, with a lime glow halo (`shadow.blur`,
 * frame engine). Great Vibes is bundled; place it high and run the subject
 * cut-out (or a still alpha PNG) over the middle. Script faces render small
 * for their nominal size, hence 210px.
 */
export const BILLBOARD_SCRIPT_TEMPLATE: KinoTemplate = {
  id: "billboard-script",
  type: "text",
  props: {
    fontSize: 210,
    fontColor: "#e9ffb8",
    fontFile:
      bundledAsset("fonts/GreatVibes-Regular.ttf") ??
      "fonts/GreatVibes-Regular.ttf",
    textAlign: "center",
    shadow: { color: "#a3e635", blur: 30 },
    animation: {
      scale: { from: 0.98, to: 1, duration: 0.45, easing: "easeOut" },
      opacity: { from: 0, to: 1, duration: 0.35 },
    },
  },
};

/** Every built-in text template, keyed by template id. */
export const TEXT_TEMPLATES: Record<string, KinoTemplate> = {
  [BILLBOARD_TEXT_TEMPLATE.id]: BILLBOARD_TEXT_TEMPLATE,
  [HOOK_WORD_TEMPLATE.id]: HOOK_WORD_TEMPLATE,
  [SHOUT_WORD_TEMPLATE.id]: SHOUT_WORD_TEMPLATE,
  [BOLD_BLOCK_TEMPLATE.id]: BOLD_BLOCK_TEMPLATE,
  [SOFT_LINE_TEMPLATE.id]: SOFT_LINE_TEMPLATE,
  [TITLE_CARD_TEMPLATE.id]: TITLE_CARD_TEMPLATE,
  [ELASTIC_WORD_TEMPLATE.id]: ELASTIC_WORD_TEMPLATE,
  [BILLBOARD_SERIF_TEMPLATE.id]: BILLBOARD_SERIF_TEMPLATE,
  [PILL_CAPTION_TEMPLATE.id]: PILL_CAPTION_TEMPLATE,
  [EYEBROW_TEMPLATE.id]: EYEBROW_TEMPLATE,
  [BILLBOARD_SCRIPT_TEMPLATE.id]: BILLBOARD_SCRIPT_TEMPLATE,
};

export type CaptionPresetName = keyof typeof CAPTION_PRESETS;

/** `true` when `name` is a built-in preset. */
export function isCaptionPresetName(name: string): name is CaptionPresetName {
  return Object.prototype.hasOwnProperty.call(CAPTION_PRESETS, name);
}

/** Share of the frame width a caption may occupy. Leaves a margin each side. */
const MAX_WIDTH_RATIO = 0.9;

/** Below this, text is too small to read and overflowing is the lesser evil. */
const MIN_FONT_SIZE = 24;

/**
 * Shrinks `fontSize` until the widest single word fits the frame.
 *
 * Wrapping handles most overflow, but a word cannot be split — "ELECTRIC"
 * at 96px in a condensed face still runs past a 720px frame. Rather than let
 * it clip, the font comes down. Measured with real glyph advances, because the
 * character-class estimator prices Anton wrong enough that a line it reports as
 * fitting is visibly cut off at both edges.
 *
 * Returns the original size when the widest word already fits, so a preset's
 * declared size is respected whenever it can be.
 */
export function fitFontSize(
  words: string[],
  fontSize: number,
  frameWidth: number,
  fontFile?: string,
  widthRatio: number = MAX_WIDTH_RATIO
): number {
  if (!words.length || frameWidth <= 0) return fontSize;
  const limit = frameWidth * widthRatio;

  const widest = words.reduce((a, b) => (b.length > a.length ? b : a), words[0]);

  let size = fontSize;
  // Measure at the candidate size; `measureText` is linear in font size, so the
  // first overflow could be solved directly, but a loop keeps it obvious and
  // handles any non-linearity in the metrics.
  while (size > MIN_FONT_SIZE) {
    const { width } = measureText(widest, { fontSize: size, fontFile });
    if (width <= limit) break;
    size -= 2;
  }
  return Math.max(MIN_FONT_SIZE, size);
}

/**
 * Wrapping width for a caption, in pixels.
 *
 * `maxWidth` is what the normalizer wraps to, so this has to be set on every
 * caption element — a preset that sets a large font and no `maxWidth` is
 * exactly the "runs off both edges" bug.
 */
export function captionMaxWidth(frameWidth: number): number {
  return Math.round(frameWidth * MAX_WIDTH_RATIO);
}

/**
 * Merges a preset under caller options, then fits the result to the frame.
 *
 * Shallow at the top level, but `text` is merged one level deep so a caller can
 * override just `text.shadow` without dropping the preset's stroke. The
 * resolved `fontFile` is replaced with an absolute path, because drawtext
 * resolves a bare name against its own search path and would not find the
 * bundled copy.
 *
 * `frameWidth` and `text` drive the fit. Without them the preset still
 * resolves, but a large font in a condensed face can overflow the frame —
 * which is why every caller that knows the composition should pass both.
 */
export function resolveCaptionPreset(
  name: CaptionPresetName,
  options: CaptionOptions = {},
  frameWidth?: number,
  text?: string
): CaptionOptions {
  const preset: CaptionPreset = CAPTION_PRESETS[name];

  const fontFile = preset.fontFile;
  const resolvedFont = fontFile ? (bundledAsset(fontFile) ?? fontFile) : undefined;

  const { preset: _ignored, widthRatio, ...callerOptions } = options as CaptionOptions & {
    preset?: string;
    widthRatio?: number;
  };

  const merged: CaptionOptions = {
    ...preset,
    ...callerOptions,
    text: {
      ...(preset.text ?? {}),
      ...(callerOptions.text ?? {}),
      ...(resolvedFont ? { fontFile: callerOptions.text?.fontFile ?? resolvedFont } : {}),
    },
  };

  const ratio = widthRatio ?? preset.widthRatio ?? MAX_WIDTH_RATIO;

  // `widthRatio` rides on the element so the normalizer can turn it into a
  // pixel `maxWidth` once the canvas size is known. Captions are built inside a
  // scene callback, before `build()`, so the frame width is not available here.
  const withRatio = {
    ...merged,
    text: { ...merged.text, widthRatio: ratio } as CaptionOptions["text"],
  };

  if (frameWidth === undefined || frameWidth <= 0) return withRatio;

  const limit = Math.round(frameWidth * ratio);

  // Only shrink when the text actually overflows. A preset's declared size is
  // respected whenever the line fits.
  const declared = callerOptions.fontSize ?? preset.fontSize;
  let fontSize = merged.fontSize;
  if (typeof declared === "number" && text) {
    fontSize = fitFontSize(text.split(/\s+/).filter(Boolean), declared, frameWidth, resolvedFont, ratio);
  }

  return {
    ...withRatio,
    fontSize,
    text: {
      ...withRatio.text,
      maxWidth: withRatio.text?.maxWidth ?? limit,
    },
  };
}



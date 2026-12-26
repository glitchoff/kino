import type { AudioTrack } from "./audio.js";
import type { ElementAnimation } from "./animation.js";

/**
 * The transition types kino names. Declared here so element transitions can use
 * them without importing `composition.ts`, which imports this file.
 */
export type KinoTransitionType =
  | "fade"
  | "slideLeft"
  | "slideRight"
  | "slideUp"
  | "slideDown"
  | "pushLeft"
  | "pushRight"
  | "pushUp"
  | "pushDown"
  | "wipeLeft"
  | "wipeRight"
  | "wipeUp"
  | "wipeDown"
  | "zoomIn"
  | "zoomOut"
  | "pageFlip"
  | "pageFlipUp";


/**
 * Per-element colour adjustment, applied before the element is composited.
 *
 * Ranges follow the usual conventions: `brightness` and `saturation` are
 * relative where 1 is unchanged, `contrast` likewise, `hue` is degrees, and
 * `gamma` is a multiplier where 1 is unchanged.
 */
export interface ColorAdjust {
  /** -1..1, where 0 is unchanged. Adds to every channel. */
  brightness?: number;
  /** 0..3, where 1 is unchanged. */
  contrast?: number;
  /** 0..3, where 1 is unchanged. 0 is greyscale. */
  saturation?: number;
  /** Degrees, -180..180. */
  hue?: number;
  /** 0.1..10, where 1 is unchanged. */
  gamma?: number;
  /** Black point lift per channel, -1..1. */
  lift?: number | [number, number, number];
  /** White point gain per channel, 0..2, where 1 is unchanged. */
  gain?: number | [number, number, number];
  /**
   * A `.cube` 3D LUT, applied before everything else in the grade.
   *
   * Paths resolve like any other asset, so remote URLs are staged and bundled
   * into the `.kino` file.
   */
  lut?: string;
  /** Interpolation between LUT lattice points. Default `tetrahedral`. */
  lutInterp?: "nearest" | "trilinear" | "tetrahedral" | "pyramid" | "prism";
  /**
   * Tonal curves, as control points from 0 to 1.
   *
   * ```ts
   * curves: { master: [[0, 0], [0.5, 0.62], [1, 1]] }
   * ```
   *
   * `master` shapes all three channels together; `red`/`green`/`blue` shape one
   * each and are how a colour cast is fixed or introduced. Points are sorted and
   * must stay inside 0..1; the curve between them is a spline, not a straight
   * line.
   */
  curves?: CurveSet;
  /**
   * Per-channel balance across shadows, midtones and highlights.
   *
   * Each is -1..1 and positive pushes towards that channel's primary. This is
   * the control that turns a neutral shot warm or cool without changing its
   * contrast.
   */
  balance?: {
    shadows?: [number, number, number];
    midtones?: [number, number, number];
    highlights?: [number, number, number];
    /** Keep brightness unchanged while shifting colour. Default false. */
    preserveLightness?: boolean;
  };
}

/** One curve: control points as `[input, output]` pairs, both 0..1. */
export type CurvePoints = Array<[number, number]>;

export interface CurveSet {
  /** All three channels together. */
  master?: CurvePoints;
  red?: CurvePoints;
  green?: CurvePoints;
  blue?: CurvePoints;
}

/** How an element composites onto what is already beneath it. */
export type BlendMode =
  | "normal"
  | "multiply"
  | "screen"
  | "overlay"
  | "softlight"
  | "hardlight"
  | "difference"
  | "exclusion"
  | "darken"
  | "lighten"
  | "add";

/**
 * A matte that limits where an element is visible.
 *
 * Masks apply to the element *after* it is positioned, so their coordinates are
 * frame coordinates: a bottom gradient fades the bottom of the frame wherever
 * the element happens to sit.
 */
export interface ElementMask {
  /** Built-in shapes. Coordinates are normalised to the frame. */
  shape?: "rect" | "ellipse" | "linear" | "polygon";
  /**
   * Polygon points as element-local coordinates from 0 to 1.
   * Used when `shape` is `"polygon"`.
   */
  points?: Array<[number, number]>;
  /** A gradient matte from a file: its luma becomes the element's alpha. */
  src?: string;
  /** Direction of a `linear` gradient. Default `down`. */
  direction?: "up" | "down" | "left" | "right";
  /** Softens the mask edge in pixels. Blurs the mask, not the element. */
  feather?: number;
  /** Swap inside and outside. */
  invert?: boolean;
}

export interface BaseElement {
  id?: string;
  x?: number | string;
  y?: number | string;
  offsetX?: number | string;
  offsetY?: number | string;
  startAt?: number | string;
  startTime?: number; // Internal normalized absolute composition start time
  duration?: number | string;
  sfx?: string | AudioTrack;
  zIndex?: number | string;
  animation?: ElementAnimation;
  /**
   * Brightness, contrast, saturation, hue, gamma, lift and gain.
   *
   * Called `grade` rather than `color` because `color` already means font
   * colour on text elements.
   */
  grade?: ColorAdjust;
  /**
   * Composite this element onto what is beneath with a blend mode. Default
   * `normal`, which is a plain alpha overlay.
   */
  blend?: BlendMode;
  /** Limit where this element is visible. */
  mask?: ElementMask;
  /**
   * Blur this element's own layer.
   *
   * A number is the Gaussian radius in pixels. `{ sigma, layers }` repeats the
   * filter, which reaches a heavier blur far cheaper than one large sigma —
   * three passes of 8 looks like one pass of 24. Blur runs after scaling, so
   * `sigma` is in pixels of the element as drawn, and the layer keeps its alpha,
   * so a blurred image fades at its edges instead of sitting in a black box.
   *
   * ```ts
   * blur: 20                                      // a soft backdrop
   * blur: { sigma: 10, layers: 3 }                // heavy, still fast
   * ```
   *
   * Not applied to preview renders, which use a smaller frame. Images, video and
   * shapes only — `drawtext` has no blur, and blurring a full-frame text layer
   * would blur the picture under the words.
   */
  blur?: number | { sigma?: number; layers?: number };
  /**
   * Blur fast movement the way a camera does.
   *
   * A number is the sub-frame sample count (4 is a good default, 8 is smooth,
   * 16 is diminishing returns). An object adds a `shutter`, the fraction of a
   * frame the shutter is open for — `0.5` is the film-standard 180°.
   */
  motionBlur?: number | { samples?: number; shutter?: number };
  /**
   * How this layer enters and leaves the frame, independently at each end.
   *
   * ```ts
   * transition: "fade"                       // fade in and out
   * transition: { in: "fade" }               // fade in only, hard cut out
   * transition: { out: "fade", duration: 0.8 }
   * transition: { in: "pageFlip" }          // the layer turns in like a page
   * ```
   *
   * Every `KinoTransitionType` is implemented per layer. A transition runs over
   * the element's own window unless `anchor: "scene"` is set, which measures the
   * ramps from the scene's start and end instead.
   */
  transition?: ElementTransitionInput;
  /**
   * Hand this layer over to another one, by id, with a single continuous motion.
   *
   * A `transition` moves a layer against whatever is beneath it. `transitionTo`
   * instead pairs two layers, so the outgoing one and the incoming one travel
   * together: this layer leaves exactly as `id` arrives, on one shared clock and
   * one shared easing, and the frame is never empty between them.
   *
   * ```ts
   * s.image(panelA, { id: "shot1", transitionTo: { id: "shot2", type: "slideLeft", duration: 0.2 } });
   * s.image(panelB, { id: "shot2", startAt: 1.8 });
   * ```
   *
   * The handover runs at the *end of this layer's window*, which is also when
   * the target must start. The four slides pair in both engines; `pageFlip`
   * and `pageFlipUp` pair in the frame engine only (a squeeze about the
   * shared edge — the ffmpeg path has no anisotropic scale, so it reports
   * and skips them). Other types fall back to a plain per-layer transition
   * and are reported.
   */
  transitionTo?: LayerHandover;
}

/**
 * A transition between two layers, declared on the outgoing one.
 *
 * Slides pair in both engines: the pair travels in lockstep, and a slide is
 * the one type where "A leaves while B arrives" has an obvious single motion.
 * `pageFlip`/`pageFlipUp` pair in the frame engine only, as a squeeze about
 * the shared edge.
 */
export interface LayerHandover {
  /** The `id` of the layer this one hands over to. */
  id: string;
  type: KinoTransitionType;
  /** Seconds. Default 0.2 — about six frames at 30 fps. */
  duration?: number | string;
}

/**
 * The ends a layer transition can be set on. `"both"` is shorthand for setting
 * the same type on each end.
 */
export type LayerTransitionDirection = KinoTransitionType | "both";

export interface LayerTransitionEnd {
  type: KinoTransitionType;
  /** Seconds. Falls back to the enclosing `duration`, then 0.5. */
  duration?: number | string;
}

export interface LayerTransition {
  /** How the layer arrives. Omit for a hard cut in. */
  in?: LayerTransitionDirection | LayerTransitionEnd;
  /** How the layer leaves. Omit for a hard cut out. */
  out?: LayerTransitionDirection | LayerTransitionEnd;
  /** Default length for both ends that do not set their own. */
  duration?: number | string;
  /**
   * What the ramps are measured against.
   *
   * `"element"` (the default) runs them over the element's own window,
   * `startAt` to `startAt + duration`. `"scene"` measures them from the scene's
   * start and end instead, so a panel that appears partway through a scene fades
   * out with the scene rather than early. Either way a ramp never exceeds the
   * element's window: it is clamped to what is actually on screen.
   */
  anchor?: "element" | "scene";
}

/** Shorthand accepted by the `transition` element option. */
export type ElementTransitionInput = KinoTransitionType | LayerTransition;

/** One word inside a caption line, timed relative to the element's start. */
export interface CaptionWord {
  /** The word as written. */
  word: string;
  /** Seconds from the element's `startAt` until the word begins. */
  at: number;
  /** Seconds the word is spoken. */
  duration: number;
}

/**
 * Per-word animation for the word being spoken. The entrance
 * (scale/y/rotate/opacity/scramble) plays while the word is current and
 * settles to identity; `activeScale` holds for the whole spoken span. Past
 * words rest at identity and future words draw plain, so the line never
 * reflows as the hot word advances. **Frame engine only.**
 */
export interface WordAnimSpec {
  /** Entrance length in seconds, from the word's start. Default 0.2. */
  duration?: number;
  /** Delay after the word starts, in seconds. Default 0. */
  delay?: number;
  easing?: import("./animation.js").Easing;
  /** Entrance scale: a number is the `from` settling to 1; `[from,to]` explicit. */
  scale?: number | [number, number];
  /** Entrance vertical offset in px: a number is the `from` settling to 0. */
  y?: number | [number, number];
  /** Entrance rotation in degrees: a number is the `from` settling to 0. */
  rotate?: number | [number, number];
  /** Entrance opacity: a number is the `from` settling to 1. */
  opacity?: number | [number, number];
  /**
   * Constant size multiplier while the word is spoken, e.g. 1.14 — what
   * `highlightScale` always meant. The line's gap reservation uses the
   * largest value across its words.
   */
  activeScale?: number;
  /**
   * Scramble-in: seconds cycling random glyphs before the word settles,
   * locking left-to-right (`true` uses `duration`).
   */
  scramble?: boolean | number;
  /** Per-letter stagger inside the word, seconds between letters. */
  stagger?: number;
  /**
   * Rotating-text motion: while this word is spoken, it cycles through these
   * phrases, flipping (squash-translate on Y) at each change. Pair with
   * `pill` for the boxed look. The line re-lays out every frame at the
   * currently shown phrase's width, so neighbours shift to fit — pass
   * `highlightWords` to rotate just a keyword inside a sentence.
   */
  rotateWords?: string[];
  /** Seconds each rotated phrase holds. Default 2.2. */
  interval?: number;
  /** Rounded pill fill drawn behind the word (e.g. `"#a855f7"`). */
  pill?: string;
}

/** `wordAnim` as authors write it: one spec, or a per-word factory. */
export type WordAnimInput =
  | WordAnimSpec
  | ((word: string, index: number) => WordAnimSpec | undefined);

/** Gradient text fill: stop list, or `{from,to,direction}` like gradient backgrounds. */
export type FontGradient =
  | string[]
  | { from: string; to: string; direction?: "horizontal" | "vertical" | "diagonal" };

export interface TextElement extends BaseElement {
  type?: "text";
  content: string;
  /**
   * Caption words. When set, the pipeline draws `content` once in `fontColor`
   * and then re-draws it clipped to each word, in `highlight`, for as long as
   * that word is spoken — a karaoke sweep. Builder-only; `content` is still
   * the full line, so the element renders sensibly without it.
   */
  captionWords?: CaptionWord[];
  /**
   * Which renderer draws this text. Set by `captions(..., { render })`; read by
   * the GPU caption pass. `undefined` means "whatever the render options say",
   * which defaults to `drawtext`.
   */
  render?: "drawtext" | "gpu" | "auto";
  /** Colour used for the word being spoken. Default `#38bdf8`. */
  highlight?: string;
  /**
   * Size multiplier for the word being spoken, e.g. `1.15`. Default `1`.
   *
   * The line lays every word out at its *scaled* width and draws the word
   * centred in that slot, so a larger hot word never runs into its neighbours
   * and the line does not reflow as the hot word advances. **Frame engine
   * only.**
   */
  highlightScale?: number;
  /**
   * Per-word animation for the spoken word (entrance scale/offset/rotation,
   * scramble-in, letter stagger, activeScale). A spec applies to every word;
   * a function picks per word. Sugar fields `highlightScale` /
   * `highlightScramble` merge under it. Frame engine only.
   */
  wordAnim?: WordAnimInput;
  /**
   * Words (case/punctuation-insensitive) that `wordAnim` applies to — the
   * keyword-highlight selection. Unlisted words stay plain. With no other
   * animation options this defaults to a scramble-in with a slight size
   * bump. Frame engine only.
   */
  highlightWords?: string[];
  fontSize?: number | string;
  fontColor?: string;
  /**
   * Gradient fill for the text, across the whole text box: a stop list
   * (`["#f0abfc", "#a5b4fc"]`, evenly spaced) or a `{ from, to, direction }`
   * pair like gradient backgrounds. `direction` defaults to `"horizontal"`.
   * The karaoke `highlight` colour still wins on the spoken word.
   * **Frame engine only.**
   */
  fontGradient?: FontGradient;
  fontFile?: string;
  /**
   * Bundled family by name (`"Bebas Neue"`, `"Poppins"`, … — see
   * `listBundledFonts()`). Resolved to a bundled `fontFile` by the
   * normalizer, so both engines draw the same face. An explicit `fontFile`
   * wins.
   */
  fontFamily?: string;
  box?: boolean;
  boxColor?: string;
  boxPadding?: number | string;
  maxWidth?: number | string;
  /**
   * Fraction of the frame width the text may occupy, `0`–`1`.
   *
   * Builder-only convenience for captions: resolved to a pixel `maxWidth` by
   * the normalizer, which is the first place the canvas size is known. Prefer
   * this over `maxWidth` when the same element may render at more than one
   * frame size (previews do).
   */
  widthRatio?: number;
  textAlign?: "left" | "center" | "right";
  lineHeight?: number | string;
  /**
   * CSS font-style/weight shorthand prefixed to the font string, e.g.
   * `"italic"`, `"700"`, `"italic 700"`. Resolved against the `fontFile`
   * face. **Frame engine only** — `drawtext` has no style axis, so the
   * ffmpeg engine warns and ignores it.
   */
  fontStyle?: string;
  /**
   * Extra space after each character, in pixels. **Frame engine only** —
   * `drawtext` has no letter-spacing axis, so the ffmpeg engine warns and
   * ignores it.
   */
  letterSpacing?: number;
  /** Draw the text in ALL CAPS. Frame-engine transform of the content. */
  uppercase?: boolean;
  /** Underline each word. **Frame engine only.** */
  underline?: boolean;
  stroke?: {
    color: string;
    width: number | string;
  };
  shadow?: {
    color: string;
    x?: number | string;
    y?: number | string;
    /**
     * Blur radius (px) turning the shadow into a glow halo. Frame engine
     * only (canvas `shadowBlur`); the ffmpeg path draws the hard offset
     * shadow and ignores `blur`.
     */
    blur?: number;
  };
}

export type MediaFit = "contain" | "cover" | "fill" | "none";

/**
 * A drawn shape: rectangle, ellipse or line.
 *
 * Rasterised to a PNG once at compile time and then overlaid like an image, so
 * it needs no browser and costs one file. Agents used to fake these with `html`
 * elements, which drags in Chrome or Obscura and renders slightly differently
 * between them.
 */
export interface ShapeElement extends BaseElement {
  type: "shape";
  shape: "rect" | "ellipse" | "line";
  width: number | string;
  height: number | string;
  /** Interior colour. Omit or `"transparent"` for an outline only. */
  fill?: string;
  /** Border colour. */
  stroke?: string;
  /** Border thickness in pixels. */
  strokeWidth?: number | string;
  /** Corner radius for `rect`. Clamped to half the shorter side. */
  radius?: number | string;
  /** Line end points, relative to the shape's own box. Only for `shape: "line"`. */
  x1?: number | string;
  y1?: number | string;
  x2?: number | string;
  y2?: number | string;
}

// Backward compatible alias
export type ObjectFit = MediaFit;

/** Chroma key (green/blue screen) options for image and video layers. */
export interface ChromaKeyConfig {
  /** Key colour to remove. `"green"`, `"#00ff00"`… Defaults to green. */
  color?: string;
  /** 0–1 similarity: how close to the key colour counts as background. Default 0.01. */
  similarity?: number | string;
  /** 0–1 blend: softens the edge between keyed and kept pixels. Default 0. */
  blend?: number | string;
  /** Removes colour bleed from the key colour on the subject. Default false. */
  despill?: boolean;
}

/** Background-removal engine. Short aliases are accepted by the normalizer. */
export type RemoveBgEngine = "u2net" | "silueta" | "birefnet-lite";

/**
 * Which device runs the matting model.
 *
 * `"auto"` (default) tries CUDA first and falls back to CPU when no CUDA
 * provider/GPU is available — so a composition renders anywhere, just
 * slower on CPU-only machines. `"cuda"` still falls back to CPU rather than
 * failing the render; `"cpu"` forces CPU. The `KINO_BG_DEVICE` environment
 * variable overrides this when the option is left unset.
 */
export type RemoveBgDevice = "auto" | "cuda" | "cpu";

export interface RemoveBgConfig {
  /** Which matting model to use. Default `"u2net"`. */
  engine?: RemoveBgEngine;
  /** Inference device: `"auto"` (CUDA→CPU), `"cuda"`, or `"cpu"`. Default `"auto"`. */
  device?: RemoveBgDevice;
}

export type RemoveBgOption = boolean | RemoveBgEngine | RemoveBgConfig;

export interface ImageElement extends BaseElement {
  type: "image";
  src: string;
  width?: number | string;
  height?: number | string;
  fit?: MediaFit;
  /** Key out a background colour. `true` keys green with defaults. */
  chromaKey?: boolean | ChromaKeyConfig;
  /**
   * Remove the image background and keep the subject as alpha. `true` uses
   * the default engine; pass an engine name to pick one. The model is
   * downloaded on first use and cached locally (not bundled).
   */
  removeBg?: RemoveBgOption;
}

export interface HtmlElement extends BaseElement {
  type: "html";
  html: string;
  css?: string;
  width: number | string;
  height: number | string;
  fit?: MediaFit;
  backgroundColor?: string;
  deviceScaleFactor?: number | string;
}

export interface VideoElement extends BaseElement {
  type: "video";
  src: string;
  /** Ranges to remove, in seconds. Picture and sound cut at the same points. */
  cuts?: [number | string, number | string][];
  /** Ranges to keep, instead of `cuts`. */
  keep?: [number | string, number | string][];
  /**
   * Playback rate. `2` is twice as fast, `0.5` half speed. Picture **and**
   * sound are retimed together, and the element's duration shrinks by the
   * factor. Applies after `cuts`/`keep`.
   */
  speed?: number;

  // Layout
  width?: number | string;
  height?: number | string;
  fit?: MediaFit;

  // Source playback
  trimStart?: number | string;
  /**
   * Where to stop reading the source. Duration is derived from it when
   * `duration` is unset, so `{ trimStart: "0:32", trimEnd: "0:45" }` plays 13s.
   */
  trimEnd?: number | string;
  loop?: boolean;
  volume?: number | string;
  /** Key out a background colour (green/blue screen). `true` keys green. */
  chromaKey?: boolean | ChromaKeyConfig;
  /** @internal Keep this layer's alpha through the media chain. */
  preserveAlpha?: boolean;
}

export type ElementInput = TextElement | ImageElement | HtmlElement | VideoElement | ShapeElement;

// Backward compatible alias
export type TextOverlay = TextElement;

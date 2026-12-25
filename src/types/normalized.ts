import type { ColorAdjust, MediaFit, WordAnimSpec } from "./elements.js";
export interface NormalizedFontGradient {
  stops: string[];
  direction: "horizontal" | "vertical" | "diagonal";
}
import type { ChromaKey } from "../pipeline/elements/media.js";
import type { BackgroundConfig } from "./background.js";
import type { SceneAlignment } from "./composition.js";
import type { Easing } from "./animation.js";
import type { IsolateStem } from "./audio.js";

export interface NormalizedAnimationValue {
  from: number;
  to: number;
  duration: number;
  delay?: number;
  easing?: Easing;
  /**
   * Multi-keyframe track, normalized to plain numbers. When present it
   * takes precedence over from/to in both engines.
   */
  keyframes?: { at: number; value: number; easing?: Easing }[];
}

export interface NormalizedElementAnimation {
  opacity?: NormalizedAnimationValue;
  x?: NormalizedAnimationValue;
  y?: NormalizedAnimationValue;
  scale?: NormalizedAnimationValue;
  /** Degrees around the element centre. Frame engine only (ignored by ffmpeg). */
  rotate?: NormalizedAnimationValue;
}

export interface NormalizedAudioTrack {
  /** Always a real file path or URL: `tts()` specs are resolved before compile. */
  src: string;
  /**
   * Several cuts joined into one track. When present, `src` is the first
   * segment's source and the compiler allocates an input per segment.
   */
  segments?: { src: string; offset?: number; duration?: number }[];
  /** Playback rate; the track's audible length shrinks by this factor. */
  speed?: number;
  /** Keep one stem of a separated track. Resolved to a file before compile. */
  isolate?: IsolateStem;
  /** Execution provider for separation; CPU when absent. */
  isolateDevice?: string;
  /** Where `save` writes stems, and in what form. */
  isolateSave?: { dir: string; format: "mp3" | "wav"; bitrate?: number };
  /** Names this track so another can duck under it. */
  id?: string;
  startTime: number;
  offset?: number;
  duration?: number;
  volume?: number;
  loop?: boolean;
  fadeIn?: number;
  fadeOut?: number;
  /** Resolved ducking config; `undefined` when the track is not ducked. */
  duck?: {
    by: string[];
    amount: number;
    attack: number;
    release: number;
    threshold: number;
    /** VAD-driven gating options; `undefined` means raw sidechain level. */
    vad?: { threshold: number; minSilence: number; minSpeech: number; pad: number };
  };
  /**
   * True when this track is speech — a `tts()` track or `s.say()`. Set during
   * normalization so `duck: true` knows what to listen to.
   */
  speech?: boolean;
}

export interface NormalizedBaseElement {
  id?: string;
  x?: number | string;
  y?: number | string;
  offsetX?: number;
  offsetY?: number;
  startAt: number;
  startTime: number;
  duration?: number;
  sfx?: string | NormalizedAudioTrack;
  zIndex?: number;
  animation?: NormalizedElementAnimation;
  /** Per-element brightness/contrast/saturation/hue/gamma/lift/gain. */
  grade?: import("./elements.js").ColorAdjust;
}

export interface NormalizedCaptionWord {
  word: string;
  at: number;
  duration: number;
}

export interface NormalizedTextElement extends NormalizedBaseElement {
  type: "text";
  content: string;
  /** Per-word karaoke timings, relative to `startAt`. */
  captionWords?: NormalizedCaptionWord[];
  /** Colour of the word being spoken. */
  highlight?: string;
  /** Size multiplier for the word being spoken. Sugar for `wordAnims[].activeScale`. */
  highlightScale?: number;
  /**
   * Resolved per-word animation specs, parallel to `captionWords`. Sugar
   * (`highlightScale`, `highlightScramble`) is folded in by the normalizer.
   * Frame engine only.
   */
  wordAnims?: WordAnimSpec[];
  fontSize?: number;
  fontColor?: string;
  /** Gradient fill across the text box. Frame engine only. */
  fontGradient?: NormalizedFontGradient;
  fontFile?: string;
  box?: boolean;
  boxColor?: string;
  boxPadding?: number;
  maxWidth?: number;
  textAlign?: "left" | "center" | "right";
  lineHeight?: number;
  /** CSS style/weight shorthand (`"italic"`, `"700"`). Frame engine only. */
  fontStyle?: string;
  /** Extra pixels after each character. Frame engine only. */
  letterSpacing?: number;
  /** Uppercase transform applied at draw time. Frame engine only. */
  uppercase?: boolean;
  /** Underline each word. Frame engine only. */
  underline?: boolean;
  stroke?: {
    color: string;
    width: number;
  };
  shadow?: {
    color: string;
    x?: number;
    y?: number;
    /** Glow blur radius (px). Frame engine only; ignored by the ffmpeg path. */
    blur?: number;
  };
}

export interface NormalizedImageElement extends NormalizedBaseElement {
  type: "image";
  src: string;
  width?: number;
  height?: number;
  fit?: MediaFit;
  chromaKey?: ChromaKey;
  /** Resolved background-removal engine, when requested. */
  removeBg?: import("./elements.js").RemoveBgEngine;
  /** Keep the source alpha through the media chain. */
  preserveAlpha?: boolean;
}

export interface NormalizedHtmlElement extends NormalizedBaseElement {
  type: "html";
  html: string;
  css?: string;
  width: number;
  height: number;
  fit?: MediaFit;
  backgroundColor?: string;
  deviceScaleFactor?: number;
}

import type { CutRange } from "../pipeline/cut-ranges.js";

export interface NormalizedVideoElement extends NormalizedBaseElement {
  type: "video";
  src: string;
  width?: number;
  height?: number;
  fit?: MediaFit;
  trimStart?: number;
  trimEnd?: number;
  /** Ranges to remove from the clip, resolved to seconds. */
  cuts?: CutRange[];
  /** Ranges to keep, resolved to seconds. */
  keep?: CutRange[];
  /** Playback rate; the element's duration shrinks by this factor. */
  speed?: number;
  loop?: boolean;
  volume?: number;
  chromaKey?: ChromaKey;
  /** Keep the source alpha through the media chain. */
  preserveAlpha?: boolean;
}

/**
 * A shape. `src` is filled in at compile time with the rasterised PNG, at which
 * point the element is overlaid exactly like an image.
 */
export interface NormalizedShapeElement extends NormalizedBaseElement {
  type: "shape";
  shape: "rect" | "ellipse" | "line";
  width: number;
  height: number;
  fill?: string;
  stroke?: string;
  strokeWidth?: number;
  radius?: number;
  x1?: number;
  y1?: number;
  x2?: number;
  y2?: number;
  /** Set by the compiler once the PNG exists. */
  src?: string;
}

export type NormalizedElement =
  | NormalizedTextElement
  | NormalizedImageElement
  | NormalizedHtmlElement
  | NormalizedVideoElement
  | NormalizedShapeElement;

export interface NormalizedTransition {
  type: string;
  duration: number;
}

export interface NormalizedScene {
  id: string;
  startTime: number;
  duration: number;
  background: BackgroundConfig;
  elements: NormalizedElement[];
  transition?: NormalizedTransition;
  /** How the transition affects this scene's start. Default `"overlap"`. */
  align?: SceneAlignment;
}

export interface NormalizedComposition {
  width: number;
  height: number;
  duration: number;
  fps: number;
  background: BackgroundConfig;
  elements: NormalizedElement[];
  scenes: NormalizedScene[];
  audio: NormalizedAudioTrack[];
  /** A grade applied once to the finished frame. */
  grade?: ColorAdjust;
}

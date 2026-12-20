import type {
  NormalizedElement,
  NormalizedTextElement,
  NormalizedImageElement,
  NormalizedHtmlElement,
  NormalizedVideoElement,
  NormalizedShapeElement,
} from "../types/normalized.js";
import type { ImageElement } from "../types/elements.js";
import { normalizeChromaKey } from "../pipeline/elements/media.js";
import { normalizeRemoveBg } from "../pipeline/remove-bg.js";
import type { CutRange } from "../pipeline/cut-ranges.js";
import { measureText } from "../measure/index.js";
import { resolveBundledFont } from "../fonts.js";
import {
  parseDuration,
  parseLineHeight,
  parsePixels,
  parseScale,
  parseVolume,
} from "./unit-parser.js";

/** Resolve author `fontGradient` (stop list or `{from,to}`) to normalized stops+direction. */
export function normalizeFontGradient(g: unknown) {
  if (Array.isArray(g) && g.length >= 2 && g.every((s) => typeof s === "string" && s))
    return { stops: [...g], direction: "horizontal" as const };
  if (g && typeof g === "object") {
    const o = g as { from?: unknown; to?: unknown; direction?: unknown };
    if (typeof o.from === "string" && o.from && typeof o.to === "string" && o.to)
      return {
        stops: [o.from, o.to],
        direction: (o.direction === "vertical" || o.direction === "diagonal" ? o.direction : "horizontal") as
          | "horizontal" | "vertical" | "diagonal",
      };
  }
  return undefined;
}

function getCharWidth(char: string, fontSize: number): number {
  if ("WwM@#%&".includes(char)) return fontSize * 0.8;
  if ("ilmI'|!.,:;()[]{}t-`".includes(char)) return fontSize * 0.28;
  if (char >= "A" && char <= "Z") return fontSize * 0.65;
  if (char === " ") return fontSize * 0.3;
  return fontSize * 0.52;
}

export function estimateTextWidth(text: string, fontSize: number): number {
  let width = 0;
  for (const ch of text) {
    width += getCharWidth(ch, fontSize);
  }
  return width;
}

export function wrapText(content: string, fontSize: number, maxWidth?: number): string {
  if (!maxWidth || maxWidth <= 0 || !content) return content;

  const existingLines = content.split("\n");
  const wrappedLines: string[] = [];

  for (const line of existingLines) {
    if (estimateTextWidth(line, fontSize) <= maxWidth) {
      wrappedLines.push(line);
      continue;
    }
    const words = line.split(" ");
    let currentLine = "";
    for (const word of words) {
      if (!currentLine) {
        currentLine = word;
      } else {
        const testLine = `${currentLine} ${word}`;
        if (estimateTextWidth(testLine, fontSize) <= maxWidth) {
          currentLine = testLine;
        } else {
          wrappedLines.push(currentLine);
          currentLine = word;
        }
      }
    }
    if (currentLine) wrappedLines.push(currentLine);
  }

  return wrappedLines.join("\n");
}

/**
 * Rendered width of `text`, from the font's real advance table when possible.
 *
 * Falls back to the character-class estimator when no font file is given, which
 * is what {@link estimateTextWidth} does — so callers that do not know the font
 * behave exactly as before.
 */
function textWidth(text: string, fontSize: number, fontFile?: string): number {
  if (!fontFile) return estimateTextWidth(text, fontSize);
  return measureText(text, { fontSize, fontFile }).width;
}

/**
 * {@link wrapText}, measuring with real glyph advances when a font is known.
 *
 * Same greedy algorithm and the same "a word longer than the line stays on its
 * own line" behaviour, so only the measurement differs. The estimate is kept as
 * the fallback because it needs no font file and never throws.
 */
export function wrapTextMeasured(
  content: string,
  fontSize: number,
  maxWidth?: number,
  fontFile?: string
): string {
  if (!maxWidth || maxWidth <= 0 || !content || !fontFile) {
    return wrapText(content, fontSize, maxWidth);
  }

  const wrappedLines: string[] = [];
  for (const line of content.split("\n")) {
    if (textWidth(line, fontSize, fontFile) <= maxWidth) {
      wrappedLines.push(line);
      continue;
    }
    let current = "";
    for (const word of line.split(" ")) {
      if (!current) {
        current = word;
      } else if (textWidth(`${current} ${word}`, fontSize, fontFile) <= maxWidth) {
        current = `${current} ${word}`;
      } else {
        wrappedLines.push(current);
        current = word;
      }
    }
    if (current) wrappedLines.push(current);
  }
  return wrappedLines.join("\n");
}

function normalizeAnimation(anim: any, sceneDuration?: number): any {
  if (!anim) return undefined;
  const normalized: any = {};
  const channels = ["opacity", "x", "y", "scale", "rotate"] as const;
  for (const ch of channels) {
    if (!anim[ch]) continue;
    const channelVal = anim[ch];
    const duration = parseDuration(channelVal.duration, sceneDuration) ?? 0;
    const delay = parseDuration(channelVal.delay, sceneDuration);
    const num = (ch === "opacity" ? parseVolume : parsePixels) as (v: unknown) => number | undefined;
    let from = channelVal.from;
    let to = channelVal.to;
    if (ch === "opacity") {
      from = parseVolume(from) ?? (typeof from === "number" ? from : 0);
      to = parseVolume(to) ?? (typeof to === "number" ? to : 1);
    } else {
      from = parsePixels(from) ?? (typeof from === "number" ? from : 0);
      to = parsePixels(to) ?? (typeof to === "number" ? to : 0);
    }
    normalized[ch] = {
      ...channelVal,
      duration,
      delay,
      from,
      to,
    };
    // Multi-keyframe tracks: normalize each point the same way from/to are,
    // so the frame engine samples numbers, not raw author strings. The
    // ffmpeg compiler re-parses either form, and sorting is left to the
    // samplers (both sort), keeping author order intact here.
    if (Array.isArray(channelVal.keyframes)) {
      normalized[ch].keyframes = channelVal.keyframes.map((kf: any) => ({
        at: parseDuration(kf.at, sceneDuration) ?? 0,
        value: num(kf.value) ?? (typeof kf.value === "number" ? kf.value : 0),
        ...(kf.easing ? { easing: kf.easing } : {}),
      }));
    }
  }
  return normalized;
}

export interface NormalizeElementOptions {
  canvasWidth?: number;
  canvasHeight?: number;
  sceneDuration?: number;
}

export function normalizeElement(elem: any, options: NormalizeElementOptions = {}): NormalizedElement {
  if (!elem) {
    return { type: "text", content: "", startAt: 0, startTime: 0, duration: 0 };
  }

  const { canvasWidth, canvasHeight, sceneDuration } = options;

  const startAt = parseDuration(elem.startAt ?? elem.startTime, sceneDuration) ?? 0;
  const duration = parseDuration(elem.duration, sceneDuration);
  const zIndex = parsePixels(elem.zIndex);
  const animation = normalizeAnimation(elem.animation, sceneDuration);
  const offsetX = parsePixels(elem.offsetX, canvasWidth);
  const offsetY = parsePixels(elem.offsetY, canvasHeight);
  // A colour adjustment is carried through as written; the compiler turns it
  // into filters, and validation rejects nonsense before that point.
  const colorAdjust = elem.grade ? { ...elem.grade } : undefined;
  // Blend and mask are passed through untouched; the compiler owns their
  // meaning, and validation rejects unknown modes before this point.
  const compositing = {
    // `id` names the layer so another one can reference it — `transitionTo`
    // looks its target up by id. Dropping it here made every handover fail its
    // lookup, because by compile time no layer had a name.
    ...(elem.id !== undefined ? { id: elem.id } : {}),
    ...(elem.blend ? { blend: elem.blend } : {}),
    ...(elem.mask ? { mask: { ...elem.mask } } : {}),
    ...(elem.blur !== undefined ? { blur: elem.blur } : {}),
    ...(elem.motionBlur !== undefined ? { motionBlur: elem.motionBlur } : {}),
    ...(elem.transition !== undefined ? { transition: elem.transition } : {}),
    ...(elem.transitionTo !== undefined ? { transitionTo: elem.transitionTo } : {}),
  };

  const rawWidth = parsePixels(elem.width, canvasWidth);
  const rawHeight = parsePixels(elem.height, canvasHeight);

  if (elem.type === "shape") {
    const shape: NormalizedShapeElement = {
      type: "shape",
      ...(colorAdjust ? { grade: colorAdjust } : {}),
      ...compositing,
      shape: elem.shape === "ellipse" || elem.shape === "line" ? elem.shape : "rect",
      width: rawWidth ?? 0,
      height: rawHeight ?? 0,
      fill: elem.fill,
      stroke: elem.stroke,
      strokeWidth: parsePixels(elem.strokeWidth) ?? 0,
      radius: parsePixels(elem.radius) ?? 0,
      x1: parsePixels(elem.x1),
      y1: parsePixels(elem.y1),
      x2: parsePixels(elem.x2),
      y2: parsePixels(elem.y2),
      x: elem.x,
      y: elem.y,
      offsetX,
      offsetY,
      startAt,
      startTime: parseDuration(elem.startTime) ?? 0,
      duration,
      sfx: elem.sfx,
      zIndex,
      animation,
    };
    if (shape.width <= 0 || shape.height <= 0) {
      throw new Error(
        `ShapeElement needs a positive width and height (got ${shape.width}x${shape.height}).`
      );
    }
    return shape;
  }

  if (elem.type === "image") {
    const removeBg = normalizeRemoveBg((elem as ImageElement).removeBg);
    const img: NormalizedImageElement = {
      type: "image",
      ...(colorAdjust ? { grade: colorAdjust } : {}),
      ...compositing,
      src: elem.src || "",
      x: elem.x,
      y: elem.y,
      offsetX,
      offsetY,
      width: rawWidth,
      height: rawHeight,
      fit: elem.fit,
      chromaKey: normalizeChromaKey(elem.chromaKey),
      ...(removeBg ? { removeBg, preserveAlpha: true } : {}),
      startAt,
      startTime: parseDuration(elem.startTime) ?? 0,
      duration,
      sfx: elem.sfx,
      zIndex,
      animation,
    };
    return img;
  }

  if (elem.type === "html") {
    const html: NormalizedHtmlElement = {
      type: "html",
      ...(colorAdjust ? { grade: colorAdjust } : {}),
      ...compositing,
      html: elem.html || "",
      css: elem.css,
      width: rawWidth ?? 0,
      height: rawHeight ?? 0,
      fit: elem.fit,
      backgroundColor: elem.backgroundColor,
      deviceScaleFactor: parseScale(elem.deviceScaleFactor),
      x: elem.x,
      y: elem.y,
      offsetX,
      offsetY,
      startAt,
      startTime: parseDuration(elem.startTime) ?? 0,
      duration,
      sfx: elem.sfx,
      zIndex,
      animation,
    };
    return html;
  }

  if (elem.type === "video") {
    const fit = elem.fit ?? "contain";
    const trimStart = parseDuration(elem.trimStart);
    const trimEnd = parseDuration(elem.trimEnd);
    if (trimStart !== undefined && trimEnd !== undefined && trimEnd <= trimStart) {
      throw new Error(
        `Video element trimEnd (${elem.trimEnd}) must be greater than trimStart (${elem.trimStart}).`
      );
    }
    // An explicit duration wins; otherwise trimEnd defines how long the clip
    // plays. `"0:32"`..`"0:45"` is 13s, which is what an author expects.
    const videoDuration =
      duration ?? (trimStart !== undefined && trimEnd !== undefined ? trimEnd - trimStart : undefined);
    const vid: NormalizedVideoElement = {
      type: "video",
      ...(colorAdjust ? { grade: colorAdjust } : {}),
      ...compositing,
      src: elem.src || "",
      x: elem.x,
      y: elem.y,
      offsetX,
      offsetY,
      width: rawWidth,
      height: rawHeight,
      fit,
      trimStart,
      trimEnd,
      ...(Array.isArray(elem.cuts) && elem.cuts.length
        ? {
            cuts: (elem.cuts as [number | string, number | string][]).map(
              ([a, b]): CutRange => [parseDuration(a) ?? 0, parseDuration(b) ?? 0]
            ),
          }
        : {}),
      ...(Array.isArray(elem.keep) && elem.keep.length
        ? {
            keep: (elem.keep as [number | string, number | string][]).map(
              ([a, b]): CutRange => [parseDuration(a) ?? 0, parseDuration(b) ?? 0]
            ),
          }
        : {}),
      ...(elem.speed !== undefined ? { speed: elem.speed } : {}),
      loop: elem.loop,
      volume: parseVolume(elem.volume),
      chromaKey: normalizeChromaKey(elem.chromaKey),
      ...(elem.preserveAlpha ? { preserveAlpha: true } : {}),
      startAt,
      startTime: parseDuration(elem.startTime) ?? 0,
      duration: videoDuration,
      sfx: elem.sfx,
      zIndex,
      animation,
    };
    return vid;
  }

  const maxWidth = parsePixels(elem.maxWidth, canvasWidth);
  const lineHeight = parseLineHeight(elem.lineHeight, parsePixels(elem.fontSize, canvasHeight) ?? 48);
  const strokeWidth = parsePixels(elem.stroke?.width, canvasWidth);

  if (maxWidth !== undefined && maxWidth <= 0) {
    throw new Error(`Invalid TextElement 'maxWidth': ${elem.maxWidth}. Must be greater than 0.`);
  }
  if (lineHeight !== undefined && lineHeight <= 0) {
    throw new Error(`Invalid TextElement 'lineHeight': ${elem.lineHeight}. Must be greater than 0.`);
  }
  if (strokeWidth !== undefined && strokeWidth < 0) {
    throw new Error(`Invalid TextElement 'stroke.width': ${elem.stroke?.width}. Must be non-negative.`);
  }

  const rawContent = elem.content || "";
  const fontSize = parsePixels(elem.fontSize, canvasHeight);
  let effectiveFontSize = fontSize ?? 48;

  // A caption may declare how much of the frame it wants, rather than a pixel
  // width — the preset system does this, because it is built before the frame
  // size is known. Resolve it here, where the canvas is available.
  //
  // Without this a preset that sets a large font and a ratio wraps to nothing
  // and runs off both edges, which is exactly the bug the ratio exists to stop.
  const declaredRatio = (elem as { widthRatio?: number }).widthRatio;
  const resolvedMaxWidth =
    maxWidth ??
    (declaredRatio !== undefined && canvasWidth ? Math.round(canvasWidth * declaredRatio) : undefined);

  // Wrap with the *rendered* width, not the character-class estimate.
  //
  // `estimateTextWidth` prices every lowercase letter at 0.52em. That is close
  // for Inter and badly wrong for a condensed face like Anton (~0.38em), so a
  // caption it reports as fitting is visibly cut off at both edges. When a font
  // file is known, measure the real advances instead.
  //
  // A single word cannot be wrapped, so if it still overflows the frame the
  // font comes down until it fits — clipped text is worse than small text.
  // A bundled family name (or bare bundled filename) resolves here, once, so
  // both engines stage/register the same absolute file downstream.
  const fontFile = elem.fontFile ? resolveBundledFont(elem.fontFile) ?? elem.fontFile : resolveBundledFont(elem.fontFamily);
  if (resolvedMaxWidth && fontFile) {
    const words = rawContent.split(/\s+/).filter(Boolean);
    if (words.length) {
      const widest = words.reduce((a: string, b: string) =>
        textWidth(b, effectiveFontSize, fontFile) > textWidth(a, effectiveFontSize, fontFile) ? b : a
      );
      let guard = 0;
      while (
        textWidth(widest, effectiveFontSize, fontFile) > resolvedMaxWidth &&
        effectiveFontSize > 12 &&
        guard++ < 200
      ) {
        effectiveFontSize -= 1;
      }
    }
  }
  const content = resolvedMaxWidth
    ? wrapTextMeasured(rawContent, effectiveFontSize, resolvedMaxWidth, fontFile)
    : rawContent;

  const boxPadding = parsePixels(elem.boxPadding, canvasWidth);

  const text: NormalizedTextElement = {
    type: "text",
    ...(colorAdjust ? { grade: colorAdjust } : {}),
      ...compositing,
    content,
    // `effectiveFontSize`, not `fontSize`: shrink-to-fit above may have reduced
    // it, and writing the original back would silently undo the fit while the
    // wrap had already used the smaller size.
    fontSize: effectiveFontSize,
    fontColor: elem.fontColor,
    fontGradient: normalizeFontGradient(elem.fontGradient),
    fontFile,
    box: elem.box,
    boxColor: elem.boxColor,
    boxPadding,
    maxWidth: resolvedMaxWidth,
    textAlign: elem.textAlign,
    lineHeight,
    fontStyle: elem.fontStyle,
    letterSpacing: elem.letterSpacing,
    uppercase: elem.uppercase,
    underline: elem.underline,
    stroke: elem.stroke
      ? {
          color: elem.stroke.color,
          width: strokeWidth ?? 0,
        }
      : undefined,
    shadow: elem.shadow
      ? {
          color: elem.shadow.color,
          x: parsePixels(elem.shadow.x, canvasWidth),
          y: parsePixels(elem.shadow.y, canvasHeight),
          ...(elem.shadow.blur !== undefined ? { blur: elem.shadow.blur } : {}),
        }
      : undefined,
    x: elem.x,
    y: elem.y,
    offsetX,
    offsetY,
    startAt,
    startTime: parseDuration(elem.startTime) ?? 0,
    duration,
    sfx: elem.sfx,
    zIndex,
    animation,
    ...(Array.isArray(elem.captionWords) && elem.captionWords.length
      ? {
          captionWords: elem.captionWords.map((w: any) => ({
            word: String(w.word),
            at: parseDuration(w.at) ?? 0,
            duration: parseDuration(w.duration) ?? 0,
          })),
          highlight: elem.highlight,
          ...(elem.highlightScale !== undefined ? { highlightScale: elem.highlightScale } : {}),
          // Resolve `wordAnim` (spec or per-word factory) plus the sugar
          // fields into one spec per caption word. Sugar sits under the spec;
          // an explicit spec field always wins.
          ...(() => {
            const sugar: Record<string, unknown> = {
              ...(elem.highlightScale !== undefined ? { activeScale: elem.highlightScale } : {}),
              ...((elem as any).highlightScramble !== undefined
                ? { scramble: (elem as any).highlightScramble }
                : {}),
            };
            const input: any = (elem as any).wordAnim;
            // Selection: `highlightWords` picks which words the animation
            // applies to (case/punctuation-insensitive). Alone, it defaults
            // to the keyword look: scramble-in with a slight size bump.
            const wanted: string[] | undefined = (elem as any).highlightWords;
            const norm = (s: string) => s.replace(/[^A-Za-z0-9]/g, "").toLowerCase();
            const selected = (w: string) =>
              wanted === undefined || wanted.some((h) => norm(String(h)) === norm(w));
            const effective =
              input ?? (wanted !== undefined && !Object.keys(sugar).length
                ? { scramble: 0.3, activeScale: 1.12 }
                : undefined);
            if (effective === undefined && !Object.keys(sugar).length) return {};
            const specs = (elem.captionWords as any[]).map((w: any, i: number) => {
              if (!selected(String(w.word))) return {} as Record<string, unknown>;
              const own = typeof effective === "function" ? effective(String(w.word), i) : effective;
              return { ...sugar, ...(own ?? {}) };
            });
            return specs.some((s) => Object.keys(s).length) ? { wordAnims: specs } : {};
          })(),
        }
      : {}),
  };
  return text;
}

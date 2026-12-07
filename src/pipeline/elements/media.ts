import type { ImageElement, VideoElement, NormalizedImageElement, NormalizedVideoElement } from "../../types/index.js";
import { formatBasePosition, escapeExpr, normalizeColor } from "../position.js";
import { parseDuration, parsePixels } from "../../normalize/unit-parser.js";

export interface ChromaKeyConfig {
  /** Key colour to remove. `"green"`, `"#00ff00"`, `"0x00ff00"`… Defaults to green. */
  color?: string;
  /** 0–1 similarity: how close to the key colour counts as background. Default 0.01. */
  similarity?: number | string;
  /** 0–1 blend: softens the edge between keyed and kept pixels. Default 0. */
  blend?: number | string;
  /** Removes colour bleed from the key colour on the subject. Default false. */
  despill?: boolean;
}

export interface ChromaKey {
  color: string;
  similarity: number;
  blend: number;
  despill: boolean;
}

const DEFAULT_KEY_COLOR = "#00ff00";
const DEFAULT_SIMILARITY = 0.01;
const DEFAULT_BLEND = 0.0;

function clamp01(value: number | string | undefined, fallback: number): number {
  const n = typeof value === "string" ? Number(value) : value;
  if (n === undefined || Number.isNaN(n)) return fallback;
  return Math.min(1, Math.max(0, n));
}

/**
 * Normalises a `chromaKey` element option into a fully-resolved config.
 * Returns `undefined` when the element has no key.
 *
 * FFmpeg's `chromakey`/`colorkey` only key *exact-ish* colour matches, so the
 * defaults are intentionally tight (similarity 0.01). Raise `similarity` for
 * poorly-lit green screens.
 */
export function normalizeChromaKey(key: boolean | ChromaKeyConfig | undefined): ChromaKey | undefined {
  if (!key) return undefined;
  const config: ChromaKeyConfig = key === true ? {} : key;
  return {
    color: config.color ?? DEFAULT_KEY_COLOR,
    similarity: clamp01(config.similarity, DEFAULT_SIMILARITY),
    blend: clamp01(config.blend, DEFAULT_BLEND),
    despill: config.despill ?? false,
  };
}

/**
 * Builds the keying filter string for a chroma-keyed layer.
 * Requires the input to be in RGBA — the caller's scale filter must have
 * emitted `format=rgba` (see `buildMediaScaleFilter`).
 */
export function buildChromaKeyFilter(key: ChromaKey): string {
  const color = normalizeColor(key.color);
  const parts = [`chromakey=color=${color}:similarity=${key.similarity}:blend=${key.blend}`];
  if (key.despill) parts.push(`despill=type=${/green|0x00ff00/i.test(key.color) ? "green" : "blue"}`);
  return parts.join(",");
}

/**
 * The same key on the GPU: `chromakey_cuda` between an upload and a download.
 *
 * Measured 2026-12-07 (vendored ffmpeg 6.1.1, RTX 3050 Laptop): 2,144 ms vs
 * 9,066 ms for the CPU `chromakey` over 300 frames at 1920×1080 *to null*,
 * with alpha parity at similarity 0.4. End to end at 720×1280 the same key
 * loses either way (3 s render: 3.48 s vs 2.68 s CPU NVENC with power restored;
 * 6.1 s vs 4.4 s on a weak charger) — the round trip below costs more per
 * frame than the key saves at clip sizes, which is why this rides the
 * default-off `scaleCuda` opt-in. Two format facts shape the chain, both
 * probed against the real binary:
 *
 * - `chromakey_cuda` rejects rgb0 CUDA frames ("Unsupported format: rgb0"),
 *   so the frame is converted to yuv420p before upload. That subsamples
 *   chroma before keying — fine for typical green-screen material, and the
 *   reason this stays opt-in rather than default.
 * - `hwdownload` cannot emit rgba from this graph; it emits yuva420p, which
 *   a CPU `format=rgba` then converts for the downstream chain. `despill`
 *   has no CUDA variant, so it stays on the CPU after the download.
 */
export function buildChromaKeyCudaFilter(key: ChromaKey): string {
  const color = normalizeColor(key.color);
  const parts = [
    `format=yuv420p,hwupload_cuda,chromakey_cuda=color=${color}:similarity=${key.similarity}:blend=${key.blend},hwdownload,format=yuva420p,format=rgba`,
  ];
  if (key.despill) parts.push(`despill=type=${/green|0x00ff00/i.test(key.color) ? "green" : "blue"}`);
  return parts.join(",");
}

export function buildMediaScaleFilter(elem: ImageElement | VideoElement | NormalizedImageElement | NormalizedVideoElement | any): string {
  const w = parsePixels(elem.width) ?? -1;
  const h = parsePixels(elem.height) ?? -1;
  const fit = elem.fit;
  // Keyed layers must stay RGBA all the way to the overlay or the alpha is
  // lost. The same applies to anything with transparency of its own: a plain
  // `scale=w:h` outputs yuv420p, which has no alpha channel, so a PNG with
  // transparent regions becomes a fully transparent overlay and disappears.
  // Shapes are always transparent around the drawn region.
  const keyed = !!elem.chromaKey || elem.type === "shape" || !!elem.preserveAlpha;

  // `scale_cuda` is measured ~3× faster than swscale for 1080p stills. Only the
  // resize moves: `overlay_cuda` benchmarked *slower* than the CPU path, and
  // every CPU-only filter downstream forces the download anyway. Elements that
  // need alpha stay on the CPU — the CUDA path here emits yuv420p.
  //
  // `fit: "contain"` stays on the CPU too: it needs decrease+pad with an alpha
  // border, and the bundled ffmpeg has no `pad_cuda`. The CUDA branch would
  // stretch the element to w:h instead of letterboxing it.
  if (elem.cuda && !keyed && w > 0 && h > 0 && fit !== "contain") {
    const cuda = fit === "cover"
      ? `hwupload_cuda,scale_cuda=${w}:${h}:force_original_aspect_ratio=increase,crop=${w}:${h},hwdownload,format=yuv420p`
      : `hwupload_cuda,scale_cuda=${w}:${h},hwdownload,format=yuv420p`;
    return cuda;
  }

  if (w > 0 && h > 0) {
    if (fit === "cover") {
      // Clamp the crop to the scaled size, as the animated path does: an
      // element laid out larger than its source (a pan runway) otherwise emits
      // a crop bigger than the input and ffmpeg rejects the graph.
      const base = `scale=${w}:${h}:force_original_aspect_ratio=increase,crop=w='min(iw,${w})':h='min(ih,${h})'`;
      return keyed ? `${base},format=rgba` : base;
    }
    if (fit === "contain") {
      return `scale=${w}:${h}:force_original_aspect_ratio=decrease,format=rgba,pad=${w}:${h}:(ow-iw)/2:(oh-ih)/2:color=0x00000000`;
    }
  }
  const base = `scale=${w}:${h}`;
  return keyed ? `${base},format=rgba` : base;
}

/**
 * Whether a scale animation can be expressed with `zoompan`.
 *
 * Returns the rewritten expression, or `undefined` to keep `scale=…:eval=frame`.
 *
 * ffmpeg documents `zoom` as "Range is 1-10" (filters.html §zoompan), so an
 * animation that dips below 1 — `popIn` starts at 0.8, a shrink-out ends at 0 —
 * cannot use it. The bounds are computed from the animation's own `from`/`to`
 * rather than guessed from the compiled string, because a wrong guess would
 * clamp the motion silently instead of failing.
 *
 * ## Slow pushes deliberately do NOT use `zoompan`
 *
 * `zoompan`'s `x`/`y` are integer crop offsets, recomputed per frame. A gentle
 * push moves well under one pixel per frame: the offset rounds to the same
 * value for several frames and then jumps one. That reads as a stutter, not a
 * move — measured on a 1.00→1.08 push over 5 s at 30 fps.
 *
 * `zoompan` also re-crops from the source every frame (`d=1` with `z` varying),
 * so a slow ramp re-samples instead of interpolating one pre-scaled image,
 * which softens the picture on top of the judder.
 *
 * The `scale=…:eval=frame` fallback scales fractionally and has neither
 * problem. So anything with a small total delta is left to it, and `zoompan` is
 * kept only for ramps big enough that the sub-pixel step is not visible.
 */
const ZOOM_MIN_DELTA = 0.12;

/**
 * Which filter a qualifying scale ramp uses. Set once per render.
 *
 * `auto` applies `ZOOM_MIN_DELTA`; `scale` never uses `zoompan` (smoothest);
 * `zoompan` always prefers it (fastest, judders on slow ramps).
 */
export type ZoomMode = "auto" | "scale" | "zoompan";

let zoomMode: ZoomMode = "auto";

/** Set the zoom strategy for the compile run. Called by `compile()`. */
export function setZoomMode(mode: ZoomMode | undefined): void {
  zoomMode = mode ?? "auto";
}

/** Resolve the mode, letting `KINO_ZOOM_MODE` override the caller. */
export function resolveZoomMode(explicit?: ZoomMode): ZoomMode {
  const env = (typeof process !== "undefined" ? process.env?.KINO_ZOOM_MODE : undefined)?.trim().toLowerCase();
  if (env === "scale" || env === "zoompan" || env === "auto") return env;
  return explicit ?? "auto";
}

export function zoompanExpression(
  anim: { from?: unknown; to?: unknown; duration?: unknown; delay?: unknown; easing?: unknown; keyframes?: unknown } | undefined,
  fps: number,
  startAt = 0
): string | undefined {
  if (!anim) return undefined;

  // A keyframe track can wander anywhere; only a two-point `from`/`to` ramp has
  // bounds we can prove without evaluating the easing curve.
  if (Array.isArray(anim?.keyframes)) return undefined;

  const from = typeof anim.from === "number" ? anim.from : Number(anim.from);
  const to = typeof anim.to === "number" ? anim.to : Number(anim.to);
  if (!Number.isFinite(from) || !Number.isFinite(to)) return undefined;

  // A slow push is smoother through `scale=…:eval=frame` (see above).
  if (zoomMode === "scale") return undefined;
  if (zoomMode === "auto" && Math.abs(to - from) < ZOOM_MIN_DELTA) return undefined;

  // Easing curves overshoot (easeOutBack, easeOutElastic), so the endpoint
  // values alone do not bound the range. Only `linear` is provably monotonic
  // between them.
  const easing = anim.easing ?? "linear";
  if (easing !== "linear") return undefined;

  if (Math.min(from, to) < 1 || Math.max(from, to) > 10) return undefined;

  const delay = parseDuration(anim.delay as string | number | undefined) ?? 0;
  const dur = parseDuration(anim.duration as string | number | undefined) ?? 1;
  const start = startAt + delay;
  // `zoompan` has `on` (output frame index), not `t`. on/fps recovers seconds.
  const p = `min(max(((on/${fps}) - ${start})/${dur}, 0), 1)`;
  return `(${from} + (${to} - ${from})*(${p}))`;
}

/**
 * True when the element is drawn at least as large as the frame it sits on.
 *
 * `zoompan`'s output is fixed at the frame size, so it can only stand in for
 * `scale` when the element already covers the frame — otherwise the zoom would
 * crop a small element rather than grow it.
 */
function coversFrame(elem: MediaLayerLike, frameW: number, frameH: number): boolean {
  const w = parsePixels(elem.width as number | string | undefined) ?? 0;
  const h = parsePixels(elem.height as number | string | undefined) ?? 0;
  return w >= frameW && h >= frameH;
}

/**
 * The largest value a scale ramp reaches, or `undefined` when it cannot be
 * bounded.
 *
 * A `{ from, to }` pair is bounded by its larger endpoint. A keyframe track can
 * wander, and an easing curve can overshoot (`easeOutBack`), so those return
 * `undefined` and keep the per-frame resample path - a wrong bound would crop
 * the picture rather than animate it.
 */
export function peakScale(anim: unknown): number | undefined {
  const a = anim as { from?: unknown; to?: unknown; keyframes?: unknown; easing?: unknown } | undefined;
  if (!a || Array.isArray(a.keyframes)) return undefined;
  if (a.easing !== undefined && a.easing !== "linear") return undefined;
  const from = typeof a.from === "number" ? a.from : Number(a.from);
  const to = typeof a.to === "number" ? a.to : Number(a.to);
  if (!Number.isFinite(from) || !Number.isFinite(to)) return undefined;
  return Math.max(from, to);
}

export interface MediaLayerLike {
  width?: number | string;
  height?: number | string;
  /** How the source is fitted into `width`/`height`. Mirrors the element option. */
  fit?: "cover" | "contain" | "fill" | "none";
  animation?: { scale?: unknown; opacity?: unknown; x?: unknown; y?: unknown } | any;
  x?: number | string;
  y?: number | string;
  offsetX?: number | string;
  offsetY?: number | string;
  startAt?: number | string;
  startTime?: number;
  duration?: number | string;
  /**
   * Window override in scene seconds, set by the compiler when a layer
   * transition re-anchors the element to the scene. The overlay's `enable` and
   * the transition ramps must agree, so both read this rather than the element's
   * own `startAt`/`duration`.
   */
  transitionWindow?: { start: number; end: number };
}

export interface MediaAnimation {
  opacity?: string;
  tx?: string;
  ty?: string;
  scale?: string;
  /**
   * Multiplier for the colour channels, 0..1, written by a page-flip layer
   * transition. It rides the same `geq` pass as `opacity`, so a shaded layer
   * costs nothing beyond the pass it already needed.
   */
  shade?: string;
}

export function applyMediaOverlay(
  filterComplex: string[],
  elemIdx: number,
  startPad: string,
  elem: MediaLayerLike,
  ax: MediaAnimation,
  hasAnimation: boolean,
  duration: number,
  lastVideoPad: string,
  /** Frame the element is composited onto, and the rate `zoompan` needs. */
  frame?: { width: number; height: number; fps: number },
  /** True when the layer carries alpha, which `zoompan` would flatten. */
  needsAlpha = false
): string {
  const frameW = frame?.width ?? 0;
  const frameH = frame?.height ?? 0;
  const fps = frame?.fps ?? 30;
  // Opacity is applied by the `geq` pass below; `zoompan` runs before it and
  // would flatten the alpha that pass needs, so the two never combine.
  const opacityAnimated = !!ax.opacity;
  const outPad = `[v_layer_${elemIdx}]`;
  const inPad = lastVideoPad.startsWith("[") ? lastVideoPad : `[${lastVideoPad}]`;
  const startVal = parseDuration(elem.startAt) ?? 0;
  const itemDur = parseDuration(elem.duration);

  if (hasAnimation) {
    let transPad = startPad;

    if (ax.scale) {
      const scaleExpr = `max(0.01,(${ax.scale}))`;
      const np = `[img_scaled_${elemIdx}]`;

      // The animated scale multiplies `iw`/`ih`, which is the *input* size. When
      // the element also declares a size, that size has to be applied first or
      // the animation scales the raw source instead of the laid-out element.
      // A preview hit this hard: a 870x900 panel at 640x360 had no downscale at
      // all, because the animation branch replaced the fit filter, so the panel
      // was wider than the frame and hung off the edge.
      const targetW = parsePixels(elem.width) ?? -1;
      const targetH = parsePixels(elem.height) ?? -1;
      const hasTarget = targetW > 0 && targetH > 0;
      const fitTo =
        hasTarget && elem.fit === "contain"
          ? `scale=${targetW}:${targetH}:force_original_aspect_ratio=decrease,format=rgba,pad=${targetW}:${targetH}:(ow-iw)/2:(oh-ih)/2:color=0x00000000`
          : hasTarget && elem.fit === "cover"
            ? // `crop` must clamp to the scaled size. An element laid out larger
              // than its source (a pan runway, for example) made this emit a
              // crop bigger than the input and ffmpeg refused the whole graph:
              // "Invalid too big or non positive size for width '878'".
              `scale=${targetW}:${targetH}:force_original_aspect_ratio=increase,crop=w='min(iw,${targetW})':h='min(ih,${targetH})'`
            : hasTarget
              ? `scale=${targetW}:${targetH}`
              : "";

      // `zoompan` does the same zoom in one pass instead of a per-frame resample
      // of the whole element: measured 1359 ms vs 3336 ms for 180 frames of a
      // 1080p push. Three things disqualify it, and each would be a silent
      // wrong picture rather than a slow one:
      //
      //   - it **destroys alpha** (verified: an RGBA source comes back opaque),
      //   - its output is fixed at `s=WxH`, so an element smaller than the frame
      //     would be cropped instead of scaled,
      //   - it runs before the `geq` opacity pass, which needs the alpha.
      //
      // Anything failing a check keeps `scale=…:eval=frame`.
      // ## Why this scales ONCE and animates a crop
      //
      // The obvious implementation is `scale=w='iw*EXPR':h='ih*EXPR':eval=frame`
      // - recompute the size every frame and let ffmpeg resample. It is wrong,
      // and subtly so: every frame resamples the ORIGINAL image at a slightly
      // different factor with bilinear filtering, so each step aliases a little
      // and then softens. On manga line art (thin black strokes on white) the
      // result is a picture that visibly **dissolves** as the camera moves.
      // Measured on a 1.00->1.45 push at 60fps, edge energy fell steadily:
      // 2,858,348 -> 2,852,762 -> 2,850,007 -> 2,848,340 -> 2,824,252.
      //
      // So instead: scale the element to its LARGEST size once (a single high
      // quality resample), then animate a `crop` through that static image.
      // Crop offsets are fractional in ffmpeg, so the move stays smooth, and no
      // frame is ever resampled again - the picture keeps its sharpness for the
      // whole shot.
      //
      // `crop` also has to keep the element's centre fixed, because kino anchors
      // scale at the element's middle (see the overlay maths below).
      const zoom = zoompanExpression(elem.animation?.scale, fps, startVal);
      const fillsFrame =
        frame !== undefined && coversFrame(elem, frame.width, frame.height);
      if (zoom && !opacityAnimated && !needsAlpha && fillsFrame) {
        filterComplex.push(
          `${transPad}zoompan=z='${zoom}':x='iw/2-(iw/zoom/2)':y='ih/2-(ih/zoom/2)':d=1:s=${frameW}x${frameH}:fps=${fps}${np}`
        );
      } else {
        const prep = fitTo ? `${fitTo},` : "";
        // The ramp's largest value bounds the crop. A static scale has no ramp,
        // so it keeps the old single-pass path.
        const peak = peakScale(elem.animation?.scale);
        if (peak !== undefined && peak > 1) {
          const maxW = Math.max(2, Math.round(targetW > 0 ? targetW * peak : 0));
          const maxH = Math.max(2, Math.round(targetH > 0 ? targetH * peak : 0));
          // Crop back to the current scale each frame, centred on the element.
          const cw = `max(2,round(${maxW}/${scaleExpr}))`;
          const ch = `max(2,round(${maxH}/${scaleExpr}))`;
          filterComplex.push(
            `${transPad}${prep}scale=${maxW}:${maxH}:flags=lanczos,` +
              `crop=w='${cw}':h='${ch}':x='(iw-ow)/2':y='(ih-oh)/2'${np}`
          );
        } else {
          filterComplex.push(
            `${transPad}${prep}scale=w='max(2,iw*${scaleExpr})':h='max(2,ih*${scaleExpr})':eval=frame${np}`
          );
        }
      }
      transPad = np;
    }

    if (ax.opacity || ax.shade) {
      const np = `[img_alpha_${elemIdx}]`;
      const oExpr = ax.opacity ? ax.opacity.replace(/\bt\b/g, "T").replace(/,/g, "\\,") : "1";
      // A page flip darkens the layer as it turns away. `geq` writes r/g/b as
      // well as a, so the shading rides this pass instead of a separate
      // `colorlevels` chain.
      const sExpr = ax.shade ? ax.shade.replace(/\bt\b/g, "T").replace(/,/g, "\\,") : undefined;
      const rgb = (ch: string) => (sExpr ? `${ch}(X,Y)*(${sExpr})` : `${ch}(X,Y)`);
      filterComplex.push(
        `${transPad}format=rgba,geq=r='${rgb("r")}':g='${rgb("g")}':b='${rgb("b")}':a='255*(${oExpr})'${np}`
      );
      transPad = np;
    }

    const staticX = formatBasePosition(elem.x, elem.offsetX, "(main_w-overlay_w)/2");
    const staticY = formatBasePosition(elem.y, elem.offsetY, "(main_h-overlay_h)/2");

    let ox = staticX;
    let oy = staticY;
    if (ax.tx) ox = `(${staticX}) + (${ax.tx})`;
    if (ax.ty) oy = `(${staticY}) + (${ax.ty})`;
    if (ax.scale) {
      const scaleExpr = `max(0.01,(${ax.scale}))`;
      ox += ` - (overlay_w*(1-(1/${scaleExpr})))/2`;
      oy += ` - (overlay_h*(1-(1/${scaleExpr})))/2`;
    }

    let overlayFilter = `overlay=x='${escapeExpr(ox)}':y='${escapeExpr(oy)}':eval=frame`;
    const win = elem.transitionWindow;
    const hasTiming = !!win || elem.startAt !== undefined || elem.duration !== undefined;
    if (hasTiming) {
      const s = win ? win.start : startVal;
      const e = win ? win.end : itemDur !== undefined ? s + itemDur : duration;
      overlayFilter += `:enable='between(t\\,${s}\\,${e})'`;
    }
    filterComplex.push(`${inPad}${transPad}${overlayFilter}${outPad}`);
    return outPad;
  } else {
    const xExpr = formatBasePosition(elem.x, elem.offsetX, "(main_w-overlay_w)/2");
    const yExpr = formatBasePosition(elem.y, elem.offsetY, "(main_h-overlay_h)/2");
    let overlayFilter = `overlay=x=${xExpr}:y=${yExpr}`;
    const hasTiming = !!elem.transitionWindow || elem.startAt !== undefined || elem.duration !== undefined;
    if (hasTiming) {
      const win2 = elem.transitionWindow;
      const s = win2 ? win2.start : startVal;
      const e = win2 ? win2.end : itemDur !== undefined ? s + itemDur : duration;
      overlayFilter += `:enable='between(t\\,${s}\\,${e})'`;
    }
    filterComplex.push(`${inPad}${startPad}${overlayFilter}${outPad}`);
    return outPad;
  }
}

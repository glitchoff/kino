import type {
  NormalizedComposition,
  NormalizedElement,
  NormalizedScene,
  NormalizedTextElement,
} from "../types/index.js";
import type { Easing } from "../types/animation.js";
import type { ColorAdjust, ElementMask } from "../types/elements.js";
import { applyGradeToImageData, hasUnsupportedGrade } from "./grade-frame.js";
import { isNeutralColor } from "./elements/color.js";

/**
 * The frame engine's draw core: draw(ctx, t) on a 2D canvas context.
 *
 * This module is deliberately free of Node imports so the exact same code
 * runs in the Node exporter (skia-canvas context) and in the browser live
 * preview (CanvasRenderingContext2D). Everything platform-specific â€”
 * loading images, registering fonts â€” is injected through {@link FrameDrawDeps}.
 * draw is a pure function of time: same (norm, t) in, same pixels out,
 * which is what makes instant scrubbing possible.
 */

export interface FrameDrawDeps {
  /** Load a drawable image for src (a path in Node, a URL in the browser). */
  loadImage(src: string): Promise<any>;
  /**
   * Load the video frame at `timeSec` (source-clock seconds) as a drawable
   * (skia Image in Node, seeked HTMLVideoElement in the browser). Optional:
   * when omitted, a browser platform falls back to seeking an
   * HTMLVideoElement built in; Node platform code must inject the
   * ffmpeg-still loader (see pipeline/video-frame.ts) â€” skia itself has no
   * video decoder. `render()`/`serve()` always inject one.
   */
  loadVideoFrame?(src: string, timeSec: number): Promise<any>;
  /** Canvas font-family alias for a font file (registered by the platform). */
  fontAliasFor(file?: string): string;
  /** Pre-rendered Takumi PNG source for a flat element index, if any. */
  takumiSrcFor?(flatIndex: number): string | undefined;
}

type Ctx = any;

const clamp01 = (v: number) => Math.min(1, Math.max(0, v));

/** One HTMLVideoElement per src, kept between seeks (browser fallback). */
const browserVideos = new Map<string, any>();

/**
 * Seek an HTMLVideoElement to `timeSec` and return it as a drawable.
 * Canvas2D draws video elements directly; cross-origin video without CORS
 * taints the canvas (display-only preview is fine). A slow seek times out
 * after 800 ms rather than hanging the draw.
 */
async function browserVideoFrame(doc: any, src: string, timeSec: number): Promise<any> {
  let v = browserVideos.get(src);
  if (!v) {
    v = doc.createElement("video");
    v.muted = true;
    v.playsInline = true;
    v.preload = "auto";
    v.src = src;
    await new Promise<void>((res, rej) => {
      v.onloadeddata = res;
      v.onerror = () => rej(new Error(`[kino:frames] failed to load video ${src}`));
    });
    browserVideos.set(src, v);
  }
  const t = Math.max(0, timeSec || 0);
  if (Math.abs((v.currentTime || 0) - t) > 0.001) {
    await new Promise<void>((res) => {
      const done = () => {
        v.removeEventListener?.("seeked", done);
        res();
      };
      v.addEventListener?.("seeked", done);
      v.currentTime = t;
      setTimeout(done, 800);
    });
  }
  return v;
}

/** Numeric twin of `easingExpression` in `src/animation/expressions.ts`. */
function ease(easing: Easing | undefined, p: number): number {
  const x = clamp01(p);
  switch (easing ?? "linear") {
    case "easeIn":
      return x * x * x;
    case "easeOut":
      return 1 - (1 - x) * (1 - x) * (1 - x);
    case "easeInOut":
      return 3 * x * x - 2 * x * x * x;
    case "easeInSine":
      return 1 - Math.cos((x * Math.PI) / 2);
    case "easeOutSine":
      return Math.sin((x * Math.PI) / 2);
    case "easeInOutSine":
      return (1 - Math.cos(x * Math.PI)) / 2;
    case "easeInExpo":
      return x === 0 ? 0 : Math.pow(2, 10 * x - 10);
    case "easeOutExpo":
      return x === 1 ? 1 : 1 - Math.pow(2, -10 * x);
    case "easeInOutExpo":
      return x === 0
        ? 0
        : x === 1
          ? 1
          : x < 0.5
            ? Math.pow(2, 20 * x - 10) / 2
            : (2 - Math.pow(2, -20 * x + 10)) / 2;
    case "easeInCirc":
      return 1 - Math.sqrt(Math.max(0, 1 - x * x));
    case "easeOutCirc":
      return Math.sqrt(Math.max(0, 1 - (x - 1) * (x - 1)));
    case "easeInOutCirc":
      return x < 0.5
        ? (1 - Math.sqrt(Math.max(0, 1 - 4 * x * x))) / 2
        : (Math.sqrt(Math.max(0, 1 - (2 * x - 2) * (2 * x - 2))) + 1) / 2;
    case "easeInBack":
      return 2.70158 * x * x * x - 1.70158 * x * x;
    case "easeOutBack":
      return 1 + 2.70158 * Math.pow(x - 1, 3) + 1.70158 * (x - 1) * (x - 1);
    case "easeInOutBack":
      return x < 0.5
        ? 4 * x * x * x - 3.59488 * x * x * x * x
        : 1 + 4 * Math.pow(x - 1, 3) + 2.59488 * Math.pow(x - 1, 2);
    case "easeOutElastic":
      return x === 0
        ? 0
        : x === 1
          ? 1
          : Math.pow(2, -10 * x) * Math.sin(((x * 10 - 0.75) * 2 * Math.PI) / 3) + 1;
    case "easeOutBounce": {
      const n1 = 7.5625;
      const d1 = 2.75;
      let y = x;
      if (y < 1 / d1) return n1 * y * y;
      if (y < 2 / d1) return n1 * (y -= 1.5 / d1) * y + 0.75;
      if (y < 2.5 / d1) return n1 * (y -= 2.25 / d1) * y + 0.9375;
      return n1 * (y -= 2.625 / d1) * y + 0.984375;
    }
    default:
      return x;
  }
}

interface AnimValue {
  from: number;
  to: number;
  duration: number;
  delay?: number;
  easing?: Easing;
  /** Multi-keyframe track (normalized in `normalizeAnimation`). When present
   * it takes precedence over from/to, mirroring the ffmpeg compiler. */
  keyframes?: { at: number; value: number; easing?: Easing }[];
}

function animValue(anim: AnimValue | undefined, localT: number, startAt: number): number | undefined {
  if (!anim) return undefined;
  if (Array.isArray(anim.keyframes) && anim.keyframes.length > 0) {
    return sampleKeyframes(anim.keyframes, anim.easing, localT - startAt);
  }
  const p = anim.duration > 0 ? clamp01((localT - startAt - (anim.delay ?? 0)) / anim.duration) : 1;
  return anim.from + (anim.to - anim.from) * ease(anim.easing, p);
}

/**
 * Numeric twin of `keyframeExpression` in `src/animation/expressions.ts`:
 * hold the first value before the track starts, hold the last after it
 * ends, and ease each segment with the easing on the keyframe it arrives
 * at (falling back to the track's, then `easeInOut`).
 */
function sampleKeyframes(
  keyframes: { at: number; value: number; easing?: Easing }[],
  trackEasing: Easing | undefined,
  t: number
): number {
  const kfs = [...keyframes].sort((a, b) => a.at - b.at);
  if (t <= kfs[0].at) return kfs[0].value;
  const last = kfs[kfs.length - 1];
  if (t >= last.at) return last.value;
  for (let i = 0; i < kfs.length - 1; i++) {
    const a = kfs[i];
    const b = kfs[i + 1];
    if (t < a.at || t >= b.at) continue;
    const span = b.at - a.at;
    if (span <= 0) return b.value;
    const p = clamp01((t - a.at) / span);
    return a.value + (b.value - a.value) * ease(b.easing ?? trackEasing ?? "easeInOut", p);
  }
  return last.value;
}

/**
 * Numeric twin of `formatPosition`/`formatTextPosition`.
 *
 * Percentages measure the element's **travel**: `0%` is the top/left edge,
 * `50%` dead centre, `100%` the bottom/right edge â€” i.e. `(frame - element)`
 * scaled, the same expression the compiler emits for text
 * (`(h-text_h)*(pct/100)`). They used to scale *half* the travel, so `"60%"`
 * landed near 30% of the frame and `"100%"` could never reach the bottom,
 * which put the two engines in disagreement for every percentage position.
 */
function resolvePos(
  val: number | string | undefined,
  frameDim: number,
  elemDim: number
): number {
  const centred = (frameDim - elemDim) / 2;
  if (val === undefined || val === "center") return centred;
  if (typeof val === "number") return val;
  const s = String(val).trim();
  const pct = /^(\d+(?:\.\d+)?)%$/.exec(s);
  if (pct) return (frameDim - elemDim) * (parseFloat(pct[1]) / 100);
  if (s.toLowerCase().endsWith("px")) return parseFloat(s);
  if (s.toLowerCase().endsWith("pt")) return Math.round(parseFloat(s) * (4 / 3));
  const named: Record<string, number> = {
    left: 0,
    top: 0,
    right: frameDim - elemDim,
    bottom: frameDim - elemDim,
  };
  if (s in named) return named[s];
  const short = /^(left|center|right|top|bottom)([+-]\d+(?:\.\d+)?)(px|%|pt)?$/i.exec(s);
  if (short) {
    const base =
      short[1].toLowerCase() === "center"
        ? centred
        : named[short[1].toLowerCase()] ?? centred;
    const off = parseFloat(short[2]);
    const unit = (short[3] ?? "").toLowerCase();
    const offPx = unit === "%" ? frameDim * (off / 100) : unit === "pt" ? Math.round(off * (4 / 3)) : off;
    return base + offPx;
  }
  const n = Number(s);
  if (Number.isFinite(n)) return n;
  // Unrecognised strings (ffmpeg expressions like "(h-text_h)/2+320") are not
  // evaluated. Centring silently would misplace the element with no signal, so
  // warn once â€” the docs list this under frame-engine v1 limits.
  if (!warnedExprPos) {
    warnedExprPos = true;
    console.warn(
      "[kino:frames] expression-string positions are not evaluated by the frame engine; the element is centred instead. Use numbers, percentages or named positions, or the ffmpeg engine."
    );
  }
  return centred;
}

let warnedExprPos = false;

export function isRemote(src: string): boolean {
  return /^https?:\/\//i.test(src);
}

interface HandoverHalf {
  type: string;
  from: number;
  to: number;
}

export class FrameDraw {
  private images = new Map<string, Promise<any>>();
  private warned = new Set<string>();
  private handoverCache = new Map<number, Map<object, { in?: HandoverHalf; out?: HandoverHalf }>>();

  constructor(
    private norm: NormalizedComposition,
    private deps: FrameDrawDeps
  ) {}

  private warnOnce(what: string) {
    if (this.warned.has(what)) return;
    this.warned.add(what);
    console.warn(`[kino:frames] ${what} is not drawn by the frame engine yet (skipped).`);
  }

  private makeScratch(ctx: Ctx, w: number, h: number): any | undefined {
    const c = ctx?.canvas;
    if (c?.ownerDocument?.createElement) {
      const n = c.ownerDocument.createElement("canvas");
      n.width = w; n.height = h;
      return n;
    }
    if (c?.constructor) {
      try { const n = new c.constructor(w, h); if (n) { n.width = w; n.height = h; } return n; } catch { /* fall through */ }
    }
    const OC = (globalThis as any).OffscreenCanvas;
    if (OC) return new OC(w, h);
    return undefined;
  }

  private applyGradeToContext(ctx: Ctx, W: number, H: number, grade: ColorAdjust | undefined, label: string) {
    if (!grade || isNeutralColor(grade)) return;
    const unsupported = hasUnsupportedGrade(grade);
    if (unsupported === "lut") this.warnOnce(`grade.lut on ${label} (LUT not applied in frame engine; export matches via ffmpeg)`);
    // If LUT is the only thing set, nothing numeric to do.
    const numeric = { ...grade } as ColorAdjust;
    delete (numeric as any).lut;
    if (isNeutralColor(numeric)) return;
    const img = ctx.getImageData(0, 0, W, H);
    applyGradeToImageData(img.data, numeric);
    ctx.putImageData(img, 0, 0);
  }

  private async maskElementBox(
    el: NormalizedElement,
    localT: number,
    hOff?: { dx: number; dy: number; sx?: number; sy?: number; hingeX?: "left" | "right"; hingeY?: "top" | "bottom" }
  ): Promise<{ x: number; y: number; w: number; h: number }> {
    if (el.type === "shape") {
      return this.boxFor(el as any, localT, { w: (el as any).width, h: (el as any).height }, hOff);
    }
    if (el.type === "text" || el.type === "html") {
      return this.boxFor(el as any, localT, { w: (el as any).width ?? this.norm.width, h: (el as any).height ?? 0 }, hOff);
    }
    // image/video: prefer declared size; fall back to loaded media dimensions.
    let naturalW = (el as any).width ?? 0;
    let naturalH = (el as any).height ?? 0;
    if ((el as any).width === undefined || (el as any).height === undefined) {
      try {
        if (el.type === "image") {
          const img = await this.image((el as any).src);
          naturalW = img.width || naturalW;
          naturalH = img.height || naturalH;
        } else if (el.type === "video") {
          const frame = await this.videoFrame((el as any).src, Math.max(0, ((el as any).trimStart ?? 0) + Math.max(0, localT - (el as any).startAt) * ((el as any).speed ?? 1)));
          naturalW = frame.videoWidth || frame.width || naturalW;
          naturalH = frame.videoHeight || frame.height || naturalH;
        }
      } catch {
        /* use declared size */
      }
    }
    const natural = { w: naturalW, h: naturalH };
    if ((el as any).width === undefined && (el as any).height === undefined) {
      const s = Math.min(1, this.norm.width / Math.max(1, natural.w), this.norm.height / Math.max(1, natural.h));
      natural.w *= s;
      natural.h *= s;
    } else if ((el as any).width !== undefined && (el as any).height === undefined) {
      natural.h = ((el as any).width * natural.h) / Math.max(1, natural.w);
      natural.w = (el as any).width;
    }
    return this.boxFor(el as any, localT, natural, hOff);
  }

  private async applyMaskToContext(
    ctx: Ctx,
    W: number,
    H: number,
    mask: ElementMask,
    el: NormalizedElement,
    localT: number,
    hOff?: { dx: number; dy: number; sx?: number; sy?: number; hingeX?: "left" | "right"; hingeY?: "top" | "bottom" }
  ): Promise<void> {
    const maskCanvas = this.makeScratch(ctx, W, H);
    if (!maskCanvas) {
      this.warnOnce(`mask on ${el.type} elements (no offscreen canvas)`);
      return;
    }
    const mctx = maskCanvas.getContext("2d") as Ctx;
    mctx.clearRect(0, 0, W, H);

    const feather = typeof mask.feather === "number" && mask.feather > 0 ? mask.feather : 0;
    const invert = !!mask.invert;

    const drawWhiteShape = (draw: () => void) => {
      mctx.save();
      if (feather > 0) mctx.filter = `blur(${feather}px)`;
      mctx.fillStyle = "#fff";
      mctx.beginPath();
      draw();
      mctx.fill();
      mctx.restore();
    };

    if (mask.shape === "rect") {
      // Full-frame rect mask (same as ffmpeg path): keeps whole frame.
      mctx.fillStyle = "#fff";
      mctx.fillRect(0, 0, W, H);
    } else if (mask.shape === "ellipse") {
      drawWhiteShape(() => {
        mctx.ellipse(W / 2, H / 2, W / 2, H / 2, 0, 0, Math.PI * 2);
      });
    } else if (mask.shape === "linear") {
      const dir = mask.direction ?? "down";
      let g: any;
      if (dir === "up") g = mctx.createLinearGradient(0, H, 0, 0);
      else if (dir === "left") g = mctx.createLinearGradient(W, 0, 0, 0);
      else if (dir === "right") g = mctx.createLinearGradient(0, 0, W, 0);
      else g = mctx.createLinearGradient(0, 0, 0, H); // down
      // Use alpha gradient so destination-in works (alpha matters, RGB doesn't).
      g.addColorStop(0, "rgba(255,255,255,0)");
      g.addColorStop(1, "rgba(255,255,255,1)");
      mctx.save();
      if (feather > 0) mctx.filter = `blur(${feather}px)`;
      mctx.fillStyle = g;
      mctx.fillRect(0, 0, W, H);
      mctx.restore();
    } else if (mask.shape === "polygon" && Array.isArray(mask.points) && mask.points.length >= 3) {
      const box = await this.maskElementBox(el, localT, hOff);
      drawWhiteShape(() => {
        let started = false;
        for (const point of mask.points as Array<[number, number]>) {
          if (!Array.isArray(point) || point.length < 2) continue;
          const x = box.x + Number(point[0]) * box.w;
          const y = box.y + Number(point[1]) * box.h;
          if (!Number.isFinite(x) || !Number.isFinite(y)) continue;
          if (!started) { mctx.moveTo(x, y); started = true; }
          else mctx.lineTo(x, y);
        }
        mctx.closePath();
      });
    }

    if (mask.src) {
      try {
        const matte = await this.image(mask.src);
        const srcCanvas = this.makeScratch(ctx, W, H);
        if (srcCanvas) {
          const sctx = srcCanvas.getContext("2d") as Ctx;
          sctx.clearRect(0, 0, W, H);
          sctx.save();
          if (feather > 0) sctx.filter = `blur(${feather}px)`;
          sctx.drawImage(matte, 0, 0, W, H);
          sctx.restore();
          const img = sctx.getImageData(0, 0, W, H);
          const d = img.data;
          for (let i = 0; i < d.length; i += 4) {
            // luma matte -> alpha
            const lum = Math.round(0.299 * d[i] + 0.587 * d[i + 1] + 0.114 * d[i + 2]);
            d[i] = 255;
            d[i + 1] = 255;
            d[i + 2] = 255;
            d[i + 3] = lum;
          }
          sctx.putImageData(img, 0, 0);

          // If a shape was also defined, intersect (multiply) shape mask with src mask.
          if (mask.shape) {
            mctx.globalCompositeOperation = "destination-in";
            mctx.drawImage(srcCanvas, 0, 0);
            mctx.globalCompositeOperation = "source-over";
          } else {
            // Only src mask: use it directly.
            mctx.clearRect(0, 0, W, H);
            mctx.drawImage(srcCanvas, 0, 0);
          }
        }
      } catch (e) {
        this.warnOnce(`mask src on ${el.type} elements (${String((e as any)?.message ?? e)})`);
      }
    }

    if (invert) {
      // Invert alpha: alpha = 255 - alpha.
      const img = mctx.getImageData(0, 0, W, H);
      const d = img.data;
      for (let i = 0; i < d.length; i += 4) {
        d[i] = 255;
        d[i + 1] = 255;
        d[i + 2] = 255;
        d[i + 3] = 255 - d[i + 3];
      }
      mctx.putImageData(img, 0, 0);
    }

    ctx.save();
    ctx.globalCompositeOperation = "destination-in";
    ctx.drawImage(maskCanvas, 0, 0);
    ctx.restore();
  }

  private image(src: string): Promise<any> {
    let p = this.images.get(src);
    if (!p) {
      p = this.deps.loadImage(src);
      this.images.set(src, p);
    }
    return p;
  }

  /** Global element index across scenes, matching compile()'s convention. */
  private flatIndex(sceneIdx: number, elemIdx: number): number {
    let n = elemIdx;
    for (let i = 0; i < sceneIdx; i++) n += this.norm.scenes[i].elements.length;
    return n;
  }

  /**
   * Resolve `transitionTo` links for one scene â€” the numeric twin of
   * compile.ts's resolveSceneHandovers, plus the frame-only flip pair
   * (pageFlip/pageFlipUp); both halves share one clock measured from the
   * outgoing layer's window. An element can hold two halves (arriving on
   * one link, leaving on another).
   */
  private resolveHandovers(scene: NormalizedScene): Map<object, { in?: HandoverHalf; out?: HandoverHalf }> {
    const key = this.norm.scenes.indexOf(scene);
    const cached = this.handoverCache.get(key);
    if (cached) return cached;
    const map = new Map<object, { in?: HandoverHalf; out?: HandoverHalf }>();
    this.handoverCache.set(key, map);
    const dirOf = (type: string): { axis: "x" | "y"; from: 1 | -1; flip?: boolean } | undefined => {
      switch (type) {
        case "slideLeft": return { axis: "x", from: 1 };
        case "slideRight": return { axis: "x", from: -1 };
        case "slideUp": return { axis: "y", from: 1 };
        case "slideDown": return { axis: "y", from: -1 };
        // Flips pair here (frame engine only): a squeeze about the shared
        // edge, no translation. The ffmpeg compiler reports and skips them.
        case "pageFlip": return { axis: "x", from: 1, flip: true };
        case "pageFlipUp": return { axis: "y", from: 1, flip: true };
        default: return undefined;
      }
    };
    const byId = new Map<string, NormalizedElement>();
    for (const e of scene.elements) if (e.id) byId.set(String(e.id), e);
    const slot = (el: object) => {
      let s = map.get(el);
      if (!s) { s = {}; map.set(el, s); }
      return s;
    };
    for (const e of scene.elements) {
      const link = (e as any).transitionTo as { id: string; type: string; duration?: number | string } | undefined;
      if (!link) continue;
      if (!dirOf(link.type)) {
        this.warnOnce(`transitionTo: "${link.type}" cannot pair two layers; only slideLeft/Right/Up/Down and pageFlip/pageFlipUp can`);
        continue;
      }
      const target = byId.get(String(link.id));
      if (!target) {
        this.warnOnce(`transitionTo on "${e.id ?? "(no id)"}" names "${link.id}", which is not in this scene`);
        continue;
      }
      const start = Number(e.startAt) || 0;
      const end = e.duration !== undefined ? start + Number(e.duration) : scene.duration;
      const dur = typeof link.duration === "string" ? parseFloat(link.duration) : (link.duration ?? 0.2);
      const to = end;
      const from = Math.max(start, to - (dur || 0.2));
      if (!(to > from)) {
        this.warnOnce(`transitionTo on "${e.id ?? "(no id)"}" has no time to run in`);
        continue;
      }
      const half: HandoverHalf = { type: link.type, from, to };
      slot(e).out = half;
      slot(target).in = half;
    }
    return map;
  }

  /** Handover displacement for one element at localT (shared easeOut). */
  private handoverOffset(
    half: { in?: HandoverHalf; out?: HandoverHalf } | undefined,
    localT: number,
    W: number,
    H: number
  ): { dx: number; dy: number; sx?: number; sy?: number; hingeX?: "left" | "right"; hingeY?: "top" | "bottom" } | undefined {
    const dirOf = (type: string) =>
      type === "slideLeft" ? { axis: "x" as const, from: 1 }
      : type === "slideRight" ? { axis: "x" as const, from: -1 }
      : type === "slideUp" ? { axis: "y" as const, from: 1 }
      : type === "slideDown" ? { axis: "y" as const, from: -1 }
      : type === "pageFlip" ? { axis: "x" as const, from: 1, flip: true }
      : { axis: "y" as const, from: 1, flip: true }; // pageFlipUp
    const offsets = (h: HandoverHalf, side: "in" | "out") => {
      const d = dirOf(h.type);
      const p = clamp01((localT - h.from) / Math.max(1e-9, h.to - h.from));
      if (d.flip) {
        // A turn about the shared edge: the outgoing side squeezes towards
        // edge-on (cos) hinged on its far edge, the incoming side opens
        // from edge-on (sin) hinged on the spine. No translation.
        const c = Math.cos((p * Math.PI) / 2);
        const s = Math.sin((p * Math.PI) / 2);
        const k = side === "in" ? s : c;
        return d.axis === "x"
          ? { dx: 0, dy: 0, sx: k, hingeX: (side === "in" ? "left" : "right") as "left" | "right" }
          : { dx: 0, dy: 0, sy: k, hingeY: (side === "in" ? "top" : "bottom") as "top" | "bottom" };
      }
      const extent = d.axis === "x" ? W : H;
      const eased = 1 - (1 - p) * (1 - p); // quadratic easeOut, as in handoverOffset (ffmpeg)
      const v = side === "in" ? extent * d.from * (1 - eased) : extent * -d.from * eased;
      return d.axis === "x" ? { dx: v, dy: 0 } : { dx: 0, dy: v };
    };
    let dx = 0, dy = 0, any = false;
    let sx: number | undefined, sy: number | undefined;
    let hingeX: "left" | "right" | undefined, hingeY: "top" | "bottom" | undefined;
    const fold = (o: ReturnType<typeof offsets>) => {
      dx += o.dx; dy += o.dy; any = true;
      if (o.sx !== undefined) { sx = (sx ?? 1) * o.sx; hingeX = o.hingeX; }
      if (o.sy !== undefined) { sy = (sy ?? 1) * o.sy; hingeY = o.hingeY; }
    };
    if (half?.in) fold(offsets(half.in, "in"));
    if (half?.out) fold(offsets(half.out, "out"));
    return any ? { dx, dy, sx, sy, hingeX, hingeY } : undefined;
  }

  /**
   * Scene-transition window for scene `i` (i > 0), or undefined when the
   * scene arrives by hard cut. Mirrors the ffmpeg compiler: under
   * `align: "overlap"` the incoming scene overlaps the outgoing one's tail
   * (window `[startTime, startTime+d]`); under `align: "after"` the outgoing
   * scene's final frame is held and the blend runs *into* the incoming
   * scene (window `[startTime-d, startTime]`), exactly the xfade offsets in
   * `transitions.ts`/`compile.ts`.
   */
  private transitionWindow(i: number): { type: string; dur: number; from: number; to: number } | undefined {
    const scene = this.norm.scenes[i];
    const spec = scene?.transition;
    if (!spec || i === 0) return undefined;
    const dur = Number(spec.duration) || 0;
    if (!(dur > 0)) return undefined;
    const from = scene.align === "after" ? scene.startTime - dur : scene.startTime;
    return { type: String(spec.type), dur, from, to: from + dur };
  }

  async draw(ctx: Ctx, t: number): Promise<void> {
    const { width: W, height: H } = this.norm;
    if (!this.norm.scenes.length) throw new Error("[kino:frames] composition has no scenes");
    // Inside a scene transition, composite the outgoing and incoming scenes
    // so the preview shows the same blend the ffmpeg `xfade` export produces.
    for (let i = 1; i < this.norm.scenes.length; i++) {
      const win = this.transitionWindow(i);
      if (!win || t < win.from || t >= win.to) continue;
      const prev = this.norm.scenes[i - 1];
      const incoming = this.norm.scenes[i];
      const p = clamp01((t - win.from) / win.dur);
      const fps = Number((this.norm as { fps?: number }).fps) || 30;
      // Outgoing: live until its end, then held on its final frame ("after").
      const prevLocal = Math.min(Math.max(0, t - prev.startTime), Math.max(0, prev.duration - 1 / fps));
      // Incoming: its first frame during an "after" blend (local clamps to 0).
      const inLocal = Math.max(0, t - incoming.startTime);
      const fadeLike = ["fade", "pushLeft", "pushRight", "pushUp", "pushDown", "pageFlip", "pageFlipUp"].includes(win.type);
      if (fadeLike) {
        if (win.type !== "fade") this.warnOnce(`scene transition "${win.type}" drawn as fade in preview (ffmpeg maps it to fade)`);
        await this.drawScene(ctx, i - 1, prevLocal, {});
        await this.drawScene(ctx, i, inLocal, { alpha: p });
      } else if (win.type.startsWith("slide")) {
        const axis = win.type.endsWith("Left") || win.type.endsWith("Right") ? W : H;
        const sign = win.type.endsWith("Left") || win.type.endsWith("Up") ? -1 : 1;
        const horizontal = win.type.endsWith("Left") || win.type.endsWith("Right");
        await this.drawScene(ctx, i - 1, prevLocal, { dx: horizontal ? sign * p * axis : 0, dy: horizontal ? 0 : sign * p * axis });
        await this.drawScene(ctx, i, inLocal, { dx: horizontal ? -sign * (1 - p) * axis : 0, dy: horizontal ? 0 : -sign * (1 - p) * axis });
      } else if (win.type.startsWith("wipe")) {
        await this.drawScene(ctx, i - 1, prevLocal, {});
        const e = p;
        // Same edge convention as the ffmpeg wipe mask (`wipeMask`): Left/Up
        // reveal from the far edge (`coord > size*(1-p)`), Right/Down grow
        // from the near edge (`coord < size*p`).
        const clip = win.type.endsWith("Left") ? { x: W * (1 - e), y: 0, w: W * e, h: H }
          : win.type.endsWith("Right") ? { x: 0, y: 0, w: W * e, h: H }
          : win.type.endsWith("Up") ? { x: 0, y: H * (1 - e), w: W, h: H * e }
          : { x: 0, y: 0, w: W, h: H * e };
        await this.drawScene(ctx, i, inLocal, { clip });
      } else {
        this.warnOnce(`scene transition "${win.type}" drawn as fade in preview; use the ffmpeg engine for an exact match`);
        await this.drawScene(ctx, i - 1, prevLocal, {});
        await this.drawScene(ctx, i, inLocal, { alpha: p });
      }
      this.applyGradeToContext(ctx, W, H, (this.norm as any).grade, "composition");
      return;
    }
    const sceneIdx = this.norm.scenes.reduce(
      (acc, s, i) => (t >= s.startTime ? i : acc),
      0
    );
    await this.drawScene(ctx, sceneIdx, t - this.norm.scenes[sceneIdx].startTime, {});
    this.applyGradeToContext(ctx, W, H, (this.norm as any).grade, "composition");
  }

  private async drawScene(
    ctx: Ctx,
    sceneIdx: number,
    localTRaw: number,
    opts: { alpha?: number; dx?: number; dy?: number; clip?: { x: number; y: number; w: number; h: number } }
  ): Promise<void> {
    const { width: W, height: H } = this.norm;
    const scene: NormalizedScene = this.norm.scenes[sceneIdx];
    if (!scene) throw new Error("[kino:frames] composition has no scenes");
    const localT = opts.alpha !== undefined || opts.dx || opts.dy || opts.clip ? Math.max(0, localTRaw) : localTRaw;
    ctx.save();
    if (opts.clip) {
      ctx.beginPath();
      ctx.rect(opts.clip.x, opts.clip.y, opts.clip.w, opts.clip.h);
      ctx.clip();
    }
    if (opts.dx || opts.dy) ctx.translate(opts.dx ?? 0, opts.dy ?? 0);
    if (opts.alpha !== undefined) ctx.globalAlpha = clamp01(opts.alpha);
    try {
      await this.drawBackground(ctx, scene, W, H, Math.max(0, localT));

    const ordered = scene.elements
      .map((el, i) => ({ el, i }))
      .sort((a, b) => (a.el.zIndex ?? 0) - (b.el.zIndex ?? 0) || a.i - b.i);

    const handovers = this.resolveHandovers(scene);
    for (const { el, i } of ordered) {
      const end = el.duration !== undefined ? el.startAt + el.duration : scene.duration;
      if (localT < el.startAt || localT >= end) continue;
      const half = handovers.get(el);
      // Incoming half is hidden until its ramp begins (handoverAlpha twin);
      // outgoing half is cut at its end. Both stay fully opaque mid-move.
      if (half?.in && localT < half.in.from) continue;
      if (half?.out && localT >= half.out.to) continue;
      const hOff = this.handoverOffset(half, localT, W, H);
      const extra = el as unknown as Record<string, unknown>;
      for (const feature of ["chromaKey", "transition", "motionBlur", "blend"] as const) {
        if (extra[feature] !== undefined) this.warnOnce(`${feature} on ${el.type} elements`);
      }
      const anim = el.animation;
      const opacity = animValue(anim?.opacity, localT, el.startAt);
      const grade = (el as { grade?: ColorAdjust }).grade;
      const mask = (el as { mask?: ElementMask }).mask;
      const hasGrade = !!(grade && !isNeutralColor(grade));
      const hasMask = !!mask;
      const drawOne = async (target: Ctx) => {
        if (el.type === "image") {
          await this.drawImageElement(target, el, localT, sceneIdx, i, hOff);
        } else if (el.type === "shape") {
          this.drawShape(target, el, localT, hOff);
        } else if (el.type === "text") {
          this.drawText(target, el, localT, hOff);
        } else if (el.type === "html") {
          await this.drawHtml(target, el, localT, sceneIdx, i, hOff);
        } else if (el.type === "video") {
          await this.drawVideoElement(target, el, localT, sceneIdx, i, hOff);
        }
      };
      if (hasGrade || hasMask) {
        const scratch = this.makeScratch(ctx, W, H);
        if (scratch) {
          const sctx = scratch.getContext("2d");
          await drawOne(sctx);
          if (hasGrade) this.applyGradeToContext(sctx, W, H, grade, `${el.type} element`);
          if (hasMask) await this.applyMaskToContext(sctx, W, H, mask as ElementMask, el, localT, hOff);
          ctx.save();
          const a = clamp01(opacity ?? 1) * (opts.alpha !== undefined ? clamp01(opts.alpha) : 1);
          if (a !== 1) ctx.globalAlpha = a;
          ctx.drawImage(scratch, 0, 0);
          ctx.restore();
          continue;
        }
        if (hasGrade) this.warnOnce(`grade on ${el.type} elements (no offscreen canvas; drawing ungraded)`);
        if (hasMask) this.warnOnce(`mask on ${el.type} elements (no offscreen canvas; drawing unmasked)`);
      }
      ctx.save();
      if (opacity !== undefined || opts.alpha !== undefined) {
        ctx.globalAlpha = clamp01(opacity ?? 1) * (opts.alpha !== undefined ? clamp01(opts.alpha) : 1);
      }
      try {
        await drawOne(ctx);
      } finally {
        ctx.restore();
      }
    }
    } finally {
      ctx.restore();
    }
  }

  private async drawBackground(ctx: Ctx, scene: NormalizedScene, W: number, H: number, localT = 0) {
    const bg = scene.background ?? this.norm.background;
    if (!bg || bg.type === "color") {
      ctx.fillStyle = bg?.type === "color" ? bg.value : "#000000";
      ctx.fillRect(0, 0, W, H);
      return;
    }
    if (bg.type === "gradient") {
      const g =
        bg.direction === "horizontal"
          ? ctx.createLinearGradient(0, 0, W, 0)
          : ctx.createLinearGradient(0, 0, 0, H);
      g.addColorStop(0, bg.from);
      g.addColorStop(1, bg.to);
      ctx.fillStyle = g;
      ctx.fillRect(0, 0, W, H);
      return;
    }
    if (bg.type === "image") {
      const img = await this.image(bg.src);
      this.drawFitted(ctx, img, 0, 0, W, H, "cover");
      return;
    }
    if (bg.type === "video") {
      if (bg.loop) this.warnOnce("loop on video backgrounds (source is not looped)");
      const frame = await this.videoFrame(bg.src, Math.max(0, localT));
      this.drawFitted(ctx, frame, 0, 0, W, H, "cover");
      return;
    }
    throw new Error(`[kino:frames] unknown background type "${(bg as { type: string }).type}".`);
  }

  private drawFitted(ctx: Ctx, img: any, x: number, y: number, w: number, h: number, fit: string, blurPx = 0) {
    const iw = img.width || w;
    const ih = img.height || h;
    let dw = w;
    let dh = h;
    if (fit === "cover" || fit === "contain") {
      const s = fit === "cover" ? Math.max(w / iw, h / ih) : Math.min(w / iw, h / ih);
      dw = iw * s;
      dh = ih * s;
    } else if (fit === "none") {
      dw = iw;
      dh = ih;
    }
    const dx = x + (w - dw) / 2;
    const dy = y + (h - dh) / 2;
    ctx.save();
    if (fit === "cover") {
      ctx.beginPath();
      ctx.rect(x, y, w, h);
      ctx.clip();
    }
    if (blurPx > 0) ctx.filter = `blur(${blurPx}px)`;
    ctx.drawImage(img, dx, dy, dw, dh);
    ctx.restore();
  }

  private boxFor(
    el: NormalizedElement,
    localT: number,
    natural: { w: number; h: number },
    handoverOffset?: { dx: number; dy: number; sx?: number; sy?: number; hingeX?: "left" | "right"; hingeY?: "top" | "bottom" }
  ): { x: number; y: number; w: number; h: number } {
    const { width: W, height: H } = this.norm;
    const anim = el.animation;
    let w = (el as { width?: number }).width ?? natural.w;
    let h = (el as { height?: number }).height ?? natural.h;
    const scale = animValue(anim?.scale, localT, el.startAt);
    if (scale !== undefined) {
      w *= scale;
      h *= scale;
    }
    const ax = animValue(anim?.x, localT, el.startAt) ?? 0;
    const ay = animValue(anim?.y, localT, el.startAt) ?? 0;
    let x = resolvePos(el.x, W, w) + (el.offsetX ?? 0) + ax + (handoverOffset?.dx ?? 0);
    let y = resolvePos(el.y, H, h) + (el.offsetY ?? 0) + ay + (handoverOffset?.dy ?? 0);
    // Flip handover: squeeze about the hinge edge. Position was resolved
    // against the unsqueezed size, so shift by the width given up on the
    // hinge side (a right hinge keeps the right edge fixed).
    if (handoverOffset?.sx !== undefined) {
      const nw = w * handoverOffset.sx;
      if (handoverOffset.hingeX === "right") x += w - nw;
      w = nw;
    }
    if (handoverOffset?.sy !== undefined) {
      const nh = h * handoverOffset.sy;
      if (handoverOffset.hingeY === "bottom") y += h - nh;
      h = nh;
    }
    return { x, y, w, h };
  }

  private async drawImageElement(
    ctx: Ctx,
    el: Extract<NormalizedElement, { type: "image" }>,
    localT: number,
    sceneIdx: number,
    elemIdx: number,
    hOff?: { dx: number; dy: number; sx?: number; sy?: number; hingeX?: "left" | "right"; hingeY?: "top" | "bottom" }
  ) {
    // http(s)/data: sources reach the platform loader as-is: the Node
    // exporter prestages them to disk (see render-frames), the browser
    // preview loads the URL directly.
    const img = await this.image(el.src);
    const natural = { w: img.width || el.width || 0, h: img.height || el.height || 0 };
    if (el.width === undefined && el.height === undefined) {
      const s = Math.min(1, this.norm.width / Math.max(1, natural.w), this.norm.height / Math.max(1, natural.h));
      natural.w *= s;
      natural.h *= s;
    } else if (el.width !== undefined && el.height === undefined) {
      natural.h = (el.width * natural.h) / Math.max(1, natural.w);
      natural.w = el.width;
    }
    void sceneIdx;
    void elemIdx;
    const box = this.boxFor(el, localT, natural, hOff);
    const blur = (el as { blur?: number | { sigma?: number; layers?: number } }).blur;
    const blurPx = typeof blur === "number" ? blur : blur ? (blur.sigma ?? 0) : 0;
    this.drawFitted(ctx, img, box.x, box.y, box.w, box.h, el.fit ?? "fill", blurPx);
  }

  /**
   * The frame at `src`/`timeSec` through the injected loader, or â€” in a
   * browser with no loader injected â€” a seeked HTMLVideoElement built here.
   * Node has no decoder without the injected ffmpeg-still loader, so there
   * the missing dep stays a loud error.
   */
  private async videoFrame(src: string, timeSec: number): Promise<any> {
    if (this.deps.loadVideoFrame) return this.deps.loadVideoFrame(src, timeSec);
    const doc = (globalThis as any).document;
    if (doc?.createElement) return browserVideoFrame(doc, src, timeSec);
    throw new Error(
      "[kino:frames] this platform has no video frame loader (loadVideoFrame dep). Use the ffmpeg engine, or run through serve/render-frames which decode video stills with ffmpeg."
    );
  }

  private async drawVideoElement(
    ctx: Ctx,
    el: Extract<NormalizedElement, { type: "video" }>,
    localT: number,
    sceneIdx: number,
    elemIdx: number,
    hOff?: { dx: number; dy: number; sx?: number; sy?: number; hingeX?: "left" | "right"; hingeY?: "top" | "bottom" }
  ) {
    if (el.cuts?.length || el.keep?.length) {
      this.warnOnce("cuts/keep remapping on video elements (trimStart/speed only)");
    }
    if (el.loop) this.warnOnce("loop on video elements (source is not looped)");
    // Source clock: element-local time retimed by speed, offset by trimStart.
    const local = Math.max(0, localT - el.startAt);
    const srcT = Math.max(0, (el.trimStart ?? 0) + local * (el.speed ?? 1));
    const frame = await this.videoFrame(el.src, srcT);
    const fw = frame.videoWidth || frame.width || 0;
    const fh = frame.videoHeight || frame.height || 0;
    const natural = { w: fw || el.width || 0, h: fh || el.height || 0 };
    if (el.width === undefined && el.height === undefined) {
      const s = Math.min(1, this.norm.width / Math.max(1, natural.w), this.norm.height / Math.max(1, natural.h));
      natural.w *= s;
      natural.h *= s;
    } else if (el.width !== undefined && el.height === undefined) {
      natural.h = (el.width * natural.h) / Math.max(1, natural.w);
      natural.w = el.width;
    }
    void sceneIdx;
    void elemIdx;
    const box = this.boxFor(el, localT, natural, hOff);
    const blur = (el as { blur?: number | { sigma?: number; layers?: number } }).blur;
    const blurPx = typeof blur === "number" ? blur : blur ? (blur.sigma ?? 0) : 0;
    this.drawFitted(ctx, frame, box.x, box.y, box.w, box.h, el.fit ?? "fill", blurPx);
  }

  private drawShape(ctx: Ctx, el: Extract<NormalizedElement, { type: "shape" }>, localT: number, hOff?: { dx: number; dy: number; sx?: number; sy?: number; hingeX?: "left" | "right"; hingeY?: "top" | "bottom" }) {
    const box = this.boxFor(el, localT, { w: el.width, h: el.height }, hOff);
    ctx.save();
    // Rotation around the box centre, mirroring text. Frame engine only.
    const rotateDeg = animValue(el.animation?.rotate, localT, el.startAt) ?? 0;
    if (rotateDeg) {
      const cx = box.x + box.w / 2;
      const cy = box.y + box.h / 2;
      ctx.translate(cx, cy);
      ctx.rotate((rotateDeg * Math.PI) / 180);
      ctx.translate(-cx, -cy);
    }
    if (el.shape === "rect") {
      const r = Math.min(el.radius ?? 0, box.w / 2, box.h / 2);
      ctx.beginPath();
      if (typeof ctx.roundRect === "function") ctx.roundRect(box.x, box.y, box.w, box.h, r);
      else ctx.rect(box.x, box.y, box.w, box.h);
    } else if (el.shape === "ellipse") {
      ctx.beginPath();
      ctx.ellipse(box.x + box.w / 2, box.y + box.h / 2, box.w / 2, box.h / 2, 0, 0, Math.PI * 2);
    } else {
      ctx.beginPath();
      ctx.moveTo(box.x + (el.x1 ?? 0), box.y + (el.y1 ?? 0));
      ctx.lineTo(box.x + (el.x2 ?? box.w), box.y + (el.y2 ?? box.h));
    }
    if (el.fill && el.fill !== "transparent" && el.shape !== "line") {
      ctx.fillStyle = el.fill;
      ctx.fill();
    }
    if (el.stroke) {
      ctx.strokeStyle = el.stroke;
      ctx.lineWidth = el.strokeWidth ?? 1;
      ctx.stroke();
    }
    ctx.restore();
  }

  private drawText(ctx: Ctx, el: NormalizedTextElement, localT: number, hOff?: { dx: number; dy: number; sx?: number; sy?: number; hingeX?: "left" | "right"; hingeY?: "top" | "bottom" }) {
    let fontSize = el.fontSize ?? 32;
    const family = this.deps.fontAliasFor(el.fontFile);
    const setFont = (fs: number) => {
      ctx.font = `${el.fontStyle ? `${el.fontStyle} ` : ""}${fs}px "${family}"`;
      try {
        ctx.letterSpacing = el.letterSpacing !== undefined ? `${el.letterSpacing}px` : "0px";
      } catch {
        /* canvas impl without letterSpacing: wrap widths stay approximate */
      }
    };
    ctx.save();
    setFont(fontSize);
    ctx.textBaseline = "top";

    const up = (s: string) => (el.uppercase ? s.toUpperCase() : s);

    const words = el.captionWords;
    const relT = localT - el.startAt;
    const specFor = (idx: number) => el.wordAnims?.[idx];
    // Rotating text: the phrase shown at relT for word idx, plus the flip
    // squash (1 = settled, 0 = edge-on at the swap midpoint).
    const rotatingAt = (idx: number, original: string) => {
      const s = specFor(idx);
      const list = s?.rotateWords;
      if (!list?.length || !words?.[idx]) return { text: original, squash: 1 };
      const interval = Math.max(0.05, s?.interval ?? 2.2);
      const dur = Math.max(0.01, s?.duration ?? 0.4);
      const t = Math.max(0, relT - words[idx].at);
      const k = Math.floor(t / interval);
      const cur = list[k % list.length];
      if (k === 0 || t % interval >= dur) return { text: cur, squash: 1 };
      const p = (t % interval) / dur;
      if (p < 0.5) return { text: list[(k - 1 + list.length) % list.length], squash: Math.max(0, 1 - p * 2) };
      return { text: cur, squash: Math.max(0, p * 2 - 1) };
    };
    let spaceW = ctx.measureText(" ").width;
    const measureWord = (w: string) => ctx.measureText(w).width;
    // Only one word is ever the hot one, so the line does not need room for
    // every word to grow â€” just a gap wide enough for the *widest* word to
    // grow into. Reserving the scaled width for every word cost ~14% of the
    // line and shrank the whole caption for nothing.
    const hotScale = (() => {
      let m = el.highlightScale !== undefined && el.highlightScale > 0 ? el.highlightScale : 1;
      for (const s of el.wordAnims ?? []) {
        if (s?.activeScale) m = Math.max(m, s.activeScale);
        if (Array.isArray(s?.scale)) m = Math.max(m, s.scale[0]);
        else if (typeof s?.scale === "number") m = Math.max(m, s.scale);
      }
      return m;
    })();

    const wrapWords = (list: string[], avail: number, gap: number): string[][] => {
      const out: string[][] = [];
      let cur: string[] = [];
      let curW = 0;
      for (const w of list) {
        const ww = measureWord(w);
        if (cur.length && curW + gap + ww > avail) {
          out.push(cur);
          cur = [w];
          curW = ww;
        } else {
          curW += (cur.length ? gap : 0) + ww;
          cur.push(w);
        }
      }
      if (cur.length) out.push(cur);
      return out;
    };

    let lines: string[][] = el.content.split("\n").map((l) => l.split(/\s+/).filter(Boolean).map(up));
    let lineWidths: number[] = [];
    let gapW = spaceW;
    if (words) {
      // The gap between words carries half the hot word's growth on each side:
      // the scaled word overflows its cell evenly left and right, into space
      // that is guaranteed to be empty whichever word is hot.
      // Displayed words: rotating slots show the phrase current at relT, so
      // the line re-breaks and neighbours shift as the slot's width changes.
      const displayWords = words.map((w, i) => up(rotatingAt(i, w.word).text));
      const widest = Math.max(...displayWords.map((w) => measureWord(w)), 0);
      gapW = spaceW + ((hotScale - 1) * widest) / 2;

      // Karaoke captions wrap like the presets do: to 92% of the frame by
      // default, shrinking the font when even one word is too wide. Without
      // this a full sentence at subtitle size runs off both edges.
      const avail = el.maxWidth ?? Math.floor(this.norm.width * 0.92);
      const widestCell = widest + (hotScale - 1) * widest;
      if (widestCell > avail) {
        fontSize = Math.max(8, Math.floor((fontSize * avail) / widestCell));
        setFont(fontSize);
        spaceW = ctx.measureText(" ").width;
        const widestAfter = Math.max(...displayWords.map((w) => measureWord(w)), 0);
        gapW = spaceW + ((hotScale - 1) * widestAfter) / 2;
      }
      // A pill extends `0.3em` past the glyph on each side, into the gap.
      // Guarantee the gap always exceeds that, or the pill eats its neighbours.
      if ((el.wordAnims ?? []).some((s) => s?.pill)) {
        gapW = Math.max(gapW, fontSize * 0.3 + 8);
      }
      lines = wrapWords(displayWords, avail, gapW);
    } else if (el.maxWidth) {
      const wrapped: string[][] = [];
      for (const srcLine of lines) wrapped.push(...wrapWords(srcLine, el.maxWidth, gapW));
      lines = wrapped;
    }
    lineWidths = lines.map(
      (l) => l.reduce((a, w, i) => a + measureWord(w) + (i ? gapW : 0), 0)
    );
    const boxW = Math.max(...lineWidths, 0);
    const advance = fontSize * (el.lineHeight ?? 1.2);
    const boxH = lines.length * advance;
    const box = this.boxFor(el, localT, { w: boxW, h: boxH }, hOff);
    const align = el.textAlign ?? "left";

    // Scale animation grows the glyphs themselves, around the centre of the
    // unscaled layout box â€” the same anchoring the ffmpeg path uses (it
    // scales `fontsize` and recentres by the scaled text size). `boxFor`
    // scales the box here, which is only right when the position depends on
    // the element size (centred/right/percentage); for a numeric top-left the
    // scaled box's centre drifts with the scale, so recompute the unscaled
    // origin the same way `boxFor` does. Without this, text `scale` moved
    // only the background box and every pop preset looked static.
    const scaleAnim = animValue(el.animation?.scale, localT, el.startAt);
    let boxX = box.x;
    let boxY = box.y;
    if (scaleAnim !== undefined) {
      const axv = animValue(el.animation?.x, localT, el.startAt) ?? 0;
      const ayv = animValue(el.animation?.y, localT, el.startAt) ?? 0;
      boxX = resolvePos(el.x, this.norm.width, boxW) + (el.offsetX ?? 0) + axv + (hOff?.dx ?? 0);
      boxY = resolvePos(el.y, this.norm.height, boxH) + (el.offsetY ?? 0) + ayv + (hOff?.dy ?? 0);
    }
    const cx = boxX + boxW / 2;
    const cy = boxY + boxH / 2;

    // Rotation (degrees) around the text box centre, plus the scale above.
    // Frame engine only for rotation â€” the ffmpeg compiler has no text
    // rotation and ignores that channel.
    const rotateDeg = animValue(el.animation?.rotate, localT, el.startAt) ?? 0;
    if (rotateDeg || (scaleAnim !== undefined && scaleAnim !== 1)) {
      ctx.translate(cx, cy);
      if (rotateDeg) ctx.rotate((rotateDeg * Math.PI) / 180);
      if (scaleAnim !== undefined) {
        const s = Math.max(0, scaleAnim);
        ctx.scale(s, s);
      }
      ctx.translate(-cx, -cy);
    }

    if (el.box) {
      const pad = el.boxPadding ?? 8;
      ctx.fillStyle = el.boxColor ?? "#000000";
      ctx.fillRect(boxX - pad, boxY - pad, boxW + pad * 2, boxH + pad * 2);
    }

    let currentWord = -1;
    if (words) {
      for (let i = 0; i < words.length; i++) {
        const w = words[i];
        const next = words[i + 1];
        if (relT >= w.at && (next ? relT < next.at : relT < w.at + w.duration)) currentWord = i;
      }
    }

    // --- per-word animation (frame engine) ---------------------------------
    // One evaluation site for every word effect: entrance transforms settle
    // to identity while the word is current, `activeScale` holds for its
    // spoken span, and scramble locks glyphs left-to-right. Past/future words
    // draw plain, so the layout never reflows.
    const SCRAMBLE_POOL = "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789<>+*#&%$@!?";
    const chanVal = (v: number | [number, number] | undefined, settled: number, e: number) =>
      v === undefined ? settled : Array.isArray(v) ? v[0] + (v[1] - v[0]) * e : v + (settled - v) * e;
    const scrambleGlyph = (tick: number, wi: number, ci: number) => {
      let h = (tick * 2654435761 + wi * 40503 + ci * 97) >>> 0;
      h ^= h >> 13; h = (h * 1274126177) >>> 0; h ^= h >> 16;
      return SCRAMBLE_POOL[h % SCRAMBLE_POOL.length];
    };
    const scrambled = (text: string, progress: number, wi: number, tick: number) => {
      if (progress >= 1) return text;
      const locked = Math.floor(progress * text.length);
      return [...text].map((ch, i) =>
        i < locked || !/[A-Za-z0-9]/.test(ch) ? ch : scrambleGlyph(tick, wi, i)
      ).join("");
    };
    const wordAnimAt = (idx: number, at: number, letter = 0) => {
      const s = specFor(idx);
      // Rotating slots cycle for as long as they're on screen, not only while
      // spoken; every other channel still gates on the current word.
      const isRot = !!s?.rotateWords?.length;
      if (!s || (!isRot && idx !== currentWord)) return null;
      const dur = Math.max(0.001, s.duration ?? 0.2);
      const elapsed = relT - at - (s.delay ?? 0) - letter * (s.stagger ?? 0);
      const p = Math.min(1, Math.max(0, elapsed / dur));
      const e = ease(s.easing, p);
      const scrDur = s.scramble === true ? dur : typeof s.scramble === "number" ? s.scramble : 0;
      return {
        spec: s,
        p,
        e,
        scale: chanVal(s.scale, 1, e) * (idx === currentWord ? (s.activeScale ?? 1) : 1),
        dy: chanVal(s.y, 0, e),
        rot: chanVal(s.rotate, 0, e),
        alpha: chanVal(s.opacity, 1, e),
        scrP: scrDur > 0 ? Math.min(1, Math.max(0, (relT - at - (s.delay ?? 0)) / scrDur)) : 1,
        // Rotating-text flip: squash on Y through the swap midpoint.
        squash: s.rotateWords?.length ? rotatingAt(idx, words?.[idx]?.word ?? "").squash : 1,
        rotText: s.rotateWords?.length ? rotatingAt(idx, words?.[idx]?.word ?? "").text : undefined,
      };
    };

    const drawGlyph = (text: string, x: number, y: number, isCurrent: boolean, alpha = 1) => {
      const blur = el.shadow?.blur ?? 0;
      ctx.save();
      if (alpha < 1) ctx.globalAlpha = (ctx.globalAlpha ?? 1) * alpha;
      if (el.shadow && blur <= 0) {
        ctx.fillStyle = el.shadow.color;
        ctx.fillText(text, x + (el.shadow.x ?? 0), y + (el.shadow.y ?? 0));
      }
      if (el.stroke) {
        ctx.strokeStyle = el.stroke.color;
        ctx.lineWidth = el.stroke.width * 2;
        ctx.lineJoin = "round";
        ctx.strokeText(text, x, y);
      }
      if (isCurrent && el.highlight) ctx.fillStyle = el.highlight;
      else if (el.fontGradient?.stops?.length) {
        const g = el.fontGradient;
        const [x0, y0, x1, y1] =
          g.direction === "vertical" ? [boxX, boxY, boxX, boxY + boxH]
          : g.direction === "diagonal" ? [boxX, boxY, boxX + boxW, boxY + boxH]
          : [boxX, boxY, boxX + boxW, boxY];
        const grad = ctx.createLinearGradient(x0, y0, x1, y1);
        g.stops.forEach((c: string, i: number) =>
          grad.addColorStop(g.stops.length < 2 ? 0 : i / (g.stops.length - 1), c));
        ctx.fillStyle = grad;
      } else ctx.fillStyle = el.fontColor ?? "#ffffff";
      if (el.shadow && blur > 0) {
        ctx.shadowColor = el.shadow.color;
        ctx.shadowBlur = blur;
        ctx.shadowOffsetX = el.shadow.x ?? 0;
        ctx.shadowOffsetY = el.shadow.y ?? 0;
      }
      ctx.fillText(text, x, y);
      if (blur > 0) {
        ctx.shadowBlur = 0;
        ctx.shadowOffsetX = 0;
        ctx.shadowOffsetY = 0;
      }
      ctx.restore();
    };

    const drawWord = (word: string, x: number, y: number, isCurrent: boolean, idx: number) => {
      const at = words?.[idx]?.at ?? 0;
      const anim = wordAnimAt(idx, at);
      const tick = Math.floor(relT * 24);
      const applyT = (cx: number, cy: number, a: NonNullable<typeof anim>) => {
        ctx.save();
        ctx.translate(cx, cy);
        if (a.rot) ctx.rotate((a.rot * Math.PI) / 180);
        ctx.scale(Math.max(0, a.scale), Math.max(0, a.scale) * (a.squash ?? 1));
        ctx.translate(-cx, -cy + a.dy);
      };
      const spec = anim?.spec;
      if (anim && spec && (spec.stagger ?? 0) > 0) {
        // Letter-by-letter: each glyph gets its own entrance progress.
        let gx = x;
        [...word].forEach((ch, ci) => {
          const a = wordAnimAt(idx, at, ci) ?? anim;
          const shown = scrambled(ch, a.scrP >= 1 || ci < Math.floor(a.scrP * word.length) ? 1 : 0, idx, tick);
          const cw = measureWord(ch);
          const needs = a.scale !== 1 || a.dy !== 0 || a.rot !== 0 || a.alpha < 1;
          if (needs) applyT(gx + cw / 2, y + fontSize / 2, a);
          drawGlyph(shown === "" ? ch : shown, gx, y, isCurrent, a.alpha);
          if (needs) ctx.restore();
          gx += cw;
        });
        return;
      }
      // Rotating text overrides the shown phrase; the flip squash rides along.
      const shown = anim?.rotText !== undefined ? (el.uppercase ? anim.rotText.toUpperCase() : anim.rotText) : anim ? scrambled(word, anim.scrP, idx, tick) : word;
      const needs = anim && (anim.scale !== 1 || anim.dy !== 0 || anim.rot !== 0 || anim.alpha < 1 || (anim.squash ?? 1) !== 1);
      if (needs && anim) applyT(x + measureWord(word) / 2, y + fontSize / 2, anim);
      if (spec?.pill && anim) {
        // Pill behind the rotating slot; padding eats into the gap, and the
        // advance loop adds the same padding after this word.
        const padX = fontSize * 0.3;
        const pw = measureWord(word) + padX * 2;
        const ph = fontSize * 1.28;
        const py = y - fontSize * 0.14;
        ctx.save();
        ctx.fillStyle = spec.pill;
        ctx.beginPath();
        if (typeof (ctx as any).roundRect === "function") (ctx as any).roundRect(x - padX, py, pw, ph, fontSize * 0.22);
        else ctx.rect(x - padX, py, pw, ph);
        ctx.fill();
        ctx.restore();
      }
      drawGlyph(shown, x, y, isCurrent, anim?.alpha ?? 1);
      if (el.underline) {
        ctx.fillRect(x, y + fontSize + 2, measureWord(word), Math.max(2, fontSize / 16));
      }
      if (needs) ctx.restore();
    };

    let wordIndex = 0;
    lines.forEach((line, li) => {
      const lw = lineWidths[li];
      let x =
        boxX +
        (align === "center" ? (boxW - lw) / 2 : align === "right" ? boxW - lw : 0);
      const y = boxY + li * advance;
      for (const word of line) {
        drawWord(word, x, y, words ? wordIndex === currentWord : false, wordIndex);
        x += measureWord(word) + gapW;
        wordIndex++;
      }
    });
    ctx.restore();
  }

  private async drawHtml(
    ctx: Ctx,
    el: Extract<NormalizedElement, { type: "html" }>,
    localT: number,
    sceneIdx: number,
    elemIdx: number,
    hOff?: { dx: number; dy: number; sx?: number; sy?: number; hingeX?: "left" | "right"; hingeY?: "top" | "bottom" }
  ) {
    const flat = this.flatIndex(sceneIdx, elemIdx);
    const png = this.deps.takumiSrcFor?.(flat);
    if (!png) {
      throw new Error(
        "[kino:frames] browser HTML elements are not supported yet (Takumi PNGs only). Use tak: markup or the ffmpeg engine."
      );
    }
    const img = await this.image(png);
    const box = this.boxFor(el, localT, { w: el.width, h: el.height }, hOff);
    this.drawFitted(ctx, img, box.x, box.y, box.w, box.h, el.fit ?? "fill");
  }
}

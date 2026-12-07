import { spawn } from "node:child_process";
import { existsSync, readdirSync, rmSync } from "node:fs";
import { basename, dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { Canvas, FontLibrary, loadImage } from "skia-canvas";
import { normalizeComposition } from "../normalize/index.js";
import { buildAudioMix } from "./audio.js";
import { bundledFontsDir } from "../fonts.js";
import { buildEncoderFlags, resolveEncoderSync } from "./encoder-flags.js";
import { scratchDir } from "./scratch.js";
import type {
  KinoComposition,
  NormalizedComposition,
  NormalizedElement,
  NormalizedScene,
  NormalizedTextElement,
  RenderOptions,
} from "../types/index.js";
import type { Easing } from "../types/animation.js";

/**
 * The frame engine (`engine: "frames"`): kino composes pixels itself, one
 * frame at a time, and ffmpeg only decodes, encodes and muxes.
 *
 * This is the renderer the ffmpeg filtergraph cannot be: `draw(ctx, t)` is a
 * pure function of time, so the same drawing code can drive the Studio's
 * live browser preview (canvas) and the Node exporter (skia-canvas) without
 * drifting apart. The old compiler stays the default engine until this one
 * passes the parity gates; see `.memory/index.md` (frame engine row).
 *
 * v1 scope: colour/gradient/image backgrounds, image, shape and text
 * elements (including karaoke caption words), `tak:` HTML via its
 * pre-rendered PNGs, and the full audio mix through the existing
 * `buildAudioMix` graph rendered to one WAV. Video elements, scene
 * transitions and browser HTML throw; layer transitions, blends, masks,
 * grades, chroma key, blur and motion blur warn once and are skipped;
 * remote/`yt:` sources are rejected; expression-string positions are not
 * evaluated (the element is centred, with one warning).
 */

type Ctx = any;

const moduleDir =
  typeof __dirname !== "undefined" ? __dirname : dirname(fileURLToPath(import.meta.url));

const clamp01 = (v: number) => Math.min(1, Math.max(0, v));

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
}

function animValue(anim: AnimValue | undefined, localT: number, startAt: number): number | undefined {
  if (!anim) return undefined;
  const p = anim.duration > 0 ? clamp01((localT - startAt - (anim.delay ?? 0)) / anim.duration) : 1;
  return anim.from + (anim.to - anim.from) * ease(anim.easing, p);
}

/**
 * Numeric twin of `formatPosition`/`formatTextPosition`: percentages scale
 * the centred default, exactly as the compiler's expressions do, so a
 * composition positions identically in both engines.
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
  if (pct) return centred * (parseFloat(pct[1]) / 100);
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
  // warn once — the docs list this under frame-engine v1 limits.
  if (!warnedExprPos) {
    warnedExprPos = true;
    console.warn(
      "[kino:frames] expression-string positions are not evaluated by the frame engine; the element is centred instead. Use numbers, percentages or named positions, or the ffmpeg engine."
    );
  }
  return centred;
}

let warnedExprPos = false;

const fontFamilies = new Map<string, string>();
const registeredFamilies = new Set<string>();

function familyFor(file: string | undefined): string {
  const bundled =
    file ??
    join(moduleDir, "..", "assets", "Inter-Regular.ttf");
  if (fontFamilies.has(bundled)) return fontFamilies.get(bundled)!;
  if (!existsSync(bundled)) return "sans-serif";

  // Bundled fonts register as a family group (every weight/italic of
  // Poppins, Inter, …) so `fontStyle: "700"`/`"italic"` selects the real
  // face instead of a synthesized one. User files register singly.
  const dir = resolve(dirname(bundled));
  const fontsDir = resolve(bundledFontsDir());
  const assetsDir = dirname(fontsDir);
  if (dir === fontsDir || dir === assetsDir) {
    const prefix = basename(bundled).split("-")[0];
    if (!registeredFamilies.has(prefix)) {
      registeredFamilies.add(prefix);
      const files = readdirSync(dir)
        .filter((f) => f.toLowerCase().endsWith(".ttf") && f.startsWith(prefix))
        .map((f) => join(dir, f));
      FontLibrary.use({ [prefix]: files.length ? files : bundled });
    }
    fontFamilies.set(bundled, prefix);
    return prefix;
  }

  const alias = `kino-${Math.abs([...bundled].reduce((a, c) => a * 31 + c.charCodeAt(0), 0)).toString(36)}`;
  FontLibrary.use({ [alias]: bundled });
  fontFamilies.set(bundled, alias);
  return alias;
}

function isRemote(src: string): boolean {
  return /^https?:\/\//i.test(src) || src.startsWith("yt:");
}

class FrameRenderer {
  private images = new Map<string, Promise<any>>();
  private warned = new Set<string>();

  constructor(
    private norm: NormalizedComposition,
    private takumiRenders?: Map<unknown, string>
  ) {}

  private warnOnce(what: string) {
    if (this.warned.has(what)) return;
    this.warned.add(what);
    console.warn(`[kino:frames] ${what} is not drawn by the frame engine yet (skipped).`);
  }

  private image(src: string): Promise<any> {
    let p = this.images.get(src);
    if (!p) {
      p = loadImage(resolve(src));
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

  async draw(ctx: Ctx, t: number): Promise<void> {
    const { width: W, height: H } = this.norm;
    const sceneIdx = this.norm.scenes.reduce(
      (acc, s, i) => (t >= s.startTime ? i : acc),
      0
    );
    const scene: NormalizedScene = this.norm.scenes[sceneIdx];
    if (!scene) throw new Error("[kino:frames] composition has no scenes");
    if (scene.transition) {
      throw new Error(
        `[kino:frames] scene transitions are not supported yet (scene "${scene.id}"). Use hard cuts or the ffmpeg engine.`
      );
    }
    const localT = t - scene.startTime;
    await this.drawBackground(ctx, scene, W, H);

    const ordered = scene.elements
      .map((el, i) => ({ el, i }))
      .sort((a, b) => (a.el.zIndex ?? 0) - (b.el.zIndex ?? 0) || a.i - b.i);

    for (const { el, i } of ordered) {
      const end = el.duration !== undefined ? el.startAt + el.duration : scene.duration;
      if (localT < el.startAt || localT >= end) continue;
      const extra = el as unknown as Record<string, unknown>;
      for (const feature of ["grade", "chromaKey", "transition", "transitionTo", "motionBlur", "blur", "blend", "mask"] as const) {
        if (extra[feature] !== undefined) this.warnOnce(`${feature} on ${el.type} elements`);
      }
      const anim = el.animation;
      const opacity = animValue(anim?.opacity, localT, el.startAt);
      ctx.save();
      if (opacity !== undefined) ctx.globalAlpha = clamp01(opacity);
      try {
        if (el.type === "image") {
          await this.drawImageElement(ctx, el, localT, sceneIdx, i);
        } else if (el.type === "shape") {
          this.drawShape(ctx, el, localT);
        } else if (el.type === "text") {
          this.drawText(ctx, el, localT);
        } else if (el.type === "html") {
          await this.drawHtml(ctx, el, localT, sceneIdx, i);
        } else if (el.type === "video") {
          throw new Error(
            "[kino:frames] video elements are not supported yet (ffmpeg decode pipe is a later slice). Use the ffmpeg engine."
          );
        }
      } finally {
        ctx.restore();
      }
    }
  }

  private async drawBackground(ctx: Ctx, scene: NormalizedScene, W: number, H: number) {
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
      if (isRemote(bg.src)) throw new Error("[kino:frames] remote background images are not supported yet.");
      const img = await this.image(bg.src);
      this.drawFitted(ctx, img, 0, 0, W, H, "cover");
      return;
    }
    throw new Error("[kino:frames] video backgrounds are not supported yet.");
  }

  private drawFitted(ctx: Ctx, img: any, x: number, y: number, w: number, h: number, fit: string) {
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
    ctx.drawImage(img, dx, dy, dw, dh);
    ctx.restore();
  }

  private boxFor(
    el: NormalizedElement,
    localT: number,
    natural: { w: number; h: number }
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
    const x = resolvePos(el.x, W, w) + (el.offsetX ?? 0) + ax;
    const y = resolvePos(el.y, H, h) + (el.offsetY ?? 0) + ay;
    return { x, y, w, h };
  }

  private async drawImageElement(
    ctx: Ctx,
    el: Extract<NormalizedElement, { type: "image" }>,
    localT: number,
    sceneIdx: number,
    elemIdx: number
  ) {
    if (isRemote(el.src)) {
      throw new Error(`[kino:frames] remote image sources are not supported yet: ${el.src}`);
    }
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
    const box = this.boxFor(el, localT, natural);
    this.drawFitted(ctx, img, box.x, box.y, box.w, box.h, el.fit ?? "fill");
  }

  private drawShape(ctx: Ctx, el: Extract<NormalizedElement, { type: "shape" }>, localT: number) {
    const box = this.boxFor(el, localT, { w: el.width, h: el.height });
    ctx.save();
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

  private drawText(ctx: Ctx, el: NormalizedTextElement, localT: number) {
    let fontSize = el.fontSize ?? 32;
    const family = familyFor(el.fontFile);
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
    let spaceW = ctx.measureText(" ").width;
    const measureWord = (w: string) => ctx.measureText(w).width;

    const wrapWords = (list: string[], avail: number): string[][] => {
      const out: string[][] = [];
      let cur: string[] = [];
      let curW = 0;
      for (const w of list) {
        const ww = measureWord(w);
        if (cur.length && curW + spaceW + ww > avail) {
          out.push(cur);
          cur = [w];
          curW = ww;
        } else {
          curW += (cur.length ? spaceW : 0) + ww;
          cur.push(w);
        }
      }
      if (cur.length) out.push(cur);
      return out;
    };

    let lines: string[][] = el.content.split("\n").map((l) => l.split(/\s+/).filter(Boolean).map(up));
    let lineWidths: number[] = [];
    if (words) {
      // Karaoke captions wrap like the presets do: to 92% of the frame by
      // default, shrinking the font when even one word is too wide. Without
      // this a full sentence at subtitle size runs off both edges.
      const avail = el.maxWidth ?? Math.floor(this.norm.width * 0.92);
      const maxWordW = Math.max(...words.map((w) => measureWord(up(w.word))), 0);
      if (maxWordW > avail) {
        fontSize = Math.max(8, Math.floor((fontSize * avail) / maxWordW));
        setFont(fontSize);
        spaceW = ctx.measureText(" ").width;
      }
      lines = wrapWords(words.map((w) => up(w.word)), avail);
    } else if (el.maxWidth) {
      const wrapped: string[][] = [];
      for (const srcLine of lines) wrapped.push(...wrapWords(srcLine, el.maxWidth));
      lines = wrapped;
    }
    lineWidths = lines.map(
      (l) => l.reduce((a, w, i) => a + measureWord(w) + (i ? spaceW : 0), 0)
    );
    const boxW = Math.max(...lineWidths, 0);
    const advance = fontSize * (el.lineHeight ?? 1.2);
    const boxH = lines.length * advance;
    const box = this.boxFor(el, localT, { w: boxW, h: boxH });
    const align = el.textAlign ?? "left";

    if (el.box) {
      const pad = el.boxPadding ?? 8;
      ctx.fillStyle = el.boxColor ?? "#000000";
      ctx.fillRect(box.x - pad, box.y - pad, boxW + pad * 2, boxH + pad * 2);
    }

    const relT = localT - el.startAt;
    let currentWord = -1;
    if (words) {
      for (let i = 0; i < words.length; i++) {
        const w = words[i];
        const next = words[i + 1];
        if (relT >= w.at && (next ? relT < next.at : relT < w.at + w.duration)) currentWord = i;
      }
    }

    const drawWord = (word: string, x: number, y: number, isCurrent: boolean) => {
      if (el.shadow) {
        ctx.fillStyle = el.shadow.color;
        ctx.fillText(word, x + (el.shadow.x ?? 0), y + (el.shadow.y ?? 0));
      }
      if (el.stroke) {
        ctx.strokeStyle = el.stroke.color;
        ctx.lineWidth = el.stroke.width * 2;
        ctx.lineJoin = "round";
        ctx.strokeText(word, x, y);
      }
      ctx.fillStyle = isCurrent && el.highlight ? el.highlight : el.fontColor ?? "#ffffff";
      ctx.fillText(word, x, y);
      if (el.underline) {
        ctx.fillRect(x, y + fontSize + 2, measureWord(word), Math.max(2, fontSize / 16));
      }
    };

    let wordIndex = 0;
    lines.forEach((line, li) => {
      const lw = lineWidths[li];
      let x =
        box.x +
        (align === "center" ? (boxW - lw) / 2 : align === "right" ? boxW - lw : 0);
      const y = box.y + li * advance;
      for (const word of line) {
        drawWord(word, x, y, words ? wordIndex === currentWord : false);
        x += measureWord(word) + spaceW;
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
    elemIdx: number
  ) {
    const flat = this.flatIndex(sceneIdx, elemIdx);
    const png = this.takumiRenders?.get(flat);
    if (!png) {
      throw new Error(
        "[kino:frames] browser HTML elements are not supported yet (Takumi PNGs only). Use tak: markup or the ffmpeg engine."
      );
    }
    const img = await this.image(png);
    const box = this.boxFor(el, localT, { w: el.width, h: el.height });
    this.drawFitted(ctx, img, box.x, box.y, box.w, box.h, el.fit ?? "fill");
  }
}

/** Render the composition's audio to one WAV through the existing mix graph. */
async function renderAudioWav(
  norm: NormalizedComposition,
  ffmpegBin: string,
  outWav: string
): Promise<boolean> {
  if (norm.audio.length === 0) return false;
  const inputs: string[] = [];
  const indices: number[] = [];
  for (const track of norm.audio) {
    indices.push(inputs.length);
    const pieces = track.segments && track.segments.length > 1 ? track.segments : [{ src: track.src }];
    for (const piece of pieces) {
      if (isRemote(piece.src)) {
        throw new Error(`[kino:frames] remote audio sources are not supported yet: ${piece.src}`);
      }
      const file = resolve(piece.src);
      if (!existsSync(file)) throw new Error(`[kino:frames] audio file not found: ${file}`);
      if (track.loop) inputs.push("-stream_loop", "-1");
      inputs.push("-i", file);
    }
  }
  const fc: string[] = [];
  const pad = buildAudioMix(fc, norm.audio, indices, [], norm.duration);
  if (!pad) return false;
  const args = ["-hide_banner", "-loglevel", "error", "-y", ...inputs, "-filter_complex", fc.join(";"), "-map", pad, "-c:a", "pcm_s16le", "-ar", "48000", outWav];
  await new Promise<void>((resolveP, rejectP) => {
    const proc = spawn(ffmpegBin, args, { stdio: ["ignore", "ignore", "pipe"] });
    let err = "";
    proc.stderr.on("data", (d) => (err += d.toString()));
    proc.on("error", rejectP);
    proc.on("close", (code) =>
      code === 0 ? resolveP() : rejectP(new Error(`[kino:frames] audio mix failed (${code}): ${err.slice(-500)}`))
    );
  });
  return true;
}

export async function renderFrames(
  composition: KinoComposition,
  options: RenderOptions,
  ffmpegBin: string
): Promise<string> {
  const norm = normalizeComposition(composition);
  const { width: W, height: H, fps } = norm;
  const scratch = scratchDir("kino-frames-", { outputPath: options.output });
  try {
    const wav = join(scratch, "mix.wav");
    const hasAudio = await renderAudioWav(norm, ffmpegBin, wav);

    const encoder = resolveEncoderSync(options);
    const encFlags = buildEncoderFlags(encoder, options.preset, options.crf);
    const args = [
      "-hide_banner", "-loglevel", "error", "-y",
      "-f", "rawvideo", "-pix_fmt", "rgba", "-s", `${W}x${H}`, "-r", String(fps), "-i", "-",
    ];
    if (hasAudio) args.push("-i", wav);
    args.push("-map", "0:v:0");
    if (hasAudio) args.push("-map", "1:a:0");
    args.push(...encFlags);
    if (hasAudio) args.push("-c:a", "aac", "-b:a", "192k");
    args.push("-shortest", resolve(options.output));

    const renderer = new FrameRenderer(norm, options.takumiRenders);
    const canvas = new Canvas(W, H);
    const ctx = canvas.getContext("2d");

    await new Promise<void>((resolveP, rejectP) => {
      const proc = spawn(ffmpegBin, args, { stdio: ["pipe", "ignore", "pipe"] });
      let err = "";
      let settled = false;
      proc.stderr.on("data", (d) => (err += d.toString()));
      proc.on("error", (e) => {
        if (!settled) {
          settled = true;
          rejectP(e);
        }
      });
      proc.on("close", (code) => {
        if (settled) return;
        settled = true;
        code === 0
          ? resolveP()
          : rejectP(new Error(`[kino:frames] ffmpeg encode failed (${code}): ${err.slice(-800)}`));
      });
      (async () => {
        const total = Math.max(1, Math.round(norm.duration * fps));
        for (let f = 0; f < total; f++) {
          if (settled) return;
          await renderer.draw(ctx, f / fps);
          const buf = canvas.toBufferSync("raw");
          if (!proc.stdin.write(buf)) {
            await new Promise<void>((r) => proc.stdin.once("drain", r));
          }
        }
        proc.stdin.end();
      })().catch((e) => {
        if (!settled) {
          settled = true;
          proc.kill();
          rejectP(e instanceof Error ? e : new Error(String(e)));
        }
      });
    });
    return options.output;
  } finally {
    // The mixed WAV is baked into the output by now, so the scratch
    // directory has nothing the caller needs.
    rmSync(scratch, { recursive: true, force: true });
  }
}

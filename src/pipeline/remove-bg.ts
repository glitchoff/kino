import { createHash } from "node:crypto";
import { existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { homedir } from "node:os";
import { fileURLToPath } from "node:url";
import type { NormalizedComposition } from "../types/index.js";
import type { RemoveBgConfig, RemoveBgDevice, RemoveBgEngine, RemoveBgOption } from "../types/elements.js";

export type { RemoveBgConfig, RemoveBgDevice, RemoveBgEngine, RemoveBgOption } from "../types/elements.js";

export interface BgEngineSpec {
  id: RemoveBgEngine;
  label: string;
  file: string;
  url: string;
  sha256?: string; // optional pin; download still works without it
  sizeMB: number;
  license: string;
  input: number;
  normalize: "clip" | "sigmoid";
}

export const BG_ENGINES: Record<RemoveBgEngine, BgEngineSpec> = {
  u2net: {
    id: "u2net",
    label: "U2Net",
    file: "u2net.onnx",
    url: "https://github.com/danielgatis/rembg/releases/download/v0.0.0/u2net.onnx",
    sizeMB: 168,
    license: "Apache-2.0",
    input: 320,
    normalize: "clip",
  },
  silueta: {
    id: "silueta",
    label: "Silueta",
    file: "silueta.onnx",
    url: "https://github.com/danielgatis/rembg/releases/download/v0.0.0/silueta.onnx",
    sizeMB: 43,
    license: "see upstream",
    input: 320,
    normalize: "clip",
  },
  "birefnet-lite": {
    id: "birefnet-lite",
    label: "BiRefNet-lite",
    file: "birefnet-general-lite.onnx",
    url: "https://github.com/danielgatis/rembg/releases/download/v0.0.0/BiRefNet-general-bb_swin_v1_tiny-epoch_232.onnx",
    sizeMB: 214,
    license: "MIT",
    input: 1024,
    normalize: "sigmoid",
  },
};

const ALIASES: Record<string, RemoveBgEngine> = {
  u2net: "u2net",
  "u2net-full": "u2net",
  silueta: "silueta",
  birefnet: "birefnet-lite",
  "birefnet-lite": "birefnet-lite",
  "birefnet_lite": "birefnet-lite",
};

export function normalizeRemoveBg(v: RemoveBgOption | undefined): RemoveBgEngine | undefined {
  if (v === undefined || v === false) return undefined;
  if (v === true) return "u2net";
  if (typeof v === "string") {
    const id = ALIASES[v.toLowerCase().replace(/[\s_]+/g, "-")];
    if (!id) throw new Error(`[kino] removeBg: unknown engine "${v}" (use ${Object.keys(BG_ENGINES).join(", ")})`);
    return id;
  }
  if (typeof v === "object" && v) {
    const raw = (v as { engine?: string }).engine ?? "u2net";
    return normalizeRemoveBg(raw as RemoveBgEngine);
  }
  return undefined;
}

export interface NormalizedRemoveBgConfig {
  engine: RemoveBgEngine;
  device?: RemoveBgDevice;
}

/** Like {@link normalizeRemoveBg}, but keeps the `device` option too. */
export function normalizeRemoveBgConfig(v: RemoveBgOption | undefined): NormalizedRemoveBgConfig | undefined {
  const engine = normalizeRemoveBg(v);
  if (!engine) return undefined;
  let device: RemoveBgDevice | undefined;
  if (typeof v === "object" && v) {
    const raw = (v as RemoveBgConfig).device;
    if (raw !== undefined) {
      if (raw !== "auto" && raw !== "cuda" && raw !== "cpu") {
        throw new Error(`[kino] removeBg: unknown device "${raw}" (use auto, cuda, cpu)`);
      }
      device = raw;
    }
  }
  return device ? { engine, device } : { engine };
}

/**
 * Execution providers for the matting session. `"auto"`/`"cuda"` prefer the
 * CUDA provider and fall back to CPU at session creation when it is not
 * available; `"cpu"` is CPU-only. `KINO_BG_DEVICE` applies when `device` is
 * left unset.
 */
export function bgExecutionProviders(device?: RemoveBgDevice): string[] {
  const wanted = device ?? (process.env.KINO_BG_DEVICE as RemoveBgDevice | undefined);
  return wanted === "cpu" ? ["cpu"] : ["cuda", "cpu"];
}

async function createBgSession(ort: any, model: string, device?: RemoveBgDevice): Promise<OrtSession> {
  const providers = bgExecutionProviders(device);
  try {
    const session = await ort.InferenceSession.create(model, { executionProviders: providers });
    if (providers[0] === "cuda") console.log("[kino] removeBg: using CUDA execution provider");
    return session;
  } catch (err: any) {
    if (providers.length < 2) throw err;
    console.warn(`[kino] removeBg: CUDA provider unavailable (${err?.message ?? err}); falling back to CPU`);
    return await ort.InferenceSession.create(model, { executionProviders: ["cpu"] });
  }
}

function defaultCacheDir(): string {
  return process.env.KINO_CACHE ?? join(homedir(), ".cache", "kino");
}

function modelPath(spec: BgEngineSpec, cacheDir = defaultCacheDir()): string {
  return join(cacheDir, "models", spec.file);
}

async function downloadTo(url: string, dest: string): Promise<void> {
  const res = await fetch(url, { redirect: "follow" });
  if (!res.ok || !res.body) throw new Error(`[kino] removeBg: download failed (${res.status}) ${url}`);
  mkdirSync(dirname(dest), { recursive: true });
  const tmp = `${dest}.${process.pid}.tmp`;
  const buf = Buffer.from(await res.arrayBuffer());
  writeFileSync(tmp, buf);
  renameSync(tmp, dest);
}

export async function ensureModel(engine: RemoveBgEngine, cacheDir = defaultCacheDir()): Promise<string> {
  const spec = BG_ENGINES[engine];
  const dest = modelPath(spec, cacheDir);
  if (existsSync(dest)) return dest;
  console.log(`[kino] removeBg: downloading ${spec.label} (${spec.sizeMB} MB, ${spec.license})`);
  await downloadTo(spec.url, dest);
  if (spec.sha256) {
    const got = createHash("sha256").update(readFileSync(dest)).digest("hex");
    if (got !== spec.sha256) {
      rmSyncSafe(dest);
      throw new Error(`[kino] removeBg: checksum mismatch for ${spec.label}`);
    }
  }
  return dest;
}

function rmSyncSafe(p: string) {
  try { require("node:fs").rmSync(p, { force: true }); } catch { /* ignore */ }
}

type OrtSession = { run(feeds: Record<string, unknown>): Promise<Record<string, { data: Float32Array | number[]; dims: readonly number[] }>>; inputNames: readonly string[] };
const sessions = new Map<string, Promise<OrtSession>>();

async function loadOrt(): Promise<any> {
  try {
    // @ts-ignore -- optional dep, only needed when removeBg is used
    return await import("onnxruntime-node");
  } catch (err: any) {
    const msg = err?.message ?? String(err);
    throw new Error(`[kino] removeBg needs onnxruntime-node. Install it (pnpm add onnxruntime-node) and retry. (${msg})`);
  }
}

async function getSession(engine: RemoveBgEngine, cacheDir = defaultCacheDir(), device?: RemoveBgDevice): Promise<{ ort: any; session: OrtSession; spec: BgEngineSpec }> {
  const spec = BG_ENGINES[engine];
  const key = `${cacheDir}::${engine}::${bgExecutionProviders(device).join(",")}`;
  let p = sessions.get(key);
  if (!p) {
    p = (async () => {
      const ort = await loadOrt();
      const model = await ensureModel(engine, cacheDir);
      return await createBgSession(ort, model, device);
    })() as Promise<OrtSession>;
    sessions.set(key, p);
  }
  const [ort, session] = await Promise.all([loadOrt(), p]);
  return { ort, session, spec };
}

function sigmoid(x: number): number {
  if (x >= 0) { const z = Math.exp(-x); return 1 / (1 + z); }
  const z = Math.exp(x); return z / (1 + z);
}

async function readImagePixels(src: string): Promise<{ data: Uint8ClampedArray; width: number; height: number }> {
  // Use skia-canvas (already a dep) so this works in Node without browser APIs.
  const { loadImage } = await import("skia-canvas");
  const img: any = await loadImage(src.startsWith("file://") ? fileURLToPath(src) : src);
  const w = img.width as number;
  const h = img.height as number;
  const { Canvas } = await import("skia-canvas");
  const canvas = new Canvas(w, h);
  const ctx = canvas.getContext("2d");
  ctx.drawImage(img, 0, 0, w, h);
  const imageData = ctx.getImageData(0, 0, w, h) as { data: Uint8ClampedArray };
  return { data: imageData.data, width: w, height: h };
}

function resizeRgb(src: Uint8ClampedArray, sw: number, sh: number, dw: number, dh: number): Float32Array {
  // Nearest-neighbor is fine for a model input; cheap and dep-free.
  const out = new Float32Array(dw * dh * 3);
  for (let y = 0; y < dh; y++) {
    const sy = Math.min(sh - 1, Math.floor((y * sh) / dh));
    for (let x = 0; x < dw; x++) {
      const sx = Math.min(sw - 1, Math.floor((x * sw) / dw));
      const si = (sy * sw + sx) * 4;
      const di = (y * dw + x) * 3;
      out[di] = src[si] / 255;
      out[di + 1] = src[si + 1] / 255;
      out[di + 2] = src[si + 2] / 255;
    }
  }
  return out;
}

function chw(rgb: Float32Array, size: number): Float32Array {
  const plane = size * size;
  const out = new Float32Array(3 * plane);
  const mean = [0.485, 0.456, 0.406];
  const std = [0.229, 0.224, 0.225];
  for (let i = 0; i < plane; i++) {
    out[i] = (rgb[i * 3] - mean[0]) / std[0];
    out[plane + i] = (rgb[i * 3 + 1] - mean[1]) / std[1];
    out[2 * plane + i] = (rgb[i * 3 + 2] - mean[2]) / std[2];
  }
  return out;
}

function resizeMask(mask: Float32Array, mw: number, mh: number, ow: number, oh: number): Uint8ClampedArray {
  const out = new Uint8ClampedArray(ow * oh);
  for (let y = 0; y < oh; y++) {
    const sy = Math.min(mh - 1, Math.floor((y * mh) / oh));
    for (let x = 0; x < ow; x++) {
      const sx = Math.min(mw - 1, Math.floor((x * mw) / ow));
      const v = mask[sy * mw + sx];
      out[y * ow + x] = Math.max(0, Math.min(255, Math.round(v * 255)));
    }
  }
  return out;
}

function normalizeMask(raw: Float32Array | number[], spec: BgEngineSpec): Float32Array {
  const out = new Float32Array(raw.length);
  if (spec.normalize === "sigmoid") {
    for (let i = 0; i < raw.length; i++) out[i] = sigmoid(Number(raw[i]));
  } else {
    for (let i = 0; i < raw.length; i++) {
      const v = Number(raw[i]);
      out[i] = v < 0 ? 0 : v > 1 ? 1 : v;
    }
  }
  return out;
}

export interface RemoveBgResult {
  /** Path to a cached RGBA PNG cutout. */
  path: string;
  engine: RemoveBgEngine;
  width: number;
  height: number;
}

function cutoutCachePath(src: string, engine: RemoveBgEngine, cacheDir = defaultCacheDir()): string {
  const key = createHash("sha1").update(`${engine}\0${src}`).digest("hex").slice(0, 16);
  const base = src.replace(/^file:\/\//, "").replace(/[^\w.-]+/g, "_").slice(-48) || "image";
  return join(cacheDir, "cutouts", `${base}-${engine}-${key}.png`);
}

/**
 * Remove the background from an image and return a cached transparent PNG.
 * Standalone use:
 *   import { removeBackground } from "@glitchoff/kino/bg-remove";
 *   const out = await removeBackground("./photo.jpg", { engine: "u2net" });
 */
export async function removeBackground(
  src: string,
  opts: { engine?: RemoveBgEngine; device?: RemoveBgDevice; cacheDir?: string } = {}
): Promise<RemoveBgResult> {
  const engine = normalizeRemoveBg(opts.engine ?? "u2net") ?? "u2net";
  const cacheDir = opts.cacheDir ?? defaultCacheDir();
  const outPath = cutoutCachePath(src, engine, cacheDir);
  if (existsSync(outPath)) {
    // Read dimensions cheaply via skia later if needed; callers mainly need path.
    return { path: outPath, engine, width: 0, height: 0 };
  }

  const { ort, session, spec } = await getSession(engine, cacheDir, opts.device);
  const { data, width, height } = await readImagePixels(src);
  const size = spec.input;
  const input = chw(resizeRgb(data, width, height, size, size), size);
  const tensor = new ort.Tensor("float32", input, [1, 3, size, size]);
  const feeds: Record<string, unknown> = { [session.inputNames[0]]: tensor };
  const out = await session.run(feeds);
  const first = out[Object.keys(out)[0]];
  const raw = Float32Array.from(first.data as ArrayLike<number>);
  const dims = first.dims as number[];
  const mh = dims[dims.length - 2] ?? size;
  const mw = dims[dims.length - 1] ?? size;
  const mask = resizeMask(normalizeMask(raw, spec), mw, mh, width, height);

  // Compose RGBA and write PNG via skia-canvas.
  const { Canvas } = await import("skia-canvas");
  const canvas = new Canvas(width, height);
  const ctx = canvas.getContext("2d");
  const rgba = new Uint8ClampedArray(width * height * 4);
  for (let i = 0; i < width * height; i++) {
    rgba[i * 4] = data[i * 4];
    rgba[i * 4 + 1] = data[i * 4 + 1];
    rgba[i * 4 + 2] = data[i * 4 + 2];
    rgba[i * 4 + 3] = mask[i];
  }
  const imageData = ctx.createImageData(width, height);
  imageData.data.set(rgba);
  ctx.putImageData(imageData as any, 0, 0);
  mkdirSync(dirname(outPath), { recursive: true });
  const tmp = `${outPath}.${process.pid}.tmp.png`;
  await (canvas as any).toFile(tmp, { format: "png" });
  renameSync(tmp, outPath);
  return { path: outPath, engine, width, height };
}

export async function resolveRemoveBgForComposition(
  norm: NormalizedComposition,
  opts: { cacheDir?: string; resolveSrc?: (src: string) => string } = {}
): Promise<void> {
  const jobs: Promise<void>[] = [];
  const resolve = opts.resolveSrc ?? ((s: string) => s);
  for (const scene of norm.scenes) {
    for (const el of scene.elements) {
      if (el.type !== "image" || !el.removeBg) continue;
      const engine = el.removeBg;
      const source = resolve(el.src);
      jobs.push((async () => {
        const out = await removeBackground(source, { engine, cacheDir: opts.cacheDir });
        (el as { src: string }).src = out.path;
        (el as { preserveAlpha?: boolean }).preserveAlpha = true;
      })());
    }
  }
  if (jobs.length) await Promise.all(jobs);
}

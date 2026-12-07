import { spawnSync } from "node:child_process";
import { existsSync, rmSync } from "node:fs";
import { join, resolve } from "node:path";
import type { KinoComposition } from "../../types/index.js";
import { normalizeComposition } from "../../normalize/composition.js";
import { parsePixels } from "../../normalize/unit-parser.js";
import { scratchDir } from "../scratch.js";
import { peakScale } from "./media.js";

/**
 * Pre-scale still image elements once, at staging time.
 *
 * A still input is looped for the whole timeline, so the graph's `scale`
 * filter — and the PNG/JPEG decode behind it — runs on every frame of the
 * scene to produce the same pixels. Measured 2026-12-07: exact-size input
 * rendered a 3 s 720×1280 still scene in 836 ms against 2,086 ms resampling
 * a 1920×1080 source per frame. This pass runs the same swscale resample
 * exactly once per (source, size, fit) and hands compile() the result; the
 * graph then applies a same-size scale, which is a copy, not a resample.
 *
 * The resample is byte-identical in intent to the graph's: same ffmpeg
 * binary, same default scaler flags, same fit arithmetic. Animated scale
 * elements are pre-scaled to their peak size so the existing
 * scale-once-then-crop path still sees its largest frame.
 *
 * Anything that cannot be proven safe falls back to the original source:
 * remote and `yt:` sources (not staged yet), videos (a stream, not a still),
 * `fit: "none"`, elements without a declared size, oversized peak zooms,
 * and any source the scale spawn fails on.
 */

export interface PrescaleTarget {
  width: number;
  height: number;
  fit?: string;
}

/** Largest peak zoom worth pre-scaling to; beyond this the PNG dwarfs any win. */
const MAX_PRESCALE_PEAK = 4;

/**
 * The size an image element should be pre-scaled to, or undefined when the
 * element should keep its original source. Pure — unit-tested directly.
 */
export function prescaleTarget(el: {
  width?: unknown;
  height?: unknown;
  fit?: unknown;
  animation?: { scale?: unknown } | unknown;
}): PrescaleTarget | undefined {
  const w = parsePixels(el.width as never);
  const h = parsePixels(el.height as never);
  if (w === undefined || h === undefined || w <= 0 || h <= 0) return undefined;
  const fit = typeof el.fit === "string" ? el.fit : undefined;
  if (fit === "none") return undefined;
  const peak = peakScale((el.animation as { scale?: unknown } | undefined)?.scale) ?? 1;
  if (peak > MAX_PRESCALE_PEAK) return undefined;
  const factor = peak > 1 ? peak : 1;
  return {
    width: Math.max(2, Math.round(w * factor)),
    height: Math.max(2, Math.round(h * factor)),
    fit,
  };
}

function scaleFilterFor(target: PrescaleTarget): string {
  const { width: w, height: h, fit } = target;
  if (fit === "cover") return `scale=${w}:${h}:force_original_aspect_ratio=increase,crop=${w}:${h}`;
  if (fit === "contain") {
    return `scale=${w}:${h}:force_original_aspect_ratio=decrease,format=rgba,pad=${w}:${h}:(ow-iw)/2:(oh-ih)/2:color=0x00000000`;
  }
  return `scale=${w}:${h}`;
}

function isLocalExistingFile(src: unknown): src is string {
  return (
    typeof src === "string" &&
    !/^(https?:|yt:|data:)/i.test(src) &&
    existsSync(resolve(src))
  );
}

export interface PrescaledAssets {
  /** Paths, keyed by index in `norm.elements` (same convention as Takumi). */
  paths: Map<unknown, string>;
  /** Removes the scratch directory. Call after compile() has staged the files. */
  cleanup: () => void;
}

/**
 * Scale every eligible still image element in a composition to its drawn
 * size. Returns an empty map (and spawns nothing) when disabled via options
 * or `KINO_PRESCALE_STILLS=0`.
 */
export async function renderPrescaledAssets(
  composition: KinoComposition,
  ffmpegBin: string,
  options?: { enabled?: boolean }
): Promise<PrescaledAssets> {
  const noop: PrescaledAssets = { paths: new Map(), cleanup: () => {} };
  if (options?.enabled === false || process.env.KINO_PRESCALE_STILLS === "0") return noop;

  const norm = normalizeComposition(composition);
  interface Job { index: number; src: string; target: PrescaleTarget }
  const jobs: Job[] = [];
  norm.elements.forEach((el, index) => {
    if (el.type !== "image") return;
    const target = prescaleTarget(el);
    if (!target) return;
    if (!isLocalExistingFile(el.src)) return;
    jobs.push({ index, src: el.src, target });
  });
  if (jobs.length === 0) return noop;

  const dir = scratchDir("kino-prescale-");
  const paths = new Map<unknown, string>();
  const byKey = new Map<string, string>();
  let counter = 0;
  for (const job of jobs) {
    const key = `${resolve(job.src)}|${job.target.width}x${job.target.height}|${job.target.fit ?? "fill"}`;
    let out = byKey.get(key);
    if (!out) {
      out = join(dir, `prescale-${counter++}.png`);
      const run = spawnSync(
        ffmpegBin,
        [
          "-y", "-hide_banner", "-loglevel", "error",
          "-i", resolve(job.src),
          "-vf", scaleFilterFor(job.target),
          "-frames:v", "1", out,
        ],
        { timeout: 120_000, stdio: ["ignore", "ignore", "pipe"] }
      );
      if (run.status !== 0 || !existsSync(out)) {
        console.warn(
          `[kino] prescale failed for ${job.src} (${String(run.stderr).trim().split("\n")[0] ?? "ffmpeg error"}); using original source.`
        );
        continue;
      }
      byKey.set(key, out);
    }
    paths.set(job.index, out);
  }
  if (paths.size === 0) {
    rmSync(dir, { recursive: true, force: true });
    return noop;
  }
  return { paths, cleanup: () => rmSync(dir, { recursive: true, force: true }) };
}

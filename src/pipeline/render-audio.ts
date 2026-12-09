import { createHash } from "node:crypto";
import { copyFileSync, existsSync, mkdirSync } from "node:fs";
import { dirname, join } from "node:path";
import { spawn } from "node:child_process";
import { normalizeComposition } from "../normalize/composition.js";
import { getFFmpegBinaryPath } from "../encoder/probe.js";
import { renderAudioWav } from "./render-frames.js";
import { resolveIsolateTracks, compositionHasIsolate } from "./resolve-isolate.js";
import {
  collectTtsSpecs,
  resolveTtsTracks,
  ttsSpecCacheKey,
  ttsSpecRendered,
} from "../tts/resolve.js";
import { synthesizeToWav, wavDuration } from "../tts/piper.js";
import type { KinoComposition } from "../types/index.js";

/**
 * Options for {@link renderAudio}.
 */
export interface RenderAudioOptions {
  /** Directory for cached mixes. Default `.kino-audio` beside cwd. */
  dir?: string;
  /** Explicit output WAV path. Default is the cache file in `dir`. */
  output?: string;
  /** ffmpeg binary; defaults to the bundled ffmpeg-static. */
  ffmpegPath?: string;
  /** Log progress to stderr. Default false. */
  verbose?: boolean;
}

/**
 * Result of {@link renderAudio}: the mixed WAV plus what it took to
 * make it, so callers can report or reuse the per-line audio.
 */
export interface RenderAudioResult {
  /** Path to the mixed WAV (48kHz mono s16, the same graph export uses). */
  wav: string;
  /** Composition duration in seconds (the mix length). */
  duration: number;
  /** How many TTS specs the composition carried. */
  lines: number;
  /** How many of those were already in the TTS cache before this call. */
  cachedLines: number;
  /** True when the mix came straight from the audio cache (no re-mix). */
  fromCache: boolean;
}

function audioCacheKey(comp: KinoComposition, norm: ReturnType<typeof normalizeComposition>): string {
  const payload = {
    specs: collectTtsSpecs(comp).map((s) => ttsSpecCacheKey(s)),
    duration: norm.duration,
    audio: norm.audio.map((t) => ({
      src: t.src,
      startTime: t.startTime,
      duration: t.duration,
      volume: t.volume,
      speed: t.speed,
      fadeIn: t.fadeIn,
      fadeOut: t.fadeOut,
      loop: t.loop,
      segments: t.segments?.map((s) => ({ src: s.src, duration: s.duration })),
    })),
  };
  return createHash("sha256").update(JSON.stringify(payload)).digest("hex").slice(0, 16);
}

function writeSilence(ffmpegBin: string, outWav: string, seconds: number): Promise<void> {
  return new Promise((resolveP, rejectP) => {
    const proc = spawn(
      ffmpegBin,
      [
        "-hide_banner", "-loglevel", "error", "-y",
        "-f", "lavfi", "-i", `anullsrc=r=48000:cl=mono`,
        "-t", String(Math.max(seconds, 0.1)),
        "-c:a", "pcm_s16le", "-ar", "48000", outWav,
      ],
      { stdio: ["ignore", "ignore", "pipe"] },
    );
    let err = "";
    proc.stderr.on("data", (d) => (err += d.toString()));
    proc.on("error", rejectP);
    proc.on("close", (code) =>
      code === 0 ? resolveP() : rejectP(new Error(`[kino:audio] silence render failed (${code}): ${err.slice(-500)}`)),
    );
  });
}

/**
 * Render a composition's audio on its own — every TTS line synthesized
 * (or reused from the shared TTS cache) and mixed to one WAV — without
 * rendering any video.
 *
 * Built for the split workflow: run `renderAudio()` once (e.g. from its
 * own script via `npx tsx render-audio.mts`, like `serve()`), and the
 * lines land in the on-disk TTS cache every later `render()`/`serve()`
 * reuses. The mix itself is content-keyed in `options.dir`, so repeat
 * calls with unchanged audio are cache hits.
 *
 * ```ts
 * import { renderAudio } from "@glitchoff/kino";
 * const { wav, duration, lines, cachedLines } = await renderAudio(comp);
 * ```
 */
/** One line of a {@link renderTts} run. */
export interface RenderTtsLine {
  /** The spoken text. */
  text: string;
  /** Cache key for this spec (stable across runs). */
  key: string;
  /** Path to the synthesized WAV in the shared TTS cache. */
  wav: string;
  /** Spoken duration in seconds, when measurable. */
  duration?: number;
  /** True when the line was already cached before this call. */
  cached: boolean;
}

/** Result of {@link renderTts}. */
export interface RenderTtsResult {
  lines: RenderTtsLine[];
  /** How many lines were already cached before this call. */
  cachedLines: number;
}

/**
 * Synthesize every TTS line in a composition — and nothing else.
 *
 * The split-workflow companion to {@link renderAudio}: no mixing, no
 * video. Each line lands in the shared on-disk TTS cache, so a later
 * `renderAudio()` / `render()` / `serve()` reuses it instead of
 * speaking again. Run it from its own script while a heavy TTS server
 * is up, then preview/render offline:
 *
 * ```ts
 * import { renderTts } from "@glitchoff/kino";
 * const { lines, cachedLines } = await renderTts(comp);
 * ```
 */
export async function renderTts(composition: KinoComposition): Promise<RenderTtsResult> {
  const specs = collectTtsSpecs(composition);
  const cachedBefore = new Set(specs.filter((s) => ttsSpecRendered(s)).map((s) => specIdentity(s)));
  // Await-mode resolution speaks every missing spec into the cache.
  if (specs.length) await resolveTtsTracks(composition);

  const lines: RenderTtsLine[] = [];
  for (const spec of specs) {
    // Cache hit by construction now; synthesizeToWav returns the path.
    const wav = await synthesizeToWav(spec.text, spec.options);
    lines.push({
      text: spec.text,
      key: ttsSpecCacheKey(spec),
      wav,
      duration: wavDuration(wav),
      cached: cachedBefore.has(specIdentity(spec)),
    });
  }
  return { lines, cachedLines: cachedBefore.size };
}

function specIdentity(spec: { text: string; options: unknown }): string {
  return `${spec.text}\u0000${JSON.stringify(spec.options)}`;
}

export async function renderAudio(
  composition: KinoComposition,
  options: RenderAudioOptions = {},
): Promise<RenderAudioResult> {
  const dir = options.dir ?? ".kino-audio";
  mkdirSync(dir, { recursive: true });

  const specs = collectTtsSpecs(composition);
  const cachedLines = specs.filter((s) => ttsSpecRendered(s)).length;

  // Await-mode resolution: synthesize every missing spec (shared cache).
  const step0 = specs.length ? await resolveTtsTracks(composition) : composition;
  const ffmpegBin = getFFmpegBinaryPath(options.ffmpegPath);
  const resolved = compositionHasIsolate(step0)
    ? await resolveIsolateTracks(step0, { ffmpegBin, verbose: options.verbose })
    : step0;
  const norm = normalizeComposition(resolved);

  const key = audioCacheKey(composition, norm);
  const cacheWav = join(dir, `mix-${key}.wav`);
  const outWav = options.output ?? cacheWav;

  let fromCache = false;
  if (existsSync(cacheWav)) {
    fromCache = true;
  } else {
    const hasAudio = await renderAudioWav(norm, ffmpegBin, cacheWav);
    if (!hasAudio) await writeSilence(ffmpegBin, cacheWav, norm.duration);
  }
  if (outWav !== cacheWav) {
    mkdirSync(dirname(outWav), { recursive: true });
    copyFileSync(cacheWav, outWav);
  }

  return { wav: outWav, duration: norm.duration, lines: specs.length, cachedLines, fromCache };
}

import { spawn } from "node:child_process";
import { existsSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import { basename, dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { Canvas, FontLibrary, loadImage } from "skia-canvas";
import { normalizeComposition } from "../normalize/index.js";
import { buildAudioMix } from "./audio.js";
import { bundledFontsDir } from "../fonts.js";
import { buildEncoderFlags, resolveEncoderSync } from "./encoder-flags.js";
import { scratchDir } from "./scratch.js";
import { FrameDraw, isRemote } from "./frame-draw.js";
import { makeVideoFrameLoader } from "./video-frame.js";
import { defaultAssetCacheDir, prestageRemoteAssets } from "../remote/downloader.js";
import { fetchWithYtdlp, isYtdlpSource, ytdlpUrl } from "../remote/ytdlp.js";
import type {
  KinoComposition,
  NormalizedComposition,
  RenderOptions,
} from "../types/index.js";

/**
 * The frame engine (`engine: "frames"`): kino composes pixels itself, one
 * frame at a time, and ffmpeg only decodes, encodes and muxes.
 *
 * This is the renderer the ffmpeg filtergraph cannot be: `draw(ctx, t)` is a
 * pure function of time, so the same drawing code can drive the Studio's
 * live browser preview (canvas) and the Node exporter (skia-canvas) without
 * drifting apart. This is the default engine (`engine: "auto"`): render()
 * falls back to the ffmpeg compiler only for compositions using features
 * this engine cannot draw yet (see {@link frameEngineBlocker}).
 *
 * v1 scope: colour/gradient/image backgrounds, image, shape and text
 * elements (including karaoke caption words), `tak:` HTML via its
 * pre-rendered PNGs, and the full audio mix through the existing
 * `buildAudioMix` graph rendered to one WAV. Video elements and video
 * backgrounds are drawn from ffmpeg-decoded stills at each timestamp
 * (trimStart/speed honoured; cuts/keep remapping and loop warn and are
 * skipped). Scene transitions and browser HTML throw; layer transitions,
 * blends, masks, grades, chroma key, blur and motion blur warn once and
 * are skipped; `transitionTo` paired handovers (slides and page flips)
 * are supported; http(s)/data: remote sources are prestaged to disk
 * (images, backgrounds, audio, fonts) through the same downloader/cache
 * as the ffmpeg path, and `yt:` sources are prestaged through yt-dlp
 * when `ytdlp: true` is set (same gate as compile); expression-string
 * positions are not evaluated (the element is centred, with one warning).
 */

type Ctx = any;

const moduleDir =
  typeof __dirname !== "undefined" ? __dirname : dirname(fileURLToPath(import.meta.url));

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

/** Render the composition's audio to one WAV through the existing mix graph. */
export async function renderAudioWav(
  norm: NormalizedComposition,
  ffmpegBin: string,
  outWav: string,
  staged?: { dir: string; map: Map<string, string> }
): Promise<boolean> {
  if (norm.audio.length === 0) return false;
  const inputs: string[] = [];
  const indices: number[] = [];
  // Input ordinals, not argv entries: each `-i` is one input whatever options
  // precede it, and buildAudioMix pads are `[<ordinal>:a]`. Pushing
  // inputs.length here doubled every index from the second track on, so a
  // 16-track mix referenced [22:a], [24:a]… pads that do not exist and ffmpeg
  // died at graph init (EINVAL) — silent in the preview, which just got no
  // audio file.
  let inputCount = 0;
  for (const track of norm.audio) {
    indices.push(inputCount);
    const pieces = track.segments && track.segments.length > 1 ? track.segments : [{ src: track.src }];
    for (const piece of pieces) {
      const stagedName = staged?.map.get(piece.src);
      if (!stagedName && piece.src.startsWith("yt:")) {
        throw new Error(
          `'${piece.src}' uses the yt: prefix, but yt-dlp support is off. Enable it with --ytdlp (yt-dlp must be installed).`
        );
      }
      let file = stagedName ? join(staged!.dir, stagedName) : resolve(piece.src);
      if (!stagedName && piece.src.startsWith("data:")) {
        // data: audio has no prestage entry; materialise it beside the mix.
        file = join(dirname(outWav), `data-audio-${inputCount}.bin`);
        const comma = piece.src.indexOf(",");
        const b64 = piece.src.indexOf(";base64") < comma;
        writeFileSync(file, b64 ? Buffer.from(piece.src.slice(comma + 1), "base64") : decodeURIComponent(piece.src.slice(comma + 1)));
      }
      if (!existsSync(file)) throw new Error(`[kino:frames] audio file not found: ${file}`);
      if (track.loop) inputs.push("-stream_loop", "-1");
      inputs.push("-i", file);
      inputCount++;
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

/**
 * Why a composition cannot use the frame engine, or `undefined` when it can.
 * Mirrors the throws in frame-draw.ts (scene transitions, browser HTML).
 * Video elements and backgrounds are drawn from ffmpeg-decoded stills
 * (see video-frame.ts), and `yt:` sources are prestaged through yt-dlp
 * when `ytdlp: true`, so neither is a blocker here; cuts/keep remapping
 * and looping on them warn and are skipped. http(s)/data: remote sources
 * are prestaged by the renderer, so they are not blockers. Warn-only features (layer
 * transitions, blends, masks, grades, chroma key, blur, motion blur) are
 * deliberately not blockers: the draw core warns once and skips them.
 */
export function frameEngineBlocker(norm: NormalizedComposition): string | undefined {
  for (const scene of norm.scenes) {
    if (scene.transition) return `scene transition in scene "${scene.id}"`;
    for (const el of scene.elements) {
      if (el.type === "html") return "browser HTML elements";
    }
  }
  return undefined;
}

/**
 * Download every `yt:` source in the composition (elements, backgrounds,
 * audio) through yt-dlp into the scratch dir and register `src -> file` in
 * the prestage map, so the shared loaders resolve them exactly like local
 * files. Gated the same way compile() gates `yt:`: without `ytdlp: true`
 * this throws the same actionable error instead of silently fetching.
 */
function prestageYtSources(
  norm: NormalizedComposition,
  scratch: string,
  map: Map<string, string>,
  options: RenderOptions
): void {
  const sources = new Set<string>();
  const add = (src: unknown) => {
    if (typeof src === "string" && isYtdlpSource(src)) sources.add(src);
  };
  for (const bg of [norm.background, ...norm.scenes.map((s) => s.background)]) {
    if (bg?.type === "image" || bg?.type === "video") add(bg.src);
  }
  for (const scene of norm.scenes) {
    for (const el of scene.elements) {
      if (el.type === "image" || el.type === "video") add(el.src);
    }
  }
  for (const track of norm.audio) {
    add(track.src);
    for (const seg of (track as any).segments ?? []) add(seg?.src);
  }
  if (sources.size === 0) return;
  const cacheDir =
    options.assetCache === false ? undefined : (options.assetCacheDir ?? defaultAssetCacheDir());
  for (const src of sources) {
    if (!options.ytdlp) {
      throw new Error(
        `'${src}' uses the yt: prefix, but yt-dlp support is off. Enable it with --ytdlp (yt-dlp must be installed).`
      );
    }
    map.set(
      src,
      fetchWithYtdlp(ytdlpUrl(src), {
        stagingDir: scratch,
        cacheDir,
        cookies: options.ytdlpCookies,
      })
    );
  }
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
    // Remote http(s) assets (images, backgrounds, audio, fonts) are
    // prestaged into the scratch dir through the shared downloader/cache,
    // exactly as the ffmpeg path stages them, then referenced by their
    // staged filenames everywhere below.
    const staged = prestageRemoteAssets(scratch, norm, {
      cache: options.assetCache !== false,
      cacheDir: options.assetCacheDir,
    });
    prestageYtSources(norm, scratch, staged.map, options);
    const stagedRef = { dir: scratch, map: staged.map };
    const stagedFile = (src: string): string | undefined => {
      const name = staged.map.get(src);
      return name ? join(scratch, name) : undefined;
    };
    const wav = join(scratch, "mix.wav");
    const hasAudio = await renderAudioWav(norm, ffmpegBin, wav, stagedRef);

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

    if (norm.grade) {
      console.warn("[kino:frames] composition grade is not applied by the frame engine yet (skipped).");
    }
    const renderer = new FrameDraw(norm, {
      loadVideoFrame: makeVideoFrameLoader({
        ffmpegBin,
        fps,
        loadImage,
        resolveSrc: (src) => stagedFile(src) ?? (/^https?:\/\//i.test(src) ? src : resolve(src)),
      }),
      loadImage: async (src) => {
        const stagedPath = stagedFile(src);
        if (stagedPath) return loadImage(stagedPath);
        if (/^https?:\/\//i.test(src)) {
          // Not prestaged (e.g. a data-adjacent URL the collector missed):
          // fetch bytes and hand them to skia directly.
          const res = await fetch(src);
          if (!res.ok) throw new Error(`[kino:frames] failed to load remote image ${src} (HTTP ${res.status})`);
          return (loadImage as any)(Buffer.from(await res.arrayBuffer()));
        }
        return loadImage(resolve(src));
      },
      fontAliasFor: (f) => familyFor((f && stagedFile(f)) || f),
      takumiSrcFor: (i) => options.takumiRenders?.get(i),
    });
    const canvas = new Canvas(W, H);
    const ctx = canvas.getContext("2d");

    await new Promise<void>((resolveP, rejectP) => {
      const proc = spawn(ffmpegBin, args, { stdio: ["pipe", "ignore", "pipe"] });
      let err = "";
      let settled = false;
      proc.stderr.on("data", (d) => (err += d.toString()));
      // stdin errors (EPIPE/EOF when ffmpeg closes its input at the end of
      // the stream) must settle the promise, not crash the process as an
      // unhandled stream 'error' — that crash killed renders whose encode
      // had already succeeded, and skipped the loudnorm pass after them.
      proc.stdin.on("error", (e) => {
        // After the last frame is written, a stdin error is ffmpeg
        // closing its input at end-of-stream: killing it there truncates
        // the file before the moov atom lands. Let `close` settle us.
        if (writingDone || settled) return;
        settled = true;
        proc.kill();
        rejectP(e instanceof Error ? e : new Error(String(e)));
      });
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
      let writingDone = false;
      (async () => {
        const total = Math.max(1, Math.round(norm.duration * fps));
        for (let f = 0; f < total; f++) {
          if (settled) return;
          await renderer.draw(ctx, f / fps);
          const buf = canvas.toBufferSync("raw");
          if (!proc.stdin.write(buf)) {
            await new Promise<void>((r) => {
              const done = () => {
                proc.stdin.off("drain", done);
                proc.stdin.off("error", done);
                r();
              };
              proc.stdin.once("drain", done);
              proc.stdin.once("error", done);
            });
          }
        }
        writingDone = true;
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
    // directory has nothing the caller needs. Cleanup must never fail
    // a completed render: on Windows the encode child or a scanner can
    // hold a frame PNG open briefly (EPERM), so retry, then give up
    // quietly and leave the scratch dir for the OS temp cleaner.
    for (let attempt = 0; attempt < 6; attempt++) {
      try {
        rmSync(scratch, { recursive: true, force: true });
        break;
      } catch (e) {
        if (attempt === 5) {
          console.warn(`[kino:frames] could not remove scratch dir ${scratch}: ${e instanceof Error ? e.message : e}`);
        } else {
          Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 250 * (attempt + 1));
        }
      }
    }
  }
}


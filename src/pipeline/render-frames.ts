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
import { prestageRemoteAssets } from "../remote/downloader.js";
import type {
  KinoComposition,
  NormalizedAudioTrack,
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
 * skipped). Scene transitions (fade/slide/wipe; zoom falls back to fade
 * with a warning) are drawn to match the ffmpeg `xfade` export, and
 * browser HTML throws; layer transitions,
 * blends, masks, grades, chroma key, blur and motion blur warn once and
 * are skipped; `transitionTo` paired handovers (slides and page flips)
 * are supported; http(s)/data: remote sources are prestaged to disk
 * (images, backgrounds, audio, fonts) through the same downloader/cache
 * as the ffmpeg path; `yt:` sources are not supported (same as
 * compile); expression-string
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

  // Windows caps the command line (~32k chars): a few hundred `-i` inputs
  // plus a giant inline `-filter_complex` fail at spawn with ENAMETOOLONG,
  // which silenced the whole preview on a 612-track composition. Two guards:
  // the graph always goes through a script file (never argv), and large
  // unducked mixes render in chunks of at most CHUNK_INPUTS input files,
  // then mix the chunk wavs. Ducking needs cross-track sidechains, so ducked
  // compositions keep the single-pass graph (script file only).
  const CHUNK_INPUTS = 16;

  const mixSubset = async (parts: NormalizedAudioTrack[], outPath: string): Promise<boolean> => {
    const inputs: string[] = [];
    const indices: number[] = [];
    // Input ordinals, not argv entries: each `-i` is one input whatever options
    // precede it, and buildAudioMix pads are `[<ordinal>:a]`. Pushing
    // inputs.length here doubled every index from the second track on, so a
    // 16-track mix referenced [22:a], [24:a]… pads that do not exist and ffmpeg
    // died at graph init (EINVAL) — silent in the preview, which just got no
    // audio file.
    let inputCount = 0;
    for (const track of parts) {
      indices.push(inputCount);
      const pieces = track.segments && track.segments.length > 1 ? track.segments : [{ src: track.src }];
      for (const piece of pieces) {
        const stagedName = staged?.map.get(piece.src);
        if (!stagedName && piece.src.startsWith("yt:")) {
          throw new Error(
            `'${piece.src}' uses the yt: prefix, which kino does not support. Use a local file path or an http(s) URL instead.`
          );
        }
        let file = stagedName ? join(staged!.dir, stagedName) : resolve(piece.src!);
        if (!stagedName && piece.src!.startsWith("data:")) {
          // data: audio has no prestage entry; materialise it beside the mix.
          file = join(dirname(outPath), `data-audio-${inputCount}.bin`);
          const comma = piece.src!.indexOf(",");
          const b64 = piece.src!.indexOf(";base64") < comma;
          writeFileSync(file, b64 ? Buffer.from(piece.src!.slice(comma + 1), "base64") : decodeURIComponent(piece.src!.slice(comma + 1)));
        }
        if (!existsSync(file)) throw new Error(`[kino:frames] audio file not found: ${file}`);
        if (track.loop) inputs.push("-stream_loop", "-1");
        inputs.push("-i", file);
        inputCount++;
      }
    }
    const fc: string[] = [];
    const pad = buildAudioMix(fc, parts, indices, [], norm.duration);
    if (!pad) return false;
    const scriptFile = `${outPath}.filter.txt`;
    writeFileSync(scriptFile, fc.join(";"), "utf8");
    try {
      const args = ["-hide_banner", "-loglevel", "error", "-y", ...inputs, "-filter_complex_script", scriptFile, "-map", pad, "-c:a", "pcm_s16le", "-ar", "48000", outPath];
      await new Promise<void>((resolveP, rejectP) => {
        const proc = spawn(ffmpegBin, args, { stdio: ["ignore", "ignore", "pipe"] });
        let err = "";
        proc.stderr.on("data", (d) => (err += d.toString()));
        proc.on("error", rejectP);
        proc.on("close", (code) =>
          code === 0 ? resolveP() : rejectP(new Error(`[kino:frames] audio mix failed (${code}): ${err.slice(-500)}`))
        );
      });
    } finally {
      rmSync(scriptFile, { force: true });
    }
    return true;
  };

  const hasDuck = norm.audio.some((t) => t.duck);
  const inputFilesOf = (t: NormalizedAudioTrack) =>
    t.segments && t.segments.length > 1 ? t.segments.length : 1;
  const totalInputs = norm.audio.reduce((n, t) => n + inputFilesOf(t), 0);
  if (totalInputs <= CHUNK_INPUTS) return mixSubset(norm.audio, outWav);

  // Chunked path: group whole tracks (segments stay together) under the
  // per-call input budget, mix each group to a temp wav, then mix the wavs.
  const mixMany = async (parts: NormalizedAudioTrack[], dest: string): Promise<boolean> => {
    const groups: NormalizedAudioTrack[][] = [];
    let group: NormalizedAudioTrack[] = [];
    let groupInputs = 0;
    for (const track of parts) {
      const n = inputFilesOf(track);
      if (group.length > 0 && groupInputs + n > CHUNK_INPUTS) {
        groups.push(group);
        group = [];
        groupInputs = 0;
      }
      group.push(track);
      groupInputs += n;
    }
    if (group.length > 0) groups.push(group);
    if (groups.length === 1) return mixSubset(groups[0], dest);

    const chunkFiles: string[] = [];
    try {
      for (let i = 0; i < groups.length; i++) {
        const chunkPath = join(dirname(dest), `.mix-chunk-${i}.wav`);
        if (!(await mixSubset(groups[i], chunkPath))) return false;
        chunkFiles.push(chunkPath);
      }
      // Fold pairwise instead of one final mix of every chunk: each chunk
      // is a full-duration WAV, so keeping all of them alive until the
      // final pass peaks at groups × duration-sized files (a 2324s comp
      // chunked into 44 groups needs ~20 GB). Folding holds at most two
      // chunk files plus the accumulator at any moment.
      let inputs = chunkFiles;
      let round = 0;
      while (inputs.length > 1) {
        const folded: string[] = [];
        for (let i = 0; i < inputs.length; i += 2) {
          const pair = inputs.slice(i, i + 2);
          const lastPair = i + 2 >= inputs.length;
          const out = lastPair && folded.length === 0 && inputs.length <= 2
            ? dest
            : join(dirname(dest), `.mix-fold-${round}-${i}.wav`);
          const tracks = pair.map(
            (f) => ({ src: f, startTime: 0 }) as unknown as NormalizedAudioTrack
          );
          if (!(await mixSubset(tracks, out))) return false;
          for (const f of pair) rmSync(f, { force: true });
          folded.push(out);
        }
        inputs = folded;
        round++;
      }
      if (inputs[0] !== dest) {
        const { copyFileSync } = await import("node:fs");
        copyFileSync(inputs[0], dest);
        rmSync(inputs[0], { force: true });
      }
      return true;
    } finally {
      for (const f of chunkFiles) rmSync(f, { force: true });
    }
  };

  if (!hasDuck) return mixMany(norm.audio, outWav);

  // Large ducked mix: the single-pass graph blows Windows' argv cap
  // (ENAMETOOLONG at spawn). Split into plain/ducked stems (duck stripped),
  // then a final 2-track pass ducks the music stem under the plain stem.
  // Per-track duck configs in one composition share the first one's
  // settings in this path — acceptable for the huge-composition case.
  const plain = norm.audio.filter((t) => !t.duck);
  const ducked = norm.audio.filter((t) => t.duck);
  const d = ducked[0].duck!;
  const plainStem = join(dirname(outWav), `.mix-plain-${process.pid}.wav`);
  const duckStem = join(dirname(outWav), `.mix-duck-${process.pid}.wav`);
  try {
    if (!(await mixMany(plain, plainStem))) return false;
    const stripped = ducked.map((t) => ({ ...t, duck: undefined }));
    if (!(await mixMany(stripped, duckStem))) return false;
    const finalTracks = [
      { src: plainStem, startTime: 0, id: "stem-plain" },
      {
        src: duckStem, startTime: 0, id: "stem-duck",
        duck: { by: ["stem-plain"], amount: d.amount, attack: d.attack, release: d.release, threshold: d.threshold },
      },
    ] as unknown as NormalizedAudioTrack[];
    return await mixSubset(finalTracks, outWav);
  } finally {
    rmSync(plainStem, { force: true });
    rmSync(duckStem, { force: true });
  }
}

/**
 * Why a composition cannot use the frame engine, or `undefined` when it can.
 * Mirrors the throws in frame-draw.ts (browser HTML, `yt:` sources —
 * unsupported by kino in either engine). Scene transitions are drawn by
 * the frame engine, so they are not blockers.
 * Video elements and backgrounds are drawn from ffmpeg-decoded stills
 * (see video-frame.ts), so they are not blockers here; cuts/keep remapping
 * and looping on them warn and are skipped. http(s)/data: remote sources
 * are prestaged by the renderer, so they are not blockers. Warn-only features (layer
 * transitions, blends, masks, grades, chroma key, blur, motion blur) are
 * deliberately not blockers: the draw core warns once and skips them.
 */
export function frameEngineBlocker(norm: NormalizedComposition): string | undefined {
  const yt = (src: unknown): boolean => typeof src === "string" && src.startsWith("yt:");
  for (const bg of [norm.background, ...norm.scenes.map((s) => s.background)]) {
    if ((bg?.type === "image" || bg?.type === "video") && yt(bg.src)) return `yt: source "${bg.src}"`;
  }
  for (const scene of norm.scenes) {
    for (const el of scene.elements) {
      if (el.type === "html") return "browser HTML elements";
      if ((el.type === "image" || el.type === "video") && yt(el.src)) return `yt: source "${el.src}"`;
    }
  }
  for (const track of norm.audio) {
    if (yt(track.src)) return `yt: source "${track.src}"`;
  }
  return undefined;
}

/**
 * `yt:` sources are not supported by kino (in either engine): reject them
 * loudly by name instead of letting a loader treat the marker as a path.
 * compile() does the same in stageAsset.
 */
function rejectYtSources(norm: NormalizedComposition): void {
  const check = (src: unknown) => {
    if (typeof src === "string" && src.startsWith("yt:")) {
      throw new Error(
        `'${src}' uses the yt: prefix, which kino does not support. Use a local file path or an http(s) URL instead.`
      );
    }
  };
  for (const bg of [norm.background, ...norm.scenes.map((s) => s.background)]) {
    if (bg?.type === "image" || bg?.type === "video") check(bg.src);
  }
  for (const scene of norm.scenes) {
    for (const el of scene.elements) {
      if (el.type === "image" || el.type === "video") check(el.src);
    }
  }
  for (const track of norm.audio) {
    check(track.src);
    for (const seg of (track as any).segments ?? []) check(seg?.src);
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
    rejectYtSources(norm);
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


/**
 * Set up a {@link FrameDraw} over a normalized composition in a scratch dir:
 * prestages remote assets and wires the same deps `renderFrames` uses.
 * Caller owns `cleanup()` (removes the scratch dir).
 */
export async function setupFrameDraw(
  norm: NormalizedComposition,
  scratch: string,
  opts: { ffmpegBin: string; takumiRenders?: Map<number, string>; assetCache?: boolean; assetCacheDir?: string; outputPath?: string }
): Promise<{ draw: FrameDraw; cleanup: () => void }> {
  const staged = prestageRemoteAssets(scratch, norm, {
    cache: opts.assetCache !== false,
    cacheDir: opts.assetCacheDir,
  });
  rejectYtSources(norm);
  const stagedFile = (src: string): string | undefined => {
    const name = staged.map.get(src);
    return name ? join(scratch, name) : undefined;
  };
  const draw = new FrameDraw(norm, {
    loadVideoFrame: makeVideoFrameLoader({
      ffmpegBin: opts.ffmpegBin,
      fps: norm.fps,
      loadImage,
      resolveSrc: (src) => stagedFile(src) ?? (/^https?:\/\//i.test(src) ? src : resolve(src)),
    }),
    loadImage: async (src) => {
      const stagedPath = stagedFile(src);
      if (stagedPath) return loadImage(stagedPath);
      if (/^https?:\/\//i.test(src)) {
        const res = await fetch(src);
        if (!res.ok) throw new Error(`[kino:frames] failed to load remote image ${src} (HTTP ${res.status})`);
        return (loadImage as any)(Buffer.from(await res.arrayBuffer()));
      }
      return loadImage(resolve(src));
    },
    fontAliasFor: (f) => familyFor((f && stagedFile(f)) || f),
    takumiSrcFor: (i) => opts.takumiRenders?.get(i),
  });
  const cleanup = () => {
    for (let attempt = 0; attempt < 6; attempt++) {
      try { rmSync(scratch, { recursive: true, force: true }); break; }
      catch (e) {
        if (attempt === 5) console.warn(`[kino:frames] could not remove scratch dir ${scratch}: ${(e instanceof Error ? e.message : e)}`);
        else Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 250 * (attempt + 1));
      }
    }
  };
  return { draw, cleanup };
}

/**
 * Draw still frames with the frame engine (skia-canvas text — no drawtext
 * needed from ffmpeg). Used by `exportComposition` frames and preview
 * proxies so ffmpeg-static (which has no drawtext) suffices there.
 */
export async function renderStillsViaFrames(
  composition: KinoComposition,
  requests: Array<{ at: number; path: string; format?: string }>,
  opts: { ffmpegBin: string; takumiRenders?: Map<number, string>; scratchRoot?: string }
): Promise<void> {
  const norm = normalizeComposition(composition);
  const scratch = scratchDir("kino-stills-", { outputPath: opts.scratchRoot });
  const { draw, cleanup } = await setupFrameDraw(norm, scratch, opts);
  try {
    const canvas = new Canvas(norm.width, norm.height);
    const ctx = canvas.getContext("2d");
    for (const req of requests) {
      const at = Math.min(Math.max(0, req.at), Math.max(0, norm.duration - 1 / norm.fps));
      await draw.draw(ctx, at);
      const format = req.format === "jpg" || req.format === "jpeg" ? "jpg" : "png";
      await (canvas as any).toFile(req.path, { format });
    }
  } finally {
    cleanup();
  }
}

/**
 * Encode a preview proxy with the frame engine: draw every frame at full
 * size, pipe raw RGBA through a plain ffmpeg `scale` (no drawtext), ultrafast.
 */
export async function encodeProxyViaFrames(
  composition: KinoComposition,
  opts: { output: string; height: number; ffmpegBin: string; takumiRenders?: Map<number, string>; scratchRoot?: string }
): Promise<{ width: number; height: number }> {
  const norm = normalizeComposition(composition);
  const scratch = scratchDir("kino-proxy-", { outputPath: opts.scratchRoot });
  const { draw, cleanup } = await setupFrameDraw(norm, scratch, opts);
  const proxyHeight = opts.height;
  const proxyWidth = Math.round((proxyHeight * norm.width) / norm.height / 2) * 2;
  try {
    await new Promise<void>((resolveP, rejectP) => {
      const proc = spawn(opts.ffmpegBin, [
        "-hide_banner", "-loglevel", "error", "-y",
        "-f", "rawvideo", "-pix_fmt", "rgba", "-s", `${norm.width}x${norm.height}`, "-r", String(norm.fps), "-i", "-",
        "-vf", `scale=${proxyWidth}:${proxyHeight}`,
        "-c:v", "libx264", "-preset", "ultrafast", "-crf", "30", "-g", "1", "-pix_fmt", "yuv420p",
        resolve(opts.output),
      ], { stdio: ["pipe", "ignore", "pipe"] });
      let err = "";
      let settled = false;
      proc.stderr.on("data", (d) => (err += d.toString()));
      proc.stdin.on("error", (e) => { if (!settled) { settled = true; rejectP(e instanceof Error ? e : new Error(String(e))); } });
      proc.on("error", (e) => { if (!settled) { settled = true; rejectP(e); } });
      proc.on("close", (code) => {
        if (settled) return;
        settled = true;
        code === 0 ? resolveP() : rejectP(new Error(`[kino:frames] proxy encode failed (${code}): ${err.slice(-800)}`));
      });
      (async () => {
        const canvas = new Canvas(norm.width, norm.height);
        const ctx = canvas.getContext("2d");
        const total = Math.max(1, Math.round(norm.duration * norm.fps));
        for (let f = 0; f < total; f++) {
          if (settled) return;
          await draw.draw(ctx, f / norm.fps);
          const buf = canvas.toBufferSync("raw");
          if (!proc.stdin.write(buf)) {
            await new Promise<void>((r) => {
              const done = () => { proc.stdin.off("drain", done); proc.stdin.off("error", done); r(); };
              proc.stdin.once("drain", done);
              proc.stdin.once("error", done);
            });
          }
        }
        proc.stdin.end();
      })().catch((e) => { if (!settled) { settled = true; proc.kill(); rejectP(e instanceof Error ? e : new Error(String(e))); } });
    });
    return { width: proxyWidth, height: proxyHeight };
  } finally {
    cleanup();
  }
}

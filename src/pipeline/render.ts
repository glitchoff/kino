import { spawn } from "node:child_process";
import { existsSync, renameSync, rmSync } from "node:fs";
import { dirname, extname, join, resolve } from "node:path";
import { compile } from "./compile.js";
import { computeVadRanges } from "./vad.js";
import { scratchDir } from "./scratch.js";
import { resolveTtsTracks, compositionHasTts } from "../tts/resolve.js";
import { closeTtsServers } from "../tts/server.js";
import { resolveIsolateTracks, compositionHasIsolate } from "./resolve-isolate.js";
import { renderTakumiElements } from "./elements/takumi-elements.js";
import { renderPrescaledAssets } from "./elements/prescale.js";
import { renderGpuCaptions } from "./elements/gpu-text.js";
import { removeBackground, normalizeRemoveBgConfig } from "./remove-bg.js";

async function resolveRemoveBgSources(composition: KinoComposition, opts: { cacheDir?: string }): Promise<KinoComposition> {
  let changed = false;
  const scenes = await Promise.all(composition.scenes.map(async (scene) => {
    let sceneChanged = false;
    const elements = await Promise.all((scene.elements ?? []).map(async (el: any) => {
      if (!el || el.type !== "image" || el.removeBg === undefined || el.removeBg === false) return el;
      const cfg = normalizeRemoveBgConfig(el.removeBg);
      if (!cfg) return el;
      const out = await removeBackground(el.src, { engine: cfg.engine, device: cfg.device, cacheDir: opts.cacheDir });
      changed = true;
      sceneChanged = true;
      const { removeBg: _drop, ...rest } = el;
      return { ...rest, src: out.path, preserveAlpha: true };
    }));
    return sceneChanged ? { ...scene, elements } : scene;
  }));
  return changed ? { ...composition, scenes } : composition;
}
import { extractKino, readKinoManifest } from "../artifact/index.js";
import { renderSegmented } from "./render-segmented.js";
import { normalizeComposition } from "../normalize/index.js";
import { renderFrames, frameEngineBlocker } from "./render-frames.js";
import { applyPasses } from "./apply-passes.js";
import type { Pass } from "./passes.js";
import {
  getFFmpegBinaryPath,
  detectBestEncoder,
  assertDrawtextSupport,
} from "../encoder/index.js";
import type { KinoComposition, RenderOptions, VideoEncoder } from "../types/index.js";

function spawnFFmpegProcess(
  ffmpegBin: string,
  args: string[],
  verbose?: boolean,
  cwd?: string
): Promise<void> {
  return new Promise((resolve, reject) => {
    const proc = spawn(ffmpegBin, args, { stdio: verbose ? "inherit" : "pipe", cwd });

    let stderr = "";
    if (!verbose && proc.stderr) {
      proc.stderr.on("data", (chunk) => { stderr += chunk.toString(); });
    }

    proc.on("error", (err) => {
      reject(new Error(`Failed to start FFmpeg process (${ffmpegBin}). Error: ${err.message}`));
    });

    proc.on("close", (code) => {
      if (code === 0) {
        resolve();
      } else {
        reject(new Error(`FFmpeg exited with code ${code}.\n${stderr ? `FFmpeg output:\n${stderr}` : ""}`));
      }
    });
  });
}

/** What a render produced. The cache fields are absent when `cache` is off. */
export interface RenderResult {
  output: string;
  /** Segments reused from a previous cached render. */
  reused?: number;
  /** Segments rendered this run. */
  rendered?: number;
  /** How many post-render passes ran. Absent when none were requested. */
  passesApplied?: number;
}

/**
 * Runs the requested post-render passes, if any.
 *
 * Returns the number applied so `RenderResult` can report it, or `undefined`
 * when the caller asked for none — an absent field means "did not ask", which
 * is different from "asked and ran zero".
 */
async function runPasses(
  outputPath: string,
  options: RenderOptions,
  ffmpegBin: string
): Promise<number | undefined> {
  const passes = options.passes;
  if (!passes || passes.length === 0) return undefined;

  // `applyPasses` promises never to touch the caller's file until the last pass
  // succeeds, and it keeps that promise by writing each pass to a scratch path
  // and moving the result into place. Handing it the SAME path for input and
  // output breaks that: every pass reads and writes one file, so a failure
  // leaves a half-processed render, and the scratch dir is never used.
  //
  // It shipped as a silent no-op for exactly this reason (findings 77): the
  // render succeeded, reported `passesApplied: 1`, and the audio was untouched.
  // Passes go to a sibling temp file, which is then swapped in.
  const tmp = `${outputPath}.passes${extname(outputPath) || ".mp4"}`;
  try {
    await applyPasses(outputPath, tmp, passes as Pass[], {
      ffmpegBin,
      verbose: options.verbose,
    });
    renameSync(tmp, outputPath);
  } finally {
    rmSync(tmp, { force: true });
  }
  return passes.length;
}

export async function render(
  compositionOrKinoPath: KinoComposition | string,
  options: RenderOptions
): Promise<RenderResult> {
  const ffmpegBin = getFFmpegBinaryPath(options.ffmpegPath);

  let requestedEncoder: VideoEncoder | undefined = options.encoder;
  if (requestedEncoder === "auto" || requestedEncoder === undefined) {
    requestedEncoder = (await detectBestEncoder(ffmpegBin)) as VideoEncoder;
    if (requestedEncoder !== "libx264") {
      console.log(`[kino] auto: using hardware encoder '${requestedEncoder}'`);
    }
  }
  const renderOptions = { ...options, encoder: requestedEncoder };

  let kinoPath: string;
  let ownsKinoFile = false;
  // Set when the input was a composition; reused by the encoder fallback so it
  // recompiles the TTS-resolved version rather than the original.
  let resolvedComposition: KinoComposition | undefined;

  if (typeof compositionOrKinoPath === "string") {
    kinoPath = compositionOrKinoPath;
    if (!existsSync(kinoPath)) {
      throw new Error(`.kino file not found: ${kinoPath}`);
    }
  } else {
    let composition = compositionOrKinoPath;
    // TTS is synthesised up front: compile() is synchronous and only ever sees
    // real WAV paths.
    if (compositionHasTts(composition)) {
      try {
        composition = await resolveTtsTracks(composition);
      } finally {
        // Persistent TTS servers Kino spawned live only for this render;
        // caller-owned `serverUrl` servers are left running.
        await closeTtsServers();
      }
    }
    // Separation runs after TTS: a track is either a voice (already one source)
    // or a file to split, and a synthesised line never needs splitting.
    if (compositionHasIsolate(composition)) {
      composition = await resolveIsolateTracks(composition, { ffmpegBin, verbose: options.verbose });
    }
    // Background removal runs before compile/render: swap the source for a
    // cached transparent PNG so both engines see a normal alpha image.
    composition = await resolveRemoveBgSources(composition, { cacheDir: options.assetCacheDir });
    resolvedComposition = composition;
    // No drawtext assertion here: the frames engine (default) draws text with
    // skia-canvas and needs nothing from ffmpeg but encode/mux, so
    // ffmpeg-static (no drawtext) must suffice for it. The ffmpeg-engine
    // path below asserts support after the engine choice is made.

    // Engine selection. The frame engine is the default ("auto") and the
    // only engine auto will use: it draws every frame itself and ffmpeg only
    // encodes/muxes, which is both faster and frame-exact. Compositions it
    // cannot draw yet fail loudly under auto instead of silently falling
    // back to the ffmpeg compiler — pass `engine: "ffmpeg"` explicitly for
    // those. An explicit `cache: true` is an explicit ask for the segmented
    // ffmpeg path and wins over auto; an explicit `engine: "frames"` wins
    // over the cache.
    let useFrames = options.engine === "frames";
    if (!useFrames && options.engine !== "ffmpeg" && !options.cache) {
      const blocker = frameEngineBlocker(normalizeComposition(composition));
      if (!blocker) {
        useFrames = true;
      } else {
        throw new Error(
          `[kino] frame engine cannot draw ${blocker}. Auto is frames-only; pass engine: "ffmpeg" explicitly for this composition, or remove the unsupported feature.`
        );
      }
    }

    // The frame engine needs Takumi PNGs for `tak:` elements like compile()
    // does, and it ignores the segment cache (audio is mixed once globally
    // here, not per segment).
    if (useFrames) {
      const takumi = await renderTakumiElements(composition);
      try {
        await renderFrames(
          composition,
          { ...renderOptions, takumiRenders: takumi.paths },
          ffmpegBin
        );
      } finally {
        takumi.cleanup();
      }
      const passesApplied = await runPasses(resolve(options.output), options, ffmpegBin);
      return { output: options.output, passesApplied };
    }

    await assertDrawtextSupport(ffmpegBin, composition);

    // Incremental rendering: when the caller asked for the cache, render scene
    // segments and join them. Only reached for a composition â€” a pre-built
    // `.kino` is a single artifact with no scene boundaries left.
    if (options.cache) {
      const cacheDir = options.cacheDir ?? join(dirname(resolve(options.output)), ".kino-cache");
      const result = renderSegmented(composition, renderOptions, cacheDir);
      console.log(
        `[kino] cached render: ${result.reused} segment(s) reused, ${result.rendered} rendered`
      );
      // Passes run on the joined file, not per segment: normalising each
      // segment separately would make every scene its own loudness target.
      const passesApplied = await runPasses(result.output, options, ffmpegBin);
      return { output: result.output, reused: result.reused, rendered: result.rendered, passesApplied };
    }

    // `tak:` markup is rendered here because compile() is synchronous and
    // Takumi is not. Elements without the prefix still go to a browser inside
    // compile().
    const takumi = await renderTakumiElements(composition);
    // Stills are pre-scaled to their drawn size once here (compile is sync and
    // the graph would otherwise resample the looped source every frame).
    // Falls back to originals per element on any failure; `cache:` renders
    // above compile per scene without this pass and keep the original path.
    const prescaled = await renderPrescaledAssets(composition, ffmpegBin, {
      enabled: renderOptions.prescaleStills !== false,
    });
    // GPU captions for the same reason: spawning gpucap is async in spirit and
    // compile() is not. Returns undefined when nothing opted in or the binary
    // is missing, in which case every caption stays on drawtext.
    const gpuText = renderGpuCaptions(composition, renderOptions);
    if (options.unsafeInlineText) {
      console.warn(
        "[kino] Warning: unsafeInlineText disables textfile delivery; text with apostrophes may render blank on some platforms."
      );
    }
    const kinoDir = scratchDir("kino-", { outputPath: options.output });
    kinoPath = join(kinoDir, "composition.kino");
    ownsKinoFile = true;
    try {
      const normForVad = normalizeComposition(composition);
      const vadRanges = normForVad.audio.some((t: any) => t.duck?.vad)
        ? await computeVadRanges(normForVad.audio as any, options.verbose)
        : undefined;
      compile(composition, { ...renderOptions, kinoPath, takumiRenders: takumi.paths, prescaledAssets: prescaled.paths, vadRanges } as any);
    } catch (err) {
      rmSync(kinoDir, { recursive: true, force: true });
      throw err;
    } finally {
      // compile() has copied the PNGs into the .kino by now. Cleaning up any
      // earlier would delete files the caller still has to read.
      takumi.cleanup();
      prescaled.cleanup();
    }
  }

  const extractionDir = scratchDir("kino-extract-", { outputPath: options.output });
  try {
    extractKino(kinoPath, extractionDir);
    const manifest = readKinoManifest(kinoPath);
    const finalOutput = resolve(options.output);
    const args = [...manifest.ffmpegArgs.slice(0, -1), finalOutput];

    const spawnWith = (spawnArgs: string[]) => {
      if (options.verbose) {
        console.log(`[kino] Spawning: ${ffmpegBin} ${spawnArgs.join(" ")}`);
      }
      return spawnFFmpegProcess(ffmpegBin, spawnArgs, options.verbose, extractionDir);
    };

    try {
      await spawnWith(args);
      const passesApplied = await runPasses(finalOutput, options, ffmpegBin);
      return { output: options.output, passesApplied };
    } catch (err: any) {
      const reqEncoder = renderOptions.encoder;
      if (reqEncoder && reqEncoder !== "libx264") {
        console.warn(
          `[kino] GPU encoder '${reqEncoder}' failed or unavailable on host system. Automatically falling back to universal CPU encoder 'libx264'...`
        );
        if (typeof compositionOrKinoPath === "string") {
          throw err;
        }
        const fbKinoDir = scratchDir("kino-", { outputPath: options.output });
        try {
          const fbKinoPath = join(fbKinoDir, "composition.kino");
          const normForVadFb = normalizeComposition((resolvedComposition ?? compositionOrKinoPath) as any);
          const vadRangesFb = normForVadFb.audio.some((t: any) => t.duck?.vad)
            ? await computeVadRanges(normForVadFb.audio as any, options.verbose)
            : undefined;
          compile(resolvedComposition ?? compositionOrKinoPath, {
            ...options,
            encoder: "libx264",
            kinoPath: fbKinoPath,
            vadRanges: vadRangesFb,
          } as any);
          const fbManifest = readKinoManifest(fbKinoPath);
          const fbArgs = [...fbManifest.ffmpegArgs.slice(0, -1), options.output];
          if (options.verbose) {
            console.log(`[kino] Fallback spawning: ${ffmpegBin} ${fbArgs.join(" ")}`);
          }
          await spawnFFmpegProcess(ffmpegBin, fbArgs, options.verbose, extractionDir);
          return { output: options.output };
        } finally {
          rmSync(fbKinoDir, { recursive: true, force: true });
        }
      }
      throw err;
    }
  } finally {
    try {
      rmSync(extractionDir, { recursive: true, force: true });
    } catch {
      // best-effort cleanup
    }
    if (ownsKinoFile) {
      try {
        rmSync(dirname(kinoPath), { recursive: true, force: true });
      } catch {
        // best-effort cleanup
      }
    }
  }
}

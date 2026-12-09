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
import { FrameDraw, isRemote } from "./frame-draw.js";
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
 * `buildAudioMix` graph rendered to one WAV. Video elements, scene
 * transitions and browser HTML throw; layer transitions, blends, masks,
 * grades, chroma key, blur and motion blur warn once and are skipped;
 * remote/`yt:` sources are rejected; expression-string positions are not
 * evaluated (the element is centred, with one warning).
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
  outWav: string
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
      if (isRemote(piece.src)) {
        throw new Error(`[kino:frames] remote audio sources are not supported yet: ${piece.src}`);
      }
      const file = resolve(piece.src);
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
 * Mirrors the throws in frame-draw.ts (video elements/backgrounds, scene
 * transitions, remote sources, browser HTML). Warn-only features (layer
 * transitions, blends, masks, grades, chroma key, blur, motion blur) are
 * deliberately not blockers: the draw core warns once and skips them.
 */
export function frameEngineBlocker(norm: NormalizedComposition): string | undefined {
  const backgrounds = [norm.background, ...norm.scenes.map((s) => s.background)];
  for (const bg of backgrounds) {
    if ((bg as { type: string })?.type === "video") return "video backgrounds";
    if (bg?.type === "image" && isRemote(bg.src)) return "remote background images";
  }
  for (const scene of norm.scenes) {
    if (scene.transition) return `scene transition in scene "${scene.id}"`;
    for (const el of scene.elements) {
      if (el.type === "video") return "video elements";
      if (el.type === "html") return "browser HTML elements";
      if (el.type === "image" && isRemote(el.src)) return `remote image "${el.src}"`;
    }
  }
  return undefined;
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

    if (norm.grade) {
      console.warn("[kino:frames] composition grade is not applied by the frame engine yet (skipped).");
    }
    const renderer = new FrameDraw(norm, {
      loadImage: (src) => loadImage(resolve(src)),
      fontAliasFor: (f) => familyFor(f),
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
        if (!settled) {
          settled = true;
          proc.kill();
          rejectP(e instanceof Error ? e : new Error(String(e)));
        }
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


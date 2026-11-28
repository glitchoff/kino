/**
 * Source separation: split a mixed track into vocals and instrumental.
 *
 * A clip's audio is usually one file with everything mixed together — a song
 * with a singer over it, or dialogue under a score. `isolate` on an audio track
 * separates it and keeps one side.
 *
 * ## Why this is not a filter
 *
 * FFmpeg cannot do this. Removing a voice from a mix is a learned task: the
 * model has to know what a voice sounds like, not just which frequencies it
 * occupies. So this is the one audio feature in kino that needs weights, and
 * the weights are a download.
 *
 * ## The model
 *
 * [HTDemucs](https://github.com/facebookresearch/demucs) — the current
 * reference for music separation — run through ONNX Runtime via
 * [`demucs-onnx`](https://github.com/HRSadeghi/demucs-onnx). ONNX rather than
 * PyTorch because the alternative is a 2.5 GB dependency tree for one feature;
 * the ONNX graph is a few hundred MB and runs on the CPU, or on a GPU through
 * DirectML (Windows) / CoreML (macOS) when the runtime offers it.
 *
 * The runtime and the graph are **optional**: nothing here loads until a track
 * asks for `isolate`, so a project that never separates audio pays nothing.
 *
 * ## Why CPU, when there is a GPU
 *
 * Benchmarked on an RTX 3050 4 GB, separating 30 s of audio:
 *
 * | backend | time | |
 * | --- | --- | --- |
 * | CPU | 16.8 s | 1.8x realtime |
 * | DirectML | 23.8 s | **slower than CPU** |
 * | WebGPU | 9.8 s | 3.1x realtime, **browser only** |
 *
 * DirectML is the obvious Windows GPU path and it is the wrong one here: at
 * batch 4 the model does not fit in 4 GB, so it spills and loses to plain CPU.
 * WebGPU wins clearly but Node has no WebGPU device (`navigator.gpu` is
 * undefined), so it needs a browser — not worth driving one for an audio pass.
 * CUDA would need the toolkit plus cuDNN installed.
 *
 * So the shipping path is CPU, and it is fast enough: a 90 s track separates in
 * about 50 s, once, then comes from the cache. **Do not switch this to DirectML
 * without re-benchmarking** — on this hardware it is a slowdown.
 *
 * ## Two stems, from a four-stem model
 *
 * The graph emits drums, bass, other and vocals in one pass. `vocals` is a
 * stem; `instrumental` is the other three summed, which is what "remove the
 * singer" means. One inference produces both, so asking for either is the same
 * cost — and both are written together.
 *
 * ## Caching
 *
 * Stems are cached by the source's path, size and mtime, under
 * `KINO_CACHE/separate`. Editing a track re-runs; re-rendering an unchanged
 * project does not. That is what makes this usable — separation costs seconds
 * per track, not milliseconds.
 */

import { spawn } from "node:child_process";
import { createHash } from "node:crypto";
import {
  copyFileSync,
  existsSync,
  mkdirSync,
  readFileSync,
  renameSync,
  statSync,
  writeFileSync,
} from "node:fs";
import { join } from "node:path";
import { cacheRoot } from "./scratch.js";

/**
 * The stems kino knows how to keep.
 *
 * `instrumental` is everything that is not voice. The rest are the model's own
 * six, available because 6s produces them in the same pass — they cost nothing
 * to offer.
 */
export type Stem = "vocals" | "instrumental" | "drums" | "bass" | "other" | "guitar" | "piano";

/** Files a separation produces. `instrumental` is everything that is not voice. */
export type SeparatedStems = Record<Stem, string>;

/**
 * The one model kino uses.
 *
 * `htdemucs_6s` — Hybrid Transformer Demucs, six stems. Chosen over the other
 * published checkpoints on measurements taken on this project's material:
 *
 * | model | size | 90 s track | stems |
 * | --- | --- | --- | --- |
 * | `htdemucs` | 161 MB | 92 s | 4 |
 * | **`htdemucs_6s`** | **105 MB** | **38–51 s** | **6** |
 * | `htdemucs_ft` | 644 MB | does not fit | 4 |
 *
 * 6s is smaller *and* faster than the 4-stem model, adds guitar and piano, and
 * separates vocals to the same level (measured −11.5 vs −11.4 LUFS). The
 * fine-tuned `htdemucs_ft` is the quality model but holds four networks
 * resident at once and died on a 4 GB card with "DML GPU readback failed:
 * Not enough memory resources". It is not shipped here.
 *
 * ## What has and has not been verified
 *
 * Measured on two real tracks (English pop, Japanese pop-rock):
 *
 * - **vocals**: same loudness as the 4-stem model, to 0.1 LUFS.
 * - **instrumental**: no vocal bleed (0.8% correlation), pauses at −64 dB.
 * - **speed**: 1.8–2.4x realtime on CPU, faster than the 4-stem model.
 * - **highs**: everything above 6 kHz came out 4.7 dB down. **This is the
 *   known weakness** — see `restoreHighs`, which puts 3.1 dB of it back.
 *
 * **Not verified: whether six stems are individually worse than four.** A
 * smaller model splitting into more sources could plausibly dilute each stem.
 * Vocals measured the same, but drums, bass and the new guitar/piano stems were
 * not compared against the 4-stem model's versions. The guitar and piano stems
 * are additionally known to be weak — upstream Demucs says so of the piano
 * itself. Treat `guitar` and `piano` as a bonus, not a promise.
 *
 * The two Hugging Face repos with this name are not interchangeable.
 * `demucs-onnx` (the JS library) expects the graph exported by *its own*
 * Python tooling, cut at the complex boundary: `mix` + `mag` in, `spec` + `wav`
 * out. The similarly named `StemSplitio/htdemucs-onnx` is a different export
 * with one input and one output, and loading it fails with "expected a
 * 2-in/2-out graph, got 1/1". This was learned the hard way — check the sidecar
 * JSON exists and names `sources`, `samplerate` and `segment_samples`.
 */
const MODEL_FILE = "htdemucs_6s.onnx";
const SIDECAR_FILE = "htdemucs_6s.json";
const MODEL_REPO = "https://huggingface.co/HRSadeghi/demucs-onnx/resolve/main";

/** `KINO_CACHE/separate` — graphs and cached stems. */
function separateRoot(): string {
  const dir = join(cacheRoot(), "separate");
  mkdirSync(dir, { recursive: true });
  return dir;
}

/**
 * A short, stable key for a source file.
 *
 * Path, size and mtime, not content: hashing a 200 MB WAV on every render
 * would cost more than the separation it is meant to save, and size+mtime
 * already changes whenever the file does.
 */
function sourceKey(src: string): string {
  const st = statSync(src);
  const h = createHash("sha1");
  h.update(src);
  h.update(String(st.size));
  h.update(String(Math.floor(st.mtimeMs)));
  return h.digest("hex").slice(0, 16);
}

/** Runs a command, resolving with stderr. Rejects on a non-zero exit. */
export function run(bin: string, args: string[]): Promise<string> {
  return new Promise((resolve, reject) => {
    const proc = spawn(bin, args, { stdio: ["ignore", "pipe", "pipe"] });
    let stderr = "";
    proc.stderr?.on("data", (c) => (stderr += c.toString()));
    proc.on("error", (err) => reject(new Error(`Failed to start '${bin}'. ${err.message}`)));
    proc.on("close", (code) =>
      code === 0 ? resolve(stderr) : reject(new Error(`'${bin}' exited with code ${code}.\n${stderr}`))
    );
  });
}

/** True when `file` looks like a real, non-empty result. */
function isUsable(file: string): boolean {
  try {
    return statSync(file).size > 1024;
  } catch {
    return false;
  }
}

/**
 * Resolves the model graph, downloading it once if it is not there.
 *
 * The download is deliberately loud on the first run: a few hundred megabytes
 * arriving without explanation is how a build looks hung.
 */
export async function ensureModel(verbose?: boolean): Promise<string> {
  const override = process.env.KINO_SEPARATE_MODEL;
  if (override && override.trim()) {
    const path = override.trim();
    if (!existsSync(path)) {
      throw new Error(`KINO_SEPARATE_MODEL points at ${path}, which does not exist.`);
    }
    return path;
  }

  const dest = join(separateRoot(), MODEL_FILE);
  const sidecar = join(separateRoot(), SIDECAR_FILE);
  if (isUsable(dest) && isUsable(sidecar)) return dest;

  if (verbose) {
    console.log(`[kino] source separation: downloading ${MODEL_FILE} (one time, ~160 MB)`);
  }
  // The graph and its sidecar go together: the sidecar names the stems, the
  // sample rate and the chunk length, and without it the graph is unusable.
  for (const [file, target] of [
    [MODEL_FILE, dest],
    [SIDECAR_FILE, sidecar],
  ] as const) {
    const res = await fetch(`${MODEL_REPO}/${file}`);
    if (!res.ok) {
      throw new Error(
        `Could not download ${file} from ${MODEL_REPO} (HTTP ${res.status}).\n` +
          `Set KINO_SEPARATE_MODEL to a local htDEMUCS .onnx graph to skip the download.`
      );
    }
    const buf = Buffer.from(await res.arrayBuffer());
    // Write beside the target and rename: an interrupted download must not
    // leave a truncated graph that later looks present and fails in ONNX Runtime.
    const partial = `${target}.partial`;
    writeFileSync(partial, buf);
    renameSync(partial, target);
  }
  return dest;
}

/** The module surface this file needs, declared so the optional import is typed. */
interface DemucsModule {
  openSeparator: (model: string, options?: Record<string, unknown>) => Promise<{
    sampleRate: number;
    channels: number;
    sources: string[];
    separateToArray: (mix: Float32Array, samples: number) => Promise<Float32Array>;
    close: () => Promise<void>;
  }>;
  readWav: (bytes: Uint8Array) => { samples: Float32Array; frames: number; sampleRate: number };
  WavWriter: new (
    path: string,
    sampleRate: number,
    channels: number,
    format?: string
  ) => { write: (planar: Float32Array, offset: number, stride: number, count: number) => void; close: () => void };
}

/**
 * Loads the optional dependency.
 *
 * The absence is a clear, actionable error rather than a module-not-found
 * trace from deep inside a render.
 */
async function loadDemucs(): Promise<DemucsModule> {
  try {
    return (await import("demucs-onnx" as string)) as DemucsModule;
  } catch {
    throw new Error(
      "Source separation needs the optional dependencies 'demucs-onnx' and 'onnxruntime-node'.\n" +
        "Install them where kino is used:\n\n" +
        "  npm install demucs-onnx onnxruntime-node\n\n" +
        "Nothing else in kino requires them, so they are not installed by default."
    );
  }
}

/**
 * Splits a source file into vocals and instrumental, caching the result.
 *
 * Returns paths to two WAV files at the model's sample rate. The pair is cached
 * together: asking for `vocals` after `instrumental` costs nothing, because one
 * inference produced both.
 */
export async function separateSource(
  src: string,
  options: { ffmpegBin: string; verbose?: boolean; device?: string }
): Promise<SeparatedStems> {
  if (!existsSync(src)) {
    throw new Error(`Cannot separate '${src}': the file does not exist.`);
  }

  const key = sourceKey(src);
  const dir = join(separateRoot(), key);
  const stems: SeparatedStems = {
    vocals: join(dir, "vocals.wav"),
    instrumental: join(dir, "instrumental.wav"),
    drums: join(dir, "drums.wav"),
    bass: join(dir, "bass.wav"),
    other: join(dir, "other.wav"),
    guitar: join(dir, "guitar.wav"),
    piano: join(dir, "piano.wav"),
  };
  // Every stem is written by one inference, so the presence of the vocals and
  // the instrumental is enough to know the set is complete.
  if (isUsable(stems.vocals) && isUsable(stems.instrumental)) return stems;

  mkdirSync(dir, { recursive: true });
  const model = await ensureModel(options.verbose);
  const demucs = await loadDemucs();

  // The library decodes WAV itself and takes nothing else, so anything else is
  // decoded first. 44.1 kHz stereo is what the model was trained on.
  const wav = join(dir, "source.wav");
  if (!isUsable(wav)) {
    await run(options.ffmpegBin, [
      "-hide_banner",
      "-nostats",
      "-y",
      "-i",
      src,
      "-vn",
      "-ac",
      "2",
      "-ar",
      "44100",
      "-c:a",
      "pcm_s16le",
      wav,
    ]);
  }

  if (options.verbose) {
    console.log(`[kino] source separation: ${src}`);
  }

  const separator = await demucs.openSeparator(model, {
    ...(options.device ? { device: options.device } : {}),
  });
  try {
    const audio = demucs.readWav(readFileSync(wav));
    const out = await separator.separateToArray(audio.samples, audio.frames);

    // Layout is [sources][channels][samples], and `sources` is the model's own
    // order — 6s is drums, bass, other, vocals, guitar, piano. Deriving each
    // index from `sources` rather than assuming an order means a different
    // checkpoint still works.
    const n = separator.sources.length;
    const vocalsAt = separator.sources.indexOf("vocals");
    if (vocalsAt === -1) {
      throw new Error(`The separation model has no 'vocals' stem (has: ${separator.sources.join(", ")}).`);
    }
    const ch = separator.channels;
    const frames = audio.frames;
    const plane = (s: number) => out.subarray(s * ch * frames, (s + 1) * ch * frames);

    const write = (path: string, planar: Float32Array) => {
      const w = new demucs.WavWriter(path, separator.sampleRate, ch, "float");
      // Float, not int16. Demucs normalises the mix before inference and each
      // stem after, independently, so stems are not constrained to sum back to
      // the source and routinely peak above 0 dBFS — measured at +1.28 dBFS on
      // the instrumental of a real track. Int16 clamps that to full scale and
      // destroys the peaks; float keeps them, and FFmpeg reads it as pcm_f32le.
      // Normalisation is the mixer's job, not the separator's.
      //
      // Planar is [ch][frames] flat: frames step by 1, channels by `frames`.
      w.write(planar, 0, 1, frames);
      w.close();
    };

    // The named stems the model produced, written as they come.
    for (const name of ["drums", "bass", "other", "guitar", "piano"] as const) {
      const at = separator.sources.indexOf(name);
      if (at !== -1) write(stems[name], plane(at));
    }

    // Everything else summed: "remove the singer" is the residual, not a named
    // stem. Summing in float avoids clipping that writing each stem first would.
    const instrumental = new Float32Array(ch * frames);
    for (let s = 0; s < n; s++) {
      if (s === vocalsAt) continue;
      const p = plane(s);
      for (let i = 0; i < instrumental.length; i++) instrumental[i] += p[i];
    }

    write(stems.vocals, plane(vocalsAt));
    write(stems.instrumental, instrumental);
  } finally {
    await separator.close();
  }

  if (!isUsable(stems.vocals) || !isUsable(stems.instrumental)) {
    throw new Error(
      `Source separation produced no usable stems for '${src}'. ` +
        `Check that ${model} is a valid htDEMUCS ONNX graph.`
    );
  }
  return stems;
}

/**
 * Exports stems to `dir` for the caller to keep.
 *
 * **MP3 by default, WAV on request.** That looks backwards for an audio tool,
 * and the reason is measured: a 320 kb/s MP3 of a separated stem was preferred
 * by ear over the float WAV it came from. A null test says why — the encoder
 * discards 50 dB below the signal, and what it discards is the separation's own
 * low-level residue. The loss is the cleanup.
 *
 * The **cache** is never MP3. It holds float WAV, because the mixer decodes the
 * stem on every render and a lossy round-trip there would be paid repeatedly
 * for no gain. Only the copy written for the caller is compressed.
 *
 * WAV is there for anything that will be processed again — a stem headed into
 * another encoder should not start life compressed.
 */
export async function exportStems(
  stems: SeparatedStems,
  dir: string,
  options: { ffmpegBin: string; format?: "mp3" | "wav"; bitrate?: number; verbose?: boolean }
): Promise<SeparatedStems> {
  const format = options.format ?? "mp3";
  const bitrate = options.bitrate ?? 320;
  mkdirSync(dir, { recursive: true });

  const out = {} as SeparatedStems;
  for (const [name, source] of Object.entries(stems) as [Stem, string][]) {
    if (!isUsable(source)) continue;
    if (format === "wav") {
      const target = join(dir, `${name}.wav`);
      copyFileSync(source, target);
      out[name] = target;
      continue;
    }
    const target = join(dir, `${name}.mp3`);
    await run(options.ffmpegBin, [
      "-hide_banner",
      "-nostats",
      "-y",
      "-i",
      source,
      "-c:a",
      "libmp3lame",
      "-b:a",
      `${bitrate}k`,
      "-ar",
      "44100",
      target,
    ]);
    out[name] = target;
  }

  if (options.verbose) {
    console.log(`[kino] wrote ${Object.keys(out).length} stems to ${dir} as ${format}`);
  }
  return out;
}

/**
 * Resolves which file a track should play, separating first if it asked to.
 *
 * `"split"` is the source itself — both stems summed is the original track —
 * so it exists to write the stems out for reuse, not to change the sound.
 */
export async function resolveIsolatedSource(
  src: string,
  stem: Stem | "split",
  options: { ffmpegBin: string; verbose?: boolean; device?: string }
): Promise<string> {
  if (stem === "split") {
    await separateSource(src, options);
    return src;
  }
  const stems = await separateSource(src, options);
  return stems[stem];
}

/**
 * Speech detection (VAD) for ducking.
 *
 * Sidechain ducking on the raw speech waveform pumps: every breath, plosive and
 * quiet syllable moves the key, and the threshold is tuned to *level*, not to
 * "is someone talking". Real ducking keys on speech presence instead.
 *
 * This module runs Silero VAD (a tiny ~2 MB ONNX graph) over a rendered speech
 * track and returns the time ranges where speech is present. The audio pipeline
 * turns those ranges into a clean gate signal and feeds *that* to
 * `sidechaincompress`, so the compressor still gives a smooth attack/release
 * but it only ever opens for actual speech.
 *
 * ## The model
 *
 * Silero VAD v5 (`silero_vad.onnx`, ~2 MB, MIT, `snakers4/silero-vad`). One
 * file, one forward pass per 32 ms window, no GPU needed — it runs in well
 * under realtime on CPU. The graph is cached under `KINO_CACHE/vad`.
 *
 * ## Optional dependency
 *
 * Needs `onnxruntime-node` (native, fastest). Nothing here loads until a track
 * asks for VAD-driven ducking, so projects that don't use it pay nothing.
 */

import { spawnSync } from "node:child_process";
import { existsSync, mkdirSync, readFileSync, renameSync, statSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { cacheRoot } from "./scratch.js";
import { getFFmpegBinaryPath } from "../encoder/index.js";

export interface SpeechRange {
  start: number;
  end: number;
}

export interface VadOptions {
  /** Speech probability above this counts as speech. Default 0.5. */
  threshold?: number;
  /** Merge gaps shorter than this (seconds). Default 0.25. */
  minSilence?: number;
  /** Drop speech blips shorter than this (seconds). Default 0.1. */
  minSpeech?: number;
  /** Pad each detected range (seconds) so the duck opens a little early/late. Default 0.05. */
  pad?: number;
}

const MODEL_FILE = "silero_vad.onnx";
const MODEL_URL =
  "https://github.com/snakers4/silero-vad/raw/master/src/silero_vad/data/silero_vad.onnx";
const SAMPLE_RATE = 16000;
const FRAME = 512; // 32 ms at 16 kHz (v5)

function vadRoot(): string {
  const dir = join(cacheRoot(), "vad");
  mkdirSync(dir, { recursive: true });
  return dir;
}

function isUsable(file: string): boolean {
  try {
    return statSync(file).size > 100_000;
  } catch {
    return false;
  }
}

export async function ensureVadModel(verbose?: boolean): Promise<string> {
  const override = process.env.KINO_VAD_MODEL;
  if (override && override.trim()) {
    const p = override.trim();
    if (!existsSync(p)) throw new Error(`KINO_VAD_MODEL points at ${p}, which does not exist.`);
    return p;
  }
  const dest = join(vadRoot(), MODEL_FILE);
  if (isUsable(dest)) return dest;
  if (verbose) console.log(`[kino] vad: downloading ${MODEL_FILE} (one time, ~2 MB)`);
  const res = await fetch(MODEL_URL);
  if (!res.ok) {
    throw new Error(
      `Could not download Silero VAD model (HTTP ${res.status}).\n` +
        `Set KINO_VAD_MODEL to a local silero_vad.onnx to skip the download.`
    );
  }
  const buf = Buffer.from(await res.arrayBuffer());
  const partial = `${dest}.partial`;
  writeFileSync(partial, buf);
  renameSync(partial, dest);
  return dest;
}

interface OrtSession {
  run(feeds: Record<string, unknown>): Promise<Record<string, { data: Float32Array | BigInt64Array | number[]; dims: number[] }>>;
}

interface OrtModule {
  InferenceSession: { create(path: string): Promise<OrtSession> };
  Tensor: new (type: string, data: Float32Array | BigInt64Array, dims: number[]) => unknown;
}

async function loadOrt(): Promise<OrtModule> {
  try {
    return (await import("onnxruntime-node" as string)) as OrtModule;
  } catch {
    throw new Error(
      "VAD-driven ducking needs the optional dependency 'onnxruntime-node'.\n" +
        "Install it where kino is used:\n\n" +
        "  npm install onnxruntime-node\n\n" +
        "Or set duck.vad = false to use the plain sidechain compressor."
    );
  }
}

/**
 * Decode an audio file to mono 16 kHz float32 PCM via ffmpeg.
 * Uses a temp wav so we don't depend on streaming pipe plumbing.
 */
export async function decodeMono16k(src: string): Promise<Float32Array> {
  const ffmpeg = getFFmpegBinaryPath();
  const out = join(tmpdir(), `kino-vad-${process.pid}-${Date.now()}.wav`);
  const args = ["-y", "-v", "error", "-i", src, "-ac", "1", "-ar", String(SAMPLE_RATE), "-f", "wav", out];
  const r = spawnSync(ffmpeg, args, { encoding: "utf-8" });
  if (r.status !== 0) {
    throw new Error(`VAD decode failed for ${src}: ${(r.stderr || "").slice(0, 400)}`);
  }
  const buf = readFileSync(out);
  try { (await import("node:fs")).unlinkSync(out); } catch {}
  // parse WAV (PCM 16-bit or float32)
  if (buf.toString("ascii", 0, 4) !== "RIFF" || buf.toString("ascii", 8, 12) !== "WAVE") {
    throw new Error(`VAD decode produced invalid WAV for ${src}`);
  }
  let off = 12;
  let audioFormat = 1;
  let bits = 16;
  let dataOff = -1;
  let dataLen = 0;
  while (off + 8 <= buf.length) {
    const id = buf.toString("ascii", off, off + 4);
    const sz = buf.readUInt32LE(off + 4);
    if (id === "fmt ") {
      audioFormat = buf.readUInt16LE(off + 8);
      bits = buf.readUInt16LE(off + 8 + 14);
    } else if (id === "data") {
      dataOff = off + 8;
      dataLen = sz;
      break;
    }
    off += 8 + sz + (sz % 2);
  }
  if (dataOff < 0) throw new Error(`VAD decode: no data chunk for ${src}`);
  const n = Math.floor(dataLen / (bits / 8));
  const outArr = new Float32Array(n);
  if (audioFormat === 3 && bits === 32) {
    for (let i = 0; i < n; i++) outArr[i] = buf.readFloatLE(dataOff + i * 4);
  } else {
    // 16-bit PCM
    for (let i = 0; i < n; i++) outArr[i] = buf.readInt16LE(dataOff + i * 2) / 32768;
  }
  return outArr;
}

/**
 * Run Silero VAD over 16 kHz mono samples. Returns speech ranges (seconds).
 */
export async function detectSpeechRanges(
  samples: Float32Array,
  options: VadOptions = {},
  verbose?: boolean
): Promise<SpeechRange[]> {
  const threshold = options.threshold ?? 0.5;
  const minSilence = options.minSilence ?? 0.25;
  const minSpeech = options.minSpeech ?? 0.1;
  const pad = options.pad ?? 0.05;

  const ort = await loadOrt();
  const modelPath = await ensureVadModel(verbose);
  const session = await ort.InferenceSession.create(modelPath);

  // Silero v5 state: [2, 1, 128] float, sr int64
  let state = new Float32Array(2 * 1 * 128);
  const sr = new BigInt64Array([BigInt(SAMPLE_RATE)]);

  const probs: number[] = [];
  for (let i = 0; i + FRAME <= samples.length; i += FRAME) {
    const chunk = samples.subarray(i, i + FRAME);
    const input = new ort.Tensor("float32", Float32Array.from(chunk), [1, FRAME]);
    const stateT = new ort.Tensor("float32", state, [2, 1, 128]);
    const srT = new ort.Tensor("int64", sr, [1]);
    const res = await session.run({ input, state: stateT, sr: srT });
    const outName = res.output ? "output" : Object.keys(res)[0];
    const prob = Number((res[outName].data as Float32Array)[0] ?? 0);
    probs.push(prob);
    // next state
    const stateName = res.stateN ? "stateN" : res.state ? "state" : Object.keys(res).find((k) => k !== outName);
    if (stateName) state = Float32Array.from(res[stateName].data as Float32Array);
  }

  // convert probs -> ranges
  const raw: SpeechRange[] = [];
  let cur: SpeechRange | null = null;
  for (let i = 0; i < probs.length; i++) {
    const t = (i * FRAME) / SAMPLE_RATE;
    const tEnd = ((i + 1) * FRAME) / SAMPLE_RATE;
    const speech = probs[i] >= threshold;
    if (speech && !cur) cur = { start: t, end: tEnd };
    else if (speech && cur) cur.end = tEnd;
    else if (!speech && cur) {
      raw.push(cur);
      cur = null;
    }
  }
  if (cur) raw.push(cur);

  // merge close ranges
  const merged: SpeechRange[] = [];
  for (const r of raw) {
    const last = merged[merged.length - 1];
    if (last && r.start - last.end < minSilence) last.end = r.end;
    else merged.push({ ...r });
  }

  // pad + clamp + drop tiny
  const padded = merged
    .map((r) => ({ start: Math.max(0, r.start - pad), end: r.end + pad }))
    .filter((r) => r.end - r.start >= minSpeech);

  return padded;
}

/**
 * Detect speech ranges in an audio file (any format ffmpeg can read).
 */
export async function detectSpeechInFile(
  src: string,
  options: VadOptions = {},
  verbose?: boolean
): Promise<SpeechRange[]> {
  const samples = await decodeMono16k(src);
  return detectSpeechRanges(samples, options, verbose);
}

/**
 * Compute speech ranges for a normalized audio track, mapped to composition
 * time. Handles the common case (single src with offset/startTime).
 */
export async function speechRangesForTrack(
  track: { src: string; startTime?: number; offset?: number; duration?: number; segments?: { src: string; offset?: number; duration?: number }[] },
  options: VadOptions = {},
  verbose?: boolean
): Promise<SpeechRange[]> {
  const startTime = track.startTime ?? 0;
  const trimOffset = track.offset ?? 0;
  const trimDur = track.duration;

  // For segmented tracks, detect per segment and stitch (best-effort).
  const sources: { src: string; offset: number; duration?: number; place: number }[] = [];
  if (track.segments && track.segments.length > 0) {
    let cursor = startTime;
    for (const seg of track.segments) {
      const segOff = seg.offset ?? 0;
      const segDur = seg.duration;
      sources.push({ src: seg.src, offset: segOff, duration: segDur, place: cursor });
      // We don't know exact rendered duration here without probing; rely on
      // detected ranges being clamped by segDur when provided.
      if (segDur !== undefined) cursor += segDur;
      else cursor += 1e9; // unknown; next segment won't be placed accurately
    }
  } else {
    sources.push({ src: track.src, offset: trimOffset, duration: trimDur, place: startTime });
  }

  const out: SpeechRange[] = [];
  for (const s of sources) {
    const ranges = await detectSpeechInFile(s.src, options, verbose);
    for (const r of ranges) {
      // map from source time to composition time
      const srcStart = s.offset;
      const srcEnd = s.duration !== undefined ? s.offset + s.duration : Infinity;
      const a = Math.max(r.start, srcStart);
      const b = Math.min(r.end, srcEnd);
      if (b <= a) continue;
      out.push({ start: s.place + (a - srcStart), end: s.place + (b - srcStart) });
    }
  }
  return out;
}

/**
 * Build a vadRanges map for buildAudioMix: sidechain track index -> speech ranges.
 */
export async function computeVadRanges(
  audioTracks: Array<{ id?: string; src?: string; startTime?: number; offset?: number; duration?: number; segments?: any[]; duck?: any }>,
  verbose?: boolean
): Promise<Map<number, SpeechRange[]>> {
  const out = new Map<number, SpeechRange[]>();
  const wanted = new Set<number>();
  const vadOpts = new Map<number, any>();
  for (const t of audioTracks) {
    if (!t.duck?.vad) continue;
    for (const id of t.duck.by || []) {
      const idx = audioTracks.findIndex((x) => x.id === id);
      if (idx >= 0) {
        wanted.add(idx);
        if (!vadOpts.has(idx)) vadOpts.set(idx, t.duck.vad);
      }
    }
  }
  for (const idx of wanted) {
    const t = audioTracks[idx];
    if (!t.src && !(t.segments && t.segments.length)) continue;
    try {
      const ranges = await speechRangesForTrack(t as any, (vadOpts.get(idx) as any) ?? {}, verbose);
      out.set(idx, ranges);
      if (verbose) console.log(`[kino] vad: ${t.id ?? idx} -> ${ranges.length} speech ranges`);
    } catch (e) {
      console.warn(`[kino] vad: failed for ${t.id ?? idx}, falling back to sidechain level: ${(e as Error).message}`);
    }
  }
  return out;
}

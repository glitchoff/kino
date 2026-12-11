import { cacheRoot } from "../pipeline/scratch.js";
import { createHash } from "node:crypto";
import { spawn, spawnSync } from "node:child_process";
import { copyFileSync, existsSync, mkdirSync, readFileSync, renameSync, statSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { synthesizeWithCommand, type CommandEngineOptions } from "./command.js";
import { synthesizeWithServer, type ServerEngineOptions } from "./server.js";

/**
 * Local text-to-speech via Piper.
 *
 * Piper is **external and optional**, exactly like ffmpeg: Kino
 * spawns the `piper` binary and never imports, bundles or links it. That
 * matters because Piper's engine is GPL-3.0 — a subprocess boundary keeps the
 * licence out of this package.
 *
 * ```ts
 * s.audio(tts("नमस्ते, welcome to Kino", { voice: "hi_IN-rohan" }));
 * ```
 *
 * Voices are downloaded lazily, one at a time (~64 MB each), into the asset
 * cache. Synthesis output is cached by text + voice, so a repeated line is
 * never re-synthesised.
 */

/** A Piper voice: an ONNX model plus its JSON config, served from Hugging Face. */
export interface VoiceSpec {
  /** Voice id, e.g. `hi_IN-rohan`. */
  id: string;
  /** BCP-47-ish language tag, e.g. `hi_IN`. */
  language: string;
  /** Human-readable language name. */
  languageName: string;
  /** Model quality tier. */
  quality: "low" | "medium" | "high";
}

const VOICE_BASE = "https://huggingface.co/rhasspy/piper-voices/resolve/main";

/** Voices Kino knows about. Only these ids are accepted. */
export const KNOWN_VOICES: Readonly<Record<string, VoiceSpec>> = {
  "hi_IN-rohan": { id: "hi_IN-rohan", language: "hi_IN", languageName: "Hindi", quality: "medium" },
  "hi_IN-pratham": { id: "hi_IN-pratham", language: "hi_IN", languageName: "Hindi", quality: "medium" },
  "hi_IN-priyamvada": { id: "hi_IN-priyamvada", language: "hi_IN", languageName: "Hindi", quality: "medium" },
  "en_US-lessac-medium": {
    id: "en_US-lessac-medium",
    language: "en_US",
    languageName: "English (US)",
    quality: "medium",
  },
  "en_US-amy-medium": { id: "en_US-amy-medium", language: "en_US", languageName: "English (US)", quality: "medium" },
  "en_GB-alba-medium": { id: "en_GB-alba-medium", language: "en_GB", languageName: "English (GB)", quality: "medium" },
};

export const DEFAULT_VOICE = "en_US-lessac-medium";

/** Splits a voice id into its Hugging Face path: `hi/hi_IN/rohan/medium`. */
function voicePath(spec: VoiceSpec): string {
  const lang = spec.language.split("_")[0];
  const name = spec.id.slice(spec.language.length + 1).replace(new RegExp(`-${spec.quality}$`), "");
  return `${lang}/${spec.language}/${name}/${spec.quality}`;
}

/**
 * Full remote URL for a voice file.
 *
 * The directory drops the quality suffix (`.../lessac/medium/`) while the file
 * name carries it exactly once (`en_US-lessac-medium.onnx`). Some ids already
 * end in the quality (`hi_IN-rohan`), so it is only appended when missing.
 */
export function voiceUrl(spec: VoiceSpec, suffix: ".onnx" | ".onnx.json"): string {
  const file = spec.id.endsWith(`-${spec.quality}`) ? spec.id : `${spec.id}-${spec.quality}`;
  return `${VOICE_BASE}/${voicePath(spec)}/${file}${suffix}`;
}

/** Resolves a voice id, throwing a helpful error for unknown ones. */
export function resolveVoice(id: string = DEFAULT_VOICE): VoiceSpec {
  const spec = KNOWN_VOICES[id];
  if (!spec) {
    const available = Object.keys(KNOWN_VOICES).join(", ");
    throw new Error(`Unknown Piper voice '${id}'. Available voices: ${available}`);
  }
  return spec;
}

/** Default directory for downloaded voices. */
export function defaultVoiceDir(): string {
  return join(cacheRoot(), "tts", "voices");
}

/**
 * Default directory for synthesised audio.
 *
 * Global on purpose: the same line in the same voice is the same WAV, so a
 * shared cache means a second project reuses the first project's audio
 * instead of re-synthesising it.
 */
export function defaultTtsCacheDir(): string {
  return join(cacheRoot(), "tts", "audio");
}

/** True when a `piper` binary is on PATH. */
export function isPiperAvailable(): boolean {
  const res = spawnSync("piper", ["--help"], { encoding: "utf-8", timeout: 30_000 });
  return !res.error;
}

const INSTALL_HINT =
  "Piper is required for text-to-speech but was not found on PATH.\n" +
  "  Install it with: pip install piper-tts\n" +
  "  Then download a voice: npx kino setup tts";

export interface EnsureVoiceOptions {
  /** Where voices are stored. Defaults to `~/.cache/kino/tts/voices`. */
  voiceDir?: string;
  /** Fail instead of downloading. Used by `--dry-run`. */
  offline?: boolean;
}

/**
 * Ensures the voice's `.onnx` and `.onnx.json` exist locally, downloading
 * them if needed. Writes are temp-then-rename so an interrupted download
 * never leaves a truncated model behind.
 */
export async function ensureVoice(spec: VoiceSpec, options: EnsureVoiceOptions = {}): Promise<{ model: string; config: string }> {
  const dir = options.voiceDir ?? defaultVoiceDir();
  const model = join(dir, `${spec.id}.onnx`);
  const config = join(dir, `${spec.id}.onnx.json`);

  if (existsSync(model) && existsSync(config)) return { model, config };
  if (options.offline) {
    throw new Error(`Voice '${spec.id}' is not downloaded yet. Run \`npx kino setup tts\` first (or render once without --dry-run).`);
  }

  mkdirSync(dir, { recursive: true });

  for (const [local, suffix] of [
    [model, ".onnx"],
    [config, ".onnx.json"],
  ] as const) {
    if (existsSync(local)) continue;
    const url = voiceUrl(spec, suffix);
    const res = await fetch(url);
    if (!res.ok) {
      throw new Error(`Failed to download voice '${spec.id}' (${res.status} ${res.statusText}) from ${url}`);
    }
    const tmp = `${local}.part`;
    writeFileSync(tmp, Buffer.from(await res.arrayBuffer()));
    renameSync(tmp, local);
  }

  return { model, config };
}

/** Context handed to a `custom` engine implementation for one line. */
export interface CustomSynthContext {
  text: string;
  /** WAV path the implementation must write (a `.part` staging path; Kino renames it into the cache). */
  out: string;
  voice: string;
  rate: number;
  reference?: string;
  referenceText?: string;
}

/**
 * A user-supplied synthesiser for `engine: "custom"`: write a WAV to
 * `ctx.out` (return its path, or nothing). Runs in-process — the caller
 * owns the model, its weights, and its licence.
 */
export type CustomSynthesize = (ctx: CustomSynthContext) => Promise<string | void> | string | void;

export interface TtsOptions {
  /**
   * Which synthesiser runs. Defaults to `piper`.
   *
   * `command` runs any external program named by `command`, so a model Kino
   * does not know about — DhVaani, edge-tts, Coqui, a local script — works
   * without changing this package.
   */
  engine?: "piper" | "command" | "server" | "custom";
  /** Voice id. Defaults to `en_US-lessac-medium` for Piper; free-form for `command`. */
  voice?: string;
  /** Speaking rate multiplier; 1 is normal, 0.5 is half speed. */
  rate?: number;
  /**
   * Command template for `engine: "command"`.
   *
   * `{text}`, `{out}`, `{rate}`, `{voice}`, `{reference}` and `{referenceText}`
   * are substituted. The program must write a WAV to `{out}`.
   *
   * ```ts
   * command: "python dhvaani-tts.py --text {text} --out {out}"
   * ```
   */
  command?: string;
  /**
   * Base URL of an already-running persistent TTS server for
   * `engine: "server"`, e.g. `http://127.0.0.1:8200`. Kino never spawns or
   * kills it.
   */
  serverUrl?: string;
  /**
   * Command template for a persistent server Kino starts for the render and
   * kills afterwards (`engine: "server"`). `{port}` is a free port Kino
   * chose. The server must answer `GET /health` once loaded and
   * `POST /synthesize` with WAV bytes.
   */
  serverCommand?: string;
  /** Reference clip for zero-shot cloning engines, exposed as `{reference}`. */
  reference?: string;
  /** Transcript of `reference`, exposed as `{referenceText}`. */
  referenceText?: string;
  /** Where voices live. */
  voiceDir?: string;
  /**
   * In-process synthesiser for `engine: "custom"`. Receives one line and
   * must write a WAV to `ctx.out`.
   */
  custom?: CustomSynthesize;
  /**
   * Cache identity for `engine: "custom"`, e.g. `"my-model-v1"`. With an
   * id, audio is cached by id+voice+rate+text like every other engine;
   * without one, every call synthesises (no stable file to reuse).
   * Bump the id when the implementation's output changes.
   */
  customId?: string;
  /** Where synthesised audio is cached. `false` disables the cache. */
  cacheDir?: string | false;
  /** Skip synthesis when a cached file exists. Defaults to true. */
  cache?: boolean;
}

let customUncachedCounter = 0;

/** Stable cache key for a `custom` engine with an identity. */
export function customCacheKey(text: string, options: TtsOptions, rate: number): string {
  const id = options.customId;
  if (!id) return `custom-uncached-${process.pid}-${customUncachedCounter++}`;
  return createHash("sha256")
    .update(`custom:${id}:${options.voice ?? ""}:${options.reference ?? ""}:${rate}:${text}`)
    .digest("hex")
    .slice(0, 32);
}

/** Stable cache key: the same text in the same voice is the same audio. */
export function ttsCacheKey(text: string, spec: VoiceSpec, rate: number): string {
  return createHash("sha256").update(`piper:${spec.id}:${rate}:${text}`).digest("hex").slice(0, 32);
}

/**
 * Synthesises `text` to a WAV file and returns its absolute path.
 *
 * `piper` is spawned with the text on stdin; it must already be installed
 * (see {@link isPiperAvailable}).
 */
export async function synthesizeToWav(text: string, options: TtsOptions = {}): Promise<string> {
  if (options.engine === "custom") {
    if (!options.custom) {
      throw new Error(
        `engine: "custom" needs a synthesize function, e.g.\n` +
          `  tts("hello", { engine: "custom", customId: "mine-v1", custom: async ({ text, out }) => { /* write WAV to out */ } })`
      );
    }
    const rate = options.rate ?? 1;
    const cacheable = Boolean(options.customId) && options.cache !== false && options.cacheDir !== false;
    const dir = cacheable
      ? (options.cacheDir as string) ?? defaultTtsCacheDir()
      : join(defaultTtsCacheDir(), "uncached");
    const key = customCacheKey(text, options, rate);
    const out = join(dir, `${key}.wav`);
    if (cacheable && existsSync(out)) return out;
    mkdirSync(dir, { recursive: true });
    const part = `${out}.part.wav`;
    const returned = await options.custom({
      text,
      out: part,
      voice: options.voice ?? "",
      rate,
      reference: options.reference,
      referenceText: options.referenceText,
    });
    if (!existsSync(part)) {
      if (typeof returned === "string" && existsSync(returned) && returned !== part) {
        copyFileSync(returned, part);
      } else {
        throw new Error(`custom TTS wrote no file at '${part}'. The implementation must write a WAV to ctx.out.`);
      }
    }
    renameSync(part, out);
    return out;
  }
  if (options.engine === "server") {
    if (!options.serverUrl && !options.serverCommand) {
      throw new Error(
        `engine: "server" needs serverUrl or serverCommand, e.g.\n` +
          `  tts("hello", { engine: "server", serverCommand: "python tts_server.py --port {port}" })`
      );
    }
    const dir = options.cacheDir === false ? join(defaultTtsCacheDir(), "uncached") : (options.cacheDir ?? defaultTtsCacheDir());
    return synthesizeWithServer(text, options as ServerEngineOptions, dir, options.rate ?? 1);
  }
  if (options.engine === "command") {
    if (!options.command) {
      throw new Error(
        `engine: "command" needs a command template, e.g.\n` +
          `  tts("नमस्ते", { engine: "command", command: "python dhvaani-tts.py --text {text} --out {out}" })`
      );
    }
    if (options.cacheDir === false) {
      // A command engine has no other place to write; give it a scratch dir.
      const dir = join(defaultTtsCacheDir(), "uncached");
      return (await synthesizeWithCommand(text, options as CommandEngineOptions, dir, options.rate ?? 1)).path;
    }
    const dir = options.cacheDir ?? defaultTtsCacheDir();
    return (await synthesizeWithCommand(text, options as CommandEngineOptions, dir, options.rate ?? 1)).path;
  }

  const spec = resolveVoice(options.voice);
  const rate = options.rate ?? 1;
  if (!Number.isFinite(rate) || rate <= 0) {
    throw new Error(`tts rate must be a positive number (got '${rate}').`);
  }

  const cacheDir = options.cacheDir === false ? undefined : (options.cacheDir ?? defaultTtsCacheDir());
  const key = ttsCacheKey(text, spec, rate);
  if (cacheDir) {
    const cached = join(cacheDir, `${key}.wav`);
    if (options.cache !== false && existsSync(cached)) return cached;
  }

  const { model, config } = await ensureVoice(spec, { voiceDir: options.voiceDir });

  const dir = cacheDir ?? join(defaultTtsCacheDir());
  mkdirSync(dir, { recursive: true });
  const out = join(dir, `${key}.wav`);

  const args = ["-m", model, "-c", config, "-f", out];
  // piper's --length-scale is the inverse of rate: faster speech is shorter.
  if (rate !== 1) args.push("--length-scale", String(1 / rate));

  // Text goes through a file, not stdin. On Windows, piper's Python reads
  // nothing from a `spawnSync` stdin — it opens the WAV, synthesises zero
  // frames and dies with `wave.Error: # channels not specified`, leaving a
  // 0-byte file. `-i` is the path that works, on every platform.
  const inputFile = join(dir, `${key}.txt`);
  writeFileSync(inputFile, `${text}\n`, "utf-8");
  args.push("-i", inputFile);

  // Async for the same reason as command.ts: a synchronous piper spawn
  // freezes serve()'s event loop for the whole line.
  const res = await new Promise<{ status: number | null; stderr: string; error?: NodeJS.ErrnoException }>((resolvePromise) => {
    const child = spawn("piper", args, { stdio: ["ignore", "pipe", "pipe"] });
    let stderr = "";
    const timer = setTimeout(() => child.kill("SIGKILL"), 300_000);
    child.stderr?.on("data", (d) => { stderr += String(d); });
    child.stdout?.on("data", () => undefined);
    child.on("error", (error) => { clearTimeout(timer); resolvePromise({ status: null, stderr, error: error as NodeJS.ErrnoException }); });
    child.on("close", (status) => { clearTimeout(timer); resolvePromise({ status, stderr }); });
  });

  if (res.error) {
    if (res.error.code === "ENOENT") throw new Error(INSTALL_HINT);
    throw res.error;
  }
  if (res.status !== 0 || !existsSync(out) || statSync(out).size === 0) {
    // onnxruntime writes a benign PCI-bus warning to stderr on some hosts, so
    // surface stderr verbatim rather than trying to filter it.
    const detail = (res.stderr || "").trim().split("\n").slice(-3).join("\n");
    throw new Error(`piper exited with code ${res.status}.\n${detail}`);
  }

  return out;
}

export interface TtsSpec {
  /** Marker used by the composition builder and `compile()`. */
  readonly __kinoTts: true;
  text: string;
  options: TtsOptions;
}

/**
 * Declares synthesised speech as an audio source. Returns a marker object that
 * `compile()` resolves into a WAV before FFmpeg runs.
 *
 * ```ts
 * s.audio(tts("नमस्ते, welcome to Kino", { voice: "hi_IN-rohan" }));
 * ```
 */
export function tts(text: string, options: TtsOptions = {}): TtsSpec {
  if (!text.trim()) throw new Error("tts() needs non-empty text.");
  if (options.engine === "command") {
    // A command engine names its own voices; only the template can be checked.
    if (!options.command) {
      throw new Error(
        `engine: "command" needs a command template, e.g.\n` +
          `  tts("नमस्ते", { engine: "command", command: "python dhvaani-tts.py --text {text} --out {out}" })`
      );
    }
    return { __kinoTts: true, text, options };
  }
  if (options.engine === "server") {
    if (!options.serverUrl && !options.serverCommand) {
      throw new Error(
        `engine: "server" needs serverUrl or serverCommand, e.g.\n` +
          `  tts("hello", { engine: "server", serverCommand: "python tts_server.py --port {port}" })`
      );
    }
    if (options.serverUrl && options.serverCommand) {
      throw new Error(`engine: "server" takes serverUrl or serverCommand, not both.`);
    }
    return { __kinoTts: true, text, options };
  }
  if (options.engine === "custom") {
    if (!options.custom) {
      throw new Error(
        `engine: "custom" needs a synthesize function, e.g.\n` +
          `  tts("hello", { engine: "custom", customId: "mine-v1", custom: async ({ text, out }) => { /* write WAV to out */ } })`
      );
    }
    return { __kinoTts: true, text, options };
  }
  // Validate eagerly so a typo fails at build time, not render time.
  resolveVoice(options.voice);
  return { __kinoTts: true, text, options };
}

export function isTtsSpec(value: unknown): value is TtsSpec {
  return typeof value === "object" && value !== null && (value as TtsSpec).__kinoTts === true;
}

/** Human-readable summary used by `kino setup tts`. */
export function describeVoices(): string {
  return Object.values(KNOWN_VOICES)
    .map((v) => `  ${v.id.padEnd(24)} ${v.languageName} (${v.quality})`)
    .join("\n");
}

/** Copies a synthesised WAV into a staging dir so FFmpeg can read it relatively. */
export function stageTts(src: string, stagingDir: string): string {
  const name = src.slice(src.lastIndexOf("/") + 1);
  const dest = join(stagingDir, name);
  if (src !== dest) copyFileSync(src, dest);
  return name;
}

// ---------------------------------------------------------------------------
// Durations
// ---------------------------------------------------------------------------

/**
 * Seconds of audio in a PCM WAV file, read from the `fmt ` and `data` chunks.
 *
 * Piper always writes 16-bit mono PCM, but the header is parsed rather than
 * assumed: `byteRate` is the one field that turns a byte count into a length,
 * and it is correct for any format. Returns `undefined` for anything that is
 * not a readable RIFF/WAVE file rather than throwing — a caller that needs the
 * duration can decide what to do about it.
 */
export function wavDuration(file: string): number | undefined {
  const buf = readFileSync(file);
  if (buf.length < 44 || buf.toString("ascii", 0, 4) !== "RIFF" || buf.toString("ascii", 8, 12) !== "WAVE") {
    return undefined;
  }

  let offset = 12;
  let byteRate: number | undefined;
  while (offset + 8 <= buf.length) {
    const id = buf.toString("ascii", offset, offset + 4);
    const size = buf.readUInt32LE(offset + 4);
    const body = offset + 8;
    if (id === "fmt " && body + 16 <= buf.length) {
      byteRate = buf.readUInt32LE(body + 8);
    } else if (id === "data") {
      if (!byteRate) return undefined;
      // A truncated file (a killed piper) reports a size past EOF; clamp to
      // what is actually on disk.
      const available = Math.min(size, buf.length - body);
      return available / byteRate;
    }
    // Chunks are word-aligned: an odd size is followed by one pad byte.
    offset = body + size + (size % 2);
  }
  return undefined;
}

/**
 * A synthesised line of speech, measured.
 *
 * Created with {@link voice}. Because synthesis is a subprocess, the duration
 * can only be known asynchronously — `await` the factory, then use
 * `seconds` anywhere a number is accepted.
 */
export interface Voice {
  /** Marker used by the builder and `compile()`. */
  readonly __kinoVoice: true;
  /** What Piper will say. */
  readonly text: string;
  /** Voice and rate used. */
  readonly options: TtsOptions;
  /** The synthesised WAV, already on disk (and cached). */
  readonly path: string;
  /** Audio length in seconds, from the WAV header. */
  readonly seconds: number;
  /** The `tts()` spec this voice wraps, for `s.say()` / `audio()`. */
  readonly spec: TtsSpec;
}

/**
 * Synthesises `text` now and returns it as a measured {@link Voice}.
 *
 * Unlike `tts()`, which defers synthesis to render time, this resolves
 * immediately so the duration is available while building:
 *
 * ```ts
 * const line = await voice("Where the mind is without fear", { voice: "en_US-lessac-medium" });
 *
 * comp.scene({ duration: line.seconds + 0.5 }, (s) =>
 *   s.text("Where the mind is\nwithout fear").say(line)
 * );
 * ```
 *
 * The audio is cached globally by text + voice + rate, so a second call — or a
 * render — is a file read, not a subprocess.
 */
export async function voice(text: string, options: TtsOptions = {}): Promise<Voice> {
  const spec = tts(text, options);
  const path = await synthesizeToWav(spec.text, spec.options);
  const seconds = wavDuration(path);
  if (seconds === undefined) {
    throw new Error(`Could not read the duration of synthesised audio at ${path}. Is it a valid WAV?`);
  }
  return { __kinoVoice: true, text: spec.text, options: spec.options, path, seconds, spec };
}

export function isVoice(value: unknown): value is Voice {
  return typeof value === "object" && value !== null && (value as Voice).__kinoVoice === true;
}

/** @internal Exposed for tests. */
export const voiceUrlForTests = voiceUrl;

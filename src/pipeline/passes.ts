/**
 * Post-render passes: extra FFmpeg runs applied to a finished video.
 *
 * A pass never re-encodes the picture. Video is stream-copied (`-c:v copy`) and
 * only the audio is filtered, so a pass costs seconds rather than minutes. That
 * is what makes it safe to leave switched on for every render.
 *
 * ```ts
 * await render(comp, {
 *   output: "out.mp4",
 *   passes: [{ type: "loudnorm", i: -16, tp: -1.5, lra: 11 }],
 * });
 * ```
 *
 * ## Why `loudnorm` is two passes
 *
 * EBU R128 normalisation needs the programme's measured loudness before it can
 * apply a correction. A single-pass `loudnorm` guesses from the first second or
 * so and drifts — which is exactly how a clip shipped at −32.8 LUFS, and how a
 * 1080 render ended up ramping from −36 dB to −14 dB while its integrated
 * loudness still looked fine. So `loudnorm` here measures the file first
 * (`-f null`), then applies with the measured values. The measure run decodes
 * audio only and produces no output, so it is cheap.
 *
 * ## Order
 *
 * Passes run in the order given, each reading the previous pass's output.
 * `[{ type: "loudnorm" }, { type: "audioFilter", filter: "alimiter=limit=0.9" }]`
 * normalises, then limits what normalisation pushed up.
 */

import { atempoChain, setptsExpr } from "./speed.js";

/** Loudness normalisation, EBU R128 / ITU-R BS.1770. */
export interface LoudnormPass {
  type: "loudnorm";
  /** Target integrated loudness in LUFS. Default -16 (podcast/YouTube). */
  i?: number;
  /** True peak ceiling in dBTP. Default -1.5. */
  tp?: number;
  /** Loudness range target. Default 11. */
  lra?: number;
  /** Measured-to-target ratio ceiling. Default 20. */
  offset?: number;
  /** Sample rate the audio is resampled to. Default 48000. */
  ar?: number;
}

/**
 * Retimes the finished file. **The only pass that re-encodes the picture.**
 *
 * Every other pass stream-copies video; changing speed requires re-encoding,
 * so this one costs what a render costs. Use it for a second pass over a
 * finished render, not as a way to change one element's rate — a layer's
 * `speed` is free because it happens inside the normal encode.
 */
export interface SpeedPass {
  type: "speed";
  /** Playback rate. `2` plays twice as fast and halves the duration. */
  factor: number;
}

/** An arbitrary audio-only FFmpeg filter chain. Video is stream-copied. */
export interface AudioFilterPass {
  type: "audioFilter";
  /** An FFmpeg audio filter graph, e.g. `"alimiter=limit=0.9"`. */
  filter: string;
  /** Optional output sample rate. */
  ar?: number;
}

/**
 * Arbitrary FFmpeg arguments. The escape hatch.
 *
 * Kino puts the input first and the output last, so `args` is everything in
 * between. Pass `-c:v copy` yourself if the picture must not be re-encoded.
 *
 * This exists because a pass that cannot be expressed as `loudnorm` or an audio
 * filter should not require a kino release. It is also the honest answer for
 * anything kino does not model.
 */
export interface RawPass {
  type: "raw";
  /** FFmpeg arguments between the input and the output. */
  args: string[];
}

export type Pass = LoudnormPass | AudioFilterPass | RawPass | SpeedPass;

/** A measured loudness summary, parsed from `loudnorm`'s JSON print. */
export interface LoudnessMeasurement {
  input_i: string;
  input_tp: string;
  input_lra: string;
  input_thresh: string;
  target_offset: string;
}

/**
 * Parses the JSON block `loudnorm` prints to stderr in its first pass.
 *
 * FFmpeg prints a human-readable summary followed by a JSON object. It is not
 * on its own line reliably, so the object is located by its first brace and
 * parsed from there.
 */
export function parseLoudnormJson(stderr: string): LoudnessMeasurement | undefined {
  const start = stderr.lastIndexOf("{");
  if (start === -1) return undefined;
  const end = stderr.indexOf("}", start);
  if (end === -1) return undefined;
  try {
    const parsed = JSON.parse(stderr.slice(start, end + 1));
    // A first-pass summary always carries these; anything else is a different
    // JSON blob (an error object, for instance) and must not be mistaken for it.
    if (typeof parsed.input_i !== "string") return undefined;
    return parsed as LoudnessMeasurement;
  } catch {
    return undefined;
  }
}

/** Arguments for the measure run of a `loudnorm` pass. */
export function loudnormMeasureArgs(input: string, pass: LoudnormPass): string[] {
  return [
    "-hide_banner",
    "-nostats",
    "-i",
    input,
    "-af",
    `loudnorm=I=${pass.i ?? -16}:TP=${pass.tp ?? -1.5}:LRA=${pass.lra ?? 11}:print_format=json`,
    "-f",
    "null",
    "-",
  ];
}

/** Arguments for the apply run of a `loudnorm` pass, given a measurement. */
export function loudnormApplyArgs(input: string, output: string, pass: LoudnormPass, m: LoudnessMeasurement): string[] {
  // Linear mode applies a single gain, which is the cleanest result when the
  // programme's loudness range is narrow. It CANNOT reach the target when it is
  // wide: the gain needed would push the true peak over `TP`, so loudnorm caps
  // itself and reports success anyway. Measured on the Henshin cut (LRA 18.4 LU,
  // peaks at -0.49 dBTP): `linear=true` landed at -19.3 LUFS for a -14 target.
  //
  // ## Dynamic mode must NOT be given the `measured_*` values
  //
  // Feeding pre-measured stats switches loudnorm to a prediction: it reports the
  // output it *expects* (`output_i: -14.94`) and the file then measures -19.4.
  // The prediction is only valid for the linear path. Dynamic mode measures the
  // programme itself as it runs and hits the target. Verified on the same cut:
  // with `measured_*` -> -19.4 LUFS, without -> -14.9 LUFS.
  const range = Number(m.input_lra);
  const lraTarget = pass.lra ?? 11;
  const linear = Number.isFinite(range) ? range <= lraTarget : false;
  const measured = linear
    ? `:measured_I=${m.input_i}:measured_TP=${m.input_tp}:measured_LRA=${m.input_lra}` +
      `:measured_thresh=${m.input_thresh}:offset=${m.target_offset}`
    : "";
  const filter =
    `loudnorm=I=${pass.i ?? -16}:TP=${pass.tp ?? -1.5}:LRA=${lraTarget}` +
    `${measured}:linear=${linear ? "true" : "false"}:print_format=summary`;
  return [
    "-hide_banner",
    "-y",
    "-i",
    input,
    "-map",
    "0:v:0",
    "-map",
    "0:a:0",
    "-c:v",
    "copy",
    "-af",
    filter,
    "-ar",
    String(pass.ar ?? 48000),
    "-c:a",
    "aac",
    "-b:a",
    "192k",
    "-movflags",
    "+faststart",
    output,
  ];
}

/** Arguments for an audio-only filter pass. Video is stream-copied. */
export function audioFilterArgs(input: string, output: string, pass: AudioFilterPass): string[] {
  const args = [
    "-hide_banner",
    "-y",
    "-i",
    input,
    "-map",
    "0:v:0",
    "-map",
    "0:a:0",
    "-c:v",
    "copy",
    "-af",
    pass.filter,
  ];
  if (pass.ar) args.push("-ar", String(pass.ar));
  args.push("-c:a", "aac", "-b:a", "192k", "-movflags", "+faststart", output);
  return args;
}

/**
 * Arguments for a raw pass.
 *
 * `-hide_banner` and the input come first; the caller's args follow verbatim;
 * the output is last. `-y` is added because kino's temp output already exists
 * as a placeholder on some platforms.
 */
export function rawPassArgs(input: string, output: string, pass: RawPass): string[] {
  return ["-hide_banner", "-y", "-i", input, ...pass.args, output];
}

/**
 * Arguments for a speed pass.
 *
 * This is the one pass that cannot stream-copy the picture: `setpts` rewrites
 * timestamps, so the video must be re-encoded. The audio is retimed with the
 * same factor, or the result desyncs.
 */
export function speedPassArgs(input: string, output: string, pass: SpeedPass): string[] {
  const pts = setptsExpr(pass.factor);
  const atempo = atempoChain(pass.factor);
  const af = atempo.length > 0 ? atempo.join(",") : "anull";
  return [
    "-hide_banner",
    "-y",
    "-i",
    input,
    "-map",
    "0:v:0",
    "-map",
    "0:a:0",
    // `setpts` is the filter; the bare expression is not one. Without the
    // wrapper ffmpeg fails with "No such filter: PTS/1.25".
    ...(pts ? ["-filter:v", `setpts=${pts}`] : []),
    "-filter:a",
    af,
    "-c:v",
    "libx264",
    "-preset",
    "veryfast",
    "-crf",
    "18",
    "-c:a",
    "aac",
    "-b:a",
    "192k",
    "-movflags",
    "+faststart",
    output,
  ];
}

/**
 * Whether a pass produces a file at all.
 *
 * A raw pass is opaque, so it is assumed to write `output`. Nothing here can
 * verify that; the caller checks the file exists afterwards.
 */
export function describePass(pass: Pass): string {
  switch (pass.type) {
    case "loudnorm":
      return `loudnorm to ${pass.i ?? -16} LUFS (two-pass)`;
    case "audioFilter":
      return `audio filter '${pass.filter}'`;
    case "raw":
      return `raw ffmpeg args (${pass.args.length})`;
    case "speed":
      return `speed ${pass.factor}x (re-encodes video)`;
  }
}

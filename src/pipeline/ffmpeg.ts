import { existsSync } from "node:fs";
import { resolve } from "node:path";
import { spawn } from "node:child_process";
import { getFFmpegBinaryPath } from "../encoder/index.js";

/**
 * Low-level FFmpeg mode: run arbitrary FFmpeg arguments through kino.
 *
 * ```ts
 * await ffmpeg({ input: "in.mp4", output: "out.mp4", args: ["-c:v", "libx264", "-crf", "18"] });
 * ```
 *
 * ## What this is for
 *
 * Everything kino does not model. A filter chain you want to try before it
 * becomes an API, a container remux, a stream extraction, a probe with
 * `-f null`. The alternative today is spawning FFmpeg yourself and
 * re-discovering the binary path, the Windows command-line limit, and the
 * stderr-on-failure convention that `render()` already solves.
 *
 * It uses the **same FFmpeg binary** as `render()` — the bundled,
 * drawtext-enabled build — so a command that works here works in a composition.
 *
 * ## What it is not
 *
 * It does not touch a composition. It does not compile, validate, or cache.
 * It is a spawn with kino's conventions attached. If you find yourself reaching
 * for it on every render, that is a signal the feature belongs in `passes`.
 */

export interface FfmpegOptions {
  /** Input path. Omit for commands that generate their own input (`-f lavfi`). */
  input?: string;
  /** Output path. */
  output?: string;
  /** Arguments between the input and the output. */
  args: string[];
  /** Override the FFmpeg binary. Defaults to kino's bundled build. */
  ffmpegPath?: string;
  /** Stream FFmpeg's output to the console. */
  verbose?: boolean;
  /**
   * Return the command instead of running it.
   *
   * Useful for a long filtergraph: it is the same string a `--dry-run` prints,
   * so it can be pasted into a shell and edited.
   */
  dryRun?: boolean;
}

export interface FfmpegResult {
  /** The output path, when one was given. */
  output?: string;
  /** The full argument list, in the order it was passed to FFmpeg. */
  command: string[];
  /** FFmpeg's stderr, which is where it reports everything. */
  stderr: string;
}

/**
 * Builds the argument list without running anything.
 *
 * Order is fixed: `-hide_banner`, `-y`, input, caller args, output. `-y`
 * because a low-level run is usually re-run while iterating and stopping on a
 * prompt makes that impossible.
 */
export function buildFfmpegArgs(options: FfmpegOptions): string[] {
  const args = ["-hide_banner", "-y"];
  if (options.input) args.push("-i", options.input);
  args.push(...options.args);
  if (options.output) args.push(options.output);
  return args;
}

/** Runs FFmpeg with the given arguments through kino's binary. */
export async function ffmpeg(options: FfmpegOptions): Promise<FfmpegResult> {
  const bin = getFFmpegBinaryPath(options.ffmpegPath);
  const args = buildFfmpegArgs(options);

  if (options.dryRun) {
    return { output: options.output, command: args, stderr: "" };
  }

  const stderr = await new Promise<string>((resolveStderr, reject) => {
    const proc = spawn(bin, args, { stdio: ["ignore", "pipe", "pipe"] });
    let collected = "";
    proc.stderr?.on("data", (c) => {
      collected += c.toString();
      if (options.verbose) process.stderr.write(c);
    });
    proc.stdout?.on("data", (c) => {
      if (options.verbose) process.stdout.write(c);
    });
    proc.on("error", (err) =>
      reject(new Error(`Failed to start FFmpeg (${bin}). Error: ${err.message}`))
    );
    proc.on("close", (code) => {
      if (code === 0) return resolveStderr(collected);
      reject(new Error(`FFmpeg exited with code ${code}.\n${collected}`));
    });
  });

  if (options.output && !existsSync(resolve(options.output))) {
    throw new Error(
      `FFmpeg exited 0 but wrote no file at ${options.output}. ` +
        `A command that only measures (e.g. -f null -) has no output; omit \`output\` for those.`
    );
  }

  return { output: options.output, command: args, stderr };
}

import { spawn } from "node:child_process";
import { copyFileSync, existsSync, mkdirSync, rmSync } from "node:fs";
import { dirname, join } from "node:path";
import { tmpdir } from "node:os";
import {
  audioFilterArgs,
  describePass,
  loudnormApplyArgs,
  loudnormMeasureArgs,
  parseLoudnormJson,
  rawPassArgs,
  speedPassArgs,
  type LoudnessMeasurement,
  type Pass,
} from "./passes.js";

/** Runs ffmpeg and resolves with its stderr. Rejects on a non-zero exit. */
function runCapture(ffmpegBin: string, args: string[], verbose?: boolean): Promise<string> {
  return new Promise((resolve, reject) => {
    const proc = spawn(ffmpegBin, args, { stdio: ["ignore", "pipe", "pipe"] });
    let stderr = "";
    let stdout = "";
    proc.stderr?.on("data", (c) => {
      stderr += c.toString();
      if (verbose) process.stderr.write(c);
    });
    proc.stdout?.on("data", (c) => {
      stdout += c.toString();
    });
    proc.on("error", (err) =>
      reject(new Error(`Failed to start FFmpeg process (${ffmpegBin}). Error: ${err.message}`))
    );
    proc.on("close", (code) => {
      if (code === 0) return resolve(`${stdout}\n${stderr}`);
      reject(new Error(`FFmpeg exited with code ${code} during a render pass.\n${stderr}`));
    });
  });
}

export interface ApplyPassesOptions {
  ffmpegBin: string;
  verbose?: boolean;
  /** Where intermediate files go. Defaults to a temp dir beside the output. */
  scratch?: string;
}

export interface ApplyPassesResult {
  /** Files written, in order. The last one is the final output. */
  outputs: string[];
  /** What was measured for each loudnorm pass, keyed by pass index. */
  measurements: Record<number, LoudnessMeasurement>;
}

/**
 * Applies post-render passes in order, each reading the previous output.
 *
 * The caller's output file is never overwritten until the last pass succeeds:
 * every pass writes to a scratch path and the final result is moved into place.
 * A failed pass therefore leaves the original render intact rather than a
 * half-processed file — the failure mode that has cost this project a render
 * before.
 *
 * When `passes` is empty this is a no-op and the caller's file is untouched.
 */
export async function applyPasses(
  input: string,
  output: string,
  passes: Pass[],
  options: ApplyPassesOptions
): Promise<ApplyPassesResult> {
  if (passes.length === 0) return { outputs: [output], measurements: {} };

  const scratch = options.scratch ?? join(dirname(output), ".kino-passes");
  mkdirSync(scratch, { recursive: true });

  const measurements: Record<number, LoudnessMeasurement> = {};
  let current = input;
  const written: string[] = [];

  try {
    for (let i = 0; i < passes.length; i++) {
      const pass = passes[i];
      const isLast = i === passes.length - 1;
      // The last pass writes straight to the caller's output; earlier ones go
      // to scratch so a later failure cannot leave a partial file in place.
      const target = isLast ? output : join(scratch, `pass-${i}.mp4`);

      if (options.verbose) {
        console.log(`[kino] pass ${i + 1}/${passes.length}: ${describePass(pass)}`);
      }

      if (pass.type === "loudnorm") {
        // Measure first: a single-pass loudnorm drifts, which is how a clip
        // shipped 19 dB quiet while reporting a plausible duration.
        const measured = await runCapture(
          options.ffmpegBin,
          loudnormMeasureArgs(current, pass),
          options.verbose
        );
        const m = parseLoudnormJson(measured);
        if (!m) {
          throw new Error(
            `loudnorm pass ${i + 1}: could not read the loudness measurement from FFmpeg's output. ` +
              `The input may have no audio stream.`
          );
        }
        measurements[i] = m;
        await runCapture(options.ffmpegBin, loudnormApplyArgs(current, target, pass, m), options.verbose);

        // Verify rather than assume. A loudnorm run exits 0 whether or not it
        // reached the target, so a pass that capped itself (see the `linear`
        // note in passes.ts) looks exactly like one that worked. Re-measure the
        // result and warn loudly when it missed - this is how a render shipped
        // at -32 LUFS with `passesApplied: 1`.
        const after = parseLoudnormJson(
          await runCapture(options.ffmpegBin, loudnormMeasureArgs(target, pass), options.verbose)
        );
        if (after) {
          const want = pass.i ?? -16;
          const got = Number(after.input_i);
          const miss = Number.isFinite(got) ? Math.abs(got - want) : 0;
          if (miss > 1.5) {
            console.warn(
              `[kino] loudnorm pass ${i + 1} missed its target: wanted ${want} LUFS, got ${got} LUFS ` +
                `(off by ${miss.toFixed(1)} LU). The file is quieter or louder than asked.`
            );
          } else if (options.verbose) {
            console.log(`[kino] loudnorm pass ${i + 1}: ${got} LUFS (target ${want})`);
          }
        }
      } else if (pass.type === "audioFilter") {
        await runCapture(options.ffmpegBin, audioFilterArgs(current, target, pass), options.verbose);
      } else if (pass.type === "speed") {
        // The only pass that re-encodes. Say so, because every other pass is
        // cheap enough to leave switched on.
        if (options.verbose) {
          console.log(`[kino] speed pass re-encodes the picture (${pass.factor}x)`);
        }
        await runCapture(options.ffmpegBin, speedPassArgs(current, target, pass), options.verbose);
      } else {
        await runCapture(options.ffmpegBin, rawPassArgs(current, target, pass), options.verbose);
        if (!existsSync(target)) {
          throw new Error(
            `raw pass ${i + 1} did not write ${target}. A raw pass must produce its output file.`
          );
        }
      }

      written.push(target);
      // Only intermediate files need cleaning up; the caller's output does not.
      if (current !== input && current.startsWith(scratch)) {
        rmSync(current, { force: true });
      }
      current = target;
    }

    // A single pass writes straight to `output`, so there is nothing to move.
    if (passes.length > 1) {
      copyFileSync(written[written.length - 1], output);
    }

    return { outputs: written, measurements };
  } finally {
    rmSync(scratch, { recursive: true, force: true });
  }
}

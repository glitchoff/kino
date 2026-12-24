#!/usr/bin/env node
// Resolves and verifies the ffmpeg binary kino will use.
//
// Text is drawn by the frames engine (skia-canvas), so there is no longer a
// bundled drawtext-enabled Linux build to download: ffmpeg is only needed
// for decoding/encoding/muxing (and the ffmpeg filtergraph engine, whose
// text elements still want drawtext — that path errors clearly if the
// resolved binary lacks it).
//
// Resolution order (mirrors getFFmpegBinaryPath in src/encoder/probe.ts):
//   1. FFMPEG_PATH environment variable
//   2. ffmpeg-static, imported from node_modules (installed with kino)
//   3. system ffmpeg on PATH
//
// Modes:
//   (no args)     user-facing setup; prints progress + result to stdout
//   --print-path  prints ONLY the resolved ffmpeg binary path to stdout

import { existsSync } from "node:fs";
import { spawnSync } from "node:child_process";
import ffmpegStatic from "ffmpeg-static";

const printPath = process.argv.includes("--print-path");

function resolveBinary() {
  if (process.env.FFMPEG_PATH) return process.env.FFMPEG_PATH;
  if (typeof ffmpegStatic === "string" && existsSync(ffmpegStatic)) return ffmpegStatic;
  return "ffmpeg";
}

const binary = resolveBinary();

if (printPath) {
  process.stdout.write(binary);
} else {
  const probe = spawnSync(binary, ["-version"], { encoding: "utf8" });
  if (probe.error || probe.status !== 0) {
    console.error(`[kino] ffmpeg not runnable at ${binary}.`);
    console.error("[kino] Reinstall dependencies (ffmpeg-static ships with kino), install ffmpeg on PATH, or set FFMPEG_PATH.");
    process.exit(1);
  }
  const source =
    process.env.FFMPEG_PATH ? "FFMPEG_PATH"
    : binary === ffmpegStatic ? "ffmpeg-static (node_modules)"
    : "system PATH";
  console.log(`[kino] ffmpeg: using ${source} (${binary})`);
  console.log(`[kino] ${probe.stdout.split("\n")[0]}`);
}

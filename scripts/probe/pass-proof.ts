// Proves the pass system on a real file: a deliberately quiet clip is
// normalised, then measured before and after. Run with tsx.
import { ffmpeg, applyPasses, getFFmpegBinaryPath } from "../../dist/index.js";
import { execFileSync, spawnSync } from "node:child_process";

const dir = "C:/Users/Abhay/AppData/Local/Temp/opencode/kino-pass-test";
const quiet = `${dir}/quiet.mp4`;
const loud = `${dir}/loud.mp4`;
const bin = getFFmpegBinaryPath();

function integratedLufs(file: string): number {
  // ebur128 prints a summary block on stderr; the final "I:" line is the
  // integrated loudness. spawnSync captures it without throwing on exit 0.
  const res = spawnSync(bin, ["-hide_banner", "-nostats", "-i", file, "-af", "ebur128", "-f", "null", "-"], {
    encoding: "utf8",
  });
  const text = `${res.stderr ?? ""}\n${res.stdout ?? ""}`;
  const matches = [...text.matchAll(/I:\s+(-?\d+\.\d+)\s+LUFS/g)];
  return matches.length ? Number(matches[matches.length - 1][1]) : NaN;
}

async function main() {
  // A quiet tone at roughly -33 LUFS, which is the level clip 003 shipped at.
  await ffmpeg({
    output: quiet,
    args: [
      "-f", "lavfi", "-i", "sine=frequency=440:duration=6:sample_rate=48000",
      "-f", "lavfi", "-i", "color=c=black:s=320x180:d=6:r=30",
      "-af", "volume=-26dB",
      "-c:v", "libx264", "-pix_fmt", "yuv420p", "-c:a", "aac", "-shortest",
    ],
  });

  const before = integratedLufs(quiet);
  console.log(`before: ${before} LUFS`);

  const result = await applyPasses(quiet, loud, [{ type: "loudnorm", i: -16, tp: -1.5 }], {
    ffmpegBin: bin,
    verbose: true,
  });

  const after = integratedLufs(loud);
  console.log(`after:  ${after} LUFS`);
  console.log(`measurements: ${JSON.stringify(result.measurements)}`);

  const delta = Math.abs(after - -16);
  console.log(`target -16, measured ${after}, off by ${delta.toFixed(2)} LU`);
  console.log(delta <= 1.5 ? "PASS" : "FAIL");
}

main().catch((e) => {
  console.error("FAILED:", e.message);
  process.exit(1);
});

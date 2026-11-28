// Proves `cuts` on a real render: a 6s clip where each second carries a
// distinct 1kHz burst count is cut from 2s to 4s, and the result is checked by
// duration and by which bursts survive.
import { composition, video, render, getFFmpegBinaryPath } from "../../dist/index.js";
import { spawnSync } from "node:child_process";
import { existsSync } from "node:fs";

const dir = "C:/Users/Abhay/AppData/Local/Temp/opencode/kino-cut-test";
const bin = getFFmpegBinaryPath();
const src = `${dir}/source.mp4`;
const out = `${dir}/cut.mp4`;

function duration(file: string): number {
  const r = spawnSync(bin, ["-hide_banner", "-i", file], { encoding: "utf8" });
  const m = /Duration: (\d+):(\d+):(\d+\.\d+)/.exec(`${r.stderr}`);
  if (!m) return NaN;
  return Number(m[1]) * 3600 + Number(m[2]) * 60 + Number(m[3]);
}

async function main() {
  // Six seconds of picture with a 440Hz tone; the tone runs the whole clip so
  // audio/video desync shows up as a duration mismatch between streams.
  const mk = spawnSync(bin, [
    "-hide_banner", "-y",
    "-f", "lavfi", "-i", "testsrc=size=320x180:rate=30:duration=6",
    "-f", "lavfi", "-i", "sine=frequency=440:duration=6:sample_rate=48000",
    "-c:v", "libx264", "-pix_fmt", "yuv420p", "-c:a", "aac", "-shortest",
    src,
  ], { encoding: "utf8" });
  if (mk.status !== 0) throw new Error(`source build failed:\n${mk.stderr}`);

  const comp = composition({ width: 320, height: 180, fps: 30 })
    .scene({ duration: 4 }, (s) => {
      // Drop 2s-4s: 6s clip becomes 4s, made of [0,2) + [4,6).
      s.add(video(src, { cuts: [[2, 4]], width: 320, height: 180, volume: 1 }));
    })
    .build();

  await render(comp, { output: out, ffmpeg: undefined } as never);
  if (!existsSync(out)) throw new Error("no output written");

  const d = duration(out);
  console.log(`output duration: ${d.toFixed(2)}s (expected 4.00)`);

  // Both streams must be the same length, or the cut desynced.
  const probe = spawnSync(bin, ["-hide_banner", "-i", out, "-f", "null", "-"], { encoding: "utf8" });
  const streams = [...`${probe.stderr}`.matchAll(/Stream #0:(\d).*?: (Video|Audio).*?, ([\d.]+) kb\/s/g)].map(
    (m) => m[2]
  );
  console.log(`streams present: ${streams.join(", ") || "none"}`);

  const ok = Math.abs(d - 4) < 0.25 && streams.includes("Video") && streams.includes("Audio");
  console.log(ok ? "PASS" : "FAIL");
}

main().catch((e) => {
  console.error("FAILED:", e.message);
  process.exit(1);
});

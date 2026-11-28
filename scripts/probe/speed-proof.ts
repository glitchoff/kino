// Proves `speed` on a real render: a 6s clip played at 2x must occupy 3s, and
// a 440Hz tone must still be 440Hz (time stretching, not resampling).
import { composition, video, render, getFFmpegBinaryPath } from "../../dist/index.js";
import { spawnSync } from "node:child_process";
import { existsSync } from "node:fs";

const dir = "C:/Users/Abhay/AppData/Local/Temp/opencode/kino-speed-test";
const bin = getFFmpegBinaryPath();
const src = `${dir}/source.mp4`;
const out = `${dir}/fast.mp4`;

function duration(file: string): number {
  const r = spawnSync(bin, ["-hide_banner", "-i", file], { encoding: "utf8" });
  const m = /Duration: (\d+):(\d+):(\d+\.\d+)/.exec(`${r.stderr}`);
  if (!m) return NaN;
  return Number(m[1]) * 3600 + Number(m[2]) * 60 + Number(m[3]);
}

/** Dominant frequency of the audio, via ffmpeg's astats-ish FFT probe. */
function dominantHz(file: string): number {
  // `aspectralstats` is not always present; `showspectrumpic` is awkward to
  // parse. A zero-crossing count is enough to tell 440 from 880.
  const r = spawnSync(bin, ["-hide_banner", "-i", file, "-af", "highpass=f=100,lowpass=f=2000,astats=metadata=1", "-f", "null", "-"], {
    encoding: "utf8",
  });
  const m = /Zero crossings rate:\s*([\d.]+)/.exec(`${r.stderr}`);
  // Zero-crossing rate (per sample-ish unit) scales with frequency.
  return m ? Number(m[1]) : NaN;
}

async function main() {
  const mk = spawnSync(bin, [
    "-hide_banner", "-y",
    "-f", "lavfi", "-i", "testsrc=size=320x180:rate=30:duration=6",
    "-f", "lavfi", "-i", "sine=frequency=440:duration=6:sample_rate=48000",
    "-c:v", "libx264", "-pix_fmt", "yuv420p", "-c:a", "aac", "-shortest",
    src,
  ], { encoding: "utf8" });
  if (mk.status !== 0) throw new Error(`source build failed:\n${mk.stderr}`);

  const srcHz = dominantHz(src);

  const comp = composition({ width: 320, height: 180, fps: 30 })
    .scene({ duration: 3 }, (s) => {
      s.add(video(src, { speed: 2, width: 320, height: 180, volume: 1 }));
    })
    .build();

  await render(comp, { output: out } as never);
  if (!existsSync(out)) throw new Error("no output written");

  const d = duration(out);
  const hz = dominantHz(out);

  console.log(`source: 6.00s, zero-crossing ${srcHz}`);
  console.log(`output: ${d.toFixed(2)}s (expected 3.00), zero-crossing ${hz}`);

  // Pitch preserved means the crossing rate is essentially unchanged. A
  // resampling speed-up would double it.
  const pitchRatio = hz / srcHz;
  console.log(`pitch ratio: ${pitchRatio.toFixed(3)} (1.000 = pitch preserved)`);

  const ok = Math.abs(d - 3) < 0.2 && Math.abs(pitchRatio - 1) < 0.1;
  console.log(ok ? "PASS" : "FAIL");
}

main().catch((e) => {
  console.error("FAILED:", e.message);
  process.exit(1);
});

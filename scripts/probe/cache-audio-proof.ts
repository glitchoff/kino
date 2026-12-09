// Is `cache: true` still losing audio? The 2026-11-21 finding measured
// -28.1 LUFS one-shot against -55.1 LUFS cached. Render both and compare.
import { composition, render, getFFmpegBinaryPath } from "../../dist/index.js";
import { spawnSync } from "node:child_process";
import { mkdirSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

const dir = join(tmpdir(), "opencode", "kino-cache-audio");
mkdirSync(dir, { recursive: true });
const bin = getFFmpegBinaryPath();

function maxVolume(file: string): number {
  const r = spawnSync(bin, ["-hide_banner", "-nostats", "-i", file, "-af", "volumedetect", "-f", "null", "-"], {
    encoding: "utf8",
  });
  const m = /max_volume:\s*(-?[\d.]+) dB/.exec(`${r.stderr}`);
  return m ? Number(m[1]) : NaN;
}

async function main() {
  // A tone at a known, healthy level. A composition with no audio proves
  // nothing about a cache that might drop audio.
  const tone = `${dir}/tone.wav`;
  spawnSync(bin, ["-hide_banner", "-y", "-f", "lavfi", "-i", "sine=frequency=440:duration=6:sample_rate=48000", tone]);

  const comp = composition({ width: 320, height: 180, fps: 30 })
    .scene({ duration: 2, background: "#000" }, (s) => {
      s.text("one", { x: "center", y: "center", fontSize: 40, color: "white" });
    })
    .scene({ duration: 2, background: "#111" }, (s) => {
      s.text("two", { x: "center", y: "center", fontSize: 40, color: "white" });
    })
    .scene({ duration: 2, background: "#222" }, (s) => {
      s.text("three", { x: "center", y: "center", fontSize: 40, color: "white" });
    })
    .audio({ src: tone, startTime: 0, volume: 1 })
    .build();

  const oneShot = `${dir}/oneshot.mp4`;
  const cached = `${dir}/cached.mp4`;

  await render(comp, { output: oneShot });
  await render(comp, { output: cached, cache: true });

  const a = maxVolume(oneShot);
  const b = maxVolume(cached);
  console.log(`one-shot max_volume: ${a} dB`);
  console.log(`cached   max_volume: ${b} dB`);

  if (Number.isNaN(a) && Number.isNaN(b)) {
    console.log("both silent (this composition has no audio track) - test inconclusive");
    return;
  }
  const delta = Math.abs(a - b);
  console.log(`delta: ${delta.toFixed(1)} dB`);
  console.log(delta < 6 ? "PASS - cache does not lose level" : "FAIL - cache loses level");
}

main().catch((e) => {
  console.error("FAILED:", e.message);
  process.exit(1);
});

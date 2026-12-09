// Does `cache: true` lose audio through the API? The 2026-11-21 finding
// measured -28.1 LUFS one-shot against -55.1 LUFS cached. This renders the
// same composition both ways and compares the audio streams themselves.
import { composition, render, getFFmpegBinaryPath } from "../../dist/index.js";
import { spawnSync } from "node:child_process";
import { statSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

const dir = join(tmpdir(), "opencode", "kino-cache-audio");
const bin = getFFmpegBinaryPath();

interface Probe {
  hasAudio: boolean;
  duration: string;
  maxVolume: number;
  bytes: number;
}

function probe(file: string): Probe {
  const i = spawnSync(bin, ["-hide_banner", "-i", file], { encoding: "utf8" });
  const info = `${i.stderr}`;
  const v = spawnSync(bin, ["-hide_banner", "-nostats", "-i", file, "-af", "volumedetect", "-f", "null", "-"], {
    encoding: "utf8",
  });
  const m = /max_volume:\s*(-?[\d.]+) dB/.exec(`${v.stderr}`);
  return {
    hasAudio: /Stream.*: Audio/.test(info),
    duration: /Duration: ([\d:.]+)/.exec(info)?.[1] ?? "?",
    maxVolume: m ? Number(m[1]) : NaN,
    bytes: statSync(file).size,
  };
}

async function main() {
  const tone = `${dir}/tone.wav`;
  spawnSync(bin, ["-hide_banner", "-y", "-f", "lavfi", "-i", "sine=frequency=440:duration=6:sample_rate=48000", tone]);

  const comp = composition({ width: 320, height: 180, fps: 30 })
    .scene({ duration: 2, background: "#000" }, (s) => s.text("one", { x: "center", y: "center", fontSize: 40, color: "white" }))
    .scene({ duration: 2, background: "#111" }, (s) => s.text("two", { x: "center", y: "center", fontSize: 40, color: "white" }))
    .scene({ duration: 2, background: "#222" }, (s) => s.text("three", { x: "center", y: "center", fontSize: 40, color: "white" }))
    .audio({ src: tone, startTime: 0, volume: 1 })
    .build();

  const oneShot = `${dir}/api-oneshot.mp4`;
  const cached = `${dir}/api-cached.mp4`;

  await render(comp, { output: oneShot });
  await render(comp, { output: cached, cache: true });

  const a = probe(oneShot);
  const b = probe(cached);

  for (const [name, p] of [["one-shot", a], ["cached  ", b]] as const) {
    console.log(
      `${name}: duration=${p.duration} audio=${p.hasAudio} max=${p.maxVolume} dB ${(p.bytes / 1024).toFixed(1)} KB`
    );
  }

  if (!a.hasAudio) {
    console.log("one-shot has no audio either - the composition is wrong, not the cache");
    return;
  }
  const ok = b.hasAudio && Math.abs(a.maxVolume - b.maxVolume) < 3;
  console.log(ok ? "PASS - cache keeps audio" : "FAIL - cache drops audio");
}

main().catch((e) => {
  console.error("FAILED:", e.message);
  process.exit(1);
});

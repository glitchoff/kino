// Makes sped-up copies of the shipped clip 003 through kino's speed pass, so
// the feature is exercised on a real 1:55 render rather than a test fixture.
import { applyPasses, getFFmpegBinaryPath } from "../../dist/index.js";
import { spawnSync } from "node:child_process";

const src = "D:/Projects/Misc/paper-ghost/clips/manga-shorts/tokidoki/tokidoki-duck-loud.mp4";
const dir = "D:/Projects/Misc/paper-ghost/out/speed-demo";
const bin = getFFmpegBinaryPath();

const factors = [
  { factor: 1.25, name: "speed-125" },
  { factor: 1.5, name: "speed-150" },
  { factor: 2, name: "speed-200" },
];

function duration(file: string): number {
  const r = spawnSync(bin, ["-hide_banner", "-i", file], { encoding: "utf8" });
  const m = /Duration: (\d+):(\d+):(\d+\.\d+)/.exec(`${r.stderr}`);
  if (!m) return NaN;
  return Number(m[1]) * 3600 + Number(m[2]) * 60 + Number(m[3]);
}

async function main() {
  const base = duration(src);
  console.log(`source: ${base.toFixed(2)}s`);

  for (const { factor, name } of factors) {
    const out = `${dir}/${name}.mp4`;
    const t0 = Date.now();
    await applyPasses(src, out, [{ type: "speed", factor }], { ffmpegBin: bin });
    const d = duration(out);
    const expected = base / factor;
    console.log(
      `${name}: ${d.toFixed(2)}s (expected ${expected.toFixed(2)}), ${((Date.now() - t0) / 1000).toFixed(1)}s to encode`
    );
  }
}

main().catch((e) => {
  console.error("FAILED:", e.message);
  process.exit(1);
});

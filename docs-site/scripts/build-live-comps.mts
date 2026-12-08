/**
 * Generate src/live-comps.json for the examples gallery: the curated
 * text-only examples, normalized and truncated to their first ~8 seconds,
 * with font files reduced to basenames (the site serves them from
 * /fonts/kino/). The gallery draws these on <canvas> with the frame
 * engine in the browser.
 *
 *   pnpm exec tsx docs-site/scripts/build-live-comps.mts
 *
 * Run from the repo root after changing an example or the normalizer;
 * needs a built library (`pnpm exec tsup`) first. The output is committed,
 * so the deployed site build stays pure static.
 */
import { writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

const here = dirname(fileURLToPath(import.meta.url));
const root = join(here, "..", "..");

const LIVE = ["basic", "bouncy", "letter-control", "text-ring-replication"];
const MAX_SECONDS = 8;

const { normalizeComposition } = await import(new URL("../../dist/index.js", import.meta.url).href);

const live: Record<string, unknown> = {};
for (const name of LIVE) {
  try {
    const mod = await import(pathToFileURL(join(root, "examples", `${name}.ts`)).href);
    const comp = structuredClone(mod.default) as any;
    delete comp.audio;
    let t = 0;
    const scenes: any[] = [];
    for (const s of comp.scenes) {
      if (t >= MAX_SECONDS) break;
      const d = typeof s.duration === "number" ? s.duration : MAX_SECONDS - t;
      const take = Math.min(d, MAX_SECONDS - t);
      scenes.push({ ...s, duration: Math.max(0.5, take) });
      t += take;
    }
    comp.scenes = scenes;
    const norm = normalizeComposition(comp) as any;
    for (const s of norm.scenes)
      for (const el of s.elements)
        if (el.fontFile) el.fontFile = String(el.fontFile).split(/[\\/]/).pop();
    live[name] = norm;
    console.log(`ok      ${name} (${norm.duration.toFixed(1)}s)`);
  } catch (err) {
    console.warn(`skipped ${name}:`, err instanceof Error ? err.message : err);
  }
}

writeFileSync(join(here, "..", "src", "live-comps.json"), JSON.stringify(live));
console.log(`wrote src/live-comps.json (${Object.keys(live).length} compositions)`);

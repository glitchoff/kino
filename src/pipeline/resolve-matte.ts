import { spawn } from "node:child_process";
import { createHash } from "node:crypto";
import { existsSync, mkdirSync, readFileSync, statSync } from "node:fs";
import { join, resolve } from "node:path";
import { bundledAsset } from "../captions/presets.js";
import { cacheRoot } from "./scratch.js";
import type { KinoComposition } from "../types/index.js";

export interface MatteResolveOptions {
  /** Python interpreter with rembg installed. Default: $KINO_MATTE_PYTHON or `python`. */
  python?: string;
  /** rembg session model. Default `u2net_human_seg`. */
  model?: string;
  /** Alpha edge blur radius in pixels. Default 1. */
  feather?: number;
  /** onnxruntime device: `auto` (CUDA when available), `cpu`, or `cuda`. Default `auto`. */
  provider?: "auto" | "cpu" | "cuda";
}

type RawElement = Record<string, unknown> & { type?: string; src?: unknown; matte?: unknown };

function elementsOf(comp: KinoComposition): RawElement[][] {
  return (comp.scenes ?? []).map(
    (s) => ((s as { elements?: RawElement[] }).elements ?? []) as RawElement[]
  );
}

/** True when any video element asks for a subject matte (`matte: true`). */
export function compositionHasMatte(comp: KinoComposition): boolean {
  return elementsOf(comp).some((els) =>
    els.some((e) => e?.type === "video" && e?.matte === true)
  );
}

function matteScriptPath(): string {
  const bundled = bundledAsset("matte_subject.py");
  if (!bundled) {
    throw new Error("[kino:matte] bundled matte_subject.py not found in assets/");
  }
  return bundled;
}

function cacheKeyFor(srcAbs: string, model: string, feather: number, script: string): string {
  const st = statSync(srcAbs);
  const scriptHash = createHash("sha256").update(readFileSync(script)).digest("hex").slice(0, 16);
  return createHash("sha256")
    .update(`${srcAbs}|${st.size}|${st.mtimeMs}|${model}|${feather}|${scriptHash}`)
    .digest("hex")
    .slice(0, 32);
}

function runMatte(
  python: string,
  script: string,
  src: string,
  out: string,
  model: string,
  feather: number,
  provider: string
): Promise<void> {
  return new Promise((resolveP, rejectP) => {
    const env = {
      ...process.env,
      U2NET_HOME: process.env.U2NET_HOME ?? join(cacheRoot(), "rembg"),
    };
    const proc = spawn(
      python,
      [script, src, out, "--model", model, "--feather", String(feather), "--provider", provider],
      { env, stdio: ["ignore", "ignore", "pipe"] }
    );
    let err = "";
    proc.stderr.on("data", (d) => (err += d.toString()));
    proc.on("error", (e) =>
      rejectP(
        new Error(
          `[kino:matte] could not run python (${python}): ${e.message}. ` +
            `Install rembg into it (pip install rembg onnxruntime pillow numpy), ` +
            `or set mattePython / KINO_MATTE_PYTHON.`
        )
      )
    );
    proc.on("close", (code) =>
      code === 0
        ? resolveP()
        : rejectP(new Error(`[kino:matte] subject segmentation failed (${code}): ${err.slice(-600)}`))
    );
  });
}

/**
 * Replaces every `matte: true` video element's `src` with a cached alpha
 * WebM of just the subject (same timing, so trims/speed still apply in
 * compile), flagged `preserveAlpha` so the media chain keeps RGBA to the
 * overlay. The matte layer is silenced unless the author set a volume —
 * its audio would double the plate's. Mirrors resolveTtsTracks: an async
 * pre-pass render() runs before the synchronous compile.
 */
export async function resolveMatteElements(
  comp: KinoComposition,
  options: MatteResolveOptions = {}
): Promise<KinoComposition> {
  if (!compositionHasMatte(comp)) return comp;
  const python = options.python ?? process.env.KINO_MATTE_PYTHON ?? "python";
  const model = options.model ?? "u2net_human_seg";
  const feather = options.feather ?? 1;
  const provider = options.provider ?? "auto";
  const script = matteScriptPath();
  const dir = join(cacheRoot(), "mattes");
  mkdirSync(dir, { recursive: true });

  const memo = new Map<string, Promise<string>>();
  const matteOf = (src: string): Promise<string> => {
    const abs = resolve(src);
    if (!existsSync(abs)) throw new Error(`[kino:matte] video not found: ${abs}`);
    const key = cacheKeyFor(abs, model, feather, script);
    let pending = memo.get(key);
    if (!pending) {
      pending = (async () => {
        // FFV1 (.mkv): the reliable alpha round-trip — VP9 drops alpha on
        // encode here, and the vendored ffmpeg 6.1 can't decode ProRes alpha.
        const out = join(dir, `${key}.mkv`);
        if (!existsSync(out)) {
          console.log(`[kino:matte] segmenting subject from ${abs} (first run downloads the model)…`);
          await runMatte(python, script, abs, out, model, feather, provider);
        }
        return out;
      })();
      memo.set(key, pending);
    }
    return pending;
  };

  const scenes = await Promise.all(
    (comp.scenes ?? []).map(async (scene) => {
      const elements = (scene as { elements?: RawElement[] }).elements ?? [];
      let changed = false;
      const mapped = await Promise.all(
        elements.map(async (el) => {
          if (el?.type !== "video" || el?.matte !== true) return el;
          changed = true;
          const src = await matteOf(String(el.src));
          const { matte: _matte, ...rest } = el;
          // Caption elements default to zIndex 100 (never buried) — a matte
          // layer must sit above them or the word draws over the face.
          return {
            ...rest,
            src,
            preserveAlpha: true,
            volume: el.volume ?? 0,
            zIndex: el.zIndex ?? 9999,
          };
        })
      );
      return changed ? { ...scene, elements: mapped } : scene;
    })
  );

  return { ...comp, scenes } as KinoComposition;
}

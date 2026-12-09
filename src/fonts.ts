import { existsSync, readdirSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

/**
 * Bundled fonts.
 *
 * Kino ships a curated set of free fonts (SIL OFL 1.1 unless noted; license
 * texts sit beside the files in `assets/fonts/`) so a composition can name a
 * family — `fontFamily: "Bebas Neue"` — in both engines instead of knowing a
 * filesystem path. Resolution happens in the normalizer: a bundled family
 * (or a bare bundled filename like `"Poppins-Bold.ttf"`) becomes an absolute
 * `fontFile` path, after which the ffmpeg engine stages it for `drawtext`
 * and the frame engine registers it with Skia exactly like a user font.
 *
 * Weights and italics are separate files; pick them with `fontFile` for an
 * exact face, or `fontStyle: "700"`/`"italic"` in the frame engine, which
 * registers every weight of a bundled family under one Skia family alias.
 */

const moduleDir =
  typeof __dirname !== "undefined" ? __dirname : dirname(fileURLToPath(import.meta.url));

/** Walk up to the package root (src/ in dev, dist/ in the bundle). */
function packageRoot(): string {
  let dir = resolve(moduleDir);
  for (let i = 0; i < 5; i++) {
    if (existsSync(join(dir, "assets"))) return dir;
    dir = dirname(dir);
  }
  return resolve(moduleDir, "..");
}

/** Absolute path of the bundled fonts directory. */
export function bundledFontsDir(): string {
  return join(packageRoot(), "assets", "fonts");
}

/** Display name -> default (regular) file inside `assets/fonts/`. */
const FAMILIES: Record<string, string> = {
  "Alfa Slab One": "AlfaSlabOne-Regular.ttf",
  "Archivo Black": "ArchivoBlack-Regular.ttf",
  "Audiowide": "Audiowide-400.ttf",
  "Bangers": "Bangers-Regular.ttf",
  "Barlow Condensed": "BarlowCondensed-Regular.ttf",
  "Bebas Neue": "BebasNeue-Regular.ttf",
  "Caveat": "Caveat-400.ttf",
  "Cinzel": "Cinzel-400.ttf",
  "DM Sans": "DMSans-400.ttf",
  "DM Serif Display": "DMSerifDisplay-400.ttf",
  "Fira Code": "FiraCode-400.ttf",
  "IBM Plex Mono": "IBMPlexMono-400.ttf",
  "JetBrains Mono": "JetBrainsMono-400.ttf",
  "Kalam": "Kalam-Regular.ttf",
  "Lexend": "Lexend-400.ttf",
  "Libre Baskerville": "LibreBaskerville-400.ttf",
  "Lora": "Lora-400.ttf",
  "Luckiest Guy": "LuckiestGuy-400.ttf",
  "Manrope": "Manrope-400.ttf",
  "Merriweather": "Merriweather-400.ttf",
  "Montserrat": "Montserrat-400.ttf",
  "Noto Sans": "NotoSans-400.ttf",
  "Open Sans": "OpenSans-400.ttf",
  "Orbitron": "Orbitron-400.ttf",
  "Oswald": "Oswald-400.ttf",
  "Outfit": "Outfit-400.ttf",
  "Patrick Hand": "PatrickHand-Regular.ttf",
  "Permanent Marker": "PermanentMarker-400.ttf",
  "Playfair Display": "PlayfairDisplay-400.ttf",
  "Poppins": "Poppins-Regular.ttf",
  "Roboto": "Roboto-400.ttf",
  "Rubik": "Rubik-400.ttf",
  "Sora": "Sora-400.ttf",
  "Source Serif 4": "SourceSerif4-400.ttf",
  "Space Grotesk": "SpaceGrotesk-400.ttf",
  "Space Mono": "SpaceMono-Regular.ttf",
  "Archivo": "Archivo-400.ttf",
  "Bagel Fat One": "BagelFatOne-400.ttf",
  "Besley": "Besley-400.ttf",
  "Big Shoulders": "BigShoulders-400.ttf",
  "Bricolage Grotesque": "BricolageGrotesque-400.ttf",
  "Danfo": "Danfo-400.ttf",
  "Epilogue": "Epilogue-400.ttf",
  "Funnel Display": "FunnelDisplay-400.ttf",
  "Gabarito": "Gabarito-400.ttf",
  "Gloock": "Gloock-400.ttf",
  "Host Grotesk": "HostGrotesk-400.ttf",
  "Kalnia": "Kalnia-400.ttf",
  "Mona Sans": "MonaSans-400.ttf",
  "Ojuju": "Ojuju-400.ttf",
  "Schibsted Grotesk": "SchibstedGrotesk-400.ttf",
  "Silkscreen": "Silkscreen-400.ttf",
  "Syne": "Syne-400.ttf",
  "Unbounded": "Unbounded-400.ttf",
  "Young Serif": "YoungSerif-400.ttf",
  "Zilla Slab": "ZillaSlab-400.ttf",
};

/** Fonts that predate `assets/fonts/` and live in `assets/` itself. */
const ROOT_FAMILIES: Record<string, string> = {
  "Anton": "Anton-Regular.ttf",
  "Inter": "Inter-Regular.ttf",
};

function normalizeName(name: string): string {
  return name.trim().toLowerCase().replace(/\s+/g, " ");
}

const byNormalized = new Map<string, { family: string; file: string; dir: string }>();
for (const [family, file] of Object.entries(FAMILIES)) {
  byNormalized.set(normalizeName(family), { family, file, dir: "fonts" });
}
for (const [family, file] of Object.entries(ROOT_FAMILIES)) {
  byNormalized.set(normalizeName(family), { family, file, dir: "assets" });
}

/**
 * Resolve a bundled family name (`"Bebas Neue"`, case-insensitive) or a bare
 * bundled filename (`"Poppins-Bold.ttf"`) to an absolute path. Returns
 * `undefined` when nothing bundled matches — callers then treat the value as
 * an ordinary user path.
 */
export function resolveBundledFont(name: string | undefined): string | undefined {
  if (!name) return undefined;
  const root = packageRoot();
  const entry =
    byNormalized.get(normalizeName(name)) ??
    byNormalized.get(normalizeName(name.replace(/[-_]/g, " ").replace(/\.(ttf|otf)$/i, "")));
  if (entry) {
    const path = join(root, "assets", entry.dir === "fonts" ? join("fonts", entry.file) : entry.file);
    if (existsSync(path)) return path;
  }
  if (!/[\\/]/.test(name)) {
    for (const dir of [join(root, "assets", "fonts"), join(root, "assets")]) {
      const path = join(dir, name);
      if (existsSync(path)) return path;
    }
    // Case-insensitive filename match inside assets/fonts/.
    try {
      const lower = name.toLowerCase();
      const hit = readdirSync(join(root, "assets", "fonts")).find((f) => f.toLowerCase() === lower);
      if (hit) return join(root, "assets", "fonts", hit);
    } catch {
      /* no fonts dir in this build */
    }
  }
  return undefined;
}

/** Display names of bundled families whose default file is present. */
export function listBundledFonts(): string[] {
  const out: string[] = [];
  for (const entry of byNormalized.values()) {
    if (resolveBundledFont(entry.family)) out.push(entry.family);
  }
  return out.sort((a, b) => a.localeCompare(b));
}

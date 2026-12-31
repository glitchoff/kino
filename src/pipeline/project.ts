import { execFileSync } from "node:child_process";
import { copyFileSync, existsSync, mkdirSync, readdirSync, statSync, writeFileSync } from "node:fs";
import { basename, dirname, extname, join, relative, resolve, sep } from "node:path";

/**
 * Folder compositions: a composition is a project folder.
 *
 *   my-video/
 *   ├── index.ts     settings (output dir) + the composition (default export)
 *   ├── serve.ts     thin entry: imports the composition, calls serve()
 *   ├── assets/      images/ audio/ fonts/ data/
 *   ├── clips/       raw/ selects/
 *   ├── tts/         per-voice subfolders
 *   ├── renders/     finished MP4s (gitignored)
 *   └── cache/       render caches (gitignored)
 *
 * `index.ts` registers the project root; `assets`, `clips` and `tts` are
 * auto-scanned (recursively) and importable directly:
 *
 *   import { assets, clips } from "@glitchoff/kino";
 *   clips.raw.source          // "clips/raw/source.mp4"
 *   assets.images.poster      // "assets/images/poster.jpg"
 *
 * Values are paths relative to the project root; nothing is ever copied —
 * media is referenced where it lives. Save points are plain git commits
 * (`kino version save|list|restore`); git stores the diffs.
 *
 * Single files still work (`kino comp.ts`): the project root is the file's
 * folder and relative paths resolve from there.
 */

/** Conventional subdirectories of a folder composition, relative to its root. */
export const COMPOSITION_DIRS = {
  assets: "assets",
  clips: "clips",
  tts: "tts",
  renders: "renders",
  cache: "cache",
} as const;
export type CompositionDirKey = keyof typeof COMPOSITION_DIRS;

/** Group subfolders scaffolded by `kino new` (registry mirrors these). */
export const COMPOSITION_SUBDIRS: readonly string[] = [
  "assets/images",
  "assets/audio",
  "assets/fonts",
  "assets/data",
  "clips/raw",
  "clips/selects",
  "tts",
  "renders",
  "cache",
];

/** Entry filenames tried, in order, when the input is a folder. */
export const COMPOSITION_ENTRY_CANDIDATES: readonly string[] = [
  "index.ts",
  "index.js",
  "index.mjs",
  "composition.ts",
  "composition.js",
  "composition.mjs",
  "main.ts",
  "main.js",
  "main.mjs",
];

/** Settings a folder composition's `index.ts` may export (`export const settings`). */
export interface CompositionSettings {
  /** Default render output, relative to the project root. Takes precedence
   *  over the renders/ default; CLI -o and render() options beat it. */
  output?: string;
  /** Output directory (default "renders"); output file is <dir>/out.mp4. */
  outputDir?: string;
}

export interface ResolvedCompositionInput {
  entry: string;
  root: string;
  isFolder: boolean;
}

/** Absolute paths of every conventional location in a composition folder. */
export function compositionPaths(root: string): Record<CompositionDirKey, string> & { root: string } {
  const abs = resolve(root);
  const out = { root: abs } as Record<CompositionDirKey, string> & { root: string };
  for (const key of Object.keys(COMPOSITION_DIRS) as CompositionDirKey[]) {
    out[key] = join(abs, COMPOSITION_DIRS[key]);
  }
  return out;
}

/**
 * Resolve a CLI/API input (file or folder) to its entry file.
 * Files: root is the file's folder (paths resolve beside the file).
 * Folders: first {@link COMPOSITION_ENTRY_CANDIDATES} present wins.
 */
export function resolveCompositionInput(input: string): ResolvedCompositionInput {
  const abs = resolve(input);
  if (!existsSync(abs)) {
    throw new Error(
      `No such file or folder: ${input}\n` +
        `Expected a composition file (.ts/.js/.mjs/.kino) or a folder containing one of: ${COMPOSITION_ENTRY_CANDIDATES.join(", ")}`
    );
  }
  if (!statSync(abs).isDirectory()) return { entry: abs, root: dirname(abs), isFolder: false };
  for (const name of COMPOSITION_ENTRY_CANDIDATES) {
    const candidate = join(abs, name);
    if (existsSync(candidate) && statSync(candidate).isFile()) {
      return { entry: candidate, root: abs, isFolder: true };
    }
  }
  throw new Error(
    `${input} is a folder but contains no composition entry. Expected one of: ${COMPOSITION_ENTRY_CANDIDATES.join(", ")}\n` +
      `Run \`kino new ${input}\` to scaffold a starter composition.`
  );
}

// ── Project root + auto-detected media registry ─────────────────────────────

let registeredRoot: string | undefined;

/**
 * Register the project root explicitly. The CLI/preview do this before
 * importing the entry; `index.ts` files usually don't need to call it (the
 * folder containing the entry is the root). Returns the root.
 */
export function registerProject(dir: string): string {
  registeredRoot = resolve(dir);
  return registeredRoot;
}

/**
 * The active project root: explicit registration → $KINO_PROJECT_ROOT →
 * cwd. The CLI/preview preset $KINO_PROJECT_ROOT before importing the
 * entry so the registry is correct regardless of import order.
 */
export function projectRoot(): string {
  return registeredRoot ?? resolve(process.env.KINO_PROJECT_ROOT || process.cwd());
}

/** `my-source_clip.mp4` → `mySourceClip`; `en-us` → `enUs`. */
export function mediaVarName(name: string): string {
  const parts = name.split(/[^A-Za-z0-9]+/).filter(Boolean);
  return parts
    .map((p, i) => (i === 0 ? p.toLowerCase() : p.charAt(0).toUpperCase() + p.slice(1)))
    .join("");
}

export type MediaRegistry = Record<string, unknown>;

function scanDir(rootAbs: string, dirAbs: string, out: MediaRegistry): void {
  for (const entry of readdirSync(dirAbs).sort()) {
    if (entry.startsWith(".")) continue;
    const full = join(dirAbs, entry);
    const st = statSync(full);
    if (st.isDirectory()) {
      const sub: MediaRegistry = {};
      scanDir(rootAbs, full, sub);
      if (Object.keys(sub).length) out[mediaVarName(entry)] = sub;
    } else if (st.isFile()) {
      const base = entry.replace(/\.[^.]+$/, "");
      const key = mediaVarName(base);
      const rel = relative(rootAbs, full).split(sep).join("/");
      const prev = out[key];
      if (prev !== undefined) {
        throw new Error(
          `[kino] media name collision under ${relative(rootAbs, dirAbs) || "."}: "${key}" from both "${prev}" and "${rel}". Rename one file.`
        );
      }
      out[key] = rel;
    }
  }
}

/** Scan one media group (assets/clips/tts) under the project root. */
export function scanMediaGroup(root: string, group: "assets" | "clips" | "tts"): MediaRegistry {
  const rootAbs = resolve(root);
  const dir = join(rootAbs, group);
  const out: MediaRegistry = {};
  if (existsSync(dir)) scanDir(rootAbs, dir, out);
  return out;
}

/**
 * Lazy media registry: scans on first access (ESM imports hoist, so the
 * scan must happen after `index.ts`/the CLI has established the root, not
 * at module-evaluation time). Re-scans if the root changes.
 */
function lazyRegistry(group: "assets" | "clips" | "tts"): MediaRegistry {
  let scannedFor: string | undefined;
  let data: MediaRegistry = {};
  const ensure = () => {
    const root = projectRoot();
    if (scannedFor !== root) {
      scannedFor = root;
      data = scanMediaGroup(root, group);
    }
    return data;
  };
  return new Proxy({} as MediaRegistry, {
    get: (_t, prop) => (typeof prop === "string" ? ensure()[prop] : undefined),
    has: (_t, prop) => typeof prop === "string" && prop in ensure(),
    ownKeys: () => Object.keys(ensure()),
    getOwnPropertyDescriptor: (_t, prop) => {
      const d = ensure();
      return typeof prop === "string" && prop in d
        ? { value: d[prop], writable: false, enumerable: true, configurable: true }
        : undefined;
    },
  });
}

/** Auto-detected files under `<root>/assets/` — e.g. `assets.images.poster`. */
export const assets: MediaRegistry = lazyRegistry("assets");
/** Auto-detected files under `<root>/clips/` — e.g. `clips.raw.source`. */
export const clips: MediaRegistry = lazyRegistry("clips");
/**
 * Auto-detected TTS renders under `<root>/tts/` — e.g. `ttsMedia.enUs.intro`.
 * Named `ttsMedia` because the root export `tts` is the TTS builder function.
 */
export const ttsMedia: MediaRegistry = lazyRegistry("tts");

// ── Scaffolding (`kino new`) ────────────────────────────────────────────────

const STARTER_INDEX = `import { composition, text, fadeIn, assets, clips } from "@glitchoff/kino";
import type { CompositionSettings } from "@glitchoff/kino";

// Project settings. "output" is the default render path (relative to this
// folder); CLI -o / render() options override it. Default: renders/out.mp4.
export const settings: CompositionSettings = {};

// Auto-detected media (assets/ clips/ tts/ scanned recursively, names
// camelCased, folders mirrored): e.g. assets.images.poster, clips.raw.source.
// Paths are relative to this folder; media is referenced, never copied.

export default composition({ width: 1080, height: 1920 })
  .scene({ duration: 3, background: "#0f172a" }, (s) =>
    s.text("Hello from a folder composition", {
      fontSize: 64,
      color: "#fff",
      x: "center",
      y: "center",
      grow: fadeIn(0.6),
    })
  )
  .build();
`;

const STARTER_SERVE = `import { serve } from "@glitchoff/kino";
import { fileURLToPath } from "node:url";
import { dirname } from "node:path";

// Register this folder as the project root BEFORE importing the composition,
// so the assets/clips/tts registries scan the right place.
process.env.KINO_PROJECT_ROOT ??= dirname(fileURLToPath(import.meta.url));

const { default: comp } = await import("./index.ts");
await serve(comp, { port: 3333 });
`;

export interface InitCompositionFolderOptions {
  /** Initialize a git repo (save points need one). Default false — scaffolding
   *  never creates a repo implicitly; the CLI asks (TTY) or honors --git. */
  git?: boolean;
}

export interface InitCompositionFolderResult {
  root: string;
  createdDirs: string[];
  starterEntry: string | null;
  gitInitialized: boolean;
}

/**
 * Scaffold a folder composition: conventional subdirs, starter `index.ts`
 * (settings + composition) and `serve.ts`, a `.gitignore` for renders/cache,
 * and — only when `opts.git` is set — a git repo (save points are commits).
 */
export function initCompositionFolder(dir: string, opts: InitCompositionFolderOptions = {}): InitCompositionFolderResult {
  const root = resolve(dir);
  mkdirSync(root, { recursive: true });
  const createdDirs: string[] = [];
  for (const sub of COMPOSITION_SUBDIRS) {
    mkdirSync(join(root, sub), { recursive: true });
    createdDirs.push(join(root, sub));
  }

  let starterEntry: string | null = null;
  const hasEntry = COMPOSITION_ENTRY_CANDIDATES.some((n) => existsSync(join(root, n)));
  if (!hasEntry) {
    starterEntry = join(root, "index.ts");
    writeFileSync(starterEntry, STARTER_INDEX, "utf8");
    writeFileSync(join(root, "serve.ts"), STARTER_SERVE, "utf8");
  }

  const gitignore = join(root, ".gitignore");
  if (!existsSync(gitignore)) {
    writeFileSync(gitignore, "renders/\ncache/\n.kino-serve/\nnode_modules/\nout.kino\n", "utf8");
  }

  let gitInitialized = false;
  if (opts.git && !existsSync(join(root, ".git"))) {
    try {
      execFileSync("git", ["init", "-q", root], { stdio: "ignore" });
      gitInitialized = true;
    } catch {
      /* git not available — save points just won't work until it is */
    }
  }
  return { root, createdDirs, starterEntry, gitInitialized };
}

/** Run a git command in a project folder; returns trimmed stdout. */
export function gitIn(dir: string, args: string[]): string {
  return execFileSync("git", ["-C", resolve(dir), ...args], { encoding: "utf8" }).trim();
}

const SAVE_PATHS = ["index.ts", "serve.ts", "comp.ts", "assets", "clips", "tts"];

/** Throw a friendly error when `dir` is not inside a git repo. */
export function assertGitRepo(dir: string): void {
  try {
    gitIn(resolve(dir), ["rev-parse", "--git-dir"]);
  } catch {
    throw new Error(
      `${dir} is not a git repo, so save points are unavailable. Run \`git init ${dir}\` (or scaffold with \`kino new --git\`) first.`
    );
  }
}

/** Save point: commit current sources (and tracked media) to git. */
export function versionSave(dir: string, message?: string): string {
  assertGitRepo(dir);
  const root = resolve(dir);
  const existing = SAVE_PATHS.filter((p) => existsSync(join(root, p)));
  execFileSync("git", ["-C", root, "add", "-A", "--", ...existing], { stdio: "ignore" });
  // Nothing staged (e.g. only untracked build artifacts are dirty) → no commit.
  let staged = true;
  try {
    execFileSync("git", ["-C", root, "diff", "--cached", "--quiet"], { stdio: "ignore" });
    staged = false;
  } catch {
    staged = true;
  }
  if (!staged) return gitIn(root, ["rev-parse", "--short", "HEAD"]);
  const msg = message?.trim() || `save point ${new Date().toISOString()}`;
  execFileSync("git", ["-C", root, "commit", "-q", "-m", msg], { stdio: "ignore" });
  return gitIn(root, ["rev-parse", "--short", "HEAD"]);
}

/** Save-point history (git log), newest first. Empty on a fresh repo. */
export function versionList(dir: string): string {
  try {
    return gitIn(resolve(dir), ["log", "--oneline", "--decorate", "-n", "50"]);
  } catch {
    return "";
  }
}

/**
 * Restore sources from a save point. Current state is auto-saved first
 * (when dirty), so a restore is itself undoable via `versionList` +
 * restoring the pre-restore commit.
 */
export function versionRestore(dir: string, ref: string): string {
  assertGitRepo(dir);
  const root = resolve(dir);
  const dirty = gitIn(root, ["status", "--porcelain", "--", ...SAVE_PATHS]);
  if (dirty) versionSave(root, "auto-save before restore");
  execFileSync("git", ["-C", root, "checkout", ref, "--", "."], { stdio: "ignore" });
  return gitIn(root, ["rev-parse", "--short", "HEAD"]);
}

// ── Managed import (`kino import`) ──────────────────────────────────────────

const GROUP_BY_EXT: Record<string, string> = {
  // images
  ".jpg": "assets/images", ".jpeg": "assets/images", ".png": "assets/images",
  ".webp": "assets/images", ".gif": "assets/images", ".svg": "assets/images",
  ".avif": "assets/images",
  // audio
  ".mp3": "assets/audio", ".ogg": "assets/audio", ".m4a": "assets/audio",
  ".flac": "assets/audio", ".aac": "assets/audio",
  // voice renders (wav defaults to tts/ — synthesized speech is wav)
  ".wav": "tts",
  // video source clips
  ".mp4": "clips/raw", ".mov": "clips/raw", ".mkv": "clips/raw",
  ".webm": "clips/raw", ".avi": "clips/raw", ".m4v": "clips/raw",
  // fonts
  ".ttf": "assets/fonts", ".otf": "assets/fonts", ".woff": "assets/fonts", ".woff2": "assets/fonts",
  // data sidecars
  ".json": "assets/data", ".srt": "assets/data", ".vtt": "assets/data",
  ".txt": "assets/data", ".csv": "assets/data",
};

/** Conventional group subdir for a media file, by extension. */
export function mediaGroupFor(file: string): string {
  return GROUP_BY_EXT[extname(file).toLowerCase()] ?? "assets";
}

/** Registry expression for a project-relative media path. */
export function registryVarFor(relPath: string): string {
  const parts = relPath.split("/");
  const group = parts[0] === "tts" ? "ttsMedia" : parts[0];
  const dirs = parts.slice(1, -1).map(mediaVarName);
  const file = mediaVarName(basename(relPath).replace(/\.[^.]+$/, ""));
  return [group, ...dirs, file].filter(Boolean).join(".");
}

export interface ImportMediaOptions {
  /** Destination subdir (root-relative), overrides extension classification. */
  to?: string;
  /** Overwrite an existing destination file. */
  force?: boolean;
}

export interface ImportedMedia {
  from: string;
  /** Destination path relative to the project root. */
  toRel: string;
  /** Registry variable expression, e.g. `clips.raw.myClip`. */
  variable: string;
}

/**
 * Copy media files into the project folder's conventional subdir (by type,
 * or `opts.to`) and report the registry variable for each. Existing
 * destinations are an error unless `force`.
 */
export function importMedia(files: string[], root: string, opts: ImportMediaOptions = {}): ImportedMedia[] {
  const rootAbs = resolve(root);
  const out: ImportedMedia[] = [];
  for (const file of files) {
    const from = resolve(file);
    if (!existsSync(from) || !statSync(from).isFile()) {
      throw new Error(`import: no such file: ${file}`);
    }
    const subdir = opts.to ? opts.to.replace(/^\//, "").replace(/\/$/, "") : mediaGroupFor(from);
    const destAbs = join(rootAbs, subdir, basename(from));
    if (existsSync(destAbs) && !opts.force) {
      throw new Error(`import: ${relative(rootAbs, destAbs)} already exists (use --force to overwrite)`);
    }
    mkdirSync(dirname(destAbs), { recursive: true });
    copyFileSync(from, destAbs);
    const toRel = relative(rootAbs, destAbs).split(sep).join("/");
    out.push({ from, toRel, variable: registryVarFor(toRel) });
  }
  return out;
}

/** List entries present in a resolved folder (for diagnostics). */
export function listCompositionFolder(root: string): string[] {
  if (!existsSync(root)) return [];
  return readdirSync(root).sort();
}

import type { BrowserEngine, RenderOptions, VideoEncoder } from "./types/render.js";
import { PREVIEW_DEFAULT_HEIGHT } from "./types/render.js";

/**
 * One definition of the CLI's render flags, shared by `kino <file>` and
 * `renderFromArgv()` so a script and the CLI can never drift apart.
 */
export interface ParsedArgs {
  /** Positional file argument, if any. */
  input?: string;
  options: Partial<RenderOptions>;
  dryRun: boolean;
  help: boolean;
}

/**
 * Parses render flags. Unknown flags are ignored rather than rejected so a
 * script can add its own arguments without Kino swallowing them.
 */
export function parseRenderArgs(argv: string[]): ParsedArgs {
  const options: Partial<RenderOptions> = {};
  let input: string | undefined;
  let dryRun = false;
  let help = false;
  let preview: number | undefined;

  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i];
    if (arg === "render") continue;

    if (arg === "-o" || arg === "--output") {
      options.output = argv[++i] || "./out.mp4";
    } else if (arg === "--ffmpeg-path") {
      options.ffmpegPath = argv[++i];
    } else if (arg === "--browser-path") {
      options.browserPath = argv[++i];
    } else if (arg === "--browser") {
      options.browser = argv[++i] as BrowserEngine;
    } else if (arg === "--browser-url") {
      options.browserUrl = argv[++i];
    } else if (arg === "--engine") {
      options.engine = argv[++i] as RenderOptions["engine"];
    } else if (arg === "-e" || arg === "--encoder") {
      options.encoder = argv[++i] as VideoEncoder;
    } else if (arg === "--gpu") {
      options.encoder = "auto";
    } else if (arg === "--preset") {
      options.preset = argv[++i];
    } else if (arg === "--scale-cuda") {
      options.scaleCuda = true;
    } else if (arg === "--no-prescale-stills") {
      options.prescaleStills = false;
    } else if (arg === "--crf") {
      options.crf = Number(argv[++i]);
    } else if (arg === "--dry-run") {
      dryRun = true;
    } else if (arg === "--no-asset-cache") {
      options.assetCache = false;
    } else if (arg === "--asset-cache-dir") {
      options.assetCacheDir = argv[++i];
    } else if (arg === "--ytdlp") {
      options.ytdlp = true;
    } else if (arg === "--ytdlp-cookies") {
      options.ytdlpCookies = argv[++i];
    } else if (arg === "--cache") {
      options.cache = true;
    } else if (arg === "--no-cache") {
      options.cache = false;
    } else if (arg === "--cache-dir") {
      options.cacheDir = argv[++i];
    } else if (arg === "--scene") {
      options.scene = argv[++i];
    } else if (arg === "--unsafe-inline-text") {
      options.unsafeInlineText = true;
    } else if (arg === "--verbose") {
      options.verbose = true;
    } else if (arg === "--preview") {
      const next = argv[i + 1];
      if (next && /^\d+$/.test(next)) {
        preview = Number(next);
        i++;
      } else {
        preview = PREVIEW_DEFAULT_HEIGHT;
      }
    } else if (arg.startsWith("--preview=")) {
      const raw = arg.slice("--preview=".length);
      const parsed = Number(raw);
      if (!Number.isFinite(parsed) || parsed <= 0) {
        throw new Error(`--preview expects a height in pixels (got '${raw}').`);
      }
      preview = Math.round(parsed);
    } else if (arg === "--help" || arg === "-h") {
      help = true;
    } else if (!arg.startsWith("-") && !input) {
      input = arg;
    }
  }

  if (preview !== undefined) options.preview = preview;
  options.output = options.output ?? "./out.mp4";
  return { input, options, dryRun, help };
}

/**
 * Whether `kino preview` should restart its server when code files change.
 * Default on (preview only loads code files); `--no-watch` opts out.
 * `--watch` is accepted for symmetry and scripts that pass it explicitly.
 */
export function previewWatchEnabled(args: string[]): boolean {
  return !args.includes("--no-watch");
}

/**
 * How to spawn the hidden `__serve` child from the preview watcher.
 * The published CLI entry is plain JS; under `tsx` in a checkout the entry
 * is TypeScript and needs the tsx loader imported into the child.
 */
export function serveChildCommand(
  entry: string,
  nodePath: string,
  rest: string[]
): { command: string; args: string[] } {
  if (/\.(ts|mts|cts)$/.test(entry)) {
    return { command: nodePath, args: ["--import", "tsx", entry, ...rest] };
  }
  return { command: nodePath, args: [entry, ...rest] };
}

/** The flags accepted by `parseRenderArgs`, for help text. */
export const RENDER_FLAGS: ReadonlyArray<readonly [string, string]> = [
  ["-o, --output <path>", "Output video file path (default: ./out.mp4)"],
  ["-e, --encoder <name>", "Video encoder (libx264, h264_nvenc, hevc_nvenc, h264_qsv, h264_amf, h264_videotoolbox, auto)"],
  ["--engine <name>", "Renderer: frames (default auto: frame engine with ffmpeg fallback), ffmpeg, or auto"],
  ["--preset <name>", "Encoder preset (per-encoder; e.g. NVENC p1-p7, x264 veryfast/slow)"],
  ["--crf <n>", "Encoder quality, 0-51, lower is better (default 20)"],
  ["--gpu", "Enable GPU hardware acceleration (alias for --encoder auto with CPU fallback)"],
  ["--scale-cuda", "Resample scaled elements and key chroma on the GPU (scale_cuda/chromakey_cuda); default off"],
  ["--no-prescale-stills", "Disable pre-scaling still elements to their drawn size at staging (on by default)"],
  ["--ffmpeg-path <path>", "Use a specific ffmpeg binary instead of the bundled one"],
  ["--browser-path <path>", "Chrome/Chromium executable for HTML elements"],
  ["--scene <id>", "Render only this scene (its timeline is rebased to zero)"],
  ["--cache", "Incremental render: cache each scene segment and re-encode only what changed"],
  ["--no-cache", "Disable the segment cache even if enabled elsewhere"],
  ["--cache-dir <p>", "Segment cache location (default: .kino-cache beside the output)"],
  ["--preview [height]", "Fast preview: downscale output to <height>px tall (default 144) with ultrafast"],
  ["--dry-run", "Compile to a .kino artifact and print the FFmpeg command without rendering"],
  ["--no-asset-cache", "Re-download remote assets instead of using the on-disk cache"],
  ["--asset-cache-dir <p>", "Directory for the remote asset cache (default: ./.kino-cache)"],
  ["--ytdlp", "Allow yt: sources, fetched with the yt-dlp binary on PATH (not bundled)"],
  ["--ytdlp-cookies <file>", "Netscape cookie jar passed to yt-dlp"],
  ["--unsafe-inline-text", "Disable textfile delivery (apostrophes may render blank)"],
  ["--verbose", "Show full FFmpeg output logs during render"],
  ["-h, --help", "Show help output"],
];

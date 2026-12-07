/** Engine that rasterises `type: "html"` elements. */
export type BrowserEngine = "chrome" | "obscura" | "auto";

import type { Pass } from "../pipeline/passes.js";

export type VideoEncoder =
  | "libx264"
  | "h264_nvenc"
  | "hevc_nvenc"
  | "h264_qsv"
  | "h264_amf"
  | "h264_videotoolbox"
  | "auto";

export interface RenderOptions {
  output: string;
  /**
   * Which renderer composes the picture. **Default `"auto"`.** `"auto"` is the frame engine with ffmpeg fallback for features it cannot draw yet (video elements/backgrounds, scene transitions, remote sources, browser HTML); an explicit `cache: true` also selects the ffmpeg segmented path unless `engine: "frames"` is set too.
   *
   * - `"ffmpeg"` — the filtergraph compiler (always the filtergraph compiler).
   * - `"frames"` — the frame engine: `renderFrame(t)` draws each frame on a
   *   canvas (skia-canvas in Node; the same drawing code drives the live
   *   browser preview), and ffmpeg only decodes inputs, encodes the raw
   *   frames it is piped, and muxes the audio mix. Frame-exact and seekable,
   *   which is what makes instant scrubbing possible.
   *
   * v1 limits: no video elements, scene/layer transitions, blends, masks,
   * grades or chroma key; remote/`yt:` sources are rejected; `html`
   * elements need their Takumi PNGs (browser HTML is a later slice).
   */
  engine?: "ffmpeg" | "frames" | "auto";
  /**
   * Python interpreter with rembg installed, for `matte: true` video
   * elements. Default: `$KINO_MATTE_PYTHON`, else `python` on PATH. The
   * segmentation model downloads on first use (~170 MB) into the kino cache.
   */
  mattePython?: string;
  /** rembg session model for matte elements. Default `u2net_human_seg`. */
  matteModel?: string;
  /** Alpha edge blur radius (px) for matte elements. Default 1. */
  matteFeather?: number;
  /** Device for matte inference: `auto` (CUDA when available), `cpu`, or `cuda`. Default `auto`. */
  matteProvider?: "auto" | "cpu" | "cuda";
  ffmpegPath?: string;
  verbose?: boolean;
  encoder?: VideoEncoder;
  preset?: string;
  /**
   * Resample scaled elements on the GPU with `scale_cuda`, and key chroma-keyed
   * elements with `chromakey_cuda`. **Default off.**
   *
   * Measured slower end to end (44.5 s vs 39.1 s on a 36 s 1080p bench) even
   * though `scale_cuda` beats swscale 3× in isolation. `zoompan` and `drawtext`
   * have no CUDA variants, so each element pays an upload and a download per
   * frame, and that round trip outweighs the resize.
   *
   * The key in isolation is different: `chromakey_cuda` measured ~4× faster
   * than the CPU `chromakey` at 1080p (2.1 s vs 9.1 s over 300 frames to null,
   * 2026-12-07) with alpha parity, at the cost of a yuv420p conversion before
   * upload. End to end at 720×1280 it still loses (3 s keyed render: 3.48 s vs
   * 2.68 s CPU with NVENC once power was restored; 6.1 s vs 4.4 s on a weak
   * charger) — the per-frame upload/download round trip outweighs the key at
   * clip sizes.
   *
   * Worth trying only for a graph with no CPU-only filters in the chain. `true`
   * enables it when the binary has a working device; `false` or unset keeps the
   * CPU path. `KINO_SCALE_CUDA=0` disables the probes entirely.
   */
  scaleCuda?: boolean;
  /**
   * Force the smooth path for scale animations. **Default off** (automatic).
   *
   * By default `zoompan` is used for a scale ramp only when the total delta is
   * at least `0.12`; smaller ramps go through `scale=…:eval=frame`, because
   * `zoompan`'s integer crop offsets make a slow push stutter.
   *
   * - `false` — never use `zoompan`; every scale animation uses the fractional
   *   `scale` path. Slowest, smoothest, and the right choice when a clip is all
   *   gentle pushes.
   * - `true` — prefer `zoompan` whenever it qualifies (old behaviour: fastest,
   *   but slow ramps judder).
   * - unset — the automatic rule above.
   *
   * `KINO_ZOOM_MODE=scale|zoompan` overrides it from the environment.
   */
  zoomMode?: "auto" | "scale" | "zoompan";
  /**
   * Encoder quality, 0–51 for libx264 where lower is better. Default 20, which
   * keeps text crisp; the previous default had no quality target at all and
   * crushed text-heavy frames. Hardware encoders map this to their own quality
   * control.
   */
  crf?: number;
  kinoPath?: string;
  unsafeInlineText?: boolean;
  browserPath?: string;
  /**
   * Pre-rendered PNGs for `tak:` markup, keyed by element.
   *
   * `compile()` is synchronous and Takumi is async, so the caller renders those
   * elements first (`renderTakumiBatch`) and passes the result in. `render()`
   * and `exportComposition()` do this automatically.
   */
  takumiRenders?: Map<unknown, string>;
  /**
   * Pre-scale still image elements to their drawn size once, at staging time,
   * instead of resampling the looped source on every frame. **Default on.**
   *
   * A still loops for the whole scene, so without this the graph decodes and
   * resamples the same pixels every frame (measured 2,086 ms vs 836 ms for a
   * 3 s 720×1280 still scene, 2026-12-07). The pre-pass uses the same ffmpeg
   * binary and scaler flags as the graph, animated scales go to their peak
   * size, and anything it cannot handle (remote/`yt:` sources, videos,
   * `fit: "none"`, failures) silently falls back to the original source.
   * `false` disables it; `KINO_PRESCALE_STILLS=0` does too.
   */
  prescaleStills?: boolean;
  /**
   * Pre-scaled still assets, keyed by index in `norm.elements`. Set by
   * `render()`/`exportComposition()` from `renderPrescaledAssets`; direct
   * `compile()` callers may pass their own.
   */
  prescaledAssets?: Map<unknown, string>;
  /**
   * Which engine renders `type: "html"` elements.
   *
   * - `"chrome"` (default) launches Chrome/Chromium via Puppeteer.
   * - `"obscura"` connects to a running [Obscura](https://docs.obscura.sh/)
   *   CDP endpoint. Obscura is a Rust headless browser that speaks the Chrome
   *   DevTools Protocol, so the same Puppeteer code drives it.
   * - `"auto"` uses Obscura when an endpoint is configured, Chrome otherwise.
   */
  browser?: BrowserEngine;
  /**
   * CDP endpoint for Obscura, e.g. `http://127.0.0.1:9222`. Defaults to
   * `OBSCURA_URL`, then to Obscura's usual port.
   */
  browserUrl?: string;
  /**
   * Fast preview mode. `true` means 144p; a number sets the height (width
   * follows the source aspect ratio).
   *
   * The composition **composites at the preview size** — backgrounds, images,
   * text and blends are all built for the smaller frame — so the per-frame cost
   * scales with the resolution. The scene graph is otherwise unchanged: same
   * elements, same order, same timing, same grade, so a preview shows what the
   * full render will at a lower pixel grid. Fine detail (a 1.5px stroke, a
   * sub-pixel text offset) can round differently.
   */
  preview?: boolean | number;
  /**
   * Cache remote assets on disk, keyed by URL hash, so re-renders skip the
   * download. Defaults to `true`; pass `false` to always re-fetch.
   */
  assetCache?: boolean;
  /** Override the asset cache directory (default `.kino-cache/` in the cwd). */
  assetCacheDir?: string;
  /**
   * Keep render scratch (staging files, caption PNGs, extracted artifacts) in
   * memory instead of on disk. **Opt-in, default off.**
   *
   * On Linux this uses `/dev/shm`. On Windows there is no built-in RAM disk, so
   * `KINO_RAMDISK` must name one (e.g. `R:\`) or this falls back to disk with a
   * warning — it never silently pretends to be in memory.
   *
   * Worth it when the working set fits comfortably in RAM. A render that
   * quietly exhausts memory is worse than a slow one, which is why this is not
   * the default.
   */
  ram?: boolean;
  /**
   * Render as cached scene segments and join them with `-c copy`. **Opt-in.**
   *
   * Each segment is keyed by a hash of its scene, so a re-render after editing
   * one scene only re-renders the segments containing it. A transition makes a
   * scene and its predecessor one unit — the fade is drawn from both — so an
   * edit invalidates at most two segments.
   *
   * Costs: the composition is rendered scene-by-scene rather than as one
   * filtergraph, and the join is a second pass. Worth it when iterating on a
   * long composition; a one-shot render is faster without it.
   *
   * Not compatible with `preview`: a preview composites at a smaller frame, and
   * joining a preview segment to a full one would break the concat.
   */
  cache?: boolean;
  /** Where segments live. Default `.kino-cache/` beside the output. */
  cacheDir?: string;
  /**
   * Post-render passes, applied in order to the finished file.
   *
   * A pass never re-encodes the picture — video is stream-copied and only the
   * audio is filtered — so a pass costs seconds. See {@link Pass}.
   *
   * ```ts
   * await render(comp, {
   *   output: "out.mp4",
   *   passes: [{ type: "loudnorm", i: -16, tp: -1.5 }],
   * });
   * ```
   *
   * With `cache: true` the passes run on the joined file, not per segment:
   * normalising each segment separately would give every scene its own
   * loudness target.
   */
  passes?: Pass[];
  /**
   * Allow `yt:` sources, fetched with the `yt-dlp` binary on PATH. Off by
   * default; Kino never installs yt-dlp.
   */
  ytdlp?: boolean;
  /** Render only this scene by id; its timeline is rebased to zero. */
  scene?: string;
  /** Netscape cookie jar forwarded to yt-dlp as `--cookies`. */
  ytdlpCookies?: string;
  /**
   * Render captions through the GPU glyph atlas instead of `drawtext`.
   *
   * `false` (default) keeps every caption on `drawtext`. `true` sends every
   * caption through the GPU renderer. A number is a **cap**: a caption track
   * with more lines than this switches to the GPU, and a shorter one stays on
   * `drawtext` — which is the useful default for a chapter, where most scenes
   * carry one line and a few carry a hundred.
   *
   * A caption's own `render` option wins over this. Needs the `gpucap` binary;
   * see {@link gpuTextPath}.
   */
  gpuText?: boolean | number;
  /** Line count at which `gpuText: true`-style auto-switching kicks in. */
  gpuTextThreshold?: number;
  /** Path to the `gpucap` binary. Default `gpucap` on PATH. */
  gpuTextPath?: string;
}

/** Preview output height in pixels; `true` maps to 144p. */
export const PREVIEW_DEFAULT_HEIGHT = 144;

export function resolvePreviewHeight(preview: boolean | number | undefined): number | undefined {
  if (!preview) return undefined;
  if (preview === true) return PREVIEW_DEFAULT_HEIGHT;
  return Math.max(16, Math.round(preview));
}

export interface CompileResult {
  args: string[];
  filtergraph?: string;
  kinoFilePath: string;
}

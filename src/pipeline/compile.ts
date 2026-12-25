import { copyFileSync, existsSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { spawnSync } from "node:child_process";
import { getFFmpegBinaryPath, hasScaleCuda, hasChromakeyCuda } from "../encoder/probe.js";
import { tmpdir } from "node:os";
import { basename, dirname, extname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { normalizeComposition, selectScene } from "../normalize/index.js";
import { parseDuration, parsePixels } from "../normalize/unit-parser.js";
import { prestageRemoteAssets, KINO_VERSION, defaultAssetCacheDir } from "../remote/index.js";
import { isTtsSpec, synthesizeToWav, stageTts } from "../tts/piper.js";
import { packKino } from "../artifact/index.js";
import { buildAnimationExpressions } from "../animation/index.js";
import { buildSceneBackground } from "./background.js";
import { buildTextFilter, buildKaraokeFilters, hasCaptionWords } from "./elements/text.js";
import { escapeFFmpegStr } from "./position.js";
import { buildMediaScaleFilter, applyMediaOverlay, buildChromaKeyFilter, buildChromaKeyCudaFilter, setZoomMode, resolveZoomMode } from "./elements/media.js";
import { applyBlendAndMask, needsBlendPass, hasMask, isPolygonMask, writePolygonMaskPng } from "./elements/blend.js";
import { buildMotionBlurLayer, resolveMotionBlur } from "./elements/motion-blur.js";
import { buildBlurFilter, resolveBlur } from "./elements/blur.js";
import { resolveLayerTransition, layerFadeExpression, layerTransitionFilters, isIdentityFade, resolveHandover, handoverOffset, handoverAlpha, PAIRABLE_TYPES } from "./elements/transition.js";
import type { HandoverHalf } from "./elements/transition.js";

/**
 * Resolve every `transitionTo` link in a scene.
 *
 * An element can take part in TWO handovers — arriving as one link's target and
 * leaving on its own — so each side is accumulated separately. Storing one half
 * per element made the second link overwrite the first, which put the incoming
 * layer at a full-width offset for the whole shot before its own handover (it
 * sat off-screen and then slid in at the wrong time).
 */
function resolveSceneHandovers(
  elements: any[],
  sceneDur: number
): Map<object, { in?: HandoverHalf; out?: HandoverHalf }> {
  const map = new Map<object, { in?: HandoverHalf; out?: HandoverHalf }>();
  if (!elements.some((e) => e?.transitionTo)) return map;

  const byId = new Map<string, any>();
  for (const e of elements) if (e?.id) byId.set(String(e.id), e);

  const slot = (el: object) => {
    let s = map.get(el);
    if (!s) {
      s = {};
      map.set(el, s);
    }
    return s;
  };

  for (const e of elements) {
    const link = e?.transitionTo;
    if (!link) continue;
    if (!PAIRABLE_TYPES.has(link.type)) {
      console.warn(
        `[kino] transitionTo: "${link.type}" cannot pair two layers on the ffmpeg engine; only slideLeft/Right/Up/Down can (pageFlip/pageFlipUp pair in the frame engine only). Skipped.`
      );
      continue;
    }
    const target = byId.get(String(link.id));
    if (!target) {
      console.warn(`[kino] transitionTo on "${e.id ?? "(no id)"}" names "${link.id}", which is not in this scene. Skipped.`);
      continue;
    }
    const start = parseDuration(e.startAt) ?? 0;
    const dur = parseDuration(e.duration);
    const end = dur !== undefined ? start + dur : sceneDur;
    const pair = resolveHandover(link, start, end);
    if (!pair) {
      console.warn(`[kino] transitionTo on "${e.id ?? "(no id)"}" has no time to run in. Skipped.`);
      continue;
    }
    slot(e).out = pair.outgoing;
    slot(target).in = pair.incoming;
  }
  return map;
}
import type { ChromaKey } from "./elements/media.js";
import type { ColorAdjust } from "../types/elements.js";
import { renderHtmlBatchSync } from "./elements/html.js";
import { isTakumiMarkup } from "../remote/takumi.js";
import { rasterRect, rasterEllipse, rasterLine } from "./elements/shapes.js";
import { buildColorFilter, isNeutralColor } from "./elements/color.js";
import { buildTransitionPipeline } from "./transitions.js";
import { buildAudioMix } from "./audio.js";
import { resolveKeptRanges, type CutRange } from "./cut-ranges.js";
import { atempoChain, setptsExpr } from "./speed.js";
import { resolveEncoderSync, buildEncoderFlags } from "./encoder-flags.js";
import { resolvePreviewHeight } from "../types/render.js";
import { scratchDir } from "./scratch.js";

/**
 * Longest filtergraph passed on the command line.
 *
 * Windows stores a command line in a 16-bit length field, so `CreateProcess`
 * rejects anything past 32,767 characters with ENAMETOOLONG. POSIX uses
 * ARG_MAX (~2 MB, shared with the environment).
 *
 * The Windows figure leaves headroom for the rest of the argv — inputs, encoder
 * flags, output path — under that ceiling. A graph between the two numbers is
 * the case that used to fail: too long to spawn, too short to be written out.
 */
const FILTERGRAPH_ARG_LIMIT = process.platform === "win32" ? 30_000 : 100_000;
const FILTERGRAPH_SCRIPT_NAME = "filtergraph.txt";
import type {
  KinoComposition,
  RenderOptions,
  CompileResult,
  NormalizedHtmlElement,
  NormalizedImageElement,
  NormalizedVideoElement,
  NormalizedTextElement,
  NormalizedShapeElement,
} from "../types/index.js";

// Walk up to the package root: unbundled this module sits at `src/pipeline/`,
// in the tsup bundle at `dist/`. Assuming either depth misses the other and
// leaves `defaultFontRef` undefined, which does not fail — drawtext silently
// uses its own default font instead of the bundled one. The file is
// `Inter-Regular.ttf`; the old `inter-regular.ttf` never existed.
const DEFAULT_FONT_PATH = (() => {
  let dir = resolve(
    typeof __dirname !== "undefined" ? __dirname : dirname(fileURLToPath(import.meta.url))
  );
  for (let i = 0; i < 5; i++) {
    for (const name of ["Inter-Regular.ttf", "inter-regular.ttf"]) {
      const path = join(dir, "assets", name);
      if (existsSync(path)) return path;
    }
    dir = dirname(dir);
  }
  return undefined;
})();

/**
 * The bundled font, or undefined when the build has no `assets/` copy.
 *
 * Exported because `captionImages` needs the same fallback: a `drawtext`
 * without `fontfile` asks fontconfig for a default, and a host without a
 * fontconfig setup (Windows, minimal Linux containers) makes ffmpeg **crash**
 * with an access violation rather than return an error. See `captions/index.ts`.
 */
export function defaultFontPath(): string | undefined {
  return DEFAULT_FONT_PATH;
}

/**
 * Re-expresses an element's geometry in preview space.
 *
 * A preview composites on a smaller frame, so an element's `width`, `height`,
 * `x` and `y` all have to be scaled by the same ratio or the layout drifts —
 * a centred element would sit off-centre, and a full-frame panel would spill
 * past the edge. Scaling the numbers keeps `overlay`'s `main_w - overlay_w`
 * centring correct, which inserting a `scale=` filter would not.
 *
 * Returns `{}` at ratio 1, so a full render is byte-identical to before.
 */
function previewScale(
  elem: { width?: unknown; height?: unknown; x?: unknown; y?: unknown },
  ratio: number
): Record<string, number> {
  if (ratio >= 1) return {};
  const scale = (v: unknown): number | undefined => {
    if (typeof v !== "string" && typeof v !== "number") return undefined;
    const n = parsePixels(v);
    if (n === undefined || n === null) return undefined;
    return Math.max(1, Math.round(n * ratio));
  };
  const out: Record<string, number> = {};
  const w = scale(elem.width);
  const h = scale(elem.height);
  const x = scale(elem.x);
  const y = scale(elem.y);
  if (w !== undefined) out.width = w;
  if (h !== undefined) out.height = h;
  if (x !== undefined) out.x = x;
  if (y !== undefined) out.y = y;
  return out;
}

/**
 * End of a still element's on-screen window, in seconds from the scene start,
 * or `undefined` when it cannot be bounded.
 *
 * Returns `undefined` — meaning "no trim" — unless the element has an explicit
 * `duration`. An element that runs to the end of its scene is already bounded
 * by the scene's own length, and one with neither option is visible throughout,
 * so trimming either would be guesswork. The overlay's `enable=between()`
 * remains the authority on visibility; this only stops needless decoding.
 */
function stillWindow(
  elem: { startAt?: number | string; duration?: number | string },
  sceneDur: number
): string | undefined {
  const dur = parseDuration(elem.duration);
  if (dur === undefined) return undefined;
  const start = parseDuration(elem.startAt) ?? 0;
  const end = Math.min(sceneDur, start + dur);
  if (!(end > 0)) return undefined;
  // Fixed precision: a long float here bloats the filtergraph, and the graph is
  // already the thing that overflows Windows' command line.
  return end.toFixed(3);
}

function addFFmpegInput(
  inputs: string[],
  src: string,
  options: { loop?: boolean; streamLoop?: boolean; seek?: number; rawSize?: string } = {}
): void {
  if (options.streamLoop) inputs.push("-stream_loop", "-1");
  if (options.seek !== undefined && options.seek > 0) inputs.push("-ss", String(options.seek));
  // A raw still loops a decoded buffer: the JPEG is decoded once, not per frame.
  if (options.loop) {
    if (options.rawSize) {
      inputs.push("-f", "rawvideo", "-pix_fmt", "rgba", "-s", options.rawSize, "-stream_loop", "-1");
    } else {
      inputs.push("-loop", "1");
    }
  }
  if (src.startsWith("http://") || src.startsWith("https://")) {
    inputs.push(
      "-user_agent",
      `Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Safari/537.36 Kino/${KINO_VERSION}`
    );
  }
  inputs.push("-i", src);
}

/**
 * Decode a still to raw RGBA once, so the filtergraph can loop the buffer
 * instead of asking ffmpeg to re-decode the JPEG for every frame.
 *
 * `-loop 1 -i panel.jpg` decodes the image on every output frame. A 3.5s hold
 * at 30fps is 105 decodes of the same pixels. Decoding to raw costs one decode
 * plus a larger file in the staging dir, and the loop then copies bytes.
 *
 * Measured on a 1200x1758 JPEG, 300 frames: 2.30s -> 0.67s.
 * Returns the raw file name and its `WxH`, or undefined if the probe failed.
 */
function decodeStillToRaw(
  src: string,
  stagingDir: string,
  counter: number
): { name: string; size: string } | undefined {
  const probe = spawnSync(getFFmpegBinaryPath(), [
    "-hide_banner",
    "-v",
    "error",
    "-i",
    src,
    "-f",
    "rawvideo",
    "-pix_fmt",
    "rgba",
    join(stagingDir, `still-${counter}.raw`),
  ]);
  if (probe.status !== 0) return undefined;

  const info = spawnSync(getFFmpegBinaryPath(), ["-hide_banner", "-i", src], { encoding: "utf8" });
  const text = `${info.stderr ?? ""}`;
  const dims = text.match(/,\s(\d{2,5})x(\d{2,5})[\s,]/);
  if (!dims) return undefined;
  return { name: `still-${counter}.raw`, size: `${dims[1]}x${dims[2]}` };
}

export function compile(composition: KinoComposition, options?: Partial<RenderOptions>): CompileResult {
  let norm = normalizeComposition(composition);
  if (options?.scene) norm = selectScene(norm, options.scene);
  const { width, height, duration, fps } = norm;
  const output = options?.output || "./out.mp4";

  const stagingDir = scratchDir("stage-", { outputPath: output, ram: options?.ram });
  const assetNames = new Map<string, string>();
  let assetCounter = 0;
  let rawStillCounter = 0;

  const assetCacheDir =
    options?.assetCache === false
      ? undefined
      : options?.assetCacheDir ?? defaultAssetCacheDir();

  const remoteAssets = prestageRemoteAssets(stagingDir, norm, {
    cache: options?.assetCache,
    cacheDir: options?.assetCacheDir,
  });

  let defaultFontRef: string | undefined;
  if (DEFAULT_FONT_PATH) {
    defaultFontRef = "inter-regular.ttf";
    copyFileSync(DEFAULT_FONT_PATH, join(stagingDir, defaultFontRef));
  }

  const stageAsset = (src: string): string => {
    if (src.startsWith("yt:")) {
      throw new Error(
        `'${src}' uses the yt: prefix, which kino does not support. Use a local file path or an http(s) URL instead.`
      );
    }
    if (src.startsWith("http://") || src.startsWith("https://")) {
      const staged = remoteAssets.map.get(src);
      if (staged) return staged;
      throw new Error(`Remote asset was not staged at compile time: ${src}`);
    }
    const existing = assetNames.get(src);
    if (existing) return existing;
    if (!existsSync(src)) return src;
    const name = `asset-${++assetCounter}${extname(src) || ".bin"}`;
    copyFileSync(src, join(stagingDir, name));
    assetNames.set(src, name);
    return name;
  };

  const inputs: string[] = [];
  const filterComplex: string[] = [];
  let inputIndex = 0;

  const allHtmlElements = norm.elements.filter(
    (elem): elem is NormalizedHtmlElement => elem.type === "html"
  );
  // `tak:` markup goes to Takumi and never touches a browser; everything else
  // takes the existing Chrome/Obscura path unchanged.
  const htmlElements = allHtmlElements.filter((elem) => !isTakumiMarkup(elem.html));
  const htmlPaths = renderHtmlBatchSync(
    htmlElements as any,
    stagingDir,
    options?.browserPath,
    options?.browser,
    options?.browserUrl
  );
  const htmlPathMap = new Map(htmlElements.map((elem, index) => [elem, htmlPaths[index]]));
  // Takumi is async; compile() is sync, so this is resolved by the caller before
  // compile runs. See `renderTakumiBatch`.
  // Keyed by index in `norm.elements`, not by element identity: the caller
  // normalized separately and built its own objects.
  const takumiPathMap = (options?.takumiRenders ?? new Map<number, string>()) as Map<number, string>;
  const takumiIndexByElement = new Map<NormalizedHtmlElement, number>();
  norm.elements.forEach((el, index) => {
    if (el.type === "html" && isTakumiMarkup(el.html)) takumiIndexByElement.set(el, index);
  });
  // Pre-scaled stills, same index convention: the caller resampled each still
  // to its drawn size once, so the graph's scale becomes a same-size copy
  // instead of a per-frame resample of the looped source.
  const prescaledPathMap = (options?.prescaledAssets ?? new Map<number, string>()) as Map<number, string>;
  const prescaledIndexByElement = new Map<object, number>();
  norm.elements.forEach((el, index) => {
    if (el.type === "image") prescaledIndexByElement.set(el, index);
  });

  // Shapes are static, so each is drawn once to a PNG and then overlaid by the
  // image path. No browser, no second rendering model.
  const shapeElements = norm.elements.filter(
    (elem): elem is NormalizedShapeElement => elem.type === "shape"
  );
  const shapePathMap = new Map<NormalizedShapeElement, string>();
  shapeElements.forEach((shape, index) => {
    const out = join(stagingDir, `shape-${index}.png`);
    const width = Math.max(1, Math.round(shape.width));
    const height = Math.max(1, Math.round(shape.height));
    const opts = { out, width, height, workDir: stagingDir, ffmpegPath: options?.ffmpegPath };
    if (shape.shape === "ellipse") {
      rasterEllipse(opts, { fill: shape.fill, stroke: shape.stroke, strokeWidth: shape.strokeWidth });
    } else if (shape.shape === "line") {
      rasterLine(opts, {
        x1: shape.x1 ?? 0,
        y1: shape.y1 ?? 0,
        x2: shape.x2 ?? width,
        y2: shape.y2 ?? height,
        stroke: shape.stroke ?? shape.fill ?? "#ffffff",
        strokeWidth: shape.strokeWidth ?? 2,
      });
    } else {
      rasterRect(opts, {
        fill: shape.fill,
        stroke: shape.stroke,
        strokeWidth: shape.strokeWidth,
        radius: shape.radius,
      });
    }
    shapePathMap.set(shape, out);
  });

  try {
    // A preview is downscaled at the source, not at the output.
    //
    // Appending `scale=-2:H` after the whole graph (Stage 3b) meant every scene,
    // transition and overlay ran at full resolution and the result was thrown
    // away at the end — a 144p preview cost 1080p work. Downscaling each element
    // and background on entry makes the per-frame cost scale with the preview
    // size, which is what makes `--preview` a usable iteration tool.
    //
    // The scene graph itself is unchanged: same elements, same order, same
    // timings. Only the pixel grid they are composited on differs, so a preview
    // still shows what the full render will.
    const previewHeight = resolvePreviewHeight(options?.preview);
    const pw = previewHeight !== undefined ? Math.max(2, Math.round((width * previewHeight) / height / 2) * 2) : width;
    const ph = previewHeight !== undefined ? previewHeight : height;

    // Resample on the GPU when this machine can.
    //
    // Default OFF: measured *slower* end to end (44.5s vs 39.1s on a 36s 1080p
    // bench) despite `scale_cuda` winning 3x in isolation. `zoompan` and
    // `drawtext` are CPU-only, so every element pays an upload and a download
    // per frame, and that round trip costs more than the resize saves. Opt in
    // with `scaleCuda: true` when the graph has no CPU-only filters in the
    // chain — a pure still compositing pipeline, for instance.
    const useScaleCuda =
      options?.scaleCuda === true && hasScaleCuda(getFFmpegBinaryPath(options?.ffmpegPath));
    // The key rides the same opt-in: `chromakey_cuda` measured ~4x faster than
    // the CPU key at 1080p (2.1s vs 9.1s over 300 frames, 2026-12-07), with
    // alpha parity. It costs a yuv420p round trip before the key, so it is
    // not a silent default either — same `scaleCuda` flag, same probe family.
    const useChromakeyCuda =
      useScaleCuda && hasChromakeyCuda(getFFmpegBinaryPath(options?.ffmpegPath));

    // Which filter a scale ramp uses. `zoompan`'s integer crop offsets judder on
    // a slow push, so small deltas go through `scale=…:eval=frame` instead. See
    // `zoompanExpression` in elements/media.ts.
    setZoomMode(resolveZoomMode(options?.zoomMode));

    // ── Stage 1: Per-scene backgrounds ──────────────────────────────────────
    const sceneBgPads: string[] = [];

    for (let i = 0; i < norm.scenes.length; i++) {
      const scene = norm.scenes[i];
      const bgPad = `[bg_scene_${i}]`;
      const currInputIdx = inputIndex++;

      buildSceneBackground(inputs, filterComplex, scene.background, pw, ph, fps, scene.duration, bgPad, currInputIdx, {
        stageAsset,
        addFFmpegInput,
      });

      sceneBgPads.push(bgPad);
    }

    // ── Stage 2: Composite each scene (background + elements) ────────────────
    const useTextFiles = !options?.unsafeInlineText;
    const videoElemAudioPads: string[] = [];
    const sceneCompPads: string[] = [];
    let globalElemIdx = 0;

    for (let sIdx = 0; sIdx < norm.scenes.length; sIdx++) {
      const scene = norm.scenes[sIdx];
      const sceneDur = scene.duration;
      let lastScenePad = sceneBgPads[sIdx];

      // Sort elements by zIndex (stable)
      const sceneElems = (scene.elements || [])
        .map((elem, index) => ({ elem, index }))
        .sort((a, b) => {
          const za = a.elem.zIndex === undefined ? a.index : Math.max(0, a.elem.zIndex);
          const zb = b.elem.zIndex === undefined ? b.index : Math.max(0, b.elem.zIndex);
          return za - zb;
        })
        .map(({ elem }) => elem);

      // Paired handovers (`transitionTo`) are resolved once per scene, before
      // the element loop, because each side needs the *other* layer's window to
      // share one clock. Resolving them per element is what a plain `transition`
      // does, and it is why an outgoing panel currently sits still while the
      // incoming one slides over it.
      const handovers = resolveSceneHandovers(sceneElems, sceneDur);

      for (const elem of sceneElems) {
        const elemIdx = ++globalElemIdx;
        const isImage = elem.type === "image" || elem.type === "html" || elem.type === "shape";
        const isVideo = elem.type === "video";

        if (isImage || isVideo) {
          const media =
            elem.type === "html"
              ? ({
                  ...elem,
                  type: "image",
                  src:
                    htmlPathMap.get(elem as NormalizedHtmlElement) ??
                    takumiPathMap.get(takumiIndexByElement.get(elem as NormalizedHtmlElement)!) ??
                    (() => {
                      throw new Error(
                        "`tak:` markup reached compile() without a pre-rendered PNG. " +
                          "Render through render() or exportComposition(), which run Takumi first."
                      );
                    })(),
                } as NormalizedImageElement)
              : elem.type === "shape"
                ? ({ ...elem, type: "image", src: shapePathMap.get(elem)! } as NormalizedImageElement)
                : (() => {
                    const e = elem as NormalizedImageElement | NormalizedVideoElement;
                    if (e.type !== "image") return e;
                    const idx = prescaledIndexByElement.get(e);
                    const pre = idx !== undefined ? prescaledPathMap.get(idx) : undefined;
                    return pre ? { ...e, src: pre } : e;
                  })();
          const currInputIdx = inputIndex++;

          if (isVideo) {
            const vid = elem as NormalizedVideoElement;
            addFFmpegInput(inputs, stageAsset(vid.src), { seek: vid.trimStart, streamLoop: vid.loop });
          } else {
            // Loop a still so it has a frame for the whole timeline. Without
            // this the input is a single frame at t=0, and the `fps=` below
            // resamples that one frame into nothing — the overlay then finds no
            // image to place and every static image renders invisible.
            addFFmpegInput(inputs, stageAsset(media.src), { loop: true });
          }

          // Preview space: a preview composites on a smaller frame, so an
          // element's size *and* its position have to be scaled by the same
          // ratio. Scaling only the size left the panel at its 1920-wide `x`
          // inside a 640-wide frame, which pushed it off the right edge — the
          // measured error was 213px, with the panel clipped at the frame edge.
          //
          // This one value feeds the scale filter, the overlay position, the
          // animation expressions and the still-window trim, so they cannot
          // disagree about which coordinate space they are in.
          const previewMedia = pw === width ? media : { ...media, ...previewScale(media, pw / width) };

          // A shape is a PNG with transparency around the drawn region; `media`
          // is already `type: "image"` by here, so the flag has to be passed.
          // Colour adjustment runs after scaling and before any key, so the
          // numbers mean the same thing regardless of the element's size.
          const colorFilter = isNeutralColor((elem as { grade?: ColorAdjust }).grade)
            ? ""
            : buildColorFilter((elem as { grade?: ColorAdjust }).grade, stageAsset);
          // Blur is a per-element pixel filter like `grade`, so it chains in the
          // same place: after scaling (so `sigma` is in drawn pixels) and before
          // any chroma key. A preview renders a smaller frame, so the same sigma
          // would be a heavier blur relative to the picture; it is skipped there
          // rather than scaled, because a preview is a guide, not the output.
          const elemBlur = resolveBlur((elem as { blur?: number | { sigma?: number; layers?: number } }).blur);
          const blurFilter = elemBlur && pw === width ? buildBlurFilter(elemBlur) : "";
          const scaleFilter =
            buildMediaScaleFilter({
              ...previewMedia,
              cuda: useScaleCuda,
              preserveAlpha:
                elem.type === "shape" ||
                (elem as NormalizedVideoElement).preserveAlpha ||
                undefined,
            }) +
            (colorFilter ? `,${colorFilter}` : "") +
            (blurFilter ? `,${blurFilter}` : "");
          const ax = buildAnimationExpressions(previewMedia, "t");
          // RGBA from the scale filter onward; never re-format to yuv420p or the
          // alpha is dropped. Shapes need this without a chroma key, so the two
          // concerns are separate. A blurred element needs it too: `gblur` on an
          // opaque layer blurs the element's edges into a black rectangle rather
          // than into transparency.
          const keyed = (media as { chromaKey?: unknown }).chromaKey !== undefined;
          const needsAlpha =
            keyed ||
            elem.type === "shape" ||
            !!blurFilter ||
            !!(elem as NormalizedVideoElement).preserveAlpha;
          const keyFilter = keyed
            ? `,${useChromakeyCuda
                ? buildChromaKeyCudaFilter((media as { chromaKey: ChromaKey }).chromaKey)
                : buildChromaKeyFilter((media as { chromaKey: ChromaKey }).chromaKey)}`
            : "";
          const outFormat = needsAlpha ? "rgba" : "yuv420p";

          let startPad: string;
          if (isVideo) {
            const vid = elem as NormalizedVideoElement;
            const elemStart = vid.startAt ?? 0;
            const elemDur = vid.duration ?? Math.max(0, sceneDur - elemStart);
            const fitPad = `[vid_fit_${elemIdx}]`;

            // A cut clip is rendered as several `atrim` pieces joined with
            // `concat`. The picture and the sound are built from the *same*
            // kept ranges, because cutting one and not the other is a desync
            // that no frame check would catch.
            const kept = resolveKeptRanges({
              cuts: vid.cuts as CutRange[] | undefined,
              keep: vid.keep as CutRange[] | undefined,
            });
            const isCut = kept.length > 1 || (kept.length === 1 && kept[0].start > 0);

            // Speed retimes picture and sound together. `setpts` moves the
            // picture, `atempo` time-stretches the sound so a faster clip keeps
            // its pitch. The element's duration shrinks by the same factor.
            const speed = vid.speed ?? 1;
            const speedPts = setptsExpr(speed);
            const speedAtempo = atempoChain(speed);

            if (isCut && kept.length === 0) {
              throw new Error(
                `Video element '${vid.id ?? elemIdx}' has cuts that remove the whole clip.`
              );
            }

            if (isCut) {
              const pieces = kept
                .map((r, n) => {
                  const vt = `[vid_cut_v_${elemIdx}_${n}]`;
                  const at = `[vid_cut_a_${elemIdx}_${n}]`;
                  const end = Number.isFinite(r.end) ? r.end : undefined;
                  filterComplex.push(
                    `[${currInputIdx}:v]trim=start=${r.start}${end !== undefined ? `:end=${end}` : ""},${speedPts ? `setpts=${speedPts},` : "setpts=PTS-STARTPTS,"}setsar=1${vt}`
                  );
                  filterComplex.push(
                    `[${currInputIdx}:a]atrim=start=${r.start}${end !== undefined ? `:end=${end}` : ""},asetpts=PTS-STARTPTS${speedAtempo.length ? `,${speedAtempo.join(",")}` : ""}${at}`
                  );
                  return { v: vt, a: at };
                });
              const vIn = pieces.map((p) => p.v).join("");
              const aIn = pieces.map((p) => p.a).join("");
              const vJoined = `[vid_cutj_v_${elemIdx}]`;
              const aJoined = `[vid_cutj_a_${elemIdx}]`;
              filterComplex.push(`${vIn}concat=n=${pieces.length}:v=1:a=0${vJoined}`);
              filterComplex.push(`${aIn}concat=n=${pieces.length}:v=0:a=1${aJoined}`);

              filterComplex.push(
                `${vJoined}${scaleFilter},trim=duration=${elemDur},setpts=PTS-STARTPTS+${elemStart}/TB,fps=${fps},setsar=1,format=${outFormat}${keyFilter}${fitPad}`
              );
              startPad = fitPad;

              if (vid.volume !== undefined && vid.volume > 0) {
                const aPad = `[vid_a_${elemIdx}]`;
                const afs: string[] = [`atrim=duration=${elemDur}`, `asetpts=PTS-STARTPTS`];
                if (vid.volume !== 1.0) afs.push(`volume=${vid.volume}`);
                const aStart = vid.startTime ?? scene.startTime + elemStart;
                if (aStart > 0) {
                  const delayMs = Math.round(aStart * 1000);
                  afs.push(`adelay=${delayMs}|${delayMs}`);
                }
                filterComplex.push(`${aJoined}${afs.join(",")}${aPad}`);
                videoElemAudioPads.push(aPad);
              }
            } else {
              filterComplex.push(
                `[${currInputIdx}:v]${scaleFilter},trim=duration=${elemDur},${speedPts ? `setpts=${speedPts}+${elemStart}/TB` : `setpts=PTS-STARTPTS+${elemStart}/TB`},fps=${fps},setsar=1,format=${outFormat}${keyFilter}${fitPad}`
              );
              startPad = fitPad;

              if (vid.volume !== undefined && vid.volume > 0) {
                const aPad = `[vid_a_${elemIdx}]`;
                const afs: string[] = [`atrim=duration=${elemDur}`, `asetpts=PTS-STARTPTS`, ...speedAtempo];
                if (vid.volume !== 1.0) afs.push(`volume=${vid.volume}`);
                const aStart = vid.startTime ?? scene.startTime + elemStart;
                if (aStart > 0) {
                  const delayMs = Math.round(aStart * 1000);
                  afs.push(`adelay=${delayMs}|${delayMs}`);
                }
                filterComplex.push(`[${currInputIdx}:a]${afs.join(",")}${aPad}`);
                videoElemAudioPads.push(aPad);
              }
            }
          } else {
            const basePad = `[img_base_${elemIdx}]`;
            // A still loops for the whole timeline, so without a bound it keeps
            // decoding long after its element is off screen. `enable=between()`
            // in the overlay only hides the result; ffmpeg still runs the whole
            // branch every frame. Trimming to the element's own window drops the
            // work — a panel on screen for 6s in a 238s timeline used to cost
            // 238s of decode.
            //
            // The trim is deliberately on the filter, not `-t` on the input:
            // inputs stay exactly as they were, so a mis-sized window can only
            // shorten one layer, never starve a later scene (see the black-frame
            // regression in paper-ghost findings, 2026-11-20).
            //
            // `setpts` rebases the trimmed output to t=0 so the overlay still
            // sees the still at the scene's own clock. Trimming never moves it:
            // the first frame is at t=0 and the overlay's `enable` decides
            // visibility.
            const stillWin = stillWindow(previewMedia, sceneDur);
            const trimFilter = stillWin ? `,trim=end=${stillWin}` : "";
            filterComplex.push(
              `[${currInputIdx}:v]${scaleFilter},fps=${fps}${trimFilter},setpts=PTS-STARTPTS,settb=AVTB${keyFilter}${basePad}`
            );
            startPad = basePad;
          }

          const elemBlend = (elem as { blend?: any; mask?: any; motionBlur?: any; transition?: any });
          const blur = resolveMotionBlur(elemBlend.motionBlur);
          // A layer transition is an alpha ramp over the element's own window,
          // so it has to reach the same `geq` pass an animated opacity uses. It
          // composes with `animation.opacity` by multiplying the two, and it
          // keeps a blend/mask layer on the full-frame canvas path, because the
          // ramp has to run where the element sits, not on the raw input.
          const layerTransition = resolveLayerTransition(elemBlend.transition);
          const ho = handovers.get(elem as unknown as object);
          if (layerTransition) {
            const startVal = parseDuration((elem as { startAt?: string | number }).startAt) ?? 0;
            const elemDur = parseDuration((elem as { duration?: string | number }).duration);
            const endVal = elemDur !== undefined ? startVal + elemDur : sceneDur;
            const tf = layerTransitionFilters(layerTransition, startVal, endVal, 0, sceneDur);
            // A scene-anchored transition keeps the layer alive to the scene's
            // end. The overlay's `enable` and the trim both have to agree with
            // the ramps, so the effective window is computed once and handed to
            // the media layer rather than each recomputing it from the element.
            if (layerTransition.anchor === "scene" && endVal < sceneDur) {
              (elem as { transitionWindow?: { start: number; end: number } }).transitionWindow = {
                start: startVal,
                end: sceneDur,
              };
            }
            if (!isIdentityFade(tf.alpha)) {
              const prev = ax.opacity;
              ax.opacity = prev ? `(${prev})*(${tf.alpha})` : tf.alpha;
            }
            // Slides and pushes move the layer. They add to any authored
            // `animation.x`/`y` rather than replacing it, so a panel can slide
            // in and still drift.
            if (tf.dx) ax.tx = ax.tx ? `(${ax.tx})+(${tf.dx})` : tf.dx;
            if (tf.dy) ax.ty = ax.ty ? `(${ax.ty})+(${tf.dy})` : tf.dy;
            if (tf.shade) ax.shade = tf.shade;
            const downgraded = layerTransition.downgraded;
            if (downgraded.length) {
              const list = downgraded.map((d) => `${d.direction}:${d.from}->${d.to}`).join(", ");
              console.warn(`[kino] element transition downgraded to fade (${list}).`);
            }
          }
          // Computed *after* the transition folds into `ax.opacity`: a layer
          // with only a transition and no `animation` still has to take the
          // animated path, or the ramp is never emitted.
          if (ho) {
            // A paired handover overrides the layer's own transition: the two
            // layers share one clock and one easing, and the offset is measured
            // in frame widths so a narrow panel and a wide one travel together.
            // An element can carry BOTH ends, on DIFFERENT axes — it can arrive
            // on a vertical slide and leave on a horizontal one — so each half
            // is applied to its own axis. Folding them into one axis put the
            // horizontal offset on `y` and the vertical handover jumped 1073px.
            const apply = (half: HandoverHalf, side: "in" | "out") => {
              const off = handoverOffset(half, side);
              if (!off) return;
              const axis = half.type === "slideLeft" || half.type === "slideRight" ? "x" : "y";
              if (axis === "x") ax.tx = ax.tx ? `(${ax.tx})+(${off})` : `(${off})`;
              else ax.ty = ax.ty ? `(${ax.ty})+(${off})` : `(${off})`;
            };
            if (ho.in) apply(ho.in, "in");
            if (ho.out) apply(ho.out, "out");
            const a = ho.out ? handoverAlpha(ho.out, "out") : handoverAlpha(ho.in!, "in");
            ax.opacity = ax.opacity ? `(${ax.opacity})*(${a})` : a;
          }
          const hasAnimation = !!(ax.opacity || ax.tx || ax.ty || ax.scale || ax.shade);
          const needsMaskInput = !!(elemBlend.mask?.src || isPolygonMask(elemBlend.mask));
          let maskInputIdx: number | undefined;
          if (needsMaskInput) {
            if (elemBlend.mask?.src) {
              maskInputIdx = inputIndex++;
              addFFmpegInput(inputs, stageAsset(elemBlend.mask.src), { loop: true });
            } else if (isPolygonMask(elemBlend.mask)) {
              const mattePath = join(stagingDir, "assets", `mask-${elemIdx}.png`);
              writePolygonMaskPng(elemBlend.mask!.points as Array<[number, number]>, pw, ph, mattePath, !!elemBlend.mask!.invert);
              maskInputIdx = inputIndex++;
              addFFmpegInput(inputs, stageAsset(mattePath), { loop: true });
            }
          }

          if (blur) {
            // Sample the element's transform across the shutter, average, then
            // composite once. Only this element's layer is sampled, so cost
            // scales with blurred elements rather than with the composition.
            const blurredPad = buildMotionBlurLayer(
              filterComplex, elemIdx, startPad, previewMedia,
              ax, hasAnimation, sceneDur, width, height, fps, blur
            );
            lastScenePad = applyBlendAndMask(
              filterComplex, elemIdx, blurredPad, lastScenePad, true,
              { blend: elemBlend.blend, mask: elemBlend.mask }, {}, false,
              sceneDur, width, height, fps, maskInputIdx
            );
          } else if (needsBlendPass(elemBlend.blend) || hasMask(elemBlend.mask)) {
            lastScenePad = applyBlendAndMask(
              filterComplex, elemIdx, startPad, lastScenePad, false, previewMedia, ax, hasAnimation,
              sceneDur, pw, ph, fps, maskInputIdx
            );
          } else {
            lastScenePad = applyMediaOverlay(
              filterComplex, elemIdx, startPad, previewMedia, ax, hasAnimation, sceneDur, lastScenePad,
              { width: pw, height: ph, fps }, needsAlpha
            );
          }
        } else {
          // Text element
          const item = elem as NormalizedTextElement;
          const textOutPad = `[v_layer_${elemIdx}]`;
          const elemBlend = (elem as { blend?: any; mask?: any; motionBlur?: any; transition?: any });
          const textBlur = resolveMotionBlur(elemBlend.motionBlur);
          // Text can fade in and out like any layer. `drawtext` paints onto its
          // input, so the ramp is applied to a painted layer on a transparent
          // canvas rather than to the frame underneath.
          const textTransition = resolveLayerTransition(elemBlend.transition);
          let textFade: string | undefined;
          if (textTransition) {
            const tStart = parseDuration((elem as { startAt?: string | number }).startAt) ?? 0;
            const tDur = parseDuration((elem as { duration?: string | number }).duration);
            const tEnd = tDur !== undefined ? tStart + tDur : sceneDur;
            const tf = layerTransitionFilters(textTransition, tStart, tEnd, 0, sceneDur);
            // Text has no offset-animation path, so a slide cannot move it. Its
            // alpha mask still applies, so a `slide*` on text degrades to the
            // fade it is built from rather than to nothing.
            if (!isIdentityFade(tf.alpha)) textFade = tf.alpha;
          }
          const special = needsBlendPass(elemBlend.blend) || hasMask(elemBlend.mask) || !!textBlur || !!textFade;

          // `drawtext` paints onto its input, so blending or masking text means
          // giving it a blank transparent frame to paint on and compositing the
          // result — the same treatment media elements get.
          let inPad: string;
          if (special) {
            const canvas = `[txt_canvas_${elemIdx}]`;
            filterComplex.push(
              `color=c=black@0.0:s=${pw}x${ph}:r=${fps}:d=${sceneDur},format=rgba,settb=AVTB${canvas}`
            );
            inPad = canvas;
          } else {
            inPad = lastScenePad.startsWith("[") ? lastScenePad : `[${lastScenePad}]`;
          }

          // Text is drawn straight onto the frame, so a preview has to shrink
          // the font and move the position with it — otherwise the text is full
          // size on a tiny canvas and runs off the edge.
          const previewText = previewScale({ width: item.fontSize, x: item.x, y: item.y }, pw / width);
          const textItem =
            pw === width
              ? item
              : {
                  ...item,
                  fontSize: previewText.width ?? item.fontSize,
                  x: previewText.x ?? item.x,
                  y: previewText.y ?? item.y,
                };
          const filter = buildTextFilter(textItem, elemIdx, stagingDir, sceneDur, useTextFiles, defaultFontRef, stageAsset);
          // Frame-engine-only text options: drawtext has no axis for them, so
          // warn rather than silently rendering differently from `engine: "frames"`.
          for (const opt of ["fontStyle", "letterSpacing", "uppercase", "underline"] as const) {
            if ((item as unknown as Record<string, unknown>)[opt] !== undefined) {
              console.warn(`[kino] text option "${opt}" is only supported by the frame engine (engine: "frames"); ignored here.`);
            }
          }

          if (hasCaptionWords(item)) {
            // Karaoke captions need the line drawn dim plus a per-word
            // highlight pass; that is a sub-graph, not a single filter.
            const textRef = useTextFiles
              ? `textfile='${escapeFFmpegStr(`text-${elemIdx}.txt`)}'`
              : undefined;
            filterComplex.push(
              ...buildKaraokeFilters(
                { ...textItem, __textRef: textRef, __frameWidth: pw, __frameHeight: ph },
                filter,
                inPad,
                textOutPad,
                sceneDur
              )
            );
          } else {
            filterComplex.push(`${inPad}${filter}${textOutPad}`);
          }

          if (special) {
            let maskInputIdx: number | undefined;
            if (elemBlend.mask?.src) {
              maskInputIdx = inputIndex++;
              addFFmpegInput(inputs, stageAsset(elemBlend.mask.src), { loop: true });
            } else if (isPolygonMask(elemBlend.mask)) {
              const mattePath = join(stagingDir, "assets", `mask-${elemIdx}.png`);
              writePolygonMaskPng(elemBlend.mask!.points as Array<[number, number]>, pw, ph, mattePath, !!elemBlend.mask!.invert);
              maskInputIdx = inputIndex++;
              addFFmpegInput(inputs, stageAsset(mattePath), { loop: true });
            }
            // Text is painted by drawtext at its final position, so it is
            // already full-frame and needs no second placement. Motion blur
            // runs on the painted layer, same as on a media layer.
            let layerPad = textOutPad;
            if (textFade) {
              const fadePad = `[txt_fade_${elemIdx}]`;
              const oExpr = textFade.replace(/\bt\b/g, "T").replace(/,/g, "\\,");
              filterComplex.push(
                `${layerPad}format=rgba,geq=r='r(X,Y)':g='g(X,Y)':b='b(X,Y)':a='255*(${oExpr})'${fadePad}`
              );
              layerPad = fadePad;
            }
            if (textBlur) {
              const blurPad = `[txt_blur_${elemIdx}]`;
              filterComplex.push(
                `${layerPad}tmix=frames=${Math.max(2, Math.round(textBlur.samples * textBlur.shutter * 2))}${blurPad}`
              );
              layerPad = blurPad;
            }
            lastScenePad = applyBlendAndMask(
              filterComplex, elemIdx, layerPad, lastScenePad, true,
              { blend: elemBlend.blend, mask: elemBlend.mask }, {}, false,
              sceneDur, width, height, fps, maskInputIdx
            );
          } else {
            lastScenePad = textOutPad;
          }
        }
      }

      // Under `align: "after"` the next scene's transition runs *past* the end
      // of this one, so this scene needs material for the blend to read. Freeze
      // its final frame for the transition's length � that is what "the
      // transition plays after the scene" means on screen. Without the hold,
      // xfade's `offset + duration` runs past the end of its first input and
      // ffmpeg stops early, truncating the video.
      //
      // The *incoming* scene needs the same treatment: xfade's output ends with
      // its second input, so a scene of exactly `duration` caps the whole blend
      // and the video comes out short. See the matching hold after the
      // composition loop.
      const next = norm.scenes[sIdx + 1];
      if (next?.align === "after" && next.transition && next.transition.duration > 0) {
        const holdPad = `[scene_hold_${sIdx}]`;
        const src = lastScenePad.startsWith("[") ? lastScenePad : `[${lastScenePad}]`;
        // `tpad` freezes whole frames and rounds down, so holding exactly
        // `duration` leaves the pad short and xfade cannot finish its blend.
        // Hold one frame beyond the target, then trim back to the exact length.
        // `trim=end` is half-open � a frame stamped exactly at `end` is dropped �
        // so the cut sits half a frame past the target and keeps the frame that
        // starts on it.
        const holdFrames = Math.ceil(next.transition.duration * fps) + 1;
        const holdDur = (sceneDur + next.transition.duration + 0.5 / fps).toFixed(3);
        filterComplex.push(
          `${src}tpad=stop_mode=clone:stop_duration=${(holdFrames / fps).toFixed(3)},trim=end=${holdDur}${holdPad}`
        );
        lastScenePad = holdPad;
      }

      // A scene that *arrives* under `"after"` also needs a hold at its end:
      // xfade's output is capped by its second input, so a 1s scene into a
      // 1.3s blend ends the video at 1s + 1s instead of 1s + 0.3s + 1s.
      if (scene.align === "after" && scene.transition && scene.transition.duration > 0) {
        const tailPad = `[scene_tail_${sIdx}]`;
        const src = lastScenePad.startsWith("[") ? lastScenePad : `[${lastScenePad}]`;
        const holdFrames = Math.ceil(scene.transition.duration * fps) + 1;
        const holdDur = (sceneDur + scene.transition.duration + 0.5 / fps).toFixed(3);
        filterComplex.push(
          `${src}tpad=stop_mode=clone:stop_duration=${(holdFrames / fps).toFixed(3)},trim=end=${holdDur}${tailPad}`
        );
        lastScenePad = tailPad;
      }

      sceneCompPads.push(lastScenePad);
    }

    // ── Stage 3: Transitions ─────────────────────────────────────────────────
    let lastVideoPad = buildTransitionPipeline(filterComplex, norm.scenes as any, sceneCompPads, fps);

    // ── Stage 3a: Composition grade ──────────────────────────────────────────
    // One pass over the finished frame, after every scene and transition, so a
    // look holds across the whole video. A preview grades its own smaller frame,
    // so the look is the same, just at lower resolution.
    if (norm.grade && !isNeutralColor(norm.grade)) {
      const gradeFilter = buildColorFilter(norm.grade, stageAsset);
      if (gradeFilter) {
        const src = lastVideoPad.startsWith("[") ? lastVideoPad : `[${lastVideoPad}]`;
        filterComplex.push(`${src}${gradeFilter}[vgraded]`);
        lastVideoPad = "[vgraded]";
      }
    }

    // No output-stage downscale: a preview already composites on a smaller
    // frame, so the finished pad is the preview size.

    // ── Stage 4: Audio ───────────────────────────────────────────────────────
    // TTS tracks are resolved to WAV paths by `resolveTtsTracks()` before
    // compile() runs, so everything here is a real file.
    const audioTracks = norm.audio;
    const audioInputIndices: number[] = [];
    for (const track of audioTracks) {
      if (track.segments && track.segments.length > 0) {
        // One input per segment; the mix indexes them as aIdx, aIdx+1, ...
        for (const seg of track.segments) {
          addFFmpegInput(inputs, stageAsset(seg.src), { streamLoop: track.loop });
          audioInputIndices.push(inputIndex++);
        }
      } else {
        addFFmpegInput(inputs, stageAsset(track.src), { streamLoop: track.loop });
        audioInputIndices.push(inputIndex++);
      }
    }
    const vadRanges = (options as any)?.vadRanges as Map<number, { start: number; end: number }[]> | undefined;
    const finalAudioMap = buildAudioMix(filterComplex, audioTracks, audioInputIndices, videoElemAudioPads, duration, vadRanges);

    // ── Stage 5: Assemble final FFmpeg args ───────────────────────────────────
    const encoder = resolveEncoderSync(options);
    const encoderFlags =
      previewHeight !== undefined
        ? buildEncoderFlags(encoder, options?.preset ?? "ultrafast", options?.crf)
        : buildEncoderFlags(encoder, options?.preset, options?.crf);

    const args: string[] = ["-y", ...inputs];
    let filtergraphStr: string | undefined;

    if (filterComplex.length > 0) {
      filtergraphStr = filterComplex.join(";");
      // A long caption track produces a filtergraph far past the OS argument
      // limit (E2BIG, typically 2 MB), which fails at spawn with no useful
      // error. Handing ffmpeg a script file keeps the graph off the command
      // line, so graph size no longer limits a composition.
      if (filtergraphStr.length > FILTERGRAPH_ARG_LIMIT) {
        // Written into the staging dir, which is packed into the .kino and
        // extracted at render time; ffmpeg then runs with that as its cwd, so
        // the basename is the whole path it needs.
        writeFileSync(join(stagingDir, FILTERGRAPH_SCRIPT_NAME), filtergraphStr, "utf8");
        args.push("-filter_complex_script", FILTERGRAPH_SCRIPT_NAME);
      } else {
        args.push("-filter_complex", filtergraphStr);
      }
      args.push("-map", lastVideoPad);
      if (finalAudioMap) {
        args.push("-map", finalAudioMap, "-c:a", "aac", "-b:a", "192k");
      }
    } else {
      args.push("-map", "0:v");
    }

    args.push("-t", String(duration), ...encoderFlags, output);
    const portableArgs = [...args.slice(0, -1), basename(output)];

    // ── Stage 6: Write manifest & pack .kino ─────────────────────────────────
    const manifest = { ffmpegArgs: portableArgs, output: basename(output), kinoVersion: KINO_VERSION };
    writeFileSync(join(stagingDir, "manifest.json"), JSON.stringify(manifest, null, 2), "utf-8");

    const kinoPath =
      options?.kinoPath ?? join(dirname(output), `${basename(output, extname(output))}.kino`);

    packKino(stagingDir, kinoPath);

    return { kinoFilePath: kinoPath, args: portableArgs, filtergraph: filtergraphStr };
  } finally {
    rmSync(stagingDir, { recursive: true, force: true });
  }
}

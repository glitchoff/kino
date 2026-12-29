import { Hono } from "hono";
import { serve as honoServe } from "@hono/node-server";
import { closeSync, createReadStream, existsSync, mkdirSync, openSync, readdirSync, readFileSync, readSync, renameSync, rmSync, statSync, watch as fsWatch, writeFileSync } from "node:fs";
import { execFileSync } from "node:child_process";
import { Readable } from "node:stream";
import { createHash } from "node:crypto";
import { createServer } from "node:net";
import { dirname, extname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { render } from "./render.js";
import { livePage } from "./serve-pages.js";
import { makeVideoFrameLoader } from "./video-frame.js";
import { renderTakumiElements } from "./elements/takumi-elements.js";
import { renderAudioWav } from "./render-frames.js";
import { defaultFontPath } from "./compile.js";
import { getFFmpegBinaryPath } from "../encoder/probe.js";
import { normalizeComposition } from "../normalize/composition.js";
import {
  resolveTtsTracks,
  compositionHasTts,
  collectTtsSpecs,
  ttsSpecCacheKey,
  ttsSpecRendered,
} from "../tts/resolve.js";
import { synthesizeToWav } from "../tts/piper.js";
import { cancelActiveCommandSynth, TtsCancelledError } from "../tts/command.js";
import { resolveIsolateTracks, compositionHasIsolate } from "./resolve-isolate.js";
import type { KinoComposition } from "../types/index.js";
import type { RenderOptions } from "../types/render.js";

// Lazy native preview modules: skia-canvas + FrameDraw are only needed by
// /api/frame (server-side stills). Loading them at module scope made every
// `tsx watch` restart pay native-module + font-registration boot cost
// before the port even listened — the /live page sat on its loading hint
// while the composition itself builds in ~20ms. Dynamic-import on first
// frame request; /live, /api/live-comp and /api/tts-status never wait.
let skiaMod: typeof import("skia-canvas") | undefined;
let frameMod: typeof import("./frame-draw.js") | undefined;
let skiaPromise: Promise<void> | undefined;
async function loadSkia(): Promise<void> {
  skiaPromise ??= (async () => {
    skiaMod = await import("skia-canvas");
    frameMod = await import("./frame-draw.js");
  })();
  await skiaPromise;
}

/** fs file → web ReadableStream that survives client disconnects.
 *  Casting a node fs.ReadStream directly (as unknown as ReadableStream)
 *  throws ERR_INVALID_STATE ("ReadableStream is already closed") from
 *  undici when the browser reloads mid-download — e.g. the /live page
 *  reloading itself the moment background TTS finishes. That unhandled
 *  throw killed the whole preview server ("Loading the live
 *  composition." forever). toWeb() + an error swallow fixes the class. */
function fileResponse(file: string): ReadableStream {
const nodeStream = createReadStream(file);
nodeStream.on("error", () => undefined);
return Readable.toWeb(nodeStream) as unknown as ReadableStream;
}
function rangedFileResponse(file: string, start: number, end: number): ReadableStream {
const nodeStream = createReadStream(file, { start, end });
nodeStream.on("error", () => undefined);
return Readable.toWeb(nodeStream) as unknown as ReadableStream;
}

/**
 * A live preview server for a composition.
 *
 * One player: `/live`, where the browser draws every frame itself with the
 * frame-engine draw code — no proxy build — and audio plays as one global
 * mix WAV synced to the clock. The Export button there renders the
 * full-size MP4 through cached segments (`/api/render?full=1`, served back
 * at `/api/video`).
 *
 * ## HMR
 *
 * Pass `reload: true` (default) and the page reloads itself when the server
 * restarts: it polls a boot id, and a new id triggers `location.reload()`.
 * `kino preview` restarts the server itself on file changes; under
 * `serve()` called from your own script, a watcher (`tsx watch`,`node --watch`, `nodemon`) picking up edits is what restarts it.
 *
 * The composition itself is not re-read here — the caller owns that.
 *
 * ```ts
 * import { serve } from "@glitchoff/kino";
 * import { composition } from "@glitchoff/kino";
 *
 * const video = composition({ width: 1080, height: 1920 })
 *   .scene({ duration: 5 }, (s) => s.text("Hello", { x: "center", y: "center" }))
 *   .build();
 *
 * await serve(video, { port: 3333 });
 * // then: npx tsx watch my-composition.ts
 * ```
 */
/**
 * Options for {@link serve}.
 *
 * A preview server chooses its own output path and cache directory, so the
 * render options that describe *where* a render goes are omitted. Everything
 * that affects the picture (encoder, crf, preset) is passed through.
 */
export interface ServeOptions extends Omit<RenderOptions, "output" | "cache" | "cacheDir"> {
  /** Port to listen on. Default 3333; the next 20 are tried if it is taken. */
  port?: number;
  /** Height for POST /api/render without ?full=1, in pixels. Default 360. */
  height?: number;
  /** Reload the page when the server restarts. Default true. */
  reload?: boolean;
  /** Directory for the render cache and live mix. Default `.kino-serve` beside cwd. */
  dir?: string;
  /**
   * Path to an SRT caption file (see {@link exportSrt}) shown as a synced
   * overlay in the live studio, with an on/off CC toggle (button or `C` key).
   * The file is re-read on every request, so edits to it apply on reload.
   * Omit for no SRT captions (composition-drawn captions still render).
   */
  srt?: string;
  /**
   * Named sections/chapters for the preview timeline. Each marker points at a
   * scene id (resolved to that scene's start time) or an explicit time in
   * seconds. Rendered as chapter markers in the studio rail.
   */
  sections?: Array<{ name: string; at?: number; scene?: string }>;
  /**
   * Files or directories whose changes should refresh the preview without a
   * process restart. Requires a factory composition (see {@link serve}):
   * on change the live build is invalidated, the page is told to reload via
   * the boot poll, the mix rebuilds in the background, and the page reloads
   * again when the new mix lands. This is what makes JSON-driven
   * compositions (data read with `readFileSync`, invisible to `tsx watch`)
   * update live. Recursive for directories.
   */
  watchFiles?: string[];
  // No TTS mode: the preview build never synthesizes. Missing lines show
  // as pending chips; the Synthesize TTS button (POST /api/tts-start)
  // runs the serial queue in parallel with the preview. The Export
  // button (`/api/render`) always renders the full mix.
}

export interface ServeHandle {
  /** The port actually bound. */
  port: number;
  /** URL to open. */
  url: string;
  /** Stops the server. */
  close: () => Promise<void>;
}

/**
 * Serves a composition for live preview. Resolves once listening.
 *
 * The returned handle keeps the server running; `close()` stops it. Under a
 * watcher the process is restarted, which is the intended way to pick up edits.
 * Pass a factory function instead of a composition, plus `watchFiles`, to
 * pick up edits in-process: the factory re-reads its sources on every
 * rebuild and the page reloads itself when the boot revision moves.
 */
export async function serve(
  compositionInput: KinoComposition | (() => KinoComposition | Promise<KinoComposition>),
  options: ServeOptions = {}
): Promise<ServeHandle> {
  // A factory composition is re-invoked whenever the live build is
  // invalidated (see `watchFiles`): that is the only way source edits the
  // process watcher cannot see (e.g. JSON read via `readFileSync` at import
  // time) can reach the preview without a full process restart. A plain
  // composition object is served as-is, refreshed only by restarts.
  const factory = typeof compositionInput === "function" ? compositionInput : null;
  let composition: KinoComposition = (factory ? await factory() : compositionInput) as KinoComposition;
  const height = options.height ?? 360;
  const dir = options.dir ?? ".kino-serve";
  const cacheDir = `${dir}/cache`;
  const playPath = `${dir}/preview.mp4`;

  const app = new Hono();

  /** Regenerated per process, so the page can tell the code moved on.
   *  `bootRevision` bumps in-process too (watched-file changes, mix
   *  rebuilds landing) — the page's boot poll reloads on any move. */
  const bootBase = `${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
  let bootRevision = 0;
  const bootId = () => `${bootBase}-${bootRevision}`;
  app.get("/api/boot", (c) => c.json({ bootId: bootId() }));

  let queue: Promise<unknown> = Promise.resolve();

  /** In-flight /api/mix.wav builds by cache key. Concurrent requests (preview
   * player + a second tab/probe) must await the SAME build: previously both
   * saw the cache miss and rendered twice — the second ffmpeg overwrote the
   * file while the first response was streaming it, truncating preview audio
   * to silence until someone re-requested the mix after the build settled. */
  const mixBuilds = new Map<string, Promise<void>>();
  /** Keys whose stale-while-revalidate landing already bumped the boot revision. */
  const mixLandingNotified = new Set<string>();

  /** Serialises renders: two would fight over the same cache directory. */
  function enqueue<T>(job: () => Promise<T>): Promise<T> {
    const next = queue.then(job, job);
    queue = next.catch(() => undefined);
    return next;
  }

  /** Scene boundaries, so the timeline can show structure. */
  const sceneMarkers = (() => {
    const out: { id: string; start: number; duration: number }[] = [];
    let t = 0;
    for (const s of composition.scenes as { id?: string; duration?: number }[]) {
      const d = s.duration ?? 0;
      out.push({ id: s.id ?? `scene-${out.length + 1}`, start: t, duration: d });
      t += d;
    }
    return out;
  })();

  /** Chapter/section markers for the preview (resolved to seconds). */
  const sectionMarkers = (options.sections ?? []).map((s) => {
    const byScene = s.scene ? sceneMarkers.find((m) => m.id === s.scene) : undefined;
    const at = typeof s.at === "number" ? s.at : byScene?.start ?? 0;
    return { name: s.name, at, scene: s.scene };
  });

  /**
   * Renders the final mp4, reusing cached segments.
   *
   * Separate from the preview on purpose: this is the deliverable, at full
   * quality and size, not a proxy. It is slower and it writes a different file,
   * so it lives behind its own path rather than sharing the player.
   */
  app.post("/api/render", async (c) => {
    const started = Date.now();
    try {
      // Only render options reach `render()`; the serve-only keys are dropped so
      // a stray `port` never lands in a render.
      const { port, height: _h, reload, dir: _d, ...renderOptions } = options;
      // `?full=1` (the /live Export button) renders at the composition's own
      // size; without it the render runs at the proxy height (the
      // `height` option) for a quick small file.
      const full = c.req.query("full") !== undefined;
      const result = await enqueue(() =>
        render(composition, {
          ...renderOptions,
          output: playPath,
          cache: true,
          cacheDir,
          preview: full ? undefined : height,
        })
      );
      return c.json({
        success: true,
        url: `/api/video?v=${Date.now()}`,
        ms: Date.now() - started,
        reused: result.reused ?? 0,
        rendered: result.rendered ?? 0,
      });
    } catch (err: unknown) {
      const e = err as { message?: string };
      return c.json({ success: false, error: e?.message ?? String(err) }, 500);
    }
  });

  /** The rendered mp4, with range support so `<video>` can seek. */
  app.get("/api/video", (c) => {
    if (!existsSync(playPath)) return c.json({ success: false, error: "not rendered yet" }, 404);
    return rangeServe(playPath, c.req.header("range"), "video/mp4");
  });

  /**
   * Pages are served `no-store`.
   *
   * A preview page is generated from the running code, so a cached copy is
   * always wrong after a restart — and a stale page silently keeps the old
   * behaviour while the server has moved on. There is nothing worth caching
   * here: the page is a few KB and regenerated instantly.
   */
  const html = (body: string) =>
    new Response(body, {
      headers: {
        "Content-Type": "text/html; charset=utf-8",
        "Cache-Control": "no-store, must-revalidate",
      },
    });

  /** The live editor is the only player now; land there from the root. */
  app.get("/", (c) => c.redirect("/live"));

  /**
   * The live canvas preview (`/live`).
   *
   * No proxy is built: the browser draws every frame itself with the same
   * `FrameDraw` code the frame-engine export uses. The server resolves the
   * composition exactly like `render()` (TTS, isolation, Takumi), normalizes
   * it, and rewrites local image/font files to indexed localhost URLs. Audio
   * is the one global mix WAV, rendered once through the same graph the
   * exporter uses.
   */
  const assetPaths: string[] = [];
  const fontPaths: string[] = [];
  // Decoded video stills for the frame engine, cached across /api/frame hits
  // so scrubbing reuses frames instead of re-decoding (skia cannot decode
  // video itself; ffmpeg extracts the still per timestamp).
  const loadVideoFrame = makeVideoFrameLoader({
    ffmpegBin: getFFmpegBinaryPath(options.ffmpegPath),
    loadImage: async (p) => { await loadSkia(); return skiaMod!.loadImage(p); },
    resolveSrc: (src) => {
      const assetM = src.match(/^\/api\/asset\/(\d+)$/);
      if (assetM) return assetPaths[Number(assetM[1])] ?? src;
      return /^https?:\/\//i.test(src) ? src : resolve(src);
    },
  });
  // Per-line TTS job state for the timeline: queued → rendering → done/error.
  // The page polls GET /api/tts-status; the Synthesize button drives the queue.
  const ttsJobs = new Map<string, { state: "queued" | "rendering" | "done" | "error"; error?: string }>();
  let ttsQueueRunning = false;
  let ttsStopRequested = false;
  /** Serial synthesis queue: one line at a time, in parallel with the
   *  preview (async spawn — never blocks the event loop). Stop is
   *  cooperative: the current line finishes, the rest stay queued. */
  function startTtsQueue(): void {
    if (ttsQueueRunning) return;
    ttsQueueRunning = true;
    ttsStopRequested = false;
    void enqueue(async () => {
      let renderedAny = false;
      try {
        for (const spec of collectTtsSpecs(composition)) {
          if (ttsStopRequested) break;
          const key = ttsSpecCacheKey(spec);
          if (ttsSpecRendered(spec)) { ttsJobs.set(key, { state: "done" }); continue; }
          ttsJobs.set(key, { state: "rendering" });
          try {
            await synthesizeToWav(spec.text, spec.options);
            ttsJobs.set(key, { state: "done" });
            renderedAny = true;
            // Invalidate per line: the next /api/live-comp rebuild sees this
            // line as rendered (cache hit) instead of serving stale pending.
            livePromise = undefined;
          } catch (err) {
            if (err instanceof TtsCancelledError) {
              ttsJobs.set(key, { state: "queued" });
              break;
            }
            ttsJobs.set(key, { state: "error", error: err instanceof Error ? err.message : String(err) });
          }
        }
      } finally {
        ttsQueueRunning = false;
        if (renderedAny) livePromise = undefined;
      }
    }).catch(() => { ttsQueueRunning = false; });
  }
  // The mix filename is content-keyed (see /api/mix.wav below).
  let livePromise: Promise<{
    norm: ReturnType<typeof normalizeComposition>;
    takumi: Record<string, string>;
    hasAudio: boolean;
    pendingTts: { index: number; key: string; start: number; end: number; rendered?: boolean }[];
    audioTracks: { index: number; id: string; kind: "voice" | "sfx" | "music"; label: string; start: number; end: number }[];
    playTracks: {
      index: number; id: string; kind: "voice" | "sfx" | "music"; label: string;
      srcUrl: string; volume: number; loop: boolean; start: number; end: number;
      offset: number; fadeIn: number; fadeOut: number; duckAmount: number | null;
    }[];
  }> | undefined;

  function ensureLive() {
    if (!livePromise) {
      livePromise = (async () => {
        const t0 = Date.now();
        const lap = (label: string) => { if (options.verbose) console.log(`[kino:live] ${label} ${Date.now() - t0}ms`); };
        const ffmpegBin = getFFmpegBinaryPath(options.ffmpegPath);
        // Factory compositions re-read their sources on every (re)build, so
        // watched-file edits reach the picture without a process restart.
        if (factory) composition = await factory();
        // Cold TTS lines stay placeholders — the build NEVER synthesizes.
        // Synthesis is button-driven (startTtsQueue) or Export-driven.
        const step0 = compositionHasTts(composition)
          ? await resolveTtsTracks(composition, { skipUnrendered: true })
          : composition;
        const resolved = compositionHasIsolate(step0)
          ? await resolveIsolateTracks(step0, { ffmpegBin, verbose: options.verbose })
          : step0;
        // Takumi temp files intentionally stay alive for the process: the
        // live page keeps referencing them. A dev server's lifetime bounds it.
        lap("tts-resolved");
        const takumi = await renderTakumiElements(resolved);
        lap("takumi");
        const norm = normalizeComposition(resolved);
        lap("normalized");

        const assetUrl = new Map<string, string>();
        const fontUrl = new Map<string, string>();
        const regAsset = (file: string): string => {
          let u = assetUrl.get(file);
          if (!u) {
            u = `/api/asset/${assetPaths.length}`;
            assetUrl.set(file, u);
            assetPaths.push(file);
          }
          return u;
        };
        const regFont = (file: string): string => {
          let u = fontUrl.get(file);
          if (!u) {
            u = `/api/font/${fontPaths.length}`;
            fontUrl.set(file, u);
            fontPaths.push(file);
          }
          return u;
        };
        const localFile = (src: string): string | undefined => {
          if (/^https?:\/\//i.test(src)) return undefined;
          const abs = resolve(src);
          return existsSync(abs) ? abs : undefined;
        };

        const backgrounds = [norm.background, ...norm.scenes.map((s) => s.background)];
        for (const bg of backgrounds) {
          if (bg?.type === "image" || bg?.type === "video") {
            const f = localFile(bg.src);
            if (f) bg.src = regAsset(f);
          }
        }
        for (const scene of norm.scenes) {
          for (const el of scene.elements) {
            if (el.type === "image" || el.type === "video") {
              const f = localFile(el.src);
              if (f) el.src = regAsset(f);
            } else if (el.type === "text" && el.fontFile) {
              const f = localFile(el.fontFile);
              if (f) el.fontFile = regFont(f);
            }
          }
        }
        const takumiJson: Record<string, string> = {};
        for (const [flat, path] of takumi.paths) {
          takumiJson[String(flat)] = regAsset(resolve(path));
        }
        // Every TTS line gets a lane entry (rendered or not) so the page
        // can draw the full audio lane, not just the missing lines.
        // Rendered tracks match by cache filename (<key>.wav); pending
        // placeholders zip by position among the unrendered specs.
        const allSpecs = collectTtsSpecs(composition);
        const pendingSpecs = allSpecs.filter((s) => !ttsSpecRendered(s));
        const pendingTts: { index: number; key: string; start: number; end: number; rendered: boolean }[] = [];
        const trackEnd = (t: (typeof norm.audio)[number]) => {
          const later = norm.audio.slice(norm.audio.indexOf(t) + 1).find((x) => x.startTime > t.startTime);
          return later
            ? later.startTime
            : t.duration !== undefined
              ? t.startTime + t.duration
              : norm.duration;
        };
        let pendingCursor = 0;
        norm.audio.forEach((t, i) => {
          const srcStr = typeof t.src === "string" ? t.src : "";
          const base = srcStr.split(/[\\/]/).pop() ?? "";
          if (srcStr === "tts-pending.wav") {
            const spec = pendingSpecs[pendingCursor++];
            pendingTts.push({
              index: i,
              key: spec ? ttsSpecCacheKey(spec) : "",
              start: t.startTime,
              end: trackEnd(t),
              rendered: false,
            });
            return;
          }
          const spec = allSpecs.find((s) => base === `${ttsSpecCacheKey(s)}.wav`);
          if (spec) {
            pendingTts.push({
              index: i,
              key: ttsSpecCacheKey(spec),
              start: t.startTime,
              end: trackEnd(t),
              rendered: true,
            });
          }
        });
        // Every audio track for the editor-style timeline lanes: voice
        // lines, SFX one-shots and music beds get their own lane instead
        // of one anonymous mix waveform. Classification is by track id /
        // src path (sfx ids and sfx/ folders are SFX; audio-song
        // extensions are music beds; everything else is voice).
        const audioTracks = norm.audio.map((t, i) => {
          const srcStr = typeof t.src === "string" ? t.src : "";
          const base = srcStr.split(/[\\/]/).pop() ?? srcStr;
          const idStr = typeof t.id === "string" ? t.id : "";
          // Clip end = the file's real duration, not the next track's
          // start — SFX one-shots stretched end-to-end otherwise.
          let fileDur = 0;
          try {
            const h = readFileRange(resolve(srcStr), 0, 65536);
            let byteRate = 0, dataLen = 0;
            for (let off = 12; off + 8 <= h.length; ) {
              const cid = h.toString("ascii", off, off + 4);
              const csize = h.readUInt32LE(off + 4);
              if (cid === "fmt ") byteRate = h.readUInt32LE(off + 16);
              if (cid === "data") dataLen = csize;
              off += 8 + csize + (csize % 2);
            }
            if (byteRate > 0 && dataLen > 0) fileDur = dataLen / byteRate;
          } catch {}
          const realEnd =
            t.duration !== undefined ? t.startTime + t.duration : fileDur > 0 ? t.startTime + fileDur : trackEnd(t);
          const kind: "voice" | "sfx" | "music" =
            /^sfx/i.test(idStr) || /[\\/]sfx[\\/]/i.test(srcStr)
              ? "sfx"
              : t.loop || /\.(mp3|m4a|ogg|aac|flac)$/i.test(base)
                ? "music"
                : "voice";
          return {
            index: i,
            id: idStr,
            kind,
            label: idStr || base,
            start: t.startTime,
            end: Math.min(realEnd, trackEnd(t)),
          };
        });
        // Per-track preview playback (editor model): the live page plays
        // each lane as its own <audio> synced to the playhead — looped
        // music beds included — so preview never waits on a server mix.
        // Real mixing (ducking, fades, segments) happens at EXPORT time
        // via renderAudioWav; serve only streams the source files.
        // Tracks with `segments` (joined pieces) can't play as one file:
        // excluded here (export-only), noted rather than silently faked.
        const playTracks = norm.audio
          .map((t, i) => ({ t, i }))
          .filter(({ t }) => t.src !== "tts-pending.wav" && !t.segments)
          .map(({ t, i }) => {
            const meta = audioTracks[i];
            return {
              index: i,
              id: meta?.id ?? "",
              kind: meta?.kind ?? ("voice" as const),
              label: meta?.label ?? "",
              srcUrl: `/api/track/${i}`,
              volume: t.volume ?? 1,
              loop: !!t.loop,
              start: t.startTime,
              // Loop beds run to the comp end, not the file's own length
              // (trackEnd() on a duration-less loop track returns ~start).
              end: t.duration != null ? t.startTime + t.duration : t.loop ? ((norm as { duration?: number }).duration ?? trackEnd(t)) : (meta?.end ?? trackEnd(t)),
              offset: t.offset ?? 0,
              fadeIn: t.fadeIn ?? 0,
              fadeOut: t.fadeOut ?? 0,
              duckAmount: t.duck ? t.duck.amount : null,
            };
          });
        return {
          norm,
          takumi: takumiJson,
          hasAudio: norm.audio.some((t) => t.src !== "tts-pending.wav"),
          pendingTts,
          audioTracks,
          playTracks,
        };
      })();
    }
    // Synthesis is user-started only (Synthesize TTS button →
    // POST /api/tts-start): never on preview load. The first build
    // returns with pending placeholders and the page paints
    // immediately; the queue then runs serially in parallel with the
    // preview, each finished line flips its chip and joins on reload.
    return livePromise;
  }

  /**
   * One composited frame as PNG: `GET /api/frame?t=<seconds>`.
   * Drawn server-side with skia-canvas through the same FrameDraw
   * code the exporter uses, so a single timestamp costs one draw —
   * no ffmpeg seek, no full render. `t` (alias `time`) defaults to 0
   * and is clamped to the composition duration.
   */
  const fontAliases = new Map<string, string>();
  function frameFontAlias(file?: string): string {
    let path = file;
    const m = file?.match(/^\/api\/font\/(\d+)$/);
    if (m) path = fontPaths[Number(m[1])];
    if (!path) path = defaultFontPath() ?? "";
    let alias = fontAliases.get(path);
    if (!alias) {
      alias = `kino-frame-${fontAliases.size}`;
      skiaMod!.FontLibrary.use({ [alias]: [path] });
      fontAliases.set(path, alias);
    }
    return alias;
  }
  app.get("/api/frame", async (c) => {
    await loadSkia();
    const { Canvas, loadImage } = skiaMod!;
    const { FrameDraw } = frameMod!;
    const raw = Number(c.req.query("t") ?? c.req.query("time") ?? 0);
    const { norm, takumi } = await ensureLive();
    const t = Math.min(Math.max(Number.isFinite(raw) ? raw : 0, 0), norm.duration);
    const renderer = new FrameDraw(norm, {
      loadImage: async (src: string) => {
        const assetM = src.match(/^\/api\/asset\/(\d+)$/);
        if (assetM) return loadImage(assetPaths[Number(assetM[1])]);
        if (/^https?:\/\//i.test(src)) {
          const res = await fetch(src);
          if (!res.ok) throw new Error(`failed to load remote image ${src} (HTTP ${res.status})`);
          return (loadImage as any)(Buffer.from(await res.arrayBuffer()));
        }
        return loadImage(resolve(src));
      },
      fontAliasFor: frameFontAlias,
      takumiSrcFor: (i) => takumi[String(i)],
      loadVideoFrame,
    });
    const canvas = new Canvas(norm.width, norm.height);
    await renderer.draw(canvas.getContext("2d"), t);
    const png = canvas.toBufferSync("png");
    return c.body(png, 200, {
      "Content-Type": "image/png",
      "Cache-Control": "no-store",
      "X-Kino-Time": String(t),
    });
  });


  const MIME: Record<string, string> = {
    ".jpg": "image/jpeg",
    ".jpeg": "image/jpeg",
    ".png": "image/png",
    ".webp": "image/webp",
    ".gif": "image/gif",
    ".svg": "image/svg+xml",
    ".ttf": "font/ttf",
    ".otf": "font/otf",
    ".wav": "audio/wav",
  };

  function serveIndexed(paths: string[], n: string): Response {
    const i = Number(n);
    const file = Number.isInteger(i) && i >= 0 && i < paths.length ? paths[i] : undefined;
    if (!file || !existsSync(file)) {
      return new Response(JSON.stringify({ success: false, error: "not found" }), { status: 404 });
    }
    return new Response(fileResponse(file), {
      headers: {
        "Content-Type": MIME[extname(file).toLowerCase()] ?? "application/octet-stream",
        "Cache-Control": "no-store",
      },
    });
  }

  app.get("/api/live-comp", async (c) => {
    try {
      const live = await ensureLive();
      return c.json({
        success: true,
        norm: { ...live.norm, audio: [] },
        takumi: live.takumi,
        hasAudio: live.hasAudio,
        pendingTts: live.pendingTts,
        audioTracks: live.audioTracks,
        playTracks: live.playTracks,
        scenes: sceneMarkers,
        sections: sectionMarkers,
      });
    } catch (err: unknown) {
      const e = err as { message?: string };
      return c.json({ success: false, error: e?.message ?? String(err) }, 500);
    }
  });

  app.get("/api/asset/:n", (c) => serveIndexed(assetPaths, c.req.param("n")));

  app.get("/api/font/:n", (c) => {
    const n = c.req.param("n");
    if (n === "default") {
      const font = defaultFontPath();
      if (!font) return c.json({ success: false, error: "no bundled default font" }, 404);
      return new Response(fileResponse(font), {
        headers: { "Content-Type": "font/ttf", "Cache-Control": "no-store" },
      });
    }
    return serveIndexed(fontPaths, n);
  });

  /**
   * The one global audio mix, rendered once and cached beside the proxy.
   *
   * The filename is keyed by a hash of the resolved audio tracks: under a
   * watcher the process restarts on every edit, but this directory persists,
   * so a fixed name would serve the previous cut's mix against the new
   * picture. Changed audio → new name → re-render; unchanged → cache hit.
   */
  /** Build (or fetch from cache) the global mix WAV; null when no audio.
   *  With `staleWhileRevalidate`, a cache miss starts the build but serves
   *  the newest previous mix immediately — awaiting a multi-minute chunked
   *  rebuild before the first byte is what made the preview "look silent"
   *  every time any WAV changed duration and re-keyed the mix. */
  async function ensureMix(staleWhileRevalidate = false): Promise<string | null> {
    const live = await ensureLive();
    if (!live.hasAudio) return null;
    // Unrendered TTS lines are placeholders: mix what exists so ready lines
    // are audible now; click-to-render fills the rest in.
    const audible = live.norm.audio.filter((t) => t.src !== "tts-pending.wav");
    const audibleIds = new Set(audible.map((t) => t.id).filter((id): id is string => !!id));
    const mixAudio = audible.map((t) => {
      if (!t.duck || t.duck.by.some((id) => audibleIds.has(id))) return t;
      const copy = { ...t };
      delete copy.duck;
      return copy;
    });
    const mixNorm = { ...live.norm, audio: mixAudio };
    // Key on track specs PLUS each source file's size+mtime: a WAV swapped
    // or gain-adjusted under the same name (same path/duration) otherwise
    // cache-hits the previous mix forever — the "audio is stale" report.
    const keyMaterial = mixAudio.map((t) => {
      let stamp = "";
      try {
        // Resolve like the mixer does (it calls resolve(piece.src) against
        // the server cwd); statSync(raw src) silently threw for every track,
        // so the key never moved on a same-duration WAV swap.
        const s = statSync(resolve(String(t.src)));
        stamp = `${s.size}:${Math.round(s.mtimeMs)}`;
      } catch (e) {
        if (process.env.KINO_DEBUG_MIXKEY) console.error("[kino] mix key stat failed:", t.src, (e as Error).message);
      }
      return [t.id ?? "", t.src, t.startTime, t.volume ?? 1, stamp];
    });
    const key = createHash("sha256").update(JSON.stringify(keyMaterial)).digest("hex").slice(0, 12);
    const file = `${dir}/live-mix-${key}.wav`;
    if (process.env.KINO_DEBUG_MIXKEY) console.error("[kino] mixkey", key, "exists:", existsSync(file), "tracks:", keyMaterial.length);
    if (!existsSync(file)) {
      mkdirSync(dir, { recursive: true });
      let build = mixBuilds.get(key);
      if (!build) {
        // Render beside the cache file and rename into place atomically,
        // so a response never streams a half-written mix.
        const tmpFile = `${file}.tmp-${process.pid}.wav`;
        build = enqueue(async () => {
          try {
            await renderAudioWav(mixNorm, getFFmpegBinaryPath(options.ffmpegPath), tmpFile);
            renameSync(tmpFile, file);
          } catch (err) {
            rmSync(tmpFile, { force: true });
            throw err;
          }
        }).then(() => undefined);
        mixBuilds.set(key, build);
        build.then(
          () => mixBuilds.delete(key),
          (err) => {
            mixBuilds.delete(key);
            if (process.env.KINO_DEBUG_MIXKEY) console.error("[kino] mix build failed:", key, (err as Error).message.slice(0, 300));
          }
        );
      }
      if (staleWhileRevalidate) {
        // Newest first, not largest: mixes are renamed into place only
        // after a complete render (`.tmp-` files never match the filter),
        // so the newest file is never truncated. Largest-first served the
        // longest previous cut against new timings — guaranteed drift
        // after any duration-changing WAV swap (the recurring "out of
        // sync again" report). Newest minimises that drift window.
        const stale = readdirSync(dir)
          .filter((n) => /^live-mix-[0-9a-f]+\.wav$/.test(n))
          .map((n) => `${dir}/${n}`)
          .sort((a, b) => statSync(b).mtimeMs - statSync(a).mtimeMs || statSync(b).size - statSync(a).size)[0];
        if (stale && stale !== file) {
          // When the rebuild lands, move the boot revision so open pages
          // reload onto matching audio instead of playing the stale mix
          // until someone manually refreshes.
          if (!mixLandingNotified.has(key)) {
            mixLandingNotified.add(key);
            build.then(
              () => {
                bootRevision++;
              },
              () => undefined
            );
          }
          return stale;
        }
      }
      await build;
    }
    return file;
  }

  const peaksCache = new Map<string, number[]>();

  /** Peak buckets for the timeline waveform, computed server-side by
   *  streaming the PCM mix. The page used to download + decodeAudioData
   *  the whole mix for this — on a 38-min mix that is a second 221 MB
   *  download racing <audio> playback, and decode of a file that size
   *  fails silently, leaving the preview muted/stalled. */
  async function mixPeaks(file: string, buckets: number): Promise<number[]> {
    const cacheKey = `${file}:${buckets}`;
    const hit = peaksCache.get(cacheKey);
    if (hit) return hit;
    const head = readFileRange(file, 0, 65536);
    let channels = 1;
    let dataOffset = 44;
    let dataBytes = statSync(file).size - dataOffset;
    for (let off = 12; off + 8 <= head.length; ) {
      const id = head.toString("ascii", off, off + 4);
      const size = head.readUInt32LE(off + 4);
      if (id === "fmt ") channels = head.readUInt16LE(off + 12) || 1;
      if (id === "data") {
        dataOffset = off + 8;
        dataBytes = size;
        break;
      }
      off += 8 + size + (size % 2);
    }
    const frameBytes = Math.max(2, channels * 2);
    const totalFrames = Math.floor(dataBytes / frameBytes);
    const peaks = new Array(buckets).fill(0);
    const perBucket = Math.max(1, Math.floor(totalFrames / buckets));
    let frame = 0;
    let leftover: Buffer = Buffer.alloc(0);
    const stream = createReadStream(file, { start: dataOffset, end: dataOffset + dataBytes - 1 });
    for await (const chunk of stream as AsyncIterable<Buffer>) {
      const buf = leftover.length ? Buffer.concat([leftover, chunk]) : chunk;
      const usable = buf.length - (buf.length % frameBytes);
      for (let i = 0; i < usable; i += frameBytes) {
        let m = 0;
        for (let ch = 0; ch < channels; ch++) {
          const v = Math.abs(buf.readInt16LE(i + ch * 2)) / 32768;
          if (v > m) m = v;
        }
        const b = Math.min(buckets - 1, Math.floor(frame / perBucket));
        if (m > peaks[b]) peaks[b] = m;
        frame++;
      }
      leftover = buf.subarray(usable);
    }
    peaksCache.set(cacheKey, peaks);
    return peaks;
  }

  function readFileRange(file: string, start: number, end: number): Buffer {
    const fd = statSync(file).size;
    const len = Math.min(end, fd - 1) - start + 1;
    const buf = Buffer.alloc(Math.max(0, len));
    const h = openSync(file, "r");
    try {
      readSync(h, buf, 0, buf.length, start);
    } finally {
      closeSync(h);
    }
    return buf;
  }

  app.get("/api/mix.wav", async (c) => {
    try {
      const file = await ensureMix(true);
      if (!file) return c.json({ success: false, error: "no rendered audio tracks" }, 404);
      const size = statSync(file).size;
      // Range support is what makes <audio> work on a long mix: without
      // 206 responses the browser must download the entire file before
      // it can seek/play from mid-timeline, and every seek the player
      // issues while syncing stalls or fails — the classic "preview is
      // silent" report on long compositions. Short mixes hid it.
      const range = c.req.header("range");
      const m = range ? /^bytes=(\d*)-(\d*)$/.exec(range.trim()) : null;
      if (m && (m[1] || m[2])) {
        let start = 0;
        let end = size - 1;
        if (m[1] === "") {
          start = Math.max(0, size - Number(m[2]));
        } else {
          start = Number(m[1]);
          if (m[2]) end = Math.min(size - 1, Number(m[2]));
        }
        if (start > end || start >= size) {
          return new Response(null, {
            status: 416,
            headers: { "Content-Range": `bytes */${size}`, "Accept-Ranges": "bytes" },
          });
        }
        return new Response(rangedFileResponse(file, start, end), {
          status: 206,
          headers: {
            "Content-Type": "audio/wav",
            "Cache-Control": "no-store",
            "Accept-Ranges": "bytes",
            "Content-Length": String(end - start + 1),
            "Content-Range": `bytes ${start}-${end}/${size}`,
          },
        });
      }
      return new Response(fileResponse(file), {
        headers: {
          "Content-Type": "audio/wav",
          "Cache-Control": "no-store",
          "Accept-Ranges": "bytes",
          "Content-Length": String(size),
        },
      });
    } catch (err: unknown) {
      const e = err as { message?: string };
      return c.json({ success: false, error: e?.message ?? String(err) }, 500);
    }
  });

  /**
   * One preview audio lane as its own stream (editor-model playback):
   * the page syncs a separate <audio> per track to the playhead, so
   * beds/voice/SFX play instantly with no server mix. Range-supported
   * like the mix so mid-timeline seeks work; no-store so a swapped WAV
   * under the same path is never browser-cached stale.
   */
  app.get("/api/track/:n", async (c) => {
    try {
      const live = await ensureLive();
      const idx = Number(c.req.param("n"));
      const track = live.norm.audio[idx];
      if (!track || track.src === "tts-pending.wav" || track.segments)
        return c.json({ success: false, error: "no such preview track" }, 404);
      let file = resolve(String(track.src));
      if (!existsSync(file)) return c.json({ success: false, error: "track file missing" }, 404);
      // Preview decodability: browsers' decodeAudioData choke on some
      // WAV variants (24-bit PCM reported silent lanes). Transcode >16-bit
      // WAVs to 16-bit once (cached beside the mix), serve that instead.
      // Export path is untouched — it reads the original files.
      if (extname(file).toLowerCase() === ".wav") {
        try {
          const head = readFileRange(file, 0, Math.min(65536, statSync(file).size - 1));
          let bits = 0;
          for (let off = 12; off + 36 <= head.length; ) {
            const cid = head.toString("ascii", off, off + 4);
            const csize = head.readUInt32LE(off + 4);
            if (cid === "fmt ") { bits = head.readUInt16LE(off + 22); break; }
            off += 8 + csize + (csize % 2);
          }
          if (bits > 16) {
            const st = statSync(file);
            const key = createHash("sha256").update(`${file}:${st.size}:${Math.round(st.mtimeMs)}`).digest("hex").slice(0, 12);
            const converted = join(dir, `track16-${key}.wav`);
            if (!existsSync(converted)) {
              mkdirSync(dir, { recursive: true });
              execFileSync(getFFmpegBinaryPath(options.ffmpegPath), ["-y", "-v", "error", "-i", file, "-c:a", "pcm_s16le", converted], { timeout: 120000 });
            }
            file = converted;
          }
        } catch { /* serve original on any transcode hiccup */ }
      }
      const size = statSync(file).size;
      const ext = extname(file).toLowerCase();
      const type = MIME[ext] ?? "application/octet-stream";
      const range = c.req.header("range");
      const m = range ? /^bytes=(\d*)-(\d*)$/.exec(range.trim()) : null;
      if (m && (m[1] || m[2])) {
        let start = 0;
        let end = size - 1;
        if (m[1] === "") start = Math.max(0, size - Number(m[2]));
        else {
          start = Number(m[1]);
          if (m[2]) end = Math.min(size - 1, Number(m[2]));
        }
        if (start > end || start >= size)
          return new Response(null, { status: 416, headers: { "Content-Range": `bytes */${size}`, "Accept-Ranges": "bytes" } });
        return new Response(rangedFileResponse(file, start, end), {
          status: 206,
          headers: { "Content-Type": type, "Cache-Control": "no-store", "Accept-Ranges": "bytes", "Content-Length": String(end - start + 1), "Content-Range": `bytes ${start}-${end}/${size}` },
        });
      }
      return new Response(fileResponse(file), {
        headers: { "Content-Type": type, "Cache-Control": "no-store", "Accept-Ranges": "bytes", "Content-Length": String(size) },
      });
    } catch (err: unknown) {
      const e = err as { message?: string };
      return c.json({ success: false, error: e?.message ?? String(err) }, 500);
    }
  });

  app.get("/api/mix-peaks", async (c) => {
    try {
      const file = await ensureMix();
      if (!file) return c.json({ peaks: [] });
      const buckets = Math.min(8192, Math.max(16, Number(c.req.query("buckets")) || 2048));
      return c.json({ peaks: await mixPeaks(file, buckets) });
    } catch (err: unknown) {
      const e = err as { message?: string };
      return c.json({ success: false, error: e?.message ?? String(err) }, 500);
    }
  });

  /**
   * Render one pending TTS line (click-to-render from the timeline). The
   * client sends the spec's cache key; synthesis goes through the normal
   * cache path (Piper by default), then the live composition is dropped so
   * the next fetch re-resolves with the line present and the mix re-keys.
   */
  app.post("/api/tts-render", async (c) => {
    try {
      const body = (await c.req.json().catch(() => ({}))) as { key?: unknown };
      const key = typeof body.key === "string" ? body.key : "";
      if (!key) return c.json({ success: false, error: "missing TTS key" }, 400);
      const spec = collectTtsSpecs(composition).find((s) => ttsSpecCacheKey(s) === key);
      if (!spec) return c.json({ success: false, error: "no such TTS line" }, 404);
      ttsJobs.set(key, { state: "rendering" });
      try {
        await enqueue(() => synthesizeToWav(spec.text, spec.options));
        ttsJobs.set(key, { state: "done" });
      } catch (err) {
        ttsJobs.set(key, { state: "error", error: err instanceof Error ? err.message : String(err) });
        throw err;
      }
      livePromise = undefined;
      return c.json({ success: true, key });
    } catch (err: unknown) {
      const e = err as { message?: string };
      return c.json({ success: false, error: e?.message ?? String(err) }, 500);
    }
  });

  /**
   * TTS job registry snapshot for the timeline poll: every spec in the
   * composition with its state (rendered lines report "done" even if the
   * job map never saw them — e.g. cached before serve() started).
   */
  app.get("/api/tts-status", (c) => {
    const specs = collectTtsSpecs(composition);
    const jobs = specs.map((s) => {
      const key = ttsSpecCacheKey(s);
      const job = ttsJobs.get(key);
      return { key, state: job?.state ?? (ttsSpecRendered(s) ? "done" : "queued"), error: job?.error };
    });
    return c.json({
      success: true,
      running: ttsQueueRunning,
      total: jobs.length,
      done: jobs.filter((j) => j.state === "done").length,
      rendering: jobs.filter((j) => j.state === "rendering").length,
      queued: jobs.filter((j) => j.state === "queued").length,
      error: jobs.filter((j) => j.state === "error").length,
      jobs,
    });
  });

  /** Synthesize TTS button: start (or resume) the serial queue. */
  app.post("/api/tts-start", (c) => {
    startTtsQueue();
    return c.json({ success: true, running: ttsQueueRunning });
  });

  /** Stop button: kills the in-flight synthesis; its line re-queues. */
  app.post("/api/tts-stop", (c) => {
    ttsStopRequested = true;
    cancelActiveCommandSynth();
    return c.json({ success: true, running: ttsQueueRunning });
  });

  /** The browser draw bundle (tsup's second entry). Walk up like the fonts. */
  app.get("/api/frame-draw.js", (c) => {
    let dirWalk = resolve(dirname(fileURLToPath(import.meta.url)));
    for (let i = 0; i < 5; i++) {
      const p = join(dirWalk, "dist", "browser", "frame-draw.js");
      if (existsSync(p)) {
        return new Response(fileResponse(p), {
          headers: { "Content-Type": "text/javascript; charset=utf-8", "Cache-Control": "no-store" },
        });
      }
      dirWalk = dirname(dirWalk);
    }
    return c.json(
      { success: false, error: "frame-draw bundle missing — run `pnpm exec tsup` in the kino package" },
      404
    );
  });

  /** SRT captions for the live studio overlay (fresh read per request). */
  app.get("/api/captions.srt", (c) => {
    if (!options.srt || !existsSync(options.srt))
      return c.json({ success: false, error: "no srt file configured or missing" }, 404);
    return new Response(readFileSync(options.srt), {
      headers: { "Content-Type": "text/plain; charset=utf-8", "Cache-Control": "no-store" },
    });
  });

  /** Save edited SRT captions (caption timing editor). */
  app.put("/api/captions.srt", async (c) => {
    if (!options.srt) return c.json({ success: false, error: "no srt file configured" }, 400);
    const body = await c.req.text();
    writeFileSync(options.srt, body, "utf8");
    return c.json({ success: true });
  });

  /** The live canvas player. Draws frames in the browser; no proxy build. */
  app.get("/live", (c) => html(livePage(options.reload !== false, { srt: Boolean(options.srt) })));
  const port = await freePort(options.port ?? 3333);
  const server = await new Promise<ReturnType<typeof honoServe>>((resolve, reject) => {
    const s = honoServe({ fetch: app.fetch, port }, () => resolve(s));
    s.on("error", reject);
  });
  // A stream/client error after listen must not take the preview down.
  server.on("error", (err) => console.error("[kino] serve error (non-fatal):", err instanceof Error ? err.message : err));

  console.log(`[kino] preview at http://localhost:${port}`);

  // Warm the mix cache in the background: the first /api/mix.wav request
  // (or the stale-while-revalidate fallback) then never waits on a rebuild.
  void ensureMix(true).catch(() => undefined);

  // Watched source edits (JSON data files are invisible to `tsx watch`):
  // invalidate the live build so the next /api/live-comp re-reads sources
  // via the factory, bump the boot revision so open pages reload onto the
  // new picture, rebuild the mix in the background, and bump again when it
  // lands so pages reload onto matching audio. Without the second bump the
  // page would keep playing the stale-while-revalidate mix indefinitely.
  const watchers: ReturnType<typeof fsWatch>[] = [];
  if (options.watchFiles?.length) {
    let debounce: ReturnType<typeof setTimeout> | undefined;
    const onSourceChange = () => {
      if (debounce) clearTimeout(debounce);
      debounce = setTimeout(() => {
        livePromise = undefined;
        bootRevision++;
        void ensureMix()
          .then(() => {
            bootRevision++;
          })
          .catch(() => {
            bootRevision++;
          });
      }, 250);
    };
    for (const p of options.watchFiles) {
      try {
        const recursive = existsSync(p) && statSync(p).isDirectory();
        watchers.push(fsWatch(p, { recursive }, onSourceChange));
      } catch {
        // Missing watch target: the factory will surface the real error on rebuild.
      }
    }
  }

  return {
    port,
    url: `http://localhost:${port}`,
    close: async () => {
      for (const w of watchers) w.close();
      await new Promise<void>((resolve) => server.close(() => resolve()));
    },
  };
}

/**
 * Serves a file with HTTP range support.
 *
 * `<video>` seeks with Range requests. Without them the browser has to download
 * the whole file before it can scrub or start playing from a non-zero point.
 */
function rangeServe(file: string, range: string | undefined, type: string): Response {
  const { size } = statSync(file);

  if (!range) {
    return new Response(fileResponse(file), {
      headers: {
        "Content-Type": type,
        "Content-Length": String(size),
        "Accept-Ranges": "bytes",
      },
    });
  }

  const m = /bytes=(\d*)-(\d*)/.exec(range);
  const start = m?.[1] ? Number(m[1]) : 0;
  const end = m?.[2] ? Number(m[2]) : size - 1;

  if (start >= size || end >= size || start > end) {
    return new Response(null, {
      status: 416,
      headers: { "Content-Range": `bytes */${size}` },
    });
  }

  return new Response(rangedFileResponse(file, start, end), {
    status: 206,
    headers: {
      "Content-Type": type,
      "Content-Length": String(end - start + 1),
      "Content-Range": `bytes ${start}-${end}/${size}`,
      "Accept-Ranges": "bytes",
    },
  });
}

/** First free port at or above `from`, probing 20 ahead. */
async function freePort(from: number): Promise<number> {
  for (let p = from; p < from + 20; p++) {
    if (await isFree(p)) return p;
  }
  throw new Error(`[kino] no free port from ${from}`);
}

function isFree(port: number): Promise<boolean> {
  return new Promise((resolve) => {
    const probe = createServer();
    probe.once("error", () => resolve(false));
    probe.once("listening", () => probe.close(() => resolve(true)));
    probe.listen(port, "::");
  });
}

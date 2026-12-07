import { Hono } from "hono";
import { serve as honoServe } from "@hono/node-server";
import { createReadStream, existsSync, mkdirSync, statSync } from "node:fs";
import { createServer } from "node:net";
import { dirname, extname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { Preview } from "./preview.js";
import { render } from "./render.js";
import { previewPage, renderPage, livePage } from "./serve-pages.js";
import { buildAudioLevels } from "./audio-levels.js";
import { renderTakumiElements } from "./elements/takumi-elements.js";
import { renderAudioWav } from "./render-frames.js";
import { defaultFontPath } from "./compile.js";
import { getFFmpegBinaryPath } from "../encoder/probe.js";
import { normalizeComposition } from "../normalize/composition.js";
import { resolveTtsTracks, compositionHasTts } from "../tts/resolve.js";
import { resolveIsolateTracks, compositionHasIsolate } from "./resolve-isolate.js";
import type { KinoComposition } from "../types/index.js";
import type { RenderOptions } from "../types/render.js";

/**
 * A live preview server for a composition.
 *
 * Two things a browser needs from an editor, and they are different:
 *
 * - **Seek.** Scrub the timeline and see the frame under the cursor. This works
 *   by rendering the composition once to a small all-keyframe proxy, then
 *   seeking it â€” ~23 ms per frame, flat, regardless of timestamp. The first
 *   build is a full render at proxy size; after that scrubbing is instant.
 * - **Play.** A real mp4 with audio, joined from cached segments, so a re-render
 *   after an edit only re-encodes what changed.
 *
 * ## HMR
 *
 * Pass `reload: true` and the page reloads itself when the server restarts.
 * Under `tsx watch` (or any watcher that restarts the process) that means a
 * source change reaches the browser without a manual refresh: the page polls a
 * boot id, and a new id triggers `location.reload()`.
 *
 * The composition itself is not re-read here â€” the caller owns that. A watcher
 * restarting the process is what picks up a code change.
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
  /** Height of the seek proxy, in pixels. Default 360. */
  height?: number;
  /**
   * RAM budget for the decoded frame cache, in megabytes. Default 512.
   *
   * Frames are decoded once into memory so a seek is an array lookup instead of
   * a process spawn. A clip whose raw frames exceed this keeps the first part
   * resident and seeks the proxy for the rest.
   */
  frameCacheMB?: number;
  /**
   * Composite frames live instead of building a proxy. **Default false.**
   *
   * Kept as an option because the graph work behind it is sound (see
   * `.memory/findings-live-render.md`), but it is not the recommended path: a
   * heavy composition composites at ~15 fps and the HTTP path was never made
   * reliable. The proxy is what works — build once, then 0.5-5 ms per frame.
   *
   * Enable it only to experiment, and expect it to be slower than the proxy.
   */
  live?: boolean;
  /** Reload the page when the server restarts. Default true. */
  reload?: boolean;
  /** Directory for the proxy and segment cache. Default `.kino-serve` beside cwd. */
  dir?: string;
}

export interface ServeHandle {
  /** The port actually bound. */
  port: number;
  /** URL to open. */
  url: string;
  /** Stops the server and frees the proxy. */
  close: () => Promise<void>;
}

/**
 * Serves a composition for live preview. Resolves once listening.
 *
 * The returned handle keeps the server running; `close()` stops it. Under a
 * watcher the process is restarted, which is the intended way to pick up edits.
 */
export async function serve(
  composition: KinoComposition,
  options: ServeOptions = {}
): Promise<ServeHandle> {
  const height = options.height ?? 360;
  const dir = options.dir ?? ".kino-serve";
  const cacheDir = `${dir}/cache`;
  const playPath = `${dir}/preview.mp4`;

  const app = new Hono();

  /** Regenerated per process, so the page can tell the code moved on. */
  const bootId = `${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
  app.get("/api/boot", (c) => c.json({ bootId }));

  let session: Preview | undefined;
  let queue: Promise<unknown> = Promise.resolve();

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

  /**
   * Audio peaks for the timeline, built once.
   *
   * Audio is buffered differently from video on purpose: a second of it is tens
   * of KB, so the whole clip's envelope fits in a few KB and there is nothing to
   * window or evict. It is computed from the composition's resolved tracks (the
   * proxy itself is video-only), which is also why it has to wait for TTS.
   */
  let audioLevels: Awaited<ReturnType<typeof buildAudioLevels>> | undefined;
  let audioPromise: Promise<void> | undefined;

  function ensureAudio(): Promise<void> {
    if (audioLevels) return Promise.resolve();
    if (audioPromise) return audioPromise;
    audioPromise = (async () => {
      try {
        const resolved = compositionHasTts(composition)
          ? await resolveTtsTracks(composition)
          : composition;
        const norm = normalizeComposition(resolved);
        audioLevels = await buildAudioLevels(
          getFFmpegBinaryPath(options.ffmpegPath),
          norm.audio as { src: string; startTime?: number; duration?: number; volume?: number }[],
          norm.duration
        );
      } catch (err) {
        // A waveform is a nicety; a failure must not break the preview.
        console.warn(`[kino] audio levels unavailable: ${(err as Error).message}`);
      }
    })();
    return audioPromise;
  }

  /** Builds the seek proxy. Slow once; flat cost per frame afterwards. */
  app.post("/api/proxy", async (c) => {
    const started = Date.now();
    try {
      if (!session) {
        session = await enqueue(() =>
          Preview.open(composition, {
            height,
            format: "jpg",
            frameCacheMB: options.frameCacheMB,
            live: options.live,
          })
        );
      }
      // Decode the proxy into RAM now, so the first scrub is not the first
      // decode. In live mode there is no proxy or cache, so this is a no-op.
      const warmStart = Date.now();
      await session.warmCache();
      const cacheMs = Date.now() - warmStart;

      return c.json({
        success: true,
        ms: Date.now() - started,
        cacheMs,
        live: session.isLive,
        duration: session.length,
        fps: session.frameRate,
        size: session.size,
        cache: await session.getCacheStats(),
        scenes: sceneMarkers,
      });
    } catch (err: unknown) {
      const e = err as { message?: string };
      return c.json({ success: false, error: e?.message ?? String(err) }, 500);
    }
  });

  /**
   * One frame.
   *
   * `?raw=1` returns rgb24 bytes with the dimensions in headers — the browser
   * paints them with `putImageData`, which is a memcpy. That path is ~0.2 ms.
   * Without `raw` the frame is JPEG, which needs a process spawn (~640 ms on
   * Windows), so it exists for `<img>` and vision models, not for scrubbing.
   */
  app.get("/api/frame", async (c) => {
    if (!session) return c.json({ success: false, error: "no proxy yet" }, 409);
    const t = Number(c.req.query("t") ?? "0");
    if (!Number.isFinite(t)) return c.json({ success: false, error: "bad t" }, 400);

    if (c.req.query("raw")) {
      // Cache hit is an array lookup; a miss seeks the proxy. Neither path
      // errors for a valid timestamp, so dragging past the end of the cache
      // feels slower instead of breaking.
      try {
        const frame = await session.rawFrameAt(t);
        return new Response(new Uint8Array(frame.data), {
          headers: {
            "Content-Type": "application/octet-stream",
            "Cache-Control": "no-store",
            "X-Frame-Width": String(frame.width),
            "X-Frame-Height": String(frame.height),
          },
        });
      } catch (err: unknown) {
        const e = err as { message?: string };
        return c.json({ success: false, error: e?.message ?? String(err) }, 500);
      }
    }

    try {
      const frame = await session.frame(t);
      return new Response(new Uint8Array(frame.data), {
        headers: {
          "Content-Type": "image/jpeg",
          "Cache-Control": "no-store",
          "X-Frame-Ms": String(frame.ms),
        },
      });
    } catch (err: unknown) {
      const e = err as { message?: string };
      return c.json({ success: false, error: e?.message ?? String(err) }, 500);
    }
  });

  /**
   * The proxy as a playable video.
   *
   * Every frame in it is a keyframe, so a `<video>` plays it smoothly and seeks
   * instantly. This is the same artifact the frame endpoint reads, which means
   * playback and scrubbing can never disagree about what the clip looks like.
   */
  app.get("/api/proxy.mp4", (c) => {
    if (!session) return c.json({ success: false, error: "no proxy yet" }, 409);
    return rangeServe(session.proxyFile, c.req.header("range"), "video/mp4");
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
      // size; the default keeps the proxy-height render the /render page asks
      // for, so exporting a long chapter from the browser stays quick.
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

  /** The preview player. Builds a proxy, then plays and scrubs it. */
  app.get("/", (c) => html(previewPage(options.reload !== false)));

  /** The render screen. Produces the final mp4. Separate from the preview. */
  app.get("/render", (c) => html(renderPage(options.reload !== false)));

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
  const mixPath = `${dir}/live-mix.wav`;
  let livePromise: Promise<{
    norm: ReturnType<typeof normalizeComposition>;
    takumi: Record<string, string>;
    hasAudio: boolean;
  }> | undefined;

  function ensureLive() {
    if (!livePromise) {
      livePromise = (async () => {
        const ffmpegBin = getFFmpegBinaryPath(options.ffmpegPath);
        const step0 = compositionHasTts(composition)
          ? await resolveTtsTracks(composition)
          : composition;
        const resolved = compositionHasIsolate(step0)
          ? await resolveIsolateTracks(step0, { ffmpegBin, verbose: options.verbose })
          : step0;
        // Takumi temp files intentionally stay alive for the process: the
        // live page keeps referencing them. A dev server's lifetime bounds it.
        const takumi = await renderTakumiElements(resolved);
        const norm = normalizeComposition(resolved);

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
          if (/^https?:\/\//i.test(src) || src.startsWith("yt:")) return undefined;
          const abs = resolve(src);
          return existsSync(abs) ? abs : undefined;
        };

        const backgrounds = [norm.background, ...norm.scenes.map((s) => s.background)];
        for (const bg of backgrounds) {
          if (bg?.type === "image") {
            const f = localFile(bg.src);
            if (f) bg.src = regAsset(f);
          }
        }
        for (const scene of norm.scenes) {
          for (const el of scene.elements) {
            if (el.type === "image") {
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
        return { norm, takumi: takumiJson, hasAudio: norm.audio.length > 0 };
      })();
    }
    return livePromise;
  }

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
    return new Response(createReadStream(file) as unknown as ReadableStream, {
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
        scenes: sceneMarkers,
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
      return new Response(createReadStream(font) as unknown as ReadableStream, {
        headers: { "Content-Type": "font/ttf", "Cache-Control": "no-store" },
      });
    }
    return serveIndexed(fontPaths, n);
  });

  /** The one global audio mix, rendered once and cached beside the proxy. */
  app.get("/api/mix.wav", async (c) => {
    try {
      const live = await ensureLive();
      if (!live.hasAudio) return c.json({ success: false, error: "no audio tracks" }, 404);
      if (!existsSync(mixPath)) {
        mkdirSync(dir, { recursive: true });
        await enqueue(() =>
          renderAudioWav(live.norm, getFFmpegBinaryPath(options.ffmpegPath), mixPath)
        );
      }
      return new Response(createReadStream(mixPath) as unknown as ReadableStream, {
        headers: { "Content-Type": "audio/wav", "Cache-Control": "no-store" },
      });
    } catch (err: unknown) {
      const e = err as { message?: string };
      return c.json({ success: false, error: e?.message ?? String(err) }, 500);
    }
  });

  /** The browser draw bundle (tsup's second entry). Walk up like the fonts. */
  app.get("/api/frame-draw.js", (c) => {
    let dirWalk = resolve(dirname(fileURLToPath(import.meta.url)));
    for (let i = 0; i < 5; i++) {
      const p = join(dirWalk, "dist", "browser", "frame-draw.js");
      if (existsSync(p)) {
        return new Response(createReadStream(p) as unknown as ReadableStream, {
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

  /** The live canvas player. Draws frames in the browser; no proxy build. */
  app.get("/live", (c) => html(livePage(options.reload !== false)));
  const port = await freePort(options.port ?? 3333);
  const server = await new Promise<ReturnType<typeof honoServe>>((resolve, reject) => {
    const s = honoServe({ fetch: app.fetch, port }, () => resolve(s));
    s.on("error", reject);
  });

  console.log(`[kino] preview at http://localhost:${port}`);

  return {
    port,
    url: `http://localhost:${port}`,
    close: async () => {
      session?.close();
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
    return new Response(createReadStream(file) as unknown as ReadableStream, {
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

  return new Response(createReadStream(file, { start, end }) as unknown as ReadableStream, {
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

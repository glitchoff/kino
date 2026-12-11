import { execFile } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

/**
 * Node videoStill loader for the frame engine: skia-canvas has no video
 * decoder, so each requested timestamp is decoded to a still PNG with
 * ffmpeg (`-ss` before `-i` seeks to the nearest keyframe then decodes
 * accurately to the exact frame) and handed to skia as an ordinary image.
 *
 * Results are cached per (src, frame-quantized time): scrubbing back and
 * forth in `serve()` reuses stills, and sequential rendering at a fixed fps
 * decodes each frame once. Cache the loader per composition, not per frame.
 */
export interface VideoFrameLoaderOptions {
  ffmpegBin: string;
  /** skia loadImage, injected so this module stays skia-agnostic in tests. */
  loadImage: (path: string) => Promise<any>;
  /** Map an element src to a local path (staging) or an http(s) URL as-is. */
  resolveSrc: (src: string) => string | Promise<string>;
  /** Quantize timestamps to 1/fps steps. Default 30. */
  fps?: number;
  /** Directory for decoded stills. Created under tmpdir() when omitted. */
  dir?: string;
}

export function makeVideoFrameLoader(
  opts: VideoFrameLoaderOptions
): (src: string, timeSec: number) => Promise<any> {
  const fps = opts.fps && opts.fps > 0 ? opts.fps : 30;
  const cache = new Map<string, Promise<any>>();
  let dir = opts.dir;
  const ensureDir = () => {
    if (!dir) dir = mkdtempSync(join(tmpdir(), "kino-vframes-"));
    else if (!existsSync(dir)) mkdirSync(dir, { recursive: true });
    return dir;
  };
  return (src, timeSec) => {
    const t = Math.max(0, timeSec);
    const q = Math.round(t * fps) / fps;
    const key = `${src}@${q.toFixed(3)}`;
    let hit = cache.get(key);
    if (!hit) {
      hit = (async () => {
        const file = await opts.resolveSrc(src);
        const out = join(ensureDir(), `${encodeURIComponent(src).replace(/%/g, "_")}-${Math.round(q * fps)}.png`);
        const extract = (at: number) =>
          new Promise<void>((resolveP, rejectP) => {
            execFile(
              opts.ffmpegBin,
              ["-hide_banner", "-loglevel", "error", "-y", "-ss", at.toFixed(3), "-i", file, "-frames:v", "1", "-q:v", "3", out],
              (err) => (err ? rejectP(new Error(`[kino:frames] failed to decode video frame at ${at}s from ${src}: ${err.message}`)) : resolveP())
            );
          });
        await extract(q);
        // Past-EOF seeks succeed with no output frame: walk back to the last
        // real frame instead of failing the whole preview frame.
        for (let back = 1; !existsSync(out) && back <= 90; back++) {
          const at = Math.max(0, q - back / fps);
          await extract(at);
          if (at === 0) break;
        }
        if (!existsSync(out)) throw new Error(`[kino:frames] no video frame decoded from ${src} at ${q}s`);
        return opts.loadImage(out);
      })();
      cache.set(key, hit);
      hit.catch(() => cache.delete(key));
    }
    return hit;
  };
}

import { spawnSync } from "node:child_process";
import { copyFileSync, mkdirSync, rmSync, writeFileSync } from "node:fs";
import { basename, dirname, join, resolve } from "node:path";
import { compile } from "./compile.js";
import { extractKino, readKinoManifest } from "../artifact/index.js";
import { normalizeComposition } from "../normalize/index.js";
import { getFFmpegBinaryPath } from "../encoder/probe.js";
import { resolveEncoderSync, buildEncoderFlags } from "./encoder-flags.js";
import type { KinoComposition, NormalizedAudioTrack, RenderOptions } from "../types/index.js";
import { retimedDuration } from "./speed.js";
import {
  planSegments,
  writeConcatList,
  writeSegmentManifest,
  type Segment,
} from "./segment-cache.js";
import { scratchDir } from "./scratch.js";

export interface CachedRenderResult {
  output: string;
  /** Segments reused from a previous run. */
  reused: number;
  /** Segments actually rendered this run. */
  rendered: number;
  segments: { id: string; cached: boolean }[];
}

/**
 * Renders a composition as independently cached scene segments, then joins them
 * with `-f concat -c copy`.
 *
 * The point is iteration: change one scene and only the segments containing it
 * are re-rendered. A transition makes a scene and its predecessor one unit (the
 * fade is drawn from both), so an edit invalidates at most two segments.
 *
 * `-c copy` only works when every segment encodes identically, so the encode
 * flags are computed once here and passed to every segment, and each segment is
 * forced to start on a keyframe.
 */
export function renderSegmented(
  composition: KinoComposition,
  options: RenderOptions,
  cacheDir: string
): CachedRenderResult {
  const norm = normalizeComposition(composition);
  const segments = planSegments(norm, cacheDir);
  const ffmpeg = getFFmpegBinaryPath(options.ffmpegPath);

  const encoder = resolveEncoderSync(options);
  const encoderFlags = buildEncoderFlags(encoder, options.preset, options.crf);
  // `-c copy` concat requires identical parameters in every segment, so these
  // are resolved once and reused rather than recomputed per segment.
  const fixed = [...encoderFlags, "-g", String(Math.round(norm.fps * 2))];

  const work = scratchDir("segments-", { outputPath: options.output, ram: options.ram });

  try {
    let rendered = 0;
    let reused = 0;

    for (const segment of segments) {
      if (segment.cached) {
        reused++;
        continue;
      }
      renderOneSegment(norm, segment, ffmpeg, fixed, work, options);
      rendered++;
    }

    const listPath = join(work, "concat.txt");
    writeConcatList(segments, listPath);
    writeSegmentManifest(segments, join(cacheDir, "manifest.json"));

    const out = resolve(options.output);
    mkdirSync(dirname(out), { recursive: true });
    const res = spawnSync(
      ffmpeg,
      [
        "-hide_banner", "-loglevel", "error", "-y",
        "-f", "concat", "-safe", "0", "-i", listPath,
        "-c", "copy", out,
      ],
      { encoding: "utf8", timeout: 600_000 }
    );
    if (res.status !== 0) {
      throw new Error(
        `Failed to join segments:\n${(res.stderr || res.error?.message || "").trim()}`
      );
    }

    return {
      output: options.output,
      reused,
      rendered,
      segments: segments.map((s) => ({ id: s.id, cached: s.cached })),
    };
  } finally {
    rmSync(work, { recursive: true, force: true });
  }
}

/**
 * Rebase composition audio tracks onto a segment's local timeline.
 *
 * Scenes in a segment sub-compilation are rebased to zero (their startTimes
 * shift by `-baseStart`), but audio tracks kept their absolute startTimes —
 * so a narration track starting at t=2 s got `adelay=2000` inside a 2 s
 * segment and fell entirely outside the slice: every segment rendered
 * silence for that track (measured 2026-12-07: cached multi-track renders
 * came out at -91 dBFS; the 2026-11-21 finding of -55 LUFS cached vs
 * -28 LUFS one-shot was this, not a gain bug). Tracks are shifted by the
 * same base, trimmed at the segment edge via source offset, and dropped
 * when they end before the segment starts. Ducking references to dropped
 * tracks are pruned (and a duck with no remaining sidechains is removed,
 * since sidechaincompress cannot run without a key).
 *
 * Fades: a fade-in that already played before the segment is dropped; a
 * fade-out is kept only when the track has a declared duration (its
 * maths is duration-relative and stays correct after shifting) — a
 * duration-less track's fade-out is relative to the full composition end,
 * which a segment cannot reproduce, so it is dropped rather than replayed
 * at every segment boundary.
 */
function rebaseAudioTracks(
  tracks: NormalizedAudioTrack[],
  baseStart: number,
  subDuration: number
): NormalizedAudioTrack[] {
  if (baseStart === 0) return tracks;
  const sliceEnd = baseStart + subDuration;
  const out: NormalizedAudioTrack[] = [];
  for (const t of tracks) {
    const speed = t.speed ?? 1;
    const start = t.startTime ?? 0;
    let end: number;
    if (t.segments && t.segments.length > 0) {
      end = start + t.segments.reduce((s, sg) => s + (sg.duration !== undefined ? retimedDuration(sg.duration, speed) : Infinity), 0);
    } else if (t.duration !== undefined) {
      end = start + retimedDuration(t.duration, speed);
    } else {
      end = Infinity;
    }
    if (end <= baseStart) continue;

    const shift = Math.max(0, baseStart - start);
    const rebased: NormalizedAudioTrack = { ...t, startTime: Math.max(0, start - baseStart) };
    if (t.segments && t.segments.length > 0) {
      rebased.segments = clipSegments(t.segments, shift, speed);
      if (rebased.segments.length === 0) continue;
      if (shift > 0) rebased.fadeIn = undefined;
    } else if (shift > 0) {
      rebased.offset = (t.offset ?? 0) + shift * speed;
      if (t.duration !== undefined) {
        rebased.duration = Math.max(0, t.duration - shift * speed);
      } else {
        // No declared duration: buildChain would trim to
        // `atrim=offset:totalDuration`, and the shifted offset (source
        // seconds) can exceed the sub-comp's totalDuration, emptying the
        // track. Give it the slice's remaining length explicitly.
        rebased.duration = Math.max(0, (sliceEnd - Math.max(start, baseStart)) * speed);
      }
      rebased.fadeIn = undefined;
      if (t.duration === undefined) rebased.fadeOut = undefined;
    }
    out.push(rebased);
  }
  const ids = new Set(out.map((t) => t.id).filter((id): id is string => id !== undefined));
  for (const t of out) {
    if (!t.duck) continue;
    const by = t.duck.by.filter((id) => ids.has(id));
    t.duck = by.length > 0 ? { ...t.duck, by } : undefined;
  }
  return out;
}

/** Trim joined cuts to the portion at or after `shift` (timeline seconds). */
function clipSegments(
  segments: NonNullable<NormalizedAudioTrack["segments"]>,
  shift: number,
  speed: number
): NonNullable<NormalizedAudioTrack["segments"]> {
  const out: NonNullable<NormalizedAudioTrack["segments"]> = [];
  let pos = 0;
  for (const seg of segments) {
    const cutDur = seg.duration !== undefined ? retimedDuration(seg.duration, speed) : Infinity;
    const cutEnd = pos + cutDur;
    if (cutEnd > shift) {
      const consumed = Math.max(0, shift - pos);
      out.push({
        src: seg.src,
        offset: (seg.offset ?? 0) + consumed * speed,
        duration:
          seg.duration !== undefined ? Math.max(0, seg.duration - consumed * speed) : undefined,
      });
    }
    pos = cutEnd;
  }
  return out;
}

/**
 * Renders one segment: the scene, plus its predecessor when a transition joins
 * them, cut to the slice the segment owns.
 */
function renderOneSegment(
  norm: ReturnType<typeof normalizeComposition>,
  segment: Segment,
  ffmpeg: string,
  encoderFlags: string[],
  work: string,
  options: RenderOptions
): void {
  // Build a composition containing only the scenes this segment needs, with
  // their original timing so the transition geometry is unchanged.
  // Build a composition containing only the scenes this segment needs. Their
  // original *relative* timing is preserved so the transition geometry matches
  // the full render; the first scene is rebased to zero.
  const wanted = new Set(segment.renderIndices);
  const firstIndex = Math.min(...segment.renderIndices);
  const baseStart = Number(norm.scenes[firstIndex]?.startTime ?? 0);
  const sub = {
    ...norm,
    // Audio tracks live on the composition timeline; rebase them onto this
    // segment's zero or they land outside the slice (see rebaseAudioTracks).
    audio: rebaseAudioTracks(
      norm.audio ?? [],
      baseStart,
      norm.scenes.filter((_, i) => wanted.has(i)).reduce((s, sc) => s + (sc.duration ?? 0), 0)
    ),
    scenes: norm.scenes
      .filter((_, i) => wanted.has(i))
      .map((scene, i) => ({
        ...scene,
        // The first scene of a sub-composition has no predecessor to fade from,
        // so it must not carry a transition. Only the *later* scene's incoming
        // transition is wanted here — that is the one this segment renders.
        transition: i === 0 ? undefined : scene.transition,
        startTime: Number(scene.startTime ?? 0) - baseStart,
      })),
  } as unknown as KinoComposition;

  const segDir = join(work, `seg-${segment.index}`);
  mkdirSync(segDir, { recursive: true });
  const kinoPath = join(segDir, "segment.kino");

  compile(sub, {
    ...options,
    kinoPath,
    // Segments must not inherit a preview height, or `-c copy` joins a preview
    // to a full render. Preview renders whole compositions, not segments.
    preview: undefined,
  });

  const extractDir = join(segDir, "extract");
  mkdirSync(extractDir, { recursive: true });
  extractKino(kinoPath, extractDir);
  const manifest = readKinoManifest(kinoPath);

  // Drop the compile-time output and encode flags; this run supplies its own so
  // every segment matches byte-for-byte in codec parameters.
  const args = stripOutputAndEncode(manifest.ffmpegArgs);
  const target = join(segDir, basename(segment.path));

  const full = [
    ...args,
    ...encoderFlags,
    // Seek and trim after decode so the transition is already composited; the
    // slice starts on a keyframe because `-g` above forces one every 2s and the
    // concat demuxer needs a clean start.
    "-ss", String(segment.offset),
    "-t", String(segment.duration),
    target,
  ];

  const res = spawnSync(ffmpeg, full, {
    encoding: "utf8",
    timeout: 900_000,
    cwd: extractDir,
  });
  if (res.status !== 0) {
    throw new Error(
      `Segment '${segment.id}' failed:\n${(res.stderr || res.error?.message || "").trim()}`
    );
  }

  // Move into the cache only once it is complete, so an interrupted render
  // never leaves a truncated segment that a later run trusts.
  copyFileSync(target, segment.path);
  writeFileSync(`${segment.path}.done`, "", "utf8");
}

/**
 * Removes everything that describes the *whole* composition's output: the
 * output path, the encode flags, and the composition-wide `-t`.
 *
 * The `-t <duration>` matters as much as the codec flags. It is baked into the
 * manifest and ffmpeg takes the **first** `-t` as the output duration, so
 * leaving it in makes every segment as long as the entire composition and the
 * caller's per-segment `-t` is ignored. A 3-scene probe hid this because every
 * slice was nearly the same length as the whole clip; a real clip with mixed
 * scene lengths produces a broken timeline.
 */
function stripOutputAndEncode(args: string[]): string[] {
  // Cut from the output-mapping tail onwards. `-map` is kept (the filtergraph's
  // output pad is still needed) but `-t` and the codecs are not.
  const cut = args.findIndex((a) => a === "-c:v" || a === "-c:a");
  const head = cut >= 0 ? args.slice(0, cut) : args.slice(0, -1);

  const out: string[] = [];
  for (let i = 0; i < head.length; i++) {
    if (head[i] === "-t") {
      // Drop the flag and its value.
      i++;
      continue;
    }
    out.push(head[i]);
  }
  return out;
}

import type { KinoComposition } from "../types/composition.js";
import type { AudioTrack } from "../types/audio.js";
import { statSync } from "node:fs";
import { exportStems, run, separateSource, type Stem } from "./separate.js";

/**
 * Runs `isolate` on every audio track that asked for it, before compile.
 *
 * `compile()` is synchronous and only ever sees real files, so separation
 * happens here — the same shape as TTS: `render()` awaits this and hands
 * compile a composition whose tracks point at stems on disk.
 *
 * The source is left alone: a track that asks for `instrumental` keeps its
 * `offset`, `duration`, `speed`, fades and `startTime`, all of which describe
 * the source and apply equally to the stem, which runs the same length.
 *
 * ```ts
 * composition().audio([
 *   { src: "./song.mp3", isolate: "instrumental" },   // band, no singer
 *   { src: "./song.mp3", isolate: { mode: "split", save: "./stems" } },
 * ]);
 * ```
 */
export async function resolveIsolateTracks(
  comp: KinoComposition,
  options: { ffmpegBin: string; verbose?: boolean }
): Promise<KinoComposition> {
  const audio = comp.audio;
  if (!audio) return comp;
  const tracks: AudioTrack[] = Array.isArray(audio) ? audio : [audio];

  // One source can feed several tracks (a vocal and a bed from the same file).
  // separateSource caches by source, so the second track costs nothing — but
  // the promise is memoised here too, so concurrent work cannot start twice.
  const pending = new Map<string, Promise<Record<Stem, string>>>();
  const separateOnce = (src: string) => {
    const key = `${src}`;
    const existing = pending.get(key);
    if (existing) return existing;
    const job = separateSource(src, options);
    pending.set(key, job);
    return job;
  };

  const resolved: AudioTrack[] = [];
  for (const track of tracks) {
    const iso = track.isolate;
    if (iso === undefined) {
      resolved.push(track);
      continue;
    }

    const mode = typeof iso === "string" ? iso : iso.mode;
    const src = typeof track.src === "string" ? track.src : undefined;
    if (src === undefined) {
      throw new Error(
        "isolate needs a file source. A tts() track is already a single voice and cannot be separated."
      );
    }

    const stems = await separateOnce(src);

    if (typeof iso === "object" && iso.save) {
      await exportStems(stems, iso.save, {
        ffmpegBin: options.ffmpegBin,
        format: iso.format,
        bitrate: iso.bitrate,
        verbose: options.verbose,
      });
    }

    if (mode === "split") {
      // Both stems summed is the source; `split` exists to write the files out,
      // not to change what plays.
      resolved.push({ ...track, isolate: undefined });
      continue;
    }

    let kept = stems[mode];
    // `restoreHighs` is a corrective shelf, not a model step. It is applied to
    // the kept stem and the result cached beside it, so compile() sees a plain
    // file and a re-render does not re-encode.
    if (typeof iso === "object" && iso.restoreHighs === true) {
      kept = await brighten(kept, options);
    }

    resolved.push({ ...track, src: kept, isolate: undefined } as AudioTrack);
  }

  return {
    ...comp,
    audio: Array.isArray(audio) ? resolved : resolved[0],
  };
}

/** True when any audio track still needs separating. */
export function compositionHasIsolate(comp: KinoComposition): boolean {
  const audio = comp.audio;
  if (!audio) return false;
  const tracks = Array.isArray(audio) ? audio : [audio];
  return tracks.some((track) => track.isolate !== undefined);
}

/**
 * Puts back the top end separation over-subtracts.
 *
 * A +5 dB high shelf at 6 kHz. Measured on a dense mix, separation lost 4.7 dB
 * above 6 kHz and the shelf recovered 3.1 dB of it; on a cleaner track the loss
 * is only 1.5 dB, which is why this is opt-in rather than automatic.
 *
 * **It restores what survived, not what was removed.** It is a corrective EQ,
 * not a reconstruction — and it amplifies whatever artifacts sit in that band.
 *
 * Written beside the stem as `<stem>.bright.wav`, so a re-render reuses it.
 */
async function brighten(stem: string, options: { ffmpegBin: string; verbose?: boolean }): Promise<string> {
  const target = stem.replace(/\.wav$/i, ".bright.wav");
  if (target === stem) return stem;
  try {
    if (statSync(target).size > 1024) return target;
  } catch {
    /* not built yet */
  }
  await run(options.ffmpegBin, [
    "-hide_banner",
    "-nostats",
    "-y",
    "-i",
    stem,
    "-af",
    "highshelf=f=6000:g=5:width_type=o:width=1.0",
    "-c:a",
    "pcm_f32le",
    target,
  ]);
  if (options.verbose) console.log(`[kino] isolate: restored highs on ${stem}`);
  return target;
}

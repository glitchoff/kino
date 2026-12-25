import type { AudioTrack, NormalizedAudioTrack } from "../types/index.js";
import { isTtsSpec } from "../tts/piper.js";
import { parseDuration, parseVolume } from "./unit-parser.js";

const DEFAULT_DUCK = { amount: 0.3, attack: 0.02, release: 0.4, threshold: 0.02 };
const DEFAULT_VAD = { threshold: 0.5, minSilence: 0.25, minSpeech: 0.1, pad: 0.05 };

const STEMS: readonly string[] = ["vocals", "instrumental", "split"];

/**
 * Reduce `isolate` to the stem to keep, rejecting anything that is not a stem.
 *
 * A typo here is expensive — it would surface as a model download followed by a
 * confusing failure — so it is caught while normalizing, next to the track.
 */
function normalizeIsolate(track: AudioTrack): NormalizedAudioTrack["isolate"] {
  const iso = track.isolate;
  if (iso === undefined) return undefined;
  const mode = typeof iso === "string" ? iso : iso?.mode;
  if (typeof mode !== "string" || !STEMS.includes(mode)) {
    throw new Error(
      `Audio track${track.id ? ` '${track.id}'` : ""} has isolate: ${JSON.stringify(iso)}, ` +
        `which is not a stem. Use "vocals", "instrumental" or "split".`
    );
  }
  return mode as NormalizedAudioTrack["isolate"];
}

/** Strip `duck` from a track: it is resolved later, once every id is known. */
function normalizeOne(track: AudioTrack): NormalizedAudioTrack {
  // `segments` wins over `src`: a track with cuts is defined by its cuts, and
  // its `src` is the first segment's source so nothing downstream sees a track
  // without one.
  const segments = track.segments?.map((s) => ({
    src: s.src,
    offset: parseDuration(s.offset),
    duration: parseDuration(s.duration),
  }));
  const source =
    segments && segments.length > 0
      ? segments[0].src
      : typeof track.src === "string"
        ? track.src
        : (() => {
            if (isTtsSpec(track.src)) {
              throw new Error(
                "tts() audio reached the compiler unresolved. Render through render() so speech is synthesised first."
              );
            }
            return track.src as unknown as string;
          })();

  const out: NormalizedAudioTrack = {
    src: source,
    startTime: parseDuration(track.startTime) ?? 0,
    offset: parseDuration(track.offset),
    duration: parseDuration(track.duration),
    volume: parseVolume(track.volume),
    speed: track.speed,
    loop: track.loop,
    fadeIn: parseDuration(track.fadeIn),
    fadeOut: parseDuration(track.fadeOut),
  };
  if (segments && segments.length > 0) out.segments = segments;
  const isolate = normalizeIsolate(track);
  if (isolate !== undefined) out.isolate = isolate;
  // Only the object form can carry a device; the bare-string form uses the
  // default, so nothing is stored for it.
  if (typeof track.isolate === "object" && track.isolate?.device) {
    out.isolateDevice = track.isolate.device;
  }
  if (typeof track.isolate === "object" && track.isolate?.save) {
    out.isolateSave = {
      dir: track.isolate.save,
      // MP3 by default: measured better by ear on separated stems, and the
      // encoder's discarded content is the separation's own residue.
      format: track.isolate.format ?? "mp3",
      bitrate: track.isolate.bitrate,
    };
  }
  if (track.id !== undefined) out.id = track.id;
  return out;
}

/**
 * Normalize the composition's declared audio tracks.
 *
 * Does not resolve `duck` — narration and sfx tracks are appended later in
 * `normalizeComposition`, so ducking runs over the finished list. See
 * `resolveDucking`.
 */
export function normalizeAudio(audio?: AudioTrack | AudioTrack[]): NormalizedAudioTrack[] {
  if (!audio) return [];
  const tracks = Array.isArray(audio) ? audio : [audio];
  return tracks.map(normalizeOne);
}

/**
 * Resolve every `duck` entry against the finished track list.
 *
 * `declared` is the raw input, needed because the resolved tracks no longer
 * carry the author's `duck: true | DuckConfig`. Tracks appended later (narration,
 * sfx) have no `duck` and are skipped.
 */
export function resolveDucking(
  tracks: NormalizedAudioTrack[],
  declared?: AudioTrack | AudioTrack[]
): NormalizedAudioTrack[] {
  if (!declared) return tracks;
  const raw = Array.isArray(declared) ? declared : [declared];

  const byId = new Map<string, NormalizedAudioTrack>();
  for (const t of tracks) {
    if (t.id) byId.set(t.id, t);
  }

  raw.forEach((track) => {
    if (track.duck === undefined || track.duck === false) return;

    // Resolve the target by id, not by position. `tracks` gains narration and
    // sfx entries before this runs, so an index into `raw` no longer points at
    // the same track in `tracks` once anything has been appended ahead of it.
    const target = track.id ? byId.get(track.id) : undefined;
    if (!target) return;

    const config = track.duck === true ? {} : track.duck;
    const by =
      config.by === undefined ? undefined : Array.isArray(config.by) ? config.by : [config.by];

    let sources: string[];
    if (by) {
      sources = by;
    } else {
      // Duck under every speech track except itself.
      sources = tracks
        .filter((t) => t.speech && t !== target && t.id !== undefined)
        .map((t) => t.id!);
      if (sources.length === 0) {
        throw new Error(
          `Audio track${target.id ? ` '${target.id}'` : ""} has duck: true but there is no speech to duck under. ` +
            `Add a tts()/s.say() track, or name one with duck: { by: "..." }.`
        );
      }
    }

    if (target.id !== undefined && sources.includes(target.id)) {
      throw new Error(`Audio track '${target.id}' cannot duck under itself.`);
    }
    for (const source of sources) {
      if (!byId.has(source)) {
        const known = [...byId.keys()];
        throw new Error(
          `Audio track${target.id ? ` '${target.id}'` : ""} ducks under '${source}', which does not exist. ` +
            (known.length ? `Known ids: ${known.join(", ")}.` : "No track has an id.")
        );
      }
    }

    const amount = config.amount ?? DEFAULT_DUCK.amount;
    if (!(amount > 0 && amount <= 1)) {
      throw new Error(
        `Audio duck amount is the level to drop *to*, so it must be in (0, 1]. Got ${config.amount}.`
      );
    }

    // Default to VAD-gated keying (real speech-presence ducking). Falls back
    // to raw sidechain level if the VAD runtime/model is unavailable.
    const vad = config.vad === false
      ? undefined
      : { ...DEFAULT_VAD, ...(config.vad === true || config.vad === undefined ? {} : (config.vad as any)) };

    target.duck = {
      by: sources,
      amount,
      attack: config.attack ?? DEFAULT_DUCK.attack,
      release: config.release ?? DEFAULT_DUCK.release,
      threshold: config.threshold ?? DEFAULT_DUCK.threshold,
      ...(vad ? { vad } : {}),
    };
  });

  return tracks;
}

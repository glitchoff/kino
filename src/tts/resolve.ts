import type { KinoComposition } from "../types/composition.js";
import type { AudioTrack } from "../types/audio.js";
import { existsSync } from "node:fs";
import { join } from "node:path";
import {
  defaultTtsCacheDir,
  isTtsSpec,
  isVoice,
  resolveVoice,
  customCacheKey,
  synthesizeToWav,
  ttsCacheKey,
  wavDuration,
  type TtsSpec,
} from "./piper.js";
import { commandCacheKey, type CommandEngineOptions } from "./command.js";
import { serverCacheKey, type ServerEngineOptions } from "./server.js";

/** Synthesises one spec, memoised so repeated lines are only spoken once. */
async function synthesizeAll(specs: TtsSpec[]): Promise<Map<TtsSpec, string>> {
  const out = new Map<TtsSpec, string>();
  for (const spec of specs) {
    const existing = out.get(spec);
    if (existing) continue;
    out.set(spec, await synthesizeToWav(spec.text, spec.options));
  }
  return out;
}

/**
 * Replaces `tts()` sources — both `composition.audio` entries and scene-level
 * `s.say()` narration — with synthesised WAV paths.
 *
 * `compile()` is synchronous, so synthesis happens here first: `render()`
 * awaits this and then hands compile a composition that contains only real
 * files. Scene structure and timings are untouched.
 */
/** Every `tts()` spec in a composition: audio tracks first, then scene narration. */
export function collectTtsSpecs(comp: KinoComposition): TtsSpec[] {
  const audio = comp.audio;
  const tracks: AudioTrack[] = audio ? (Array.isArray(audio) ? audio : [audio]) : [];
  const specs: TtsSpec[] = [];
  for (const track of tracks) {
    const src: unknown = (track as { src?: unknown }).src;
    if (isTtsSpec(src)) specs.push(src);
    else if (isVoice(src)) specs.push(src.spec);
  }
  for (const scene of comp.scenes) {
    const narration = (scene as { narration?: unknown[] }).narration;
    if (Array.isArray(narration)) {
      for (const entry of narration) {
        if (isTtsSpec(entry)) specs.push(entry);
        else if (isVoice(entry)) specs.push(entry.spec);
      }
    }
  }
  return specs;
}

/** The cache key a spec synthesises to, for either engine. */
export function ttsSpecCacheKey(spec: TtsSpec): string {
  const o = spec.options;
  const rate = o.rate ?? 1;
  if (o.engine === "command") {
    return commandCacheKey(spec.text, o as CommandEngineOptions, rate);
  }
  if (o.engine === "server") {
    return serverCacheKey(spec.text, o as ServerEngineOptions, rate);
  }
  if (o.engine === "custom") {
    return customCacheKey(spec.text, o, rate);
  }
  return ttsCacheKey(spec.text, resolveVoice(o.voice), rate);
}

/**
 * True when this spec's WAV is already in the cache — synthesis would be a
 * file read, not a subprocess. Specs that opt out of caching report false:
 * there is no stable file to point at.
 */
export function ttsSpecRendered(spec: TtsSpec): boolean {
  const o = spec.options;
  if (o.cache === false || o.cacheDir === false) return false;
  // A custom engine without an id has no stable cache file to point at.
  if (o.engine === "custom" && !o.customId) return false;
  try {
    const dir = typeof o.cacheDir === "string" ? o.cacheDir : defaultTtsCacheDir();
    return existsSync(join(dir, `${ttsSpecCacheKey(spec)}.wav`));
  } catch {
    return false;
  }
}

export async function resolveTtsTracks(
  comp: KinoComposition,
  options?: { skipUnrendered?: boolean; previewOptions?: import("./piper.js").TtsOptions }
): Promise<KinoComposition> {
  const audio = comp.audio;
  const tracks: AudioTrack[] = audio ? (Array.isArray(audio) ? audio : [audio]) : [];

  const specs = collectTtsSpecs(comp);
  if (!specs.length) return comp;
  // With skipUnrendered, cold specs become the placeholder path instead of
  // blocking on synthesis — the live preview's click-to-render flow.
  const toSynthesize = options?.skipUnrendered ? specs.filter(ttsSpecRendered) : specs;
  const wavs = await synthesizeAll(toSynthesize);
  // Preview voices: cold specs synthesized with caller-supplied cheap
  // options (e.g. a local KittenTTS command) so the preview can speak
  // every line without touching the real (possibly remote) engines.
  // Their cache keys derive from the preview options, so real lines
  // are never marked rendered by a preview pass.
  const previewWavs = new Map<TtsSpec, string>();
  if (options?.previewOptions) {
    for (const spec of specs) {
      if (wavs.has(spec)) continue;
      previewWavs.set(spec, await synthesizeToWav(spec.text, options.previewOptions));
    }
  }
  const pathFor = (spec: TtsSpec) => wavs.get(spec) ?? previewWavs.get(spec) ?? "tts-pending.wav";

  const resolvedTracks: AudioTrack[] = tracks.map((track) => {
    const src: unknown = (track as { src?: unknown }).src;
    if (isTtsSpec(src)) return { ...track, src: pathFor(src) };
    // A `voice()` whose cache was cleared after import: point at the
    // placeholder so the preview can offer it as click-to-render.
    if (isVoice(src) && options?.skipUnrendered && !options?.previewOptions && !ttsSpecRendered(src.spec)) {
      return { ...track, src: "tts-pending.wav" };
    }
    return track;
  });

  const resolvedScenes = comp.scenes.map((scene) => {
    const narration = (scene as { narration?: unknown[] }).narration;
    if (!Array.isArray(narration)) return scene;
    return {
      ...scene,
      narration: narration.map((entry) => {
        if (isTtsSpec(entry)) return pathFor(entry);
        if (isVoice(entry) && options?.skipUnrendered && !options?.previewOptions && !ttsSpecRendered(entry.spec)) {
          return "tts-pending.wav";
        }
        return entry;
      }),
    };
  });

  // Declarative narration fits: size scenes whose duration is
  // { fit: "narration" } from their own say() lines — measured WAV
  // duration when rendered, speaking-rate estimate while pending
  // (the estimate is replaced by the real duration once synthesized
  // and the build re-resolves).
  const estimateSeconds = (text: string) => {
    const words = text.trim().split(/\s+/).filter(Boolean).length;
    return Math.max(1.2, words * 0.38);
  };
  const fittedScenes = resolvedScenes.map((scene, si) => {
    const dur = (scene as { duration?: unknown }).duration as
      | { fit?: unknown; pad?: number; lead?: number; min?: number }
      | undefined;
    if (!dur || typeof dur !== "object" || dur.fit !== "narration") return scene;
    const origNarration = ((comp.scenes[si] as { narration?: unknown[] }).narration ?? []) as unknown[];
    const resolvedNarration = ((scene as { narration?: unknown[] }).narration ?? []) as unknown[];
    let seconds = 0;
    for (let ni = 0; ni < origNarration.length; ni++) {
      const entry = origNarration[ni];
      const resolved = resolvedNarration[ni];
      const text = isTtsSpec(entry) ? entry.text : isVoice(entry) ? entry.spec.text : "";
      if (typeof resolved === "string" && resolved !== "tts-pending.wav") {
        seconds += wavDuration(resolved) ?? estimateSeconds(text);
      } else if (isVoice(entry)) {
        seconds += entry.seconds;
      } else {
        seconds += estimateSeconds(text);
      }
    }
    if (seconds <= 0) seconds = estimateSeconds("");
    const total = (dur.lead ?? 0) + seconds + (dur.pad ?? 0.6);
    return { ...scene, duration: dur.min !== undefined ? Math.max(dur.min, total) : total };
  });

  return {
    ...comp,
    scenes: fittedScenes,
    ...(audio ? { audio: Array.isArray(audio) ? resolvedTracks : resolvedTracks[0] } : {}),
  };
}

/** True when any audio track or scene narration still needs synthesis. */
export function compositionHasTts(comp: KinoComposition): boolean {
  const audio = comp.audio;
  if (audio) {
    const tracks = Array.isArray(audio) ? audio : [audio];
    if (tracks.some((track) => isTtsSpec((track as { src?: unknown }).src))) return true;
  }
  // `s.say()` stores speech on the scene until normalization lifts it.
  return comp.scenes.some((scene) => {
    const narration = (scene as { narration?: unknown[] }).narration;
    return Array.isArray(narration) && narration.some(isTtsSpec);
  });
}

/**
 * Swaps `tts()` sources for a placeholder path so `--dry-run` can print an
 * inspectable command without downloading a voice or spawning piper.
 */
export function replaceTtsWithPlaceholders(comp: KinoComposition): KinoComposition {
  if (!compositionHasTts(comp)) return comp;
  const audio = comp.audio;
  const tracks: AudioTrack[] = audio ? (Array.isArray(audio) ? audio : [audio]) : [];
  const resolved = tracks.map((track) =>
    typeof track.src === "string" ? track : { ...track, src: "tts-pending.wav" }
  );
  const scenes = comp.scenes.map((scene) => {
    const narration = (scene as { narration?: unknown[] }).narration;
    if (!Array.isArray(narration)) return scene;
    return { ...scene, narration: narration.map(() => "tts-pending.wav") };
  });
  return {
    ...comp,
    scenes,
    ...(audio ? { audio: Array.isArray(audio) ? resolved : resolved[0] } : {}),
  };
}

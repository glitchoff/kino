import type { AudioTrack } from "./audio.js";
import type { ColorAdjust, ElementInput, KinoTransitionType } from "./elements.js";
import type { BackgroundInput } from "./background.js";
import type { KinoTemplate } from "./template.js";

export type { KinoTransitionType } from "./elements.js";

export interface KinoTransition {
  type: KinoTransitionType;
  duration: number | string;
}

/** A scene sized to a measured line of speech. */
export interface NarrationFit {
  /**
   * The `Voice` returned by `await voice(...)`, or `"narration"` for the
   * declarative form: `resolveTtsTracks` (run by render()/serve()) sizes
   * the scene from the scene's own `s.say()` lines — measured WAV
   * duration when rendered, a speaking-rate estimate while pending.
   */
  fit: { readonly __kinoVoice: true; readonly seconds: number } | "narration";
  /** Seconds added after the speech so the last word is not clipped. Default 0.6. */
  pad?: number;
  /** Seconds added before the speech. Default 0. */
  lead?: number;
  /** Shortest scene, whatever the speech length. */
  min?: number;
}

/** `duration` accepts a fixed length or a narration fit. */
export type SceneDuration = number | string | NarrationFit;

export interface KinoScene {
  id?: string;
  duration: SceneDuration;
  background?: BackgroundInput;
  elements?: ElementInput[];
  transition?: KinoTransition;
  /**
   * What a scene transition means for the scene's start time.
   *
   * - `"overlap"` (default, unchanged behaviour): the transition overlaps the
   *   two scenes, so this scene starts `transition.duration` earlier than the
   *   previous one ended. The composition is shorter than the sum of its scenes.
   * - `"after"`: the transition plays *between* the scenes. The previous scene
   *   finishes, then this scene starts — so every element, every `s.say()`
   *   narration line and every sound effect keeps the absolute time it had
   *   without transitions. The composition is longer by the transition lengths.
   *
   * Use `"after"` when narration or captions are timed against the scene plan:
   * under `"overlap"` each transition silently pulls all later speech earlier
   * by its own duration.
   */
  align?: SceneAlignment;
  /**
   * Speech declared for this scene (from `s.say(...)`). Lifted into
   * composition-level audio at the scene's start time during normalization.
   * Builder-only — not part of the JSON schema.
   */
  narration?: unknown[];
}

export type SceneAlignment = "overlap" | "after";

export interface KinoComposition {
  width?: number | string;
  height?: number | string;
  fps?: number | string;
  scenes: KinoScene[];
  audio?: AudioTrack | AudioTrack[];
  templates?: KinoTemplate[];
  /**
   * A grade applied once to the finished frame, after every scene and
   * transition. Use it for a look that should hold across the whole video;
   * per-element `grade` is for matching one clip to the rest.
   */
  grade?: ColorAdjust;
}
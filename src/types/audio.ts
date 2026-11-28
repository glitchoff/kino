import type { TtsSpec } from "../tts/piper.js";

/**
 * Attenuates a track while another one is audible — music under narration.
 *
 * Uses `sidechaincompress`, so it follows the actual speech envelope and needs
 * no word timings. `attack` and `release` are the musical controls; a long
 * release is what stops it pumping between sentences.
 */
/**
 * One cut of a multi-segment track. Same trims as a whole track, applied to a
 * single source before the cuts are joined.
 */
export interface AudioSegment {
  /** A file path, URL, or `yt:` source. */
  src: string;
  /** Seconds (or `mm:ss`) into the source where this cut starts. */
  offset?: number | string;
  /** How long this cut runs. Omit to run to the end of the source. */
  duration?: number | string;
}

export interface DuckConfig {
  /**
   * Tracks that push this one down, by `id`. Omit to duck under every speech
   * track (anything from `tts()` or `s.say()`).
   */
  by?: string | string[];
  /**
   * How far to attenuate while the other track is audible. `0.3` means this
   * track drops *to* 30% of its volume, not by 30%. Default 0.3.
   */
  amount?: number;
  /** Seconds to ramp down when speech starts. Default 0.02. */
  attack?: number;
  /** Seconds to ramp back up after speech stops. Default 0.4. */
  release?: number;
  /** Sidechain level that counts as speech. Lower is more sensitive. Default 0.02. */
  threshold?: number;
}

export interface AudioTrack {
  /** A file path, URL, `yt:` source, or `tts()` spec. */
  src: string | TtsSpec;
  /**
   * Several sources played back to back as one track. **Sits beside `src`.**
   *
   * Each entry takes the same `offset`/`duration` trims as a whole track, so a
   * music bed can be cut from two places and joined:
   *
   * ```ts
   * audio({
   *   segments: [
   *     { src: "bed.mp3", offset: "00:30", duration: "00:15" },
   *     { src: "bed.mp3", offset: "00:50", duration: "00:05" },
   *   ],
   *   volume: 0.5,
   *   startTime: 4,
   * })
   * ```
   *
   * The segments are concatenated, then the track's `volume`, fades, `startTime`
   * and `duck` apply to the joined result — so a bed built from two cuts is
   * still one track for ducking and one entry in the mix.
   *
   * When both `src` and `segments` are given, `segments` wins.
   */
  segments?: AudioSegment[];
  /** Names this track so another can duck under it. */
  id?: string;
  startTime?: number | string;
  offset?: number | string;
  duration?: number | string;
  /**
   * Playback rate for the whole track. `2` is twice as fast.
   *
   * A speed-changed track is **shorter**: 10 seconds at 2× occupies 5. Applied
   * after `segments` are joined and after `offset`/`duration`.
   */
  speed?: number;
  volume?: number | string;
  loop?: boolean;
  fadeIn?: number | string;
  fadeOut?: number | string;
  /**
   * Drop this track under speech. `true` ducks under every speech track; an
   * object picks which tracks and how hard.
   */
  duck?: boolean | DuckConfig;
}

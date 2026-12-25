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

/**
 * Which stem of a separated track to keep.
 *
 * A source file is usually one mixed track: singing over a band, dialogue over
 * music. Separation splits it into stems so one can be kept and the other
 * dropped — the music without the singer, or the voice without the music.
 */
export type IsolateStem = "vocals" | "instrumental" | "split";

/**
 * Run source separation on this track's audio before mixing it.
 *
 * ```ts
 * // Keep the band, drop the singer.
 * audio({ src: "./song.mp3", isolate: "instrumental" })
 *
 * // Keep the voice, drop the music — reusing dialogue from a source clip.
 * audio({ src: "./source.mp4", isolate: "vocals" })
 * ```
 *
 * `"split"` writes both stems and keeps the original track unmixed from
 * either — useful only with `save`, since a mix of both stems is the source
 * again. It is the mode to use when the same file feeds two tracks:
 *
 * ```ts
 * audio({ src: "./song.mp3", isolate: { mode: "split", save: "./stems" } })
 * ```
 *
 * **This is not a filter.** It needs a model, so the first run downloads one
 * (see the Sound docs). It is cached under `KINO_CACHE` and reused after that.
 */
export type IsolateConfig =
  | IsolateStem
  | {
      /** Which stem to keep. */
      mode: IsolateStem;
      /**
       * Directory to write the stems to. They are named
       * `<basename>.<stem>.wav`, so a second run finds and reuses them.
       */
      save?: string;
      /**
       * Format for the files `save` writes. **Default `"mp3"`.**
       *
       * Measured: a 320 kb/s MP3 of a separated stem was preferred by ear over
       * the float WAV it came from. The encoder discards content 50 dB below
       * the signal, and what it discards is the separation's own residue — the
       * loss acts as a cleanup. Five times smaller as well.
       *
       * Use `"wav"` for a stem that will be processed again: a file headed into
       * another encoder should not start life compressed. The render cache is
       * always WAV regardless — this only affects the copy written for you.
       */
      format?: "mp3" | "wav";
      /** MP3 bitrate in kb/s. Default 320. Ignored for `"wav"`. */
      bitrate?: number;
      /**
       * Put back the top end the separation over-subtracts.
       *
       * Demucs removes the vocal's harmonics, and the instruments sharing that
       * band go with them. Measured on a bright J-pop mix, everything above
       * 6 kHz came out 4.7 dB down, which reads as dull. A +5 dB high shelf at
       * 6 kHz recovered 3.1 dB of it and was judged better by ear.
       *
       * A corrective EQ, so it lifts what survived and also whatever artifacts
       * sit in that band. Off by default: the loss depends on the material, and
       * a mix that is already bright does not need it.
       *
       * Applies to the kept stem. Ignored by `"split"`, which is the source.
       */
      restoreHighs?: boolean;
      /**
       * ONNX Runtime execution provider. Defaults to the CPU, which is the
       * fastest option that works in plain Node — see the Sound docs for the
       * benchmark. `"directml"` is a Windows GPU provider and is **slower** on
       * a 4 GB card; `"webgpu"` is the fastest measured but needs a browser
       * context, which a render does not have.
       */
      device?: "cpu" | "directml" | "webgpu";
    };

export interface DuckVadConfig {
  /** Speech probability above this counts as speech. Default 0.5. */
  threshold?: number;
  /** Merge gaps shorter than this (seconds). Default 0.25. */
  minSilence?: number;
  /** Drop speech blips shorter than this (seconds). Default 0.1. */
  minSpeech?: number;
  /** Pad each detected speech range (seconds). Default 0.05. */
  pad?: number;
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
  /**
   * Use Silero VAD to detect speech and gate the duck key (recommended).
   * `true` uses defaults; an object tunes detection. When set, the duck reacts
   * to speech presence (not raw waveform level), which avoids pumping on
   * breaths/noise. Needs the optional `onnxruntime-node` dependency.
   */
  vad?: boolean | DuckVadConfig;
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
  /**
   * Split this track into stems and keep one, before it is mixed.
   *
   * The track's other fields still describe the **source**: `offset`,
   * `duration` and `speed` apply to the stem, which runs the same length as
   * the source it came from.
   */
  isolate?: IsolateConfig;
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

/**
 * SRT export for the caption pipeline.
 *
 * `captions()` already resolves the grouping and per-word timing; an SRT is
 * that same timeline as text — one cue per caption line, so an editor can
 * proof timing in a text editor and an SFX board can look up a word's
 * timestamp without scrubbing a render.
 *
 * ```ts
 * const cap = await captionsAsync(line);
 * exportSrt(cap, "narration.srt");
 * ```
 */
import { mkdirSync, writeFileSync } from "node:fs";
import { dirname } from "node:path";
import type { TextElement } from "../types/elements.js";

/** Formats seconds as an SRT stamp, `HH:MM:SS,mmm` with a comma. */
export function srtTimestamp(seconds: number): string {
  const ms = Math.max(0, Math.round(seconds * 1000));
  const pad = (n: number, width = 2) => String(n).padStart(width, "0");
  return (
    `${pad(Math.floor(ms / 3_600_000))}:` +
    `${pad(Math.floor((ms % 3_600_000) / 60_000))}:` +
    `${pad(Math.floor((ms % 60_000) / 1000))},` +
    pad(ms % 1000, 3)
  );
}

/**
 * Formats timed caption elements as an SRT document.
 *
 * One cue per element, in start order: `captions()` emits one element per
 * caption line for `karaoke`, `block` and `reveal`, and one per word for
 * `word` — which is the correct cue granularity in both cases. Empty input
 * yields an empty string.
 */
export function toSrt(elements: TextElement[]): string {
  const cues = elements
    .filter((e) => e.content?.trim())
    .map((e) => {
      const start = Number(e.startAt ?? 0);
      return { text: e.content, start, end: start + Number(e.duration ?? 0) };
    })
    .sort((a, b) => a.start - b.start);

  return cues
    .map(
      (cue, i) =>
        `${i + 1}\n${srtTimestamp(cue.start)} --> ${srtTimestamp(cue.end)}\n${cue.text}\n`
    )
    .join("\n");
}

/**
 * Writes the SRT for `elements` to `out`, creating parent directories.
 *
 * Nothing is written when there are no cues — an empty caption track should
 * not leave a stray file. Returns the document that was written, if any.
 */
export function exportSrt(elements: TextElement[], out: string): string {
  const srt = toSrt(elements);
  if (srt) {
    mkdirSync(dirname(out), { recursive: true });
    writeFileSync(out, srt, "utf8");
  }
  return srt;
}

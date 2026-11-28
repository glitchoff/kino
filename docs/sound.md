# Sound

Narration is measured, so a scene can be sized to a line of speech. Music can
duck under it. Both survive a restart: timings and generated audio are cached on
disk, not held in memory. The cache key covers the engine settings and the spoken
text; for a `command` engine it also includes a hash of the BYTES of the file the
command names, so editing a wrapper script invalidates its cached audio — and a
touch that changes no bytes (a checkout, a re-save) keeps it.

## Narration

Speech is generated locally with [Piper](https://github.com/OHF-Voice/piper1-gpl).
Piper is **external and optional** — kino spawns the `piper` binary and never
bundles it (its engine is GPL-3.0; the subprocess boundary keeps that out of
this package).

```bash
# one-time, outside the project
pip install piper-tts
```

```typescript
// Per scene: the scene can size itself to the speech.
.scene({ duration: { fit: await voice("Already measured") } }, (s) => {
  s.say("Already measured");
})

// Or measure first and place the scene yourself.
s.say("नमस्ते, welcome to Kino", { voice: "hi_IN-rohan" });
```

`voice()` synthesises once and returns a handle, so a line can be measured and
reused without synthesising twice.

## Music and ducking

```typescript
composition().audio([
  { src: "./music.mp3", id: "music", volume: 0.6, loop: true, duck: true },
  { src: "./voice.wav", id: "voice" },
]);
```

`duck: true` lowers the music whenever a speech track — anything from `tts()` or
`s.say()` — is audible. Name tracks explicitly to control it:

```typescript
{ src: "./music.mp3", id: "music", duck: { by: "voice", amount: 0.25 } }
```

| `DuckConfig` | Default | Description |
| --- | --- | --- |
| `by` | every speech track | Track id, or an array of them |
| `amount` | `0.3` | Level to drop **to**, so `0.3` means 30% |
| `release` | `0.4` | Seconds to ramp back up. Longer stops it pumping |
| `attack` | `0.02` | Seconds to ramp down |
| `threshold` | `0.02` | Sidechain level that counts as speech |

It follows the real speech envelope, so it needs no word timings. `amount` is a
target, not a guarantee — the achieved depth depends on how loud the speech is.

| Audio track field | Description |
| --- | --- |
| `src` | File, URL, `yt:` source, or `tts()` spec |
| `segments` | Several cuts played back to back as one track |
| `id` | Names the track so another can duck under it |
| `startTime` / `offset` / `duration` | Position and trim |
| `volume` / `loop` / `fadeIn` / `fadeOut` | Level and shape |
| `duck` | Drop under speech |

## Building a track from several cuts

`segments` joins pieces of audio into one track. Each piece takes the same
`offset`/`duration` trims as a whole track:

```typescript
audio({
  segments: [
    { src: "bed.mp3", offset: "00:30", duration: "00:15" },  // 30s-45s
    { src: "bed.mp3", offset: "00:50", duration: "00:05" },  // 50s-55s
  ],
  volume: 0.5,
  startTime: 4,
  duck: true,
});
```

The pieces are trimmed and joined, then the track's `volume`, fades, `startTime`
and `duck` apply to the joined result — so a bed assembled from two cuts is
still **one track** for ducking and one entry in the mix. Pieces may come from
different files.

`segments` sits beside `src`; when both are given, `segments` wins.

For video, use `cuts`/`keep` on the element instead — see
[Composition Reference](./schema-reference.md#removing-part-of-a-clip).

## Speed

`speed` retimes a track. It is **time stretching, not resampling**: duration
changes, pitch does not. A narrator at 1.5× sounds faster, not higher.

```typescript
audio({ src: "line.wav", speed: 1.25 });   // shorter, same voice
audio({ src: "bed.mp3", speed: 0.8 });     // longer, same key
```

**A speed-changed track is shorter** — 10s at 2× occupies 5s. It applies after
`segments` are joined and after `offset`/`duration`, so those still describe the
source. Fade-out timing is computed from the retimed length.

Factors outside 0.5–2 are chained internally, so any value between 0.01 and 100
works.

---
---

Next: [Checking your work](./checking.md) covers seeing the result before you
render it.

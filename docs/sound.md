# Sound

Narration is measured, so a scene can be sized to a line of speech. Music can
duck under it. Both survive a restart: timings and generated audio are cached on
disk, not held in memory. The cache key covers the engine settings and the spoken
text; for a `command` engine it also includes a hash of the BYTES of the file the
command names, so editing a wrapper script invalidates its cached audio — and a
touch that changes no bytes (a checkout, a re-save) keeps it.

## Narration

Speech is generated locally with [Piper](https://github.com/OHF-Voice/piper1-gpl).
Piper is external and optional. Kino spawns the `piper` binary and never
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

## Persistent TTS servers (`engine: "server"`)

The `command` engine spawns its program once per line. That is fine for Piper
and expensive for a heavy model (Chatterbox, XTTS, …) that pays its full load
cost (torch import + weights) for every sentence: measured ~25 s of loading
to speak 4 s. The `server` engine starts the program once per render,
maintains it for the whole run, and sends every line to the same process:

```typescript
tts("Hello and welcome.", {
  engine: "server",
  serverCommand: `python tts_child.py --model turbo`,
  voice: "narrator",
});
```

Locally (`serverCommand`) there is no port and no HTTP: Kino spawns the
program and keeps it as a child process over stdio pipes. The child prints
`KINO_TTS_READY` once its model is loaded; Kino then writes one JSON job per
line to its stdin (`{ text, out, voice, rate, reference, referenceText }`),
the child writes the WAV to `out` and answers `KINO_TTS_DONE` (or
`KINO_TTS_ERROR <message>`). Stdout is the protocol channel — everything
else the child logs goes to stderr. `render()` closes the child's stdin and
kills it when TTS resolution ends; requests are serialised (one model speaks
one line at a time), and results land in the same on-disk cache as every
other engine — a re-render never re-speaks a cached line.

Remotely (`serverUrl`) it is HTTP instead: `GET /health` must answer 2xx
once loaded, and `POST /synthesize` takes the same JSON job (minus `out`)
and returns `audio/wav` bytes (non-2xx + plain text on failure).

Instead of spawning, point `serverUrl` at a server you own — a long-lived
local service, a container, or a GPU box behind a tunnel. A remote endpoint
must be authenticated —
whoever can reach the URL can synthesise with your model — so send a token
via `headers`, which ride along on the health check and every synthesis:

```typescript
tts("Hello and welcome.", {
  engine: "server",
  serverUrl: "https://tts.example.com",
  voice: "narrator",
  headers: { authorization: `Bearer ${process.env.KINO_TTS_TOKEN}` },
  startupTimeoutMs: 300_000, // a sleeping remote Studio may need to wake first
});
```

Kino health-checks a `serverUrl` but never spawns or kills it. Call
`closeTtsServers()` yourself if you synthesise outside `render()` and want
spawned children stopped.

## Plugging in your own TTS

Kino does not care what model sits behind a voice. Three seams, same
`tts()` call site and the same on-disk cache:

With `engine: "custom"`, your synthesiser is a function. It
receives one line and writes a WAV to `ctx.out`:

```typescript
tts("Hello and welcome.", {
  engine: "custom",
  customId: "my-model-v1", // bump when output changes; enables caching
  voice: "narrator",
  custom: async ({ text, out, voice, rate }) => {
    const audio = await myModel.speak(text, { voice, rate });
    writeFileSync(out, audio);
  },
});
```

Without `customId` every call synthesises (no stable cache file); with one,
results cache by id + voice + rate + text like every other engine.

With `serverCommand`, your synthesiser is a program
Kino maintains for the render. The contract is:

```
-> stdout   KINO_TTS_READY                      once, when the model is loaded
<- stdin    {"text","out","voice","rate",...}   one JSON line per job
-> stdout   KINO_TTS_DONE | KINO_TTS_ERROR <msg>
```

Minimal Python skeleton:

```python
import json, sys
model = load_model_once()                    # however long it takes
print("KINO_TTS_READY", flush=True)
for line in sys.stdin:
    job = json.loads(line)
    try:
        write_wav(job["out"], model.speak(job["text"], job["voice"]))
        print("KINO_TTS_DONE", flush=True)
    except Exception as e:
        print(f"KINO_TTS_ERROR {e}", flush=True)
```

Stdout is the protocol channel: everything else goes to stderr. The
constants are exported (`TTS_READY_LINE`, `TTS_DONE_LINE`,
`TTS_ERROR_PREFIX`) for TS implementations.

**Remote (`serverUrl`)** — the same jobs over HTTP (`GET /health`,
`POST /synthesize` → WAV bytes), for a server you run anywhere. Auth via
`headers`.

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

For cleaner, speech-aware ducking (recommended), enable Silero VAD so the duck
reacts to *speech presence* instead of raw waveform level (less pumping on
breaths/noise):

```typescript
{ src: "./music.mp3", id: "music", duck: { by: "voice", amount: 0.25, vad: true } }
```

| `DuckConfig` | Default | Description |
| --- | --- | --- |
| `by` | every speech track | Track id, or an array of them |
| `amount` | `0.3` | Level to drop **to**, so `0.3` means 30% |
| `release` | `0.4` | Seconds to ramp back up. Longer stops it pumping |
| `attack` | `0.02` | Seconds to ramp down |
| `threshold` | `0.02` | Sidechain level that counts as speech (sidechain mode) |
| `vad` | off | `true` or `{ threshold, minSilence, minSpeech, pad }` to gate the key with Silero VAD |

It follows the real speech envelope, so it needs no word timings. `amount` is a
target, not a guarantee — the achieved depth depends on how loud the speech is.
With `vad: true`, speech is detected with the Silero VAD ONNX model (~2 MB,
cached under `KINO_CACHE/vad`); this needs the optional `onnxruntime-node`
dependency (native, fastest).

| Audio track field | Description |
| --- | --- |
| `src` | File, URL, or `tts()` spec |
| `segments` | Several cuts played back to back as one track |
| `id` | Names the track so another can duck under it |
| `startTime` / `offset` / `duration` | Position and trim |
| `volume` / `loop` / `fadeIn` / `fadeOut` | Level and shape |
| `duck` | Drop under speech |

Tracks are **summed at their authored volumes**, not averaged by track count:
adding a narration track does not turn the whole programme down. Overlapping
peaks can therefore exceed full scale in the mix — if you add a `loudnorm`
pass (see [Rendering](./rendering.md#post-render-passes)), it measures the
finished file and brings the programme to its target, with its true-peak cap.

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

## Splitting a track into stems

A song is one file with everything mixed together. `isolate` separates it and
keeps one part:

```typescript
composition().audio([
  { src: "./song.mp3", isolate: "instrumental" },   // the band, no singer
  { src: "./source.mp4", isolate: "vocals" },       // the voice, no music
]);
```

`"instrumental"` is everything that is not voice. One pass produces all the
model's stems, so `"drums"`, `"bass"`, `"other"`, `"guitar"` and `"piano"` cost
nothing extra to ask for.

| `isolate` | Keeps |
| --- | --- |
| `"vocals"` | the voice |
| `"instrumental"` | everything else |
| `"drums"`, `"bass"`, `"other"`, `"guitar"`, `"piano"` | that one stem |
| `"split"` | the source, unchanged. Use it to write the stems out |

The track's other fields still describe the source. `offset`, `duration` and
`speed` apply to the stem, which runs the same length as the file it came from.

FFmpeg cannot do this. Removing a voice from a mix is a learned task, so it
needs a model. The first track you isolate downloads one (105 MB) to
`KINO_CACHE/separate`, and every render after that reuses it.

### The model

[HTDemucs](https://github.com/facebookresearch/demucs) run through ONNX
Runtime, so there is no PyTorch dependency. `htdemucs_6s` is the one kino uses:

| model | size | 90 s track | stems |
| --- | --- | --- | --- |
| `htdemucs` | 161 MB | 92 s | 4 |
| **`htdemucs_6s`** | **105 MB** | **35 s** | **6** |
| `htdemucs_ft` | 644 MB | does not fit | 4 |

6s is smaller and faster than the 4-stem model, adds guitar and piano, and
separates vocals to the same level. The fine-tuned `htdemucs_ft` is the better
model but holds four networks in memory at once and fails on a 4 GB card, so
kino does not ship it.

It runs on the CPU. Benchmarked on an RTX 3050, DirectML, the usual Windows GPU
path, is slower than the CPU here (24 s against 17 s for 30 s of audio) because
the model does not fit in 4 GB and spills. WebGPU is fastest (10 s), but Node
has no WebGPU device, so it would mean driving a browser for an audio pass.

### Writing the stems out

`save` writes every stem to a directory, so a separated song can feed several
clips instead of being separated again:

```typescript
{ src: "./song.mp3", isolate: { mode: "split", save: "./stems" } }
```

Files are named after the stem. They are MP3 by default, at 320 kb/s, about a
fifth of the size. A null test showed why that is not a compromise: the encoder
discards content 50 dB below the signal, and what it discards is the
separation's own low-level residue. On real material the MP3 was preferred by
ear over the float WAV it came from.

Ask for WAV when the stem will be processed again:

```typescript
{ src: "./song.mp3", isolate: { mode: "instrumental", save: "./stems", format: "wav" } }
```

The cache is always WAV. The mixer decodes the stem on every render, so
compressing it there would pay a lossy round-trip each time; only the copy
written for you is compressed.

### Restoring the top end

Separation over-subtracts in the vocal's harmonic range, and the instruments
sharing that band go with it. On a dense J-pop mix, everything above 6 kHz came
out 4.7 dB down, which reads as dull.

```typescript
{ src: "./song.mp3", isolate: { mode: "instrumental", restoreHighs: true } }
```

A +5 dB high shelf at 6 kHz recovers 3.1 dB of it and was judged better by ear.
It is off by default because the loss depends on the material: a cleaner English
pop track lost only 1.5 dB, where the shelf would overshoot.

It restores what survived, not what was removed. It is a corrective EQ, so it
also lifts whatever artifacts sit in that band.

### Choosing a device

`device` picks the ONNX Runtime execution provider. The default is `"cpu"` and
it is the right one; see the benchmark above. `"directml"` and `"webgpu"` are
there for hardware where they win.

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

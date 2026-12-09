# Guides

Task-oriented notes for working on kino. Reference material lives in `docs/`.

| Guide | Covers |
| --- | --- |
| [adding-an-example.md](./guide/adding-an-example.md) | Add a composition to `examples/` and make it available to the manual render workflow |
| [telegram-render-ci.md](./guide/telegram-render-ci.md) | Trigger a render from GitHub and deliver the MP4 to Telegram |
| [ffmpeg-binary.md](./guide/ffmpeg-binary.md) | How the bundled FFmpeg is resolved, verified and cached |
| [code-compositions.md](./guide/code-compositions.md) | Authoring compositions in TypeScript instead of JSON |
| [long-filtergraphs.md](./guide/long-filtergraphs.md) | The 32,767-character Windows command line, `filter_complex_script`, and why the guard does not fire |
| [scene-transitions.md](./guide/scene-transitions.md) | Scene transitions, `align: "overlap"` vs `"after"`, and why narration drifts |
| [layer-transitions.md](./guide/layer-transitions.md) | Element transitions: every type, the page flip, `anchor`, and the `T`/`t` traps |
| [tts-server.md](./guide/tts-server.md) | Persistent TTS servers (`engine: "server"`): load once per render, `serverCommand` vs `serverUrl`, cache keys, failure behaviour |

See also [changelog-2026-11-20.md](./changelog-2026-11-20.md) — what shipped this
session, what each change measured, and what was rejected. Read it before
proposing anything faster.

Add a row here whenever a new guide is written.

# TTS server engine — load once per render

`engine: "server"` (`src/tts/server.ts`, shipped 2026-12-09) exists because
the `command` engine spawns its program per line. For a heavy model that is
mostly model-loading: measured on a Chatterbox wrapper,
~25–30 s/line where synthesis itself is ~4 s — and on a RAM-tight machine
(4 GB pagefile, a browser open) the per-line weight load was the thing that
crashed (`0xC0000005` / `os error 1455`), three model sizes in a row.

## The shape

- `serverCommand`: Kino spawns the program and maintains it as a child
  process over stdio — no port, no HTTP. Waits for `KINO_TTS_READY`
  (default startup budget 300 s), sends one JSON job per stdin line
  (`{text, out, voice, rate, reference, referenceText}`), the child writes
  the WAV file and answers `KINO_TTS_DONE` / `KINO_TTS_ERROR <msg>`.
  `render()` closes stdin then kills it in a `finally` after
  `resolveTtsTracks`. Stdout is protocol-only; child logs go to stderr.
- `serverUrl`: caller-owned server. Health-checked, never spawned/killed.
  This is the remote-GPU door: same protocol, tunnel in front. **No auth in
  the protocol itself** — pass a token via `options.headers`; whoever
  reaches the URL without it must not synthesise.
- Cache: same disk cache as `command`, key
  `server:<url-or-command+scriptStamp>:<voice>:<reference>:<rate>:<text>`.
  Changing the server program's bytes re-keys (scriptStamp), as with
  `command`. Switching engines re-synthesises every line once.

## Failure behaviour worth knowing

- A spawned server that exits before healthy fails the first synthesis with
  its stderr tail (last 4 lines) — no silent hang until the startup timeout
  in the common case.
- A failed start removes itself from the server map; the next render retries
  instead of reusing a dead handle.
- Requests are serialised per server via a promise queue. A single-model
  HTTP server cannot speak two lines at once; queueing in Kino keeps it
  deterministic. Throughput is one line at a time — that is the point.

## Where it is used

Any heavyweight cloning model behind a long-lived process. Public contract
documented in `docs/sound.md` § "Persistent TTS servers".

## Not done / deliberately not done

- Auth is caller's: `options.headers` sends e.g. `authorization: Bearer …`
  on health + synthesis. Still point `serverUrl` at anything reachable
  beyond localhost only behind a token-authenticated endpoint.
- `api-reference.md`'s TtsOptions listing was not hand-updated; the typed
  surface (`ServerEngineOptions`) is exported and in the DTS.
- No server pooling across renders in `serve()` — preview processes reuse
  the map (never closed there); only `render()` closes. A leaked spawned
  server from a crashed CLI invocation is possible; `closeTtsServers()`
  is exported for embedders.
- `preview`/`serve` resolution does not close servers (long-lived by
  design) — a spawned server there lives until the serve process exits.

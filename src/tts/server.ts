import { spawn, type ChildProcess } from "node:child_process";
import { createHash } from "node:crypto";
import { existsSync, mkdirSync, renameSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { buildCommandArgs, scriptStamp } from "./command.js";

/**
 * The `server` engine: a persistent text-to-speech process for the length of
 * a render, instead of a fresh process per line.
 *
 * The `command` engine spawns the program once per line, so a heavy model
 * (Chatterbox, XTTS, …) pays its full load cost — seconds to tens of seconds
 * of torch import and weight loading — for every sentence. `server` starts
 * it once, waits until it reports ready, and sends every line to the same
 * process. Load once, speak many: a 18-line clip goes from ~30 s/line of
 * mostly model-loading to a few seconds of synthesis per line (measured on a
 * Chatterbox Turbo wrapper: ~9 min per-line vs ~95 s persistent, end to end).
 *
 * Two modes, one cache:
 *
 * - **`serverCommand`** (local) — Kino spawns the program and *maintains* it
 *   as a child process over stdio pipes. No port, no HTTP, no auth: Kino
 *   writes one JSON job per line to the child's stdin
 *   (`{ text, out, voice, rate, reference, referenceText }`), the child
 *   writes the WAV to `out` and answers `KINO_TTS_DONE` on stdout (or
 *   `KINO_TTS_ERROR <message>`). The child prints `KINO_TTS_READY` once its
 *   model is loaded. Everything else the child prints must go to stderr —
 *   stdout is the protocol channel. `render()` kills the child when TTS
 *   resolution ends.
 * - **`serverUrl`** (remote) — connect to a server the caller started (and
 *   owns): a long-lived local service, a container, a GPU box. HTTP:
 *   `GET /health` must answer 2xx once loaded, `POST /synthesize` with the
 *   same JSON job (minus `out`) returns `audio/wav` bytes. Kino never spawns
 *   or kills it.
 *
 * Requests to one server are serialised: a single-model process cannot speak
 * two lines at once, and queueing in Kino keeps ordering deterministic.
 * A child that exits mid-render fails the in-flight line with its stderr
 * tail — never a silent hang.
 *
 * ```ts
 * tts("Hello and welcome.", {
 *   engine: "server",
 *   serverCommand: `"python" "tts_child.py" --model turbo`,
 *   voice: "narrator",
 * })
 * ```
 */

/** Stdio protocol lines for `serverCommand` children. Exported so plugin authors need not copy magic strings. */
export const TTS_READY_LINE = "KINO_TTS_READY";
export const TTS_DONE_LINE = "KINO_TTS_DONE";
export const TTS_ERROR_PREFIX = "KINO_TTS_ERROR";

export interface ServerEngineOptions {
  engine: "server";
  /** Base URL of an already-running HTTP TTS server. Kino never spawns or kills it. */
  serverUrl?: string;
  /**
   * Command template for a local child process Kino starts and owns,
   * speaking the stdio protocol above. Mutually exclusive with `serverUrl`.
   */
  serverCommand?: string;
  /** Voice id sent with every synthesis request; also part of the cache key. */
  voice?: string;
  /** Reference clip for zero-shot cloning engines, sent as-is. */
  reference?: string;
  /** Transcript of `reference`. */
  referenceText?: string;
  /**
   * Extra headers sent on HTTP (`serverUrl`) requests — e.g.
   * `{ authorization: "Bearer …" }` for a tunnelled/remote server
   * that must not be an open endpoint. Ignored for child processes.
   */
  headers?: Record<string, string>;
  /** Seconds allowed per synthesis request. Defaults to 600. */
  timeoutMs?: number;
  /** Seconds allowed for a spawned child / remote server to become ready. Defaults to 300 spawned, 30 remote. */
  startupTimeoutMs?: number;
}

interface ServerHandle {
  /** HTTP base URL (serverUrl mode) — undefined for child processes. */
  baseUrl?: string;
  /** Set only for servers Kino spawned; external (`serverUrl`) servers are never killed. */
  child?: ChildProcess;
  /** Serialises requests: one model, one line at a time. */
  queue: Promise<unknown>;
  stderrTail: string[];
  /** Stdio protocol state (child mode). */
  stdoutBuffer?: string;
  readyWaiters?: Array<{ resolve: () => void; reject: (err: Error) => void }>;
  replyWaiters?: Array<{ resolve: () => void; reject: (err: Error) => void }>;
  childExitError?: string | null;
}

const servers = new Map<string, Promise<ServerHandle>>();

function failPending(handle: ServerHandle, message: string): void {
  const err = new Error(message);
  for (const w of handle.readyWaiters ?? []) w.reject(err);
  for (const w of handle.replyWaiters ?? []) w.reject(err);
  handle.readyWaiters = [];
  handle.replyWaiters = [];
}

function waitReady(handle: ServerHandle, timeoutMs: number, exited: () => string | null): Promise<void> {
  return new Promise<void>((resolve, reject) => {
    const early = exited();
    if (early) return reject(new Error(early));
    const timer = setTimeout(() => {
      cleanup();
      reject(
        new Error(
          `TTS child did not print KINO_TTS_READY within ${timeoutMs}ms.\n${handle.stderrTail.slice(-4).join("\n")}`
        )
      );
    }, timeoutMs);
    const waiter = {
      resolve: () => {
        cleanup();
        resolve();
      },
      reject: (err: Error) => {
        cleanup();
        reject(err);
      },
    };
    const cleanup = () => {
      clearTimeout(timer);
      handle.readyWaiters = (handle.readyWaiters ?? []).filter((w) => w !== waiter);
    };
    (handle.readyWaiters ??= []).push(waiter);
  });
}

async function waitHealthy(
  baseUrl: string,
  timeoutMs: number,
  headers?: Record<string, string>
): Promise<void> {
  const deadline = Date.now() + timeoutMs;
  let lastError = "";
  while (Date.now() < deadline) {
    try {
      const res = await fetch(`${baseUrl}/health`, { headers, signal: AbortSignal.timeout(2000) });
      if (res.ok) return;
      lastError = `health check returned ${res.status}`;
    } catch (err) {
      lastError = err instanceof Error ? err.message : String(err);
    }
    await new Promise((r) => setTimeout(r, 250));
  }
  throw new Error(`TTS server at ${baseUrl} did not become healthy within ${timeoutMs}ms (${lastError}).`);
}

/** Starts (or reuses) the persistent server for these options. */
export function ensureTtsServer(options: ServerEngineOptions): Promise<ServerHandle> {
  const key = options.serverUrl ?? options.serverCommand;
  if (!key) {
    throw new Error(
      `engine: "server" needs serverUrl or serverCommand, e.g.\n` +
        `  tts("hello", { engine: "server", serverUrl: "http://127.0.0.1:8200" })`
    );
  }
  const existing = servers.get(key);
  if (existing) return existing;

  const started = (async (): Promise<ServerHandle> => {
    if (options.serverUrl) {
      const baseUrl = options.serverUrl.replace(/\/$/, "");
      await waitHealthy(baseUrl, options.startupTimeoutMs ?? 30_000, options.headers);
      return { baseUrl, queue: Promise.resolve(), stderrTail: [] };
    }
    const command = options.serverCommand!;
    const argv = buildCommandArgs(command, {
      text: "",
      out: "",
      rate: 1,
      voice: options.voice ?? "",
      port: 0,
    });
    const program = argv[0]!;
    const child = spawn(program, argv.slice(1), { stdio: ["pipe", "pipe", "pipe"] });
    const handle: ServerHandle = {
      child,
      queue: Promise.resolve(),
      stderrTail: [],
      stdoutBuffer: "",
      readyWaiters: [],
      replyWaiters: [],
      childExitError: null,
    };
    const onExit = (message: string) => {
      if (handle.childExitError) return;
      handle.childExitError = message;
      failPending(handle, message);
    };
    child.stderr?.on("data", (chunk: Buffer) => {
      handle.stderrTail.push(...chunk.toString("utf-8").split("\n"));
      if (handle.stderrTail.length > 40) handle.stderrTail.splice(0, handle.stderrTail.length - 40);
    });
    child.stdout?.on("data", (chunk: Buffer) => {
      handle.stdoutBuffer = (handle.stdoutBuffer ?? "") + chunk.toString("utf-8");
      let nl: number;
      while ((nl = handle.stdoutBuffer.indexOf("\n")) >= 0) {
        const line = handle.stdoutBuffer.slice(0, nl).trim();
        handle.stdoutBuffer = handle.stdoutBuffer.slice(nl + 1);
        if (line === TTS_READY_LINE) {
          for (const w of [...(handle.readyWaiters ?? [])]) w.resolve();
        } else if (line === TTS_DONE_LINE) {
          for (const w of [...(handle.replyWaiters ?? [])]) w.resolve();
        } else if (line.startsWith(TTS_ERROR_PREFIX)) {
          const err = new Error(line.slice(TTS_ERROR_PREFIX.length).trim() || "TTS child reported an error");
          for (const w of [...(handle.replyWaiters ?? [])]) w.reject(err);
        }
        // Any other stdout line is not protocol; ignore it.
      }
    });
    child.once("error", (err) => {
      onExit(
        (err as NodeJS.ErrnoException).code === "ENOENT"
          ? `TTS server command not found: '${program}'. Check it is on PATH, or use an absolute path in serverCommand.`
          : `TTS child failed to start: ${err.message}`
      );
    });
    child.once("exit", (code) => {
      onExit(
        `TTS child exited with code ${code}.\n${handle.stderrTail.slice(-4).join("\n")}`
      );
    });
    try {
      await waitReady(handle, options.startupTimeoutMs ?? 300_000, () => handle.childExitError ?? null);
    } catch (err) {
      child.stdin?.destroy();
      child.kill();
      servers.delete(key);
      throw err instanceof Error ? err : new Error(String(err));
    }
    return handle;
  })();

  servers.set(key, started);
  // A failed start must not poison the map for the next render.
  started.catch(() => {
    if (servers.get(key) === started) servers.delete(key);
  });
  return started;
}

/**
 * Kills every child process Kino spawned: stdin closed first (a well-behaved
 * child exits on EOF), then SIGTERM, then SIGKILL. Called by `render()` when
 * TTS resolution ends. Servers given by `serverUrl` belong to the caller and
 * are left running. Safe to call when nothing is running.
 */
export async function closeTtsServers(): Promise<void> {
  const pending = [...servers.values()];
  servers.clear();
  const handles = await Promise.allSettled(pending);
  for (const result of handles) {
    if (result.status !== "fulfilled") continue;
    const { child } = result.value;
    if (!child || child.exitCode !== null) continue;
    try {
      child.stdin?.end();
    } catch {
      // already gone
    }
    await Promise.race([
      new Promise((r) => child.once("exit", r)),
      new Promise((r) => setTimeout(r, 2000)),
    ]);
    if (child.exitCode !== null) continue;
    child.kill("SIGTERM");
    await Promise.race([
      new Promise((r) => child.once("exit", r)),
      new Promise((r) => setTimeout(r, 3000)),
    ]);
    if (child.exitCode === null) child.kill("SIGKILL");
  }
}

/** Stable cache key: same text + voice + rate + server program = same audio. */
export function serverCacheKey(text: string, options: ServerEngineOptions, rate: number): string {
  const id = options.serverUrl ?? `${options.serverCommand ?? ""}:${scriptStamp(options.serverCommand ?? "")}`;
  return createHash("sha256")
    .update(`server:${id}:${options.voice ?? ""}:${options.reference ?? ""}:${rate}:${text}`)
    .digest("hex")
    .slice(0, 32);
}

async function synthesizeViaChild(
  handle: ServerHandle,
  text: string,
  options: ServerEngineOptions,
  out: string,
  rate: number
): Promise<void> {
  const { child } = handle;
  if (!child?.stdin) throw new Error("TTS child has no stdin pipe");
  if (handle.childExitError) throw new Error(handle.childExitError);
  const timeoutMs = options.timeoutMs ?? 600_000;
  const reply = new Promise<void>((resolve, reject) => {
    const timer = setTimeout(() => {
      cleanup();
      reject(new Error(`TTS child did not answer within ${timeoutMs}ms for: ${text}`));
    }, timeoutMs);
    const waiter = {
      resolve: () => {
        cleanup();
        resolve();
      },
      reject: (err: Error) => {
        cleanup();
        reject(err);
      },
    };
    const cleanup = () => {
      clearTimeout(timer);
      handle.replyWaiters = (handle.replyWaiters ?? []).filter((w) => w !== waiter);
    };
    (handle.replyWaiters ??= []).push(waiter);
  });
  const job = JSON.stringify({
    text,
    out,
    voice: options.voice ?? "",
    rate,
    reference: options.reference ?? "",
    referenceText: options.referenceText ?? "",
  });
  child.stdin.write(job + "\n");
  await reply;
  if (!existsSync(out)) {
    throw new Error(`TTS child reported done but wrote no file at '${out}'.`);
  }
}

async function synthesizeViaHttp(
  handle: ServerHandle,
  text: string,
  options: ServerEngineOptions,
  out: string,
  rate: number
): Promise<void> {
  let res: Response;
  try {
    res = await fetch(`${handle.baseUrl}/synthesize`, {
      method: "POST",
      headers: { "content-type": "application/json", ...(options.headers ?? {}) },
      body: JSON.stringify({
        text,
        voice: options.voice ?? "",
        rate,
        reference: options.reference ?? "",
        referenceText: options.referenceText ?? "",
      }),
      signal: AbortSignal.timeout(options.timeoutMs ?? 600_000),
    });
  } catch (err) {
    throw new Error(
      `TTS server request failed (${err instanceof Error ? err.message : String(err)}).\n` +
        `  POST ${handle.baseUrl}/synthesize`
    );
  }
  if (!res.ok) {
    const detail = (await res.text().catch(() => "")).trim().split("\n").slice(-4).join("\n");
    throw new Error(`TTS server synthesised with HTTP ${res.status}.\n  POST ${handle.baseUrl}/synthesize\n${detail}`);
  }
  const bytes = Buffer.from(await res.arrayBuffer());
  if (bytes.length === 0) throw new Error(`TTS server returned no audio for: ${text}`);
  writeFileSync(out, bytes);
}

/**
 * Synthesises one line through the persistent server, cached on disk exactly
 * like the `command` engine so re-renders never re-speak a cached line.
 */
export async function synthesizeWithServer(
  text: string,
  options: ServerEngineOptions,
  cacheDir: string,
  rate = 1
): Promise<string> {
  const key = serverCacheKey(text, options, rate);
  const out = join(cacheDir, `${key}.wav`);
  if (existsSync(out)) return out;

  const handle = await ensureTtsServer(options);
  const request = async (): Promise<void> => {
    mkdirSync(cacheDir, { recursive: true });
    // Write beside the destination so a killed run never leaves a half-file
    // the next run treats as cached.
    const part = `${out}.part.wav`;
    if (handle.child) {
      await synthesizeViaChild(handle, text, options, part, rate);
    } else {
      await synthesizeViaHttp(handle, text, options, part, rate);
    }
    renameSync(part, out);
  };
  // Serialise per server: one model, one line at a time.
  const run = handle.queue.then(request, request);
  handle.queue = run.catch(() => undefined);
  await run;
  return out;
}

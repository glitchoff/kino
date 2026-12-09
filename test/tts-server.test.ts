import { describe, test, expect, afterAll } from "vitest";
import { spawn, type ChildProcess } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync, writeFileSync, existsSync } from "node:fs";
import { createServer } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { tts, synthesizeToWav } from "../src/tts/piper.js";
import { closeTtsServers, synthesizeWithServer } from "../src/tts/server.js";
import { ttsSpecCacheKey, ttsSpecRendered } from "../src/tts/resolve.js";

const made: string[] = [];
const procs: ChildProcess[] = [];
afterAll(async () => {
  await closeTtsServers();
  for (const p of procs) p.kill();
  for (const d of made) rmSync(d, { recursive: true, force: true });
});

function tempDir(): string {
  const dir = mkdtempSync(join(tmpdir(), "kino-tts-server-"));
  made.push(dir);
  return dir;
}

function wavBuffer(): string {
  return `
function wavBytes() {
  const data = Buffer.alloc(2400);
  const head = Buffer.alloc(44);
  head.write("RIFF", 0); head.writeUInt32LE(36 + data.length, 4); head.write("WAVE", 8);
  head.write("fmt ", 12); head.writeUInt32LE(16, 16); head.writeUInt16LE(1, 20); head.writeUInt16LE(1, 22);
  head.writeUInt32LE(24000, 24); head.writeUInt32LE(48000, 28); head.writeUInt16LE(2, 32); head.writeUInt16LE(16, 34);
  head.write("data", 36); head.writeUInt32LE(data.length, 40);
  return Buffer.concat([head, data]);
}`;
}

/** Fake persistent child: READY line, then one JSON job per stdin line. */
function fakeChild(dir: string): { script: string; countFile: string } {
  const countFile = join(dir, "count.txt");
  const script = join(dir, "fake-child.mjs");
  writeFileSync(countFile, "");
  writeFileSync(
    script,
    `
import { createInterface } from "node:readline";
import { appendFileSync, writeFileSync } from "node:fs";
${wavBuffer()}
console.log("KINO_TTS_READY");
const rl = createInterface({ input: process.stdin });
rl.on("line", (line) => {
  if (!line.trim()) return;
  const job = JSON.parse(line);
  appendFileSync(${JSON.stringify(countFile)}, job.text + "\\n");
  writeFileSync(job.out, wavBytes());
  console.log("KINO_TTS_DONE");
});
`
  );
  return { script, countFile };
}

/** Fake HTTP server for serverUrl mode: /health + /synthesize, counts headers. */
function fakeHttpServer(dir: string): { script: string; countFile: string } {
  const countFile = join(dir, "count.txt");
  const script = join(dir, "fake-server.mjs");
  writeFileSync(countFile, "");
  writeFileSync(
    script,
    `
import { createServer } from "node:http";
import { appendFileSync } from "node:fs";
const port = Number(process.argv[process.argv.indexOf("--port") + 1]);
const countFile = process.argv[process.argv.indexOf("--count") + 1];
${wavBuffer()}
createServer((req, res) => {
  if (req.url === "/health") { res.writeHead(200); res.end("ok"); return; }
  if (req.url === "/synthesize" && req.method === "POST") {
    let body = "";
    req.on("data", (c) => (body += c));
    req.on("end", () => {
      appendFileSync(countFile, JSON.parse(body).text + "|" + (req.headers["x-kino-token"] || "none") + "\\n");
      res.writeHead(200, { "content-type": "audio/wav" });
      res.end(wavBytes());
    });
    return;
  }
  res.writeHead(404); res.end();
}).listen(port, "127.0.0.1");
`
  );
  return { script, countFile };
}

function freePort(): Promise<number> {
  return new Promise((resolve, reject) => {
    const srv = createServer();
    srv.once("error", reject);
    srv.listen(0, "127.0.0.1", () => {
      const addr = srv.address();
      const port = typeof addr === "object" && addr ? addr.port : 0;
      srv.close(() => resolve(port));
    });
  });
}

describe("engine: server validation", () => {
  test("needs exactly one of serverUrl / serverCommand", () => {
    expect(() => tts("hi", { engine: "server" })).toThrow(/serverUrl or serverCommand/);
    expect(() =>
      tts("hi", { engine: "server", serverUrl: "http://127.0.0.1:9", serverCommand: "x" })
    ).toThrow(/not both/);
    expect(() => tts("hi", { engine: "server", serverUrl: "http://127.0.0.1:9" })).not.toThrow();
  });
});

describe("engine: server (spawned child)", () => {
  test("starts once, synthesises every line over stdio, serves repeats from cache", async () => {
    const dir = tempDir();
    const cache = join(dir, "cache");
    const { script, countFile } = fakeChild(dir);
    const options = {
      engine: "server" as const,
      serverCommand: `"${process.execPath}" "${script}"`,
      voice: "fake",
    };

    const a = await synthesizeWithServer("first line", options, cache, 1);
    expect(existsSync(a)).toBe(true);
    const b = await synthesizeWithServer("second line", options, cache, 1);
    expect(b).not.toBe(a);
    const again = await synthesizeWithServer("first line", options, cache, 1);
    expect(again).toBe(a);
    expect(readFileSync(countFile, "utf-8").trim().split("\n")).toEqual(["first line", "second line"]);

    const spec = tts("first line", { ...options, cacheDir: cache });
    expect(ttsSpecRendered(spec)).toBe(true);
    expect(a.endsWith(`${ttsSpecCacheKey(spec)}.wav`)).toBe(true);

    await closeTtsServers();
  }, 30_000);
});

describe("engine: custom (in-process plugin)", () => {
  test("synthesises through the function, caches by customId, re-keys without one", async () => {
    const dir = tempDir();
    let calls = 0;
    const synth = async ({ out }: { out: string }) => {
      calls++;
      // Minimal valid WAV (100 ms silence) written by the implementation.
      const data = Buffer.alloc(4800);
      const head = Buffer.alloc(44);
      head.write("RIFF", 0); head.writeUInt32LE(36 + data.length, 4); head.write("WAVE", 8);
      head.write("fmt ", 12); head.writeUInt32LE(16, 16); head.writeUInt16LE(1, 20); head.writeUInt16LE(1, 22);
      head.writeUInt32LE(24000, 24); head.writeUInt32LE(48000, 28); head.writeUInt16LE(2, 32); head.writeUInt16LE(16, 34);
      head.write("data", 36); head.writeUInt32LE(data.length, 40);
      writeFileSync(out, Buffer.concat([head, data]));
    };

    const cached = { engine: "custom" as const, custom: synth, customId: "fake-v1", cacheDir: dir };
    const a = await synthesizeToWav("plugin line", cached);
    const again = await synthesizeToWav("plugin line", cached);
    expect(again).toBe(a);
    expect(calls).toBe(1);
    expect(ttsSpecRendered(tts("plugin line", cached))).toBe(true);

    const uncached = { engine: "custom" as const, custom: synth, cacheDir: dir };
    await synthesizeToWav("plugin line", uncached);
    await synthesizeToWav("plugin line", uncached);
    expect(calls).toBe(3);
    expect(ttsSpecRendered(tts("plugin line", uncached))).toBe(false);

    expect(() => tts("x", { engine: "custom", customId: "nope" })).toThrow(/synthesize function/);
  });
});

describe("engine: server (serverUrl)", () => {
  test("synthesises over HTTP, sends auth headers, leaves the server running", async () => {
    const dir = tempDir();
    const cache = join(dir, "cache");
    const { script, countFile } = fakeHttpServer(dir);
    const port = await freePort();
    const proc = spawn(process.execPath, [script, "--port", String(port), "--count", countFile], {
      stdio: "ignore",
    });
    procs.push(proc);
    try {
      const options = {
        engine: "server" as const,
        serverUrl: `http://127.0.0.1:${port}`,
        voice: "fake",
        headers: { "x-kino-token": "sekret" },
        startupTimeoutMs: 10_000,
      };
      const a = await synthesizeWithServer("remote line", options, cache, 1);
      expect(existsSync(a)).toBe(true);
      expect(readFileSync(countFile, "utf-8").trim()).toBe("remote line|sekret");
    } finally {
      proc.kill();
    }
  }, 30_000);
});

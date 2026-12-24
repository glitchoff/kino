import { spawnSync } from "node:child_process";
import { existsSync } from "node:fs";
import { createRequire } from "node:module";
import { homedir } from "node:os";
import { join } from "node:path";
import { Browser, getInstalledBrowsers } from "@puppeteer/browsers";
import { isAlignmentAvailable, defaultCaptionCacheDir } from "./captions/index.js";
import { resolveGpuCap } from "./captions/gpu.js";
import { getFFmpegBinaryPath } from "./encoder/probe.js";
import { defaultTtsCacheDir, defaultVoiceDir, isPiperAvailable } from "./tts/piper.js";

const require = createRequire(import.meta.url);
const KINO_VERSION: string = (require("../package.json") as { version: string }).version;

export type DoctorStatus = "pass" | "warn" | "fail";

export interface DoctorCheck {
  id: string;
  label: string;
  status: DoctorStatus;
  required: boolean;
  detail: string;
  fix?: string;
}

export interface DoctorReport {
  ok: boolean;
  checks: DoctorCheck[];
}

function pass(id: string, label: string, detail: string, required = false): DoctorCheck {
  return { id, label, status: "pass", required, detail };
}
function warn(id: string, label: string, detail: string, fix?: string, required = false): DoctorCheck {
  return { id, label, status: "warn", required, detail, fix };
}
function fail(id: string, label: string, detail: string, fix?: string, required = true): DoctorCheck {
  return { id, label, status: "fail", required, detail, fix };
}

function ffmpegVersion(bin: string): string | undefined {
  const res = spawnSync(bin, ["-version"], { encoding: "utf8", timeout: 10000, stdio: ["ignore", "pipe", "pipe"] });
  if (res.error || res.status !== 0) return undefined;
  const first = String(res.stdout || "").split(/\r?\n/).find(Boolean);
  return first?.trim();
}

function hasDrawtext(bin: string): boolean | undefined {
  const res = spawnSync(bin, ["-hide_banner", "-filters"], { encoding: "utf8", timeout: 30000, stdio: ["ignore", "pipe", "ignore"] });
  if (res.error || res.status !== 0) return undefined;
  return String(res.stdout).includes("drawtext");
}

function systemBrowserCandidates(): string[] {
  if (process.platform === "win32") {
    return [
      process.env.LOCALAPPDATA && join(process.env.LOCALAPPDATA, "Google/Chrome/Application/chrome.exe"),
      process.env.PROGRAMFILES && join(process.env.PROGRAMFILES, "Google/Chrome/Application/chrome.exe"),
      process.env["PROGRAMFILES(X86)"] && join(process.env["PROGRAMFILES(X86)"], "Google/Chrome/Application/chrome.exe"),
      process.env.LOCALAPPDATA && join(process.env.LOCALAPPDATA, "Microsoft/Edge/Application/msedge.exe"),
      process.env.PROGRAMFILES && join(process.env.PROGRAMFILES, "Microsoft/Edge/Application/msedge.exe"),
    ].filter((p): p is string => Boolean(p));
  }
  if (process.platform === "darwin") {
    return [
      "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome",
      "/Applications/Chromium.app/Contents/MacOS/Chromium",
      "/Applications/Microsoft Edge.app/Contents/MacOS/Microsoft Edge",
    ];
  }
  return ["/usr/bin/google-chrome", "/usr/bin/google-chrome-stable", "/usr/bin/chromium-browser", "/usr/bin/chromium", "/usr/bin/microsoft-edge"];
}

async function findCachedChrome(): Promise<string | undefined> {
  const cacheDir = join(homedir(), ".cache", "puppeteer");
  try {
    const installed = await getInstalledBrowsers({ cacheDir });
    const chrome = installed
      .filter((b) => b.browser === Browser.CHROME)
      .sort((a, b) => b.buildId.localeCompare(a.buildId, undefined, { numeric: true }))[0];
    if (chrome && existsSync(chrome.executablePath)) return chrome.executablePath;
  } catch {
    // ignore
  }
  return undefined;
}

function findSystemBrowser(): string | undefined {
  return systemBrowserCandidates().find((p) => existsSync(p));
}

export async function collectDoctorChecks(): Promise<DoctorReport> {
  const checks: DoctorCheck[] = [];

  checks.push(pass("kino-version", "Kino version", `@glitchoff/kino ${KINO_VERSION}`));

  // FFmpeg (required)
  try {
    const bin = getFFmpegBinaryPath();
    const version = ffmpegVersion(bin);
    if (!version) {
      checks.push(fail("ffmpeg", "FFmpeg", `Found path but could not execute: ${bin}`, "npx kino setup ffmpeg"));
    } else {
      const drawtext = hasDrawtext(bin);
      if (drawtext === false) {
        // Not a failure: the frames engine (skia-canvas) draws text itself.
        // drawtext is only needed by ffmpeg-engine text elements and
        // captionImages().
        checks.push(warn("ffmpeg", "FFmpeg", `${version} (${bin}) — no drawtext filter (frames engine unaffected; ffmpeg-engine text and captionImages() need a drawtext build)`, "install an ffmpeg build with drawtext/libharfbuzz, or pass --ffmpeg-path", true));
      } else {
        checks.push(pass("ffmpeg", "FFmpeg", `${version} (${bin})`, true));
      }
    }
  } catch (err: any) {
    checks.push(fail("ffmpeg", "FFmpeg", err?.message || "FFmpeg not found", "npx kino setup ffmpeg", true));
  }

  // Browser (optional, needed for HTML elements)
  const cached = await findCachedChrome();
  const system = findSystemBrowser();
  const browser = cached || system;
  if (browser) {
    checks.push(pass("browser", "Browser (Chrome/Chromium)", browser));
  } else {
    checks.push(warn("browser", "Browser (Chrome/Chromium)", "No Chrome/Chromium found (needed for HTML elements).", "npx kino setup browser (or pass --browser-path / install Chrome)"));
  }

  // Piper / TTS (optional)
  if (isPiperAvailable()) {
    checks.push(pass("piper", "Piper TTS", `piper found on PATH. Voices: ${defaultVoiceDir()}`));
  } else {
    checks.push(warn("piper", "Piper TTS", "Piper not found (optional; needed for TTS/voice).", "pip install piper-tts && npx kino setup tts"));
  }

  // Captions aligner (optional)
  const aligner = await isAlignmentAvailable();
  if (aligner) {
    checks.push(pass("captions-aligner", "Caption aligner", `mms-forced-align available. Model cache: ${defaultCaptionCacheDir()}`));
  } else {
    checks.push(warn("captions-aligner", "Caption aligner", "mms-forced-align not installed (optional; captions fall back to even timing).", "npx kino setup captions"));
  }

  // gpucap (optional)
  try {
    const gpucap = resolveGpuCap();
    if (gpucap) checks.push(pass("gpucap", "GPU caption renderer", gpucap));
    else checks.push(warn("gpucap", "GPU caption renderer", "gpucap not installed (optional; drawtext is used).", "npx kino setup gpucap"));
  } catch (err: any) {
    checks.push(warn("gpucap", "GPU caption renderer", err?.message || "gpucap check failed", "npx kino setup gpucap"));
  }

  checks.push(pass("tts-cache", "TTS cache", defaultTtsCacheDir()));

  const ok = checks.every((c) => c.status !== "fail");
  return { ok, checks };
}

export function formatDoctorReport(report: DoctorReport): string {
  const lines: string[] = [];
  for (const c of report.checks) {
    const tag = c.status === "pass" ? "PASS" : c.status === "warn" ? "WARN" : "FAIL";
    lines.push(`[${tag}] ${c.label}: ${c.detail}`);
    if (c.fix) lines.push(`       fix: ${c.fix}`);
  }
  const failed = report.checks.filter((c) => c.status === "fail").length;
  const warned = report.checks.filter((c) => c.status === "warn").length;
  lines.push("");
  lines.push(failed > 0
    ? `Doctor found ${failed} required problem(s)${warned ? ` and ${warned} warning(s)` : ""}.`
    : warned > 0
      ? `Doctor passed with ${warned} warning(s).`
      : "Doctor passed.");
  return lines.join("\n");
}

export async function runDoctor(): Promise<number> {
  const report = await collectDoctorChecks();
  console.log(formatDoctorReport(report));
  return report.ok ? 0 : 1;
}


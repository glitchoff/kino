import { describe, expect, it } from "vitest";
import { formatDoctorReport, type DoctorReport } from "../src/doctor.js";

describe("kino doctor", () => {
  it("formats pass/warn/fail checks and fix commands", () => {
    const report: DoctorReport = {
      ok: false,
      checks: [
        { id: "kino-version", label: "Kino version", status: "pass", required: false, detail: "@glitchoff/kino 2.0.1" },
        { id: "ffmpeg", label: "FFmpeg", status: "fail", required: true, detail: "ffmpeg not found", fix: "npx kino setup ffmpeg" },
        { id: "piper", label: "Piper TTS", status: "warn", required: false, detail: "Piper not found", fix: "pip install piper-tts && npx kino setup tts" },
      ],
    };

    const text = formatDoctorReport(report);
    expect(text).toContain("[PASS] Kino version: @glitchoff/kino 2.0.1");
    expect(text).toContain("[FAIL] FFmpeg: ffmpeg not found");
    expect(text).toContain("       fix: npx kino setup ffmpeg");
    expect(text).toContain("[WARN] Piper TTS: Piper not found");
    expect(text).toContain("Doctor found 1 required problem(s) and 1 warning(s).");
  });

  it("passes when only optional checks warn", () => {
    const report: DoctorReport = {
      ok: true,
      checks: [
        { id: "ffmpeg", label: "FFmpeg", status: "pass", required: true, detail: "ffmpeg version 7" },
        { id: "piper", label: "Piper TTS", status: "warn", required: false, detail: "missing", fix: "pip install piper-tts && npx kino setup tts" },
      ],
    };

    const text = formatDoctorReport(report);
    expect(text).toContain("Doctor passed with 1 warning(s).");
  });
});

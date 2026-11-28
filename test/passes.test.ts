import { describe, expect, it } from "vitest";
import {
  audioFilterArgs,
  describePass,
  loudnormApplyArgs,
  loudnormMeasureArgs,
  parseLoudnormJson,
  rawPassArgs,
  speedPassArgs,
  type LoudnessMeasurement,
} from "../src/pipeline/passes.js";

/**
 * FFmpeg prints a human-readable summary and then a JSON object. These are real
 * shapes taken from `loudnorm ... print_format=json`; the parser has to find the
 * JSON without being confused by the text before it.
 */
const MEASURE_STDERR = `[Parsed_loudnorm_0 @ 0000021] 
{
	"input_i" : "-32.84",
	"input_tp" : "-1.02",
	"input_lra" : "9.70",
	"input_thresh" : "-42.90",
	"output_i" : "-16.00",
	"output_tp" : "-1.50",
	"output_lra" : "9.70",
	"output_thresh" : "-26.06",
	"normalization_type" : "dynamic",
	"target_offset" : "0.06"
}
size=N/A time=00:00:47.80 bitrate=N/A speed= 214x
`;

describe("parseLoudnormJson", () => {
  it("reads the measurement block", () => {
    const m = parseLoudnormJson(MEASURE_STDERR);
    expect(m).toBeDefined();
    expect(m!.input_i).toBe("-32.84");
    expect(m!.input_tp).toBe("-1.02");
    expect(m!.target_offset).toBe("0.06");
  });

  it("returns undefined when there is no JSON", () => {
    expect(parseLoudnormJson("ffmpeg version 6.0\n")).toBeUndefined();
  });

  it("does not mistake an unrelated JSON error object for a measurement", () => {
    // A pass must fail loudly rather than apply a normalisation built on a
    // blob that never measured anything.
    expect(parseLoudnormJson(`{"error": "no audio stream"}`)).toBeUndefined();
  });

  it("survives a trailing brace after the object", () => {
    expect(parseLoudnormJson(`{ "input_i": "-10.0" } then } more`)).toBeDefined();
  });
});

describe("loudnorm arguments", () => {
  it("measures with no output file", () => {
    const args = loudnormMeasureArgs("in.mp4", { type: "loudnorm" });
    expect(args).toContain("-f");
    expect(args).toContain("null");
    expect(args).not.toContain("out.mp4");
    expect(args.join(" ")).toContain("print_format=json");
  });

  it("applies the measured values, not defaults", () => {
    const m: LoudnessMeasurement = {
      input_i: "-32.84",
      input_tp: "-1.02",
      input_lra: "9.70",
      input_thresh: "-42.90",
      target_offset: "0.06",
    };
    const args = loudnormApplyArgs("in.mp4", "out.mp4", { type: "loudnorm", i: -16 }, m);
    const af = args[args.indexOf("-af") + 1];
    expect(af).toContain("measured_I=-32.84");
    expect(af).toContain("measured_TP=-1.02");
    expect(af).toContain("offset=0.06");
    expect(af).toContain("I=-16");
    expect(af).toContain("linear=true");
  });

  it("never re-encodes the video", () => {
    const m: LoudnessMeasurement = {
      input_i: "-20",
      input_tp: "-2",
      input_lra: "5",
      input_thresh: "-30",
      target_offset: "0",
    };
    const args = loudnormApplyArgs("in.mp4", "out.mp4", { type: "loudnorm" }, m);
    const vIdx = args.indexOf("-c:v");
    expect(args[vIdx + 1]).toBe("copy");
  });
});

describe("other pass arguments", () => {
  it("audioFilter copies video and applies the filter", () => {
    const args = audioFilterArgs("in.mp4", "out.mp4", {
      type: "audioFilter",
      filter: "alimiter=limit=0.9",
    });
    expect(args[args.indexOf("-af") + 1]).toBe("alimiter=limit=0.9");
    expect(args[args.indexOf("-c:v") + 1]).toBe("copy");
  });

  it("raw pass passes args through and puts output last", () => {
    const args = rawPassArgs("in.mp4", "out.mp4", { type: "raw", args: ["-c", "copy"] });
    expect(args).toEqual(["-hide_banner", "-y", "-i", "in.mp4", "-c", "copy", "out.mp4"]);
  });
});

describe("speed pass arguments", () => {
  it("wraps the expression in the setpts filter", () => {
    // A bare `PTS/2` is not a filter name; ffmpeg fails with
    // "No such filter: 'PTS/2'". The wrapper is load-bearing.
    const args = speedPassArgs("in.mp4", "out.mp4", { type: "speed", factor: 2 });
    const vf = args[args.indexOf("-filter:v") + 1];
    expect(vf).toBe("setpts=PTS/2");
    expect(vf.startsWith("setpts=")).toBe(true);
  });

  it("time-stretches the audio with the same factor", () => {
    const args = speedPassArgs("in.mp4", "out.mp4", { type: "speed", factor: 1.25 });
    expect(args[args.indexOf("-filter:a") + 1]).toBe("atempo=1.25");
  });

  it("re-encodes the video rather than copying it", () => {
    const args = speedPassArgs("in.mp4", "out.mp4", { type: "speed", factor: 2 });
    expect(args[args.indexOf("-c:v") + 1]).not.toBe("copy");
  });

  it("omits the video filter at 1x", () => {
    const args = speedPassArgs("in.mp4", "out.mp4", { type: "speed", factor: 1 });
    expect(args).not.toContain("-filter:v");
  });
});

describe("describePass", () => {
  it("names each pass type", () => {
    expect(describePass({ type: "loudnorm", i: -14 })).toContain("-14 LUFS");
    expect(describePass({ type: "audioFilter", filter: "x" })).toContain("x");
    expect(describePass({ type: "raw", args: ["a", "b"] })).toContain("2");
  });
});

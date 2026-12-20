import type { ColorAdjust, CurvePoints, CurveSet } from "../types/elements.js";

/**
 * Numeric grade for the frame engine (canvas ImageData). Mirrors the fixed
 * order in `elements/color.ts` / ffmpeg: curves -> levels (lift/gain) ->
 * balance -> eq (brightness/contrast/saturation/gamma) -> hue.
 *
 * LUT is not applied here (it needs a .cube parser/file read); the caller
 * warns and skips it so preview still renders rather than throwing.
 */

const clamp01 = (v: number) => Math.min(1, Math.max(0, v));

function asTriple(v: number | [number, number, number] | undefined, d: number): [number, number, number] {
  if (v === undefined) return [d, d, d];
  return Array.isArray(v) ? [v[0], v[1], v[2]] : [v, v, v];
}

function buildCurve(points: CurvePoints | undefined): ((x: number) => number) | undefined {
  if (!points || points.length === 0) return undefined;
  const sorted = [...points].map(([x, y]) => [clamp01(x), clamp01(y)] as [number, number]);
  sorted.sort((a, b) => a[0] - b[0]);
  if (sorted[0][0] > 0) sorted.unshift([0, 0]);
  if (sorted[sorted.length - 1][0] < 1) sorted.push([1, 1]);
  if (sorted.length === 1) return () => sorted[0][1];
  return (x: number) => {
    const v = clamp01(x);
    for (let i = 0; i < sorted.length - 1; i++) {
      const a = sorted[i];
      const b = sorted[i + 1];
      if (v < a[0] || v > b[0]) continue;
      if (b[0] === a[0]) return b[1];
      const t = (v - a[0]) / (b[0] - a[0]);
      return a[1] + (b[1] - a[1]) * t;
    }
    return sorted[sorted.length - 1][1];
  };
}

function buildCurves(curves: CurveSet | undefined): ((r: number, g: number, b: number) => [number, number, number]) | undefined {
  if (!curves) return undefined;
  const m = buildCurve(curves.master);
  const r = buildCurve(curves.red);
  const g = buildCurve(curves.green);
  const b = buildCurve(curves.blue);
  if (!m && !r && !g && !b) return undefined;
  return (rv, gv, bv) => {
    let R = m ? m(rv) : rv;
    let G = m ? m(gv) : gv;
    let B = m ? m(bv) : bv;
    if (r) R = r(R);
    if (g) G = g(G);
    if (b) B = b(B);
    return [clamp01(R), clamp01(G), clamp01(B)];
  };
}

function luminance(r: number, g: number, b: number): number {
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
}

function applyHue(r: number, g: number, b: number, deg: number): [number, number, number] {
  if (!deg) return [r, g, b];
  const rad = (deg * Math.PI) / 180;
  const cos = Math.cos(rad);
  const sin = Math.sin(rad);
  // Rec.709-ish luma rotation matrix (matches ffmpeg hue behaviour closely enough for preview).
  const lr = 0.2126;
  const lg = 0.7152;
  const lb = 0.0722;
  const R = r * (lr + cos * (1 - lr) - sin * lr) + g * (lg - cos * lg - sin * lg) + b * (lb - cos * lb + sin * (1 - lb));
  const G = r * (lr - cos * lr + sin * 0.143) + g * (lg + cos * (1 - lg) + sin * 0.14) + b * (lb - cos * lb - sin * 0.283);
  const B = r * (lr - cos * lr - sin * (1 - lr)) + g * (lg - cos * lg + sin * lg) + b * (lb + cos * (1 - lb) + sin * lb);
  return [clamp01(R), clamp01(G), clamp01(B)];
}

export function hasUnsupportedGrade(color: ColorAdjust | undefined): "lut" | undefined {
  if (!color) return undefined;
  if (color.lut) return "lut";
  return undefined;
}

/** Apply a ColorAdjust to RGBA pixels in place. */
export function applyGradeToImageData(data: Uint8ClampedArray, color: ColorAdjust | undefined): void {
  if (!color) return;
  const curves = buildCurves(color.curves);
  const [lr, lg, lb] = asTriple(color.lift, 0);
  const [gr, gg, gb] = asTriple(color.gain, 1);
  const hasLevels = color.lift !== undefined || color.gain !== undefined;
  const bal = color.balance;
  const hasBalance = !!(bal && (bal.shadows || bal.midtones || bal.highlights));
  const brightness = color.brightness ?? 0;
  const contrast = color.contrast ?? 1;
  const saturation = color.saturation ?? 1;
  const gamma = color.gamma ?? 1;
  const hue = color.hue ?? 0;
  const hasEq = brightness !== 0 || contrast !== 1 || saturation !== 1 || gamma !== 1;

  for (let i = 0; i < data.length; i += 4) {
    let R = data[i] / 255;
    let G = data[i + 1] / 255;
    let B = data[i + 2] / 255;
    const A = data[i + 3];

    // 1. LUT skipped (caller warns)
    // 2. Curves
    if (curves) [R, G, B] = curves(R, G, B);

    // 3. Levels (lift/gain): output range [lift, gain]
    if (hasLevels) {
      R = lr + R * (gr - lr);
      G = lg + G * (gg - lg);
      B = lb + B * (gb - lb);
    }

    // 4. Balance (shadows/midtones/highlights), ffmpeg colorbalance-style weights.
    if (hasBalance && bal) {
      const y = luminance(R, G, B);
      const sw = Math.max(0, 1 - y * 2);
      const hw = Math.max(0, y * 2 - 1);
      const mw = 1 - sw - hw;
      const adj = (v: number, sh: number, mi: number, hi: number) => v + sh * sw + mi * mw + hi * hw;
      const [rs, gs, bs] = bal.shadows ?? [0, 0, 0];
      const [rm, gm, bm] = bal.midtones ?? [0, 0, 0];
      const [rh, gh, bh] = bal.highlights ?? [0, 0, 0];
      let r2 = adj(R, rs, rm, rh);
      let g2 = adj(G, gs, gm, gh);
      let b2 = adj(B, bs, bm, bh);
      if (bal.preserveLightness) {
        const y2 = luminance(r2, g2, b2);
        const d = y - y2;
        r2 += d; g2 += d; b2 += d;
      }
      R = r2; G = g2; B = b2;
    }

    // 5. eq
    if (hasEq) {
      // brightness adds, contrast pivots around 0.5, saturation mixes with luma, gamma is power.
      R = (R - 0.5) * contrast + 0.5 + brightness;
      G = (G - 0.5) * contrast + 0.5 + brightness;
      B = (B - 0.5) * contrast + 0.5 + brightness;
      const y = luminance(R, G, B);
      R = y + (R - y) * saturation;
      G = y + (G - y) * saturation;
      B = y + (B - y) * saturation;
      R = R >= 0 ? Math.pow(R, 1 / Math.max(0.1, gamma)) : R;
      G = G >= 0 ? Math.pow(G, 1 / Math.max(0.1, gamma)) : G;
      B = B >= 0 ? Math.pow(B, 1 / Math.max(0.1, gamma)) : B;
    }

    // 6. hue
    if (hue) [R, G, B] = applyHue(R, G, B, hue);

    data[i] = Math.round(clamp01(R) * 255);
    data[i + 1] = Math.round(clamp01(G) * 255);
    data[i + 2] = Math.round(clamp01(B) * 255);
    data[i + 3] = A;
  }
}

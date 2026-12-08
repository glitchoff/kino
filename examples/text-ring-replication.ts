/**
 * Ring-text replication — a study of a word-ring text animation.
 *
 * Beats, timed from the reference (6 s): the centre word pops in inside a
 * hand-drawn ellipse; words pop in around it along the ellipse, then swap
 * to ring the centre word tangentially ("you've been seeing this
 * animation"); a hard cut swaps the centre to EVERYWHERE in white on
 * dark; black screen, glowing "and the best part?"; white screen, centre
 * words swapping blue as the sentence lands: it / only / takes /
 * 15 seconds.
 *
 * The film-still beat is played on a plain dark background (no footage).
 *
 * Render: `npx kino examples/text-ring-replication.ts -o ring.mp4`
 */
import { composition, letterControl } from "@glitchoff/kino";

const W = 1280;
const H = 720;
const BLUE = "#2240cc";
const WHITE = "#ffffff";

const ring = (
  word: string,
  x: number,
  y: number,
  opts: Parameters<typeof letterControl>[1] = {}
) =>
  letterControl(word, {
    fontSize: 62,
    fontColor: BLUE,
    frameWidth: W,
    frameHeight: H,
    x,
    y,
    stagger: 0,
    duration: 0.35,
    hold: 10,
    ...opts,
  });

const demo = composition({ width: W, height: H, fps: 30 })
  // Beat 1 — the ring builds word by word around "this".
  .scene({ duration: 2.67, background: "#f3f0e7" }, (s) => {
    s.addAll([
      {
        type: "shape",
        shape: "ellipse",
        x: 640 - 170,
        y: 360 - 100,
        width: 340,
        height: 200,
        fill: "transparent",
        stroke: "#b3a49e",
        strokeWidth: 3,
        startAt: 0.1,
        duration: 2.57,
        animation: {
          rotate: { from: 0, to: -32, duration: 0.5, easing: "easeOut" },
          opacity: {
            keyframes: [
              { at: 0, value: 0 },
              { at: 0.2, value: 1 },
              { at: 1.7, value: 1 },
              { at: 2.2, value: 0 },
            ],
          },
        },
      } as never,
    ]);
    s.addAll(
      ring("this", 640, 372, { fontSize: 118, at: 0.17, duration: 0.45, fromScale: 0.55 })
    );
    s.addAll(ring("is", 498, 282, { rotate: -50, at: 0.67, hold: 0.81 }));
    s.addAll(ring("the", 620, 246, { rotate: -14, at: 0.97, hold: 0.51 }));
    s.addAll(ring("text", 740, 282, { rotate: 42, at: 0.97, hold: 0.51 }));
    s.addAll(ring("animation", 640, 462, { fontSize: 66, rotate: -3, at: 1.27, hold: 1.05 }));
    // The ring swaps to the full sentence around the same centre word.
    s.addAll(ring("you've", 478, 312, { rotate: -54, at: 1.83, hold: 0.49 }));
    s.addAll(ring("been", 648, 250, { rotate: -6, at: 1.83, hold: 0.49 }));
    s.addAll(ring("seeing", 812, 312, { rotate: 50, at: 1.83, hold: 0.49 }));
  })
  // Beat 2 — cut: same ring, white on dark, centre swaps to EVERYWHERE.
  .scene({ duration: 0.73, background: "#0d1117" }, (s) => {
    const w = (
      word: string,
      x: number,
      y: number,
      opts: Parameters<typeof letterControl>[1] = {}
    ) => ring(word, x, y, { fontColor: WHITE, duration: 0.3, hold: 0.43, ...opts });
    s.addAll(w("you've", 430, 290, { fontSize: 54 }));
    s.addAll(w("been", 640, 278, { fontSize: 54 }));
    s.addAll(w("seeing", 852, 290, { fontSize: 54 }));
    s.addAll(w("animation", 640, 432, { fontSize: 58 }));
    s.addAll(w("EVERYWHERE", 640, 365, { fontSize: 92 }));
  })
  // Beat 3 — black screen, glowing question.
  .scene({ duration: 1.2, background: "#000000" }, (s) => {
    const glow = (word: string, y: number) =>
      ring(word, 640, y, {
        fontSize: 54,
        fontColor: WHITE,
        at: 0.15,
        duration: 0.35,
        hold: 1,
      }).map((e) => ({ ...e, shadow: { color: "#ffffff", blur: 22, x: 0, y: 0 } }) as never);
    s.addAll(glow("and the", 335));
    s.addAll(glow("best part?", 392));
  })
  // Beat 4 — white screen, centre words swapping as the sentence lands.
  .scene({ duration: 1.4, background: "#ffffff" }, (s) => {
    s.addAll(ring("it", 640, 360, { fontSize: 64, at: 0, duration: 0.3, hold: 0 }));
    s.addAll(ring("only", 640, 360, { fontSize: 64, at: 0.3, duration: 0.3, hold: 0 }));
    s.addAll(ring("takes", 640, 360, { fontSize: 64, at: 0.6, duration: 0.3, hold: 0.15 }));
    s.addAll(ring("15 seconds", 640, 360, { fontSize: 64, at: 1.05, duration: 0.3, hold: 0.1 }));
  })
  .build();

export default demo;

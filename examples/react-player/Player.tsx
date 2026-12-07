import { useCallback, useEffect, useRef, useState } from "react";
// @ts-ignore - the browser bundle ships without types; build kino first (`pnpm exec tsup` in the repo root).
import { FrameDraw } from "../../dist/browser/frame-draw.js";

/**
 * Live player for a kino composition, driven by composition data.
 *
 * Fetches the normalized composition from a running kino serve() server
 * (`GET {server}/api/live-comp`), then draws every frame in the browser
 * with the same FrameDraw code the frame-engine export uses. Scrubbing is
 * free because a frame is a pure function of time. Audio is the server's
 * one global mix WAV, kept in sync with the clock.
 *
 * The server also serves fonts/assets at relative `/api/...` URLs; those
 * are rebased onto `server` here.
 */
export interface LivePlayerProps {
  /** Base URL of the kino serve() server, e.g. http://localhost:3401 */
  server?: string;
}

type Norm = any;

function fmt(s: number, fps: number): string {
  const p = (n: number) => String(n).padStart(2, "0");
  const m = Math.floor(s / 60);
  const sec = Math.floor(s - m * 60);
  const f = Math.min(Math.max(0, fps - 1), Math.floor((s - Math.floor(s)) * fps));
  return `${p(m)}:${p(sec)}:${p(f)}`;
}

export function LivePlayer({ server = "http://localhost:3401" }: LivePlayerProps) {
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const drawerRef = useRef<any>(null);
  const audioRef = useRef<HTMLAudioElement | null>(null);
  const atRef = useRef(0);
  const playingRef = useRef(false);
  const drawingRef = useRef(false);
  const rafRef = useRef(0);
  const lastTickRef = useRef(0);

  const [error, setError] = useState<string | null>(null);
  const [ready, setReady] = useState(false);
  const [playing, setPlaying] = useState(false);
  const [duration, setDuration] = useState(0);
  const [fps, setFps] = useState(30);
  const [time, setTime] = useState(0);

  const base = server.replace(/\/$/, "");
  const abs = useCallback(
    (url: string) => (url.startsWith("/") ? `${base}${url}` : url),
    [base]
  );

  const drawAt = useCallback(async (t: number) => {
    const drawer = drawerRef.current;
    const canvas = canvasRef.current;
    if (!drawer || !canvas || drawingRef.current) return;
    drawingRef.current = true;
    try {
      await drawer.draw(canvas.getContext("2d", { alpha: false }), t);
    } catch (e: any) {
      setError(`Frame engine: ${e?.message ?? String(e)}`);
    } finally {
      drawingRef.current = false;
    }
  }, []);

  const seek = useCallback(
    (t: number) => {
      const clamped = Math.max(0, Math.min(duration || t, t));
      atRef.current = clamped;
      setTime(clamped);
      if (audioRef.current && !playingRef.current) {
        try {
          audioRef.current.currentTime = clamped;
        } catch {
          /* not loaded yet */
        }
      }
      void drawAt(clamped);
    },
    [duration, drawAt]
  );

  useEffect(() => {
    let cancelled = false;
    (async () => {
      try {
        const res = await fetch(`${base}/api/live-comp`, { cache: "no-store" });
        const data = await res.json();
        if (!data.success) throw new Error(data.error || "live composition failed to load");
        const norm: Norm = data.norm;
        const fpsValue = norm.fps || 30;
        setDuration(norm.duration);
        setFps(fpsValue);

        // Fonts: one FontFace per distinct fontFile URL (rebased to server).
        const fontAlias = new Map<string, string>();
        const fontUrls = new Set<string>();
        for (const s of norm.scenes)
          for (const el of s.elements) if (el.fontFile) fontUrls.add(el.fontFile);
        const loads: Promise<unknown>[] = [];
        let fi = 0;
        for (const url of fontUrls) {
          const alias = `f${fi++}`;
          fontAlias.set(url, alias);
          loads.push(
            (async () => {
              const f = new FontFace(alias, `url(${abs(url)})`);
              await f.load();
              document.fonts.add(f);
            })()
          );
        }
        loads.push(
          (async () => {
            const f = new FontFace("InterLive", `url(${base}/api/font/default)`);
            await f.load();
            document.fonts.add(f);
          })()
        );
        await Promise.all(loads);
        if (cancelled) return;

        drawerRef.current = new FrameDraw(norm, {
          loadImage: async (src: string) => {
            const img = new Image();
            img.src = abs(src);
            try {
              await img.decode();
            } catch {
              await new Promise<void>((resolveP, rejectP) => {
                img.onload = () => resolveP();
                img.onerror = () => rejectP(new Error(`image failed: ${src}`));
              });
            }
            return img;
          },
          fontAliasFor: (file?: string) =>
            !file ? "InterLive" : (fontAlias.get(file) ?? "sans-serif"),
          takumiSrcFor: (i: number) => {
            const p = data.takumi?.[String(i)];
            return p ? abs(p) : undefined;
          },
        });

        if (data.hasAudio) {
          const audio = new Audio(`${base}/api/mix.wav`);
          audio.preload = "auto";
          audioRef.current = audio;
        }

        const canvas = canvasRef.current;
        if (canvas) {
          canvas.width = norm.width;
          canvas.height = norm.height;
        }
        setReady(true);
        atRef.current = 0;
        setTime(0);
        void drawAt(0);
      } catch (e: any) {
        if (!cancelled) setError(e?.message ?? String(e));
      }
    })();
    return () => {
      cancelled = true;
      cancelAnimationFrame(rafRef.current);
      audioRef.current?.pause();
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [base]);

  const setPlayingBoth = useCallback(
    (on: boolean) => {
      playingRef.current = on;
      setPlaying(on);
      lastTickRef.current = 0;
      cancelAnimationFrame(rafRef.current);
      const audio = audioRef.current;
      if (audio) {
        if (on) {
          try {
            audio.currentTime = atRef.current;
          } catch {
            /* not loaded yet */
          }
          void audio.play().catch(() => {});
        } else {
          audio.pause();
        }
      }
      if (!on) return;
      const tick = (now: number) => {
        if (!playingRef.current) return;
        const dt = lastTickRef.current ? (now - lastTickRef.current) / 1000 : 0;
        lastTickRef.current = now;
        const next = atRef.current + dt;
        if (next >= duration) {
          seek(duration);
          setPlayingBoth(false);
          return;
        }
        seek(next);
        if (audioRef.current && Math.abs(audioRef.current.currentTime - atRef.current) > 0.35) {
          try {
            audioRef.current.currentTime = atRef.current;
          } catch {
            /* not loaded yet */
          }
        }
        rafRef.current = requestAnimationFrame(tick);
      };
      rafRef.current = requestAnimationFrame(tick);
    },
    [duration, seek]
  );

  if (error) return <div style={{ color: "#c86a5e", fontFamily: "monospace" }}>{error}</div>;

  return (
    <div style={{ display: "flex", flexDirection: "column", gap: 8, fontFamily: "Inter, sans-serif" }}>
      <canvas
        ref={canvasRef}
        style={{ width: "100%", maxWidth: 420, background: "#000", borderRadius: 6, display: ready ? "block" : "none" }}
      />
      {!ready && <div>Loading live composition from {base}…</div>}
      <div style={{ display: "flex", alignItems: "center", gap: 10 }}>
        <button
          type="button"
          disabled={!ready}
          onClick={() => {
            if (!playing && atRef.current >= duration) seek(0);
            setPlayingBoth(!playing);
          }}
        >
          {playing ? "Pause" : "Play"}
        </button>
        <span style={{ fontFamily: "monospace", fontSize: 12 }}>
          {fmt(time, fps)} / {fmt(duration, fps)}
        </span>
        <input
          type="range"
          min={0}
          max={duration || 0}
          step={1 / fps}
          value={time}
          disabled={!ready}
          style={{ flex: 1 }}
          onChange={(e) => {
            setPlayingBoth(false);
            seek(Number(e.target.value));
          }}
          aria-label="Seek"
        />
      </div>
    </div>
  );
}

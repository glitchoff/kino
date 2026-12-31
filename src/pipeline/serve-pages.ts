/**
 * Shared page chrome.
 *
 * One page now: the live editor. The palette, the type and the timecode
 * below are the chrome around it.
 */
function shell(opts: { title: string; nav: string; body: string; script: string; reload: boolean; module?: boolean }): string {
  return `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1">
<title>${opts.title}</title>
<style>
  :root {
    color-scheme: dark;
    --ink-000:#0a0a0b; --ink-100:#111112; --ink-200:#17171a; --ink-300:#1f1f23;
    --ink-400:#2a2a30; --ink-500:#3a3a42;
    --text-1:#e8e6e2; --text-2:#9a9791; --text-3:#6b6862;
    --amber:#d99a4e; --red:#c86a5e;
  }
  * { box-sizing: border-box; }
  body {
    margin:0; height:100vh; display:flex; flex-direction:column;
    font:13px/1.5 Inter, ui-sans-serif, system-ui, sans-serif;
    background:var(--ink-100); color:var(--text-1); overflow:hidden;
    -webkit-font-smoothing:antialiased;
  }
  header { display:flex; align-items:center; gap:16px; height:48px; padding:0 16px;
    border-bottom:1px solid var(--ink-400); flex:0 0 auto; }
  .title { margin:0; font-size:13px; font-weight:500; color:var(--text-2); }
  nav { display:flex; gap:4px; }
  nav a { color:var(--text-3); text-decoration:none; padding:8px 12px; border-radius:8px;
    transition:color .12s ease, background-color .12s ease; }
  nav a:hover { color:var(--text-2); }
  nav a.on { color:var(--text-1); background:var(--ink-300); }
  .spacer { margin-left:auto; }
  button.act { background:var(--ink-300); color:var(--text-1); border:1px solid var(--ink-500);
    border-radius:8px; padding:8px 12px; font:inherit; cursor:pointer;
    transition:background-color .12s ease, border-color .12s ease; }
  button.act:hover:not(:disabled) { border-color:#4a4a54; }
  button.act:disabled { opacity:.4; cursor:default; }
  button.primary { background:var(--text-1); border-color:var(--text-1); color:#121214; font-weight:500; }
  button.primary:hover:not(:disabled) { background:#f4f2ee; border-color:#f4f2ee; }
  .stage { flex:1; min-height:0; display:grid; place-items:center; padding:24px;
    background:var(--ink-000); }
  video { max-width:100%; max-height:100%; border-radius:8px; background:#000; display:none;
    box-shadow:0 0 0 1px var(--ink-400); }
  canvas { max-width:100%; max-height:100%; border-radius:8px; background:#000; display:none;
    box-shadow:0 0 0 1px var(--ink-400); }

  /* Transport: play button, timecode, timeline. Sits under the stage. */
  .transport { display:none; align-items:center; gap:12px; padding:12px 16px;
    border-top:1px solid var(--ink-400); background:var(--ink-200); flex:0 0 auto; }
  .tc { font-family:ui-monospace,"SF Mono",Menlo,monospace; font-variant-numeric:tabular-nums;
    font-size:12px; color:var(--text-1); min-width:64px; }
  .tc.dim { color:var(--text-3); }
  .track { position:relative; flex:1; height:28px; border-radius:8px;
    background:var(--ink-300); border:1px solid var(--ink-400);
    cursor:pointer; touch-action:none; overflow:hidden; }
  .scenes { position:absolute; inset:0; display:flex; }
  .scene { position:absolute; top:0; bottom:0; border-right:1px solid var(--ink-500); }
  .scene:first-child { border-left:0; }
  .playhead { position:absolute; top:0; bottom:0; width:2px; background:var(--amber);
    margin-left:-1px; pointer-events:none; }
  .hint { color:var(--text-3); font-size:13px; text-align:center; max-width:38ch; line-height:1.6; }
  .status { padding:12px 16px; border-top:1px solid var(--ink-400); color:var(--text-3);
    min-height:44px; flex:0 0 auto; font-size:12px; display:flex; align-items:center; gap:8px; }
  .status.err { color:var(--red); white-space:pre-wrap; align-items:flex-start; }
  .status .fig { font-family:ui-monospace,"SF Mono",Menlo,monospace;
    font-variant-numeric:tabular-nums; color:var(--text-1); }
  .status .live { color:var(--amber); }

  /* Live editor (/live): scene rail + stage + multi-track timeline. */
  .topmeta { color:var(--text-3); font-family:ui-monospace,monospace; font-size:12px; font-variant-numeric:tabular-nums; }
  .workbench { display:flex; flex:1; min-height:0; }
  .rail { width:300px; flex:0 0 auto; border-right:1px solid var(--ink-400); background:var(--ink-200);
    display:flex; flex-direction:column; overflow:hidden; }
  .railhead { padding:16px 16px 12px; display:flex; flex-direction:column; gap:8px; }
  .railhead h3 { margin:0; font-size:13px; font-weight:500; color:var(--text-1); display:flex; align-items:baseline; gap:8px; }
  .railhead h3 .count { color:var(--text-3); font-size:11px; font-family:ui-monospace,monospace; }
  .railhead input { width:100%; height:32px; border-radius:8px; border:1px solid var(--ink-400); background:var(--ink-300);
    color:var(--text-1); font:inherit; font-size:12px; padding:0 12px; outline:none; }
  .railhead input::placeholder { color:var(--text-3); }
  .railhead input:focus { border-color:var(--ink-500); }
  .railrows { overflow-y:auto; padding:8px; }
  .scenerow { display:flex; gap:8px; align-items:center; width:100%; text-align:left; background:none;
    border:0; border-radius:8px; color:var(--text-2); padding:8px; font:inherit; cursor:pointer; }
  .scenerow:hover { background:var(--ink-300); }
  .scenerow.on { background:var(--ink-300); color:var(--text-1); box-shadow:inset 2px 0 0 var(--amber); }
  .scenerow .thumb { width:64px; height:36px; flex:0 0 auto; border-radius:4px; border:1px solid var(--ink-400);
    background-size:cover; background-position:center; background-color:var(--ink-300); }
  .scenerow .nm { flex:1; min-width:0; overflow:hidden; text-overflow:ellipsis; white-space:nowrap; font-size:12px; }
  .scenerow .du { font-family:ui-monospace,monospace; font-size:11px; color:var(--text-3); font-variant-numeric:tabular-nums; }
  .scenerow .cpy { display:none; margin-left:6px; font-size:11px; color:var(--text-3); cursor:pointer; user-select:none; }
  .scenerow:hover .cpy { display:inline; }
  .scenerow .cpy:hover { color:var(--text-1); }
  .rail .meta { margin-top:auto; padding:12px 16px; border-top:1px solid var(--ink-400); color:var(--text-3);
    font-size:12px; line-height:1.7; }
  .rail .meta b { color:var(--text-2); font-weight:500; }
  .sectionmark { padding:10px 10px 6px; font-size:10px; font-weight:700; letter-spacing:.08em;
    text-transform:uppercase; color:var(--yellow-100); border-top:1px solid var(--ink-400); margin-top:6px; }
  .sectionmark:first-child { border-top:0; margin-top:0; }
  .workbench .stage { display:flex; overflow:hidden; place-items:unset; position:relative; }
  .ccpill { right:68px; }
  .ccpill.on { color:var(--amber); border-color:var(--amber); }
  .fitpill { background:rgba(18,18,20,.55); backdrop-filter:blur(6px); height:28px; }
  /* SRT overlay, YouTube-like by default: medium white text, tight black
     word-box per line (box-decoration-break), bottom-centre. */
  #srtcap { position:absolute; left:50%; transform:translateX(-50%); bottom:11%; max-width:80%;
    text-align:center; font-family:Roboto, Arial, sans-serif; font-weight:500; font-size:17px;
    line-height:1.35; letter-spacing:.2px; color:#fff; pointer-events:none; display:none; z-index:4; }
  #srtcap span { background:rgba(0,0,0,.65); padding:1px 6px; border-radius:3px;
    -webkit-box-decoration-break:clone; box-decoration-break:clone; }
  #srtedit { position:absolute; right:10px; top:10px; width:min(420px,42vw); max-height:72%; overflow:auto;
    background:rgba(10,14,14,.94); border:1px solid rgba(255,255,255,.12); border-radius:10px;
    padding:8px; display:none; z-index:30; color:var(--text-1); font-size:11px; }
  #srtedit.on { display:block; }
  #srtedit .se-head { display:flex; align-items:center; justify-content:space-between; gap:8px; margin-bottom:8px; }
  #srtedit .se-title { font-weight:700; color:var(--teal); font-size:12px; }
  #srtedit .se-actions { display:flex; gap:6px; }
  #srtedit .se-btn { background:#182222; color:var(--text-1); border:1px solid rgba(255,255,255,.12); border-radius:6px; padding:4px 8px; cursor:pointer; font:inherit; }
  #srtedit .se-btn:hover { border-color:var(--teal); }
  #srtedit .se-list { display:flex; flex-direction:column; gap:6px; }
  #srtedit .se-row { border:1px solid rgba(255,255,255,.08); border-radius:8px; padding:6px; background:rgba(255,255,255,.02); cursor:pointer; }
  #srtedit .se-row.active { border-color:var(--teal); background:rgba(80,215,195,.08); }
  #srtedit .se-meta { display:flex; gap:6px; align-items:center; margin-bottom:4px; flex-wrap:wrap; }
  #srtedit .se-idx { color:var(--text-2); min-width:20px; }
  #srtedit input[type=number] { width:88px; background:#0d1414; color:var(--text-1); border:1px solid rgba(255,255,255,.12); border-radius:5px; padding:3px 4px; font:inherit; }
  #srtedit textarea { width:100%; min-height:38px; resize:vertical; background:#0d1414; color:var(--text-1); border:1px solid rgba(255,255,255,.12); border-radius:5px; padding:4px; font:inherit; }
  #srtedit .se-small { color:var(--text-2); font-size:10px; }

  /* Desktop default is 16:9 fit-to-stage, never scroll: the canvas must not
     exceed the stage on either axis (JS equal-scale sizing sets the exact
     fit; these caps only guard the pre-JS / re-layout race). */
  .workbench .stage canvas { margin:auto; max-width:100%; max-height:100%; flex:0 1 auto; }
  .workbench .hint { margin:auto; }
  .fitpill { position:absolute; right:16px; bottom:16px; height:32px; padding:0 12px; border-radius:8px;
    background:var(--ink-300); border:1px solid var(--ink-400); color:var(--text-1); font:inherit; font-size:12px;
    display:none; align-items:center; gap:6px; cursor:pointer; z-index:3; }
  .fitpill:hover { background:var(--ink-400); }
  .exportbar { position:fixed; top:0; left:0; height:3px; width:100%; z-index:50; display:none; overflow:hidden; }
  .exportbar .fill { height:100%; width:40%; background:var(--amber); animation:exportslide 1.1s ease-in-out infinite alternate; }
  @keyframes exportslide { from { transform:translateX(-60%); } to { transform:translateX(260%); } }
  .exportbar.done .fill { animation:none; width:100%; transform:none; transition:width .25s ease; }
  .tlpanel { border-top:1px solid var(--ink-400); background:var(--ink-200); flex:0 0 auto;
    height:260px; display:flex; flex-direction:column; }
  .trow { display:flex; align-items:center; gap:8px; padding:12px 16px 0; }
  .trow .tc { font-family:ui-monospace,monospace; font-size:13px; color:var(--text-1); font-variant-numeric:tabular-nums; }
  .trow .tc.dim { color:var(--text-3); font-size:12px; }
  .trow .center { display:flex; align-items:center; gap:4px; margin:0 auto; }
  .tbtn { display:grid; place-items:center; width:32px; height:32px; border-radius:8px; background:transparent;
    border:0; color:var(--text-2); cursor:pointer; padding:0; }
  .tbtn:hover { background:var(--ink-300); color:var(--text-1); }
  .tbtn:focus-visible { outline:2px solid var(--amber); outline-offset:1px; }
  .tbtn.on { color:var(--amber); }
  .tbtn svg { display:block; }
  #gotot { background:var(--ink-300); border:1px solid var(--ink-400); border-radius:8px; color:var(--text-1);
    font:inherit; font-size:12px; padding:0 8px; outline:none; }
  #gotot:focus { border-color:var(--amber); }
  .trow input[type=range] { width:140px; accent-color:var(--amber); }
  .tlbody { display:flex; flex:1; min-height:0; padding:12px 16px 12px 0; }
  .thead-col { width:104px; flex:0 0 auto; padding-left:16px; overflow:hidden; }
  .thead { display:flex; align-items:center; gap:6px; color:var(--text-3); font-size:11px; }
  .thead.rulerhead { height:22px; }
  .thead.cap { height:28px; } .thead.gfx { height:28px; }
  .thead.vid { height:72px; } .thead.mus { height:44px; } .thead.tts { height:28px; }
  .thead svg { flex:0 0 auto; }
  .tlscroll { flex:1; min-width:0; overflow:auto; }
  .tlinner { position:relative; }
  .ruler { position:relative; height:22px; color:var(--text-3); font-family:ui-monospace,monospace; font-size:11px; }
  .ruler .tick { position:absolute; top:12px; width:1px; height:6px; background:var(--ink-500); }
  .ruler .tlmarker { position:absolute; top:12px; width:2px; height:8px; background:var(--amber); opacity:.5; }
  .ruler .tlmarker.on { opacity:1; box-shadow:0 0 4px var(--amber); }
  .ruler .ticklab { position:absolute; top:0; transform:translateX(3px); }
  .trackrow { position:relative; }
  .trackrow.cap { height:28px; } .trackrow.gfx { height:28px; }
  .trackrow.vid { height:72px; } .trackrow.mus { height:44px; background:#122019; border-radius:8px; }
  .trackrow.tts { height:28px; }
  .trackrow.vox { height:28px; } .trackrow.sfx { height:28px; }
  .chip-vox { background:#1d3a52; color:#bcd9f5; } .chip-sfx { background:#4a3517; color:#f5d9ae; }
  .chip-mus { background:rgba(35,84,58,.88); color:#c9f2dc; height:19px; line-height:19px; }
  .chip { position:absolute; top:4px; height:20px; border-radius:6px; padding:0 8px; font-size:11px; line-height:20px;
    overflow:hidden; white-space:nowrap; text-overflow:ellipsis;
    border:1px solid rgba(255,255,255,.14); box-shadow:0 1px 2px rgba(0,0,0,.35); }
  .chip:hover { filter:brightness(1.25); box-shadow:0 2px 6px rgba(0,0,0,.5); }
  .chip-cap { background:#6a5bc0; color:#f2eefc; }
  .chip-gfx { background:#b45a7d; color:#f2eefc; }
  .chip-pending { background:var(--red); border:0; color:#fff; cursor:default; }
  .chip-pending.is-rendering { background:var(--amber); color:#121214; }
  .chip-pending.is-error { background:var(--red); color:#fff; }
  .chip-pending.is-done { background:var(--ink-400); color:var(--text-1); }
  .vidblock { position:absolute; top:2px; height:68px; border-radius:6px;
    border:1px solid rgba(255,255,255,.14);
    background-color:#2b4a73; background-size:cover; background-position:center; overflow:hidden; }
  .vidblock span { position:absolute; left:8px; top:4px; font-size:11px; font-weight:600; color:#fff;
    text-shadow:0 1px 3px rgba(0,0,0,.9), 0 0 6px rgba(0,0,0,.7); white-space:nowrap; }
  .wave { position:absolute; inset:0; width:100%; height:100%; }
  .tlpanel .playhead { top:0; bottom:0; width:2px; margin-left:-1px; background:rgba(255,255,255,.92);
    box-shadow:none; z-index:4; }
  .tlpanel .playhead::before { content:""; position:absolute; top:14px; left:-5px; width:12px; height:12px; border-radius:50%;
    background:var(--amber); border:2px solid #121214; }

  /* Phone widths: stack the rail over the stage, fit the frame to width,
     let header/timeline rows wrap instead of overflowing. */
  @media (max-width: 760px) {
    header { height:auto; min-height:48px; flex-wrap:wrap; gap:8px; padding:8px 12px; }
    /* CapCut-style: preview first and dominant, never stretched. The JS
       fit sizing sets equal-scale width/height; CSS must not clamp one
       axis (max-width alone distorts aspect). Letterbox via stage bg. */
    .workbench { flex-direction:column; }
    .workbench .stage { order:1; padding:8px; overflow:hidden; flex:1 1 auto; min-height:38vh; }
    .workbench .stage canvas { max-width:none; max-height:none; }
    .rail { order:2; width:100%; max-height:22vh; border-right:0; border-top:1px solid var(--ink-400); }
    .railhead { padding:10px 12px 6px; }
    .trow { padding:10px 12px 0; flex-wrap:wrap; gap:8px; }
    .trow input[type=range] { width:84px; }
    .tbtn { width:36px; height:36px; }
    /* Full timeline stays, but compact: on long compositions at phone width
       it otherwise starves the stage. Panel is capped with internal scroll;
       rows shrink, labels column drops, horizontal scroll is touch-friendly. */
    .tlpanel { max-height:34vh; overflow-y:auto; -webkit-overflow-scrolling:touch; }
    .tlbody { padding:8px 12px 10px 0; }
    .thead-col { display:none; }
    .thead.rulerhead { height:18px; } .ruler { height:18px; }
    .thead.cap, .thead.gfx, .thead.tts { height:20px; }
    .thead.vid { height:48px; } .thead.mus { height:32px; }
    .trackrow.cap, .trackrow.gfx, .trackrow.tts { height:20px; }
    .trackrow.vid { height:48px; } .trackrow.mus { height:32px; }
    .vidblock { height:44px; }
    .chip { height:16px; line-height:16px; font-size:10px; top:2px; }
    .tlscroll { overflow-x:auto; -webkit-overflow-scrolling:touch; touch-action:pan-x pan-y; }
    .thead-col { width:72px; padding-left:12px; }
    .fitpill { right:12px; bottom:12px; }
    .status { padding:10px 12px; }
    /* Beats map as a modal selector on phones: the rail inline gets squeezed
       to nothing between stage and timeline. Hidden until Beats is tapped;
       full-screen sheet with search, tap a scene to jump and close. */
    #beatsBtn { display:inline-flex !important; }
    .rail { display:none; }
    body.beats-open .rail {
      display:flex; position:fixed; inset:0; z-index:200; width:100%;
      max-height:none; border:0; background:var(--ink-200);
    }
    body.beats-open .rail .scenerow { padding:14px 12px; }
    body.beats-open .rail .scenerow .nm { font-size:14px; }
    body.beats-open .rail .railhead input { height:44px; font-size:16px; }
  }
</style>
</head>
<body>
  <header>
    <p class="title">Kino</p>
    <nav>${opts.nav}</nav>
    <button class="act" id="ttsBtn" title="Synthesize missing TTS lines serially in the background" style="display:none">Synthesize TTS</button>
    <button class="act" id="beatsBtn" title="Beats / scenes" style="display:none">Beats</button>
    <span class="spacer"><span class="topmeta" id="topmeta"></span></span>
    ${opts.body.includes("<!--actions-->") ? "" : ""}
  </header>
  ${opts.body}
  <div class="status" id="st">Ready</div>
<script${opts.module ? ' type="module"' : ""}>
const $ = (id) => document.getElementById(id);
const st = $("st");
function setStatus(html, isErr) {
  st.className = "status" + (isErr ? " err" : "");
  st.innerHTML = html;
}

// Declared before any page script runs. The page script and the reload block
// share these, and a \`let\` declared after first use is in the temporal dead
// zone — assigning to it throws a ReferenceError that silently kills the whole
// script, leaving the page stuck on its placeholder.
let bootId = null, busy = false, pending = false;
${opts.script}
${opts.reload ? liveReload() : ""}
</script>
</body>
</html>`;
}

/**
 * Poll the boot id and reload when it moves.
 *
 * A watcher restarts the process on a source change; the page has no other way
 * to know the code moved on. Polling an 8-byte response beats holding an SSE
 * stream open, because a restart kills the stream and telling "restarted" apart
 * from "network blipped" is more code than this.
 */
function liveReload(): string {
  return `
async function pollBoot() {  try {
    const { bootId: id } = await (await fetch("/api/boot", { cache: "no-store" })).json();
    if (bootId === null) bootId = id;
    else if (id !== bootId) {
      if (!busy) { location.reload(); return; }
      pending = true;
    } else if (pending && !busy) { location.reload(); return; }
  } catch {}
  // Always reschedule (the old code returned after setting pending,
  // which killed polling for the tab's lifetime: a change landing during
  // init/export meant NO later change ever reloaded the page).
  setTimeout(pollBoot, 1000);
}
pollBoot();`;
}

/**
 * The live page: the browser draws every frame itself.
 *
 * No proxy is built. The server hands over the normalized composition plus
 * asset/font URLs; this page runs the same `FrameDraw` code the frame-engine
 * export uses (`/api/frame-draw.js`), driven by a master clock against a
 * canvas. Scrubbing is free because a frame is a pure function of `t`.
 * Audio is the one global mix WAV, kept in sync by the clock.
 *
 * Layout follows an editor bench: scene rail on the left, canvas centre,
 * transport and a multi-track timeline underneath (captions, graphics,
 * video scenes, music waveform). Timeline rows come from the normalized
 * composition: caption words, plain text elements, scenes, and the mix
 * waveform decoded in-page.
 */
export function livePage(reload: boolean, opts?: { srt?: boolean }): string {
  return shell({
    title: "Kino live",
    nav: "",
    module: true,
    body: `
  <div class="exportbar" id="exportbar"><div class="fill"></div></div>
  <div class="workbench">
    <aside class="rail">
      <div class="railhead">
        <h3>Scenes <span class="count" id="sceneCount"></span></h3>
        <input id="sceneSearch" type="search" placeholder="Search scenes" aria-label="Search scenes">
      </div>
      <div class="railrows" id="railScenes"></div>
      <div class="meta" id="meta"></div>
    </aside>
    <div class="stage" id="stage">
      <span class="hint" id="hint">Loading the live composition.</span>
      <canvas id="c"></canvas>
      <button class="fitpill" id="fitpill" title="Cycle zoom: fit, 100%, 200%">Fit</button>
      ${opts?.srt ? '<button class="fitpill ccpill on" id="ccpill" title="Toggle SRT captions (C)">CC</button>\n      <button class="fitpill" id="srteditbtn" title="Edit caption timings" style="right:120px;display:inline-flex">Edit SRT</button>\n      <div id="srtcap"></div>\n      <div id="srtedit"><div class="se-head"><div class="se-title">Caption timings</div><div class="se-actions"><button class="se-btn" id="srtadd">+ Cue</button><button class="se-btn" id="srtsave">Save</button><button class="se-btn" id="srtclose">Close</button></div></div><div class="se-small" id="srtmeta">Load an SRT to edit.</div><div class="se-list" id="srtlist"></div></div>' : ""}
    </div>
  </div>
  <div class="tlpanel">
    <div class="trow">
      <span class="tc" id="tc">00:00:00</span>
      <span class="tc dim" id="dur">/ 00:00:00</span>
      <div class="center">
        <button class="tbtn" id="toStart" title="Go to start (Home)"><svg width="16" height="16" viewBox="0 0 16 16" fill="currentColor"><path d="M3 2.5h1.8v11H3z"/><path d="M13.5 2.8v10.4L6 8z"/></svg></button>
        <button class="tbtn" id="prevF" title="Previous frame (Left arrow)"><svg width="16" height="16" viewBox="0 0 16 16" fill="currentColor"><path d="M11 2.8v10.4L3.5 8z"/></svg></button>
        <button class="tbtn" id="play" title="Play / pause (Space)"><svg width="16" height="16" viewBox="0 0 16 16" fill="currentColor"><path d="M4.5 2.5v11l8-5.5z"/></svg></button>
        <button class="tbtn" id="nextF" title="Next frame (Right arrow)"><svg width="16" height="16" viewBox="0 0 16 16" fill="currentColor"><path d="M5 2.8v10.4L12.5 8z"/></svg></button>
        <button class="tbtn" id="toEnd" title="Go to end (End)"><svg width="16" height="16" viewBox="0 0 16 16" fill="currentColor"><path d="M11.2 2.5H13v11h-1.8z"/><path d="M2.5 2.8v10.4L10 8z"/></svg></button>
      </div>
      <input id="gotot" placeholder="go to" title="Jump to time (seconds)" aria-label="Go to time" style="width:64px">
      <button class="tbtn" id="loop" title="Loop playback (L)"><svg width="16" height="16" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.5"><path d="M13.2 6.2A5 5 0 1 0 13.5 9"/><path d="M13.6 2.8v3.6h-3.6" fill="none"/></svg></button>
      <button class="tbtn" id="speedBtn" title="Playback speed (click to cycle)">1×</button>
      <input type="range" id="zoom" min="6" max="160" step="1" value="24" title="Timeline zoom" aria-label="Timeline zoom">
    </div>
    <div class="tlbody">
      <div class="thead-col">
        <div class="thead rulerhead"></div>
        <div class="thead vid"><svg width="14" height="14" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.4"><rect x="1.5" y="4" width="8" height="8" rx="1.5"/><path d="M9.5 6.5l5-2.5v8l-5-2.5"/></svg>Video</div>
        <div class="thead cap" id="theadCap"><svg width="14" height="14" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.4"><rect x="1.5" y="3.5" width="13" height="9" rx="2"/><path d="M4 7h5M4 10h8"/></svg>Captions</div>
        <div class="thead gfx" id="theadGfx"><svg width="14" height="14" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.4"><path d="M3 13L8 3l5 10M4.8 9.5h6.4"/></svg>Graphics</div>
        <div class="thead mus"><svg width="14" height="14" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.4"><path d="M6 12.5V4l7-1.5v8"/><circle cx="4" cy="12.5" r="2"/><circle cx="11" cy="10.5" r="2"/></svg>Music</div>
        <div class="thead vox" id="theadVox"><svg width="14" height="14" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.4"><rect x="6" y="1.5" width="4" height="8" rx="2"/><path d="M3 8a5 5 0 0 0 10 0M8 13v1.5"/></svg>Voice</div>
        <div class="thead sfx" id="theadSfx"><svg width="14" height="14" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.4"><path d="M3 8l3-1 1.5-3L9 7l5-1-2 4 4 1-4.5.5L8 14l-1-3.2L3 12l1.2-4z"/></svg>SFX</div>
        <div class="thead tts" id="theadTts"><svg width="14" height="14" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.4"><rect x="1.5" y="4" width="13" height="8" rx="2"/><path d="M4 8h8"/></svg>TTS</div>
      </div>
      <div class="tlscroll" id="tlscroll">
        <div class="tlinner" id="tlinner">
          <div class="ruler" id="ruler"></div>
          <div class="trackrow vid" id="rowVid"></div>
          <div class="trackrow cap" id="rowCap"></div>
          <div class="trackrow gfx" id="rowGfx"></div>
          <div class="trackrow mus" id="rowMus"><canvas class="wave" id="wave"></canvas></div>
          <div class="trackrow vox" id="rowVox"></div>
          <div class="trackrow sfx" id="rowSfx"></div>
          <div class="trackrow tts" id="rowTts"></div>
          <div class="playhead" id="head"></div>
        </div>
      </div>
    </div>
  </div>`,
    script: `
import { FrameDraw } from "/api/frame-draw.js";
const c = $("c"), hint = $("hint"), stage = $("stage"), fitpill = $("fitpill");
const playBtn = $("play"), tc = $("tc"), dur = $("dur");
const speedBtn = $("speedBtn"), gotot = $("gotot");
const tlinner = $("tlinner"), tlscroll = $("tlscroll"), head = $("head");
// Fixed-height panel: tracks scroll internally; keep the header column
// aligned by mirroring the vertical scroll (headers never scroll alone).
const theadCol = document.querySelector(".thead-col");
tlscroll.addEventListener("scroll", () => { if (theadCol) theadCol.scrollTop = tlscroll.scrollTop; });
const railScenes = $("railScenes"), meta = $("meta"), topmeta = $("topmeta");
{ const bb = $("beatsBtn");
  if (bb) bb.addEventListener("click", () => document.body.classList.toggle("beats-open"));
  railScenes.addEventListener("click", (e) => {
    if (e.target.closest(".scenerow")) document.body.classList.remove("beats-open");
  });
}
const ctx = c.getContext("2d", { alpha: false });

const SVG_PLAY = '<svg width="16" height="16" viewBox="0 0 16 16" fill="currentColor"><path d="M4.5 2.5v11l8-5.5z"/></svg>';
const SVG_PAUSE = '<svg width="16" height="16" viewBox="0 0 16 16" fill="currentColor"><path d="M4 2.5h2.6v11H4zM9.4 2.5H12v11H9.4z"/></svg>';

let W = 0, H = 0, DURATION = 0, FPS = 30;
let drawer = null, audio = null, peaks = null;

// Editor-model preview playback: a WebAudio graph mixes the lanes LIVE
// in the browser like a video editor — decoded buffers scheduled on one
// AudioContext clock, per-lane gains, bed ducking as gain automation
// under voice ranges. Pause suspends the context (everything stops,
// nothing drifts). Real (offline) mixing still happens only at export.
// Buffers load lazily for lanes near the playhead and cache by index.
let playTracks = [], voiceRanges = [];
let actx = null, masterGain = null, bufCache = new Map(), liveSources = [], schedGen = 0, schedUntil = -1, lastSyncT = null, schedAnchor = -1, schedAnchorCtx = -1, forceSched = false;
function ensureCtx() {
  if (!actx) {
    actx = new (window.AudioContext || window.webkitAudioContext)();
    masterGain = actx.createGain();
    masterGain.connect(actx.destination);
  }
  return actx;
}
function loadBuffer(tr) {
  if (!bufCache.has(tr.index)) {
    bufCache.set(tr.index, fetch(tr.srcUrl).then((r) => r.arrayBuffer()).then((b) => actx.decodeAudioData(b)).catch(() => null));
  }
  return bufCache.get(tr.index);
}
function stopSources() {
  for (const s of liveSources) { try { s.stop(); } catch {} try { s.disconnect(); } catch {} }
  liveSources = [];
}
function scheduleFrom(t0) {
  const ctx = ensureCtx();
  const gen = ++schedGen;
  schedAnchor = t0;
  stopSources();
  const WIN = 180;
  schedUntil = t0 + WIN;
  const schedNow0 = ctx.currentTime + 0.05;
  schedAnchorCtx = schedNow0;
  const now = schedNow0;
  const speakingAt = (x) => { for (const r of voiceRanges) { if (x >= r.start && x < r.end) return true; if (r.start > x) break; } return false; };
  for (const tr of playTracks) {
    if (tr.end <= t0 || tr.start >= t0 + WIN) continue;
    loadBuffer(tr).then((buf) => {
      if (gen !== schedGen || !buf || !playing) return;
      // Re-anchor to resolve time: decode latency must not shift/compress
      // start times computed when scheduling began (missed SFX windows).
      const now = ctx.currentTime + 0.05;
      const t = t0 + (now - schedNow0);
      const src = ctx.createBufferSource();
      src.buffer = buf;
      const g = ctx.createGain();
      const v = Math.max(0, Math.min(1, tr.volume ?? 1));
      g.gain.value = v;
      let dest = masterGain;
      if (tr.duckAmount != null) {
        // Bed lane: own gain node with duck automation under voice ranges.
        const dg = ctx.createGain();
        const p = dg.gain;
        let cur = speakingAt(t) ? v * tr.duckAmount : v;
        p.setValueAtTime(cur, now);
        for (const r of voiceRanges) {
          if (r.end <= t || r.start >= t + WIN) continue;
          const rs = now + Math.max(0, r.start - t), re = now + Math.max(0, r.end - t);
          p.linearRampToValueAtTime(v * tr.duckAmount, Math.min(rs + 0.15, re));
          p.linearRampToValueAtTime(v, re + 0.25);
          cur = v;
        }
        dg.connect(masterGain);
        dest = dg;
        liveSources.push(dg);
      }
      src.connect(g); g.connect(dest);
      const startAt = now + Math.max(0, tr.start - t);
      if (tr.loop) {
        src.loop = true;
        const off = (((t - tr.start) + (tr.offset ?? 0)) % buf.duration + buf.duration) % buf.duration;
        src.start(startAt, off);
        src.stop(now + Math.max(0, tr.end - t));
      } else {
        const off = Math.max(0, t - tr.start) + (tr.offset ?? 0);
        if (off >= buf.duration) return;
        src.start(startAt, off);
      }
      if (tr.fadeIn > 0) {
        const begin = Math.max(startAt, now - ((tr.start + tr.fadeIn) - t > 0 ? 0 : 0));
        const rem = (tr.start + tr.fadeIn) - t;
        if (rem > 0) { g.gain.setValueAtTime(v * Math.max(0, 1 - rem / tr.fadeIn), now); g.gain.linearRampToValueAtTime(v, now + rem); }
      }
      if (tr.fadeOut > 0 && !tr.loop) {
        const foAt = now + Math.max(0, (tr.end - tr.fadeOut) - t);
        g.gain.setValueAtTime(v, foAt);
        g.gain.linearRampToValueAtTime(0, now + Math.max(0, tr.end - t));
      }
      liveSources.push(src);
    }).catch(() => {});
  }
}
function syncTracks(t) {
  // Audio must NEVER take the playhead down: any throw here is swallowed
  // (tick schedules the next frame after seek; a throw mid-tick froze
  // playback entirely — "playhead doesn't move" report).
  try {
    const jump = lastSyncT != null && Math.abs(t - lastSyncT) > 1.5;
    lastSyncT = t;
    if (!playing) {
      if (actx && actx.state === "running") actx.suspend().catch(() => {});
      return;
    }
    const ctx = ensureCtx();
    if (ctx.state === "suspended") ctx.resume().catch(() => {});
    // Reschedule on: explicit force (play pressed after scrubbing — the
    // suspended sources belong to the OLD position and must never resume),
    // discontinuity (jump), or window exhaustion. Playhead accuracy comes
    // from the audio clock in tick(), not from periodic rescheduling.
    if (forceSched || jump || t >= schedUntil - 10 || schedGen === 0) { forceSched = false; scheduleFrom(t); }
  } catch (e) { console.error("[kino-audio] syncTracks", e); }
}
function setupPlayTracks(d) {
  stopSources();
  schedGen++; schedUntil = -1; lastSyncT = null;
  if (actx && actx.state === "running") actx.suspend().catch(() => {});
  bufCache.clear();
  playTracks = d.playTracks || [];
  voiceRanges = (d.audioTracks || []).filter((x) => x.kind === "voice").sort((a, b) => a.start - b.start);
}
let playing = false, looping = false, raf = 0, at = 0, lastTick = 0;
const SPEED_CYCLE = [0.5, 1, 1.5, 2, 4];
let speed = 1;
let drawing = false, queuedDraw = false, failed = false;
let drawMs = 0, lastStatus = 0;
let SCENES = [], sceneRows = [], SECTIONS = [], CAPS = [], GFX = [], PENDING = [], VOX = [], SFXL = [], MUSL = [], zoomMode = 0, pxPerSec = 24;
const ZOOM_LABELS = ["Fit", "100%", "200%"];

function fail(msg) {
  failed = true;
  hint.style.display = "block";
  hint.textContent = msg;
  setStatus(msg, true);
}

const fmtTC = (s) => {
  const m = Math.floor(s / 60), sec = Math.floor(s - m * 60);
  const f = Math.min(FPS - 1, Math.floor(((s - Math.floor(s)) * FPS) + 0.0001));
  const p = (n) => String(n).padStart(2, "0");
  return p(m) + ":" + p(sec) + ":" + p(f);
};
const fmtSec = (s) => {
  const m = Math.floor(s / 60), sec = Math.floor(s - m * 60);
  return String(m).padStart(2, "0") + ":" + String(sec).padStart(2, "0");
};

function applyCanvasSize() {
  if (!W) return;
  if (zoomMode === 0) {
    const r = stage.getBoundingClientRect();
    const pad = r.width < 760 ? 16 : 48;
    const aw = Math.max(160, r.width - pad), ah = Math.max(160, r.height - pad);
    const s = Math.min(aw / W, ah / H);
    c.style.width = Math.floor(W * s) + "px";
    c.style.height = Math.floor(H * s) + "px";
  } else {
    const z = zoomMode === 1 ? 1 : 2;
    c.style.width = W * z + "px";
    c.style.height = H * z + "px";
  }
  fitpill.textContent = ZOOM_LABELS[zoomMode];
}
fitpill.addEventListener("click", () => {
  zoomMode = (zoomMode + 1) % 3;
  applyCanvasSize();
  drawAt(at);
});
addEventListener("resize", () => { applyCanvasSize(); drawAt(at); });

async function loadImage(url) {
  const img = new Image();
  img.src = url;
  try { await img.decode(); }
  catch { await new Promise((res, rej) => { img.onload = res; img.onerror = rej; }); }
  return img;
}

// Canvas2D draws HTMLVideoElement directly: cache one element per src and
// seek it to the requested source time (awaiting the seeked event). Note
// cross-origin video without CORS taints the canvas (preview display is fine).
const videoEls = new Map();
async function loadVideoFrame(src, timeSec) {
  let v = videoEls.get(src);
  if (!v) {
    v = document.createElement("video");
    v.muted = true; v.playsInline = true; v.preload = "auto";
    v.src = src;
    await new Promise((res, rej) => { v.onloadeddata = res; v.onerror = rej; });
    videoEls.set(src, v);
  }
  const t = Math.max(0, timeSec || 0);
  if (Math.abs((v.currentTime || 0) - t) > 0.001) {
    await new Promise((res) => {
      const done = () => { v.removeEventListener("seeked", done); res(); };
      v.addEventListener("seeked", done);
      v.currentTime = t;
      setTimeout(done, 800); // never hang a scrub on a slow seek
    });
  }
  return v;
}

function curSceneIdx() {
  let idx = 0;
  SCENES.forEach((s, i) => { if (at >= s.start) idx = i; });
  return idx;
}
function markActive() {
  const i = curSceneIdx();
  sceneRows.forEach((el, j) => el.classList.toggle("on", i === j));
}

/* SRT overlay: cues parsed from /api/captions.srt (kino exportSrt output),
   synced in drawAt; CC pill / C key toggles. Default on when served. */
const srtcapEl = $("srtcap"), ccpillEl = $("ccpill");
let SRT_CUES = [], srtOn = Boolean(ccpillEl), srtShown = "";
function parseSrt(text) {
  const cues = [];
  for (const block of String(text).replace(/\\r/g, "").split(/\\n{2,}/)) {
    const lines = block.split("\\n").filter(Boolean);
    const ti = lines.findIndex((l) => l.includes("-->"));
    if (ti < 0) continue;
    const m = lines[ti].match(/(\\d+):(\\d+):(\\d+)[,.](\\d+)\\s-->\\s(\\d+):(\\d+):(\\d+)[,.](\\d+)/);
    if (!m) continue;
    const ts = (a) => (+a[0]) * 3600 + (+a[1]) * 60 + (+a[2]) + (+a[3]) / 1000;
    cues.push({ start: ts(m.slice(1, 5)), end: ts(m.slice(5, 9)), text: lines.slice(ti + 1).join("<br>") });
  }
  return cues.sort((a, b) => a.start - b.start);
}
function updateSrt(t) {
  if (!srtcapEl) return;
  const cue = srtOn ? SRT_CUES.find((c) => t >= c.start && t < c.end) : null;
  const txt = cue ? cue.text : "";
  if (txt !== srtShown) { srtShown = txt; srtcapEl.innerHTML = txt ? "<span>" + txt + "</span>" : ""; srtcapEl.style.display = txt ? "block" : "none"; }
}
function setSrtOn(on) {
  srtOn = on;
  if (ccpillEl) ccpillEl.classList.toggle("on", on);
  updateSrt(at);
}
if (ccpillEl) {
  ccpillEl.style.display = "inline-flex";
  ccpillEl.addEventListener("click", () => setSrtOn(!srtOn));
  addEventListener("keydown", (e) => {
    const tag = (e.target && e.target.tagName) || "";
    if ((e.key === "c" || e.key === "C") && !/INPUT|TEXTAREA|SELECT/.test(tag)) setSrtOn(!srtOn);
  });
  fetch("/api/captions.srt").then((r) => (r.ok ? r.text() : "")).then((txt) => {
    SRT_CUES = parseSrt(txt);
    if (SRT_CUES.length && srtOn) updateSrt(at);
    if (typeof renderSrtEditor === "function" && srtEdit && srtEdit.classList.contains("on")) renderSrtEditor();
    if (typeof srtMeta !== "undefined" && srtMeta) srtMeta.textContent = SRT_CUES.length ? (SRT_CUES.length + " cues") : "No cues loaded.";
  }).catch(() => {});
}

/* Caption timing editor (MVP): edit SRT cue start/end/text, seek, save. */
const srtEditBtn = $("srteditbtn"), srtEdit = $("srtedit"), srtList = $("srtlist");
const srtSaveBtn = $("srtsave"), srtCloseBtn = $("srtclose"), srtAddBtn = $("srtadd"), srtMeta = $("srtmeta");
let srtDirty = false;
function fmtSrtTime(sec) {
  sec = Math.max(0, Number(sec) || 0);
  const h = Math.floor(sec / 3600);
  const m = Math.floor((sec % 3600) / 60);
  const s = Math.floor(sec % 60);
  const ms = Math.round((sec - Math.floor(sec)) * 1000);
  return String(h).padStart(2,"0")+":"+String(m).padStart(2,"0")+":"+String(s).padStart(2,"0")+","+String(ms).padStart(3,"0");
}
function serializeSrt(cues) {
  return cues.map((c, i) => (i+1) + "\\n" + fmtSrtTime(c.start) + " --> " + fmtSrtTime(c.end) + "\\n" + String(c.text || "").replace(/<br\\s*\\/?>/gi, "\\n") + "\\n").join("\\n");
}
function renderSrtEditor() {
  if (!srtList) return;
  srtMeta.textContent = SRT_CUES.length ? (SRT_CUES.length + " cues" + (srtDirty ? " · unsaved" : "")) : "No cues loaded.";
  srtList.innerHTML = "";
  SRT_CUES.forEach((cue, i) => {
    const row = document.createElement("div");
    row.className = "se-row" + ((at >= cue.start && at < cue.end) ? " active" : "");
    row.innerHTML = '<div class="se-meta"><span class="se-idx">#'+(i+1)+'</span>'
      + '<label class="se-small">start <input type="number" step="0.05" min="0" value="'+cue.start.toFixed(3)+'" data-k="start"></label>'
      + '<label class="se-small">end <input type="number" step="0.05" min="0" value="'+cue.end.toFixed(3)+'" data-k="end"></label>'
      + '<button class="se-btn" data-act="seek">Seek</button>'
      + '<button class="se-btn" data-act="del">Del</button></div>'
      + '<textarea data-k="text"></textarea>';
    row.querySelector("textarea").value = String(cue.text || "").replace(/<br\\s*\\/?>/gi, "\\n");
    row.addEventListener("click", (e) => { if (e.target.closest("input,textarea,button")) return; seek(cue.start, true); });
    row.querySelectorAll("input,textarea").forEach((el) => {
      el.addEventListener("input", () => {
        const k = el.getAttribute("data-k");
        if (k === "text") cue.text = el.value.replace(/\\n/g, "<br>");
        else cue[k] = Math.max(0, Number(el.value) || 0);
        if (cue.end < cue.start) cue.end = cue.start;
        srtDirty = true;
        srtMeta.textContent = SRT_CUES.length + " cues · unsaved";
        updateSrt(at);
      });
    });
    row.querySelector('[data-act="seek"]').addEventListener("click", (e) => { e.stopPropagation(); seek(cue.start, true); });
    row.querySelector('[data-act="del"]').addEventListener("click", (e) => {
      e.stopPropagation(); SRT_CUES.splice(i, 1); srtDirty = true; renderSrtEditor(); updateSrt(at);
    });
    srtList.appendChild(row);
  });
}
function openSrtEditor(on) {
  if (!srtEdit) return;
  srtEdit.classList.toggle("on", on);
  if (on) renderSrtEditor();
}
if (srtEditBtn) srtEditBtn.addEventListener("click", () => openSrtEditor(!srtEdit.classList.contains("on")));
if (srtCloseBtn) srtCloseBtn.addEventListener("click", () => openSrtEditor(false));
if (srtAddBtn) srtAddBtn.addEventListener("click", () => {
  const start = Math.max(0, at);
  SRT_CUES.push({ start, end: Math.min(DURATION || start + 2, start + 2), text: "New caption" });
  SRT_CUES.sort((a,b)=>a.start-b.start);
  srtDirty = true; renderSrtEditor(); updateSrt(at);
});
if (srtSaveBtn) srtSaveBtn.addEventListener("click", async () => {
  srtSaveBtn.textContent = "Saving...";
  try {
    const res = await fetch("/api/captions.srt", { method: "PUT", headers: { "Content-Type": "text/plain; charset=utf-8" }, body: serializeSrt(SRT_CUES) });
    const data = await res.json().catch(() => ({}));
    if (!res.ok || data.success === false) throw new Error(data.error || ("HTTP " + res.status));
    srtDirty = false;
    srtSaveBtn.textContent = "Saved";
    setTimeout(() => { srtSaveBtn.textContent = "Save"; }, 1200);
    renderSrtEditor();
  } catch (e) {
    srtSaveBtn.textContent = "Error";
    setTimeout(() => { srtSaveBtn.textContent = "Save"; }, 1500);
    console.error(e);
  }
});

async function drawAt(t) {
  updateSrt(t);
  if (!drawer || failed) return;
  if (drawing) { queuedDraw = true; return; }
  drawing = true;
  const t0 = performance.now();
  try { await drawer.draw(ctx, t); }
  catch (e) { fail("Frame engine: " + (e && e.message ? e.message : String(e))); }
  const ms = performance.now() - t0;
  drawMs = drawMs ? drawMs * 0.8 + ms * 0.2 : ms;
  drawing = false;
  const now = performance.now();
  if (now - lastStatus > 600) {
    lastStatus = now;
    setStatus("Draw <span class='fig'>" + drawMs.toFixed(1) + " ms</span> per frame \\u00b7 engine frames");
  }
  if (queuedDraw) { queuedDraw = false; drawAt(at); }
}

/** Jump the timeline viewport to the playhead when it leaves view.
 *  Applies to every seek, not just playback: scene-chip clicks, arrow-key
 *  steps and the playhead restored on load all used to leave the timeline
 *  scrolled at 0 with the playhead off-screen. */
function ensurePlayheadVisible() {
  const ph = at * pxPerSec;
  if (ph < tlscroll.scrollLeft || ph > tlscroll.scrollLeft + tlscroll.clientWidth - 48) {
    tlscroll.scrollLeft = Math.max(0, ph - 48);
  }
}

function seek(t, user) {
  if (!DURATION) return;
  at = Math.max(0, Math.min(DURATION, t));
  head.style.left = (at * pxPerSec) + "px";
  tc.textContent = fmtTC(at);
  markActive();
  ensurePlayheadVisible();
  if (user && playing) forceSched = true;
  else if (user && actx) for (const tr of playTracks) if (tr.end > at && tr.start < at + 30) loadBuffer(tr);
  syncTracks(at);
  drawAt(at);
}

function tick(now) {
  if (!playing) return;
  const dt = lastTick ? (now - lastTick) / 1000 : 0;
  lastTick = now;
  // Playhead follows the AUDIO clock when lanes are scheduled — sample-
  // accurate sync by construction, no rAF-vs-audio drift. Falls back to
  // dt accumulation before the context exists / after a re-anchor gap.
  if (actx && actx.state === "running" && schedAnchorCtx >= 0) {
    at = schedAnchor + (actx.currentTime - schedAnchorCtx);
  } else at = at + dt * speed;
  if (at >= DURATION) {
    if (looping) { at = 0; syncTracks(0); }
    else { setPlaying(false); seek(DURATION); return; }
  } else {
    seek(at);
  }
  syncTracks(at);
  raf = requestAnimationFrame(tick);
}

function setPlaying(on) {
  playing = on;
  playBtn.innerHTML = on ? SVG_PAUSE : SVG_PLAY;
  lastTick = 0;
  if (on) forceSched = true;
  syncTracks(at);
  if (on) raf = requestAnimationFrame(tick);
  else cancelAnimationFrame(raf);
}

playBtn.addEventListener("click", () => {
  if (!DURATION) return;
  if (!playing && at >= DURATION) at = 0;
  setPlaying(!playing);
});
$("prevF").addEventListener("click", () => { setPlaying(false); seek(at - 1 / FPS); });
$("nextF").addEventListener("click", () => { setPlaying(false); seek(at + 1 / FPS); });
$("toStart").addEventListener("click", () => { setPlaying(false); seek(0); });
$("toEnd").addEventListener("click", () => { setPlaying(false); seek(DURATION); });
$("loop").addEventListener("click", (e) => {
  looping = !looping;
  e.currentTarget.classList.toggle("on", looping);
});
$("speedBtn").addEventListener("click", () => {
  const i = SPEED_CYCLE.indexOf(speed);
  speed = SPEED_CYCLE[(i + 1) % SPEED_CYCLE.length];
  speedBtn.textContent = speed + "\u00d7";
});
if (gotot) gotot.addEventListener("keydown", (e) => {
  if (e.key !== "Enter") return;
  const raw = (gotot.value || "").trim();
  let t = NaN;
  if (/^\\d+(\\.\\d+)?$/.test(raw)) t = Number(raw);
  else { const m = raw.match(/^(\\d+):(\\d+)(?::(\\d+(?:\\.\\d+)?))?$/); if (m) t = Number(m[1]) * 3600 + Number(m[2]) * 60 + (m[3] ? Number(m[3]) : 0); }
  if (isFinite(t)) { seek(Math.max(0, Math.min(DURATION || t, t))); gotot.value = ""; }
  gotot.blur();
});

addEventListener("keydown", (e) => {
  if (e.target && e.target.tagName === "INPUT") return;
  if (e.code === "Space") { e.preventDefault(); playBtn.click(); }
  else if (e.code === "ArrowLeft") { setPlaying(false); seek(at - (e.shiftKey ? 1 : 1 / FPS)); }
  else if (e.code === "ArrowRight") { setPlaying(false); seek(at + (e.shiftKey ? 1 : 1 / FPS)); }
  else if (e.code === "Home") { setPlaying(false); seek(0); }
  else if (e.code === "End") { setPlaying(false); seek(DURATION); }
  else if (e.code === "KeyL") { $("loop").click(); }
});

let dragging = false;
function scrubTo(e) {
  const r = tlinner.getBoundingClientRect();
  seek(((e.clientX - r.left) / r.width) * DURATION, true);
}
tlinner.addEventListener("pointerdown", (e) => {
  if (!DURATION) return;
  dragging = true;
  setPlaying(false);
  tlinner.setPointerCapture(e.pointerId);
  scrubTo(e);
});
tlinner.addEventListener("pointermove", (e) => { if (dragging) scrubTo(e); });
tlinner.addEventListener("pointerup", (e) => {
  dragging = false;
  try { tlinner.releasePointerCapture(e.pointerId); } catch {}
});

const WARN_ICON = '<svg width="11" height="11" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.5" aria-hidden="true" style="vertical-align:-1px;margin-right:4px"><path d="M8 1.5L15 13H1L8 1.5z"/><path d="M8 6v3.5"/><circle cx="8" cy="11.4" r="0.6" fill="currentColor"/></svg>';

// Poll the TTS job registry while any line is pending/rendering. Chips update
// in place (queued → rendering → done); when the background queue finishes
// the last line, reload once so the mix picks the new audio up.
let ttsPollTimer = null, ttsSawPending = false, ttsReloaded = false;
async function pollTtsStatus() {
  try {
    const d = await (await fetch("/api/tts-status")).json();
    if (!d.success || !d.total) return;
    const byKey = Object.fromEntries((d.jobs || []).map((j) => [j.key, j]));
    const ttsBtn = document.getElementById("ttsBtn");
    if (ttsBtn) {
      const remaining = d.total - d.done;
      ttsBtn.style.display = remaining > 0 ? "" : "none";
      ttsBtn.textContent = d.running ? "Stop TTS" : (d.done > 0 ? "Resume TTS" : "Synthesize TTS");
      ttsBtn.disabled = false;
    }
    let anyPending = false;
    document.querySelectorAll(".chip-pending").forEach((el) => {
      const job = byKey[el.dataset.ttsKey];
      if (!job) return;
      const span = el.querySelector("span");
      el.classList.toggle("is-rendering", job.state === "rendering");
      el.classList.toggle("is-error", job.state === "error");
      el.classList.toggle("is-done", job.state === "done");
      if (job.state === "rendering") {
        if (span) span.textContent = "synthesizing";
        el.title = "Synthesizing in background";
        anyPending = true;
      } else if (job.state === "error") {
        if (span) span.textContent = "failed";
        el.title = (job.error || "TTS failed") + " — click chip to retry";
        el.dataset.busy = "";
      } else if (job.state === "done") {
        // Drop the warning icon entirely once rendered — it only marks
        // not-yet-synthesized lines.
        if (el.querySelector("svg")) el.innerHTML = "<span></span>";
        const s2 = el.querySelector("span");
        if (s2) s2.textContent = el.dataset.label || s2.textContent;
        el.title = el.dataset.label || "";
      } else {
        if (span) span.textContent = "not synthesized";
        el.title = "Not synthesized yet — renders serially in background";
        anyPending = true;
      }
    });
    if (d.queued || d.rendering) {
      ttsSawPending = true;
      setStatus(d.running
        ? '<span class="live">TTS</span> synthesizing · ' + d.done + "/" + d.total + " lines ready"
        : '<span class="live">TTS</span> ' + d.done + "/" + d.total + " lines ready · press Synthesize TTS");
      // While the first build is still in flight the canvas is hidden behind
      // the hint — make the wait legible instead of a frozen "Loading…".
      const hintEl = document.getElementById("hint");
      if (hintEl && hintEl.style.display !== "none") {
        hintEl.textContent = "Loading the live composition. TTS rendering in background · " + d.done + "/" + d.total + " lines ready — preview opens with placeholders, audio joins when ready.";
      }
    } else if (ttsSawPending && !ttsReloaded && d.error === 0) {
      ttsReloaded = true;
      setStatus("TTS finished — reloading preview");
      setTimeout(() => location.reload(), 350);
      return;
    }
    if (!anyPending && !d.queued && !d.rendering) { clearInterval(ttsPollTimer); ttsPollTimer = null; }
    // A rendered line joins the mix on reload — but never yank the
    // page mid-playback; defer until paused (renderPending click path
    // reloads immediately, by explicit user action).
    const doneNow = (d.jobs || []).filter((j) => j.state === "done").map((j) => j.key).join(",");
    if (ttsSawPending && doneNow !== pollTtsStatus._seenDone && doneNow) {
      const firstDone = !pollTtsStatus._seenDone;
      // While playing, don't mark seen: the next poll after pause reloads,
      // so newly rendered lines actually join the mix instead of being
      // silently swallowed.
      if (!firstDone && !playing) {
        pollTtsStatus._seenDone = doneNow;
        setStatus("TTS line ready — reloading preview with audio");
        setTimeout(() => location.reload(), 300);
      } else if (firstDone) {
        pollTtsStatus._seenDone = doneNow;
      }
    }
  } catch {}
}
document.getElementById("ttsBtn")?.addEventListener("click", async () => {
  const btn = document.getElementById("ttsBtn");
  const stop = btn && btn.textContent.startsWith("Stop");
  btn.disabled = true;
  try {
    await fetch(stop ? "/api/tts-stop" : "/api/tts-start", { method: "POST" });
  } catch {}
  pollTtsStatus();
});

function startTtsPoll() {
  if (ttsPollTimer) return;
  pollTtsStatus();
  ttsPollTimer = setInterval(pollTtsStatus, 1500);
}

async function renderPending(pend, el) {
  if (el.dataset.busy) return;
  el.dataset.busy = "1";
  { const span = el.querySelector("span"); if (span) span.textContent = "rendering…"; else el.textContent = "rendering…"; }
  setStatus('<span class="live">Rendering TTS line</span>');
  try {
    const d = await (await fetch("/api/tts-render", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ key: pend.key }),
    })).json();
    if (!d.success) {
      el.textContent = "TTS failed";
      setStatus(d.error || "TTS render failed", true);
      return;
    }
    setStatus("TTS line rendered — reloading preview");
    setTimeout(() => location.reload(), 350);
  } catch (e) {
    el.textContent = "TTS failed";
    setStatus(String(e), true);
  }
}

// Real-editor lane packing: items that overlap in time stack onto
// additional sub-lanes below instead of covering each other. Capped at
// MAX_LANES: per-letter elements (letterControl) all overlap, and uncapped
// packing blew the timeline panel to dozens of lanes tall. Beyond the cap
// items share the lane that frees earliest (overdrawn, editor-overview only).
const MAX_LANES = 6;
function packLanes(items) {
  const laneEnds = [];
  const laneOf = new Map();
  const sorted = [...items].sort((a, b) => a.start - b.start || a.end - b.end);
  for (const it of sorted) {
    let lane = laneEnds.findIndex((end) => end <= it.start + 0.001);
    if (lane === -1) {
      if (laneEnds.length >= MAX_LANES) {
        lane = laneEnds.indexOf(Math.min(...laneEnds));
        laneEnds[lane] = Math.max(laneEnds[lane], it.end);
      } else { lane = laneEnds.length; laneEnds.push(it.end); }
    }
    else laneEnds[lane] = it.end;
    laneOf.set(it, lane);
  }
  return { laneOf, lanes: Math.max(1, laneEnds.length) };
}
const LANE_PITCH = 24;
function laneHeight(lanes) { return Math.max(28, lanes * LANE_PITCH + 8); }
function syncLaneHeights(rowEl, headEl, lanes) {
  const h = laneHeight(lanes) + "px";
  if (rowEl) rowEl.style.height = h;
  if (headEl) headEl.style.height = h;
}

function layoutTimeline() {
  const innerW = Math.max(320, Math.ceil(DURATION * pxPerSec));
  tlinner.style.width = innerW + "px";
  head.style.left = (at * pxPerSec) + "px";
  const ruler = $("ruler");
  ruler.innerHTML = "";
  const step = pxPerSec >= 90 ? 1 : pxPerSec >= 40 ? 2 : pxPerSec >= 18 ? 5 : 10;
  for (let t = 0; t <= DURATION + 0.001; t += step) {
    const tickEl = document.createElement("div");
    tickEl.className = "tick";
    tickEl.style.left = (t * pxPerSec) + "px";
    ruler.appendChild(tickEl);
    const lab = document.createElement("div");
    lab.className = "ticklab";
    lab.style.left = (t * pxPerSec) + "px";
    lab.textContent = fmtSec(t);
    ruler.appendChild(lab);
  }
  // Scene + asset boundary markers (deduped by time). Hover shows the id/label.
  const mkItems = [];
  for (const sc of SCENES) if (sc.duration && sc.duration > 0) mkItems.push({ t: sc.start, e: sc.start + sc.duration, label: sc.id });
  for (const w of CAPS) if (w.end > w.start) mkItems.push({ t: w.start, e: w.end, label: w.label });
  for (const g of GFX) if (g.end > g.start) mkItems.push({ t: g.start, e: g.end, label: g.label });
  for (const t of VOX) if (t.end > t.start) mkItems.push({ t: t.start, e: t.end, label: t.label });
  for (const t of SFXL) if (t.end > t.start) mkItems.push({ t: t.start, e: t.end, label: t.label });
  for (const p of PENDING) if (p.end > p.start) mkItems.push({ t: p.start, e: p.end, label: p.label || "TTS" });
  const mkSeen = new Set();
  for (const it of mkItems) {
    for (const t of [it.t, it.e]) {
      if (!isFinite(t) || t < 0 || t > DURATION || mkSeen.has(t)) continue;
      mkSeen.add(t);
      const d = document.createElement("div");
      d.className = "tlmarker";
      d.style.left = (t * pxPerSec) + "px";
      d.title = it.label || "marker";
      if (t === it.t && at >= it.t && at < it.e) d.classList.add("on");
      ruler.appendChild(d);
    }
  }
  const rowCap = $("rowCap"), rowGfx = $("rowGfx"), rowVid = $("rowVid"), rowTts = $("rowTts");
  const rowVox = $("rowVox"), rowSfx = $("rowSfx");
  rowCap.innerHTML = ""; rowGfx.innerHTML = ""; rowVid.innerHTML = "";
  if (rowTts) rowTts.innerHTML = "";
  if (rowVox) rowVox.innerHTML = "";
  if (rowSfx) rowSfx.innerHTML = "";
  const capPack = packLanes(CAPS);
  for (const w of CAPS) {
    const d = document.createElement("div");
    d.className = "chip chip-cap";
    d.style.left = (w.start * pxPerSec) + "px";
    d.style.top = (4 + capPack.laneOf.get(w) * LANE_PITCH) + "px";
    d.style.width = Math.max(18, (w.end - w.start) * pxPerSec) + "px";
    d.textContent = w.label;
    d.title = w.label;
    rowCap.appendChild(d);
  }
  syncLaneHeights(rowCap, $("theadCap"), capPack.lanes);
  // TTS lane: one block per pending/rendering TTS line, from the pending
  // registry only — caption words are never marked (not every caption is
  // a TTS line, and TTS state is line-level, not word-level).
  if (rowTts) {
    const ttsPack = packLanes(PENDING);
    for (const p of PENDING) {
      const d = document.createElement("div");
      d.className = "chip chip-pending";
      d.style.left = (p.start * pxPerSec) + "px";
      d.style.top = (4 + ttsPack.laneOf.get(p) * LANE_PITCH) + "px";
      d.style.width = Math.max(18, (p.end - p.start) * pxPerSec) + "px";
      d.dataset.ttsKey = p.key;
      const words = CAPS.filter((w) => w.start >= p.start && w.start < p.end).map((w) => w.label);
      d.dataset.label = words.join(" ") || "TTS line";
      if (p.rendered) {
        d.classList.add("is-done");
        d.innerHTML = '<span></span>';
        d.querySelector("span").textContent = d.dataset.label;
        d.title = d.dataset.label;
      } else {
        d.innerHTML = WARN_ICON + '<span>not synthesized</span>';
        d.title = "Not synthesized yet — renders serially in background";
      }
      rowTts.appendChild(d);
    }
    syncLaneHeights(rowTts, $("theadTts"), ttsPack.lanes);
  }
  const gfxPack = packLanes(GFX);
  for (const g of GFX) {
    const d = document.createElement("div");
    d.className = "chip chip-gfx";
    d.style.left = (g.start * pxPerSec) + "px";
    d.style.top = (4 + gfxPack.laneOf.get(g) * LANE_PITCH) + "px";
    d.style.width = Math.max(18, (g.end - g.start) * pxPerSec) + "px";
    d.textContent = g.label;
    d.title = g.label;
    rowGfx.appendChild(d);
  }
  syncLaneHeights(rowGfx, $("theadGfx"), gfxPack.lanes);
  // Voice + SFX lanes: one clip block per audio track (editor-style),
  // classified server-side in /api/live-comp audioTracks. Music beds stay
  // on the waveform lane above; these lanes show exactly which line/SFX
  // sits where, so a swapped take is visible as a changed block width.
  const drawAudioLane = (row, head, items, cls) => {
    if (!row) return;
    const pack = packLanes(items);
    for (const t of items) {
      const d = document.createElement("div");
      d.className = "chip " + cls;
      d.style.left = (t.start * pxPerSec) + "px";
      d.style.top = (4 + pack.laneOf.get(t) * LANE_PITCH) + "px";
      d.style.width = Math.max(18, (t.end - t.start) * pxPerSec) + "px";
      d.textContent = t.label;
      d.title = t.label + " · " + t.start.toFixed(2) + "s-" + t.end.toFixed(2) + "s";
      row.appendChild(d);
    }
    syncLaneHeights(row, head, pack.lanes);
  };
  drawAudioLane(rowVox, $("theadVox"), VOX, "chip-vox");
  drawAudioLane(rowSfx, $("theadSfx"), SFXL, "chip-sfx");
  // Music segment chips overlaid on the waveform row: one block per OST
  // segment (crossfade overlaps stack onto a second sub-lane).
  const rowMus = $("rowMus");
  if (rowMus) {
    rowMus.querySelectorAll(".chip-mus").forEach((el) => el.remove());
    const musPack = packLanes(MUSL);
    for (const t of MUSL) {
      const d = document.createElement("div");
      d.className = "chip chip-mus";
      d.style.left = (t.start * pxPerSec) + "px";
      d.style.top = (2 + musPack.laneOf.get(t) * 21) + "px";
      d.style.width = Math.max(18, (t.end - t.start) * pxPerSec) + "px";
      d.textContent = t.label;
      d.title = t.label + " · " + t.start.toFixed(1) + "s-" + t.end.toFixed(1) + "s";
      rowMus.appendChild(d);
    }
  }
  for (const s of SCENES) {
    const d = document.createElement("div");
    d.className = "vidblock";
    d.style.left = (s.start * pxPerSec) + "px";
    d.style.width = Math.max(10, s.duration * pxPerSec - 2) + "px";
    if (s.thumb) d.style.backgroundImage = "linear-gradient(rgba(10,14,22,.28), rgba(10,14,22,.05)), url(" + s.thumb + ")";
    const lab = document.createElement("span");
    lab.textContent = s.id;
    d.appendChild(lab);
    rowVid.appendChild(d);
  }
  drawWave();
}

function drawWave() {
  const cv = $("wave");
  if (!peaks) return;
  // Cap the bitmap: a long composition at high zoom would exceed canvas
  // size limits. The CSS stretches it to the row; peaks stay readable.
  const w = Math.min(16384, Math.max(2, Math.ceil(DURATION * pxPerSec)));
  cv.width = w; cv.height = 44;
  const g = cv.getContext("2d");
  g.fillStyle = "#3fae7c";
  const n = peaks.length;
  for (let x = 0; x < w; x += 2) {
    const p = peaks[Math.floor((x / w) * n)] || 0;
    const h = Math.max(2, p * 40);
    g.fillRect(x, (44 - h) / 2, 1.4, h);
  }
}

$("zoom").addEventListener("input", (e) => {
  pxPerSec = Number(e.target.value);
  // Timeline zoom persists across reloads/sessions (the playhead position
  // uses sessionStorage; zoom is a preference, so localStorage like it).
  try { localStorage.setItem("kino-live-zoom", String(pxPerSec)); } catch {}
  layoutTimeline();
  ensurePlayheadVisible();
  drawAt(at);
});

async function loadPeaks() {
  // Peaks come from the server (streamed off disk there). Downloading and
  // decodeAudioData-ing the whole mix here raced <audio> playback with a
  // second full download — on long mixes that starved/failed decode and
  // left the preview silent even though the mix itself was fine.
  try {
    const d = await (await fetch("/api/mix-peaks?buckets=2048")).json();
    if (Array.isArray(d.peaks) && d.peaks.length) peaks = Float32Array.from(d.peaks);
    else peaks = null;
  } catch { peaks = null; }
}

async function init() {
  busy = true;
  const t0 = performance.now();
  try {
    const res = await fetch("/api/live-comp", { cache: "no-store" });
    const d = await res.json();
    if (!d.success) return fail(d.error || "live composition failed to load");
    const norm = d.norm;
    W = norm.width; H = norm.height; DURATION = norm.duration; FPS = norm.fps || 30;
    SCENES = norm.scenes.map((s) => ({ id: s.id, start: s.startTime, duration: s.duration, thumb: null }));
    SECTIONS = (d.sections || []).map((s) => ({ name: s.name, at: +s.at || 0, scene: s.scene || null }));

    const fontAlias = new Map();
    const fontUrls = new Set();
    for (const s of norm.scenes) for (const el of s.elements) if (el.fontFile) fontUrls.add(el.fontFile);
    const loads = [];
    let fi = 0;
    for (const url of fontUrls) {
      const alias = "f" + (fi++);
      fontAlias.set(url, alias);
      loads.push((async () => {
        const f = new FontFace(alias, "url(" + url + ")");
        await f.load();
        document.fonts.add(f);
      })());
    }
    loads.push((async () => {
      const f = new FontFace("InterLive", "url(/api/font/default)");
      await f.load();
      document.fonts.add(f);
    })());
    // Fonts must never gate the first frame: draw immediately with the
    // fallback face, redraw once the real faces land. (A slow font URL
    // used to leave the page on "Loading the live composition." while
    // TTS synthesized in the background — preview looked broken.)
    Promise.all(loads).then(() => { try { drawAt(at); } catch {} });

    drawer = new FrameDraw(norm, {
      loadImage,
      loadVideoFrame,
      fontAliasFor: (file) => (!file ? "InterLive" : (fontAlias.get(file) ?? "sans-serif")),
      takumiSrcFor: (i) => d.takumi[String(i)],
    });

    PENDING = d.pendingTts || [];
    VOX = (d.audioTracks || []).filter((t) => t.kind === "voice");
    SFXL = (d.audioTracks || []).filter((t) => t.kind === "sfx");
    MUSL = (d.audioTracks || []).filter((t) => t.kind === "music");
    // Timeline data from the normalized composition.
    CAPS = []; GFX = [];
    norm.scenes.forEach((s, si) => {
      for (const el of s.elements) {
        const gStart = s.startTime + el.startAt;
        if (el.type === "text" && el.captionWords && el.captionWords.length) {
          for (const w of el.captionWords) {
            CAPS.push({ start: gStart + w.at, end: gStart + w.at + w.duration, label: w.word });
          }
        } else if (el.type === "text") {
          const gEnd = gStart + (el.duration !== undefined ? el.duration : Math.max(0.2, s.duration - el.startAt));
          GFX.push({ start: gStart, end: gEnd, label: String(el.content || "").split("\\n")[0].slice(0, 48) });
        }
      }
      const imgEl = s.elements.find((e) => e.type === "image");
      const bgImg = s.background && s.background.type === "image" ? s.background.src : null;
      if (SCENES[si]) SCENES[si].thumb = bgImg || (imgEl && imgEl.src) || null;
    });

    // Video scenes without an image/bg thumb: grab a frame for the top track.
    (async () => {
      let changed = false;
      for (let si = 0; si < norm.scenes.length; si++) {
        if (!SCENES[si] || SCENES[si].thumb) continue;
        const s = norm.scenes[si];
        const vidEl = s.elements.find((e) => e.type === "video");
        const src = (vidEl && vidEl.src) || (s.background && s.background.type === "video" ? s.background.src : null);
        if (!src) continue;
        try {
          const thumb = await new Promise((res) => {
            const v = document.createElement("video");
            v.muted = true; v.playsInline = true; v.preload = "metadata"; v.src = src;
            const fail = () => res(null);
            v.addEventListener("error", fail, { once: true });
            v.addEventListener("loadedmetadata", () => {
              v.currentTime = Math.min(0.6, (v.duration || 1) * 0.4);
            });
            v.addEventListener("seeked", () => {
              try {
                const c = document.createElement("canvas");
                c.width = 192; c.height = 108;
                c.getContext("2d").drawImage(v, 0, 0, 192, 108);
                res(c.toDataURL("image/jpeg", 0.7));
              } catch { res(null); }
            }, { once: true });
            setTimeout(fail, 8000);
          });
          if (thumb) { SCENES[si].thumb = thumb; changed = true; }
        } catch {}
      }
      if (changed) {
        layoutTimeline();
        document.querySelectorAll(".scenerow .thumb").forEach((el, i) => {
          if (SCENES[i] && SCENES[i].thumb) el.style.backgroundImage = "url(" + SCENES[i].thumb + ")";
        });
      }
    })();

    if (d.hasAudio) {
      // Per-lane playback (editor model) — no mix.wav playback. Peaks for
      // the timeline waveform still come from the cached mix endpoint.
      setupPlayTracks(d);
      syncTracks(at);
      loadPeaks().then(() => drawWave());
    }

    c.width = W; c.height = H;
    hint.style.display = "none";
    c.style.display = "block";
    fitpill.style.display = "inline-flex";
    applyCanvasSize();
    requestAnimationFrame(() => applyCanvasSize());
    dur.textContent = "/ " + fmtTC(DURATION);
    topmeta.textContent = W + "\\u00d7" + H + " \\u00b7 " + FPS + " fps";
    meta.innerHTML = "<b>" + W + "\\u00d7" + H + "</b> \\u00b7 " + FPS + " fps<br><b>" + fmtSec(DURATION) + "</b> \\u00b7 engine frames";
    $("sceneCount").textContent = SCENES.length + "";

    // Scene rail with thumbnails + search filter (+ section markers).
    railScenes.innerHTML = "";
    const sectionHeaders = [];
    sceneRows = SCENES.map((s) => {
      const sec = SECTIONS.find((x) => Math.abs(x.at - s.start) < 0.05 || x.scene === s.id);
      if (sec) {
        const h = document.createElement("div");
        h.className = "sectionmark";
        h.textContent = sec.name;
        railScenes.appendChild(h);
        sectionHeaders.push(h);
      }
      const b = document.createElement("button");
      b.className = "scenerow";
      const thumb = document.createElement("span");
      thumb.className = "thumb";
      if (s.thumb) thumb.style.backgroundImage = "url(" + s.thumb + ")";
      const nm = document.createElement("span");
      nm.className = "nm";
      nm.textContent = s.id;
      const du = document.createElement("span");
      du.className = "du";
      du.textContent = s.duration.toFixed(1) + "s";
      b.appendChild(thumb); b.appendChild(nm); b.appendChild(du);
      const cp = document.createElement("span");
      cp.className = "cpy";
      cp.textContent = "\u29C9";
      cp.title = "Copy scene id";
      cp.addEventListener("click", (e) => { e.stopPropagation(); try { navigator.clipboard.writeText(s.id); } catch {} cp.textContent = "\u2713"; setTimeout(() => { cp.textContent = "\u29C9"; }, 1200); });
      b.appendChild(cp);
      b.addEventListener("click", () => { setPlaying(false); seek(s.start); });
      railScenes.appendChild(b);
      return b;
    });
    $("sceneSearch").addEventListener("input", (e) => {
      const q = e.target.value.toLowerCase();
      SCENES.forEach((s, i) => {
        sceneRows[i].style.display = s.id.toLowerCase().includes(q) ? "" : "none";
      });
      sectionHeaders.forEach((h) => { h.style.display = q ? "none" : ""; });
    });

    const fitScale = Math.min(160, Math.max(6, Math.floor(tlscroll.clientWidth / Math.max(1, DURATION))));
    let savedZoom = NaN;
    try { savedZoom = Number(localStorage.getItem("kino-live-zoom")); } catch {}
    pxPerSec = savedZoom >= 6 && savedZoom <= 160 ? savedZoom : fitScale;
    $("zoom").value = String(pxPerSec);
    layoutTimeline();
    startTtsPoll();

    seek(0);
    // HMR reloads land back where you were scrubbing, not at zero.
    try {
      const savedAt = Number(sessionStorage.getItem("kino-live-at"));
      if (savedAt > 0 && savedAt < DURATION) seek(savedAt);
    } catch {}
    const wall = Math.round(performance.now() - t0);
    setStatus("Loaded in <span class='fig'>" + wall + " ms</span> \\u00b7 drawing live in the browser");
  } catch (e) {
    fail("Cannot load the live composition. " + (e && e.message ? e.message : String(e)));
  } finally {
    busy = false;
    if (pending) location.reload();
  }
}

// Export: a button at the top right of the header running the cached render
// at full size. render() reports no percent, so the bar along the top of the
// page is indeterminate and the button carries an elapsed timer; finishing
// swaps the button to a download link. The busy flag also holds off HMR reloads
// until the export settles.
const exportBtn = document.createElement("button");
exportBtn.className = "act primary";
exportBtn.textContent = "Export";
exportBtn.style.marginLeft = "12px";
exportBtn.title = "Render the full-size MP4 (cached segments are reused)";
document.querySelector("header").appendChild(exportBtn);
// TTS button sits immediately left of Export in the top bar.
document.querySelector("header").insertBefore(document.getElementById("ttsBtn"), exportBtn);
const exportBar = $("exportbar");
let exportTimer = 0, exportStartedAt = 0;
function exportStop(resetLabel) {
  clearInterval(exportTimer);
  busy = false;
  if (resetLabel) exportBtn.textContent = "Export";
}
exportBtn.addEventListener("click", async () => {
  if (!DURATION || exportBtn.disabled) return;
  busy = true;
  exportBtn.disabled = true;
  exportBar.style.display = "block";
  exportBar.classList.remove("done");
  exportStartedAt = Date.now();
  exportBtn.textContent = "Exporting… 0s";
  exportTimer = setInterval(() => {
    exportBtn.textContent = "Exporting… " + Math.round((Date.now() - exportStartedAt) / 1000) + "s";
  }, 250);
  setStatus('<span class="live">Exporting</span>');
  try {
    const d = await (await fetch("/api/render?full=1", { method: "POST" })).json();
    if (!d.success) {
      exportStop(true);
      exportBar.style.display = "none";
      setStatus(d.error || "export failed", true);
      return;
    }
    exportBar.classList.add("done");
    const wall = Math.round((Date.now() - exportStartedAt) / 1000);
    setStatus("Exported in <span class='fig'>" + wall + "s</span> · reused <span class='fig'>" + d.reused + "</span> · rendered <span class='fig'>" + d.rendered + "</span>");
    exportStop(false);
    exportBtn.textContent = "Download MP4";
    exportBtn.disabled = false;
    exportBtn.onclick = () => { location.href = d.url; };
    setTimeout(() => { exportBar.style.display = "none"; }, 900);
  } catch (e) {
    exportStop(true);
    exportBar.style.display = "none";
    setStatus(String(e), true);
  }
});

// Keep the playhead across HMR reloads: save on unload, restore after init.
addEventListener("beforeunload", () => {
  try { sessionStorage.setItem("kino-live-at", String(at)); } catch {}
});

startTtsPoll();
init();`,
    reload,
  });
}

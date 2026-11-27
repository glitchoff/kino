import type { KinoTransitionType } from "../types/index.js";
import type { NormalizedScene } from "../types/index.js";

export function mapTransitionType(type: KinoTransitionType | string): string {
  switch (type) {
    case "fade":       return "fade";
    case "slideLeft":  return "slideleft";
    case "slideRight": return "slideright";
    case "slideUp":    return "slideup";
    case "slideDown":  return "slidedown";
    case "wipeLeft":   return "wipeleft";
    case "wipeRight":  return "wiperight";
    case "wipeUp":     return "wipeup";
    case "wipeDown":   return "wipedown";
    case "zoomIn":     return "zoomin";
    case "zoomOut":    return "rectcrop";
    default:           return "fade";
  }
}

export function buildTransitionPipeline(
  filterComplex: string[],
  scenes: NormalizedScene[],
  sceneCompPads: string[],
  fps: number
): string {
  if (scenes.length === 1) {
    return sceneCompPads[0];
  }

  const hasTransitions = scenes.some((s, idx) => idx > 0 && s.transition);

  if (!hasTransitions) {
    const concatInputs = sceneCompPads
      .map((p) => (p.startsWith("[") ? p : `[${p}]`))
      .join("");
    const outPad = "[bg_concat]";
    filterComplex.push(`${concatInputs}concat=n=${scenes.length}:v=1:a=0${outPad}`);
    return outPad;
  }

  let currentTransPad = sceneCompPads[0].startsWith("[") ? sceneCompPads[0] : `[${sceneCompPads[0]}]`;
  for (let i = 1; i < scenes.length; i++) {
    const scene = scenes[i];
    const nextScenePad = sceneCompPads[i].startsWith("[") ? sceneCompPads[i] : `[${sceneCompPads[i]}]`;
    const outPad = `[v_trans_${i}]`;

    if (scene.transition) {
      const xfadeType = mapTransitionType(scene.transition.type);
      const dur = scene.transition.duration;
      // `"after"`: the scenes do not overlap. The previous scene plays out in
      // full and the transition runs over its tail, so the blend starts one
      // transition-length before this scene's start.
      //
      // That offset is only reachable if the previous pad really is long enough.
      // `tpad` freezes whole frames, so a 1s scene held for 0.3s at 10fps comes
      // out 1.2s, not 1.3s — starting at 1.0 would run the blend past the end of
      // the input and xfade would stop early, silently shortening the video.
      // Clamp to the last frame the input actually has.
      const prevDur = scenes[i - 1].duration;
      const wanted = scene.startTime - dur;
      const offset = scene.align === "after" ? Math.max(0, Math.min(wanted, prevDur)) : scene.startTime;
      filterComplex.push(
        `${currentTransPad}${nextScenePad}xfade=transition=${xfadeType}:duration=${dur}:offset=${offset}${outPad}`
      );
    } else {
      const minFrameDur = (1 / fps).toFixed(4);
      filterComplex.push(
        `${currentTransPad}${nextScenePad}xfade=transition=fade:duration=${minFrameDur}:offset=${scene.startTime}${outPad}`
      );
    }
    currentTransPad = outPad;
  }

  return currentTransPad;
}

// Background
export type {
  ColorBackground,
  ImageBackground,
  GradientBackground,
  VideoBackground,
  BackgroundConfig,
  BackgroundInput,
} from "./background.js";

// Audio
export type { AudioTrack, IsolateConfig, IsolateStem } from "./audio.js";

// Animation
export type { Easing, AnimationValue, ElementAnimation } from "./animation.js";

// Elements
export type {
  ColorAdjust,
  CurvePoints,
  CurveSet,
  BlendMode,
  ElementMask,
  RemoveBgConfig,
  RemoveBgDevice,
  RemoveBgEngine,
  RemoveBgOption,
  BaseElement,
  TextElement,
  WordAnimSpec,
  FontGradient,
  WordAnimInput,
  MediaFit,
  ObjectFit,
  ImageElement,
  HtmlElement,
  VideoElement,
  ElementInput,
  TextOverlay,
  ChromaKeyConfig,
  KinoTransitionType,
  LayerTransitionDirection,
  LayerTransitionEnd,
  LayerTransition,
  ElementTransitionInput,
  LayerHandover,
} from "./elements.js";

// Templates
export type { TemplateProps, KinoTemplate } from "./template.js";

// Composition
export type {
  KinoTransition,
  KinoScene,
  KinoComposition,
  NarrationFit,
  SceneDuration,
  SceneAlignment,
} from "./composition.js";

// Normalized
export type {
  NormalizedScene,
  NormalizedComposition,
  NormalizedElement,
  NormalizedTextElement,
  NormalizedImageElement,
  NormalizedHtmlElement,
  NormalizedShapeElement,
  NormalizedVideoElement,
  NormalizedAudioTrack,
  NormalizedAnimationValue,
  NormalizedElementAnimation,
  NormalizedTransition,
} from "./normalized.js";

// Render
export type { VideoEncoder, RenderOptions, CompileResult } from "./render.js";
export { PREVIEW_DEFAULT_HEIGHT, resolvePreviewHeight } from "./render.js";

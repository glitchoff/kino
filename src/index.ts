// ── Render pipeline ──────────────────────────────────────────────────────────
// The core loop: build a composition, render it, preview it live.
export { render, compile, exportComposition } from "./pipeline/index.js";
// ── Folder compositions ──────────────────────────────────────────────────────
// A composition may be a folder (index.ts + assets/ clips/ tts/ renders/
// cache/); assets/clips/ttsMedia auto-scan the project root. See project.ts.
export {
  COMPOSITION_DIRS,
  COMPOSITION_ENTRY_CANDIDATES,
  COMPOSITION_SUBDIRS,
  assets,
  clips,
  ttsMedia,
  assertGitRepo,
  compositionPaths,
  gitIn,
  importMedia,
  initCompositionFolder,
  listCompositionFolder,
  mediaGroupFor,
  mediaVarName,
  projectRoot,
  registryVarFor,
  registerProject,
  resolveCompositionInput,
  scanMediaGroup,
  versionList,
  versionRestore,
  versionSave,
} from "./pipeline/project.js";
export type {
  CompositionDirKey,
  CompositionSettings,
  ImportMediaOptions,
  ImportedMedia,
  InitCompositionFolderOptions,
  InitCompositionFolderResult,
  ResolvedCompositionInput,
} from "./pipeline/project.js";
export { serve } from "./pipeline/serve.js";
export type { ServeOptions, ServeHandle } from "./pipeline/serve.js";
export { renderAudio, renderTts } from "./pipeline/render-audio.js";
export type {
  RenderAudioOptions,
  RenderAudioResult,
  RenderTtsLine,
  RenderTtsResult,
} from "./pipeline/render-audio.js";
export { ffmpeg, buildFfmpegArgs } from "./pipeline/ffmpeg.js";
export type { FfmpegOptions, FfmpegResult } from "./pipeline/ffmpeg.js";
export { applyPasses } from "./pipeline/apply-passes.js";
export type { ApplyPassesOptions, ApplyPassesResult } from "./pipeline/apply-passes.js";
export { describePass, parseLoudnormJson } from "./pipeline/passes.js";
export type {
  Pass,
  LoudnormPass,
  AudioFilterPass,
  RawPass,
  LoudnessMeasurement,
} from "./pipeline/passes.js";
// ── Encoder & fonts ──────────────────────────────────────────────────────────
export { getFFmpegBinaryPath } from "./encoder/probe.js";
export { listBundledFonts, resolveBundledFont } from "./fonts.js";
export { removeBackground, normalizeRemoveBg, normalizeRemoveBgConfig, bgExecutionProviders, BG_ENGINES } from "./pipeline/remove-bg.js";
export type { NormalizedRemoveBgConfig } from "./pipeline/remove-bg.js";
export type { BgEngineSpec, RemoveBgResult } from "./pipeline/remove-bg.js";
export { Preview, previewFrames } from "./pipeline/preview.js";
export type { PreviewOptions, PreviewFrame } from "./pipeline/preview.js";
export { inspect } from "./inspect/index.js";
export type {
  InspectReport,
  InspectOptions,
  InspectedScene,
  InspectedElement,
  InspectIssue,
  IssueSeverity,
  Box,
} from "./inspect/index.js";
// ── CLI plumbing (used by the `kino` CLI; also handy in custom drivers) ─────
export { renderFromArgv } from "./render-from-argv.js";
export type { RenderFromArgvOptions } from "./render-from-argv.js";
export { parseRenderArgs, RENDER_FLAGS } from "./cli-args.js";
export type { ParsedArgs } from "./cli-args.js";
export { selectScene } from "./normalize/composition.js";

// ── Narration / TTS voices ───────────────────────────────────────────────────
export {
  tts,
  voice,
  isVoice,
  isTtsSpec,
  wavDuration,
  resolveVoice,
  ensureVoice,
  isPiperAvailable,
  synthesizeToWav,
  defaultVoiceDir,
  defaultTtsCacheDir,
  describeVoices,
  KNOWN_VOICES,
  DEFAULT_VOICE,
} from "./tts/piper.js";
export { customCacheKey } from "./tts/piper.js";
export type { TtsSpec, TtsOptions, VoiceSpec, Voice, CustomSynthesize, CustomSynthContext } from "./tts/piper.js";
export { serveShowcase } from "./tts/showcase.js";
export type { ShowcaseEngine, ShowcaseOptions } from "./tts/showcase.js";
export { buildCommandArgs, quoteArg, commandCacheKey } from "./tts/command.js";
export type { CommandContext, CommandEngineOptions } from "./tts/command.js";
export {
  closeTtsServers,
  ensureTtsServer,
  synthesizeWithServer,
  serverCacheKey,
  TTS_READY_LINE,
  TTS_DONE_LINE,
  TTS_ERROR_PREFIX,
} from "./tts/server.js";
export type { ServerEngineOptions } from "./tts/server.js";
// ── Composition builder ──────────────────────────────────────────────────────
// Everything you author with: composition scenes, elements, animation helpers.
export {
  composition,
  defineComposition,
  merge,
  scene,
  type SceneProps,
  type ElementPart,
  type MergeInput,
  toComposition,
  text,
  image,
  video,
  html,
  takumi,
  shape,
  rect,
  ellipse,
  line,
  animate,
  fadeIn,
  fadeOut,
  slideIn,
  popIn,
  stagger,
  withDefaults,
  withOptions,
  preset,
  elements,
  repeat,
  variants,
  shift,
  textBehind,
  textBehindElements,
  CompositionBuilder,
  SceneBuilder,
} from "./builder/index.js";
export type {
  CompositionOptions,
  SceneOptions,
  SceneInput,
  ElementOptions,
  TextOptions,
  MediaOptions,
  VideoOptions,
  PopInOptions,
  TextBehindOptions,
  TextBehindRenderOptions,
  HtmlOptions,
  ShapeOptions,
  AnimateOptions,
  StaggerOptions,
  StaggerChannel,
  Position,
} from "./builder/index.js";
// ── Captions ─────────────────────────────────────────────────────────────────
export {
  captions,
  captionsAsync,
  captionElements,
  captionImages,
  timeWords,
  evenTimings,
  groupWords,
  buildCaptionLines,
  splitWords,
  cleanWord,
  isAlignmentAvailable,
  warmAlignmentModel,
  installAligner,
  alignerInstallDir,
  defaultCaptionCacheDir,
} from "./captions/index.js";
export { toSrt, exportSrt, srtTimestamp } from "./captions/srt.js";
export { resolveGpuCap, bundledGpuCapPath, gpuCapPlatform } from "./captions/gpu.js";
export {
  CAPTION_PRESETS,
  BILLBOARD_TEXT_TEMPLATE,
  HOOK_WORD_TEMPLATE,
  SHOUT_WORD_TEMPLATE,
  BOLD_BLOCK_TEMPLATE,
  SOFT_LINE_TEMPLATE,
  TITLE_CARD_TEMPLATE,
  ELASTIC_WORD_TEMPLATE,
  BILLBOARD_SERIF_TEMPLATE,
  PILL_CAPTION_TEMPLATE,
  EYEBROW_TEMPLATE,
  BILLBOARD_SCRIPT_TEMPLATE,
  TEXT_TEMPLATES,
  isCaptionPresetName,
  resolveCaptionPreset,
  bundledAsset,
} from "./captions/presets.js";
export { bouncyLetters } from "./captions/bouncy.js";
export type { BouncyLettersOptions } from "./captions/bouncy.js";
export { letterControl } from "./captions/letter-control.js";
export type { LetterControlOptions, LetterOrder } from "./captions/letter-control.js";
export type {
  CaptionPreset,
  CaptionPresetName,
} from "./captions/presets.js";
export type {
  CaptionOptions,
  CaptionImageOptions,
  CaptionStyle,
  CaptionRender,
  CaptionTiming,
  CaptionLine,
  WordTiming,
} from "./captions/index.js";
// ── Internals, exported for tooling & tests ──────────────────────────────────
// normalize/measure/validate operate on authored compositions; they are stable
// enough for editor tooling but the builder + render() path above is the
// supported authoring API.
export {
  normalizeComposition,
  normalizeBackground,
  normalizeElement,
  resolveSceneDuration,
  NARRATION_PAD,
  estimateTextWidth,
  wrapText,
} from "./normalize/index.js";
export {
  measureText,
  measureTexts,
  measureSpace,
  defaultFontFile,
} from "./measure/index.js";
export type {
  MeasureTextOptions,
  TextMeasurement,
  MeasureSource,
} from "./measure/index.js";
export { validateComposition, KinoValidationError } from "./validate/index.js";
export type { ValidationIssue } from "./validate/index.js";
export type {
  KinoComposition,
  NormalizedComposition,
  RenderOptions,
  CompileResult,
  TextElement,
  WordAnimSpec,
  FontGradient,
  WordAnimInput,
  ImageElement,
  HtmlElement,
  VideoElement,
  AudioTrack,
  BackgroundInput,
  BackgroundConfig,
  ElementInput,
  KinoScene,
  SceneDuration,
  NarrationFit,
  Easing,
  AnimationValue,
  ElementAnimation,
  MediaFit,
  ObjectFit,
} from "./types/index.js";

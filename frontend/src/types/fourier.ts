export type ThemePreference = 'auto' | 'light' | 'dark';
export type ResolvedTheme = 'light' | 'dark';

export type BgMode = 'auto' | 'remove' | 'remove_holes' | 'keep';
export type RenderMode = 'tiktok_exact' | 'photo_exact' | 'vectors_only' | 'silhouette_only';
export type TraceMode = 'single' | 'multi';
export type BridgeStyle = 'hidden' | 'faint' | 'solid';
export type RevealMode = 'progressive' | 'simultaneous';
export type CanvasBgMode = string; // '#000000' | '#0b0e14' | '#f4f6fa' | '#ffffff' | '#rrggbb'
export type StageTab = 'simulation' | 'mask' | 'original' | 'waves';
export type WaveSignalType = 'square' | 'sawtooth' | 'triangle' | 'pulse' | 'rectified' | 'image_signal';
export type WaveLayoutMode = 'grid_iterations' | 'harmonic_cascade';
export type VideoFormat = 'mp4' | 'mov' | 'webm';
export type CanvasAspect = '9:16' | '16:9' | '1:1';
export type SoundPreset = 'tiktok_crystal' | 'soft_harmonic' | 'digital_pulse';

export interface Point2D {
  x: number;
  y: number;
}

export interface CustomBgSeed {
  nx: number;
  ny: number;
  rgb: [number, number, number];
}

export interface VertexMeta {
  kind: number;
  localLum: number;
  fgMeanLum: number;
  bgFrac: number;
  imgColor: string;
}

export interface FilledShape {
  id: number;
  area: number;
  outerArea: number;
  depth: number;
  fillColor: string;
  rgb: [number, number, number];
  samplePts: Point2D[];
  outerLoop: Point2D[];
  outerMeta: VertexMeta[];
  holes: Point2D[][];
  holesMeta: VertexMeta[][];
}

export interface PolylineSegment {
  pts: Point2D[];
  kind: number;
  imgColor: string;
  localLum: number;
  fgMeanLum: number;
  bgFrac: number;
}

export interface ShapeDataResult {
  filledShapes: FilledShape[];
  shapeGrid: Int32Array;
  shapeBoundaryMask: Uint8Array;
}

export interface ExtractionResult {
  pw: number;
  ph: number;
  posterImageData: ImageData;
  posterCanvas: HTMLCanvasElement;
  filledShapes: FilledShape[];
  polylines: PolylineSegment[];
  maskSource: 'heuristic';
}

export interface EpicycleTerm {
  k: number;
  freq: number;
  re: number;
  im: number;
  amp: number;
  phase: number;
}

export interface RawPathPoint {
  x: number;
  y: number;
  penDown: boolean;
  isBridge: boolean;
  color: string;
  segMeta: VertexMeta | null;
  shapeLoopId: number;
}

export interface ExactPointSample {
  x: number;
  y: number;
  penDown: boolean;
  isBridge: boolean;
  color: string;
  segMeta: VertexMeta | null;
  shapeLoopId: number;
}

export interface ArmSnapshot {
  epicycles: EpicycleTerm[];
  exactPoints: ExactPointSample[];
  tipColor: string;
}

export interface StageHoleRange {
  start: number;
  end: number;
  fallback: Point2D[];
}

export interface StageVectorShape {
  id: number;
  armIndex: number;
  fillColor: string;
  depth: number;
  area: number;
  outerStart: number;
  outerEnd: number;
  holeRanges: StageHoleRange[];
  fallbackOuter: Point2D[];
  closeStep: number;
  closeProg: number;
}

export interface FourierStage {
  stageIndex: number;
  stageCount: number;
  steps: number;
  acCount: number;
  totalAcSum: number;
  energyPct: number;
  similarityPct?: number;
  label: string;
  isFinal: boolean;
  baseDrawSec: number;
  pauseSec: number;
  startProg: number;
  drawEndProg: number;
  endProg: number;
  arms: ArmSnapshot[];
  vectorShapes: StageVectorShape[];
}

export interface SpectrumStats {
  amps: Float64Array;
  cumFrac: Float64Array;
  capturedPct: number;
}

export interface BuiltFourierPipeline {
  stages: FourierStage[];
  finalArms: ArmSnapshot[];
  spectrumStats: SpectrumStats | null;
  cycleSteps: number;
  computeSource: 'c_native' | 'js_fallback';
  computeMs: number;
  tspReductionPct: number;
}

export interface LoadedImageSource {
  canvas: HTMLCanvasElement;
  name: string;
  width: number;
  height: number;
  originType: 'file' | 'url' | 'clipboard' | 'parametric';
  sourceUrl?: string;
}

export interface StudioConfig {
  bgMode: BgMode;
  bgTol: number;
  renderMode: RenderMode;
  strokeColorPref: string; // 'auto' | 'none' | 'white' | 'cyan' | 'coral' | 'image' | '#rrggbb'
  strokeCustomHex: string;
  canvasBg: CanvasBgMode;
  canvasBgPref: string; // 'auto' | 'custom' | '#000000' | '#0b0e14' | '#0f172a' | ...
  canvasBgCustomHex: string;
  traceMode: TraceMode;
  bridgeStyle: BridgeStyle;
  revealMode: RevealMode;
  smoothLevel: number; // 0..100
  edgeDetail: number; // 10..100
  maxArms: number; // 2..48
  harmonicsPct: number; // 1..100
  strokeWidth: number; // 6..60 (x0.1px)
  fillAlpha: number; // 0..100 (%)
  circleAlpha: number; // 0..100 (%)
  speed: number; // 3..40 (x0.1)
  soundEnabled: boolean;
  soundPreset: SoundPreset;
  soundVol: number; // 0..100
  showFormula: boolean;
  showRefGhost: boolean;
  topText: string;
  watermark: string;
  loopPlayback: boolean;
  waveSignal: WaveSignalType;
  waveLayout: WaveLayoutMode;
  waveMaxHarmonics: number;
  waveAutoIterate: boolean;
  waveShowComponents: boolean;
}

export interface BackendHealth {
  available: boolean;
  checking: boolean;
  mode: 'hybrid' | 'browser_only';
  version: string;
  cNativeLoaded: boolean;
  cNativeLib: string;
  error?: string;
}

export interface UrlFetchResponse {
  resolvedUrl: string;
  mimeType: string;
  dataUrl: string;
  filename: string;
  byteLength: number;
}

export interface TspTaskPayload {
  starts: number[][];
  ends: number[][];
  maxPasses?: number;
}

export interface TspTaskResult {
  order: number[];
  reverse: boolean[];
  rawDist: number;
  optDist: number;
  elapsedMs: number;
}

export interface FftTaskPayload {
  points: number[][];
  keepRatio?: number;
}

export interface FftTaskResult {
  epicycles: { k: number; re: number; im: number; amp: number; phase: number }[];
  totalEnergy: number;
  keptEnergy: number;
  elapsedMs: number;
}

export interface BatchComputeResponse {
  tspResults: TspTaskResult[];
  fftResults: FftTaskResult[];
  totalTspMs: number;
  totalFftMs: number;
}

export interface StudioStatusSnapshot {
  hasImage: boolean;
  isParametricSource: boolean;
  imageName: string;
  imageDims: string;
  sourceThumbUrl: string;
  readyToGenerate: boolean;
  hasGenerated: boolean;
  hasExportedCurrent: boolean;
  needsRegenerate: boolean;
  isGenerating: boolean;
  loadingMessage: string;
  isPlaying: boolean;
  isWavePlaying: boolean;
  progress: number;
  canvasAspect: CanvasAspect;
  activeViewTab: StageTab;
  compareOriginal: boolean;
  pickedSeedsCount: number;
  parsevalEnergyPct: number;
  spectrumStats: SpectrumStats | null;
  highlightAcCount: number;
  computeSource: 'c_native' | 'js_fallback';
  maskSource: 'heuristic';
  computeMs: number;
  statsInfo: string;
  previewSummaryMeta: string;
  isRecording: boolean;
  recordText: string;
  urlFeedback: string;
  urlFeedbackError: boolean;
  backendHealth: BackendHealth;
}

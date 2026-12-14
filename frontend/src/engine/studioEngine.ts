import type {
  ArmSnapshot,
  BackendHealth,
  CanvasAspect,
  CustomBgSeed,
  ExtractionResult,
  FourierStage,
  LoadedImageSource,
  SpectrumStats,
  StageTab,
  StudioConfig,
  StudioStatusSnapshot,
  VideoFormat,
} from '../types/fourier';
import { probeBackendHealth } from './apiBridge';
import { analyzeFourierAudioScore, LiveFourierAudioController, type FourierAudioScore } from './audioSynth';
import {
  computeFourierStagesAndSpectrumHybrid,
  computeStageTopPad,
  resolveSegmentStrokeColor,
} from './fourierMath';
import {
  buildParametricPiCanvas,
  loadImageFromClipboardBlob,
  loadImageFromFile,
  loadImageFromRemoteUrl,
} from './imageLoader';
import {
  applyBilateralSmoothingFast,
  createUniversalColorLayer,
  extractForegroundMaskAlgorithmic,
} from './maskAndColor';
import {
  advanceCursorToTimeline,
  drawPosterLayerTo,
  getTotalAnimDurationSec,
  renderCompositeFrame,
  renderSourcePreviewTab,
  resolveTimelineAt,
  type MaskViewLayout,
  type StageLayout,
  type TimelineCursor,
} from './renderer2d';
import { buildVectorShapesFromRegions, extractUniversalPolylines } from './vectorExtract';
import { exportFourierVideoOffline, triggerBlobDownload } from './videoExport';
import { renderFourierWavesFrame } from './waveRenderer';

export type SnapshotListener = (snapshot: StudioStatusSnapshot) => void;
export type ProgressUiListener = (progress01: number) => void;

const DEFAULT_LOGICAL_W = 1080;
const DEFAULT_LOGICAL_H = 1920;

export class FourierStudioEngine {
  private liveCanvas: HTMLCanvasElement | null = null;
  private liveCtx: CanvasRenderingContext2D | null = null;
  private hostEl: HTMLElement | null = null;
  private resizeObserver: ResizeObserver | null = null;

  private sharpCanvas = document.createElement('canvas');
  private sharpCtx = this.sharpCanvas.getContext('2d')!;
  private linesCanvas = document.createElement('canvas');
  private linesCtx = this.linesCanvas.getContext('2d')!;
  private revealCanvas = document.createElement('canvas');
  private revealCtx = this.revealCanvas.getContext('2d')!;
  private compCanvas = document.createElement('canvas');
  private compCtx = this.compCanvas.getContext('2d')!;

  private logicalWidth = DEFAULT_LOGICAL_W;
  private logicalHeight = DEFAULT_LOGICAL_H;
  private previewScale = 0.5;
  private currentAspect: CanvasAspect = '9:16';

  private config: StudioConfig;
  private listeners = new Set<SnapshotListener>();
  private progressListeners = new Set<ProgressUiListener>();

  private backendHealth: BackendHealth = {
    available: false,
    checking: true,
    mode: 'browser_only',
    version: '3.0.0',
    cNativeLoaded: false,
    cNativeLib: '',
  };

  private source: LoadedImageSource | null = null;
  private sourceThumbUrl = '';
  private customBgSeeds: CustomBgSeed[] = [];
  private cachedExtraction: ExtractionResult | null = null;
  private lastImgSignature = '';
  private extractSeq = 0;
  private generateSeq = 0;
  private loadSeq = 0;

  private timelineStages: FourierStage[] = [];
  private finalArms: ArmSnapshot[] = [];
  private spectrumStats: SpectrumStats | null = null;
  private highlightAcCount = -1;
  private audioScore: FourierAudioScore | null = null;
  private liveAudio = new LiveFourierAudioController();
  private lastLayout: StageLayout | null = null;
  private lastMaskViewLayout: MaskViewLayout | null = null;

  private activeViewTab: StageTab = 'mask';
  private compareOriginal = false;
  private hasGenerated = false;
  private hasExportedCurrent = false;
  private needsRegenerate = true;
  private isGenerating = false;
  private loadingMessage = 'Vectorizando y calculando FFT 2D...';
  private isPlaying = false;
  private loopHoldRemainingSec = 0;
  private isWavePlaying = true;
  private wavePhaseRad = 0;
  private waveElapsedSec = 0;
  private animProgress = 0;
  private liveCursor: TimelineCursor = { stageIndex: -1, stepIndex: -1 };
  private rafId = 0;
  private lastFrameTime = performance.now();

  private computeSource: 'c_native' | 'js_fallback' = 'js_fallback';
  private maskSource: 'heuristic' = 'heuristic';
  private computeMs = 0;
  private parsevalEnergyPct = 0;
  private statsInfo = 'Esperando imagen';
  private previewSummaryMeta = 'Vista previa interactiva en el lienzo principal al cargar imagen.';

  private isRecording = false;
  private abortExportRequested = false;
  private recordText = 'Generar MP4';
  private urlFeedback = '';
  private urlFeedbackError = false;
  private fallbackMediaRecorder: MediaRecorder | null = null;
  private recordedChunks: Blob[] = [];

  constructor(initialConfig: StudioConfig) {
    this.config = { ...initialConfig };
    this.initBackendProbe();
  }

  private async initBackendProbe(): Promise<void> {
    const health = await probeBackendHealth();
    this.backendHealth = health;
    this.emitSnapshot();
  }

  subscribe(fn: SnapshotListener): () => void {
    this.listeners.add(fn);
    fn(this.getSnapshot());
    return () => this.listeners.delete(fn);
  }

  subscribeProgress(fn: ProgressUiListener): () => void {
    this.progressListeners.add(fn);
    fn(this.animProgress);
    return () => this.progressListeners.delete(fn);
  }

  private emitSnapshot(): void {
    const snap = this.getSnapshot();
    this.listeners.forEach((fn) => fn(snap));
  }

  private emitProgress(): void {
    this.progressListeners.forEach((fn) => fn(this.animProgress));
  }

  getConfig(): StudioConfig {
    return { ...this.config };
  }

  getSnapshot(): StudioStatusSnapshot {
    return {
      hasImage: Boolean(this.source),
      isParametricSource: Boolean(this.source && this.source.originType === 'parametric'),
      imageName: this.source ? this.source.name : 'Sin imagen',
      imageDims: this.source ? `${this.source.width}×${this.source.height}` : '',
      sourceThumbUrl: this.sourceThumbUrl,
      readyToGenerate: Boolean(this.source && !this.hasGenerated),
      hasGenerated: this.hasGenerated,
      hasExportedCurrent: this.hasExportedCurrent,
      needsRegenerate: this.needsRegenerate,
      isGenerating: this.isGenerating,
      loadingMessage: this.loadingMessage,
      isPlaying: this.isPlaying,
      isWavePlaying: this.isWavePlaying,
      progress: this.animProgress,
      canvasAspect: this.currentAspect,
      activeViewTab: this.activeViewTab,
      compareOriginal: this.compareOriginal,
      pickedSeedsCount: this.customBgSeeds.length,
      parsevalEnergyPct: this.parsevalEnergyPct,
      spectrumStats: this.spectrumStats,
      highlightAcCount: this.highlightAcCount,
      computeSource: this.computeSource,
      maskSource: this.maskSource,
      computeMs: this.computeMs,
      statsInfo: this.statsInfo,
      previewSummaryMeta: this.previewSummaryMeta,
      isRecording: this.isRecording,
      recordText: this.recordText,
      urlFeedback: this.urlFeedback,
      urlFeedbackError: this.urlFeedbackError,
      backendHealth: this.backendHealth,
    };
  }

  mountCanvas(canvas: HTMLCanvasElement | null, hostEl: HTMLElement | null): void {
    this.liveCanvas = canvas;
    this.liveCtx = canvas ? canvas.getContext('2d') : null;
    this.hostEl = hostEl;

    if (this.resizeObserver) {
      this.resizeObserver.disconnect();
      this.resizeObserver = null;
    }

    if (canvas && hostEl && typeof ResizeObserver !== 'undefined') {
      this.resizeObserver = new ResizeObserver(() => {
        if (!this.isRecording) this.syncLiveCanvasDimensions(true);
      });
      this.resizeObserver.observe(hostEl);
    }

    this.syncLiveCanvasDimensions(this.hasGenerated);
    this.renderCurrentFrameImmediate();
    if (canvas) {
      this.startLoop();
    }
  }

  /** Pauses RAF/audio and detaches canvas when switching away without losing loaded session. */
  suspend(): void {
    this.isPlaying = false;
    this.isWavePlaying = false;
    this.liveAudio.silence();
    if (this.rafId) {
      cancelAnimationFrame(this.rafId);
      this.rafId = 0;
    }
    if (this.resizeObserver) {
      this.resizeObserver.disconnect();
      this.resizeObserver = null;
    }
    this.liveCanvas = null;
    this.liveCtx = null;
    this.hostEl = null;
    this.emitSnapshot();
  }

  exportCurrentImageCanvas(): { canvas: HTMLCanvasElement; name: string } | null {
    if (!this.source) return null;
    const c = document.createElement('canvas');
    c.width = this.source.canvas.width;
    c.height = this.source.canvas.height;
    const ctx = c.getContext('2d');
    if (ctx) ctx.drawImage(this.source.canvas, 0, 0);
    return { canvas: c, name: this.source.name };
  }

  importExternalCanvas(canvas: HTMLCanvasElement, name: string): void {
    if (this.isGenerating || this.isRecording) return;
    const copy = document.createElement('canvas');
    copy.width = canvas.width;
    copy.height = canvas.height;
    const ctx = copy.getContext('2d');
    if (ctx) ctx.drawImage(canvas, 0, 0);
    this.applyLoadedSource({
      canvas: copy,
      name,
      width: copy.width,
      height: copy.height,
      originType: 'clipboard',
    });
  }

  unmount(): void {
    this.abortExportRequested = true;
    this.loadSeq++;
    this.generateSeq++;
    this.extractSeq++;
    if (this.fallbackMediaRecorder) {
      const rec = this.fallbackMediaRecorder;
      this.fallbackMediaRecorder = null;
      rec.ondataavailable = null;
      rec.onerror = null;
      rec.onstop = null;
      if (rec.state === 'recording') {
        try {
          rec.stop();
        } catch {
          // ignore
        }
      }
      try {
        rec.stream.getTracks().forEach((t) => t.stop());
      } catch {
        // ignore
      }
    }
    this.recordedChunks = [];
    this.isRecording = false;
    if (this.rafId) {
      cancelAnimationFrame(this.rafId);
      this.rafId = 0;
    }
    if (this.resizeObserver) {
      this.resizeObserver.disconnect();
      this.resizeObserver = null;
    }
    this.liveAudio.dispose();
  }

  private getActiveStrokeColorPref(): string {
    return this.config.strokeColorPref === 'custom' ? this.config.strokeCustomHex : this.config.strokeColorPref;
  }

  private getLogicalDimensions(aspect: CanvasAspect): { width: number; height: number } {
    if (aspect === '16:9') return { width: 1920, height: 1080 };
    if (aspect === '1:1') return { width: 1080, height: 1080 };
    return { width: 1080, height: 1920 };
  }

  private syncLiveCanvasDimensions(preserveProgress = true): void {
    if (!this.liveCanvas) return;
    const dims = this.getLogicalDimensions(this.currentAspect);
    this.logicalWidth = dims.width;
    this.logicalHeight = dims.height;

    const hostW = this.hostEl ? Math.max(240, this.hostEl.clientWidth) : 420;
    const hostH = this.hostEl ? Math.max(320, this.hostEl.clientHeight) : 746;
    const dpr = Math.min(2, window.devicePixelRatio || 1);
    const scaleX = (hostW * dpr) / this.logicalWidth;
    const scaleY = (hostH * dpr) / this.logicalHeight;
    const nextScale = Math.max(0.55, Math.min(1.4, Math.min(scaleX, scaleY) * 1.25));

    const bufW = Math.max(160, Math.round(this.logicalWidth * nextScale));
    const bufH = Math.max(240, Math.round(this.logicalHeight * nextScale));

    if (
      this.liveCanvas.width === bufW &&
      this.liveCanvas.height === bufH &&
      Math.abs(this.previewScale - nextScale) < 0.004
    ) {
      return;
    }

    this.previewScale = nextScale;
    this.liveCanvas.width = bufW;
    this.liveCanvas.height = bufH;

    for (const c of [this.sharpCanvas, this.linesCanvas, this.revealCanvas, this.compCanvas]) {
      c.width = bufW;
      c.height = bufH;
      const cctx = c.getContext('2d');
      if (cctx) {
        cctx.setTransform(1, 0, 0, 1, 0, 0);
        cctx.clearRect(0, 0, bufW, bufH);
      }
    }

    if (this.cachedExtraction && this.lastLayout) {
      drawPosterLayerTo(this.sharpCtx, bufW, bufH, this.previewScale, this.cachedExtraction, this.lastLayout);
    }
    if (preserveProgress && this.hasGenerated && this.timelineStages.length > 0) {
      this.rebuildStateToProgress(this.animProgress);
    } else {
      this.renderCurrentFrameImmediate();
    }
  }

  private startLoop(): void {
    if (this.rafId) cancelAnimationFrame(this.rafId);
    this.lastFrameTime = performance.now();

    const tick = (now: number) => {
      const dt = Math.min(0.05, (now - this.lastFrameTime) / 1000);
      this.lastFrameTime = now;

      if (this.isGenerating) {
        this.liveAudio.silence();
        this.drawIdleCanvas();
        this.rafId = requestAnimationFrame(tick);
        return;
      }

      if (this.activeViewTab === 'waves') {
        this.liveAudio.silence();
        const speed = this.config.speed / 10;
        if (this.isWavePlaying) {
          this.wavePhaseRad += dt * 1.85 * speed;
          this.waveElapsedSec += dt * speed;
        }
        if (this.liveCtx && this.liveCanvas) {
          renderFourierWavesFrame({
            targetCtx: this.liveCtx,
            bufW: this.liveCanvas.width,
            bufH: this.liveCanvas.height,
            logicalW: this.logicalWidth,
            logicalH: this.logicalHeight,
            scale: this.previewScale,
            canvasBg: this.config.canvasBg,
            signalType: this.config.waveSignal,
            layoutMode: this.config.waveLayout,
            maxHarmonics: this.config.waveMaxHarmonics,
            autoIterate: this.config.waveAutoIterate,
            showComponents: this.config.waveShowComponents,
            showFormula: this.config.showFormula,
            strokeWidthPx: this.config.strokeWidth / 10,
            circleAlpha01: this.config.circleAlpha / 100,
            phaseRad: this.wavePhaseRad,
            elapsedSec: this.waveElapsedSec,
            imageArms: this.finalArms,
          });
        }
        this.rafId = requestAnimationFrame(tick);
        return;
      }

      if (!this.source) {
        this.liveAudio.silence();
        this.drawIdleCanvas();
        this.rafId = requestAnimationFrame(tick);
        return;
      }

      if (!this.hasGenerated || this.activeViewTab !== 'simulation') {
        this.liveAudio.silence();
        this.renderMaskOrOriginalFrame();
        this.rafId = requestAnimationFrame(tick);
        return;
      }

      const speed = this.config.speed / 10;
      const strokeW = this.config.strokeWidth / 10;
      const fillAlpha = this.config.fillAlpha / 100;
      const circleAlpha = this.config.circleAlpha / 100;

      if (this.isPlaying) {
        if (this.animProgress >= 1.0) {
          this.liveAudio.silence();
          if (this.config.loopPlayback && !this.fallbackMediaRecorder) {
            this.loopHoldRemainingSec -= dt;
            if (this.loopHoldRemainingSec <= 0) {
              this.resetAnimation(true);
              if (this.config.soundEnabled) this.liveAudio.ensureReady();
            }
          } else {
            this.animProgress = 1.0;
            this.isPlaying = false;
            this.emitSnapshot();
          }
        } else {
          this.animProgress += dt / getTotalAnimDurationSec(this.timelineStages, speed);
          if (this.animProgress >= 1.0) {
            this.animProgress = 1.0;
            if (this.config.loopPlayback && !this.fallbackMediaRecorder) {
              this.loopHoldRemainingSec = 1.6;
              this.liveAudio.silence();
            } else {
              this.isPlaying = false;
              this.emitSnapshot();
            }
          }
          this.emitProgress();
        }
      }

      const prevIdx = this.liveCursor.stageIndex;
      const resolved = advanceCursorToTimeline(
        this.timelineStages,
        this.liveCursor,
        this.animProgress,
        this.linesCtx,
        this.revealCtx,
        strokeW,
        this.config.bridgeStyle,
        this.config.canvasBg,
        this.previewScale,
        this.logicalWidth,
        this.logicalHeight,
        speed,
      );
      if (resolved && resolved.stageIndex !== prevIdx) {
        this.highlightAcCount = resolved.stageCount > 1 && !resolved.stage.isFinal ? resolved.stage.acCount : -1;
        this.emitSnapshot();
      }

      this.liveAudio.update(
        this.animProgress,
        this.isPlaying,
        resolved ? resolved.stageIndex : 0,
        this.timelineStages.length,
        this.config.soundEnabled,
        this.config.soundVol,
        this.audioScore,
        this.config.soundPreset,
        resolved ? resolved.isHolding : false,
      );

      if (this.liveCtx && this.liveCanvas) {
        renderCompositeFrame({
          targetCtx: this.liveCtx,
          linesCanvas: this.linesCanvas,
          sharpCanvas: this.sharpCanvas,
          compCanvas: this.compCanvas,
          compCtx: this.compCtx,
          bufW: this.liveCanvas.width,
          bufH: this.liveCanvas.height,
          logicalW: this.logicalWidth,
          logicalH: this.logicalHeight,
          scale: this.previewScale,
          progress: this.animProgress,
          fillAlpha,
          circleAlpha,
          renderMode: this.config.renderMode,
          canvasBg: this.config.canvasBg,
          showGhost: this.config.showRefGhost,
          showFormula: this.config.showFormula,
          stageInfo: resolved,
          fallbackArms: this.finalArms,
          energyPct: this.parsevalEnergyPct,
        });
      }

      this.rafId = requestAnimationFrame(tick);
    };

    this.rafId = requestAnimationFrame(tick);
  }

  private drawIdleCanvas(): void {
    if (!this.liveCtx || !this.liveCanvas) return;
    this.liveCtx.save();
    this.liveCtx.setTransform(1, 0, 0, 1, 0, 0);
    this.liveCtx.fillStyle = this.config.canvasBg;
    this.liveCtx.fillRect(0, 0, this.liveCanvas.width, this.liveCanvas.height);
    this.liveCtx.restore();
  }

  private renderMaskOrOriginalFrame(): void {
    if (!this.liveCtx || !this.liveCanvas || !this.source) return;
    const viewTab: StageTab = this.hasGenerated
      ? this.activeViewTab
      : this.activeViewTab === 'simulation'
        ? 'mask'
        : this.activeViewTab;
    this.lastMaskViewLayout = renderSourcePreviewTab(
      this.liveCtx,
      this.liveCanvas.width,
      this.liveCanvas.height,
      this.logicalWidth,
      this.logicalHeight,
      this.previewScale,
      viewTab,
      this.compareOriginal,
      this.source.canvas,
      this.cachedExtraction,
      this.config.canvasBg,
      this.config.revealMode,
      this.config.showFormula,
      this.config.renderMode,
      this.getActiveStrokeColorPref(),
      this.config.fillAlpha / 100,
      this.config.strokeWidth / 10,
    );
  }

  private renderCurrentFrameImmediate(): void {
    if (this.isGenerating) {
      this.drawIdleCanvas();
      return;
    }
    if (this.activeViewTab === 'waves') {
      if (this.liveCtx && this.liveCanvas) {
        renderFourierWavesFrame({
          targetCtx: this.liveCtx,
          bufW: this.liveCanvas.width,
          bufH: this.liveCanvas.height,
          logicalW: this.logicalWidth,
          logicalH: this.logicalHeight,
          scale: this.previewScale,
          canvasBg: this.config.canvasBg,
          signalType: this.config.waveSignal,
          layoutMode: this.config.waveLayout,
          maxHarmonics: this.config.waveMaxHarmonics,
          autoIterate: this.config.waveAutoIterate,
          showComponents: this.config.waveShowComponents,
          showFormula: this.config.showFormula,
          strokeWidthPx: this.config.strokeWidth / 10,
          circleAlpha01: this.config.circleAlpha / 100,
          phaseRad: this.wavePhaseRad,
          elapsedSec: this.waveElapsedSec,
          imageArms: this.finalArms,
        });
      }
      return;
    }
    if (!this.source) {
      this.drawIdleCanvas();
      return;
    }
    if (this.activeViewTab !== 'simulation' || !this.hasGenerated) {
      this.renderMaskOrOriginalFrame();
      return;
    }
    if (!this.liveCtx || !this.liveCanvas) return;
    const speed = this.config.speed / 10;
    const resolved = resolveTimelineAt(this.timelineStages, this.animProgress, speed);
    renderCompositeFrame({
      targetCtx: this.liveCtx,
      linesCanvas: this.linesCanvas,
      sharpCanvas: this.sharpCanvas,
      compCanvas: this.compCanvas,
      compCtx: this.compCtx,
      bufW: this.liveCanvas.width,
      bufH: this.liveCanvas.height,
      logicalW: this.logicalWidth,
      logicalH: this.logicalHeight,
      scale: this.previewScale,
      progress: this.animProgress,
      fillAlpha: this.config.fillAlpha / 100,
      circleAlpha: this.config.circleAlpha / 100,
      renderMode: this.config.renderMode,
      canvasBg: this.config.canvasBg,
      showGhost: this.config.showRefGhost,
      showFormula: this.config.showFormula,
      topText: this.config.topText,
      watermark: this.config.watermark,
      stageInfo: resolved,
      fallbackArms: this.finalArms,
      energyPct: this.parsevalEnergyPct,
    });
  }

  private async ensureExtractionAndMaskPreview(forceExtract = false): Promise<ExtractionResult | null> {
    if (!this.source) return null;
    const { bgMode, bgTol, renderMode, smoothLevel, edgeDetail } = this.config;
    const imgSig = `${this.source.name}|${this.source.width}x${this.source.height}|${bgMode}|${bgTol}|${renderMode}|${smoothLevel}|${edgeDetail}|${this.customBgSeeds.length}`;

    if (!forceExtract && this.cachedExtraction && this.lastImgSignature === imgSig) {
      return this.cachedExtraction;
    }

    const mySeq = ++this.extractSeq;
    const srcW = this.source.width;
    const srcH = this.source.height;
    const maxDim = Math.max(srcW, srcH) > 640 ? 640 : 480;
    const scale = Math.min(maxDim / srcW, maxDim / srcH);
    const pw = Math.max(96, Math.round(srcW * scale));
    const ph = Math.max(96, Math.round(srcH * scale));

    const workCanvas = document.createElement('canvas');
    workCanvas.width = pw;
    workCanvas.height = ph;
    const workCtx = workCanvas.getContext('2d')!;
    workCtx.drawImage(this.source.canvas, 0, 0, pw, ph);

    const rawImgData = workCtx.getImageData(0, 0, pw, ph);
    const maskOut = extractForegroundMaskAlgorithmic(
      rawImgData,
      pw,
      ph,
      bgMode,
      bgTol,
      this.customBgSeeds,
    );
    if (mySeq !== this.extractSeq) return null;

    const smoothed = applyBilateralSmoothingFast(rawImgData, maskOut.fgMask, pw, ph, smoothLevel);
    const { posterImageData, regionCode, palette } = createUniversalColorLayer(
      smoothed,
      maskOut.fgMask,
      pw,
      ph,
      renderMode,
    );
    const shapeData = buildVectorShapesFromRegions(
      regionCode,
      palette,
      posterImageData,
      smoothed,
      maskOut.fgMask,
      pw,
      ph,
      smoothLevel,
    );
    const polylines = extractUniversalPolylines(
      smoothed,
      regionCode,
      maskOut.fgMask,
      pw,
      ph,
      edgeDetail,
      smoothLevel,
      posterImageData,
      shapeData,
      renderMode,
    );

    const posterCanvas = document.createElement('canvas');
    posterCanvas.width = pw;
    posterCanvas.height = ph;
    posterCanvas.getContext('2d')!.putImageData(posterImageData, 0, 0);

    this.maskSource = maskOut.source;
    this.cachedExtraction = {
      pw,
      ph,
      posterImageData,
      posterCanvas,
      filledShapes: shapeData.filledShapes,
      polylines,
      maskSource: maskOut.source,
    };
    this.lastImgSignature = imgSig;

    const shapeCnt = shapeData.filledShapes.length;
    const trCount = polylines.length;
    const vecTxt = shapeCnt > 0 ? `${shapeCnt} formas + ${trCount} detalles` : `${trCount} trazos`;
    const seedTxt = this.customBgSeeds.length > 0 ? ` · ${this.customBgSeeds.length} clic(s) fondo` : '';
    this.previewSummaryMeta = `${srcW}×${srcH} · ${vecTxt}${seedTxt}`;
    if (!this.hasGenerated) {
      this.statsInfo = `${srcW}×${srcH} · ${vecTxt} previsualizados`;
    }

    this.emitSnapshot();
    this.renderCurrentFrameImmediate();
    return this.cachedExtraction;
  }

  private refreshSimulationStrokeColors(): void {
    if (!this.hasGenerated || this.timelineStages.length === 0) return;
    const colorPref = this.getActiveStrokeColorPref();
    const fillAlpha = this.config.fillAlpha / 100;
    for (let s = 0; s < this.timelineStages.length; s++) {
      const arms = this.timelineStages[s].arms;
      for (let a = 0; a < arms.length; a++) {
        const pts = arms[a].exactPoints;
        for (let i = 0; i < pts.length; i++) {
          if (pts[i].segMeta) {
            pts[i].color = resolveSegmentStrokeColor(
              pts[i].segMeta!,
              colorPref,
              this.config.renderMode,
              this.config.canvasBg,
              fillAlpha,
            );
          }
        }
      }
    }
  }

  private rebuildStateToProgress(targetProgress: number): void {
    this.liveCursor = { stageIndex: -1, stepIndex: -1 };
    const strokeW = this.config.strokeWidth / 10;
    const speed = this.config.speed / 10;
    const resolved = advanceCursorToTimeline(
      this.timelineStages,
      this.liveCursor,
      targetProgress,
      this.linesCtx,
      this.revealCtx,
      strokeW,
      this.config.bridgeStyle,
      this.config.canvasBg,
      this.previewScale,
      this.logicalWidth,
      this.logicalHeight,
      speed,
    );
    if (resolved) {
      this.liveAudio.seekTo(
        targetProgress,
        resolved.stageIndex,
        this.audioScore ? this.audioScore.completionProg : 0.996,
      );
      this.highlightAcCount = resolved.stageCount > 1 && !resolved.stage.isFinal ? resolved.stage.acCount : -1;
    }
    this.renderCurrentFrameImmediate();
  }

  updateConfig(partial: Partial<StudioConfig>): void {
    if (this.isGenerating || this.isRecording) return;
    const prev = this.config;
    const next = { ...prev, ...partial };
    this.config = next;

    const extractionChanged =
      prev.bgMode !== next.bgMode ||
      prev.bgTol !== next.bgTol ||
      prev.renderMode !== next.renderMode ||
      prev.smoothLevel !== next.smoothLevel ||
      prev.edgeDetail !== next.edgeDetail;

    const structureChanged =
      extractionChanged ||
      prev.traceMode !== next.traceMode ||
      prev.revealMode !== next.revealMode ||
      prev.maxArms !== next.maxArms ||
      prev.harmonicsPct !== next.harmonicsPct;

    const strokeStyleChanged =
      prev.strokeColorPref !== next.strokeColorPref ||
      prev.strokeCustomHex !== next.strokeCustomHex ||
      prev.canvasBg !== next.canvasBg ||
      prev.fillAlpha !== next.fillAlpha ||
      prev.strokeWidth !== next.strokeWidth ||
      prev.bridgeStyle !== next.bridgeStyle;

    if (structureChanged && this.hasGenerated) {
      this.needsRegenerate = true;
    }

    if (extractionChanged) {
      this.lastImgSignature = '';
      if (this.source) {
        if (prev.bgMode !== next.bgMode || prev.bgTol !== next.bgTol) {
          this.activeViewTab = 'mask';
          if (this.isPlaying) {
            this.isPlaying = false;
            this.loopHoldRemainingSec = 0;
            this.liveAudio.silence();
          }
        }
        void this.ensureExtractionAndMaskPreview(true);
      }
    }

    if (strokeStyleChanged && this.hasGenerated) {
      this.refreshSimulationStrokeColors();
      this.rebuildStateToProgress(this.animProgress);
    }

    if (prev.speed !== next.speed && this.hasGenerated && this.timelineStages.length > 0) {
      this.audioScore = analyzeFourierAudioScore(
        this.timelineStages,
        this.logicalWidth,
        this.logicalHeight,
        next.speed / 10,
      );
      this.rebuildStateToProgress(this.animProgress);
    }

    if (!next.soundEnabled) {
      this.liveAudio.silence();
    } else if (!prev.soundEnabled || prev.soundPreset !== next.soundPreset) {
      this.liveAudio.ensureReady();
    }

    this.renderCurrentFrameImmediate();
    this.emitSnapshot();
  }

  setAspect(aspect: CanvasAspect): void {
    if (this.isGenerating || this.isRecording) return;
    if (this.currentAspect === aspect) return;
    this.currentAspect = aspect;
    this.lastMaskViewLayout = null;
    this.syncLiveCanvasDimensions(false);
    this.emitSnapshot();
    if (this.hasGenerated && this.source) {
      void this.generateSimulation(false);
    }
  }

  setViewTab(tab: StageTab): void {
    if (this.isRecording) return;
    if (tab !== 'waves' && tab !== 'original' && !this.source) return;
    if (tab === 'simulation' && !this.hasGenerated) return;
    this.activeViewTab = tab;
    if (tab !== 'mask') {
      this.compareOriginal = false;
    }
    if (tab !== 'simulation' && this.isPlaying) {
      this.isPlaying = false;
      this.loopHoldRemainingSec = 0;
      this.liveAudio.silence();
    }
    if (tab === 'waves') {
      this.isWavePlaying = true;
    }
    if (tab === 'mask' && this.source) {
      void this.ensureExtractionAndMaskPreview(false);
    }
    this.renderCurrentFrameImmediate();
    this.emitSnapshot();
  }

  setCompareOriginal(active: boolean): void {
    if (!this.source && active) return;
    if (active && this.activeViewTab !== 'mask') {
      this.activeViewTab = 'mask';
      if (this.isPlaying) {
        this.isPlaying = false;
        this.loopHoldRemainingSec = 0;
        this.liveAudio.silence();
      }
      void this.ensureExtractionAndMaskPreview(false);
    }
    if (this.compareOriginal === active) {
      this.renderCurrentFrameImmediate();
      this.emitSnapshot();
      return;
    }
    this.compareOriginal = active;
    this.renderCurrentFrameImmediate();
    this.emitSnapshot();
  }

  toggleCompareOriginal(): void {
    this.setCompareOriginal(!this.compareOriginal);
  }

  reportNotice(msg: string, isError = false): void {
    this.urlFeedback = msg;
    this.urlFeedbackError = isError;
    this.emitSnapshot();
  }

  private buildSourceThumbDataUrl(src: LoadedImageSource): string {
    try {
      const maxDim = 240;
      const sc = Math.min(1, maxDim / Math.max(1, src.width), maxDim / Math.max(1, src.height));
      const w = Math.max(16, Math.round(src.width * sc));
      const h = Math.max(16, Math.round(src.height * sc));
      const c = document.createElement('canvas');
      c.width = w;
      c.height = h;
      const ctx = c.getContext('2d');
      if (!ctx) return '';
      ctx.imageSmoothingEnabled = true;
      ctx.imageSmoothingQuality = 'high';
      ctx.drawImage(src.canvas, 0, 0, w, h);
      return c.toDataURL('image/png');
    } catch {
      return '';
    }
  }

  clearSource(): void {
    this.loadSeq++;
    this.generateSeq++;
    this.extractSeq++;
    this.source = null;
    this.sourceThumbUrl = '';
    this.customBgSeeds = [];
    this.cachedExtraction = null;
    this.lastImgSignature = '';
    this.lastLayout = null;
    this.lastMaskViewLayout = null;
    this.compareOriginal = false;
    this.hasGenerated = false;
    this.hasExportedCurrent = false;
    this.needsRegenerate = true;
    this.isGenerating = false;
    this.activeViewTab = 'mask';
    this.timelineStages = [];
    this.finalArms = [];
    this.spectrumStats = null;
    this.highlightAcCount = -1;
    this.audioScore = null;
    this.liveCursor = { stageIndex: -1, stepIndex: -1 };
    this.animProgress = 0;
    this.isPlaying = false;
    this.loopHoldRemainingSec = 0;
    this.parsevalEnergyPct = 0;
    this.statsInfo = 'Esperando imagen';
    this.previewSummaryMeta = 'Vista previa interactiva en el lienzo principal al cargar imagen.';
    this.urlFeedback = '';
    this.urlFeedbackError = false;
    this.liveAudio.silence();
    for (const c of [this.sharpCanvas, this.linesCanvas, this.revealCanvas]) {
      const cctx = c.getContext('2d');
      if (cctx) {
        cctx.setTransform(1, 0, 0, 1, 0, 0);
        cctx.clearRect(0, 0, c.width, c.height);
      }
    }
    this.drawIdleCanvas();
    this.emitProgress();
    this.emitSnapshot();
  }

  private applyLoadedSource(src: LoadedImageSource): void {
    this.generateSeq++;
    this.extractSeq++;
    this.isGenerating = false;
    this.source = src;
    this.sourceThumbUrl = this.buildSourceThumbDataUrl(src);
    this.customBgSeeds = [];
    this.cachedExtraction = null;
    this.lastLayout = null;
    this.lastMaskViewLayout = null;
    this.compareOriginal = false;
    this.hasGenerated = false;
    this.hasExportedCurrent = false;
    this.needsRegenerate = true;
    this.activeViewTab = 'mask';
    this.timelineStages = [];
    this.finalArms = [];
    this.spectrumStats = null;
    this.highlightAcCount = -1;
    this.audioScore = null;
    this.liveCursor = { stageIndex: -1, stepIndex: -1 };
    this.animProgress = 0;
    this.isPlaying = false;
    this.loopHoldRemainingSec = 0;
    this.parsevalEnergyPct = 0;
    this.urlFeedback = '';
    this.urlFeedbackError = false;
    this.liveAudio.silence();
    this.emitProgress();
    this.emitSnapshot();
    void this.ensureExtractionAndMaskPreview(true);
  }

  async loadFromFile(file: File): Promise<void> {
    if (this.isGenerating || this.isRecording) return;
    const myLoad = ++this.loadSeq;
    try {
      this.urlFeedback = '';
      const src = await loadImageFromFile(file);
      if (myLoad !== this.loadSeq) return;
      this.applyLoadedSource(src);
    } catch (err) {
      if (myLoad !== this.loadSeq) return;
      this.urlFeedback = err instanceof Error ? err.message : 'No se pudo cargar el archivo.';
      this.urlFeedbackError = true;
      this.emitSnapshot();
    }
  }

  async loadFromClipboardBlob(blob: Blob): Promise<void> {
    if (this.isGenerating || this.isRecording) return;
    const myLoad = ++this.loadSeq;
    try {
      this.urlFeedback = '';
      const src = await loadImageFromClipboardBlob(blob);
      if (myLoad !== this.loadSeq) return;
      this.applyLoadedSource(src);
    } catch (err) {
      if (myLoad !== this.loadSeq) return;
      this.urlFeedback = err instanceof Error ? err.message : 'No se pudo pegar la imagen.';
      this.urlFeedbackError = true;
      this.emitSnapshot();
    }
  }

  async loadFromUrl(rawUrl: string): Promise<void> {
    if (this.isGenerating || this.isRecording) return;
    const trimmed = rawUrl.trim();
    if (!trimmed) {
      this.reportNotice('Pega un enlace de imagen válido antes de cargar.', true);
      return;
    }
    const myLoad = ++this.loadSeq;
    try {
      this.urlFeedback = this.backendHealth.available
        ? 'Descargando imagen sin CORS vía servidor Python...'
        : 'Intentando cargar enlace directo...';
      this.urlFeedbackError = false;
      this.emitSnapshot();

      const src = await loadImageFromRemoteUrl(trimmed, this.backendHealth.available);
      if (myLoad !== this.loadSeq) return;
      this.applyLoadedSource(src);
      this.urlFeedback = `Imagen cargada (${src.width}×${src.height}).`;
      this.urlFeedbackError = false;
      this.emitSnapshot();
    } catch (err) {
      if (myLoad !== this.loadSeq) return;
      this.urlFeedback = err instanceof Error ? err.message : 'No se pudo cargar la URL.';
      this.urlFeedbackError = true;
      this.emitSnapshot();
    }
  }

  loadParametricTest(): void {
    if (this.isGenerating || this.isRecording) return;
    this.loadSeq++;
    const src = buildParametricPiCanvas();
    this.applyLoadedSource(src);
    void this.generateSimulation(true);
  }

  returnToManualImageMode(): void {
    if (this.isGenerating || this.isRecording) return;
    if (this.source && this.source.originType === 'parametric') {
      this.clearSource();
      return;
    }
    if (!this.source) {
      this.activeViewTab = 'original';
      this.compareOriginal = false;
      this.drawIdleCanvas();
      this.emitSnapshot();
      return;
    }
    this.setViewTab(this.hasGenerated ? 'simulation' : 'mask');
  }

  handleCanvasClick(clientX: number, clientY: number): void {
    if (!this.source || this.activeViewTab !== 'mask' || !this.lastMaskViewLayout || this.isRecording || !this.liveCanvas) {
      return;
    }
    const rect = this.liveCanvas.getBoundingClientRect();
    if (rect.width <= 0 || rect.height <= 0) return;

    const { pw, ph, sc, ox, oy, logicalW, logicalH } = this.lastMaskViewLayout;
    const lx = ((clientX - rect.left) / rect.width) * logicalW;
    const ly = ((clientY - rect.top) / rect.height) * logicalH;
    const relX = (lx - ox) / (pw * sc);
    const relY = (ly - oy) / (ph * sc);
    if (relX < 0 || relX > 1 || relY < 0 || relY > 1) return;

    const px = Math.max(0, Math.min(pw - 1, Math.floor(relX * pw)));
    const py = Math.max(0, Math.min(ph - 1, Math.floor(relY * ph)));

    const tmp = document.createElement('canvas');
    tmp.width = pw;
    tmp.height = ph;
    const tCtx = tmp.getContext('2d')!;
    tCtx.drawImage(this.source.canvas, 0, 0, pw, ph);
    const col = tCtx.getImageData(px, py, 1, 1).data;
    if (col[3] >= 120) {
      this.customBgSeeds.push({
        nx: relX,
        ny: relY,
        rgb: [col[0], col[1], col[2]],
      });
      if (this.config.bgMode === 'keep') {
        this.config.bgMode = 'remove';
      }
      // Invalidar firma sin borrar el fotograma previo evita parpadeos y preserva clics rápidos en el lienzo
      this.lastImgSignature = '';
      if (this.hasGenerated) this.needsRegenerate = true;
      this.emitSnapshot();
      void this.ensureExtractionAndMaskPreview(true);
    }
  }

  undoLastBgSeed(): void {
    if (this.customBgSeeds.length === 0) return;
    this.customBgSeeds.pop();
    this.lastImgSignature = '';
    if (this.hasGenerated) this.needsRegenerate = true;
    this.emitSnapshot();
    void this.ensureExtractionAndMaskPreview(true);
  }

  clearAllBgSeeds(): void {
    if (this.customBgSeeds.length === 0) return;
    this.customBgSeeds = [];
    this.lastImgSignature = '';
    if (this.hasGenerated) this.needsRegenerate = true;
    this.emitSnapshot();
    void this.ensureExtractionAndMaskPreview(true);
  }

  async generateSimulation(forceExtract = true): Promise<void> {
    if (!this.source) return;
    if (this.config.soundEnabled) {
      this.liveAudio.ensureReady();
    }
    const myGen = ++this.generateSeq;
    this.isGenerating = true;
    this.loadingMessage = this.backendHealth.cNativeLoaded
      ? 'Optimizando ruta TSP y FFT 2D en núcleo C...'
      : 'Vectorizando y calculando FFT 2D en navegador...';
    for (const c of [this.sharpCanvas, this.linesCanvas, this.revealCanvas, this.compCanvas]) {
      const cctx = c.getContext('2d');
      if (cctx) {
        cctx.setTransform(1, 0, 0, 1, 0, 0);
        cctx.clearRect(0, 0, c.width, c.height);
      }
    }
    this.drawIdleCanvas();
    this.emitSnapshot();

    try {
      await new Promise((r) => window.setTimeout(r, 12));
      const ext = await this.ensureExtractionAndMaskPreview(forceExtract);
      if (!ext || myGen !== this.generateSeq) return;

      const dims = this.getLogicalDimensions(this.currentAspect);
      this.logicalWidth = dims.width;
      this.logicalHeight = dims.height;
      this.syncLiveCanvasDimensions(false);

      const topPad = computeStageTopPad(
        this.logicalWidth,
        this.logicalHeight,
        this.config.revealMode,
        this.config.showFormula,
      );
      const availW = this.logicalWidth * 0.88;
      const availH = this.logicalHeight - topPad - this.logicalHeight * 0.05;
      const toScale = Math.min(availW / ext.pw, availH / ext.ph);
      const offX = (this.logicalWidth - ext.pw * toScale) / 2;
      const offY = topPad + (availH - ext.ph * toScale) / 2;
      this.lastLayout = { pw: ext.pw, ph: ext.ph, toScale, offX, offY };

      for (const c of [this.sharpCanvas, this.linesCanvas, this.revealCanvas, this.compCanvas]) {
        const cctx = c.getContext('2d')!;
        cctx.setTransform(1, 0, 0, 1, 0, 0);
        cctx.clearRect(0, 0, c.width, c.height);
      }

      drawPosterLayerTo(this.sharpCtx, this.sharpCanvas.width, this.sharpCanvas.height, this.previewScale, ext, this.lastLayout);

      const built = await computeFourierStagesAndSpectrumHybrid(ext.polylines, {
        traceMode: this.config.traceMode,
        numArms: this.config.maxArms,
        harmonicsRatio: this.config.harmonicsPct / 100,
        revealMode: this.config.revealMode,
        toScale,
        offX,
        offY,
        colorPref: this.getActiveStrokeColorPref(),
        renderMode: this.config.renderMode,
        canvasBg: this.config.canvasBg,
        fillAlpha: this.config.fillAlpha / 100,
        filledShapes: ext.filledShapes,
        useNativeCBackend: this.backendHealth.cNativeLoaded,
      });

      if (myGen !== this.generateSeq) return;

      this.timelineStages = built.stages;
      this.finalArms = built.finalArms;
      this.spectrumStats = built.spectrumStats;
      this.parsevalEnergyPct = built.spectrumStats ? built.spectrumStats.capturedPct : 0;
      this.computeSource = built.computeSource;
      this.computeMs = built.computeMs;
      this.hasGenerated = true;
      this.hasExportedCurrent = false;
      this.needsRegenerate = false;
      this.activeViewTab = 'simulation';
      this.compareOriginal = false;

      this.audioScore = analyzeFourierAudioScore(
        this.timelineStages,
        this.logicalWidth,
        this.logicalHeight,
        this.config.speed / 10,
      );
      this.highlightAcCount = this.timelineStages.length > 1 ? this.timelineStages[0].acCount : -1;

      const totalFreqs = this.finalArms.reduce((acc, a) => acc + a.epicycles.length, 0);
      const modeTxt =
        this.config.traceMode === 'single'
          ? '1 trazo TSP'
          : this.finalArms.length < this.config.maxArms
            ? `${this.finalArms.length} brazo${this.finalArms.length === 1 ? '' : 's'} (auto/${this.config.maxArms})`
            : `${this.finalArms.length} brazos`;
      const stageTxt = this.timelineStages.length > 1 ? ` · ${this.timelineStages.length} etapas` : '';
      const vecTxt =
        ext.filledShapes.length > 0
          ? `${ext.filledShapes.length} formas + ${ext.polylines.length} detalles`
          : `${ext.polylines.length} trazos`;
      const engineTxt = built.computeSource === 'c_native' ? `C ${built.computeMs.toFixed(1)}ms` : `JS ${built.computeMs.toFixed(0)}ms`;
      this.statsInfo = `${vecTxt} · ${modeTxt}${stageTxt} · ${totalFreqs.toLocaleString()} arm. · ${engineTxt}`;

      this.resetAnimation(true);
    } catch (err) {
      if (myGen !== this.generateSeq) return;
      console.error('Error en pipeline Fourier:', err);
      this.urlFeedback = err instanceof Error ? err.message : 'Error generando simulación.';
      this.urlFeedbackError = true;
    } finally {
      if (myGen === this.generateSeq) {
        this.isGenerating = false;
        this.emitSnapshot();
      }
    }
  }

  togglePlayPause(): void {
    if (this.activeViewTab === 'waves') {
      this.isWavePlaying = !this.isWavePlaying;
      this.emitSnapshot();
      return;
    }
    if (!this.hasGenerated || this.timelineStages.length === 0) return;
    if (this.animProgress >= 0.999) {
      this.resetAnimation(true);
      return;
    }
    this.isPlaying = !this.isPlaying;
    this.loopHoldRemainingSec = 0;
    if (this.isPlaying && this.config.soundEnabled) {
      this.liveAudio.ensureReady();
    } else if (!this.isPlaying) {
      this.liveAudio.silence();
    }
    this.emitSnapshot();
  }

  restartAnimation(): void {
    if (this.activeViewTab === 'waves') {
      this.wavePhaseRad = 0;
      this.waveElapsedSec = 0;
      this.isWavePlaying = true;
      this.renderCurrentFrameImmediate();
      this.emitSnapshot();
      return;
    }
    if (!this.hasGenerated || this.timelineStages.length === 0) return;
    this.resetAnimation(true);
    if (this.config.soundEnabled) this.liveAudio.ensureReady();
  }

  finishRevealNow(): void {
    if (!this.hasGenerated || this.timelineStages.length === 0) return;
    this.isPlaying = false;
    this.loopHoldRemainingSec = 0;
    this.liveAudio.silence();
    this.animProgress = 1.0;
    this.rebuildStateToProgress(1.0);
    this.emitProgress();
    this.emitSnapshot();
  }

  scrubTo(progress01: number): void {
    if (!this.hasGenerated || this.timelineStages.length === 0) return;
    this.isPlaying = false;
    this.loopHoldRemainingSec = 0;
    this.liveAudio.silence();
    this.animProgress = Math.max(0, Math.min(1, progress01));
    this.rebuildStateToProgress(this.animProgress);
    this.emitProgress();
    this.emitSnapshot();
  }

  toggleLoopPlayback(): void {
    const next = !this.config.loopPlayback;
    this.config.loopPlayback = next;
    this.loopHoldRemainingSec = 0;
    this.emitSnapshot();
  }

  toggleSound(): void {
    const next = !this.config.soundEnabled;
    this.config.soundEnabled = next;
    if (next) this.liveAudio.ensureReady();
    else this.liveAudio.silence();
    this.emitSnapshot();
  }

  testSoundPreset(): void {
    this.liveAudio.playPreviewChime(this.config.soundPreset, this.config.soundVol);
  }

  private resetAnimation(autoPlay = true): void {
    this.loopHoldRemainingSec = 0;
    this.animProgress = 0;
    this.liveCursor = { stageIndex: -1, stepIndex: -1 };
    this.liveAudio.resetTrack(this.timelineStages.length > 0);
    for (const c of [this.linesCanvas, this.revealCanvas]) {
      const cctx = c.getContext('2d')!;
      cctx.setTransform(1, 0, 0, 1, 0, 0);
      cctx.clearRect(0, 0, c.width, c.height);
    }
    if (this.timelineStages.length > 1) {
      this.highlightAcCount = this.timelineStages[0].acCount;
    } else {
      this.highlightAcCount = -1;
    }
    this.isPlaying = autoPlay;
    this.emitProgress();
    this.emitSnapshot();
  }

  exportPng(): Promise<boolean> {
    if (!this.liveCanvas || (!this.source && this.activeViewTab !== 'waves')) {
      this.urlFeedback = 'Carga una imagen antes de exportar PNG.';
      this.urlFeedbackError = true;
      this.emitSnapshot();
      return Promise.resolve(false);
    }
    const sourceAtStart = this.source;
    const genAtStart = this.generateSeq;
    this.renderCurrentFrameImmediate();
    return new Promise((resolve) => {
      if (!this.liveCanvas) {
        resolve(false);
        return;
      }
      this.liveCanvas.toBlob((blob) => {
        if (this.source !== sourceAtStart || this.generateSeq !== genAtStart) {
          resolve(false);
          return;
        }
        if (!blob) {
          this.reportNotice('No se pudo generar la imagen PNG.', true);
          resolve(false);
          return;
        }
        triggerBlobDownload(blob, `fourier_frame_${Date.now()}.png`);
        this.hasExportedCurrent = true;
        this.urlFeedback = 'Imagen PNG guardada en Descargas.';
        this.urlFeedbackError = false;
        this.emitSnapshot();
        resolve(true);
      }, 'image/png');
    });
  }

  async startOrAbortVideoExport(format: VideoFormat): Promise<void> {
    if (!this.source || !this.hasGenerated || this.timelineStages.length === 0) {
      this.urlFeedback = 'Carga una imagen y pulsa Generar Simulación antes de exportar el video.';
      this.urlFeedbackError = true;
      this.emitSnapshot();
      return;
    }

    if (this.fallbackMediaRecorder && this.fallbackMediaRecorder.state === 'recording') {
      this.fallbackMediaRecorder.stop();
      return;
    }

    if (this.isRecording) {
      this.abortExportRequested = true;
      return;
    }

    if (this.activeViewTab !== 'simulation') {
      this.setViewTab('simulation');
    }

    this.abortExportRequested = false;
    this.isPlaying = false;
    this.liveAudio.silence();
    this.isRecording = true;
    this.recordText = `Preparando ${format.toUpperCase()}...`;
    this.urlFeedback = '';
    this.urlFeedbackError = false;
    this.emitSnapshot();

    let handedOffToFallback = false;
    try {
      const res = await exportFourierVideoOffline({
        width: this.logicalWidth,
        height: this.logicalHeight,
        format,
        timelineStages: this.timelineStages,
        extraction: this.cachedExtraction,
        layout: this.lastLayout,
        audioScore: this.audioScore,
        config: this.config,
        energyPct: this.parsevalEnergyPct,
        shouldAbort: () => this.abortExportRequested,
        onStatus: (label) => {
          this.recordText = label;
          this.emitSnapshot();
        },
      });
      triggerBlobDownload(res.blob, res.filename);
      this.hasExportedCurrent = true;
      this.urlFeedback = `Video .${format} generado (${this.logicalWidth}×${this.logicalHeight} @ ${res.fps}fps) en ${res.elapsedSec.toFixed(2)}s.`;
      this.urlFeedbackError = false;
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Formato no soportado';
      if (msg.includes('VideoEncoder') && this.liveCanvas && typeof this.liveCanvas.captureStream === 'function') {
        handedOffToFallback = this.startFallbackMediaRecorder(format);
        return;
      }
      if (msg !== 'Exportación cancelada.') {
        this.urlFeedback = `Error al generar video: ${msg}`;
        this.urlFeedbackError = true;
      }
    } finally {
      if (!handedOffToFallback) {
        this.isRecording = false;
        this.recordText =
          format === 'mov' ? 'Generar MOV' : format === 'webm' ? 'Generar WEBM' : 'Generar MP4';
        this.emitSnapshot();
      }
    }
  }

  private startFallbackMediaRecorder(format: VideoFormat): boolean {
    if (!this.liveCanvas || typeof MediaRecorder === 'undefined') {
      this.urlFeedback = 'Navegador sin soporte WebCodecs ni MediaRecorder.';
      this.urlFeedbackError = true;
      return false;
    }
    const mimeList = [
      'video/mp4;codecs=avc1.42E01E,mp4a.40.2',
      'video/mp4',
      'video/webm;codecs=vp9,opus',
      'video/webm',
    ];
    const mime = mimeList.find((m) => (MediaRecorder.isTypeSupported ? MediaRecorder.isTypeSupported(m) : false));
    const stream = this.liveCanvas.captureStream(60);
    const stopStreamTracks = () => {
      for (const track of stream.getTracks()) {
        try {
          track.stop();
        } catch {
          // ignore
        }
      }
    };
    this.recordedChunks = [];
    this.fallbackMediaRecorder = mime
      ? new MediaRecorder(stream, { mimeType: mime, videoBitsPerSecond: 5_500_000 })
      : new MediaRecorder(stream);

    this.fallbackMediaRecorder.ondataavailable = (e) => {
      if (e.data && e.data.size > 0) this.recordedChunks.push(e.data);
    };
    this.fallbackMediaRecorder.onerror = () => {
      stopStreamTracks();
      this.recordedChunks = [];
      this.fallbackMediaRecorder = null;
      this.isRecording = false;
      this.recordText =
        format === 'mov' ? 'Generar MOV' : format === 'webm' ? 'Generar WEBM' : 'Generar MP4';
      this.urlFeedback = 'Error en la grabación MediaRecorder del navegador.';
      this.urlFeedbackError = true;
      this.emitSnapshot();
    };
    this.fallbackMediaRecorder.onstop = () => {
      stopStreamTracks();
      const chunks = this.recordedChunks;
      this.recordedChunks = [];
      if (chunks.length > 0) {
        const ext = mime && mime.includes('mp4') ? 'mp4' : 'webm';
        triggerBlobDownload(new Blob(chunks, { type: mime || 'video/mp4' }), `fourier_studio_${Date.now()}.${ext}`);
        this.hasExportedCurrent = true;
      }
      this.fallbackMediaRecorder = null;
      this.isRecording = false;
      this.recordText =
        format === 'mov' ? 'Generar MOV' : format === 'webm' ? 'Generar WEBM' : 'Generar MP4';
      this.emitSnapshot();
    };
    try {
      this.isRecording = true;
      this.recordText = 'Detener';
      this.resetAnimation(true);
      this.fallbackMediaRecorder.start();
      this.emitSnapshot();
      return true;
    } catch (err) {
      stopStreamTracks();
      this.fallbackMediaRecorder = null;
      this.recordedChunks = [];
      this.urlFeedback = err instanceof Error ? err.message : 'No se pudo iniciar MediaRecorder.';
      this.urlFeedbackError = true;
      return false;
    }
  }
}

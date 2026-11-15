import type {
  ArmSnapshot,
  BridgeStyle,
  CanvasBgMode,
  ExactPointSample,
  ExtractionResult,
  FourierStage,
  Point2D,
  RenderMode,
  StageTab,
  VertexMeta,
} from '../types/fourier';
import {
  buildFigureFormulaTelemetry,
  computeStageTopPad,
  isNoFillRenderMode,
  parseCssHexLum,
  resolveSegmentStrokeColor,
  type FigureFormulaTelemetry,
} from './fourierMath';

export interface StageLayout {
  pw: number;
  ph: number;
  toScale: number;
  offX: number;
  offY: number;
}

export interface MaskViewLayout {
  pw: number;
  ph: number;
  sc: number;
  ox: number;
  oy: number;
  logicalW: number;
  logicalH: number;
}

export interface TimelineCursor {
  stageIndex: number;
  stepIndex: number;
}

export interface ResolvedTimeline {
  stageIndex: number;
  stageCount: number;
  stage: FourierStage;
  localProg: number;
  localStep: number;
  holdProg: number;
  isHolding: boolean;
}

export interface TimelineScheduleEntry {
  stageIndex: number;
  stage: FourierStage;
  drawSec: number;
  pauseSec: number;
  startProg: number;
  drawEndProg: number;
  endProg: number;
}

export interface ComputedTimelineSchedule {
  totalDurationSec: number;
  entries: TimelineScheduleEntry[];
}

export interface EpicycleVisualBudget {
  maxVisual: number;
  minAmpJoint: number;
  minAmpCircle: number;
  ringAlphaScale: number;
  spokeAlphaScale: number;
  tipRadius: number;
}

/** Calcula presupuesto visual de epiciclos para evitar saturación en modos de 1 o múltiples brazos. */
export function getEpicycleVisualBudget(
  armIndex: number,
  armCount: number,
  epicycleCount: number,
  maxAcAmp: number,
  uiScale: number,
): EpicycleVisualBudget {
  if (armCount <= 1) {
    return {
      maxVisual: Math.min(epicycleCount, 40),
      minAmpJoint: Math.max(1.4 * uiScale, maxAcAmp * 0.005),
      minAmpCircle: Math.max(2.2 * uiScale, maxAcAmp * 0.008),
      ringAlphaScale: 1.0,
      spokeAlphaScale: 1.0,
      tipRadius: 4.8 * uiScale,
    };
  }
  if (armIndex === 0) {
    return {
      maxVisual: Math.min(epicycleCount, armCount <= 3 ? 28 : 22),
      minAmpJoint: Math.max(1.6 * uiScale, maxAcAmp * 0.007),
      minAmpCircle: Math.max(2.6 * uiScale, maxAcAmp * 0.011),
      ringAlphaScale: 1.0,
      spokeAlphaScale: 1.0,
      tipRadius: 4.6 * uiScale,
    };
  }
  return {
    maxVisual: Math.min(epicycleCount, armCount <= 3 ? 16 : armCount <= 6 ? 11 : 7),
    minAmpJoint: Math.max((1.9 + Math.min(1.8, armCount * 0.14)) * uiScale, maxAcAmp * 0.013),
    minAmpCircle: Math.max((2.8 + Math.min(2.2, armCount * 0.22)) * uiScale, maxAcAmp * 0.019),
    ringAlphaScale: Math.max(0.5, 0.9 / Math.sqrt(armCount)),
    spokeAlphaScale: Math.max(0.6, 0.96 / Math.sqrt(armCount)),
    tipRadius: (armCount <= 4 ? 4.0 : 3.4) * uiScale,
  };
}

export function getUiScale(logicalW: number, logicalH: number): number {
  return Math.min(logicalW / 720, logicalH / 1280);
}

export function isLightCanvasBg(canvasBg: string): boolean {
  return parseCssHexLum(canvasBg) >= 128;
}

export function computeTimelineSchedule(
  timelineStages: ReadonlyArray<FourierStage>,
  speed = 1.0,
): ComputedTimelineSchedule {
  const safeSpeed = Math.max(0.15, speed);
  if (!timelineStages || timelineStages.length === 0) {
    return {
      totalDurationSec: Math.max(3.0, Math.min(55.0, 15.5 / safeSpeed)) + 1.0,
      entries: [],
    };
  }

  const rawEntries = timelineStages.map((st) => {
    const fallbackDraw = st.isFinal ? (timelineStages.length > 1 ? 8.6 : 15.5) : 4.2;
    const drawSec = Math.max(0.6, (st.baseDrawSec > 0 ? st.baseDrawSec : fallbackDraw) / safeSpeed);
    const pauseSec = Math.max(0, typeof st.pauseSec === 'number' ? st.pauseSec : 1.0);
    return { stage: st, drawSec, pauseSec };
  });

  const totalDurationSec = rawEntries.reduce((acc, r) => acc + r.drawSec + r.pauseSec, 0) || 1;
  let accSec = 0;
  const entries: TimelineScheduleEntry[] = rawEntries.map((r, idx) => {
    const startProg = accSec / totalDurationSec;
    const drawEndProg = (accSec + r.drawSec) / totalDurationSec;
    accSec += r.drawSec + r.pauseSec;
    const endProg = idx === rawEntries.length - 1 ? 1.0 : accSec / totalDurationSec;
    return {
      stageIndex: idx,
      stage: r.stage,
      drawSec: r.drawSec,
      pauseSec: r.pauseSec,
      startProg,
      drawEndProg,
      endProg,
    };
  });

  return { totalDurationSec, entries };
}

export function getTotalAnimDurationSec(
  stagesOrCount: ReadonlyArray<FourierStage> | number,
  speed: number,
): number {
  const safeSpeed = Math.max(0.15, speed);
  if (typeof stagesOrCount === 'number') {
    if (stagesOrCount <= 1) return Math.max(3.0, Math.min(55.0, 15.5 / safeSpeed)) + 1.0;
    const baseSec = 8.6 + (stagesOrCount - 1) * 4.45;
    return Math.max(5.0, Math.min(72.0, baseSec / safeSpeed)) + stagesOrCount * 1.0;
  }
  return computeTimelineSchedule(stagesOrCount, safeSpeed).totalDurationSec;
}

export function resolveTimelineAt(
  timelineStages: ReadonlyArray<FourierStage>,
  globalProg: number,
  speed = 1.0,
): ResolvedTimeline | null {
  if (!timelineStages || timelineStages.length === 0) return null;
  const { entries } = computeTimelineSchedule(timelineStages, speed);
  const g = Math.max(0, Math.min(1, globalProg));

  let chosenIdx = entries.length - 1;
  for (let i = 0; i < entries.length; i++) {
    if (g <= entries[i].endProg || i === entries.length - 1) {
      chosenIdx = i;
      break;
    }
  }

  const entry = entries[chosenIdx];
  const st = entry.stage;
  const isFinalStage = chosenIdx === entries.length - 1;

  let localProg: number;
  let holdProg = 0;
  let isHolding = false;

  if (g >= entry.drawEndProg) {
    localProg = 1.0;
    isHolding = true;
    const pauseSpan = Math.max(1e-6, entry.endProg - entry.drawEndProg);
    holdProg =
      isFinalStage && g >= 0.9999
        ? 1.0
        : Math.max(0, Math.min(1, (g - entry.drawEndProg) / pauseSpan));
  } else {
    const drawSpan = Math.max(1e-6, entry.drawEndProg - entry.startProg);
    localProg = Math.max(0, Math.min(1, (g - entry.startProg) / drawSpan));
  }

  const localStep = Math.min(st.steps - 1, Math.floor(localProg * (st.steps - 1)));
  return {
    stageIndex: chosenIdx,
    stageCount: entries.length,
    stage: st,
    localProg,
    localStep,
    holdProg,
    isHolding,
  };
}

export function drawPosterLayerTo(
  targetCtx: CanvasRenderingContext2D,
  bufW: number,
  bufH: number,
  scale: number,
  extraction: ExtractionResult | null,
  layout: StageLayout | null,
): void {
  targetCtx.save();
  targetCtx.setTransform(1, 0, 0, 1, 0, 0);
  targetCtx.clearRect(0, 0, bufW, bufH);
  if (extraction && extraction.posterCanvas && layout) {
    targetCtx.setTransform(scale, 0, 0, scale, 0, 0);
    targetCtx.imageSmoothingEnabled = true;
    targetCtx.imageSmoothingQuality = 'high';
    targetCtx.drawImage(
      extraction.posterCanvas,
      layout.offX,
      layout.offY,
      layout.pw * layout.toScale,
      layout.ph * layout.toScale,
    );
  }
  targetCtx.restore();
}

export function strokeExtractionVectorsTo(
  tCtx: CanvasRenderingContext2D,
  extraction: ExtractionResult,
  sc: number,
  ox: number,
  oy: number,
  colorPref: string,
  renderMode: RenderMode,
  bgHex: string,
  effFillAlpha: number,
): void {
  const { filledShapes = [], polylines = [] } = extraction;
  tCtx.lineCap = 'round';
  tCtx.lineJoin = 'round';

  const strokeClosedLoop = (pts: Point2D[], metas: VertexMeta[] | null | undefined) => {
    if (!pts || pts.length < 2) return;
    let runColor = resolveSegmentStrokeColor(
      metas && metas[0]
        ? metas[0]
        : { kind: 1, localLum: 128, fgMeanLum: 128, bgFrac: 0.3, imgColor: '#e2e8f0' },
      colorPref,
      renderMode,
      bgHex,
      effFillAlpha,
    );
    tCtx.beginPath();
    tCtx.moveTo(pts[0].x * sc + ox, pts[0].y * sc + oy);
    for (let k = 1; k < pts.length; k++) {
      const c =
        metas && metas[k]
          ? resolveSegmentStrokeColor(metas[k], colorPref, renderMode, bgHex, effFillAlpha)
          : runColor;
      if (c !== runColor) {
        tCtx.strokeStyle = runColor;
        tCtx.stroke();
        tCtx.beginPath();
        tCtx.moveTo(pts[k - 1].x * sc + ox, pts[k - 1].y * sc + oy);
        runColor = c;
      }
      tCtx.lineTo(pts[k].x * sc + ox, pts[k].y * sc + oy);
    }
    tCtx.strokeStyle = runColor;
    tCtx.stroke();
  };

  for (let s = 0; s < filledShapes.length; s++) {
    const sh = filledShapes[s];
    strokeClosedLoop(sh.outerLoop, sh.outerMeta);
    for (let h = 0; h < sh.holes.length; h++) {
      strokeClosedLoop(sh.holes[h], sh.holesMeta ? sh.holesMeta[h] : null);
    }
  }

  for (let i = 0; i < polylines.length; i++) {
    const seg = polylines[i];
    tCtx.strokeStyle = resolveSegmentStrokeColor(seg, colorPref, renderMode, bgHex, effFillAlpha);
    tCtx.beginPath();
    for (let k = 0; k < seg.pts.length; k++) {
      const x = seg.pts[k].x * sc + ox;
      const y = seg.pts[k].y * sc + oy;
      if (k === 0) tCtx.moveTo(x, y);
      else tCtx.lineTo(x, y);
    }
    tCtx.stroke();
  }
}

function stampStageStepToTargets(
  stage: FourierStage,
  linesCtx: CanvasRenderingContext2D,
  _revealCtx: CanvasRenderingContext2D,
  step: number,
  strokeWidth: number,
  bridgeStyle: BridgeStyle,
  canvasBg: string,
  logicalW: number,
  logicalH: number,
): void {
  if (!stage || step <= 0 || step >= stage.steps) return;
  const uiScale = Math.min(logicalW / 720, logicalH / 760);
  const jumpThresh = Math.max(48 * uiScale, Math.min(logicalW, logicalH) * 0.14);

  linesCtx.lineCap = 'round';
  linesCtx.lineJoin = 'round';

  const arms = stage.arms;
  for (let a = 0; a < arms.length; a++) {
    const pts = arms[a].exactPoints;
    const pPrev = pts[step - 1];
    const pCurr = pts[step];
    const d = Math.hypot(pCurr.x - pPrev.x, pCurr.y - pPrev.y);
    if (d > jumpThresh) continue;

    if (!stage.isFinal) {
      linesCtx.strokeStyle = isLightCanvasBg(canvasBg) ? '#0284c7' : '#38bdf8';
      linesCtx.lineWidth = Math.max(1.6 * uiScale, strokeWidth * 1.05 * uiScale);
      linesCtx.beginPath();
      linesCtx.moveTo(pPrev.x, pPrev.y);
      linesCtx.lineTo(pCurr.x, pCurr.y);
      linesCtx.stroke();
      continue;
    }

    if (pCurr.penDown) {
      let startX = pPrev.x;
      let startY = pPrev.y;
      if (!pPrev.penDown && pPrev.isBridge && bridgeStyle === 'hidden' && d > 3.5 * uiScale) {
        const clampSpan = Math.min(d, 2.2 * uiScale);
        const inv = d > 1e-6 ? clampSpan / d : 0;
        startX = pCurr.x - (pCurr.x - pPrev.x) * inv;
        startY = pCurr.y - (pCurr.y - pPrev.y) * inv;
      }
      linesCtx.strokeStyle = pCurr.color;
      linesCtx.lineWidth = strokeWidth * uiScale;
      linesCtx.beginPath();
      linesCtx.moveTo(startX, startY);
      linesCtx.lineTo(pCurr.x, pCurr.y);
      linesCtx.stroke();
    } else if (pCurr.isBridge && bridgeStyle !== 'hidden') {
      linesCtx.save();
      linesCtx.strokeStyle = pCurr.color;
      if (bridgeStyle === 'faint') {
        linesCtx.globalAlpha = 0.22;
        linesCtx.lineWidth = Math.max(0.85 * uiScale, strokeWidth * 0.55 * uiScale);
      } else {
        linesCtx.lineWidth = strokeWidth * uiScale;
      }
      linesCtx.beginPath();
      linesCtx.moveTo(pPrev.x, pPrev.y);
      linesCtx.lineTo(pCurr.x, pCurr.y);
      linesCtx.stroke();
      linesCtx.restore();
    }
  }
}

export function advanceCursorToTimeline(
  timelineStages: ReadonlyArray<FourierStage>,
  cursor: TimelineCursor,
  globalProg: number,
  linesCtx: CanvasRenderingContext2D,
  revealCtx: CanvasRenderingContext2D,
  strokeW: number,
  bridgeStyle: BridgeStyle,
  canvasBg: string,
  scale: number,
  logicalW: number,
  logicalH: number,
  speed = 1.0,
): ResolvedTimeline | null {
  const resolved = resolveTimelineAt(timelineStages, globalProg, speed);
  if (!resolved) return null;
  const { stageIndex, stage, localStep } = resolved;

  if (cursor.stageIndex !== stageIndex) {
    linesCtx.save();
    linesCtx.setTransform(1, 0, 0, 1, 0, 0);
    linesCtx.clearRect(0, 0, linesCtx.canvas.width, linesCtx.canvas.height);
    linesCtx.restore();

    revealCtx.save();
    revealCtx.setTransform(1, 0, 0, 1, 0, 0);
    revealCtx.clearRect(0, 0, revealCtx.canvas.width, revealCtx.canvas.height);
    revealCtx.restore();

    cursor.stageIndex = stageIndex;
    cursor.stepIndex = -1;
  }
  if (localStep > cursor.stepIndex) {
    linesCtx.save();
    linesCtx.setTransform(scale, 0, 0, scale, 0, 0);
    revealCtx.save();
    revealCtx.setTransform(scale, 0, 0, scale, 0, 0);
    try {
      for (let s = Math.max(1, cursor.stepIndex + 1); s <= localStep; s++) {
        stampStageStepToTargets(stage, linesCtx, revealCtx, s, strokeW, bridgeStyle, canvasBg, logicalW, logicalH);
      }
    } finally {
      linesCtx.restore();
      revealCtx.restore();
    }
    cursor.stepIndex = localStep;
  }
  return resolved;
}

interface BannerPalette {
  fg: string;
  muted: string;
  accent: string;
  accentBg: string;
  accentBorder: string;
  cardFill: string;
  cardBorder: string;
  divider: string;
}

function getBannerPalette(isLightBg: boolean): BannerPalette {
  if (isLightBg) {
    return {
      fg: '#0f172a',
      muted: '#475569',
      accent: '#0284c7',
      accentBg: 'rgba(2, 132, 199, 0.11)',
      accentBorder: 'rgba(2, 132, 199, 0.34)',
      cardFill: 'rgba(248, 250, 252, 0.90)',
      cardBorder: 'rgba(15, 23, 42, 0.14)',
      divider: 'rgba(15, 23, 42, 0.10)',
    };
  }
  return {
    fg: '#f8fafc',
    muted: '#94a3b8',
    accent: '#38bdf8',
    accentBg: 'rgba(56, 189, 248, 0.15)',
    accentBorder: 'rgba(56, 189, 248, 0.42)',
    cardFill: 'rgba(10, 14, 24, 0.84)',
    cardBorder: 'rgba(148, 163, 184, 0.22)',
    divider: 'rgba(148, 163, 184, 0.18)',
  };
}

function drawHeroFourierEquation(
  ctx: CanvasRenderingContext2D,
  cx: number,
  cy: number,
  s: number,
  maxWidth: number,
  telemetry: FigureFormulaTelemetry,
  pal: BannerPalette,
): void {
  const mainFont = `italic ${Math.round(50 * s)}px "Times New Roman", Georgia, serif`;
  const sigmaFont = `500 ${Math.round(58 * s)}px "Times New Roman", Georgia, serif`;
  const subFont = `italic ${Math.round(29 * s)}px "Times New Roman", Georgia, serif`;
  const supFont = `italic ${Math.round(27 * s)}px "Times New Roman", Georgia, serif`;
  const supSubFont = `italic ${Math.round(18 * s)}px "Times New Roman", Georgia, serif`;
  const limFont = `700 ${Math.round(18 * s)}px "JetBrains Mono", ui-monospace, Menlo, monospace`;
  const tagFont = `600 ${Math.round(20 * s)}px "JetBrains Mono", ui-monospace, Menlo, monospace`;

  const lhsPre = telemetry.armCount > 1 ? 'z' : 'z(t) = c';
  const lhsSub = telemetry.armCount > 1 ? 'm' : '0';
  const lhsMid = telemetry.armCount > 1 ? '(t) = c' : '';
  const lhsZero = telemetry.armCount > 1 ? '0' : '';
  const lhsPlus = ' + ';

  const topLim = `K=${telemetry.totalAc.toLocaleString()}`;
  const botLim = telemetry.maxAbsK > 0 ? `|k|≤${telemetry.maxAbsK.toLocaleString()}` : 'k∈ℤ';
  const armTag = telemetry.armCount > 1 ? `  [m=1..${telemetry.armCount}]` : '';

  ctx.font = mainFont;
  const lhsPreW = ctx.measureText(lhsPre).width;
  const lhsMidW = lhsMid ? ctx.measureText(lhsMid).width : 0;
  const lhsPlusW = ctx.measureText(lhsPlus).width;
  const cW = ctx.measureText(' c').width;
  const dotEW = ctx.measureText('·e').width;

  ctx.font = subFont;
  const lhsSubW = ctx.measureText(lhsSub).width;
  const lhsZeroW = lhsZero ? ctx.measureText(lhsZero).width : 0;
  const subKW = ctx.measureText('k').width;

  ctx.font = supFont;
  const supPart1W = ctx.measureText('i k ω').width;
  const supPart2W = ctx.measureText(' t').width;
  ctx.font = supSubFont;
  const supZeroW = ctx.measureText('0').width;
  const supW = supPart1W + supZeroW + supPart2W;

  ctx.font = sigmaFont;
  const sigmaGlyphW = ctx.measureText('∑').width;

  ctx.font = limFont;
  const topLimW = ctx.measureText(topLim).width;
  const botLimW = ctx.measureText(botLim).width;
  const sigmaColW = Math.max(sigmaGlyphW, topLimW, botLimW) + 12 * s;

  ctx.font = tagFont;
  const tagW = armTag ? ctx.measureText(armTag).width : 0;

  const lhsTotalW = lhsPreW + lhsSubW + lhsMidW + lhsZeroW + lhsPlusW;
  const totalW = lhsTotalW + sigmaColW + cW + subKW + dotEW + supW + tagW;
  const fit = Math.min(1, maxWidth / Math.max(1, totalW));

  ctx.save();
  ctx.translate(cx, cy);
  ctx.scale(fit, fit);
  ctx.textBaseline = 'middle';

  let x = -totalW / 2;

  ctx.textAlign = 'left';
  ctx.fillStyle = pal.fg;
  ctx.font = mainFont;
  ctx.fillText(lhsPre, x, 0);
  x += lhsPreW;

  ctx.font = subFont;
  ctx.fillText(lhsSub, x, 11 * s);
  x += lhsSubW;

  if (lhsMid) {
    ctx.font = mainFont;
    ctx.fillText(lhsMid, x, 0);
    x += lhsMidW;
  }
  if (lhsZero) {
    ctx.font = subFont;
    ctx.fillText(lhsZero, x, 11 * s);
    x += lhsZeroW;
  }

  ctx.font = mainFont;
  ctx.fillText(lhsPlus, x, 0);
  x += lhsPlusW;

  const sigmaCx = x + sigmaColW / 2;
  ctx.textAlign = 'center';
  ctx.fillStyle = pal.accent;
  ctx.font = limFont;
  ctx.fillText(topLim, sigmaCx, -44 * s);
  ctx.fillStyle = pal.fg;
  ctx.font = sigmaFont;
  ctx.fillText('∑', sigmaCx, 0);
  ctx.fillStyle = pal.muted;
  ctx.font = limFont;
  ctx.fillText(botLim, sigmaCx, 44 * s);
  x += sigmaColW;

  ctx.textAlign = 'left';
  ctx.fillStyle = pal.fg;
  ctx.font = mainFont;
  ctx.fillText(' c', x, 0);
  x += cW;

  ctx.font = subFont;
  ctx.fillText('k', x, 11 * s);
  x += subKW;

  ctx.font = mainFont;
  ctx.fillText('·e', x, 0);
  x += dotEW;

  ctx.fillStyle = pal.accent;
  ctx.font = supFont;
  ctx.fillText('i k ω', x, -18 * s);
  x += supPart1W;

  ctx.font = supSubFont;
  ctx.fillText('0', x, -12 * s);
  x += supZeroW;

  ctx.font = supFont;
  ctx.fillText(' t', x, -18 * s);
  x += supPart2W;

  if (armTag) {
    ctx.fillStyle = pal.muted;
    ctx.font = tagFont;
    ctx.fillText(armTag, x, 2 * s);
  }

  ctx.restore();
}

function drawDominantExpansionLine(
  ctx: CanvasRenderingContext2D,
  cx: number,
  cy: number,
  s: number,
  maxWidth: number,
  telemetry: FigureFormulaTelemetry,
  pal: BannerPalette,
): void {
  const baseFont = `600 ${Math.round(24 * s)}px "JetBrains Mono", ui-monospace, Menlo, monospace`;
  const subFont = `600 ${Math.round(16 * s)}px "JetBrains Mono", ui-monospace, Menlo, monospace`;
  const supFont = `600 ${Math.round(15.5 * s)}px "JetBrains Mono", ui-monospace, Menlo, monospace`;

  const segs: Array<{ base: string; sub?: string; sup?: string; color: string }> = [
    { base: telemetry.armCount > 1 ? 'z' : 'z', sub: telemetry.armCount > 1 ? '1' : undefined, color: pal.muted },
    { base: ' ≈ c', sub: '0', color: pal.muted },
  ];

  for (let i = 0; i < telemetry.dominantTerms.length; i++) {
    const term = telemetry.dominantTerms[i];
    const kStr = term.k === 1 ? 't' : term.k === -1 ? '-t' : `${term.k}t`;
    const phStr =
      Math.abs(term.phaseRad) < 0.005
        ? ''
        : `${term.phaseRad >= 0 ? '+' : ''}${term.phaseRad.toFixed(2)}`;
    const exp = phStr ? `i(${kStr}${phStr})` : `i·${kStr}`;
    segs.push({ base: ' + ', color: pal.muted });
    segs.push({ base: `${term.normAmp.toFixed(2)}e`, sup: exp, color: pal.fg });
  }

  if (telemetry.totalAc > telemetry.dominantTerms.length) {
    segs.push({ base: ' + …', color: pal.muted });
  }

  let totalW = 0;
  const widths: Array<{ baseW: number; subW: number; supW: number }> = [];
  for (let i = 0; i < segs.length; i++) {
    const seg = segs[i];
    ctx.font = baseFont;
    const baseW = ctx.measureText(seg.base).width;
    let subW = 0;
    if (seg.sub) {
      ctx.font = subFont;
      subW = ctx.measureText(seg.sub).width;
    }
    let supW = 0;
    if (seg.sup) {
      ctx.font = supFont;
      supW = ctx.measureText(seg.sup).width + 2 * s;
    }
    widths.push({ baseW, subW, supW });
    totalW += baseW + subW + supW;
  }

  const fit = Math.min(1, maxWidth / Math.max(1, totalW));
  ctx.save();
  ctx.translate(cx, cy);
  ctx.scale(fit, fit);
  ctx.textAlign = 'left';
  ctx.textBaseline = 'middle';

  let x = -totalW / 2;
  for (let i = 0; i < segs.length; i++) {
    const seg = segs[i];
    const w = widths[i];
    ctx.fillStyle = seg.color;
    ctx.font = baseFont;
    ctx.fillText(seg.base, x, 0);
    x += w.baseW;
    if (seg.sub) {
      ctx.font = subFont;
      ctx.fillText(seg.sub, x, 6.5 * s);
      x += w.subW;
    }
    if (seg.sup) {
      ctx.fillStyle = pal.accent;
      ctx.font = supFont;
      ctx.fillText(seg.sup, x + 1 * s, -9.5 * s);
      x += w.supW;
    }
  }
  ctx.restore();
}

export function drawFormulaBannerTo(
  targetCtx: CanvasRenderingContext2D,
  width: number,
  height: number,
  canvasBg: CanvasBgMode | string,
  showFormula: boolean,
  stageInfo: ResolvedTimeline | null,
  fallbackArms: ReadonlyArray<ArmSnapshot>,
  energyPct = 0,
): void {
  const isProgressive = !!(stageInfo && stageInfo.stageCount > 1);
  if (!showFormula && !isProgressive) return;

  const isLightBg = isLightCanvasBg(canvasBg);
  const pal = getBannerPalette(isLightBg);
  const isTallPortrait = height / Math.max(1, width) >= 1.25;
  const s = isTallPortrait ? width / 1080 : Math.min(width / 1080, height / 1080) * 0.74;

  targetCtx.save();
  const cx = width / 2;
  const activeArms = stageInfo ? stageInfo.stage.arms : fallbackArms;
  const telemetry = buildFigureFormulaTelemetry(activeArms, 3);
  const localProg = stageInfo ? stageInfo.localProg : 1;
  const drawPct = Math.round(localProg * 100);
  const tRad = (localProg * 2 * Math.PI).toFixed(2);
  const stageEnergy =
    stageInfo && typeof stageInfo.stage.energyPct === 'number'
      ? stageInfo.stage.energyPct
      : energyPct;
  const energyTxt = stageEnergy > 0 ? ` · ${stageEnergy.toFixed(1)}% E` : '';

  if (showFormula) {
    const cardW = isTallPortrait
      ? Math.min(width * 0.93, 1004)
      : Math.min(width * 0.78, 1220);
    const cardH = 250 * s;
    const bx = cx - cardW / 2;
    const by = (isTallPortrait ? 26 : 16) * s;
    const maxInnerW = cardW - 44 * s;

    targetCtx.fillStyle = pal.cardFill;
    targetCtx.strokeStyle = pal.cardBorder;
    targetCtx.lineWidth = Math.max(1, 1.5 * s);
    targetCtx.beginPath();
    if (typeof targetCtx.roundRect === 'function') targetCtx.roundRect(bx, by, cardW, cardH, 20 * s);
    else targetCtx.rect(bx, by, cardW, cardH);
    targetCtx.fill();
    targetCtx.stroke();

    // Fila 1: Badge de etapa/parecido + métricas vivas
    const badgeLabel =
      isProgressive && stageInfo
        ? stageInfo.stage.isFinal || stageInfo.stage.similarityPct === 100
          ? `ETAPA ${stageInfo.stageIndex + 1}/${stageInfo.stageCount} · FINAL 100%`
          : `ETAPA ${stageInfo.stageIndex + 1}/${stageInfo.stageCount} · ${stageInfo.stage.similarityPct ?? Math.round(((stageInfo.stageIndex + 1) / stageInfo.stageCount) * 100)}% PARECIDO`
        : telemetry.armCount > 1
          ? `SERIE MULTI-BRAZO (${telemetry.armCount})`
          : 'SERIE DE FOURIER';

    const metaLabel = `${telemetry.totalAc.toLocaleString()} epiciclos${energyTxt} · t=${tRad} (${drawPct}%)`;
    const metaMeasure = `${telemetry.totalAc.toLocaleString()} epiciclos${energyTxt} · t=6.28 (100%)`;

    const badgeFont = `700 ${Math.round(21.5 * s)}px Inter, system-ui, -apple-system, sans-serif`;
    const metaFont = `600 ${Math.round(21.5 * s)}px "JetBrains Mono", ui-monospace, Menlo, monospace`;

    targetCtx.font = badgeFont;
    const pillPadX = 14 * s;
    const badgeW = targetCtx.measureText(badgeLabel).width + pillPadX * 2;
    targetCtx.font = metaFont;
    const metaW = Math.max(
      targetCtx.measureText(metaLabel).width,
      targetCtx.measureText(metaMeasure).width,
    );
    const row1Gap = 14 * s;
    const row1W = badgeW + row1Gap + metaW;
    const row1Fit = Math.min(1, maxInnerW / Math.max(1, row1W));

    targetCtx.save();
    targetCtx.translate(cx, by + 35 * s);
    targetCtx.scale(row1Fit, row1Fit);
    const r1Left = -row1W / 2;
    const pillH = 34 * s;

    targetCtx.fillStyle = pal.accentBg;
    targetCtx.strokeStyle = pal.accentBorder;
    targetCtx.lineWidth = Math.max(1, 1.2 * s);
    targetCtx.beginPath();
    if (typeof targetCtx.roundRect === 'function') {
      targetCtx.roundRect(r1Left, -pillH / 2, badgeW, pillH, 999);
    } else {
      targetCtx.rect(r1Left, -pillH / 2, badgeW, pillH);
    }
    targetCtx.fill();
    targetCtx.stroke();

    targetCtx.textAlign = 'center';
    targetCtx.textBaseline = 'middle';
    targetCtx.fillStyle = pal.accent;
    targetCtx.font = badgeFont;
    targetCtx.fillText(badgeLabel, r1Left + badgeW / 2, 0.5 * s);

    targetCtx.textAlign = 'left';
    targetCtx.fillStyle = pal.muted;
    targetCtx.font = metaFont;
    targetCtx.fillText(metaLabel, r1Left + badgeW + row1Gap, 0.5 * s);
    targetCtx.restore();

    // Fila 2: Fórmula principal con límites reales de sumatoria (K y |k|≤max)
    drawHeroFourierEquation(targetCtx, cx, by + 118 * s, s, maxInnerW, telemetry, pal);

    // Divisor sutil entre ecuación general y términos reales de la figura
    targetCtx.strokeStyle = pal.divider;
    targetCtx.lineWidth = Math.max(1, 1 * s);
    targetCtx.beginPath();
    targetCtx.moveTo(bx + 24 * s, by + 188 * s);
    targetCtx.lineTo(bx + cardW - 24 * s, by + 188 * s);
    targetCtx.stroke();

    // Fila 3: Términos dominantes reales calculados para esta figura específica
    drawDominantExpansionLine(targetCtx, cx, by + 219 * s, s, maxInnerW, telemetry, pal);
  } else if (isProgressive && stageInfo) {
    const badgeText = `Etapa ${stageInfo.stageIndex + 1}/${stageInfo.stageCount} · ${stageInfo.stage.label} · Trazo ${drawPct}%`;
    const badgeMeasure = `Etapa ${stageInfo.stageIndex + 1}/${stageInfo.stageCount} · ${stageInfo.stage.label} · Trazo 100%`;
    const badgeFont = `700 ${Math.round(24 * s)}px "JetBrains Mono", ui-monospace, Menlo, monospace`;
    targetCtx.font = badgeFont;
    const tw = Math.min(
      width * 0.92,
      Math.max(
        targetCtx.measureText(badgeText).width,
        targetCtx.measureText(badgeMeasure).width,
      ) + 38 * s,
    );
    const bh = 52 * s;
    const bx = cx - tw / 2;
    const cyPill = (isTallPortrait ? 52 : 42) * s;
    const by = cyPill - bh / 2;

    targetCtx.fillStyle = pal.cardFill;
    targetCtx.strokeStyle = pal.cardBorder;
    targetCtx.lineWidth = Math.max(1, 1.3 * s);
    targetCtx.beginPath();
    if (typeof targetCtx.roundRect === 'function') targetCtx.roundRect(bx, by, tw, bh, 999);
    else targetCtx.rect(bx, by, tw, bh);
    targetCtx.fill();
    targetCtx.stroke();

    targetCtx.textAlign = 'center';
    targetCtx.textBaseline = 'middle';
    targetCtx.fillStyle = pal.fg;
    targetCtx.fillText(badgeText, cx, cyPill + 0.5 * s, tw - 24 * s);
  }
  targetCtx.restore();
}

function appendShapeLoopSubpath(
  cctx: CanvasRenderingContext2D,
  exactPts: ReadonlyArray<ExactPointSample> | null,
  startIdx: number,
  endIdx: number,
  fallbackPts: ReadonlyArray<Point2D>,
): void {
  if (exactPts && startIdx >= 0 && endIdx - startIdx >= 2) {
    cctx.moveTo(exactPts[startIdx].x, exactPts[startIdx].y);
    for (let i = startIdx + 1; i <= endIdx; i++) {
      cctx.lineTo(exactPts[i].x, exactPts[i].y);
    }
    cctx.closePath();
    return;
  }
  if (fallbackPts && fallbackPts.length >= 3) {
    cctx.moveTo(fallbackPts[0].x, fallbackPts[0].y);
    for (let i = 1; i < fallbackPts.length; i++) {
      cctx.lineTo(fallbackPts[i].x, fallbackPts[i].y);
    }
    cctx.closePath();
  }
}

function drawCompletedFourierShapesTo(
  targetCtx: CanvasRenderingContext2D,
  stage: FourierStage | null,
  stageLocalProg: number,
  fillAlpha: number,
  renderMode: RenderMode,
  sharpCanvas: HTMLCanvasElement,
  compCanvas: HTMLCanvasElement,
  compCtx: CanvasRenderingContext2D,
  bufW: number,
  bufH: number,
  scale: number,
): void {
  const vectorShapes = stage && stage.vectorShapes ? stage.vectorShapes : null;
  if (!vectorShapes || vectorShapes.length === 0 || isNoFillRenderMode(renderMode) || fillAlpha <= 0) return;
  const arms = stage!.arms;

  if (renderMode === 'photo_exact') {
    compCtx.save();
    compCtx.setTransform(1, 0, 0, 1, 0, 0);
    compCtx.clearRect(0, 0, bufW, bufH);
    compCtx.setTransform(scale, 0, 0, scale, 0, 0);

    let hasAny = false;
    for (let i = 0; i < vectorShapes.length; i++) {
      const sh = vectorShapes[i];
      if (stageLocalProg < sh.closeProg) continue;
      hasAny = true;
      const bloomSpan = Math.min(0.024, Math.max(0.002, (0.995 - sh.closeProg) * 0.5));
      const fade =
        stageLocalProg >= 0.995 ? 1.0 : Math.min(1.0, Math.max(0.18, (stageLocalProg - sh.closeProg) / bloomSpan));
      const armPts = arms[sh.armIndex] ? arms[sh.armIndex].exactPoints : null;

      compCtx.beginPath();
      appendShapeLoopSubpath(compCtx, armPts, sh.outerStart, sh.outerEnd, sh.fallbackOuter);
      for (let h = 0; h < sh.holeRanges.length; h++) {
        const hr = sh.holeRanges[h];
        appendShapeLoopSubpath(compCtx, armPts, hr.start, hr.end, hr.fallback);
      }
      compCtx.fillStyle = `rgba(255, 255, 255, ${fade.toFixed(3)})`;
      compCtx.fill('evenodd');
    }

    if (hasAny) {
      compCtx.setTransform(1, 0, 0, 1, 0, 0);
      compCtx.globalCompositeOperation = 'source-in';
      compCtx.drawImage(sharpCanvas, 0, 0);
      compCtx.globalCompositeOperation = 'source-over';
    }
    compCtx.restore();

    if (hasAny) {
      targetCtx.save();
      targetCtx.globalAlpha = fillAlpha;
      targetCtx.drawImage(compCanvas, 0, 0);
      targetCtx.restore();
    }
    return;
  }

  targetCtx.save();
  targetCtx.setTransform(scale, 0, 0, scale, 0, 0);
  for (let i = 0; i < vectorShapes.length; i++) {
    const sh = vectorShapes[i];
    if (stageLocalProg < sh.closeProg) continue;
    const bloomSpan = Math.min(0.024, Math.max(0.002, (0.995 - sh.closeProg) * 0.5));
    const fade =
      stageLocalProg >= 0.995 ? 1.0 : Math.min(1.0, Math.max(0.18, (stageLocalProg - sh.closeProg) / bloomSpan));
    const armPts = arms[sh.armIndex] ? arms[sh.armIndex].exactPoints : null;

    targetCtx.beginPath();
    appendShapeLoopSubpath(targetCtx, armPts, sh.outerStart, sh.outerEnd, sh.fallbackOuter);
    for (let h = 0; h < sh.holeRanges.length; h++) {
      const hr = sh.holeRanges[h];
      appendShapeLoopSubpath(targetCtx, armPts, hr.start, hr.end, hr.fallback);
    }
    targetCtx.globalAlpha = fillAlpha * fade;
    targetCtx.fillStyle = sh.fillColor;
    targetCtx.fill('evenodd');
  }
  targetCtx.restore();
}

export interface CompositeFrameOptions {
  targetCtx: CanvasRenderingContext2D;
  linesCanvas: HTMLCanvasElement;
  sharpCanvas: HTMLCanvasElement;
  compCanvas: HTMLCanvasElement;
  compCtx: CanvasRenderingContext2D;
  bufW: number;
  bufH: number;
  logicalW: number;
  logicalH: number;
  scale: number;
  progress: number;
  fillAlpha: number;
  circleAlpha: number;
  renderMode: RenderMode;
  canvasBg: string;
  showGhost: boolean;
  showFormula: boolean;
  stageInfo: ResolvedTimeline | null;
  fallbackArms: ReadonlyArray<ArmSnapshot>;
  energyPct: number;
}

export function renderCompositeFrame(opts: CompositeFrameOptions): void {
  const {
    targetCtx,
    linesCanvas,
    sharpCanvas,
    compCanvas,
    compCtx,
    bufW,
    bufH,
    logicalW,
    logicalH,
    scale,
    progress,
    fillAlpha,
    circleAlpha,
    renderMode,
    canvasBg,
    showGhost,
    showFormula,
    stageInfo,
    fallbackArms,
    energyPct,
  } = opts;

  const st = stageInfo ? stageInfo.stage : null;
  const stageLocalProg = stageInfo ? stageInfo.localProg : progress;
  const isFinalStage = !st || st.isFinal;
  const activeArms = st ? st.arms : fallbackArms;
  const uiScale = Math.min(logicalW / 720, logicalH / 760);

  targetCtx.save();
  targetCtx.setTransform(1, 0, 0, 1, 0, 0);
  targetCtx.fillStyle = canvasBg;
  targetCtx.fillRect(0, 0, bufW, bufH);

  if (showGhost && isFinalStage && !isNoFillRenderMode(renderMode)) {
    targetCtx.save();
    targetCtx.globalAlpha = 0.28;
    targetCtx.drawImage(sharpCanvas, 0, 0);
    targetCtx.restore();
  }

  if (isFinalStage && !isNoFillRenderMode(renderMode) && fillAlpha > 0) {
    drawCompletedFourierShapesTo(
      targetCtx,
      st,
      stageLocalProg,
      fillAlpha,
      renderMode,
      sharpCanvas,
      compCanvas,
      compCtx,
      bufW,
      bufH,
      scale,
    );
  }

  const linesAlpha =
    !isFinalStage && stageInfo?.isHolding && stageInfo.holdProg > 0.82
      ? Math.max(0.12, 1 - (stageInfo.holdProg - 0.82) / 0.18)
      : 1.0;
  if (linesAlpha < 0.999) {
    targetCtx.save();
    targetCtx.globalAlpha = linesAlpha;
    targetCtx.drawImage(linesCanvas, 0, 0);
    targetCtx.restore();
  } else {
    targetCtx.drawImage(linesCanvas, 0, 0);
  }
  targetCtx.restore();

  targetCtx.save();
  targetCtx.setTransform(scale, 0, 0, scale, 0, 0);

  const isLightBg = isLightCanvasBg(canvasBg);
  const fadeAtEnd = stageInfo?.isHolding
    ? Math.max(0, 1 - stageInfo.holdProg / 0.25)
    : !isFinalStage
      ? 1.0
      : stageLocalProg >= 0.996
        ? 0
        : stageLocalProg > 0.96
          ? Math.max(0, (0.996 - stageLocalProg) / 0.036)
          : 1.0;

  if (circleAlpha > 0 && fadeAtEnd > 0.01 && activeArms.length > 0) {
    const t = stageLocalProg * 2 * Math.PI;
    targetCtx.save();
    const strokeRgb = isLightBg ? '15, 23, 42' : '240, 248, 255';
    const armCount = activeArms.length;

    for (let a = 0; a < armCount; a++) {
      const arm = activeArms[a];
      const maxAcAmp = arm.epicycles.length > 1 ? arm.epicycles[1].amp : 0;
      const budget = getEpicycleVisualBudget(a, armCount, arm.epicycles.length, maxAcAmp, uiScale);
      let x = 0;
      let y = 0;
      const joints: Array<{ prevX: number; prevY: number; x: number; y: number; amp: number }> = [];

      for (let i = 0; i < arm.epicycles.length; i++) {
        const e = arm.epicycles[i];
        const prevX = x;
        const prevY = y;
        const ang = e.freq * t + e.phase;
        x += e.amp * Math.cos(ang);
        y += e.amp * Math.sin(ang);
        if (i > 0 && i < budget.maxVisual && e.amp > budget.minAmpJoint) {
          joints.push({ prevX, prevY, x, y, amp: e.amp });
        }
      }

      const ringAlpha = Math.min(0.95, circleAlpha * 0.62) * fadeAtEnd * budget.ringAlphaScale;
      targetCtx.strokeStyle = `rgba(${strokeRgb}, ${ringAlpha.toFixed(3)})`;
      targetCtx.lineWidth = (a === 0 ? 1.95 : 1.45) * uiScale;
      for (let i = 0; i < joints.length; i++) {
        const j = joints[i];
        if (j.amp > budget.minAmpCircle) {
          targetCtx.beginPath();
          targetCtx.arc(j.prevX, j.prevY, j.amp, 0, Math.PI * 2);
          targetCtx.stroke();
        }
      }

      const spokeAlpha = Math.min(0.98, circleAlpha * 0.92) * fadeAtEnd * budget.spokeAlphaScale;
      targetCtx.strokeStyle = `rgba(${strokeRgb}, ${spokeAlpha.toFixed(3)})`;
      targetCtx.lineWidth = (a === 0 ? 2.15 : 1.65) * uiScale;
      targetCtx.beginPath();
      for (let i = 0; i < joints.length; i++) {
        targetCtx.moveTo(joints[i].prevX, joints[i].prevY);
        targetCtx.lineTo(joints[i].x, joints[i].y);
      }
      targetCtx.stroke();

      const dotAlpha = Math.min(0.98, circleAlpha * 0.96) * fadeAtEnd * budget.spokeAlphaScale;
      targetCtx.fillStyle = `rgba(${strokeRgb}, ${dotAlpha.toFixed(3)})`;
      const maxDots = Math.min(joints.length, a === 0 ? 9 : 5);
      for (let i = 0; i < maxDots; i++) {
        targetCtx.beginPath();
        targetCtx.arc(joints[i].x, joints[i].y, (a === 0 ? 2.8 : 2.3) * uiScale, 0, Math.PI * 2);
        targetCtx.fill();
      }

      targetCtx.save();
      targetCtx.globalAlpha = fadeAtEnd;
      targetCtx.fillStyle = arm.tipColor;
      targetCtx.beginPath();
      targetCtx.arc(x, y, budget.tipRadius, 0, Math.PI * 2);
      targetCtx.fill();
      targetCtx.restore();
    }
    targetCtx.restore();
  }

  drawFormulaBannerTo(targetCtx, logicalW, logicalH, canvasBg, showFormula, stageInfo, fallbackArms, energyPct);
  targetCtx.restore();
}

export function renderSourcePreviewTab(
  targetCtx: CanvasRenderingContext2D,
  bufW: number,
  bufH: number,
  logicalW: number,
  logicalH: number,
  scale: number,
  viewTab: StageTab,
  isPeekingOriginal: boolean,
  sourceCanvas: HTMLCanvasElement | null,
  extraction: ExtractionResult | null,
  canvasBg: string,
  revealMode: string,
  showFormula: boolean,
  renderMode: RenderMode,
  colorPref: string,
  fillAlpha: number,
  strokeW: number,
): MaskViewLayout | null {
  targetCtx.save();
  targetCtx.setTransform(1, 0, 0, 1, 0, 0);
  targetCtx.fillStyle = canvasBg;
  targetCtx.fillRect(0, 0, bufW, bufH);
  targetCtx.restore();
  if (!sourceCanvas) return null;

  targetCtx.save();
  targetCtx.setTransform(scale, 0, 0, scale, 0, 0);

  const baseTop = computeStageTopPad(logicalW, logicalH, revealMode, showFormula);
  const topPad = viewTab === 'mask' ? Math.max(baseTop, logicalH * 0.085) : baseTop;
  const availW = logicalW * 0.88;
  const availH = logicalH - topPad - logicalH * 0.05;
  const uiScale = Math.min(logicalW / 720, logicalH / 760);
  const effectiveTab = viewTab === 'mask' && isPeekingOriginal ? 'original' : viewTab;

  let maskLayout: MaskViewLayout | null = null;
  if (extraction) {
    const { pw, ph } = extraction;
    const sc = Math.min(availW / pw, availH / ph);
    maskLayout = {
      pw,
      ph,
      sc,
      ox: (logicalW - pw * sc) / 2,
      oy: topPad + (availH - ph * sc) / 2,
      logicalW,
      logicalH,
    };
  }

  if (effectiveTab === 'original' || !extraction) {
    const sw = sourceCanvas.width;
    const sh = sourceCanvas.height;
    const sc = Math.min(availW / sw, availH / sh);
    const ox = (logicalW - sw * sc) / 2;
    const oy = topPad + (availH - sh * sc) / 2;
    targetCtx.imageSmoothingEnabled = true;
    targetCtx.imageSmoothingQuality = 'high';
    targetCtx.drawImage(sourceCanvas, ox, oy, sw * sc, sh * sc);
    targetCtx.restore();
    return maskLayout || { pw: sw, ph: sh, sc, ox, oy, logicalW, logicalH };
  }

  const { pw, ph, posterCanvas, filledShapes = [] } = extraction;
  const sc = Math.min(availW / pw, availH / ph);
  const ox = (logicalW - pw * sc) / 2;
  const oy = topPad + (availH - ph * sc) / 2;
  maskLayout = { pw, ph, sc, ox, oy, logicalW, logicalH };

  const isDarkBg = !isLightCanvasBg(canvasBg);
  const boxW = pw * sc;
  const boxH = ph * sc;
  const tileSize = Math.max(14 * uiScale, Math.min(boxW, boxH) / 16);

  targetCtx.save();
  targetCtx.beginPath();
  targetCtx.rect(ox, oy, boxW, boxH);
  targetCtx.clip();
  targetCtx.fillStyle = isDarkBg ? 'rgba(148, 163, 184, 0.08)' : 'rgba(15, 23, 42, 0.06)';
  for (let gy = 0; gy < boxH; gy += tileSize) {
    const row = Math.floor(gy / tileSize);
    for (let gx = 0; gx < boxW; gx += tileSize) {
      const col = Math.floor(gx / tileSize);
      if (((row + col) & 1) === 0) {
        targetCtx.fillRect(ox + gx, oy + gy, tileSize, tileSize);
      }
    }
  }
  targetCtx.restore();

  targetCtx.save();
  targetCtx.strokeStyle = isDarkBg ? 'rgba(148, 163, 184, 0.22)' : 'rgba(15, 23, 42, 0.18)';
  targetCtx.lineWidth = Math.max(1, uiScale);
  targetCtx.setLineDash([6 * uiScale, 5 * uiScale]);
  targetCtx.strokeRect(ox, oy, boxW, boxH);
  targetCtx.restore();

  if (renderMode === 'tiktok_exact' && filledShapes.length > 0 && fillAlpha > 0.01) {
    targetCtx.save();
    targetCtx.globalAlpha = fillAlpha;
    for (let s = 0; s < filledShapes.length; s++) {
      const sh = filledShapes[s];
      if (!sh.outerLoop || sh.outerLoop.length < 3) continue;
      targetCtx.beginPath();
      targetCtx.moveTo(sh.outerLoop[0].x * sc + ox, sh.outerLoop[0].y * sc + oy);
      for (let k = 1; k < sh.outerLoop.length; k++) {
        targetCtx.lineTo(sh.outerLoop[k].x * sc + ox, sh.outerLoop[k].y * sc + oy);
      }
      targetCtx.closePath();
      if (sh.holes) {
        for (let h = 0; h < sh.holes.length; h++) {
          const hole = sh.holes[h];
          if (!hole || hole.length < 3) continue;
          targetCtx.moveTo(hole[0].x * sc + ox, hole[0].y * sc + oy);
          for (let k = 1; k < hole.length; k++) {
            targetCtx.lineTo(hole[k].x * sc + ox, hole[k].y * sc + oy);
          }
          targetCtx.closePath();
        }
      }
      targetCtx.fillStyle = sh.fillColor;
      targetCtx.fill('evenodd');
    }
    targetCtx.restore();
  } else if (renderMode === 'photo_exact' && fillAlpha > 0.01 && posterCanvas) {
    targetCtx.save();
    targetCtx.globalAlpha = fillAlpha;
    targetCtx.imageSmoothingEnabled = true;
    targetCtx.imageSmoothingQuality = 'high';
    targetCtx.drawImage(posterCanvas, ox, oy, boxW, boxH);
    targetCtx.restore();
  }

  targetCtx.lineWidth = Math.max(0.8 * uiScale, strokeW * uiScale);
  strokeExtractionVectorsTo(targetCtx, extraction, sc, ox, oy, colorPref, renderMode, canvasBg, fillAlpha);
  targetCtx.restore();
  return maskLayout;
}

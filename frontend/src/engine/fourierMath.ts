import type {
  ArmSnapshot,
  BuiltFourierPipeline,
  EpicycleTerm,
  ExactPointSample,
  FilledShape,
  FourierStage,
  Point2D,
  PolylineSegment,
  RawPathPoint,
  RenderMode,
  RevealMode,
  SpectrumStats,
  StageVectorShape,
  TraceMode,
  VertexMeta,
} from '../types/fourier';
import { batchComputeViaBackend } from './apiBridge';

export const SINGLE_CYCLE_STEPS = 4096;
export const MULTI_CYCLE_STEPS = 1024;

export const TIP_PALETTE = [
  '#38bdf8',
  '#f43f5e',
  '#a855f7',
  '#10b981',
  '#f59e0b',
  '#ec4899',
  '#22d3ee',
  '#84cc16',
];

export function isNoFillRenderMode(mode: RenderMode): boolean {
  return mode === 'vectors_only' || mode === 'silhouette_only';
}

/** Calcula el margen superior reservado para el banner de fórmula o etapa sin invadir la figura. */
export function computeStageTopPad(
  logicalW: number,
  logicalH: number,
  revealMode: string,
  showFormula: boolean,
): number {
  if (showFormula) {
    const isTallPortrait = logicalH / Math.max(1, logicalW) >= 1.25;
    return logicalH * (isTallPortrait ? 0.17 : 0.2);
  }
  if (revealMode === 'progressive') {
    return logicalH * 0.088;
  }
  return logicalH * 0.05;
}

export interface FormulaDominantTerm {
  k: number;
  normAmp: number;
  phaseRad: number;
}

export interface FigureFormulaTelemetry {
  armCount: number;
  totalAc: number;
  maxAbsK: number;
  dominantTerms: FormulaDominantTerm[];
}

/** Extrae el conteo activo y los armónicos dominantes normalizados de la figura actual. */
export function buildFigureFormulaTelemetry(
  activeArms: ReadonlyArray<ArmSnapshot>,
  maxTerms = 3,
): FigureFormulaTelemetry {
  let totalAc = 0;
  let maxAbsK = 0;
  let leadArm: ArmSnapshot | null = null;
  let leadAcEnergy = -1;

  for (let a = 0; a < activeArms.length; a++) {
    const ep = activeArms[a].epicycles;
    let acEnergy = 0;
    let acCount = 0;
    for (let i = 0; i < ep.length; i++) {
      const term = ep[i];
      if (term.k === 0) continue;
      acCount++;
      const absK = Math.abs(term.k);
      if (absK > maxAbsK) maxAbsK = absK;
      acEnergy += term.amp * term.amp;
    }
    totalAc += acCount;
    if (acEnergy > leadAcEnergy) {
      leadAcEnergy = acEnergy;
      leadArm = activeArms[a];
    }
  }

  const dominantTerms: FormulaDominantTerm[] = [];
  if (leadArm && leadAcEnergy > 1e-12) {
    const rmsRadius = Math.sqrt(leadAcEnergy);
    const acOnly = leadArm.epicycles.filter((e) => e.k !== 0 && e.amp > 1e-6);
    acOnly.sort((a, b) => b.amp - a.amp);
    const limit = Math.min(maxTerms, acOnly.length);
    for (let i = 0; i < limit; i++) {
      const t = acOnly[i];
      let ph = t.phase % (2 * Math.PI);
      if (ph > Math.PI) ph -= 2 * Math.PI;
      if (ph <= -Math.PI) ph += 2 * Math.PI;
      dominantTerms.push({
        k: t.k,
        normAmp: t.amp / rmsRadius,
        phaseRad: ph,
      });
    }
  }

  return {
    armCount: activeArms.length,
    totalAc,
    maxAbsK,
    dominantTerms,
  };
}

export function parseCssHexLum(hex: string): number {
  if (typeof hex !== 'string') return 4.5;
  const clean = hex.trim().replace('#', '');
  if (clean.length === 3) {
    const r = parseInt(clean[0] + clean[0], 16);
    const g = parseInt(clean[1] + clean[1], 16);
    const b = parseInt(clean[2] + clean[2], 16);
    return 0.299 * r + 0.587 * g + 0.114 * b;
  }
  if (clean.length === 6) {
    const r = parseInt(clean.slice(0, 2), 16);
    const g = parseInt(clean.slice(2, 4), 16);
    const b = parseInt(clean.slice(4, 6), 16);
    return 0.299 * r + 0.587 * g + 0.114 * b;
  }
  return 4.5;
}

export function resolveSegmentStrokeColor(
  seg: VertexMeta,
  colorPref: string,
  renderMode: RenderMode,
  canvasBg: string,
  fillAlpha = 0.95,
): string {
  if (colorPref === 'none' && !isNoFillRenderMode(renderMode)) return 'none';
  if (colorPref === 'white') return '#f8fafc';
  if (colorPref === 'cyan') return '#22d3ee';
  if (colorPref === 'coral') return '#fb7185';
  if (colorPref && colorPref[0] === '#') return colorPref;
  if (colorPref === 'image') return seg.imgColor;

  const canvasBgLum = parseCssHexLum(canvasBg);
  const isDarkBg = canvasBgLum < 128;
  const effFill = isNoFillRenderMode(renderMode) ? 0 : Math.max(0, Math.min(1, fillAlpha));
  const bgFrac = typeof seg.bgFrac === 'number' ? seg.bgFrac : 0;

  if (isNoFillRenderMode(renderMode) || effFill < 0.25 || bgFrac >= 0.54) {
    return isDarkBg ? '#f8fafc' : '#0f172a';
  }

  const rawFgLum = typeof seg.fgMeanLum === 'number' ? seg.fgMeanLum : seg.localLum;
  const insideLum = rawFgLum * effFill + canvasBgLum * (1 - effFill);

  if (bgFrac >= 0.22) {
    if (!isDarkBg) return '#0f172a';
    return insideLum >= 175 ? '#0b0e14' : '#e2e8f0';
  }

  const strokeLum = typeof seg.localLum === 'number' ? seg.localLum : insideLum;
  const isLightStrokeOnDark = strokeLum >= rawFgLum + 18 && rawFgLum < 120;
  return insideLum < 46 || isLightStrokeOnDark ? (isDarkBg ? '#e2e8f0' : '#f8fafc') : '#0b0e14';
}

export function fftRadix2(re: Float64Array, im: Float64Array, inverse = false): void {
  const n = re.length;
  for (let i = 1, j = 0; i < n; i++) {
    let bit = n >> 1;
    for (; j & bit; bit >>= 1) j ^= bit;
    j ^= bit;
    if (i < j) {
      const tr = re[i];
      const ti = im[i];
      re[i] = re[j];
      im[i] = im[j];
      re[j] = tr;
      im[j] = ti;
    }
  }

  const sign = inverse ? 1 : -1;
  for (let len = 2; len <= n; len <<= 1) {
    const ang = (sign * 2 * Math.PI) / len;
    const wlenRe = Math.cos(ang);
    const wlenIm = Math.sin(ang);
    const half = len >> 1;

    for (let i = 0; i < n; i += len) {
      let wRe = 1;
      let wIm = 0;
      for (let j = 0; j < half; j++) {
        const evenIdx = i + j;
        const oddIdx = evenIdx + half;
        const uRe = re[evenIdx];
        const uIm = im[evenIdx];
        const oRe = re[oddIdx];
        const oIm = im[oddIdx];
        const vRe = oRe * wRe - oIm * wIm;
        const vIm = oRe * wIm + oIm * wRe;
        re[evenIdx] = uRe + vRe;
        im[evenIdx] = uIm + vIm;
        re[oddIdx] = uRe - vRe;
        im[oddIdx] = uIm - vIm;
        const nextWRe = wRe * wlenRe - wIm * wlenIm;
        wIm = wRe * wlenIm + wIm * wlenRe;
        wRe = nextWRe;
      }
    }
  }
}

export interface Fft2DComputed {
  dc: EpicycleTerm;
  acSorted: EpicycleTerm[];
  epicycles: EpicycleTerm[];
  synRe: Float64Array;
  synIm: Float64Array;
  totalAcEnergy: number;
  keptAcEnergy: number;
  energyPct: number;
}

export function buildFftResultFromTerms(
  allTermsSorted: EpicycleTerm[],
  N: number,
  harmonicsRatio: number,
): Fft2DComputed {
  let dc: EpicycleTerm | null = null;
  const acSorted: EpicycleTerm[] = [];
  for (let i = 0; i < allTermsSorted.length; i++) {
    const t = allTermsSorted[i];
    if (t.k === 0 && !dc) dc = t;
    else acSorted.push(t);
  }
  if (!dc) {
    dc = { k: 0, freq: 0, re: 0, im: 0, amp: 0, phase: 0 };
  }
  acSorted.sort((a, b) => b.amp - a.amp);

  let totalAcEnergy = 0;
  for (let i = 0; i < acSorted.length; i++) {
    totalAcEnergy += acSorted[i].amp * acSorted[i].amp;
  }

  const ratio = Math.max(0.01, Math.min(1.0, harmonicsRatio));
  const keepCount = Math.max(1, Math.min(acSorted.length, Math.round(acSorted.length * ratio)));
  const keptAc = acSorted.slice(0, keepCount);

  let keptAcEnergy = 0;
  for (let i = 0; i < keptAc.length; i++) {
    keptAcEnergy += keptAc[i].amp * keptAc[i].amp;
  }
  const energyPct = totalAcEnergy > 1e-12 ? (keptAcEnergy / totalAcEnergy) * 100 : 100;

  const epicycles = [dc, ...keptAc];
  const syn = synthesizePartialEpicycles(epicycles, epicycles.length, N);

  return {
    dc,
    acSorted,
    epicycles,
    synRe: syn.synRe,
    synIm: syn.synIm,
    totalAcEnergy,
    keptAcEnergy,
    energyPct,
  };
}

export function computeFFT2DLocal(samples: ReadonlyArray<Point2D>, harmonicsRatio: number): Fft2DComputed {
  const N = samples.length;
  const re = new Float64Array(N);
  const im = new Float64Array(N);
  for (let i = 0; i < N; i++) {
    re[i] = samples[i].x;
    im[i] = samples[i].y;
  }
  fftRadix2(re, im, false);

  const invN = 1 / N;
  const allTerms: EpicycleTerm[] = new Array(N);
  for (let idx = 0; idx < N; idx++) {
    const k = idx <= N / 2 ? idx : idx - N;
    const cr = re[idx] * invN;
    const ci = im[idx] * invN;
    allTerms[idx] = {
      k,
      freq: k,
      re: cr,
      im: ci,
      amp: Math.hypot(cr, ci),
      phase: Math.atan2(ci, cr),
    };
  }
  return buildFftResultFromTerms(allTerms, N, harmonicsRatio);
}

export function synthesizePartialEpicycles(
  epicycles: ReadonlyArray<EpicycleTerm>,
  limitCount: number,
  N: number,
): { synRe: Float64Array; synIm: Float64Array; epicycles: EpicycleTerm[] } {
  const synRe = new Float64Array(N);
  const synIm = new Float64Array(N);
  const sliceLen = Math.min(limitCount, epicycles.length);
  const subset = epicycles.slice(0, sliceLen);

  for (let i = 0; i < subset.length; i++) {
    const e = subset[i];
    const rawIdx = e.k >= 0 ? e.k : e.k + N;
    if (rawIdx >= 0 && rawIdx < N) {
      synRe[rawIdx] += e.re * N;
      synIm[rawIdx] += e.im * N;
    }
  }
  fftRadix2(synRe, synIm, true);
  const invN = 1 / N;
  for (let i = 0; i < N; i++) {
    synRe[i] *= invN;
    synIm[i] *= invN;
  }
  return { synRe, synIm, epicycles: subset };
}

export function resamplePathByArcLength(
  rawPath: ReadonlyArray<RawPathPoint>,
  targetN: number,
  bridgeWeight = 0.45,
): ExactPointSample[] {
  if (rawPath.length === 0) return [];
  if (rawPath.length === 1) {
    return Array.from({ length: targetN }, () => ({ ...rawPath[0] }));
  }

  const dists = new Float64Array(rawPath.length);
  let total = 0;
  for (let i = 1; i < rawPath.length; i++) {
    const segD = Math.hypot(rawPath[i].x - rawPath[i - 1].x, rawPath[i].y - rawPath[i - 1].y);
    const weight = rawPath[i].penDown ? 1.0 : bridgeWeight;
    total += segD * weight;
    dists[i] = total;
  }

  if (total < 1e-6) {
    return Array.from({ length: targetN }, (_, i) => ({
      ...rawPath[Math.min(rawPath.length - 1, i)],
    }));
  }

  const step = total / targetN;
  const out: ExactPointSample[] = new Array(targetN);
  let ptr = 0;

  for (let i = 0; i < targetN; i++) {
    const targetD = i * step;
    while (ptr < rawPath.length - 2 && dists[ptr + 1] < targetD) ptr++;
    const span = dists[ptr + 1] - dists[ptr];
    const frac = span > 1e-6 ? Math.max(0, Math.min(1, (targetD - dists[ptr]) / span)) : 0;
    const p0 = rawPath[ptr];
    const p1 = rawPath[ptr + 1];
    const penDown = !!p1.penDown;
    out[i] = {
      x: p0.x + (p1.x - p0.x) * frac,
      y: p0.y + (p1.y - p0.y) * frac,
      penDown,
      isBridge: !penDown && !!(p0.isBridge || p1.isBridge),
      color: p1.color,
      segMeta: p1.segMeta || p0.segMeta || null,
      shapeLoopId: penDown && typeof p1.shapeLoopId === 'number' && p1.shapeLoopId >= 0 ? p1.shapeLoopId : -1,
    };
  }
  return out;
}

export interface InternalSegment {
  pts: Point2D[];
  ptsMeta?: VertexMeta[] | null;
  ptsColors?: string[] | null;
  cx: number;
  cy: number;
  color: string;
  segMeta: VertexMeta;
  isClosedLoop: boolean;
  shapeLoopId: number;
  shapeId?: number;
  loopRole?: 'outer' | 'hole';
  arcLen: number;
  used: boolean;
}

function measureTourJumpCost(tour: ReadonlyArray<InternalSegment>): number {
  const K = tour.length;
  if (K <= 1) return 0;
  let total = 0;
  for (let i = 0; i < K; i++) {
    const curEnd = tour[i].pts[tour[i].pts.length - 1];
    const nxtStart = tour[(i + 1) % K].pts[0];
    total += Math.hypot(nxtStart.x - curEnd.x, nxtStart.y - curEnd.y);
  }
  return total;
}

export function orderSegmentsWithTsp2OptLocal(segs: InternalSegment[]): {
  tour: InternalSegment[];
  rawDist: number;
  optDist: number;
} {
  const K = segs.length;
  if (K <= 1) return { tour: segs.slice(), rawDist: 0, optDist: 0 };

  const sorted = segs.slice().sort((a, b) => a.cy - b.cy || a.cx - b.cx);
  for (let i = 0; i < sorted.length; i++) sorted[i].used = false;
  const rawDist = measureTourJumpCost(sorted);

  const tour: InternalSegment[] = [sorted[0]];
  sorted[0].used = true;

  for (let step = 1; step < K; step++) {
    const prevPts = tour[tour.length - 1].pts;
    const curEnd = prevPts[prevPts.length - 1];
    let bestIdx = -1;
    let bestDist = Infinity;
    let flip = false;

    for (let i = 0; i < K; i++) {
      if (sorted[i].used) continue;
      const pts = sorted[i].pts;
      const dStart = Math.hypot(curEnd.x - pts[0].x, curEnd.y - pts[0].y);
      const dEnd = Math.hypot(curEnd.x - pts[pts.length - 1].x, curEnd.y - pts[pts.length - 1].y);
      if (dStart < bestDist) {
        bestDist = dStart;
        bestIdx = i;
        flip = false;
      }
      if (dEnd < bestDist) {
        bestDist = dEnd;
        bestIdx = i;
        flip = true;
      }
    }
    if (bestIdx < 0) break;
    if (flip) sorted[bestIdx].pts.reverse();
    sorted[bestIdx].used = true;
    tour.push(sorted[bestIdx]);
  }

  if (K < 4 || K > 650) {
    return { tour, rawDist, optDist: measureTourJumpCost(tour) };
  }

  const ptDist = (a: Point2D, b: Point2D) => Math.hypot(a.x - b.x, a.y - b.y);
  for (let pass = 0; pass < 32; pass++) {
    let improved = false;

    for (let k = 0; k < K; k++) {
      const prev = tour[(k - 1 + K) % K].pts;
      const cur = tour[k].pts;
      const next = tour[(k + 1) % K].pts;
      const pEnd = prev[prev.length - 1];
      const nStart = next[0];
      const cStart = cur[0];
      const cEnd = cur[cur.length - 1];
      const costKeep = ptDist(pEnd, cStart) + ptDist(cEnd, nStart);
      const costFlip = ptDist(pEnd, cEnd) + ptDist(cStart, nStart);
      if (costFlip + 0.25 < costKeep) {
        cur.reverse();
        improved = true;
      }
    }

    for (let i = 0; i < K - 1; i++) {
      for (let j = i + 1; j < K; j++) {
        if (i === 0 && j >= K - 2) continue;
        if (j - i >= K - 2) continue;
        const prevPts = tour[(i - 1 + K) % K].pts;
        const firstPts = tour[i].pts;
        const lastPts = tour[j].pts;
        const nextPts = tour[(j + 1) % K].pts;

        const a = prevPts[prevPts.length - 1];
        const b = firstPts[0];
        const c = lastPts[lastPts.length - 1];
        const d = nextPts[0];

        const curCost = ptDist(a, b) + ptDist(c, d);
        const newCost = ptDist(a, c) + ptDist(b, d);
        if (newCost + 0.5 < curCost) {
          let lo = i;
          let hi = j;
          while (lo < hi) {
            const tmp = tour[lo];
            tour[lo] = tour[hi];
            tour[hi] = tmp;
            tour[lo].pts.reverse();
            tour[hi].pts.reverse();
            lo++;
            hi--;
          }
          if (lo === hi) tour[lo].pts.reverse();
          improved = true;
        }
      }
    }

    if (!improved) break;
  }

  return { tour, rawDist, optDist: measureTourJumpCost(tour) };
}

function rotateClosedSegmentToNearest(seg: InternalSegment, targetPt: Point2D | null): void {
  if (!seg.isClosedLoop || seg.pts.length < 4 || !targetPt) return;
  const ringLen = seg.pts.length - 1;
  let bestIdx = 0;
  let bestD2 = Infinity;
  for (let i = 0; i < ringLen; i++) {
    const dx = seg.pts[i].x - targetPt.x;
    const dy = seg.pts[i].y - targetPt.y;
    const d2 = dx * dx + dy * dy;
    if (d2 < bestD2) {
      bestD2 = d2;
      bestIdx = i;
    }
  }
  if (bestIdx === 0) return;

  const rotPts: Point2D[] = new Array(ringLen + 1);
  const rotMeta: VertexMeta[] | null = seg.ptsMeta ? new Array(ringLen + 1) : null;
  const rotCols: string[] | null = seg.ptsColors ? new Array(ringLen + 1) : null;
  for (let i = 0; i < ringLen; i++) {
    const src = (bestIdx + i) % ringLen;
    rotPts[i] = seg.pts[src];
    if (rotMeta && seg.ptsMeta) rotMeta[i] = seg.ptsMeta[src];
    if (rotCols && seg.ptsColors) rotCols[i] = seg.ptsColors[src];
  }
  rotPts[ringLen] = { x: rotPts[0].x, y: rotPts[0].y };
  if (rotMeta) rotMeta[ringLen] = rotMeta[0];
  if (rotCols) rotCols[ringLen] = rotCols[0];
  seg.pts = rotPts;
  if (rotMeta) seg.ptsMeta = rotMeta;
  if (rotCols) seg.ptsColors = rotCols;
}

function computeSegArcLength(pts: ReadonlyArray<Point2D>): number {
  let len = 0;
  for (let i = 1; i < pts.length; i++) {
    len += Math.hypot(pts[i].x - pts[i - 1].x, pts[i].y - pts[i - 1].y);
  }
  return len;
}

export function buildRawClosedPathFromSegments(
  list: ReadonlyArray<InternalSegment>,
  isSingleMode: boolean,
): RawPathPoint[] {
  const rawPath: RawPathPoint[] = [];
  const maxJumpSteps = isSingleMode ? 24 : 10;
  const stepDiv = isSingleMode ? 14 : 20;

  for (let s = 0; s < list.length; s++) {
    const seg = list[s];
    const prevSeg = s > 0 ? list[s - 1] : null;
    const baseMeta = seg.segMeta || null;
    const firstMeta = seg.ptsMeta && seg.ptsMeta[0] ? seg.ptsMeta[0] : baseMeta;
    const firstColor = seg.ptsColors && seg.ptsColors[0] ? seg.ptsColors[0] : seg.color;
    let isMicroJoin = false;
    let hasBridgeGap = false;
    if (s > 0 && rawPath.length > 0) {
      const prevEnd = rawPath[rawPath.length - 1];
      const nextStart = seg.pts[0];
      const dist = Math.hypot(nextStart.x - prevEnd.x, nextStart.y - prevEnd.y);
      const allowJoin = !seg.isClosedLoop && !(prevSeg && prevSeg.isClosedLoop);
      isMicroJoin = allowJoin && dist <= 7.5 && prevEnd.color === firstColor;
      hasBridgeGap = !isMicroJoin && dist > 3.5;
      if (hasBridgeGap) {
        const jumpSteps = Math.min(maxJumpSteps, Math.max(2, Math.floor(dist / stepDiv)));
        for (let j = 1; j <= jumpSteps; j++) {
          const frac = j / (jumpSteps + 1);
          rawPath.push({
            x: prevEnd.x + (nextStart.x - prevEnd.x) * frac,
            y: prevEnd.y + (nextStart.y - prevEnd.y) * frac,
            penDown: false,
            isBridge: true,
            color: firstColor,
            segMeta: firstMeta,
            shapeLoopId: -1,
          });
        }
      }
    }
    const loopId = typeof seg.shapeLoopId === 'number' ? seg.shapeLoopId : -1;
    for (let p = 0; p < seg.pts.length; p++) {
      const vMeta = seg.ptsMeta && seg.ptsMeta[p] ? seg.ptsMeta[p] : baseMeta;
      const vColor = seg.ptsColors && seg.ptsColors[p] ? seg.ptsColors[p] : seg.color;
      rawPath.push({
        x: seg.pts[p].x,
        y: seg.pts[p].y,
        penDown: p > 0 || isMicroJoin,
        isBridge: p === 0 && hasBridgeGap,
        color: vColor,
        segMeta: vMeta,
        shapeLoopId: p > 0 && loopId >= 0 ? loopId : -1,
      });
    }
  }

  if (rawPath.length > 2) {
    const first = rawPath[0];
    const last = rawPath[rawPath.length - 1];
    const closeDist = Math.hypot(first.x - last.x, first.y - last.y);
    if (closeDist > 3.5) {
      const closeSteps = Math.min(maxJumpSteps, Math.max(2, Math.floor(closeDist / stepDiv)));
      for (let j = 1; j <= closeSteps; j++) {
        const frac = j / (closeSteps + 1);
        rawPath.push({
          x: last.x + (first.x - last.x) * frac,
          y: last.y + (first.y - last.y) * frac,
          penDown: false,
          isBridge: true,
          color: first.color,
          segMeta: first.segMeta || null,
          shapeLoopId: -1,
        });
      }
    }
  }
  return rawPath;
}

export interface ComputeStagesOptions {
  traceMode: TraceMode;
  numArms: number;
  harmonicsRatio: number;
  revealMode: RevealMode;
  toScale: number;
  offX: number;
  offY: number;
  colorPref: string;
  renderMode: RenderMode;
  canvasBg: string;
  fillAlpha?: number;
  filledShapes?: FilledShape[];
  useNativeCBackend?: boolean;
}

interface ShapeMetaSummary {
  id: number;
  fillColor: string;
  depth: number;
  area: number;
  outerLoopId: number;
  holeLoopIds: number[];
  fallbackOuter: Point2D[];
  fallbackHoles: Point2D[][];
}

interface ShapeUnit {
  depth: number;
  area: number;
  cx: number;
  cy: number;
  unitLen: number;
  segs: InternalSegment[];
}

interface GeoClusterItem {
  shapeUnits: ShapeUnit[];
  detailSegs: InternalSegment[];
  arcLen: number;
  minX: number;
  minY: number;
  maxX: number;
  maxY: number;
  samples: Point2D[];
}

function stitchShapeUnitsAndDetailTour(
  shapeUnits: ReadonlyArray<ShapeUnit>,
  detailTour: ReadonlyArray<InternalSegment>,
): InternalSegment[] {
  const ordered: InternalSegment[] = [];
  const maxDepth = shapeUnits.reduce((mx, u) => Math.max(mx, u.depth), -1);
  let curAnchor: Point2D | null = null;

  for (let d = 0; d <= maxDepth; d++) {
    const layerUnits = shapeUnits.filter((u) => u.depth === d);
    layerUnits.sort((a, b) => b.area - a.area);
    const usedUnit = new Uint8Array(layerUnits.length);

    for (let step = 0; step < layerUnits.length; step++) {
      let bestIdx = -1;
      if (!curAnchor) {
        bestIdx = 0;
      } else {
        let bestCost = Infinity;
        for (let u = 0; u < layerUnits.length; u++) {
          if (usedUnit[u]) continue;
          const candPts = layerUnits[u].segs[0].pts;
          const distC = Math.hypot(layerUnits[u].cx - curAnchor.x, layerUnits[u].cy - curAnchor.y);
          const distS = Math.hypot(candPts[0].x - curAnchor.x, candPts[0].y - curAnchor.y);
          const cost = Math.min(distC, distS);
          if (cost < bestCost) {
            bestCost = cost;
            bestIdx = u;
          }
        }
      }
      if (bestIdx < 0) break;
      usedUnit[bestIdx] = 1;
      const chosenSegs = layerUnits[bestIdx].segs;
      for (let k = 0; k < chosenSegs.length; k++) {
        if (curAnchor) rotateClosedSegmentToNearest(chosenSegs[k], curAnchor);
        ordered.push(chosenSegs[k]);
        const cpts = chosenSegs[k].pts;
        curAnchor = cpts[cpts.length - 1];
      }
    }
  }

  if (detailTour.length > 0) {
    if (curAnchor && detailTour.length > 2) {
      let bestIdx = 0;
      let bestD = Infinity;
      let flip = false;
      for (let i = 0; i < detailTour.length; i++) {
        const pts = detailTour[i].pts;
        const d1 = Math.hypot(pts[0].x - curAnchor.x, pts[0].y - curAnchor.y);
        const d2 = Math.hypot(pts[pts.length - 1].x - curAnchor.x, pts[pts.length - 1].y - curAnchor.y);
        if (d1 < bestD) {
          bestD = d1;
          bestIdx = i;
          flip = false;
        }
        if (d2 < bestD) {
          bestD = d2;
          bestIdx = i;
          flip = true;
        }
      }
      if (!flip) {
        for (let i = 0; i < detailTour.length; i++) {
          ordered.push(detailTour[(bestIdx + i) % detailTour.length]);
        }
      } else {
        for (let i = 0; i < detailTour.length; i++) {
          const s = detailTour[(bestIdx - i + detailTour.length) % detailTour.length];
          s.pts.reverse();
          ordered.push(s);
        }
      }
    } else {
      for (let i = 0; i < detailTour.length; i++) ordered.push(detailTour[i]);
    }
  }

  return ordered;
}

export function computeAdaptiveBridgeWeight(
  list: ReadonlyArray<InternalSegment>,
  baseWeight: number,
  minWeight = 0.09,
): number {
  if (list.length <= 1) return baseWeight;
  let drawnLen = 0;
  let jumpLen = 0;
  for (let i = 0; i < list.length; i++) {
    drawnLen += list[i].arcLen;
    if (i > 0) {
      const prevPts = list[i - 1].pts;
      const curPts = list[i].pts;
      const prevEnd = prevPts[prevPts.length - 1];
      const curStart = curPts[0];
      jumpLen += Math.hypot(curStart.x - prevEnd.x, curStart.y - prevEnd.y);
    }
  }
  const firstPt = list[0].pts[0];
  const lastPts = list[list.length - 1].pts;
  const lastPt = lastPts[lastPts.length - 1];
  jumpLen += Math.hypot(firstPt.x - lastPt.x, firstPt.y - lastPt.y);
  if (drawnLen <= 1e-6) return baseWeight;

  const jumpRatio = jumpLen / drawnLen;
  if (jumpRatio <= 0.15) return baseWeight;
  const factor = Math.min(1, (jumpRatio - 0.15) / 0.55);
  return Math.max(minWeight, Math.min(baseWeight, baseWeight - (baseWeight - minWeight) * factor));
}

function sampleSegPointsForProximity(segs: ReadonlyArray<InternalSegment>, maxSamples: number): {
  samples: Point2D[];
  minX: number;
  minY: number;
  maxX: number;
  maxY: number;
} {
  let minX = Infinity;
  let minY = Infinity;
  let maxX = -Infinity;
  let maxY = -Infinity;
  let totalPts = 0;
  for (let s = 0; s < segs.length; s++) totalPts += segs[s].pts.length;
  const stride = Math.max(1, Math.floor(totalPts / maxSamples));
  const samples: Point2D[] = [];
  let idx = 0;
  for (let s = 0; s < segs.length; s++) {
    const pts = segs[s].pts;
    for (let p = 0; p < pts.length; p++) {
      const pt = pts[p];
      if (pt.x < minX) minX = pt.x;
      if (pt.y < minY) minY = pt.y;
      if (pt.x > maxX) maxX = pt.x;
      if (pt.y > maxY) maxY = pt.y;
      if (idx % stride === 0 || p === pts.length - 1) samples.push(pt);
      idx++;
    }
  }
  return { samples, minX, minY, maxX, maxY };
}

function clusterMinDist(a: GeoClusterItem, b: GeoClusterItem): number {
  const dxBox = a.maxX < b.minX ? b.minX - a.maxX : b.maxX < a.minX ? a.minX - b.maxX : 0;
  const dyBox = a.maxY < b.minY ? b.minY - a.maxY : b.maxY < a.minY ? a.minY - b.maxY : 0;
  let bestSq = Infinity;
  // Solo bajamos a comparar muestras cuando las envolventes están lo bastante cerca o son pocas
  if (a.samples.length === 0 || b.samples.length === 0) return Math.hypot(dxBox, dyBox);
  for (let i = 0; i < a.samples.length; i++) {
    const pa = a.samples[i];
    for (let j = 0; j < b.samples.length; j++) {
      const pb = b.samples[j];
      const dx = pa.x - pb.x;
      const dy = pa.y - pb.y;
      const d2 = dx * dx + dy * dy;
      if (d2 < bestSq) bestSq = d2;
    }
  }
  return Math.max(Math.hypot(dxBox, dyBox), Math.sqrt(bestSq));
}

function mergeClustersInto(target: GeoClusterItem, source: GeoClusterItem): void {
  for (let i = 0; i < source.shapeUnits.length; i++) target.shapeUnits.push(source.shapeUnits[i]);
  for (let i = 0; i < source.detailSegs.length; i++) target.detailSegs.push(source.detailSegs[i]);
  target.arcLen += source.arcLen;
  if (source.minX < target.minX) target.minX = source.minX;
  if (source.minY < target.minY) target.minY = source.minY;
  if (source.maxX > target.maxX) target.maxX = source.maxX;
  if (source.maxY > target.maxY) target.maxY = source.maxY;
  // Mantener un resumen compacto de muestras de contorno al crecer el cluster
  const merged = target.samples.concat(source.samples);
  if (merged.length <= 28) {
    target.samples = merged;
  } else {
    const stride = merged.length / 28;
    const compact: Point2D[] = [];
    for (let k = 0; k < 28; k++) compact.push(merged[Math.floor(k * stride)]);
    target.samples = compact;
  }
}

function buildAdaptiveMultiArmBuckets(
  shapeUnits: ReadonlyArray<ShapeUnit>,
  detailSegs: ReadonlyArray<InternalSegment>,
  maxArms: number,
): InternalSegment[][] {
  const clusters: GeoClusterItem[] = [];
  for (let i = 0; i < shapeUnits.length; i++) {
    const u = shapeUnits[i];
    const info = sampleSegPointsForProximity(u.segs, 14);
    clusters.push({
      shapeUnits: [u],
      detailSegs: [],
      arcLen: u.unitLen,
      ...info,
    });
  }
  for (let i = 0; i < detailSegs.length; i++) {
    const s = detailSegs[i];
    const info = sampleSegPointsForProximity([s], 10);
    clusters.push({
      shapeUnits: [],
      detailSegs: [s],
      arcLen: s.arcLen,
      ...info,
    });
  }
  if (clusters.length === 0) return [];

  let gMinX = Infinity;
  let gMinY = Infinity;
  let gMaxX = -Infinity;
  let gMaxY = -Infinity;
  for (let i = 0; i < clusters.length; i++) {
    if (clusters[i].minX < gMinX) gMinX = clusters[i].minX;
    if (clusters[i].minY < gMinY) gMinY = clusters[i].minY;
    if (clusters[i].maxX > gMaxX) gMaxX = clusters[i].maxX;
    if (clusters[i].maxY > gMaxY) gMaxY = clusters[i].maxY;
  }
  const diag = Math.max(120, Math.hypot(gMaxX - gMinX, gMaxY - gMinY));
  const capArms = Math.max(1, maxArms);
  const tightGap = Math.max(20, diag * 0.042);
  const touchGap = Math.max(8, diag * 0.015);
  const absorbDistCap = diag * 0.22;
  const microArcCap = Math.max(110, diag * 0.26);
  const armArcBudget = Math.max(1800, diag * 4.2);

  // Fase 1: unir componentes espacialmente cercanos respetando el presupuesto por brazo
  while (clusters.length > 1) {
    let bestI = -1;
    let bestJ = -1;
    let bestDist = Infinity;
    for (let i = 0; i < clusters.length; i++) {
      const a = clusters[i];
      for (let j = i + 1; j < clusters.length; j++) {
        const b = clusters[j];
        const dxBox = a.maxX < b.minX ? b.minX - a.maxX : b.maxX < a.minX ? a.minX - b.maxX : 0;
        const dyBox = a.maxY < b.minY ? b.minY - a.maxY : b.maxY < a.minY ? a.minY - b.maxY : 0;
        if (Math.hypot(dxBox, dyBox) > tightGap) continue;
        const dist = clusterMinDist(a, b);
        if (dist > tightGap) continue;
        const budgetCap = dist <= touchGap ? armArcBudget * 1.45 : armArcBudget;
        if (a.arcLen + b.arcLen > budgetCap) continue;
        if (dist < bestDist) {
          bestDist = dist;
          bestI = i;
          bestJ = j;
        }
      }
    }
    if (bestI < 0) break;
    mergeClustersInto(clusters[bestI], clusters[bestJ]);
    clusters.splice(bestJ, 1);
  }

  // Fase 2: absorber trazos diminutos o aislados cercanos en su brazo vecino más próximo
  while (clusters.length > 1) {
    let tinyIdx = -1;
    let smallestArc = Infinity;
    for (let i = 0; i < clusters.length; i++) {
      if (clusters[i].arcLen < microArcCap && clusters[i].arcLen < smallestArc) {
        smallestArc = clusters[i].arcLen;
        tinyIdx = i;
      }
    }
    if (tinyIdx < 0) break;

    let bestHost = -1;
    let bestHostDist = Infinity;
    const tiny = clusters[tinyIdx];
    for (let j = 0; j < clusters.length; j++) {
      if (j === tinyIdx) continue;
      const cand = clusters[j];
      if (cand.arcLen + tiny.arcLen > armArcBudget * 1.25) continue;
      const d = clusterMinDist(tiny, cand);
      if (d <= absorbDistCap && d < bestHostDist) {
        bestHostDist = d;
        bestHost = j;
      }
    }
    if (bestHost < 0) break;
    mergeClustersInto(clusters[bestHost], tiny);
    clusters.splice(tinyIdx, 1);
  }

  // Fase 3: si todavía supera el límite de brazos del usuario, fusionar los pares más cercanos
  while (clusters.length > capArms && clusters.length > 1) {
    let bestI = 0;
    let bestJ = 1;
    let bestScore = Infinity;
    for (let i = 0; i < clusters.length; i++) {
      const a = clusters[i];
      for (let j = i + 1; j < clusters.length; j++) {
        const b = clusters[j];
        const dist = clusterMinDist(a, b);
        const loadPenalty = (a.arcLen + b.arcLen) * 0.03;
        const score = dist + loadPenalty;
        if (score < bestScore) {
          bestScore = score;
          bestI = i;
          bestJ = j;
        }
      }
    }
    mergeClustersInto(clusters[bestI], clusters[bestJ]);
    clusters.splice(bestJ, 1);
  }

  // Ordenar por longitud total descendente: arm[0] siempre representa el brazo protagonista
  clusters.sort((a, b) => b.arcLen - a.arcLen);

  return clusters.map((c) => {
    const detailTour =
      c.detailSegs.length > 1 ? orderSegmentsWithTsp2OptLocal(c.detailSegs).tour : c.detailSegs;
    return stitchShapeUnitsAndDetailTour(c.shapeUnits, detailTour);
  });
}

export async function computeFourierStagesAndSpectrumHybrid(
  polylines: ReadonlyArray<PolylineSegment>,
  options: ComputeStagesOptions,
): Promise<BuiltFourierPipeline> {
  const {
    traceMode,
    numArms,
    harmonicsRatio,
    revealMode,
    toScale,
    offX,
    offY,
    colorPref,
    renderMode,
    canvasBg,
    fillAlpha = 0.95,
    filledShapes = [],
    useNativeCBackend = false,
  } = options;

  const isSingle = traceMode === 'single';
  if (polylines.length === 0 && filledShapes.length === 0) {
    return {
      stages: [],
      finalArms: [],
      spectrumStats: null,
      cycleSteps: isSingle ? SINGLE_CYCLE_STEPS : MULTI_CYCLE_STEPS,
      computeSource: 'js_fallback',
      computeMs: 0,
      tspReductionPct: 0,
    };
  }

  let nextLoopId = 0;
  const shapeMetas: ShapeMetaSummary[] = [];
  const shapeUnits: ShapeUnit[] = [];

  const makeClosedSeg = (
    rawPts: Point2D[],
    rawMeta: VertexMeta[] | undefined,
    shapeId: number,
    loopRole: 'outer' | 'hole',
  ): InternalSegment => {
    const pts = rawPts.map((p) => ({ x: p.x * toScale + offX, y: p.y * toScale + offY }));
    const ptsMeta = rawMeta ? rawMeta.slice() : null;
    const ptsColors = ptsMeta
      ? ptsMeta.map((m) => resolveSegmentStrokeColor(m, colorPref, renderMode, canvasBg, fillAlpha))
      : null;
    const mid = pts[(pts.length / 2) | 0];
    const loopId = nextLoopId++;
    const baseMeta: VertexMeta = ptsMeta
      ? ptsMeta[0]
      : { kind: 1, localLum: 128, fgMeanLum: 128, bgFrac: 0.3, imgColor: '#e2e8f0' };
    return {
      pts,
      ptsMeta,
      ptsColors,
      cx: mid.x,
      cy: mid.y,
      color: ptsColors ? ptsColors[0] : resolveSegmentStrokeColor(baseMeta, colorPref, renderMode, canvasBg, fillAlpha),
      segMeta: baseMeta,
      isClosedLoop: true,
      shapeLoopId: loopId,
      shapeId,
      loopRole,
      arcLen: computeSegArcLength(pts),
      used: false,
    };
  };

  for (let s = 0; s < filledShapes.length; s++) {
    const sh = filledShapes[s];
    const outerSeg = makeClosedSeg(sh.outerLoop, sh.outerMeta, sh.id, 'outer');
    const holeSegs = sh.holes.map((hp, hi) => makeClosedSeg(hp, sh.holesMeta[hi], sh.id, 'hole'));
    const unitSegs = [outerSeg, ...holeSegs];
    const unitLen = unitSegs.reduce((acc, u) => acc + u.arcLen, 0);
    shapeMetas.push({
      id: sh.id,
      fillColor: sh.fillColor,
      depth: sh.depth,
      area: sh.area,
      outerLoopId: outerSeg.shapeLoopId,
      holeLoopIds: holeSegs.map((h) => h.shapeLoopId),
      fallbackOuter: outerSeg.pts.map((p) => ({ x: p.x, y: p.y })),
      fallbackHoles: holeSegs.map((hs) => hs.pts.map((p) => ({ x: p.x, y: p.y }))),
    });
    shapeUnits.push({
      depth: sh.depth,
      area: sh.area,
      cx: outerSeg.cx,
      cy: outerSeg.cy,
      unitLen,
      segs: unitSegs,
    });
  }

  const detailSegs: InternalSegment[] = polylines.map((seg) => {
    const pts = seg.pts.map((p) => ({ x: p.x * toScale + offX, y: p.y * toScale + offY }));
    const mid = pts[(pts.length / 2) | 0];
    const segMeta: VertexMeta = {
      kind: seg.kind,
      localLum: seg.localLum,
      fgMeanLum: seg.fgMeanLum,
      bgFrac: seg.bgFrac,
      imgColor: seg.imgColor,
    };
    return {
      pts,
      cx: mid.x,
      cy: mid.y,
      color: resolveSegmentStrokeColor(segMeta, colorPref, renderMode, canvasBg, fillAlpha),
      segMeta,
      isClosedLoop: false,
      shapeLoopId: -1,
      arcLen: computeSegArcLength(pts),
      used: false,
    };
  });

  const tComputeStart = performance.now();
  let computeSource: 'c_native' | 'js_fallback' = 'js_fallback';
  let backendMs = 0;
  let tspReductionPct = 0;

  let buckets: InternalSegment[][];
  if (isSingle) {
    let detailTour: InternalSegment[] = [];
    if (detailSegs.length > 0) {
      let tspDoneByC = false;

      if (useNativeCBackend && detailSegs.length >= 2) {
        try {
          const sortedForC = detailSegs.slice().sort((a, b) => a.cy - b.cy || a.cx - b.cx);
          const starts = sortedForC.map((s) => [s.pts[0].x, s.pts[0].y]);
          const ends = sortedForC.map((s) => [s.pts[s.pts.length - 1].x, s.pts[s.pts.length - 1].y]);
          const resp = await batchComputeViaBackend([{ starts, ends, maxPasses: 40 }], []);
          const res = resp.tspResults[0];
          if (res && res.order.length === sortedForC.length) {
            detailTour = res.order.map((origIdx, outPos) => {
              const seg = sortedForC[origIdx];
              if (res.reverse[outPos]) seg.pts.reverse();
              return seg;
            });
            tspReductionPct = res.rawDist > 1e-6 ? ((res.rawDist - res.optDist) / res.rawDist) * 100 : 0;
            backendMs += resp.totalTspMs;
            computeSource = 'c_native';
            tspDoneByC = true;
          }
        } catch (err) {
          console.warn('TSP C backend fallback a JS:', err);
        }
      }

      if (!tspDoneByC) {
        const localTsp = orderSegmentsWithTsp2OptLocal(detailSegs);
        detailTour = localTsp.tour;
        tspReductionPct =
          localTsp.rawDist > 1e-6 ? ((localTsp.rawDist - localTsp.optDist) / localTsp.rawDist) * 100 : 0;
      }
    }
    buckets = [stitchShapeUnitsAndDetailTour(shapeUnits, detailTour)];
  } else {
    buckets = buildAdaptiveMultiArmBuckets(shapeUnits, detailSegs, numArms);
  }

  // Resolución adaptable según el número final de brazos activos
  const cycleSteps =
    isSingle || buckets.length <= 1
      ? SINGLE_CYCLE_STEPS
      : buckets.length <= 3
        ? 2048
        : MULTI_CYCLE_STEPS;
  const baseBridgeWeight = isSingle ? 0.25 : 0.42;

  // Preparar brazos y remuestreo
  interface PreparedArm {
    sampled: ExactPointSample[];
    tipColor: string;
  }
  const preparedArms: PreparedArm[] = [];
  const loopFallbackStep = new Map<number, { armIndex: number; step: number }>();

  for (let a = 0; a < buckets.length; a++) {
    const list = buckets[a];
    if (list.length === 0) continue;
    const armBridgeWeight = computeAdaptiveBridgeWeight(list, baseBridgeWeight);
    const rawPath = buildRawClosedPathFromSegments(list, isSingle || buckets.length === 1);
    let rawWeighted = 0;
    const rawWAt = new Float64Array(rawPath.length);
    for (let i = 1; i < rawPath.length; i++) {
      const segD = Math.hypot(rawPath[i].x - rawPath[i - 1].x, rawPath[i].y - rawPath[i - 1].y);
      rawWeighted += segD * (rawPath[i].penDown ? 1.0 : armBridgeWeight);
      rawWAt[i] = rawWeighted;
    }
    if (rawWeighted > 1e-6) {
      const armIdx = preparedArms.length;
      for (let i = 1; i < rawPath.length; i++) {
        const lid = rawPath[i].shapeLoopId;
        if (typeof lid === 'number' && lid >= 0) {
          loopFallbackStep.set(lid, {
            armIndex: armIdx,
            step: Math.min(cycleSteps - 1, Math.round((rawWAt[i] / rawWeighted) * (cycleSteps - 1))),
          });
        }
      }
    }
    const sampled = resamplePathByArcLength(rawPath, cycleSteps, armBridgeWeight);
    preparedArms.push({
      sampled,
      tipColor: TIP_PALETTE[a % TIP_PALETTE.length],
    });
  }

  if (preparedArms.length === 0) {
    return {
      stages: [],
      finalArms: [],
      spectrumStats: null,
      cycleSteps,
      computeSource: 'js_fallback',
      computeMs: 0,
      tspReductionPct,
    };
  }

  // Fase 2: Batch FFT 2D en C Nativo (un único POST para todos los brazos) o Radix-2 local
  let fftList: Fft2DComputed[] | null = null;
  if (useNativeCBackend) {
    try {
      const fftTasks = preparedArms.map((pa) => ({
        points: pa.sampled.map((pt) => [pt.x, pt.y]),
        keepRatio: 1.0,
      }));
      const batchResp = await batchComputeViaBackend([], fftTasks);
      if (batchResp.fftResults.length === preparedArms.length) {
        fftList = batchResp.fftResults.map((fr) => {
          const mappedTerms: EpicycleTerm[] = fr.epicycles.map((e) => ({
            k: e.k,
            freq: e.k,
            re: e.re,
            im: e.im,
            amp: e.amp,
            phase: e.phase,
          }));
          return buildFftResultFromTerms(mappedTerms, cycleSteps, harmonicsRatio);
        });
        backendMs += batchResp.totalFftMs;
        computeSource = 'c_native';
      }
    } catch (err) {
      console.warn('FFT C backend fallback a JS:', err);
    }
  }

  if (!fftList) {
    fftList = preparedArms.map((pa) => computeFFT2DLocal(pa.sampled, harmonicsRatio));
  }

  const armResults = preparedArms.map((pa, idx) => ({
    sampled: pa.sampled,
    fft: fftList![idx],
    tipColor: pa.tipColor,
  }));

  let totalEnergyAll = 0;
  let keptEnergyAll = 0;
  for (let a = 0; a < armResults.length; a++) {
    const r = armResults[a];
    totalEnergyAll += r.fft.totalAcEnergy;
    keptEnergyAll += (r.fft.energyPct / 100) * r.fft.totalAcEnergy;
  }
  const capturedPct = totalEnergyAll > 1e-12 ? (keptEnergyAll / totalEnergyAll) * 100 : 100;

  const primaryAc = armResults[0].fft.acSorted;
  const binCount = Math.min(72, primaryAc.length);
  const amps = new Float64Array(binCount);
  const cumFrac = new Float64Array(binCount);
  const pTotalE = Math.max(1e-12, armResults[0].fft.totalAcEnergy);
  let runE = 0;
  for (let i = 0; i < binCount; i++) {
    amps[i] = primaryAc[i].amp;
    runE += primaryAc[i].amp * primaryAc[i].amp;
    cumFrac[i] = Math.min(1, runE / pTotalE);
  }
  const spectrumStats: SpectrumStats = { amps, cumFrac, capturedPct };

  const makeArmSnapshot = (
    res: { sampled: ExactPointSample[]; tipColor: string },
    synRe: Float64Array,
    synIm: Float64Array,
    epicyclesSlice: EpicycleTerm[],
    continuousApproximation: boolean,
  ): ArmSnapshot => {
    const exactPoints: ExactPointSample[] = new Array(cycleSteps);
    for (let step = 0; step < cycleSteps; step++) {
      exactPoints[step] = {
        x: synRe[step],
        y: synIm[step],
        penDown: continuousApproximation ? true : res.sampled[step].penDown,
        isBridge: continuousApproximation ? false : res.sampled[step].isBridge,
        color: res.sampled[step].color,
        segMeta: res.sampled[step].segMeta || null,
        shapeLoopId: continuousApproximation
          ? -1
          : typeof res.sampled[step].shapeLoopId === 'number'
            ? res.sampled[step].shapeLoopId
            : -1,
      };
    }
    return { epicycles: epicyclesSlice, exactPoints, tipColor: res.tipColor };
  };

  const finalArms = armResults.map((res) =>
    makeArmSnapshot(res, res.fft.synRe, res.fft.synIm, res.fft.epicycles, false),
  );

  const loopRangeMap = new Map<number, { armIndex: number; start: number; end: number }>();
  for (let a = 0; a < finalArms.length; a++) {
    const pts = finalArms[a].exactPoints;
    for (let step = 0; step < pts.length; step++) {
      const lid = pts[step].shapeLoopId;
      if (lid >= 0) {
        const cur = loopRangeMap.get(lid);
        if (!cur) loopRangeMap.set(lid, { armIndex: a, start: step, end: step });
        else cur.end = step;
      }
    }
  }

  const finalVectorShapes: StageVectorShape[] = [];
  for (let i = 0; i < shapeMetas.length; i++) {
    const m = shapeMetas[i];
    const oRange = loopRangeMap.get(m.outerLoopId) || null;
    const fbO = loopFallbackStep.get(m.outerLoopId);
    const armIndex = oRange ? oRange.armIndex : fbO ? fbO.armIndex : 0;
    let closeStep = oRange ? oRange.end : fbO ? fbO.step : 0;

    const holeRanges = [];
    for (let h = 0; h < m.holeLoopIds.length; h++) {
      const hid = m.holeLoopIds[h];
      const hr = loopRangeMap.get(hid) || null;
      if (hr) {
        holeRanges.push({ start: hr.start, end: hr.end, fallback: m.fallbackHoles[h] });
        if (hr.end > closeStep) closeStep = hr.end;
      } else {
        const fbH = loopFallbackStep.get(hid);
        if (fbH && fbH.step > closeStep) closeStep = fbH.step;
        holeRanges.push({ start: -1, end: -1, fallback: m.fallbackHoles[h] });
      }
    }

    finalVectorShapes.push({
      id: m.id,
      armIndex,
      fillColor: m.fillColor,
      depth: m.depth,
      area: m.area,
      outerStart: oRange ? oRange.start : -1,
      outerEnd: oRange ? oRange.end : -1,
      holeRanges,
      fallbackOuter: m.fallbackOuter,
      closeStep,
      closeProg: Math.max(0.025, Math.min(0.94, closeStep / Math.max(1, cycleSteps - 1))),
    });
  }
  finalVectorShapes.sort((a, b) => a.depth - b.depth || b.area - a.area || a.id - b.id);

  const totalFinalAc = finalArms.reduce((acc, a) => acc + Math.max(0, a.epicycles.length - 1), 0);
  const maxAcPerArm = Math.max(...finalArms.map((a) => Math.max(1, a.epicycles.length - 1)));

  const computeStageEnergyPct = (arms: ArmSnapshot[]): number => {
    if (totalEnergyAll <= 1e-12) return 100;
    let stageE = 0;
    for (let a = 0; a < arms.length; a++) {
      const epis = arms[a].epicycles;
      for (let i = 0; i < epis.length; i++) {
        if (epis[i].k !== 0) {
          stageE += epis[i].amp * epis[i].amp;
        }
      }
    }
    return Math.min(100, (stageE / totalEnergyAll) * 100);
  };

  interface SimilarityRung {
    ac: number;
    targetPct: number;
    similarityPct: number;
    baseDrawSec: number;
  }

  /**
   * Selecciona hasta 4 etapas intermedias (desde 20% hasta 80% de parecido real, omitiendo 10%)
   * combinando con Final 100% para completar 5 etapas progresivas.
   */
  const computeSimilarityStageRungs = (): SimilarityRung[] => {
    const BASE_DRAW_SECS = [3.6, 4.1, 4.7, 5.4];
    if (maxAcPerArm <= 1) return [];

    const eByK = new Float64Array(maxAcPerArm);
    for (let a = 0; a < armResults.length; a++) {
      const epis = armResults[a].fft.epicycles;
      const armAcCount = Math.min(maxAcPerArm, Math.max(0, epis.length - 1));
      for (let i = 0; i < armAcCount; i++) {
        const amp = epis[i + 1].amp;
        eByK[i] += amp * amp;
      }
    }

    for (let i = 1; i < maxAcPerArm; i++) {
      eByK[i] += eByK[i - 1];
    }

    const eTot = Math.max(1e-12, eByK[maxAcPerArm - 1]);
    const DETAIL_TOL = 0.085;
    const simCurve = new Float64Array(maxAcPerArm);
    for (let i = 0; i < maxAcPerArm; i++) {
      const relErr = Math.sqrt(Math.max(0, eTot - eByK[i]) / eTot);
      simCurve[i] = Math.max(0.05, Math.min(1.0, 1 / (1 + relErr / DETAIL_TOL)));
    }

    const sim1 = simCurve[0];
    const targetFracs =
      sim1 <= 0.22
        ? [0.2, 0.4, 0.6, 0.8]
        : [
            sim1,
            sim1 + (0.88 - sim1) * 0.33,
            sim1 + (0.88 - sim1) * 0.67,
            0.88,
          ];

    const chosen: SimilarityRung[] = [];
    let prevAc = 0;
    for (let idx = 0; idx < targetFracs.length; idx++) {
      const targetFrac = targetFracs[idx];
      const baseDrawSec = BASE_DRAW_SECS[idx];
      const maxAllowedAc =
        maxAcPerArm >= 5 ? maxAcPerArm - (targetFracs.length - idx) : maxAcPerArm - 1;
      if (maxAllowedAc <= prevAc) break;

      let lo = prevAc;
      let hi = maxAcPerArm - 1;
      while (lo < hi) {
        const mid = (lo + hi) >> 1;
        if (simCurve[mid] < targetFrac) lo = mid + 1;
        else hi = mid;
      }
      const ac = Math.max(prevAc + 1, Math.min(maxAllowedAc, lo + 1));
      prevAc = ac;
      const actualPct = Math.max(1, Math.min(99, Math.round(simCurve[ac - 1] * 100)));
      chosen.push({
        ac,
        targetPct: actualPct,
        similarityPct: actualPct,
        baseDrawSec,
      });
    }
    return chosen;
  };

  interface StageDef {
    acCount: number;
    totalAcSum: number;
    energyPct: number;
    similarityPct: number;
    label: string;
    isFinal: boolean;
    baseDrawSec: number;
    pauseSec: number;
    arms: ArmSnapshot[];
  }
  const stageDefs: StageDef[] = [];
  if (revealMode === 'progressive') {
    const chosen = computeSimilarityStageRungs();
    for (let k = 0; k < chosen.length; k++) {
      const rung = chosen[k];
      const targetAc = rung.ac;
      const stageArms = armResults.map((res) => {
        const limitCount = Math.min(res.fft.epicycles.length, 1 + targetAc);
        const syn = synthesizePartialEpicycles(res.fft.epicycles, limitCount, cycleSteps);
        return makeArmSnapshot(res, syn.synRe, syn.synIm, syn.epicycles, true);
      });
      const stageAcSum = stageArms.reduce((acc, a) => acc + Math.max(0, a.epicycles.length - 1), 0);
      stageDefs.push({
        acCount: targetAc,
        totalAcSum: stageAcSum,
        energyPct: computeStageEnergyPct(stageArms),
        similarityPct: rung.targetPct,
        label:
          stageArms.length === 1
            ? `${rung.targetPct}% parecido · ${targetAc} círc.`
            : `${rung.targetPct}% parecido · ${targetAc}×${stageArms.length} círc.`,
        isFinal: false,
        baseDrawSec: rung.baseDrawSec,
        pauseSec: 1.0,
        arms: stageArms,
      });
    }
  }

  stageDefs.push({
    acCount: maxAcPerArm,
    totalAcSum: totalFinalAc,
    energyPct: capturedPct,
    similarityPct: 100,
    label: `Final 100% · ${totalFinalAc.toLocaleString()} arm.`,
    isFinal: true,
    baseDrawSec: revealMode === 'progressive' ? 8.6 : 15.5,
    pauseSec: 1.0,
    arms: finalArms,
  });

  const totalSec = stageDefs.reduce((acc, s) => acc + s.baseDrawSec + s.pauseSec, 0) || 1;
  let accSec = 0;
  const stages: FourierStage[] = stageDefs.map((def, idx) => {
    const startProg = accSec / totalSec;
    const drawEndProg = (accSec + def.baseDrawSec) / totalSec;
    accSec += def.baseDrawSec + def.pauseSec;
    const endProg = idx === stageDefs.length - 1 ? 1.0 : accSec / totalSec;
    return {
      stageIndex: idx,
      stageCount: stageDefs.length,
      steps: cycleSteps,
      acCount: def.acCount,
      totalAcSum: def.totalAcSum,
      energyPct: def.energyPct,
      similarityPct: def.similarityPct,
      label: def.label,
      isFinal: def.isFinal,
      baseDrawSec: def.baseDrawSec,
      pauseSec: def.pauseSec,
      startProg,
      drawEndProg,
      endProg,
      arms: def.arms,
      vectorShapes: def.isFinal ? finalVectorShapes : [],
    };
  });

  const computeMs = computeSource === 'c_native' ? backendMs : performance.now() - tComputeStart;
  return {
    stages,
    finalArms,
    spectrumStats,
    cycleSteps,
    computeSource,
    computeMs,
    tspReductionPct,
  };
}

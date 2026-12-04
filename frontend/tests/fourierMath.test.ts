import { describe, expect, it } from 'vitest';
import { analyzeFourierAudioScore } from '../src/engine/audioSynth';
import {
  buildFftResultFromTerms,
  buildFigureFormulaTelemetry,
  computeAdaptiveBridgeWeight,
  computeFFT2DLocal,
  computeFourierStagesAndSpectrumHybrid,
  computeStageTopPad,
  orderSegmentsWithTsp2OptLocal,
  resolveSegmentStrokeColor,
  SINGLE_CYCLE_STEPS,
  synthesizePartialEpicycles,
  type InternalSegment,
} from '../src/engine/fourierMath';
import { loadImageFromRemoteUrl, unwrapClientImageUrl } from '../src/engine/imageLoader';
import {
  computeTimelineSchedule,
  getEpicycleVisualBudget,
  getTotalAnimDurationSec,
  resolveTimelineAt,
} from '../src/engine/renderer2d';
import { cyclicChaikin, rdpSimplifyClosed, signedPolyArea2 } from '../src/engine/vectorExtract';
import { buildWaveHarmonics } from '../src/engine/waveRenderer';
import type { EpicycleTerm, PolylineSegment } from '../src/types/fourier';

describe('Fourier Math & Geometry Engine V3', () => {
  it('conserva energía de Parseval y reconstruye exactamente la señal 2D', () => {
    const N = 64;
    const pts = Array.from({ length: N }, (_, i) => {
      const t = (i / N) * Math.PI * 2;
      return {
        x: 540 + 180 * Math.cos(t) + 60 * Math.cos(3 * t),
        y: 960 + 180 * Math.sin(t) - 40 * Math.sin(2 * t),
      };
    });

    const fft = computeFFT2DLocal(pts, 1.0);
    expect(fft.dc.k).toBe(0);
    expect(Math.hypot(fft.dc.re - 540, fft.dc.im - 960)).toBeLessThan(1e-6);
    expect(fft.energyPct).toBeCloseTo(100, 6);

    for (let i = 0; i < N; i++) {
      expect(fft.synRe[i]).toBeCloseTo(pts[i].x, 5);
      expect(fft.synIm[i]).toBeCloseTo(pts[i].y, 5);
    }

    const partial = synthesizePartialEpicycles(fft.epicycles, 4, N);
    expect(partial.epicycles.length).toBe(4);
    expect(partial.synRe.length).toBe(N);
  });

  it('separa DC correctamente aunque el array del backend C venga ordenado por amplitud', () => {
    const shuffledFromC: EpicycleTerm[] = [
      { k: 1, freq: 1, re: 200, im: 0, amp: 200, phase: 0 },
      { k: 0, freq: 0, re: 10, im: 20, amp: Math.hypot(10, 20), phase: Math.atan2(20, 10) },
      { k: -2, freq: -2, re: 50, im: 0, amp: 50, phase: 0 },
      { k: 3, freq: 3, re: 10, im: 0, amp: 10, phase: 0 },
    ];
    const built = buildFftResultFromTerms(shuffledFromC, 16, 0.5);
    expect(built.dc.k).toBe(0);
    expect(built.epicycles[0].k).toBe(0);
    expect(built.acSorted.every((t) => t.k !== 0)).toBe(true);
    expect(built.totalAcEnergy).toBeCloseTo(200 ** 2 + 50 ** 2 + 10 ** 2, 6);
  });

  it('optimiza el encadenado TSP 2-opt reduciendo la distancia de saltos', () => {
    const baseMeta = { kind: 2, localLum: 20, fgMeanLum: 20, bgFrac: 0.1, imgColor: '#ffffff' };
    const mkSeg = (x0: number, y0: number, x1: number, y1: number): InternalSegment => ({
      pts: [
        { x: x0, y: y0 },
        { x: x1, y: y1 },
      ],
      cx: (x0 + x1) / 2,
      cy: (y0 + y1) / 2,
      color: '#ffffff',
      segMeta: baseMeta,
      isClosedLoop: false,
      shapeLoopId: -1,
      arcLen: Math.hypot(x1 - x0, y1 - y0),
      used: false,
    });

    const segs = [
      mkSeg(0, 0, 10, 0),
      mkSeg(900, 10, 910, 10),
      mkSeg(12, 20, 22, 20),
      mkSeg(880, 30, 890, 30),
      mkSeg(24, 40, 34, 40),
      mkSeg(860, 50, 870, 50),
    ];
    const res = orderSegmentsWithTsp2OptLocal(segs);
    expect(res.optDist).toBeLessThan(res.rawDist * 0.65);
  });

  it('calcula área firmada, Chaikin cíclico y simplificación RDP cerrada sin abrir el lazo', () => {
    const square = [
      { x: 0, y: 0 },
      { x: 100, y: 0 },
      { x: 100, y: 100 },
      { x: 0, y: 100 },
    ];
    const smooth = cyclicChaikin(square, 1);
    expect(smooth.length).toBe(8);
    const closed = rdpSimplifyClosed(smooth, 0.5);
    expect(closed[0]).toEqual(closed[closed.length - 1]);
    expect(Math.abs(signedPolyArea2(closed)) * 0.5).toBeGreaterThan(7000);
  });

  it('resuelve color de trazo personalizado o contrastado por modo y desenvuelve URLs de Google', () => {
    const seg = { kind: 1, localLum: 30, fgMeanLum: 200, bgFrac: 0.4, imgColor: 'rgb(30,30,30)' };
    expect(resolveSegmentStrokeColor(seg, '#ff00aa', 'vectors_only', '#000000', 0)).toBe('#ff00aa');
    expect(resolveSegmentStrokeColor(seg, 'auto', 'silhouette_only', '#000000', 0)).toBe('#f8fafc');
    expect(resolveSegmentStrokeColor(seg, 'auto', 'silhouette_only', '#ffffff', 0)).toBe('#0f172a');

    const googleWrapped =
      'https://www.google.com/imgres?imgurl=https%3A%2F%2Fexample.com%2Ffox.png&imgrefurl=https%3A%2F%2Fexample.com';
    expect(unwrapClientImageUrl(googleWrapped)).toBe('https://example.com/fox.png');
  });

  it('incluye pausa real de 1s tras cada etapa y escala duración más pausada con speed', () => {
    expect(getTotalAnimDurationSec(1, 1.0)).toBeCloseTo(16.5, 5);
    expect(getTotalAnimDurationSec(1, 2.0)).toBeCloseTo(8.75, 5);
    expect(getTotalAnimDurationSec(5, 1.0)).toBeCloseTo(31.4, 5);
  });

  it('genera 5 etapas por porcentaje de parecido (20..100%) con energía Parseval creciente y pausas de 1s', async () => {
    const pts = Array.from({ length: 160 }, (_, i) => {
      const a = (i / 160) * Math.PI * 2;
      const r = 120 + 40 * Math.cos(5 * a) + 18 * Math.sin(9 * a);
      return { x: 200 + r * Math.cos(a), y: 200 + r * Math.sin(a) };
    });
    pts.push({ ...pts[0] });

    const poly: PolylineSegment = {
      pts,
      kind: 1,
      imgColor: '#ffffff',
      localLum: 220,
      fgMeanLum: 220,
      bgFrac: 0.1,
    };

    const built = await computeFourierStagesAndSpectrumHybrid([poly], {
      traceMode: 'single',
      numArms: 1,
      harmonicsRatio: 0.85,
      revealMode: 'progressive',
      toScale: 1,
      offX: 0,
      offY: 0,
      colorPref: 'auto',
      renderMode: 'vectors_only',
      canvasBg: '#000000',
      useNativeCBackend: false,
    });

    expect(built.stages.length).toBe(5);
    expect(built.stages[0].similarityPct).toBeGreaterThanOrEqual(18);
    expect(built.stages[4].similarityPct).toBe(100);
    for (let i = 0; i < built.stages.length; i++) {
      expect(built.stages[i].pauseSec).toBeCloseTo(1.0, 5);
      expect(built.stages[i].drawEndProg).toBeLessThan(built.stages[i].endProg);
      if (i > 0) {
        expect(built.stages[i].acCount).toBeGreaterThan(built.stages[i - 1].acCount);
        expect(built.stages[i].energyPct).toBeGreaterThan(built.stages[i - 1].energyPct);
        expect(built.stages[i].similarityPct ?? 0).toBeGreaterThan(
          built.stages[i - 1].similarityPct ?? 0,
        );
      }
    }
    expect(built.stages[4].energyPct).toBeCloseTo(built.spectrumStats?.capturedPct ?? 0, 5);

    const score = analyzeFourierAudioScore(built.stages, 720, 1280, 1.0);
    expect(score.stageChimes.length).toBe(4);
    expect(score.completionProg).toBeGreaterThan(0.9);
    expect(score.completionProg).toBeLessThan(1.0);

    const sched = computeTimelineSchedule(built.stages, 2.0);
    expect(sched.entries.length).toBe(5);
    sched.entries.forEach((e) => expect(e.pauseSec).toBeCloseTo(1.0, 5));

    const midDraw = (sched.entries[0].startProg + sched.entries[0].drawEndProg) * 0.5;
    const midPause = (sched.entries[0].drawEndProg + sched.entries[0].endProg) * 0.5;
    const rDraw = resolveTimelineAt(built.stages, midDraw, 2.0);
    const rPause = resolveTimelineAt(built.stages, midPause, 2.0);
    expect(rDraw?.isHolding).toBe(false);
    expect(rDraw?.localProg).toBeLessThan(1.0);
    expect(rPause?.isHolding).toBe(true);
    expect(rPause?.localProg).toBe(1.0);
    expect(rPause?.holdProg).toBeGreaterThan(0.2);
    expect(rPause?.holdProg).toBeLessThan(0.8);
  });

  it('usa el mínimo necesario de brazos en Multi-Brazo según cercanía espacial e islas reales', async () => {
    const mkPoly = (cx: number, cy: number, r: number): PolylineSegment => {
      const pts = Array.from({ length: 24 }, (_, i) => {
        const a = (i / 24) * Math.PI * 2;
        return { x: cx + r * Math.cos(a), y: cy + r * Math.sin(a) };
      });
      return { pts, kind: 1, imgColor: '#ffffff', localLum: 200, fgMeanLum: 200, bgFrac: 0.1 };
    };

    // Caso A: 8 trazos muy cercanos entre sí → aunque numArms=12, debe agruparlos en 1 solo brazo limpio a 4096 pasos
    const tightGroup = Array.from({ length: 8 }, (_, i) => mkPoly(200 + i * 8, 300 + (i % 2) * 8, 22));
    const builtTight = await computeFourierStagesAndSpectrumHybrid(tightGroup, {
      traceMode: 'multi',
      numArms: 12,
      harmonicsRatio: 0.82,
      revealMode: 'simultaneous',
      toScale: 1,
      offX: 0,
      offY: 0,
      colorPref: 'auto',
      renderMode: 'vectors_only',
      canvasBg: '#000000',
      useNativeCBackend: false,
    });
    expect(builtTight.finalArms.length).toBe(1);
    expect(builtTight.cycleSteps).toBe(SINGLE_CYCLE_STEPS);

    // Caso B: 2 islas separadas (con varios trazos cercanos dentro de cada isla) → exactamente 2 brazos en vez de 12
    const twoIslands = [
      mkPoly(120, 120, 45),
      mkPoly(125, 125, 18),
      mkPoly(115, 120, 10),
      mkPoly(760, 760, 45),
      mkPoly(765, 765, 18),
      mkPoly(755, 760, 10),
    ];
    const builtIslands = await computeFourierStagesAndSpectrumHybrid(twoIslands, {
      traceMode: 'multi',
      numArms: 12,
      harmonicsRatio: 0.82,
      revealMode: 'progressive',
      toScale: 1,
      offX: 0,
      offY: 0,
      colorPref: 'auto',
      renderMode: 'vectors_only',
      canvasBg: '#000000',
      useNativeCBackend: false,
    });
    expect(builtIslands.finalArms.length).toBe(2);
    expect(builtIslands.cycleSteps).toBe(2048);
  });

  it('adapta el peso de saltos TSP y jerarquiza epiciclos visuales para 1 y múltiples brazos', () => {
    const baseMeta = { kind: 2, localLum: 20, fgMeanLum: 20, bgFrac: 0.1, imgColor: '#ffffff' };
    const mkSeg = (x0: number, y0: number, x1: number, y1: number): InternalSegment => ({
      pts: [
        { x: x0, y: y0 },
        { x: x1, y: y1 },
      ],
      cx: (x0 + x1) / 2,
      cy: (y0 + y1) / 2,
      color: '#ffffff',
      segMeta: baseMeta,
      isClosedLoop: false,
      shapeLoopId: -1,
      arcLen: Math.hypot(x1 - x0, y1 - y0),
      used: false,
    });

    const sparseJumps = [
      mkSeg(0, 0, 100, 0),
      mkSeg(100, 2, 100, 100),
      mkSeg(98, 100, 0, 100),
      mkSeg(0, 98, 0, 2),
    ];
    const heavyJumps = [mkSeg(0, 0, 20, 0), mkSeg(600, 600, 620, 600)];
    expect(computeAdaptiveBridgeWeight(sparseJumps, 0.25)).toBeCloseTo(0.25, 5);
    expect(computeAdaptiveBridgeWeight(heavyJumps, 0.25)).toBeLessThan(0.15);

    const bSingle = getEpicycleVisualBudget(0, 1, 500, 140, 1.0);
    const bHero = getEpicycleVisualBudget(0, 4, 500, 140, 1.0);
    const bSec = getEpicycleVisualBudget(1, 4, 500, 140, 1.0);
    expect(bSingle.maxVisual).toBeLessThanOrEqual(40);
    expect(bHero.ringAlphaScale).toBe(1.0);
    expect(bSec.ringAlphaScale).toBeGreaterThanOrEqual(0.5);
    expect(bSec.ringAlphaScale).toBeLessThan(bHero.ringAlphaScale);
    expect(bSec.maxVisual).toBeLessThan(bHero.maxVisual);
  });

  it('extrae telemetría de fórmula distinta por figura y calcula margen superior seguro', () => {
    const N = 64;
    const ellipsePts = Array.from({ length: N }, (_, i) => {
      const t = (i / N) * Math.PI * 2;
      return { x: 540 + 180 * Math.cos(t), y: 900 + 90 * Math.sin(t) };
    });
    const trefoilPts = Array.from({ length: N }, (_, i) => {
      const t = (i / N) * Math.PI * 2;
      return {
        x: 540 + 140 * Math.cos(t) + 75 * Math.cos(-3 * t + 0.8),
        y: 900 + 140 * Math.sin(t) + 75 * Math.sin(-3 * t + 0.8),
      };
    });

    const fftA = computeFFT2DLocal(ellipsePts, 0.9);
    const fftB = computeFFT2DLocal(trefoilPts, 0.9);

    const telA = buildFigureFormulaTelemetry([{ epicycles: fftA.epicycles, exactPoints: [], tipColor: '#38bdf8' }]);
    const telB = buildFigureFormulaTelemetry([{ epicycles: fftB.epicycles, exactPoints: [], tipColor: '#f43f5e' }]);

    expect(telA.dominantTerms.length).toBeGreaterThanOrEqual(2);
    expect(telB.dominantTerms.length).toBeGreaterThanOrEqual(2);
    expect(telA.dominantTerms.map((d) => `${d.k}:${d.normAmp.toFixed(2)}`)).not.toEqual(
      telB.dominantTerms.map((d) => `${d.k}:${d.normAmp.toFixed(2)}`),
    );

    const padFormulaPortrait = computeStageTopPad(1080, 1920, 'progressive', true);
    const padBadgeOnly = computeStageTopPad(1080, 1920, 'progressive', false);
    const padClean = computeStageTopPad(1080, 1920, 'simultaneous', false);
    expect(padFormulaPortrait).toBeGreaterThan(padBadgeOnly);
    expect(padBadgeOnly).toBeGreaterThan(padClean);
  });

  it('rechaza esquemas no http(s)/data:image antes de intentar cargar imagen remota', async () => {
    await expect(loadImageFromRemoteUrl('javascript:alert(1)', false)).rejects.toThrow(
      /http:\/\/, https:\/\/|data:image\//i,
    );
    await expect(loadImageFromRemoteUrl('file:///etc/passwd', false)).rejects.toThrow(
      /http:\/\/, https:\/\/|data:image\//i,
    );
  });

  it('construye series armónicas exactas para ondas periódicas (cuadrada, sierra y triangular)', () => {
    const sq = buildWaveHarmonics('square', 4);
    expect(sq.map((t) => t.freq)).toEqual([1, 3, 5, 7]);
    expect(sq[0].amp).toBeGreaterThan(sq[1].amp);

    const saw = buildWaveHarmonics('sawtooth', 4);
    expect(saw.map((t) => t.freq)).toEqual([1, 2, 3, 4]);
    expect(saw[1].phase).toBeCloseTo(Math.PI, 4);

    const tri = buildWaveHarmonics('triangle', 3);
    expect(tri.map((t) => t.freq)).toEqual([1, 3, 5]);
    expect(tri[0].amp / tri[1].amp).toBeCloseTo(9, 2);
  });
});

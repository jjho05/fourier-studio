import type { ArmSnapshot, WaveLayoutMode, WaveSignalType } from '../types/fourier';
import { isLightCanvasBg } from './renderer2d';

export interface Harmonic1DTerm {
  freq: number;
  amp: number;
  phase: number;
  label: string;
}

export interface WaveRenderOptions {
  targetCtx: CanvasRenderingContext2D;
  bufW: number;
  bufH: number;
  logicalW: number;
  logicalH: number;
  scale: number;
  canvasBg: string;
  signalType: WaveSignalType;
  layoutMode: WaveLayoutMode;
  maxHarmonics: number;
  autoIterate: boolean;
  showComponents: boolean;
  showFormula: boolean;
  strokeWidthPx: number;
  circleAlpha01: number;
  phaseRad: number;
  elapsedSec: number;
  imageArms?: ReadonlyArray<ArmSnapshot>;
}

interface WavePalette {
  isLight: boolean;
  fg: string;
  muted: string;
  axis: string;
  ring: string;
  ringSubtle: string;
  vector: string;
  dash: string;
  wave: string;
  compColors: ReadonlyArray<string>;
  hudBg: string;
  hudBorder: string;
  cardBorder: string;
}

function getWavePalette(canvasBg: string): WavePalette {
  const isLight = isLightCanvasBg(canvasBg);
  if (isLight) {
    return {
      isLight: true,
      fg: '#1d1d1f',
      muted: '#6e6e73',
      axis: 'rgba(29, 29, 31, 0.52)',
      ring: 'rgba(225, 29, 72, 0.82)',
      ringSubtle: 'rgba(225, 29, 72, 0.42)',
      vector: '#1d1d1f',
      dash: 'rgba(38, 142, 245, 0.68)',
      wave: '#268ef5',
      compColors: [
        'rgba(225, 29, 72, 0.28)',
        'rgba(139, 92, 246, 0.26)',
        'rgba(16, 185, 129, 0.26)',
        'rgba(245, 158, 11, 0.26)',
      ],
      hudBg: 'rgba(255, 255, 255, 0.88)',
      hudBorder: 'rgba(0, 0, 0, 0.08)',
      cardBorder: 'rgba(0, 0, 0, 0.06)',
    };
  }
  return {
    isLight: false,
    fg: '#f5f5f7',
    muted: '#98989d',
    axis: 'rgba(245, 245, 247, 0.56)',
    ring: 'rgba(255, 77, 109, 0.86)',
    ringSubtle: 'rgba(255, 77, 109, 0.45)',
    vector: '#ffffff',
    dash: 'rgba(125, 211, 252, 0.72)',
    wave: '#4db2ff',
    compColors: [
      'rgba(255, 99, 132, 0.30)',
      'rgba(167, 139, 250, 0.28)',
      'rgba(52, 211, 153, 0.26)',
      'rgba(251, 191, 36, 0.26)',
    ],
    hudBg: 'rgba(22, 22, 26, 0.78)',
    hudBorder: 'rgba(255, 255, 255, 0.09)',
    cardBorder: 'rgba(255, 255, 255, 0.06)',
  };
}

/** Construye los coeficientes exactos de la Serie de Fourier para la onda elegida (amplitud normalizada ~1). */
export function buildWaveHarmonics(
  signalType: WaveSignalType,
  count: number,
  imageArms?: ReadonlyArray<ArmSnapshot>,
): Harmonic1DTerm[] {
  const safeCount = Math.max(1, Math.min(64, Math.round(count)));

  if (signalType === 'image_signal' && imageArms && imageArms.length > 0 && imageArms[0].epicycles.length > 1) {
    const ac = imageArms[0].epicycles.filter((e) => e.freq !== 0 && e.amp > 0.001);
    if (ac.length > 0) {
      const sorted = [...ac].sort((a, b) => b.amp - a.amp).slice(0, safeCount);
      const sumTop = sorted.slice(0, 4).reduce((s, e) => s + e.amp, 0) || 1;
      const normScale = 1.05 / sumTop;
      return sorted.map((e) => ({
        freq: e.freq,
        amp: e.amp * normScale,
        phase: e.phase,
        label: `k=${e.freq}`,
      }));
    }
  }

  const terms: Harmonic1DTerm[] = [];

  if (signalType === 'sawtooth') {
    // f(t) = (2/pi) * sum_{k=1..N} ((-1)^(k+1) / k) * sin(k*t)
    for (let k = 1; k <= safeCount; k++) {
      const sign = k % 2 === 1 ? 1 : -1;
      terms.push({
        freq: k,
        amp: (2 / Math.PI) / k,
        phase: sign > 0 ? 0 : Math.PI,
        label: `${k}ω`,
      });
    }
    return terms;
  }

  if (signalType === 'triangle') {
    // f(t) = (8/pi^2) * sum_{m=1..N} ((-1)^(m+1) / (2m-1)^2) * sin((2m-1)*t)
    for (let m = 1; m <= safeCount; m++) {
      const n = 2 * m - 1;
      const sign = m % 2 === 1 ? 1 : -1;
      terms.push({
        freq: n,
        amp: (8 / (Math.PI * Math.PI)) / (n * n) * 1.12,
        phase: sign > 0 ? 0 : Math.PI,
        label: `${n}ω`,
      });
    }
    return terms;
  }

  if (signalType === 'pulse') {
    // Tren de pulsos estrechos (duty cycle D = 0.25): rico en armónicos pares e impares
    const duty = 0.24;
    for (let k = 1; k <= safeCount; k++) {
      const raw = (2 / (k * Math.PI)) * Math.sin(k * Math.PI * duty);
      if (Math.abs(raw) < 1e-4) continue;
      terms.push({
        freq: k,
        amp: Math.abs(raw) * 1.35,
        phase: raw >= 0 ? Math.PI / 2 : -Math.PI / 2,
        label: `${k}ω`,
      });
    }
    return terms.length > 0 ? terms : [{ freq: 1, amp: 0.8, phase: 0, label: '1ω' }];
  }

  if (signalType === 'rectified') {
    // Onda senoidal rectificada de onda completa: f(t) = 2/pi - (4/pi) * sum_{k=1..N} cos(2kt)/(4k^2 - 1)
    for (let k = 1; k <= safeCount; k++) {
      const n = 2 * k;
      const amp = (4 / Math.PI) / (4 * k * k - 1) * 1.65;
      terms.push({
        freq: n,
        amp,
        phase: -Math.PI / 2,
        label: `${n}ω`,
      });
    }
    return terms;
  }

  // Default: Onda Cuadrada clásica (impares 1, 3, 5, ...): f(t) = (4/pi) * sum sin((2m-1)t)/(2m-1)
  for (let m = 1; m <= safeCount; m++) {
    const n = 2 * m - 1;
    terms.push({
      freq: n,
      amp: (4 / Math.PI) / n * 0.85,
      phase: 0,
      label: `${n}ω`,
    });
  }
  return terms;
}

function getWaveFormulaMeta(signalType: WaveSignalType): { title: string; eqText: string } {
  switch (signalType) {
    case 'sawtooth':
      return { title: 'Diente de sierra', eqText: 'y(t) = (2/π) ∑ (−1)ᵏ⁺¹ sin(kωt) / k' };
    case 'triangle':
      return { title: 'Onda triangular', eqText: 'y(t) = (8/π²) ∑ (−1)ᵐ⁺¹ sin((2m−1)ωt) / (2m−1)²' };
    case 'pulse':
      return { title: 'Tren de pulsos', eqText: 'y(t) = ∑ [2 sin(kπD) / kπ] cos(kωt)' };
    case 'rectified':
      return { title: 'Rectificada completa', eqText: 'y(t) = 2/π − (4/π) ∑ cos(2kωt) / (4k² − 1)' };
    case 'image_signal':
      return { title: 'Señal del trazo 2D', eqText: 'y(t) = Im { ∑ cₖ e^(i k ω t) }' };
    default:
      return { title: 'Onda cuadrada', eqText: 'y(t) = (4/π) ∑ sin((2m−1)ωt) / (2m−1)' };
  }
}

function drawArrowHead(
  ctx: CanvasRenderingContext2D,
  fromX: number,
  fromY: number,
  toX: number,
  toY: number,
  headLen: number,
  color: string,
): void {
  const angle = Math.atan2(toY - fromY, toX - fromX);
  ctx.save();
  ctx.fillStyle = color;
  ctx.beginPath();
  ctx.moveTo(toX, toY);
  ctx.lineTo(toX - headLen * Math.cos(angle - Math.PI / 6.2), toY - headLen * Math.sin(angle - Math.PI / 6.2));
  ctx.lineTo(toX - headLen * Math.cos(angle + Math.PI / 6.2), toY - headLen * Math.sin(angle + Math.PI / 6.2));
  ctx.closePath();
  ctx.fill();
  ctx.restore();
}

interface OscilloscopeCellOpts {
  ctx: CanvasRenderingContext2D;
  x: number;
  y: number;
  w: number;
  h: number;
  terms: ReadonlyArray<Harmonic1DTerm>;
  phaseRad: number;
  pal: WavePalette;
  strokeWidthPx: number;
  circleAlpha01: number;
  showOverlayComponents: boolean;
  badgeText: string;
  accentWaveColor?: string;
  compact?: boolean;
}

/**
 * Dibuja una celda completa [Epiciclos Fasoriales Rojos + Flecha Blanca] ---> [Gráfica Cartesiana de Onda en Vivo]
 */
function drawOscilloscopeCell(opts: OscilloscopeCellOpts): void {
  const {
    ctx,
    x,
    y,
    w,
    h,
    terms,
    phaseRad,
    pal,
    strokeWidthPx,
    circleAlpha01,
    showOverlayComponents,
    badgeText,
    accentWaveColor,
    compact = false,
  } = opts;

  if (w < 60 || h < 40 || terms.length === 0) return;

  const headerPad = compact ? Math.max(15, 20 * (w / 720)) : Math.max(18, 24 * (w / 720));
  const innerH = Math.max(40, h - headerPad);
  const ui = Math.min(w / 720, innerH / (compact ? 170 : 350));
  const cy = y + headerPad + innerH * 0.54;

  // Geometría proporcional idéntica a los diagramas clásicos de Fourier
  const maxAmpR = Math.min(innerH * (compact ? 0.31 : 0.29), w * (compact ? 0.11 : 0.145));
  const phasorCx = x + Math.max(maxAmpR * 1.48, w * (compact ? 0.15 : 0.19));
  const axisX = phasorCx + maxAmpR * (compact ? 1.55 : 1.72);
  const axisRight = x + w - Math.max(16, w * 0.045);
  const waveSpanW = Math.max(40, axisRight - axisX - 18 * ui);
  const axisHalfH = maxAmpR * (compact ? 1.24 : 1.32);

  // Etiqueta discreta arriba del bloque, separada de la flecha del eje Y
  ctx.save();
  const labelFontPx = Math.max(10.5, Math.round((compact ? 12.5 : 14.5) * ui));
  ctx.font = `500 ${labelFontPx}px -apple-system, BlinkMacSystemFont, "SF Pro Text", Inter, sans-serif`;
  ctx.fillStyle = pal.muted;
  ctx.textAlign = 'left';
  ctx.textBaseline = 'top';
  const labelX = Math.max(x + 4, phasorCx - maxAmpR * 0.95);
  ctx.fillText(badgeText, labelX, y + 2, Math.max(40, x + w - labelX - 6));
  ctx.restore();

  // 1. Ejes cartesianos con flecha superior y marcas de periodo (T, 2T, 3T)
  ctx.save();
  ctx.strokeStyle = pal.axis;
  ctx.lineWidth = Math.max(1, 1.35 * ui);
  ctx.beginPath();
  // Eje vertical Y
  ctx.moveTo(axisX, cy + axisHalfH);
  ctx.lineTo(axisX, cy - axisHalfH - 8 * ui);
  // Eje horizontal t
  ctx.moveTo(axisX - 5 * ui, cy);
  ctx.lineTo(axisRight, cy);

  // Ticks de amplitud (+A, -A) y periodos en eje t
  const tickLen = Math.max(3, 4.5 * ui);
  const refAmpY = maxAmpR * 0.85;
  ctx.moveTo(axisX - tickLen, cy - refAmpY);
  ctx.lineTo(axisX + tickLen, cy - refAmpY);
  ctx.moveTo(axisX - tickLen, cy + refAmpY);
  ctx.lineTo(axisX + tickLen, cy + refAmpY);

  const periods = 3;
  for (let p = 1; p <= periods; p++) {
    const px = axisX + (waveSpanW * p) / periods;
    ctx.moveTo(px, cy - tickLen);
    ctx.lineTo(px, cy + tickLen);
  }
  ctx.stroke();

  // Punta de flecha blanca/oscura en el eje vertical superior
  drawArrowHead(ctx, axisX, cy, axisX, cy - axisHalfH - 11 * ui, Math.max(7, 11 * ui), pal.fg);
  ctx.restore();

  // 2. Cadena de Epiciclos / Fasores girando a la izquierda
  let curX = phasorCx;
  let curY = cy;
  const joints: Array<{ x0: number; y0: number; x1: number; y1: number; r: number }> = [];

  for (let i = 0; i < terms.length; i++) {
    const term = terms[i];
    const r = term.amp * maxAmpR;
    const ang = term.freq * phaseRad + term.phase;
    const nx = curX + r * Math.cos(ang);
    // Usamos -sin para que +1 apunte hacia arriba en pantalla (eje +Y matemático)
    const ny = curY - r * Math.sin(ang);
    joints.push({ x0: curX, y0: curY, x1: nx, y1: ny, r });
    curX = nx;
    curY = ny;
  }

  if (circleAlpha01 > 0.01) {
    ctx.save();
    ctx.globalAlpha = Math.max(0.15, circleAlpha01);

    // Círculos rojos/coral de cada armónico
    for (let i = 0; i < joints.length; i++) {
      const j = joints[i];
      if (j.r < 0.75) continue;
      ctx.strokeStyle = i === 0 ? pal.ring : pal.ringSubtle;
      ctx.lineWidth = Math.max(1, (i === 0 ? 1.85 : 1.35) * ui);
      ctx.beginPath();
      ctx.arc(j.x0, j.y0, j.r, 0, Math.PI * 2);
      ctx.stroke();
    }

    // Radios / vectores blancos encadenados + flecha en la resultante
    ctx.strokeStyle = pal.vector;
    ctx.lineWidth = Math.max(1.2, (compact ? 1.8 : 2.2) * ui);
    ctx.lineCap = 'round';
    ctx.lineJoin = 'round';
    ctx.beginPath();
    ctx.moveTo(phasorCx, cy);
    for (let i = 0; i < joints.length; i++) {
      ctx.lineTo(joints[i].x1, joints[i].y1);
    }
    ctx.stroke();

    // Punta de flecha en el vector resultante o eslabón final significativo
    const arrowOrigin =
      joints.length === 1
        ? { x: phasorCx, y: cy }
        : Math.hypot(curX - phasorCx, curY - cy) > 5 * ui
          ? { x: phasorCx, y: cy }
          : { x: joints[joints.length - 1].x0, y: joints[joints.length - 1].y0 };
    drawArrowHead(
      ctx,
      arrowOrigin.x,
      arrowOrigin.y,
      curX,
      curY,
      Math.max(6, (compact ? 8.5 : 10.5) * ui),
      pal.vector,
    );
    ctx.restore();
  }

  // 3. Animación de las ondas armónicas individuales detrás (cuando está activa)
  const samples = compact ? 180 : 320;
  const totalSpanRad = periods * Math.PI * 2;

  if (showOverlayComponents && terms.length > 1) {
    const maxOverlay = Math.min(terms.length, 4);
    ctx.save();
    ctx.lineWidth = Math.max(0.9, 1.15 * ui);
    for (let m = 0; m < maxOverlay; m++) {
      const term = terms[m];
      const r = term.amp * maxAmpR;
      if (r < 1.2) continue;
      ctx.strokeStyle = pal.compColors[m % pal.compColors.length];
      ctx.beginPath();
      for (let sIdx = 0; sIdx <= samples; sIdx++) {
        const u = sIdx / samples;
        const tau = phaseRad - u * totalSpanRad;
        const py = cy - r * Math.sin(term.freq * tau + term.phase);
        const px = axisX + u * waveSpanW;
        if (sIdx === 0) ctx.moveTo(px, py);
        else ctx.lineTo(px, py);
      }
      ctx.stroke();
    }
    ctx.restore();
  }

  // 4. Línea horizontal punteada proyectando desde la punta exacta del fasor hasta el inicio de la onda
  ctx.save();
  ctx.strokeStyle = pal.dash;
  ctx.lineWidth = Math.max(1, 1.45 * ui);
  ctx.setLineDash([Math.max(3, 4.5 * ui), Math.max(3, 4.5 * ui)]);
  ctx.beginPath();
  ctx.moveTo(curX, curY);
  ctx.lineTo(axisX + waveSpanW * 0.88, curY);
  ctx.stroke();
  ctx.restore();

  // 5. Trazo principal de la onda compuesta desplazándose en tiempo real
  const waveColor = accentWaveColor || pal.wave;
  ctx.save();
  ctx.strokeStyle = waveColor;
  ctx.lineWidth = Math.max(1.3, strokeWidthPx * (compact ? 0.88 : 1.05) * ui);
  ctx.lineJoin = 'round';
  ctx.lineCap = 'round';
  ctx.beginPath();
  for (let sIdx = 0; sIdx <= samples; sIdx++) {
    const u = sIdx / samples;
    const tau = phaseRad - u * totalSpanRad;
    let sumY = 0;
    for (let i = 0; i < terms.length; i++) {
      const t = terms[i];
      sumY += t.amp * maxAmpR * Math.sin(t.freq * tau + t.phase);
    }
    const px = axisX + u * waveSpanW;
    const py = cy - sumY;
    if (sIdx === 0) ctx.moveTo(px, py);
    else ctx.lineTo(px, py);
  }
  ctx.stroke();

  // Punto luminoso en el cruce con el eje Y (donde inyecta la línea punteada)
  ctx.fillStyle = pal.vector;
  ctx.beginPath();
  ctx.arc(axisX, curY, Math.max(2.2, 3.2 * ui), 0, Math.PI * 2);
  ctx.fill();
  ctx.restore();
}

export function renderFourierWavesFrame(opts: WaveRenderOptions): void {
  const {
    targetCtx,
    bufW,
    bufH,
    logicalW,
    logicalH,
    scale,
    canvasBg,
    signalType,
    layoutMode,
    maxHarmonics,
    autoIterate,
    showComponents,
    showFormula,
    strokeWidthPx,
    circleAlpha01,
    phaseRad,
    elapsedSec,
    imageArms,
  } = opts;

  const pal = getWavePalette(canvasBg);

  // Limpiar lienzo completo
  targetCtx.save();
  targetCtx.setTransform(1, 0, 0, 1, 0, 0);
  targetCtx.fillStyle = canvasBg;
  targetCtx.fillRect(0, 0, bufW, bufH);
  targetCtx.restore();

  targetCtx.save();
  targetCtx.setTransform(scale, 0, 0, scale, 0, 0);

  const allTerms = buildWaveHarmonics(signalType, maxHarmonics, imageArms);
  const totalAvailable = allTerms.length;

  // Cálculo de la iteración progresiva en vivo (1 -> 2 -> ... -> N)
  const iterStepSec = 1.15;
  const activeIterCount = autoIterate
    ? (Math.floor(elapsedSec / iterStepSec) % totalAvailable) + 1
    : totalAvailable;

  // HUD superior minimalista de la serie de ondas
  let topOffset = 28;
  if (showFormula) {
    const meta = getWaveFormulaMeta(signalType);
    const s = Math.min(logicalW / 1920, logicalH / 1080);
    const cardW = Math.min(logicalW * 0.88, 760 * Math.max(0.85, s));
    const cardH = 88 * Math.max(0.85, s);
    const bx = (logicalW - cardW) / 2;
    const by = 18;

    targetCtx.fillStyle = pal.hudBg;
    targetCtx.strokeStyle = pal.hudBorder;
    targetCtx.lineWidth = 1;
    targetCtx.beginPath();
    if (typeof targetCtx.roundRect === 'function') targetCtx.roundRect(bx, by, cardW, cardH, 14);
    else targetCtx.rect(bx, by, cardW, cardH);
    targetCtx.fill();
    targetCtx.stroke();

    targetCtx.textAlign = 'center';
    targetCtx.textBaseline = 'middle';
    targetCtx.fillStyle = pal.muted;
    targetCtx.font = `500 ${Math.round(14 * Math.max(0.85, s))}px -apple-system, BlinkMacSystemFont, "SF Pro Text", Inter, sans-serif`;
    const subInfo = autoIterate
      ? `${meta.title}  ·  Iterando N = ${activeIterCount} / ${totalAvailable} ondas`
      : `${meta.title}  ·  N = ${totalAvailable} ondas activas`;
    targetCtx.fillText(subInfo, logicalW / 2, by + cardH * 0.31, cardW - 28);

    targetCtx.fillStyle = pal.fg;
    targetCtx.font = `italic ${Math.round(24 * Math.max(0.85, s))}px Georgia, "Times New Roman", serif`;
    targetCtx.fillText(meta.eqText, logicalW / 2, by + cardH * 0.70, cardW - 36);

    topOffset = by + cardH + 16;
  }

  const padX = logicalW * 0.035;
  const availW = logicalW - padX * 2;
  const availH = logicalH - topOffset - 24;
  const isPortrait = logicalH > logicalW * 1.15;

  if (layoutMode === 'grid_iterations') {
    // Cuadrícula 2×2 estilo referencia clásica mostrando 4 etapas progresivas de iteración
    const counts =
      totalAvailable <= 4
        ? [
            1,
            Math.min(2, totalAvailable),
            Math.min(3, totalAvailable),
            activeIterCount,
          ]
        : [
            Math.max(1, Math.min(2, totalAvailable)),
            Math.max(2, Math.round(totalAvailable * 0.22)),
            Math.max(4, Math.round(totalAvailable * 0.52)),
            activeIterCount,
          ];

    const cols = isPortrait ? 1 : 2;
    const rows = isPortrait ? 4 : 2;
    const colW = availW / cols;
    const rowH = availH / rows;

    for (let idx = 0; idx < 4; idx++) {
      const col = idx % cols;
      const row = Math.floor(idx / cols);
      const cellX = padX + col * colW;
      const cellY = topOffset + row * rowH;
      const kCount = Math.max(1, Math.min(totalAvailable, counts[idx]));
      const sliceTerms = allTerms.slice(0, kCount);
      const isLiveIterCell = idx === 3 && autoIterate;
      const label = isLiveIterCell
        ? `Iteración en vivo · N = ${kCount} / ${totalAvailable}`
        : `Aproximación · N = ${kCount} ${kCount === 1 ? 'armónico' : 'armónicos'}`;

      drawOscilloscopeCell({
        ctx: targetCtx,
        x: cellX + 8,
        y: cellY + 6,
        w: colW - 16,
        h: rowH - 12,
        terms: sliceTerms,
        phaseRad,
        pal,
        strokeWidthPx,
        circleAlpha01,
        showOverlayComponents: showComponents,
        badgeText: label,
      });
    }
  } else {
    // Modo Desglose Onda por Onda: Arriba la suma iterativa, abajo cada armónico individual animado
    const heroH = availH * (isPortrait ? 0.36 : 0.50);
    const activeTerms = allTerms.slice(0, activeIterCount);

    drawOscilloscopeCell({
      ctx: targetCtx,
      x: padX + (isPortrait ? 8 : availW * 0.06),
      y: topOffset,
      w: isPortrait ? availW - 16 : availW * 0.88,
      h: heroH,
      terms: activeTerms,
      phaseRad,
      pal,
      strokeWidthPx: strokeWidthPx * 1.15,
      circleAlpha01,
      showOverlayComponents: showComponents,
      badgeText: autoIterate
        ? `Señal resultante (sumando onda ${activeIterCount} de ${totalAvailable})`
        : `Señal resultante (${totalAvailable} ondas sumadas)`,
    });

    // Separador sutil
    targetCtx.strokeStyle = pal.cardBorder;
    targetCtx.lineWidth = 1;
    targetCtx.beginPath();
    targetCtx.moveTo(padX + 24, topOffset + heroH + 4);
    targetCtx.lineTo(padX + availW - 24, topOffset + heroH + 4);
    targetCtx.stroke();

    // Cuadrícula inferior (1×4 en vertical 9:16 o 2×2 en horizontal) con las primeras 4 ondas individuales
    const individualCount = Math.min(4, totalAvailable);
    const subTop = topOffset + heroH + 12;
    const subH = availH - heroH - 12;
    const subCols = isPortrait ? 1 : 2;
    const subRows = isPortrait ? 4 : 2;
    const colW = availW / subCols;
    const rowH = subH / subRows;
    const indivColors = pal.isLight
      ? ['#e11d48', '#7c3aed', '#059669', '#d97706']
      : ['#ff5c8a', '#a78bfa', '#34d399', '#fbbf24'];

    for (let i = 0; i < individualCount; i++) {
      const col = i % subCols;
      const row = Math.floor(i / subCols);
      const term = allTerms[i];
      const isIncludedNow = i < activeIterCount;
      // Escalar ligeramente armónicos altos individuales para que se aprecie su oscilación propia
      const boostedTerm: Harmonic1DTerm = {
        ...term,
        amp: Math.max(0.24, Math.min(0.85, term.amp * (1 + i * 0.35))),
      };

      targetCtx.save();
      if (!isIncludedNow) targetCtx.globalAlpha = 0.28;
      drawOscilloscopeCell({
        ctx: targetCtx,
        x: padX + col * colW + 8,
        y: subTop + row * rowH + 2,
        w: colW - 16,
        h: rowH - 4,
        terms: [boostedTerm],
        phaseRad,
        pal,
        strokeWidthPx: strokeWidthPx * 0.95,
        circleAlpha01,
        showOverlayComponents: false,
        badgeText: `Onda individual #${i + 1} (${term.label} · A=${term.amp.toFixed(2)})`,
        accentWaveColor: indivColors[i % indivColors.length],
        compact: true,
      });
      targetCtx.restore();
    }
  }

  targetCtx.restore();
}

import type { BgMode, CustomBgSeed, RenderMode } from '../types/fourier';

export interface ForegroundMaskOutput {
  fgMask: Uint8Array;
  source: 'heuristic';
  elapsedMs: number;
}

/**
 * Extrae una máscara binaria del sujeto (0 = fondo, 1 = objeto).
 * Soporta transparencia alfa nativa, fondo sólido uniforme, patrón ajedrezado y clics del usuario.
 */
export function extractForegroundMaskHeuristic(
  imgData: ImageData,
  w: number,
  h: number,
  bgMode: BgMode,
  bgTol: number,
  customBgSeeds: CustomBgSeed[] = [],
): Uint8Array {
  const data = imgData.data;
  const N = w * h;
  const fg = new Uint8Array(N);

  let transparentBorder = 0;
  let totalBorder = 0;
  for (let x = 0; x < w; x++) {
    totalBorder += 2;
    if (data[x * 4 + 3] < 90) transparentBorder++;
    if (data[((h - 1) * w + x) * 4 + 3] < 90) transparentBorder++;
  }
  for (let y = 1; y < h - 1; y++) {
    totalBorder += 2;
    if (data[y * w * 4 + 3] < 90) transparentBorder++;
    if (data[(y * w + (w - 1)) * 4 + 3] < 90) transparentBorder++;
  }

  const hasNativeAlpha = totalBorder > 0 && transparentBorder / totalBorder > 0.14;
  const effectiveMode: BgMode =
    bgMode === 'auto'
      ? hasNativeAlpha
        ? 'keep'
        : 'remove'
      : bgMode;

  if (effectiveMode === 'keep' && customBgSeeds.length === 0) {
    for (let i = 0; i < N; i++) {
      fg[i] = data[i * 4 + 3] >= 90 ? 1 : 0;
    }
    return fg;
  }

  // Inicializar píxeles opacos como candidatos a foreground
  for (let i = 0; i < N; i++) {
    fg[i] = data[i * 4 + 3] >= 90 ? 1 : 0;
  }

  if (effectiveMode !== 'keep') {
    // Muestrear píxeles del perímetro para estimar clusters de fondo (incluye checkerboard dual)
    const borderSamples: Array<[number, number, number]> = [];
    const addSample = (idx: number) => {
      if (data[idx * 4 + 3] < 90) return;
      borderSamples.push([data[idx * 4], data[idx * 4 + 1], data[idx * 4 + 2]]);
    };
    const stepX = Math.max(1, Math.floor(w / 48));
    const stepY = Math.max(1, Math.floor(h / 48));
    for (let x = 0; x < w; x += stepX) {
      addSample(x);
      addSample((h - 1) * w + x);
    }
    for (let y = 0; y < h; y += stepY) {
      addSample(y * w);
      addSample(y * w + (w - 1));
    }

    const bgClusters: Array<[number, number, number]> = [];
    if (borderSamples.length > 0) {
      bgClusters.push(borderSamples[0]);
      for (let i = 1; i < borderSamples.length && bgClusters.length < 4; i++) {
        const s = borderSamples[i];
        let minD = Infinity;
        for (const c of bgClusters) {
          const d = Math.hypot(s[0] - c[0], s[1] - c[1], s[2] - c[2]);
          if (d < minD) minD = d;
        }
        if (minD > 26 && minD < 150) {
          // Verificar que haya cierta presencia en el borde (evita meter al sujeto si toca un borde)
          let matches = 0;
          for (let j = 0; j < borderSamples.length; j++) {
            const b = borderSamples[j];
            if (Math.hypot(b[0] - s[0], b[1] - s[1], b[2] - s[2]) < 24) matches++;
          }
          if (matches >= Math.max(2, borderSamples.length * 0.08)) {
            bgClusters.push(s);
          }
        }
      }
    }

    const tol = Math.max(8, bgTol);
    const tolSq = tol * tol;
    const isBgColor = (idx: number): boolean => {
      const a = data[idx * 4 + 3];
      if (a < 90) return true;
      if (bgClusters.length === 0) return false;
      const r = data[idx * 4];
      const g = data[idx * 4 + 1];
      const b = data[idx * 4 + 2];
      for (let c = 0; c < bgClusters.length; c++) {
        const cl = bgClusters[c];
        const dSq = (r - cl[0]) ** 2 + (g - cl[1]) ** 2 + (b - cl[2]) ** 2;
        if (dSq <= tolSq) return true;
      }
      return false;
    };

    // Flood fill desde el perímetro externo
    const visited = new Uint8Array(N);
    const queue = new Int32Array(N);
    let qh = 0;
    let qt = 0;

    const pushSeed = (idx: number) => {
      if (!visited[idx] && isBgColor(idx)) {
        visited[idx] = 1;
        fg[idx] = 0;
        queue[qt++] = idx;
      }
    };

    for (let x = 0; x < w; x++) {
      pushSeed(x);
      pushSeed((h - 1) * w + x);
    }
    for (let y = 1; y < h - 1; y++) {
      pushSeed(y * w);
      pushSeed(y * w + (w - 1));
    }

    while (qh < qt) {
      const cur = queue[qh++];
      const cx = cur % w;
      const cy = (cur / w) | 0;
      if (cx > 0) pushSeed(cur - 1);
      if (cx + 1 < w) pushSeed(cur + 1);
      if (cy > 0) pushSeed(cur - w);
      if (cy + 1 < h) pushSeed(cur + w);
    }

    // Modo quitar huecos internos que compartan exactamente un cluster de fondo
    if (effectiveMode === 'remove_holes' && bgClusters.length > 0) {
      const holeTolSq = (tol * 0.72) ** 2;
      for (let i = 0; i < N; i++) {
        if (!fg[i]) continue;
        const r = data[i * 4];
        const g = data[i * 4 + 1];
        const b = data[i * 4 + 2];
        for (let c = 0; c < bgClusters.length; c++) {
          const cl = bgClusters[c];
          const dSq = (r - cl[0]) ** 2 + (g - cl[1]) ** 2 + (b - cl[2]) ** 2;
          if (dSq <= holeTolSq) {
            fg[i] = 0;
            break;
          }
        }
      }
    }
  }

  // Aplicar semillas personalizadas (cuentagotas interactivo del usuario) mediante BFS contiguo local
  if (customBgSeeds.length > 0) {
    const seedTolSq = Math.max(18, bgTol * 0.92) ** 2;
    const queue = new Int32Array(N);
    for (const seed of customBgSeeds) {
      const sx = Math.max(0, Math.min(w - 1, Math.floor(seed.nx * w)));
      const sy = Math.max(0, Math.min(h - 1, Math.floor(seed.ny * h)));
      const startIdx = sy * w + sx;
      if (!fg[startIdx]) continue;
      const sr = seed.rgb[0];
      const sg = seed.rgb[1];
      const sb = seed.rgb[2];
      const visited = new Uint8Array(N);
      let qh = 0;
      let qt = 0;
      visited[startIdx] = 1;
      fg[startIdx] = 0;
      queue[qt++] = startIdx;

      while (qh < qt) {
        const cur = queue[qh++];
        const cx = cur % w;
        const cy = (cur / w) | 0;
        const neighbors: number[] = [];
        if (cx > 0) neighbors.push(cur - 1);
        if (cx + 1 < w) neighbors.push(cur + 1);
        if (cy > 0) neighbors.push(cur - w);
        if (cy + 1 < h) neighbors.push(cur + w);

        for (let k = 0; k < neighbors.length; k++) {
          const ni = neighbors[k];
          if (visited[ni] || !fg[ni]) continue;
          visited[ni] = 1;
          const dr = data[ni * 4] - sr;
          const dg = data[ni * 4 + 1] - sg;
          const db = data[ni * 4 + 2] - sb;
          if (dr * dr + dg * dg + db * db <= seedTolSq) {
            fg[ni] = 0;
            queue[qt++] = ni;
          }
        }
      }
    }
  }

  // Descartar pequeñas islas sueltas de < 10 px
  const checked = new Uint8Array(N);
  const compQueue = new Int32Array(N);
  for (let i = 0; i < N; i++) {
    if (!fg[i] || checked[i]) continue;
    let qh = 0;
    let qt = 0;
    checked[i] = 1;
    compQueue[qt++] = i;
    while (qh < qt) {
      const cur = compQueue[qh++];
      const cx = cur % w;
      const cy = (cur / w) | 0;
      if (cx > 0 && fg[cur - 1] && !checked[cur - 1]) {
        checked[cur - 1] = 1;
        compQueue[qt++] = cur - 1;
      }
      if (cx + 1 < w && fg[cur + 1] && !checked[cur + 1]) {
        checked[cur + 1] = 1;
        compQueue[qt++] = cur + 1;
      }
      if (cy > 0 && fg[cur - w] && !checked[cur - w]) {
        checked[cur - w] = 1;
        compQueue[qt++] = cur - w;
      }
      if (cy + 1 < h && fg[cur + w] && !checked[cur + w]) {
        checked[cur + w] = 1;
        compQueue[qt++] = cur + w;
      }
    }
    if (qt < 10) {
      for (let k = 0; k < qt; k++) {
        fg[compQueue[k]] = 0;
      }
    }
  }

  // Fallback de seguridad: si la detección agresiva eliminó >98% pero hay opacos, conservar por alfa
  let fgSum = 0;
  let opaqueSum = 0;
  for (let i = 0; i < N; i++) {
    if (fg[i]) fgSum++;
    if (data[i * 4 + 3] >= 90) opaqueSum++;
  }
  if (fgSum < 24 && opaqueSum > 48 && customBgSeeds.length === 0) {
    for (let i = 0; i < N; i++) {
      fg[i] = data[i * 4 + 3] >= 90 ? 1 : 0;
    }
  }

  return fg;
}

export function extractForegroundMaskAlgorithmic(
  imgData: ImageData,
  w: number,
  h: number,
  bgMode: BgMode,
  bgTol: number,
  customBgSeeds: CustomBgSeed[],
): ForegroundMaskOutput {
  const t0 = performance.now();
  const fgMask = extractForegroundMaskHeuristic(imgData, w, h, bgMode, bgTol, customBgSeeds);
  return {
    fgMask,
    source: 'heuristic',
    elapsedMs: performance.now() - t0,
  };
}

/**
 * Filtro bilateral rápido guiado por luminancia/color con LUT para suavizar ruido JPEG/textura
 * sin borrar contornos finos ni esquinas nítidas.
 */
export function applyBilateralSmoothingFast(
  imgData: ImageData,
  fgMask: Uint8Array,
  w: number,
  h: number,
  smoothStrength: number,
): ImageData {
  if (smoothStrength <= 0) return imgData;
  const src = imgData.data;
  const out = new ImageData(w, h);
  const dst = out.data;

  const norm = smoothStrength / 100;
  const passes = smoothStrength > 55 ? 2 : 1;
  const sigmaColor = 16 + norm * 38;
  const invTwoSigmaSq = 1 / (2 * sigmaColor * sigmaColor);

  const rangeLut = new Float32Array(256 * 3 + 1);
  for (let d = 0; d < rangeLut.length; d++) {
    const distPerCh = d / 1.732;
    rangeLut[d] = Math.exp(-(distPerCh * distPerCh) * invTwoSigmaSq);
  }

  let cur = new Uint8ClampedArray(src);
  let nxt = new Uint8ClampedArray(src.length);

  for (let pass = 0; pass < passes; pass++) {
    for (let y = 0; y < h; y++) {
      for (let x = 0; x < w; x++) {
        const idx = y * w + x;
        const i4 = idx * 4;
        if (!fgMask[idx]) {
          nxt[i4] = cur[i4];
          nxt[i4 + 1] = cur[i4 + 1];
          nxt[i4 + 2] = cur[i4 + 2];
          nxt[i4 + 3] = cur[i4 + 3];
          continue;
        }
        const cr = cur[i4];
        const cg = cur[i4 + 1];
        const cb = cur[i4 + 2];

        let wSum = 1.0;
        let rAcc = cr;
        let gAcc = cg;
        let bAcc = cb;

        const y0 = Math.max(0, y - 1);
        const y1 = Math.min(h - 1, y + 1);
        const x0 = Math.max(0, x - 1);
        const x1 = Math.min(w - 1, x + 1);

        for (let ny = y0; ny <= y1; ny++) {
          for (let nx = x0; nx <= x1; nx++) {
            if (nx === x && ny === y) continue;
            const nIdx = ny * w + nx;
            if (!fgMask[nIdx]) continue;
            const n4 = nIdx * 4;
            const diffSum =
              Math.abs(cur[n4] - cr) +
              Math.abs(cur[n4 + 1] - cg) +
              Math.abs(cur[n4 + 2] - cb);
            const wt = rangeLut[Math.min(rangeLut.length - 1, diffSum)];
            wSum += wt;
            rAcc += cur[n4] * wt;
            gAcc += cur[n4 + 1] * wt;
            bAcc += cur[n4 + 2] * wt;
          }
        }
        nxt[i4] = Math.round(rAcc / wSum);
        nxt[i4 + 1] = Math.round(gAcc / wSum);
        nxt[i4 + 2] = Math.round(bAcc / wSum);
        nxt[i4 + 3] = cur[i4 + 3];
      }
    }
    const tmp = cur;
    cur = nxt;
    nxt = tmp;
  }

  dst.set(cur);
  return out;
}

export interface ColorLayerResult {
  posterImageData: ImageData;
  regionCode: Int32Array | Uint8Array;
  palette: Array<[number, number, number]>;
}

/**
 * Cuantización cromática Farthest-Point K-Means + fusión RAG de degradados suaves (en vectors_only).
 */
export function createUniversalColorLayer(
  smoothedImgData: ImageData,
  fgMask: Uint8Array,
  w: number,
  h: number,
  renderMode: RenderMode,
): ColorLayerResult {
  const src = smoothedImgData.data;
  const out = new ImageData(w, h);
  const dst = out.data;
  const regionCode = new Uint8Array(w * h);

  if (renderMode === 'silhouette_only') {
    let rSum = 0;
    let gSum = 0;
    let bSum = 0;
    let fgCnt = 0;
    for (let i = 0; i < w * h; i++) {
      if (!fgMask[i]) continue;
      regionCode[i] = 1;
      const i4 = i * 4;
      rSum += src[i4];
      gSum += src[i4 + 1];
      bSum += src[i4 + 2];
      fgCnt++;
    }
    if (fgCnt === 0) return { posterImageData: out, regionCode, palette: [] };
    const avgCol: [number, number, number] = [
      Math.round(rSum / fgCnt),
      Math.round(gSum / fgCnt),
      Math.round(bSum / fgCnt),
    ];
    for (let i = 0; i < w * h; i++) {
      if (!fgMask[i]) continue;
      const i4 = i * 4;
      dst[i4] = avgCol[0];
      dst[i4 + 1] = avgCol[1];
      dst[i4 + 2] = avgCol[2];
      dst[i4 + 3] = 255;
    }
    return { posterImageData: out, regionCode, palette: [avgCol] };
  }

  const samples: Array<[number, number, number]> = [];
  const step = Math.max(1, Math.floor((w * h) / 2200));
  for (let i = 0; i < w * h; i += step) {
    if (fgMask[i]) samples.push([src[i * 4], src[i * 4 + 1], src[i * 4 + 2]]);
  }
  if (samples.length === 0) {
    return { posterImageData: out, regionCode, palette: [] };
  }

  const K = 10;
  const centroids: Array<[number, number, number]> = [[samples[0][0], samples[0][1], samples[0][2]]];
  while (centroids.length < K && centroids.length < samples.length) {
    let bestIdx = -1;
    let bestDist = -1;
    for (let i = 0; i < samples.length; i++) {
      const s = samples[i];
      let minD = Infinity;
      for (let c = 0; c < centroids.length; c++) {
        const dc =
          (s[0] - centroids[c][0]) ** 2 +
          (s[1] - centroids[c][1]) ** 2 +
          (s[2] - centroids[c][2]) ** 2;
        if (dc < minD) minD = dc;
      }
      if (minD > bestDist) {
        bestDist = minD;
        bestIdx = i;
      }
    }
    if (bestIdx === -1 || bestDist < 380) break;
    centroids.push([samples[bestIdx][0], samples[bestIdx][1], samples[bestIdx][2]]);
  }

  const kCount = centroids.length;
  const sums: Array<[number, number, number, number]> = Array.from({ length: kCount }, () => [0, 0, 0, 0]);
  for (let it = 0; it < 8; it++) {
    for (let c = 0; c < kCount; c++) {
      sums[c][0] = 0;
      sums[c][1] = 0;
      sums[c][2] = 0;
      sums[c][3] = 0;
    }
    for (let i = 0; i < samples.length; i++) {
      const s = samples[i];
      let bestC = 0;
      let bestD = Infinity;
      for (let c = 0; c < kCount; c++) {
        const d =
          (s[0] - centroids[c][0]) ** 2 +
          (s[1] - centroids[c][1]) ** 2 +
          (s[2] - centroids[c][2]) ** 2;
        if (d < bestD) {
          bestD = d;
          bestC = c;
        }
      }
      sums[bestC][0] += s[0];
      sums[bestC][1] += s[1];
      sums[bestC][2] += s[2];
      sums[bestC][3]++;
    }
    for (let c = 0; c < kCount; c++) {
      if (sums[c][3] > 0) {
        centroids[c][0] = Math.round(sums[c][0] / sums[c][3]);
        centroids[c][1] = Math.round(sums[c][1] / sums[c][3]);
        centroids[c][2] = Math.round(sums[c][2] / sums[c][3]);
      }
    }
  }

  for (let i = 0; i < w * h; i++) {
    if (!fgMask[i]) {
      dst[i * 4 + 3] = 0;
      regionCode[i] = 0;
      continue;
    }
    const r = src[i * 4];
    const g = src[i * 4 + 1];
    const b = src[i * 4 + 2];
    let bestC = 0;
    let bestD = Infinity;
    for (let c = 0; c < kCount; c++) {
      const d = (r - centroids[c][0]) ** 2 + (g - centroids[c][1]) ** 2 + (b - centroids[c][2]) ** 2;
      if (d < bestD) {
        bestD = d;
        bestC = c;
      }
    }
    regionCode[i] = bestC + 1;
  }

  const cleanCode = new Uint8Array(regionCode);
  const counts = new Uint8Array(kCount + 1);
  for (let y = 1; y < h - 1; y++) {
    for (let x = 1; x < w - 1; x++) {
      const idx = y * w + x;
      if (!fgMask[idx]) continue;
      counts.fill(0);
      for (let dy = -1; dy <= 1; dy++) {
        for (let dx = -1; dx <= 1; dx++) {
          counts[regionCode[(y + dy) * w + (x + dx)]]++;
        }
      }
      const ownC = regionCode[idx];
      let bestC = ownC;
      let maxCnt = 0;
      for (let c = 1; c <= kCount; c++) {
        if (counts[c] > maxCnt) {
          maxCnt = counts[c];
          bestC = c;
        }
      }
      if (maxCnt >= 5 && bestC !== ownC && ownC > 0) {
        const i4 = idx * 4;
        const pr = src[i4];
        const pg = src[i4 + 1];
        const pb = src[i4 + 2];
        const oc = centroids[ownC - 1];
        const bc = centroids[bestC - 1];
        const dOwn = (pr - oc[0]) ** 2 + (pg - oc[1]) ** 2 + (pb - oc[2]) ** 2;
        const dBest = (pr - bc[0]) ** 2 + (pg - bc[1]) ** 2 + (pb - bc[2]) ** 2;
        const srcLum = pr * 0.299 + pg * 0.587 + pb * 0.114;
        const bestLum = bc[0] * 0.299 + bc[1] * 0.587 + bc[2] * 0.114;
        const isDarkLinePixel = srcLum + 22 < bestLum && srcLum < 175;
        if (!isDarkLinePixel && dBest <= dOwn * 0.92 + 320) {
          cleanCode[idx] = bestC;
        }
      }
    }
  }

  let finalCode: Int32Array | Uint8Array = cleanCode;
  let finalPalette = centroids;

  if (renderMode === 'vectors_only') {
    const compId = new Int32Array(w * h).fill(-1);
    const bfsQ = new Int32Array(w * h);
    const compStats: Array<{ area: number; rSum: number; gSum: number; bSum: number }> = [];
    for (let i = 0; i < w * h; i++) {
      if (!fgMask[i] || cleanCode[i] === 0 || compId[i] !== -1) continue;
      const cid = compStats.length;
      const label = cleanCode[i];
      let head = 0;
      let tail = 0;
      let rSum = 0;
      let gSum = 0;
      let bSum = 0;
      compId[i] = cid;
      bfsQ[tail++] = i;
      while (head < tail) {
        const cur = bfsQ[head++];
        const c4 = cur * 4;
        rSum += src[c4];
        gSum += src[c4 + 1];
        bSum += src[c4 + 2];
        const cx = cur % w;
        const cy = (cur / w) | 0;
        if (cx > 0 && fgMask[cur - 1] && cleanCode[cur - 1] === label && compId[cur - 1] === -1) {
          compId[cur - 1] = cid;
          bfsQ[tail++] = cur - 1;
        }
        if (cx + 1 < w && fgMask[cur + 1] && cleanCode[cur + 1] === label && compId[cur + 1] === -1) {
          compId[cur + 1] = cid;
          bfsQ[tail++] = cur + 1;
        }
        if (cy > 0 && fgMask[cur - w] && cleanCode[cur - w] === label && compId[cur - w] === -1) {
          compId[cur - w] = cid;
          bfsQ[tail++] = cur - w;
        }
        if (cy + 1 < h && fgMask[cur + w] && cleanCode[cur + w] === label && compId[cur + w] === -1) {
          compId[cur + w] = cid;
          bfsQ[tail++] = cur + w;
        }
      }
      compStats.push({ area: tail, rSum, gSum, bSum });
    }

    const nComps = compStats.length;
    if (nComps > 1) {
      interface SeamEntry {
        a: number;
        b: number;
        len: number;
        gradSum: number;
        sharpCnt: number;
      }
      const seamMap = new Map<number, SeamEntry>();
      const recordSeam = (a: number, b: number, pA: number, pB: number, pNeg: number, pPos: number) => {
        const lo = a < b ? a : b;
        const hi = a < b ? b : a;
        const key = lo * nComps + hi;
        const idxN = pNeg * 4;
        const idxP = pPos * 4;
        const idxA = pA * 4;
        const idxB = pB * 4;
        const gradJump = Math.hypot(
          src[idxP] - src[idxN],
          src[idxP + 1] - src[idxN + 1],
          src[idxP + 2] - src[idxN + 2],
        );
        const gradDirect = Math.hypot(
          src[idxB] - src[idxA],
          src[idxB + 1] - src[idxA + 1],
          src[idxB + 2] - src[idxA + 2],
        );
        const grad = Math.max(gradJump, gradDirect);
        let entry = seamMap.get(key);
        if (!entry) {
          entry = { a: lo, b: hi, len: 0, gradSum: 0, sharpCnt: 0 };
          seamMap.set(key, entry);
        }
        entry.len++;
        entry.gradSum += grad;
        if (grad >= 44) entry.sharpCnt++;
      };

      for (let y = 0; y < h; y++) {
        const rowOff = y * w;
        for (let x = 0; x < w; x++) {
          const idx = rowOff + x;
          const a = compId[idx];
          if (a < 0) continue;
          if (x + 1 < w) {
            const b = compId[idx + 1];
            if (b >= 0 && a !== b) {
              const pNeg = x > 0 && fgMask[idx - 1] ? idx - 1 : idx;
              const pPos = x + 2 < w && fgMask[idx + 2] ? idx + 2 : idx + 1;
              recordSeam(a, b, idx, idx + 1, pNeg, pPos);
            }
          }
          if (y + 1 < h) {
            const b = compId[idx + w];
            if (b >= 0 && a !== b) {
              const pNeg = y > 0 && fgMask[idx - w] ? idx - w : idx;
              const pPos = y + 2 < h && fgMask[idx + 2 * w] ? idx + 2 * w : idx + w;
              recordSeam(a, b, idx, idx + w, pNeg, pPos);
            }
          }
        }
      }

      const parent = new Int32Array(nComps);
      for (let c = 0; c < nComps; c++) parent[c] = c;
      const find = (x: number) => {
        while (parent[x] !== x) {
          parent[x] = parent[parent[x]];
          x = parent[x];
        }
        return x;
      };

      for (const entry of seamMap.values()) {
        const meanGrad = entry.gradSum / entry.len;
        const sharpRatio = entry.sharpCnt / entry.len;
        const ca = compStats[entry.a];
        const cb = compStats[entry.b];
        const minArea = Math.min(ca.area, cb.area);
        const centDist = Math.hypot(
          ca.rSum / ca.area - cb.rSum / cb.area,
          ca.gSum / ca.area - cb.gSum / cb.area,
          ca.bSum / ca.area - cb.bSum / cb.area,
        );
        const isSmoothGradientSeam = sharpRatio < 0.25 && meanGrad < 44 && centDist <= 68;
        const isTinyNoiseSliver = minArea < 24 && sharpRatio < 0.25 && meanGrad < 38 && centDist <= 42;
        if (isSmoothGradientSeam || isTinyNoiseSliver) {
          const ra = find(entry.a);
          const rb = find(entry.b);
          if (ra !== rb) {
            if (compStats[ra].area >= compStats[rb].area) parent[rb] = ra;
            else parent[ra] = rb;
          }
        }
      }

      const rootTotals = new Map<number, { area: number; rSum: number; gSum: number; bSum: number }>();
      const mergedPalette: Array<[number, number, number]> = [];
      const rootToCode = new Int32Array(nComps);
      for (let c = 0; c < nComps; c++) {
        const r = find(c);
        let tot = rootTotals.get(r);
        if (!tot) {
          tot = { area: 0, rSum: 0, gSum: 0, bSum: 0 };
          rootTotals.set(r, tot);
        }
        tot.area += compStats[c].area;
        tot.rSum += compStats[c].rSum;
        tot.gSum += compStats[c].gSum;
        tot.bSum += compStats[c].bSum;
      }
      for (const [r, tot] of rootTotals.entries()) {
        mergedPalette.push([
          Math.round(tot.rSum / Math.max(1, tot.area)),
          Math.round(tot.gSum / Math.max(1, tot.area)),
          Math.round(tot.bSum / Math.max(1, tot.area)),
        ]);
        rootToCode[r] = mergedPalette.length;
      }

      const remappedCode = new Int32Array(w * h);
      for (let i = 0; i < w * h; i++) {
        const c = compId[i];
        if (c >= 0) remappedCode[i] = rootToCode[find(c)];
      }
      finalCode = remappedCode;
      finalPalette = mergedPalette;
    }
  }

  for (let i = 0; i < w * h; i++) {
    if (!fgMask[i]) continue;
    if (renderMode === 'photo_exact') {
      dst[i * 4] = src[i * 4];
      dst[i * 4 + 1] = src[i * 4 + 1];
      dst[i * 4 + 2] = src[i * 4 + 2];
      dst[i * 4 + 3] = 255;
    } else {
      const col = finalPalette[finalCode[i] - 1] ?? [src[i * 4], src[i * 4 + 1], src[i * 4 + 2]];
      dst[i * 4] = col[0];
      dst[i * 4 + 1] = col[1];
      dst[i * 4 + 2] = col[2];
      dst[i * 4 + 3] = 255;
    }
  }

  return { posterImageData: out, regionCode: finalCode, palette: finalPalette };
}

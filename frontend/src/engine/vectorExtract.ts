import type {
  FilledShape,
  Point2D,
  PolylineSegment,
  RenderMode,
  ShapeDataResult,
  VertexMeta,
} from '../types/fourier';

export function smoothPolylineCurve(pts: Point2D[], passes = 2): Point2D[] {
  if (pts.length < 4) return pts.map((p) => ({ x: p.x, y: p.y }));
  let current = pts.map((p) => ({ x: p.x, y: p.y }));
  for (let p = 0; p < passes; p++) {
    const next: Point2D[] = new Array(current.length);
    next[0] = { ...current[0] };
    for (let i = 1; i < current.length - 1; i++) {
      next[i] = {
        x: 0.25 * current[i - 1].x + 0.5 * current[i].x + 0.25 * current[i + 1].x,
        y: 0.25 * current[i - 1].y + 0.5 * current[i].y + 0.25 * current[i + 1].y,
      };
    }
    next[current.length - 1] = { ...current[current.length - 1] };
    current = next;
  }
  return current;
}

export function rdpSimplify(pts: Point2D[], eps: number): Point2D[] {
  if (pts.length < 4) return pts.slice();
  const p0 = pts[0];
  const p1 = pts[pts.length - 1];
  const dx = p1.x - p0.x;
  const dy = p1.y - p0.y;
  const len = Math.hypot(dx, dy);

  let maxD = 0;
  let maxIdx = 0;
  for (let i = 1; i < pts.length - 1; i++) {
    const d =
      len > 1e-6
        ? Math.abs(dy * pts[i].x - dx * pts[i].y + p1.x * p0.y - p1.y * p0.x) / len
        : Math.hypot(pts[i].x - p0.x, pts[i].y - p0.y);
    if (d > maxD) {
      maxD = d;
      maxIdx = i;
    }
  }
  if (maxD > eps) {
    const left = rdpSimplify(pts.slice(0, maxIdx + 1), eps);
    const right = rdpSimplify(pts.slice(maxIdx), eps);
    return left.slice(0, left.length - 1).concat(right);
  }
  return [p0, p1];
}

export function cyclicChaikin(pts: Point2D[], passes = 2): Point2D[] {
  if (pts.length < 3) return pts.slice();
  let cur = pts;
  for (let p = 0; p < passes; p++) {
    const n = cur.length;
    const next: Point2D[] = new Array(n * 2);
    for (let i = 0; i < n; i++) {
      const a = cur[i];
      const b = cur[(i + 1) % n];
      next[i * 2] = { x: 0.75 * a.x + 0.25 * b.x, y: 0.75 * a.y + 0.25 * b.y };
      next[i * 2 + 1] = { x: 0.25 * a.x + 0.75 * b.x, y: 0.25 * a.y + 0.75 * b.y };
    }
    cur = next;
  }
  return cur;
}

export function rdpSimplifyClosed(pts: Point2D[], eps = 0.55): Point2D[] {
  const n = pts.length;
  if (n < 4) {
    if (n === 0) return [];
    const out = pts.map((p) => ({ x: p.x, y: p.y }));
    out.push({ x: out[0].x, y: out[0].y });
    return out;
  }

  let i0 = 0;
  for (let i = 1; i < n; i++) {
    if (pts[i].y < pts[i0].y || (pts[i].y === pts[i0].y && pts[i].x < pts[i0].x)) i0 = i;
  }
  let i1 = i0;
  let maxD2 = -1;
  for (let i = 0; i < n; i++) {
    const dx = pts[i].x - pts[i0].x;
    const dy = pts[i].y - pts[i0].y;
    const d2 = dx * dx + dy * dy;
    if (d2 > maxD2) {
      maxD2 = d2;
      i1 = i;
    }
  }
  if (i1 === i0) i1 = Math.floor(n / 2);

  const arcA: Point2D[] = [];
  for (let k = i0; ; k = (k + 1) % n) {
    arcA.push(pts[k]);
    if (k === i1) break;
  }
  const arcB: Point2D[] = [];
  for (let k = i1; ; k = (k + 1) % n) {
    arcB.push(pts[k]);
    if (k === i0) break;
  }

  const simA = rdpSimplify(arcA, eps);
  const simB = rdpSimplify(arcB, eps);
  let merged = simA.slice(0, simA.length - 1).concat(simB.slice(0, simB.length - 1));
  if (merged.length < 3) merged = pts.slice(0, Math.max(3, Math.min(n, 4)));
  const closed = merged.map((p) => ({ x: p.x, y: p.y }));
  closed.push({ x: closed[0].x, y: closed[0].y });
  return closed;
}

export function signedPolyArea2(pts: Point2D[]): number {
  let sum = 0;
  for (let i = 0; i < pts.length - 1; i++) {
    sum += pts[i].x * pts[i + 1].y - pts[i + 1].x * pts[i].y;
  }
  if (pts.length > 2) {
    const a = pts[pts.length - 1];
    const b = pts[0];
    if (Math.abs(a.x - b.x) > 1e-6 || Math.abs(a.y - b.y) > 1e-6) {
      sum += a.x * b.y - b.x * a.y;
    }
  }
  return sum;
}

export function pointInPoly(px: number, py: number, poly: Point2D[]): boolean {
  let inside = false;
  const n = poly.length;
  for (let i = 0, j = n - 1; i < n; j = i++) {
    const xi = poly[i].x;
    const yi = poly[i].y;
    const xj = poly[j].x;
    const yj = poly[j].y;
    const intersect =
      yi > py !== yj > py && px < ((xj - xi) * (py - yi)) / (yj - yi || 1e-9) + xi;
    if (intersect) inside = !inside;
  }
  return inside;
}

function computeHoleTransparencyRatio(holePoly: Point2D[], fgMask: Uint8Array, w: number, h: number): number {
  let minX = w;
  let minY = h;
  let maxX = 0;
  let maxY = 0;
  for (let i = 0; i < holePoly.length; i++) {
    if (holePoly[i].x < minX) minX = holePoly[i].x;
    if (holePoly[i].y < minY) minY = holePoly[i].y;
    if (holePoly[i].x > maxX) maxX = holePoly[i].x;
    if (holePoly[i].y > maxY) maxY = holePoly[i].y;
  }
  const x0 = Math.max(0, Math.floor(minX));
  const y0 = Math.max(0, Math.floor(minY));
  const x1 = Math.min(w - 1, Math.ceil(maxX));
  const y1 = Math.min(h - 1, Math.ceil(maxY));
  const span = Math.max(1, (x1 - x0 + 1) * (y1 - y0 + 1));
  const stride = span > 12000 ? 2 : 1;
  let inHole = 0;
  let inHoleBg = 0;
  for (let y = y0; y <= y1; y += stride) {
    for (let x = x0; x <= x1; x += stride) {
      if (pointInPoly(x + 0.5, y + 0.5, holePoly)) {
        inHole++;
        if (!fgMask[y * w + x]) inHoleBg++;
      }
    }
  }
  return inHole > 0 ? inHoleBg / inHole : 0;
}

interface BBox {
  minX: number;
  minY: number;
  maxX: number;
  maxY: number;
}

function extractClosedLoopsForComponent(
  shapeGrid: Int32Array,
  targetVal: number,
  bbox: BBox,
  w: number,
  h: number,
  smoothStrength: number,
): Array<{ pts: Point2D[]; area2: number }> {
  const bx0 = Math.max(0, bbox.minX);
  const by0 = Math.max(0, bbox.minY);
  const bx1 = Math.min(w, bbox.maxX + 1);
  const by1 = Math.min(h, bbox.maxY + 1);
  const bw = bx1 - bx0;
  const bh = by1 - by0;
  if (bw <= 0 || bh <= 0) return [];

  const stride = bw + 1;
  const edgeMask = new Uint8Array((bw + 1) * (bh + 1));
  const inPx = (px: number, py: number) =>
    px >= 0 && px < w && py >= 0 && py < h ? shapeGrid[py * w + px] === targetVal : false;

  for (let vy = by0; vy <= by1; vy++) {
    const rowOff = (vy - by0) * stride;
    for (let vx = bx0; vx <= bx1; vx++) {
      let mask = 0;
      if (vx < bx1 && inPx(vx, vy) && !inPx(vx, vy - 1)) mask |= 1;
      if (vy < by1 && inPx(vx - 1, vy) && !inPx(vx, vy)) mask |= 2;
      if (vx > bx0 && inPx(vx - 1, vy - 1) && !inPx(vx - 1, vy)) mask |= 4;
      if (vy > by0 && inPx(vx, vy - 1) && !inPx(vx - 1, vy - 1)) mask |= 8;
      edgeMask[rowOff + (vx - bx0)] = mask;
    }
  }

  const dirs: ReadonlyArray<[number, number]> = [
    [1, 0],
    [0, 1],
    [-1, 0],
    [0, -1],
  ];
  const loops: Array<{ pts: Point2D[]; area2: number }> = [];
  const chaikinPasses = smoothStrength > 35 ? 2 : 1;
  const rdpEps = smoothStrength > 50 ? 0.65 : 0.45;

  for (let vy = by0; vy <= by1; vy++) {
    for (let vx = bx0; vx <= bx1; vx++) {
      const startNode = (vy - by0) * stride + (vx - bx0);
      while (edgeMask[startNode] !== 0) {
        let startDir = -1;
        for (let d = 0; d < 4; d++) {
          if (edgeMask[startNode] & (1 << d)) {
            startDir = d;
            break;
          }
        }
        if (startDir === -1) break;

        const rawPts: Point2D[] = [];
        let cx = vx;
        let cy = vy;
        let dir = startDir;
        let guard = 0;
        const maxGuard = (bw + 1) * (bh + 1) * 4 + 16;

        while (guard++ < maxGuard) {
          const cNode = (cy - by0) * stride + (cx - bx0);
          if (!(edgeMask[cNode] & (1 << dir))) break;
          edgeMask[cNode] &= ~(1 << dir);
          rawPts.push({ x: cx, y: cy });
          cx += dirs[dir][0];
          cy += dirs[dir][1];
          if (cx === vx && cy === vy && dir === startDir) break;

          const nNode = (cy - by0) * stride + (cx - bx0);
          const avail = edgeMask[nNode];
          if (!avail) break;
          const tryOrder = [(dir + 1) & 3, dir, (dir + 3) & 3, (dir + 2) & 3];
          let picked = -1;
          for (let t = 0; t < 4; t++) {
            const cand = tryOrder[t];
            if (avail & (1 << cand)) {
              picked = cand;
              break;
            }
          }
          if (picked === -1) break;
          dir = picked;
          if (cx === vx && cy === vy && dir === startDir) break;
        }

        if (rawPts.length >= 4) {
          const rawArea2 = signedPolyArea2(rawPts);
          if (Math.abs(rawArea2) >= 24) {
            const smoothed = cyclicChaikin(rawPts, chaikinPasses);
            let closed = rdpSimplifyClosed(smoothed, rdpEps);
            if (closed.length < 4) closed = rdpSimplifyClosed(smoothed, 0.2);
            const cleanArea2 = signedPolyArea2(closed);
            if (closed.length >= 4 && Math.abs(cleanArea2) >= 16) {
              loops.push({ pts: closed, area2: cleanArea2 });
            }
          }
        }
      }
    }
  }
  return loops;
}

function probeVertexMetaAlongLoop(
  pts: Point2D[],
  fillSrc: Uint8ClampedArray,
  fgMask: Uint8Array,
  w: number,
  h: number,
  fallbackRgb: [number, number, number],
): VertexMeta[] {
  const count = pts.length;
  const rawMeta: VertexMeta[] = new Array(count);
  for (let i = 0; i < count; i++) {
    const px = Math.min(w - 1, Math.max(0, Math.round(pts[i].x)));
    const py = Math.min(h - 1, Math.max(0, Math.round(pts[i].y)));
    let bgCount = 0;
    let fgCount = 0;
    let sr = 0;
    let sg = 0;
    let sb = 0;
    let lumSum = 0;
    for (let dy = -3; dy <= 3; dy++) {
      const ny = py + dy;
      if (ny < 0 || ny >= h) {
        bgCount++;
        continue;
      }
      for (let dx = -3; dx <= 3; dx++) {
        if (Math.abs(dx) + Math.abs(dy) <= 1) continue;
        const nx = px + dx;
        if (nx < 0 || nx >= w) {
          bgCount++;
          continue;
        }
        const nIdx = ny * w + nx;
        if (!fgMask[nIdx]) {
          bgCount++;
        } else {
          fgCount++;
          const n4 = nIdx * 4;
          const r = fillSrc[n4];
          const g = fillSrc[n4 + 1];
          const b = fillSrc[n4 + 2];
          sr += r;
          sg += g;
          sb += b;
          lumSum += 0.299 * r + 0.587 * g + 0.114 * b;
        }
      }
    }
    const tot = bgCount + fgCount;
    const mr = fgCount > 0 ? Math.round(sr / fgCount) : fallbackRgb[0];
    const mg = fgCount > 0 ? Math.round(sg / fgCount) : fallbackRgb[1];
    const mb = fgCount > 0 ? Math.round(sb / fgCount) : fallbackRgb[2];
    const localLum = fgCount > 0 ? lumSum / fgCount : 0.299 * mr + 0.587 * mg + 0.114 * mb;
    rawMeta[i] = {
      kind: 1,
      localLum,
      fgMeanLum: localLum,
      bgFrac: tot > 0 ? bgCount / tot : 0,
      imgColor: `rgb(${mr},${mg},${mb})`,
    };
  }

  const out: VertexMeta[] = new Array(count);
  for (let i = 0; i < count; i++) {
    const iPrev = (i - 1 + count) % count;
    const iNext = (i + 1) % count;
    out[i] = {
      kind: 1,
      localLum: (rawMeta[iPrev].localLum + rawMeta[i].localLum + rawMeta[iNext].localLum) / 3,
      fgMeanLum: (rawMeta[iPrev].fgMeanLum + rawMeta[i].fgMeanLum + rawMeta[iNext].fgMeanLum) / 3,
      bgFrac: (rawMeta[iPrev].bgFrac + rawMeta[i].bgFrac + rawMeta[iNext].bgFrac) / 3,
      imgColor: rawMeta[i].imgColor,
    };
  }
  return out;
}

interface RegionComp {
  id: number;
  code: number;
  area: number;
  meanR: number;
  meanG: number;
  meanB: number;
  interior: number;
  minX: number;
  minY: number;
  maxX: number;
  maxY: number;
  samplePts: Point2D[];
  perimCount: number;
  bgEdges: number;
  interior2: number;
  nbrs: Map<number, number>;
}

export function buildVectorShapesFromRegions(
  regionCode: Int32Array | Uint8Array,
  palette: Array<[number, number, number]>,
  posterImageData: ImageData,
  smoothedImgData: ImageData,
  fgMask: Uint8Array,
  w: number,
  h: number,
  smoothStrength: number,
): ShapeDataResult {
  const N = w * h;
  const compId = new Int32Array(N).fill(-1);
  const comps: RegionComp[] = [];
  const q = new Int32Array(N);
  const srcColorData = (posterImageData || smoothedImgData).data;

  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      const startIdx = y * w + x;
      if (!fgMask[startIdx] || regionCode[startIdx] === 0 || compId[startIdx] !== -1) continue;
      const code = regionCode[startIdx];
      const id = comps.length;
      let qh = 0;
      let qt = 0;
      q[qt++] = startIdx;
      compId[startIdx] = id;

      let area = 0;
      let rSum = 0;
      let gSum = 0;
      let bSum = 0;
      let minX = x;
      let minY = y;
      let maxX = x;
      let maxY = y;
      let samplePx = x;
      let samplePy = y;

      while (qh < qt) {
        const cur = q[qh++];
        const cx = cur % w;
        const cy = (cur / w) | 0;
        const c4 = cur * 4;
        area++;
        rSum += srcColorData[c4];
        gSum += srcColorData[c4 + 1];
        bSum += srcColorData[c4 + 2];
        if (cx < minX) minX = cx;
        if (cx > maxX) maxX = cx;
        if (cy < minY) minY = cy;
        if (cy > maxY) maxY = cy;
        samplePx = cx;
        samplePy = cy;

        if (cx > 0 && fgMask[cur - 1] && regionCode[cur - 1] === code && compId[cur - 1] === -1) {
          compId[cur - 1] = id;
          q[qt++] = cur - 1;
        }
        if (cx + 1 < w && fgMask[cur + 1] && regionCode[cur + 1] === code && compId[cur + 1] === -1) {
          compId[cur + 1] = id;
          q[qt++] = cur + 1;
        }
        if (cy > 0 && fgMask[cur - w] && regionCode[cur - w] === code && compId[cur - w] === -1) {
          compId[cur - w] = id;
          q[qt++] = cur - w;
        }
        if (cy + 1 < h && fgMask[cur + w] && regionCode[cur + w] === code && compId[cur + w] === -1) {
          compId[cur + w] = id;
          q[qt++] = cur + w;
        }
      }

      comps.push({
        id,
        code,
        area,
        meanR: rSum / Math.max(1, area),
        meanG: gSum / Math.max(1, area),
        meanB: bSum / Math.max(1, area),
        interior: 0,
        minX,
        minY,
        maxX,
        maxY,
        samplePts: [{ x: samplePx + 0.5, y: samplePy + 0.5 }],
        perimCount: 0,
        bgEdges: 0,
        interior2: 0,
        nbrs: new Map(),
      });
    }
  }

  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      const idx = y * w + x;
      const id = compId[idx];
      if (id < 0) continue;
      const c = comps[id];
      const nL = x > 0 ? compId[idx - 1] : -1;
      const nR = x + 1 < w ? compId[idx + 1] : -1;
      const nU = y > 0 ? compId[idx - w] : -1;
      const nD = y + 1 < h ? compId[idx + w] : -1;
      if (nL === id && nR === id && nU === id && nD === id) {
        c.interior++;
        if (c.samplePts.length < 3 && (c.interior === 1 || (c.interior & 15) === 0)) {
          c.samplePts.push({ x: x + 0.5, y: y + 0.5 });
        }
      } else {
        c.perimCount++;
        const addN = (nid: number) => {
          if (nid >= 0 && nid !== id) c.nbrs.set(nid, (c.nbrs.get(nid) || 0) + 1);
          else if (nid < 0) c.bgEdges++;
        };
        addN(nL);
        addN(nR);
        addN(nU);
        addN(nD);
      }
    }
  }

  const smallRemap = new Int32Array(comps.length);
  for (let i = 0; i < smallRemap.length; i++) smallRemap[i] = i;
  for (let i = 0; i < comps.length; i++) {
    const c = comps[i];
    if (c.area >= 14 || c.nbrs.size === 0) continue;
    let bestNbr = -1;
    let bestShare = 0;
    c.nbrs.forEach((cnt, nid) => {
      const nc = comps[nid];
      if (nc.area >= 14 && cnt > bestShare) {
        const colorDiff = Math.hypot(c.meanR - nc.meanR, c.meanG - nc.meanG, c.meanB - nc.meanB);
        if (colorDiff <= 52) {
          bestShare = cnt;
          bestNbr = nid;
        }
      }
    });
    if (bestNbr >= 0) smallRemap[i] = bestNbr;
  }
  for (let i = 0; i < N; i++) {
    if (compId[i] >= 0 && smallRemap[compId[i]] !== compId[i]) {
      compId[i] = smallRemap[compId[i]];
    }
  }

  for (let i = 0; i < comps.length; i++) {
    comps[i].area = 0;
    comps[i].interior = 0;
    comps[i].interior2 = 0;
    comps[i].perimCount = 0;
    comps[i].bgEdges = 0;
    comps[i].nbrs.clear();
    comps[i].samplePts.length = 0;
    comps[i].minX = w;
    comps[i].minY = h;
    comps[i].maxX = 0;
    comps[i].maxY = 0;
  }
  const isInt1 = new Uint8Array(N);
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      const idx = y * w + x;
      const id = compId[idx];
      if (id < 0) continue;
      const c = comps[id];
      c.area++;
      if (x < c.minX) c.minX = x;
      if (x > c.maxX) c.maxX = x;
      if (y < c.minY) c.minY = y;
      if (y > c.maxY) c.maxY = y;
      const nL = x > 0 ? compId[idx - 1] : -1;
      const nR = x + 1 < w ? compId[idx + 1] : -1;
      const nU = y > 0 ? compId[idx - w] : -1;
      const nD = y + 1 < h ? compId[idx + w] : -1;
      if (nL === id && nR === id && nU === id && nD === id) {
        c.interior++;
        isInt1[idx] = 1;
        if (c.samplePts.length < 3) c.samplePts.push({ x: x + 0.5, y: y + 0.5 });
      } else {
        c.perimCount++;
        const addN = (nid: number) => {
          if (nid >= 0 && nid !== id) c.nbrs.set(nid, (c.nbrs.get(nid) || 0) + 1);
          else if (nid < 0) c.bgEdges++;
        };
        addN(nL);
        addN(nR);
        addN(nU);
        addN(nD);
      }
    }
  }
  for (let y = 2; y < h - 2; y++) {
    for (let x = 2; x < w - 2; x++) {
      const idx = y * w + x;
      const id = compId[idx];
      if (id >= 0 && isInt1[idx] && isInt1[idx - 1] && isInt1[idx + 1] && isInt1[idx - w] && isInt1[idx + w]) {
        comps[id].interior2++;
      }
    }
  }

  const isSolidComp = (c: RegionComp) =>
    c.area >= 32 && c.interior >= 8 && c.interior / c.area >= 0.34 && c.interior2 >= 4;
  const solidCandidates = comps.filter(isSolidComp);
  solidCandidates.sort((a, b) => b.area - a.area);
  const maxShapesCap = 96;
  let keptComps = solidCandidates.slice(0, maxShapesCap);
  const keptSet = new Set(keptComps.map((c) => c.id));

  if (solidCandidates.length > maxShapesCap) {
    for (let k = maxShapesCap; k < solidCandidates.length; k++) {
      const c = solidCandidates[k];
      let bestNbr = -1;
      let bestShare = 0;
      c.nbrs.forEach((cnt, nid) => {
        if (keptSet.has(nid) && cnt > bestShare) {
          bestShare = cnt;
          bestNbr = nid;
        }
      });
      if (bestNbr >= 0 && bestShare / Math.max(1, c.perimCount) >= 0.25) {
        smallRemap[c.id] = bestNbr;
        for (let y = c.minY; y <= c.maxY; y++) {
          for (let x = c.minX; x <= c.maxX; x++) {
            const idx = y * w + x;
            if (compId[idx] === c.id) compId[idx] = bestNbr;
          }
        }
      }
    }
  }

  const compToShape = new Int32Array(comps.length).fill(-1);
  for (let s = 0; s < keptComps.length; s++) compToShape[keptComps[s].id] = s;

  const shapeGrid = new Int32Array(N).fill(-1);
  for (let i = 0; i < N; i++) {
    if (compId[i] >= 0 && compToShape[compId[i]] >= 0) shapeGrid[i] = compToShape[compId[i]];
  }

  const isPaperFillRgb = (rgb?: [number, number, number]) => {
    if (!rgb) return false;
    const lum = 0.299 * rgb[0] + 0.587 * rgb[1] + 0.114 * rgb[2];
    const chr = Math.max(rgb[0], rgb[1], rgb[2]) - Math.min(rgb[0], rgb[1], rgb[2]);
    return lum >= 188 && chr <= 38;
  };

  if (keptComps.length > 0) {
    const healable = new Uint8Array(comps.length);
    for (let i = 0; i < comps.length; i++) {
      const c = comps[i];
      if (compToShape[i] >= 0 || c.area === 0 || isSolidComp(c)) continue;
      let solidShare = 0;
      let nonSolidShare = 0;
      const sameCodeSolidCnt = new Map<number, number>();
      c.nbrs.forEach((cnt, nid) => {
        if (compToShape[nid] >= 0) {
          solidShare += cnt;
          const sc = comps[nid].code;
          sameCodeSolidCnt.set(sc, (sameCodeSolidCnt.get(sc) || 0) + 1);
        } else {
          nonSolidShare += cnt;
        }
      });
      let healsChromaticPocketPair = false;
      const cRgb = palette[c.code - 1] ?? [0, 0, 0];
      const cLum = 0.299 * cRgb[0] + 0.587 * cRgb[1] + 0.114 * cRgb[2];
      sameCodeSolidCnt.forEach((pairCnt, sc) => {
        if (pairCnt >= 2) {
          const sRgb = palette[sc - 1];
          const sLum = sRgb ? 0.299 * sRgb[0] + 0.587 * sRgb[1] + 0.114 * sRgb[2] : 0;
          if (!(isPaperFillRgb(sRgb) && cLum + 32 < sLum)) {
            healsChromaticPocketPair = true;
          }
        }
      });
      const totalEdges = Math.max(1, c.bgEdges + solidShare + nonSolidShare);
      if (healsChromaticPocketPair && solidShare >= 4 && c.bgEdges / totalEdges < 0.28 && nonSolidShare < solidShare * 2) {
        healable[i] = 1;
      }
    }

    const bfs = new Int32Array(N);
    let bh = 0;
    let bt = 0;
    for (let y = 0; y < h; y++) {
      for (let x = 0; x < w; x++) {
        const idx = y * w + x;
        const sg = shapeGrid[idx];
        if (sg < 0) continue;
        if (isPaperFillRgb(palette[keptComps[sg].code - 1])) continue;
        if (
          (x > 0 && compId[idx - 1] >= 0 && healable[compId[idx - 1]]) ||
          (x + 1 < w && compId[idx + 1] >= 0 && healable[compId[idx + 1]]) ||
          (y > 0 && compId[idx - w] >= 0 && healable[compId[idx - w]]) ||
          (y + 1 < h && compId[idx + w] >= 0 && healable[compId[idx + w]])
        ) {
          bfs[bt++] = idx;
        }
      }
    }
    while (bh < bt) {
      const cur = bfs[bh++];
      const sg = shapeGrid[cur];
      const kc = keptComps[sg];
      const cx = cur % w;
      const cy = (cur / w) | 0;
      const tryGrow = (nIdx: number, nx: number, ny: number) => {
        if (shapeGrid[nIdx] === -1 && compId[nIdx] >= 0 && healable[compId[nIdx]]) {
          shapeGrid[nIdx] = sg;
          if (nx < kc.minX) kc.minX = nx;
          if (nx > kc.maxX) kc.maxX = nx;
          if (ny < kc.minY) kc.minY = ny;
          if (ny > kc.maxY) kc.maxY = ny;
          bfs[bt++] = nIdx;
        }
      };
      if (cx > 0) tryGrow(cur - 1, cx - 1, cy);
      if (cx + 1 < w) tryGrow(cur + 1, cx + 1, cy);
      if (cy > 0) tryGrow(cur - w, cx, cy - 1);
      if (cy + 1 < h) tryGrow(cur + w, cx, cy + 1);
    }

    const uf = new Int32Array(keptComps.length);
    for (let s = 0; s < uf.length; s++) uf[s] = s;
    const findRoot = (a: number) => {
      while (uf[a] !== a) {
        uf[a] = uf[uf[a]];
        a = uf[a];
      }
      return a;
    };
    const unionShapes = (a: number, b: number) => {
      const ra = findRoot(a);
      const rb = findRoot(b);
      if (ra !== rb && keptComps[ra].code === keptComps[rb].code) {
        if (isPaperFillRgb(palette[keptComps[ra].code - 1])) return;
        const keep = keptComps[ra].area >= keptComps[rb].area ? ra : rb;
        const drop = keep === ra ? rb : ra;
        uf[drop] = keep;
      }
    };
    for (let y = 0; y < h; y++) {
      for (let x = 0; x < w; x++) {
        const idx = y * w + x;
        const sg = shapeGrid[idx];
        if (sg < 0) continue;
        if (x + 1 < w && shapeGrid[idx + 1] >= 0 && shapeGrid[idx + 1] !== sg) unionShapes(sg, shapeGrid[idx + 1]);
        if (y + 1 < h && shapeGrid[idx + w] >= 0 && shapeGrid[idx + w] !== sg) unionShapes(sg, shapeGrid[idx + w]);
      }
    }

    let anyMerged = false;
    for (let s = 0; s < uf.length; s++) {
      if (findRoot(s) !== s) {
        anyMerged = true;
        break;
      }
    }
    if (anyMerged) {
      const rootToNew = new Int32Array(keptComps.length).fill(-1);
      const mergedList: RegionComp[] = [];
      for (let s = 0; s < keptComps.length; s++) {
        const r = findRoot(s);
        if (rootToNew[r] === -1) {
          rootToNew[r] = mergedList.length;
          mergedList.push(keptComps[r]);
        }
        if (r !== s) {
          const target = mergedList[rootToNew[r]];
          const child = keptComps[s];
          target.area += child.area;
          if (child.minX < target.minX) target.minX = child.minX;
          if (child.maxX > target.maxX) target.maxX = child.maxX;
          if (child.minY < target.minY) target.minY = child.minY;
          if (child.maxY > target.maxY) target.maxY = child.maxY;
        }
      }
      for (let i = 0; i < N; i++) {
        if (shapeGrid[i] >= 0) shapeGrid[i] = rootToNew[findRoot(shapeGrid[i])];
      }
      keptComps = mergedList;
    }
  }

  const shapeBoundaryMask = new Uint8Array(N);
  const touchesNegOneFg = (px: number, py: number) => {
    const pIdx = py * w + px;
    return (
      (px > 0 && fgMask[pIdx - 1] && shapeGrid[pIdx - 1] < 0) ||
      (px + 1 < w && fgMask[pIdx + 1] && shapeGrid[pIdx + 1] < 0) ||
      (py > 0 && fgMask[pIdx - w] && shapeGrid[pIdx - w] < 0) ||
      (py + 1 < h && fgMask[pIdx + w] && shapeGrid[pIdx + w] < 0)
    );
  };
  for (let y = 1; y < h - 1; y++) {
    for (let x = 1; x < w - 1; x++) {
      const idx = y * w + x;
      const sg = shapeGrid[idx];
      if (sg < 0) continue;
      const touchesBgOrOtherSolid = (nIdx: number) => !fgMask[nIdx] || (shapeGrid[nIdx] >= 0 && shapeGrid[nIdx] !== sg);
      if (
        touchesBgOrOtherSolid(idx - 1) ||
        touchesBgOrOtherSolid(idx + 1) ||
        touchesBgOrOtherSolid(idx - w) ||
        touchesBgOrOtherSolid(idx + w)
      ) {
        shapeBoundaryMask[idx] = 1;
        if (shapeGrid[idx - 1] >= 0 && !touchesNegOneFg(x - 1, y)) shapeBoundaryMask[idx - 1] = 1;
        if (shapeGrid[idx + 1] >= 0 && !touchesNegOneFg(x + 1, y)) shapeBoundaryMask[idx + 1] = 1;
        if (shapeGrid[idx - w] >= 0 && !touchesNegOneFg(x, y - 1)) shapeBoundaryMask[idx - w] = 1;
        if (shapeGrid[idx + w] >= 0 && !touchesNegOneFg(x, y + 1)) shapeBoundaryMask[idx + w] = 1;
      }
    }
  }

  const fillSrc = posterImageData ? posterImageData.data : smoothedImgData.data;
  const filledShapes: FilledShape[] = [];
  for (let s = 0; s < keptComps.length; s++) {
    const c = keptComps[s];
    const loops = extractClosedLoopsForComponent(shapeGrid, s, c, w, h, smoothStrength);
    let outerLoop: Point2D[] | null = null;
    let maxOuterArea = 0;
    const holes: Point2D[][] = [];

    for (let l = 0; l < loops.length; l++) {
      const lp = loops[l];
      if (lp.area2 > 0) {
        if (lp.area2 > maxOuterArea) {
          maxOuterArea = lp.area2;
          outerLoop = lp.pts;
        }
      } else if (Math.abs(lp.area2) >= 32) {
        const bgRatio = computeHoleTransparencyRatio(lp.pts, fgMask, w, h);
        if (bgRatio >= 0.35) holes.push(lp.pts);
      }
    }
    if (!outerLoop) continue;

    const rgb: [number, number, number] = palette[c.code - 1] ?? [128, 128, 128];
    const fillColor = `rgb(${rgb[0]},${rgb[1]},${rgb[2]})`;
    const outerMeta = probeVertexMetaAlongLoop(outerLoop, fillSrc, fgMask, w, h, rgb);
    const holesMeta = holes.map((hp) => probeVertexMetaAlongLoop(hp, fillSrc, fgMask, w, h, rgb));
    if (c.samplePts.length === 0) {
      c.samplePts.push({ x: (c.minX + c.maxX + 1) * 0.5, y: (c.minY + c.maxY + 1) * 0.5 });
    }

    const outerArea = maxOuterArea * 0.5;
    filledShapes.push({
      id: filledShapes.length,
      area: c.area,
      outerArea,
      depth: 0,
      fillColor,
      rgb,
      samplePts: c.samplePts,
      outerLoop,
      outerMeta,
      holes,
      holesMeta,
    });
  }

  filledShapes.sort((a, b) => b.outerArea - a.outerArea);
  for (let i = 0; i < filledShapes.length; i++) {
    const cur = filledShapes[i];
    let d = 0;
    for (let j = 0; j < i; j++) {
      const parent = filledShapes[j];
      let insideCnt = 0;
      for (let k = 0; k < cur.samplePts.length; k++) {
        if (pointInPoly(cur.samplePts[k].x, cur.samplePts[k].y, parent.outerLoop)) insideCnt++;
      }
      if (insideCnt > 0 && insideCnt * 2 >= cur.samplePts.length) {
        d = Math.max(d, parent.depth + 1);
      }
    }
    cur.depth = d;
  }
  filledShapes.sort((a, b) => a.depth - b.depth || b.outerArea - a.outerArea || a.id - b.id);
  for (let i = 0; i < filledShapes.length; i++) filledShapes[i].id = i;

  return { filledShapes, shapeGrid, shapeBoundaryMask };
}

export function extractUniversalPolylines(
  smoothedImgData: ImageData,
  regionCode: Int32Array | Uint8Array,
  fgMask: Uint8Array,
  w: number,
  h: number,
  detailLevel: number,
  smoothStrength: number,
  colorLayerImgData: ImageData | null = null,
  shapeData: ShapeDataResult | null = null,
  renderMode: RenderMode = 'tiktok_exact',
): PolylineSegment[] {
  const sm = smoothedImgData.data;
  const fillSrc = colorLayerImgData ? colorLayerImgData.data : sm;
  const shapeGrid = shapeData ? shapeData.shapeGrid : null;
  const shapeBoundaryMask = shapeData ? shapeData.shapeBoundaryMask : null;
  const isSilhouetteOnly = renderMode === 'silhouette_only';

  const mag = new Float32Array(w * h);
  const dir = new Uint8Array(w * h);
  const nms = new Float32Array(w * h);

  if (!isSilhouetteOnly) {
    // Gradiente perceptual (Luminancia Y + Crominancia Cb/Cr) para rescatar trazos principales
    // sin que la saturación extrema de un solo canal RGB genere falsos bordes dobles o ruido.
    const lum = new Float32Array(w * h);
    const cb = new Float32Array(w * h);
    const cr = new Float32Array(w * h);
    for (let i = 0; i < w * h; i++) {
      const i4 = i * 4;
      const r = sm[i4];
      const g = sm[i4 + 1];
      const b = sm[i4 + 2];
      lum[i] = 0.299 * r + 0.587 * g + 0.114 * b;
      cb[i] = -0.1687 * r - 0.3313 * g + 0.5 * b;
      cr[i] = 0.5 * r - 0.4187 * g - 0.0813 * b;
    }

    const planes = [
      { buf: lum, weight: 1.0 },
      { buf: cb, weight: 0.65 },
      { buf: cr, weight: 0.65 },
    ];

    for (let y = 1; y < h - 1; y++) {
      for (let x = 1; x < w - 1; x++) {
        const idx = y * w + x;
        if (!fgMask[idx]) continue;

        let bestGrad = 0;
        let bestGx = 0;
        let bestGy = 0;
        let sumGradSq = 0;

        for (let p = 0; p < planes.length; p++) {
          const buf = planes[p].buf;
          const wt = planes[p].weight;
          const i00 = (y - 1) * w + (x - 1);
          const i01 = (y - 1) * w + x;
          const i02 = (y - 1) * w + (x + 1);
          const i10 = y * w + (x - 1);
          const i12 = y * w + (x + 1);
          const i20 = (y + 1) * w + (x - 1);
          const i21 = (y + 1) * w + x;
          const i22 = (y + 1) * w + (x + 1);

          const gx = (-buf[i00] + buf[i02] - 2 * buf[i10] + 2 * buf[i12] - buf[i20] + buf[i22]) * wt;
          const gy = (-buf[i00] - 2 * buf[i01] - buf[i02] + buf[i20] + 2 * buf[i21] + buf[i22]) * wt;
          const g2 = gx * gx + gy * gy;
          sumGradSq += g2;
          if (g2 > bestGrad) {
            bestGrad = g2;
            bestGx = gx;
            bestGy = gy;
          }
        }

        mag[idx] = Math.sqrt(sumGradSq);
        let angle = (Math.atan2(bestGy, bestGx) * 180) / Math.PI;
        if (angle < 0) angle += 180;
        if (angle < 22.5 || angle >= 157.5) dir[idx] = 0;
        else if (angle < 67.5) dir[idx] = 1;
        else if (angle < 112.5) dir[idx] = 2;
        else dir[idx] = 3;
      }
    }

    for (let y = 2; y < h - 2; y++) {
      for (let x = 2; x < w - 2; x++) {
        const idx = y * w + x;
        const m = mag[idx];
        if (m === 0) continue;
        let m1 = 0;
        let m2 = 0;
        const d = dir[idx];
        if (d === 0) {
          m1 = mag[idx - 1];
          m2 = mag[idx + 1];
        } else if (d === 1) {
          m1 = mag[(y - 1) * w + (x + 1)];
          m2 = mag[(y + 1) * w + (x - 1)];
        } else if (d === 2) {
          m1 = mag[idx - w];
          m2 = mag[idx + w];
        } else {
          m1 = mag[(y - 1) * w + (x - 1)];
          m2 = mag[(y + 1) * w + (x + 1)];
        }
        if (m >= m1 && m >= m2) nms[idx] = m;
      }
    }
  }

  // Umbral adaptativo por percentil de gradientes en primer plano para rescatar
  // trazos principales tanto en imágenes saturadas/texturizadas como en imágenes suaves.
  let adaptiveThresh = 0;
  if (!isSilhouetteOnly) {
    const histBins = 256;
    const hist = new Int32Array(histBins);
    let nmsCount = 0;
    let maxNms = 1;
    for (let i = 0; i < w * h; i++) {
      if (nms[i] > maxNms) maxNms = nms[i];
    }
    const scaleBin = (histBins - 1) / Math.max(1, maxNms);
    for (let i = 0; i < w * h; i++) {
      const v = nms[i];
      if (v > 8 && fgMask[i]) {
        const b = Math.min(histBins - 1, Math.floor(v * scaleBin));
        hist[b]++;
        nmsCount++;
      }
    }
    if (nmsCount > 32) {
      // detailLevel 0 -> percentil 90 (solo trazos muy fuertes); detailLevel 100 -> percentil 42
      const targetPct = Math.max(0.42, Math.min(0.92, 0.92 - (detailLevel / 100) * 0.5));
      const targetRank = Math.floor(nmsCount * targetPct);
      let acc = 0;
      for (let b = 0; b < histBins; b++) {
        acc += hist[b];
        if (acc >= targetRank) {
          adaptiveThresh = b / scaleBin;
          break;
        }
      }
    }
  }

  const edgeMap = new Uint8Array(w * h);
  const baseThresh = Math.max(20, (110 - detailLevel) * 1.45);
  const highThresh = adaptiveThresh > 0 ? Math.max(20, baseThresh * 0.45 + adaptiveThresh * 0.55) : baseThresh;
  const lowThresh = highThresh * 0.42;

  for (let y = 1; y < h - 1; y++) {
    for (let x = 1; x < w - 1; x++) {
      const idx = y * w + x;
      if (!fgMask[idx]) continue;

      const inSolidShape = !!(shapeGrid && shapeGrid[idx] >= 0);

      if (!inSolidShape) {
        if (
          x === 1 ||
          x === w - 2 ||
          y === 1 ||
          y === h - 2 ||
          !fgMask[idx - 1] ||
          !fgMask[idx + 1] ||
          !fgMask[idx - w] ||
          !fgMask[idx + w]
        ) {
          edgeMap[idx] = 1;
          continue;
        }
        if (isSilhouetteOnly) continue;
        const rc = regionCode[idx];
        if (regionCode[idx - 1] !== rc || regionCode[idx - w] !== rc) {
          edgeMap[idx] = 1;
          continue;
        }
      }

      if (isSilhouetteOnly) continue;
      if (inSolidShape && shapeBoundaryMask && shapeBoundaryMask[idx]) continue;

      if (nms[idx] >= highThresh) {
        edgeMap[idx] = 2;
      } else if (nms[idx] >= lowThresh) {
        const hasStrongNeighbor =
          nms[idx - 1] >= highThresh ||
          nms[idx + 1] >= highThresh ||
          nms[idx - w] >= highThresh ||
          nms[idx + w] >= highThresh ||
          nms[(y - 1) * w + (x - 1)] >= highThresh ||
          nms[(y - 1) * w + (x + 1)] >= highThresh ||
          nms[(y + 1) * w + (x - 1)] >= highThresh ||
          nms[(y + 1) * w + (x + 1)] >= highThresh;
        if (hasStrongNeighbor) edgeMap[idx] = 2;
      }
    }
  }

  const visitedId = new Int32Array(w * h);
  const polylines: PolylineSegment[] = [];
  const dirs: ReadonlyArray<[number, number]> = [
    [1, 0],
    [1, 1],
    [0, 1],
    [-1, 1],
    [-1, 0],
    [-1, -1],
    [0, -1],
    [1, -1],
  ];
  const baseMinLen = Math.max(4, Math.round(3 + smoothStrength / 32));
  let traceSeq = 0;

  const markRedundantCorner = (prevPt: Point2D | null, cx: number, cy: number, curTraceId: number) => {
    if (!prevPt) return;
    for (let k = 0; k < 8; k += 2) {
      const ax = cx + dirs[k][0];
      const ay = cy + dirs[k][1];
      if (ax < 1 || ax >= w - 1 || ay < 1 || ay >= h - 1) continue;
      const aIdx = ay * w + ax;
      if (!edgeMap[aIdx] || visitedId[aIdx]) continue;
      if (Math.abs(ax - prevPt.x) <= 1 && Math.abs(ay - prevPt.y) <= 1) {
        let extNbr = 0;
        for (let d = 0; d < 8; d++) {
          const tx = ax + dirs[d][0];
          const ty = ay + dirs[d][1];
          if (tx < 1 || tx >= w - 1 || ty < 1 || ty >= h - 1) continue;
          const tIdx = ty * w + tx;
          if (
            tIdx !== aIdx &&
            edgeMap[tIdx] &&
            !visitedId[tIdx] &&
            !(tx === cx && ty === cy) &&
            !(tx === prevPt.x && ty === prevPt.y)
          ) {
            extNbr++;
          }
        }
        if (extNbr === 0) visitedId[aIdx] = curTraceId;
      }
    }
  };

  const stepForwardFrom = (
    sx: number,
    sy: number,
    initDir: number,
    curTraceId: number,
    maxSteps: number,
    skipFirstVisit: boolean,
  ) => {
    const branch: Point2D[] = [];
    let cx = sx;
    let cy = sy;
    let lastDir = initDir;
    let firstDir = -1;
    let prevPt: Point2D | null = null;

    while (branch.length < maxSteps) {
      const cIdx = cy * w + cx;
      if (!(skipFirstVisit && branch.length === 0)) {
        visitedId[cIdx] = curTraceId;
      }
      const curPt = { x: cx, y: cy };
      branch.push(curPt);

      if (prevPt) markRedundantCorner(prevPt, cx, cy, curTraceId);

      let nextX = -1;
      let nextY = -1;
      let nextDir = 0;
      let bestScore = -1;
      const offsets = [0, 1, 7, 2, 6, 3, 5, 4];
      const angWeights = [1.0, 0.9, 0.9, 0.72, 0.72, 0.52, 0.52, 0.35];
      for (let s = 0; s < 8; s++) {
        const d = (lastDir + offsets[s]) % 8;
        const nx = cx + dirs[d][0];
        const ny = cy + dirs[d][1];
        if (nx < 1 || nx >= w - 1 || ny < 1 || ny >= h - 1) continue;
        const nIdx = ny * w + nx;
        const ek = edgeMap[nIdx];
        if (ek && !visitedId[nIdx]) {
          // Priorizar bordes de silueta/región (ek===1) y gradientes fuertes alineados a la trayectoria
          const strength = ek === 1 ? Math.max(highThresh * 1.4, nms[nIdx] + 40) : Math.max(12, nms[nIdx]);
          const score = strength * angWeights[s];
          if (score > bestScore) {
            bestScore = score;
            nextX = nx;
            nextY = ny;
            nextDir = d;
          }
        }
      }

      if (nextX === -1 && branch.length >= 2) {
        const fwdOffsets = [0, 1, 7];
        for (let s = 0; s < fwdOffsets.length; s++) {
          const d = (lastDir + fwdOffsets[s]) % 8;
          const mx = cx + dirs[d][0];
          const my = cy + dirs[d][1];
          const rx = cx + dirs[d][0] * 2;
          const ry = cy + dirs[d][1] * 2;
          if (rx < 1 || rx >= w - 1 || ry < 1 || ry >= h - 1) continue;
          const rIdx = ry * w + rx;
          const mIdx = my * w + mx;
          if (edgeMap[rIdx] && !visitedId[rIdx] && !visitedId[mIdx]) {
            if (fgMask[mIdx] || nms[mIdx] >= lowThresh * 0.35) {
              visitedId[mIdx] = curTraceId;
              branch.push({ x: mx, y: my });
              nextX = rx;
              nextY = ry;
              nextDir = d;
              break;
            }
          }
        }
      }

      if (nextX === -1) break;
      if (firstDir === -1) firstDir = nextDir;
      prevPt = curPt;
      cx = nextX;
      cy = nextY;
      lastDir = nextDir;
    }
    return { branch, firstDir };
  };

  const findJunctionSnap = (
    endPt: Point2D,
    oppPt: Point2D | null,
    curTraceId: number,
    ptsLen: number,
    allowSelfClose: boolean,
  ) => {
    let best: Point2D | null = null;
    let bestDist = 99;
    let closedSelf = false;
    for (let d = 0; d < 8; d++) {
      const nx = endPt.x + dirs[d][0];
      const ny = endPt.y + dirs[d][1];
      if (nx < 1 || nx >= w - 1 || ny < 1 || ny >= h - 1) continue;
      const nIdx = ny * w + nx;
      const vid = visitedId[nIdx];
      if (edgeMap[nIdx] && vid > 0) {
        if (vid !== curTraceId) {
          const dist = Math.hypot(dirs[d][0], dirs[d][1]);
          if (dist < bestDist) {
            bestDist = dist;
            best = { x: nx, y: ny };
            closedSelf = false;
          }
        } else if (allowSelfClose && ptsLen >= 10 && oppPt && Math.hypot(nx - oppPt.x, ny - oppPt.y) <= 1.5) {
          best = { x: oppPt.x, y: oppPt.y };
          bestDist = 0.5;
          closedSelf = true;
        }
      }
    }
    return best ? { pt: best, closedSelf } : null;
  };

  for (let y = 1; y < h - 1; y++) {
    for (let x = 1; x < w - 1; x++) {
      const startIdx = y * w + x;
      const kind = edgeMap[startIdx];
      if (!kind || visitedId[startIdx]) continue;

      const curTraceId = ++traceSeq;
      const fwdRes = stepForwardFrom(x, y, 0, curTraceId, 2400, false);
      const revInitDir = fwdRes.firstDir >= 0 ? (fwdRes.firstDir + 4) % 8 : 4;
      const revRes =
        fwdRes.branch.length < 2400
          ? stepForwardFrom(x, y, revInitDir, curTraceId, 2400 - fwdRes.branch.length, true)
          : { branch: [{ x, y }], firstDir: -1 };

      const pts: Point2D[] = [];
      for (let k = revRes.branch.length - 1; k >= 1; k--) {
        pts.push(revRes.branch[k]);
      }
      for (let k = 0; k < fwdRes.branch.length; k++) {
        pts.push(fwdRes.branch[k]);
      }

      let anchored = 0;
      let closedLoop = false;
      const frontSnap = findJunctionSnap(pts[0], pts[pts.length - 1], curTraceId, pts.length, true);
      if (frontSnap && (frontSnap.pt.x !== pts[0].x || frontSnap.pt.y !== pts[0].y)) {
        pts.unshift(frontSnap.pt);
        anchored++;
        if (frontSnap.closedSelf) closedLoop = true;
      }
      const backSnap = findJunctionSnap(pts[pts.length - 1], pts[0], curTraceId, pts.length, !closedLoop);
      if (backSnap && (backSnap.pt.x !== pts[pts.length - 1].x || backSnap.pt.y !== pts[pts.length - 1].y)) {
        pts.push(backSnap.pt);
        anchored++;
      }

      let peakNms = 0;
      for (let i = 0; i < pts.length; i++) {
        const pVal = nms[pts[i].y * w + pts[i].x];
        if (pVal > peakNms) peakNms = pVal;
      }
      const acceptMin = anchored > 0 || kind === 1 || peakNms >= highThresh * 1.25 ? 4 : baseMinLen;

      if (pts.length >= acceptMin) {
        const smoothed = smoothPolylineCurve(pts, smoothStrength > 35 ? 2 : 1);
        const simplified = rdpSimplify(smoothed, 0.36);

        let sr = 0;
        let sg = 0;
        let sb = 0;
        for (let i = 0; i < pts.length; i++) {
          const i4 = (pts[i].y * w + pts[i].x) * 4;
          sr += sm[i4];
          sg += sm[i4 + 1];
          sb += sm[i4 + 2];
        }
        sr /= pts.length;
        sg /= pts.length;
        sb /= pts.length;
        const localLum = 0.299 * sr + 0.587 * sg + 0.114 * sb;

        let bgCount = 0;
        let fgCount = 0;
        let fgLumSum = 0;
        const probeStride = Math.max(1, Math.floor(pts.length / 28));
        for (let i = 0; i < pts.length; i += probeStride) {
          const px = pts[i].x;
          const py = pts[i].y;
          for (let dy = -3; dy <= 3; dy++) {
            const ny = py + dy;
            if (ny < 0 || ny >= h) {
              bgCount++;
              continue;
            }
            for (let dx = -3; dx <= 3; dx++) {
              if (Math.abs(dx) + Math.abs(dy) <= 1) continue;
              const nx = px + dx;
              if (nx < 0 || nx >= w) {
                bgCount++;
                continue;
              }
              const nIdx = ny * w + nx;
              if (!fgMask[nIdx]) {
                bgCount++;
              } else {
                fgCount++;
                const n4 = nIdx * 4;
                fgLumSum += 0.299 * fillSrc[n4] + 0.587 * fillSrc[n4 + 1] + 0.114 * fillSrc[n4 + 2];
              }
            }
          }
        }
        const totalProbe = bgCount + fgCount;
        const bgFrac = totalProbe > 0 ? bgCount / totalProbe : 0;
        const fgMeanLum = fgCount > 0 ? fgLumSum / fgCount : localLum;

        polylines.push({
          pts: simplified,
          kind,
          imgColor: `rgb(${Math.round(sr)},${Math.round(sg)},${Math.round(sb)})`,
          localLum,
          fgMeanLum,
          bgFrac,
        });
      }
    }
  }

  // Incluir todos los contornos cerrados (siluetas externas + huecos internos como letras A/O/R)
  // provenientes de shapeData.filledShapes únicamente en modo Solo Trazos (vectors_only);
  // en Relleno / Foto HD ya se trazan a través de shapeUnits sin duplicar el recorrido.
  if (renderMode === 'vectors_only' && shapeData && shapeData.filledShapes.length > 0) {
    for (let s = 0; s < shapeData.filledShapes.length; s++) {
      const sh = shapeData.filledShapes[s];
      const loops: Point2D[][] = [];
      if (sh.outerLoop && sh.outerLoop.length >= 3) {
        loops.push(sh.outerLoop);
      }
      if (sh.holes) {
        for (let hIdx = 0; hIdx < sh.holes.length; hIdx++) {
          if (sh.holes[hIdx] && sh.holes[hIdx].length >= 3) {
            loops.push(sh.holes[hIdx]);
          }
        }
      }
      for (let l = 0; l < loops.length; l++) {
        const rawLoop = loops[l];
        const closedPts = rawLoop.map((p) => ({ x: p.x, y: p.y }));
        const first = closedPts[0];
        const last = closedPts[closedPts.length - 1];
        if (Math.hypot(first.x - last.x, first.y - last.y) > 0.5) {
          closedPts.push({ x: first.x, y: first.y });
        }
        const lum = 0.299 * sh.rgb[0] + 0.587 * sh.rgb[1] + 0.114 * sh.rgb[2];
        polylines.push({
          pts: closedPts,
          kind: 1,
          imgColor: sh.fillColor,
          localLum: lum,
          fgMeanLum: lum,
          bgFrac: l === 0 ? 0.35 : 0.15,
        });
      }
    }
  }

  // Si la imagen está saturada y generó exceso de micro-trazos, conservar siempre los contornos de silueta (kind===1)
  // y los trazos internos más largos/prominentes para que Fourier calque la estructura principal sin ruido.
  const maxPolylines = Math.max(240, Math.round(240 + detailLevel * 4.5));
  if (polylines.length > maxPolylines) {
    polylines.sort((a, b) => {
      const sa = a.pts.length * (a.kind === 1 ? 3.5 : 1.0);
      const sb = b.pts.length * (b.kind === 1 ? 3.5 : 1.0);
      return sb - sa;
    });
    return polylines.slice(0, maxPolylines);
  }

  return polylines;
}

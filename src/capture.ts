import {
  GRID,
  MAP,
  MAX_ASSETS,
  WALL,
  RED_MARK,
  COOL_MARK,
  type Grid16,
  type Point,
  type Raster,
  type AssetSeed,
  type AssetKind,
} from './types';
import { components4 } from './core/connectivity';
export { components4 };

export function createRaster(width: number, height: number, fill = 255): Raster {
  const data = new Uint8ClampedArray(width * height * 4);
  for (let i = 0; i < data.length; i += 4) {
    data[i] = fill;
    data[i + 1] = fill;
    data[i + 2] = fill;
    data[i + 3] = 255;
  }
  return { width, height, data };
}

export function defaultCorners(inset = 0.07): Point[] {
  return [
    { x: inset, y: inset },
    { x: 1 - inset, y: inset },
    { x: 1 - inset, y: 1 - inset },
    { x: inset, y: 1 - inset },
  ];
}

// ---------------------------------------------------------------------------
// Scan theatre timeline (900ms overlay: acquire -> rectify -> sample -> locked)
// ---------------------------------------------------------------------------

export interface ScanPhase {
  key: 'acquire' | 'rectify' | 'sample' | 'locked';
  label: string;
  startMs: number;
  endMs: number;
}

export const SCAN_PHASES: ScanPhase[] = [
  { key: 'acquire', label: 'ACQUIRE · 4 CORNERS LOCKED', startMs: 0, endMs: 180 },
  { key: 'rectify', label: 'RECTIFY · 16×16', startMs: 180, endMs: 420 },
  { key: 'sample', label: 'SAMPLE · CELL CLASSIFY', startMs: 420, endMs: 780 },
  { key: 'locked', label: 'LOCKED · READY TO BUILD', startMs: 780, endMs: 900 },
];

const SCAN_TOTAL_MS = SCAN_PHASES[SCAN_PHASES.length - 1].endMs;

/**
 * Resolve the scan overlay state at `elapsedMs` into the 0..900ms timeline.
 * - `elapsedMs` is clamped to 0..900 (NaN -> 0; +/-Infinity -> ends).
 * - `phase` is the active phase: start-inclusive, end-exclusive, except that the
 *   final `locked` phase owns t = 900.
 * - `progress` is the 0..1 progress within the active phase (1 at t = 900).
 * - `scanY` is the 0..1 sweep position across the WHOLE 900ms, monotonic
 *   top->bottom (clampedElapsed / 900). It never wraps or resets between phases,
 *   so `#cap-scan-line` can simply be positioned at `scanY * 100%`. Consumers
 *   wanting a two-pass look can derive their own sawtooth from `scanY`.
 */
export function scanPhaseAt(elapsedMs: number): { phase: ScanPhase; progress: number; scanY: number } {
  const t = Number.isNaN(elapsedMs) ? 0 : Math.max(0, Math.min(SCAN_TOTAL_MS, elapsedMs));
  let phase = SCAN_PHASES[SCAN_PHASES.length - 1];
  for (const p of SCAN_PHASES) {
    if (t < p.endMs) {
      phase = p;
      break;
    }
  }
  const span = Math.max(1, phase.endMs - phase.startMs);
  const progress = Math.max(0, Math.min(1, (t - phase.startMs) / span));
  const scanY = Math.max(0, Math.min(1, t / SCAN_TOTAL_MS));
  return { phase, progress, scanY };
}

// ---------------------------------------------------------------------------
// 8-DOF homography (destination pixel -> source pixel)
// ---------------------------------------------------------------------------

function solveLinear(A: number[][], b: number[]): number[] {
  const n = b.length;
  for (let col = 0; col < n; col++) {
    let pivot = col;
    for (let r = col + 1; r < n; r++) {
      if (Math.abs(A[r][col]) > Math.abs(A[pivot][col])) pivot = r;
    }
    if (Math.abs(A[pivot][col]) < 1e-12) throw new Error('Degenerate corner quad');
    [A[col], A[pivot]] = [A[pivot], A[col]];
    [b[col], b[pivot]] = [b[pivot], b[col]];
    const div = A[col][col];
    for (let j = col; j < n; j++) A[col][j] /= div;
    b[col] /= div;
    for (let r = 0; r < n; r++) {
      if (r === col) continue;
      const f = A[r][col];
      if (!f) continue;
      for (let j = col; j < n; j++) A[r][j] -= f * A[col][j];
      b[r] -= f * b[col];
    }
  }
  return b;
}

/** Return [a,b,c,d,e,f,g,h] mapping destination (u,v) to source (x,y). */
export function solveHomography(dst: Point[], src: Point[]): number[] {
  const A: number[][] = [];
  const b: number[] = [];
  for (let i = 0; i < 4; i++) {
    const { x: u, y: v } = dst[i];
    const { x, y } = src[i];
    A.push([u, v, 1, 0, 0, 0, -u * x, -v * x]);
    b.push(x);
    A.push([0, 0, 0, u, v, 1, -u * y, -v * y]);
    b.push(y);
  }
  return solveLinear(A, b);
}

/** Warp the quad described by normalized corners (TL,TR,BR,BL) onto an outSize square. */
export function rectify(src: Raster, corners: Point[], outSize = 320): Raster {
  const dst: Point[] = [
    { x: 0, y: 0 },
    { x: outSize, y: 0 },
    { x: outSize, y: outSize },
    { x: 0, y: outSize },
  ];
  const srcPx: Point[] = corners.map((c) => ({ x: c.x * (src.width - 1), y: c.y * (src.height - 1) }));
  const H = solveHomography(dst, srcPx);
  const out = createRaster(outSize, outSize, 255);
  const od = out.data;
  const sd = src.data;
  const sw = src.width;
  const sh = src.height;

  for (let v = 0; v < outSize; v++) {
    for (let u = 0; u < outSize; u++) {
      // Sample at the center of each output pixel (+0.5).
      const uu = u + 0.5;
      const vv = v + 0.5;
      const den = H[6] * uu + H[7] * vv + 1;
      const x = (H[0] * uu + H[1] * vv + H[2]) / den;
      const y = (H[3] * uu + H[4] * vv + H[5]) / den;
      const cx = Math.max(0, Math.min(sw - 1.001, x));
      const cy = Math.max(0, Math.min(sh - 1.001, y));
      const x0 = Math.floor(cx);
      const y0 = Math.floor(cy);
      const fx = cx - x0;
      const fy = cy - y0;
      const i00 = (y0 * sw + x0) * 4;
      const i10 = i00 + 4;
      const i01 = i00 + sw * 4;
      const i11 = i01 + 4;
      const o = (v * outSize + u) * 4;
      for (let k = 0; k < 3; k++) {
        const top = sd[i00 + k] * (1 - fx) + sd[i10 + k] * fx;
        const bot = sd[i01 + k] * (1 - fx) + sd[i11 + k] * fx;
        od[o + k] = Math.round(top * (1 - fy) + bot * fy);
      }
      od[o + 3] = 255;
    }
  }
  return out;
}

/** Find the bright paper bounding box (no fiducial assumptions). Returns normalized corners. */
export function detectPaperQuad(src: Raster): Point[] {
  const { width: w, height: h, data } = src;
  const step = Math.max(1, Math.floor(Math.min(w, h) / 180));
  const rowHits = new Uint32Array(h);
  const colHits = new Uint32Array(w);

  // Adaptive paper threshold: 90th percentile of sampled V sets the bright
  // reference, so paper dimmed by a shadow gradient still reads as paper while
  // a dark table/background stays below it.
  const hist = new Uint32Array(FIELD_BINS);
  let sampled = 0;
  for (let y = 0; y < h; y += step) {
    for (let x = 0; x < w; x += step) {
      const i = (y * w + x) * 4;
      const v = Math.max(data[i], data[i + 1], data[i + 2]) / 255;
      hist[Math.min(FIELD_BINS - 1, Math.floor(v * FIELD_BINS))]++;
      sampled++;
    }
  }
  let refPaper = 0.85;
  if (sampled > 0) {
    const target = Math.max(1, Math.ceil(sampled * 0.9));
    let acc = 0;
    for (let b = 0; b < FIELD_BINS; b++) {
      acc += hist[b];
      if (acc >= target) {
        refPaper = (b + 0.5) / FIELD_BINS;
        break;
      }
    }
  }
  const paperThresh = Math.max(0.42, refPaper * 0.55);
  const paperLike = (x: number, y: number): boolean => {
    if (x < 0 || y < 0 || x >= w || y >= h) return false;
    const i = (y * w + x) * 4;
    const r = data[i] / 255;
    const g = data[i + 1] / 255;
    const b = data[i + 2] / 255;
    const v = Math.max(r, g, b);
    const mn = Math.min(r, g, b);
    const s = v === 0 ? 0 : (v - mn) / v;
    return v > paperThresh && s < 0.22;
  };
  let paper = 0;
  let total = 0;
  for (let y = 0; y < h; y += step) {
    for (let x = 0; x < w; x += step) {
      total++;
      // Drop isolated 1-pixel speckle: require one adjacent paper pixel.
      if (paperLike(x, y) && (paperLike(x - 1, y) || paperLike(x + 1, y) || paperLike(x, y - 1) || paperLike(x, y + 1))) {
        paper++;
        rowHits[y]++;
        colHits[x]++;
      }
    }
  }
  if (paper / Math.max(1, total) < 0.18) return defaultCorners();

  const rowThreshold = (w / step) * 0.25;
  const colThreshold = (h / step) * 0.25;
  let top = -1;
  let bottom = -1;
  let left = -1;
  let right = -1;
  for (let y = 0; y < h; y += step) {
    if (rowHits[y] >= rowThreshold) {
      if (top < 0) top = y;
      bottom = y;
    }
  }
  for (let x = 0; x < w; x += step) {
    if (colHits[x] >= colThreshold) {
      if (left < 0) left = x;
      right = x;
    }
  }
  if (top < 0 || left < 0 || right <= left || bottom <= top) return defaultCorners();
  // Move a hair inside the detected paper edge so the legend/background is excluded.
  const padX = (right - left) * 0.015;
  const padY = (bottom - top) * 0.015;
  const x0 = Math.max(0, left + padX) / (w - 1);
  const x1 = Math.min(w - 1, right - padX) / (w - 1);
  const y0 = Math.max(0, top + padY) / (h - 1);
  const y1 = Math.min(h - 1, bottom - padY) / (h - 1);
  return [
    { x: x0, y: y0 },
    { x: x1, y: y0 },
    { x: x1, y: y1 },
    { x: x0, y: y1 },
  ];
}

/**
 * Locate the thick square frame of the 16x16 grid by histogramming dark ink rows
 * and columns and keeping only lines that actually intersect the frame columns.
 * Falls back to the paper quad when the frame cannot be found.
 */
export function detectGridQuad(src: Raster, inset = 0.012): Point[] {
  // The printed card has 16 cells and a solid frame. Find the frame by scanning for
  // a 16-pitch comb of vertical ink: 17 lines (2 frame + 15 grid lines), each at
  // least half the expected height. This ignores walls, machines and text.
  const { width: w, height: h, data } = src;
  const paper = detectPaperQuad(src);
  let px0 = Math.max(0, Math.floor(paper[0].x * (w - 1)) - 2);
  let px1 = Math.min(w - 1, Math.ceil(paper[1].x * (w - 1)) + 2);
  let py0 = Math.max(0, Math.floor(paper[0].y * (h - 1)) - 2);
  let py1 = Math.min(h - 1, Math.ceil(paper[2].y * (h - 1)) + 2);
  if (px0 < 6 && px1 > w - 7) {
    px0 = 0;
    px1 = w - 1;
    py0 = 0;
    py1 = h - 1;
  }
  if (px1 - px0 < w * 0.3 || py1 - py0 < h * 0.3) return defaultCorners();
  // A flat card fills the whole photo: the paper quad is the card itself, so scan the full image.
  const spansAll = px0 <= 2 && py0 <= 2 && px1 >= w - 3 && py1 >= h - 3;
  if (spansAll) {
    px0 = 0;
    px1 = w - 1;
    py0 = 0;
    py1 = h - 1;
  }
  const paperW = px1 - px0;
  const paperH = py1 - py0;

  // Paper reference luminance (85th percentile of V inside the paper bounds).
  const refStep = Math.max(1, Math.floor(Math.min(paperW, paperH) / 180));
  const refHist = new Uint32Array(FIELD_BINS);
  let refCount = 0;
  for (let y = py0; y <= py1; y += refStep) {
    for (let x = px0; x <= px1; x += refStep) {
      const i = (y * w + x) * 4;
      const v = Math.max(data[i], data[i + 1], data[i + 2]) / 255;
      refHist[Math.min(FIELD_BINS - 1, Math.floor(v * FIELD_BINS))]++;
      refCount++;
    }
  }
  let refPaper = 0.85;
  if (refCount > 0) {
    const target = Math.max(1, Math.ceil(refCount * 0.85));
    let acc = 0;
    for (let b = 0; b < FIELD_BINS; b++) {
      acc += refHist[b];
      if (acc >= target) {
        refPaper = (b + 0.5) / FIELD_BINS;
        break;
      }
    }
  }
  refPaper = Math.max(0.35, refPaper);
  const inkCut = Math.max(0.28, refPaper * 0.43);
  const pencilCut = Math.max(0.34, refPaper * 0.62);

  // Shadow normalisation for the ink mask: classify relative to the local
  // paper level when the page is unevenly lit.
  const local = computeLocalPaperField(w, h, data, px0, px1, py0, py1, 8, 8);
  const normAt = (x: number, y: number): number => {
    if (!local.active) return 1;
    const bx = Math.min(7, Math.max(0, Math.floor(((x - px0) / (paperW + 1)) * 8)));
    const by = Math.min(7, Math.max(0, Math.floor(((y - py0) / (paperH + 1)) * 8)));
    const lp = local.field[by * 8 + bx];
    if (!Number.isFinite(lp) || lp <= 0.02) return 1;
    return Math.max(0.5, Math.min(4, refPaper / lp));
  };
  const dark = new Uint8Array(w * h);
  const shadow = local.active;
  for (let y = py0; y <= py1; y++) {
    for (let x = px0; x <= px1; x++) {
      const i = (y * w + x) * 4;
      const mx = Math.max(data[i], data[i + 1], data[i + 2]) / 255;
      const mn = Math.min(data[i], data[i + 1], data[i + 2]) / 255;
      const s = mx === 0 ? 0 : (mx - mn) / mx;
      if (s >= 0.55) continue;
      const vN = shadow ? mx * normAt(x, y) : mx;
      if (vN < inkCut || (s <= PENCIL_SAT_MAX && vN < pencilCut)) dark[y * w + x] = 1;
    }
  }
  // Mild noise robustness: remove isolated 1-pixel dark speckle.
  for (let y = py0; y <= py1; y++) {
    for (let x = px0; x <= px1; x++) {
      if (!dark[y * w + x]) continue;
      let nb = 0;
      for (let dy = -1; dy <= 1 && !nb; dy++) {
        const yy = y + dy;
        if (yy < 0 || yy >= h) continue;
        for (let dx = -1; dx <= 1; dx++) {
          if (!dx && !dy) continue;
          const xx = x + dx;
          if (xx >= 0 && xx < w && dark[yy * w + xx]) {
            nb = 1;
            break;
          }
        }
      }
      if (!nb) dark[y * w + x] = 0;
    }
  }

  // Vertical ink per column inside the paper rows.
  const colHits: number[] = new Array(w).fill(0);
  for (let x = px0; x <= px1; x++) {
    let count = 0;
    for (let y = py0; y <= py1; y++) if (dark[y * w + x]) count++;
    colHits[x] = count;
  }
  // Horizontal ink per row inside the paper columns.
  const rowHits: number[] = new Array(h).fill(0);
  for (let y = py0; y <= py1; y++) {
    let count = 0;
    for (let x = px0; x <= px1; x++) if (dark[y * w + x]) count++;
    rowHits[y] = count;
  }
  // Frame rectangle = strongest dark rows/cols near the outer edges of the paper, then
  // scored by how much of the 4 sides is actually ink and how empty the region outside is.
  const thrY = paperW * 0.55;
  const yRows: number[] = [];
  for (let y = py0; y <= py1; y++) if (rowHits[y] >= thrY) yRows.push(y);
  const yClusters: Array<{ a: number; b: number; peak: number }> = [];
  for (const y of yRows) {
    const last = yClusters[yClusters.length - 1];
    if (last && y - last.b <= 3) {
      last.b = y;
      last.peak = Math.max(last.peak, rowHits[y]);
    } else yClusters.push({ a: y, b: y, peak: rowHits[y] });
  }
  if (yClusters.length < 2) return defaultCorners();
  const thrX = paperH * 0.4;
  const xCols: number[] = [];
  for (let x = px0; x <= px1; x++) if (colHits[x] >= thrX) xCols.push(x);
  const xClusters: Array<{ a: number; b: number; peak: number }> = [];
  for (const x of xCols) {
    const last = xClusters[xClusters.length - 1];
    if (last && x - last.b <= 3) {
      last.b = x;
      last.peak = Math.max(last.peak, colHits[x]);
    } else xClusters.push({ a: x, b: x, peak: colHits[x] });
  }
  if (xClusters.length < 2) return defaultCorners();

  const sideLineInk = (a: number, b: number, c: number, d: number): number => {
    // fraction of samples along segment (a,b)-(c,d) that are dark within 1px
    const len = Math.hypot(c - a, d - b);
    const n = Math.max(8, Math.round(len / 4));
    let hits = 0;
    for (let i = 0; i <= n; i++) {
      const t = i / n;
      const x = Math.round(a + (c - a) * t);
      const y = Math.round(b + (d - b) * t);
      let ok = 0;
      for (let dy = -1; dy <= 1 && !ok; dy++) for (let dx = -1; dx <= 1; dx++) {
        const xx = x + dx;
        const yy = y + dy;
        if (xx >= 0 && yy >= 0 && xx < w && yy < h && dark[yy * w + xx]) { ok = 1; break; }
      }
      hits += ok;
    }
    return hits / (n + 1);
  };
  const areaInk = (x0: number, y0: number, x1: number, y1: number): number => {
    let c = 0;
    let n = 0;
    for (let y = Math.max(0, Math.round(y0)); y <= Math.min(h - 1, Math.round(y1)); y += 2) {
      for (let x = Math.max(0, Math.round(x0)); x <= Math.min(w - 1, Math.round(x1)); x += 2) {
        n++;
        if (dark[y * w + x]) c++;
      }
    }
    return n ? c / n : 0;
  };

  const mids = (c: { a: number; b: number }): number => (c.a + c.b) / 2;
  const candidates: Array<{ x0: number; x1: number; y0: number; y1: number }> = [];
  const pick = (list: Array<{ a: number; b: number }>, fromStart: boolean): Array<{ a: number; b: number }> => {
    const arr = fromStart ? list.slice(0, Math.min(3, list.length)) : list.slice(Math.max(0, list.length - 3));
    return arr;
  };
  for (const yT of pick(yClusters, true)) {
    for (const yB of pick(yClusters, false)) {
      if (yB.a - yT.b < paperH * 0.5) continue;
      for (const xL of pick(xClusters, true)) {
        for (const xR of pick(xClusters, false)) {
          if (xR.a - xL.b < paperW * 0.5) continue;
          candidates.push({ x0: mids(xL), x1: mids(xR), y0: mids(yT), y1: mids(yB) });
        }
      }
    }
  }
  if (!candidates.length) return defaultCorners();
  let best = candidates[0];
  let bestScore = -1;
  for (const c of candidates) {
    const coverage = ((c.x1 - c.x0) * (c.y1 - c.y0)) / Math.max(1, paperW * paperH);
    const score = (sideLineInk(c.x0, c.y0, c.x1, c.y0) + sideLineInk(c.x1, c.y0, c.x1, c.y1) +
      sideLineInk(c.x1, c.y1, c.x0, c.y1) + sideLineInk(c.x0, c.y1, c.x0, c.y0)) / 4 +
      Math.min(1, areaInk(c.x0, c.y0, c.x1, c.y1) * 2) * 0.2 - 0.15 * areaInk(px0, py0, px1, c.y0 - 4) -
      0.15 * areaInk(px0, c.y1 + 4, px1, py1) -
      0.15 * areaInk(px0, py0, c.x0 - 4, py1) -
      0.15 * areaInk(c.x1 + 4, py0, px1, py1) +
      coverage * 0.12;
    if (score > bestScore) {
      bestScore = score;
      best = c;
    }
  }
  if (bestScore < 0.35) return defaultCorners();

  const dx = (best.x1 - best.x0) * inset;
  const dy = (best.y1 - best.y0) * inset;
  const x0 = Math.max(0, best.x0 + dx);
  const x1 = Math.min(w - 1, best.x1 - dx);
  const y0 = Math.max(0, best.y0 + dy);
  const y1 = Math.min(h - 1, best.y1 - dy);
  return [
    { x: x0 / (w - 1), y: y0 / (h - 1) },
    { x: x1 / (w - 1), y: y0 / (h - 1) },
    { x: x1 / (w - 1), y: y1 / (h - 1) },
    { x: x0 / (w - 1), y: y1 / (h - 1) },
  ];
}


/** Auto-detect preview quad: grid frame first, else paper quad, else the 7% inset default. */
export function detectCardQuad(src: Raster): Point[] {
  const grid = detectGridQuad(src);
  return grid;
}

const SNAP_DETECTORS: Array<(src: Raster) => Point[]> = [detectGridQuad, detectPaperQuad, detectCardQuad];

function clamp01(v: number, fallback: number): number {
  return Number.isFinite(v) ? Math.max(0, Math.min(1, v)) : fallback;
}

function isDefaultFallback(quad: Point[]): boolean {
  const def = defaultCorners();
  for (let i = 0; i < 4; i++) {
    if (Math.abs(quad[i].x - def[i].x) > 1e-9 || Math.abs(quad[i].y - def[i].y) > 1e-9) return false;
  }
  return true;
}

/**
 * Magnetic corner lock. Each input corner (normalized, TL/TR/BR/BL order) is
 * snapped to the same-index corner of a detected quad when that candidate lies
 * within `radius` pixels (measured on the raster's pixel grid) of the input
 * corner; otherwise the corner is kept as-is. Detectors are tried in order:
 * detectGridQuad -> detectPaperQuad -> detectCardQuad; the first quad with an
 * in-range candidate wins per corner. Quads equal to the detectors' 7% inset
 * `defaultCorners()` fallback are treated as "no detection" and ignored.
 * Always returns 4 fresh points clamped to normalized [0,1] bounds, never
 * mutates the input, and never throws (bad rasters/points degrade to clamped
 * input or defaults).
 */
export function cornerSnap(corners: Point[], raster: Raster, radius = 18): Point[] {
  const fallback = defaultCorners();
  const list: Array<Point | undefined> = Array.isArray(corners) ? corners : [];
  const base: Point[] = [];
  for (let i = 0; i < 4; i++) {
    const src = list[i];
    base.push({
      x: clamp01(src && typeof src.x === 'number' ? src.x : NaN, fallback[i].x),
      y: clamp01(src && typeof src.y === 'number' ? src.y : NaN, fallback[i].y),
    });
  }
  const w = raster && Number.isFinite(raster.width) ? Math.floor(raster.width) : 0;
  const h = raster && Number.isFinite(raster.height) ? Math.floor(raster.height) : 0;
  const dataLen = raster && raster.data ? raster.data.length : 0;
  const usableRaster = w >= 2 && h >= 2 && dataLen >= w * h * 4;
  if (!usableRaster || !Number.isFinite(radius) || radius <= 0) return base;

  const toPx = (p: Point): Point => ({ x: p.x * (w - 1), y: p.y * (h - 1) });
  const quads: Array<Point[] | null | undefined> = [undefined, undefined, undefined];
  const getQuad = (qi: number): Point[] | null => {
    const cached = quads[qi];
    if (cached !== undefined) return cached;
    let quad: Point[] | null = null;
    try {
      const detected = SNAP_DETECTORS[qi](raster);
      if (Array.isArray(detected) && detected.length === 4) {
        const pts: Point[] = [];
        let ok = true;
        for (let i = 0; i < 4; i++) {
          const p = detected[i];
          if (!p || !Number.isFinite(p.x) || !Number.isFinite(p.y)) {
            ok = false;
            break;
          }
          pts.push({ x: clamp01(p.x, 0), y: clamp01(p.y, 0) });
        }
        if (ok && !isDefaultFallback(pts)) quad = pts;
      }
    } catch {
      quad = null;
    }
    quads[qi] = quad;
    return quad;
  };

  const out: Point[] = [];
  for (let i = 0; i < 4; i++) {
    const cur = base[i];
    const curPx = toPx(cur);
    let snapped: Point = cur;
    for (let qi = 0; qi < SNAP_DETECTORS.length; qi++) {
      const quad = getQuad(qi);
      if (!quad) continue;
      const cand = quad[i];
      const candPx = toPx(cand);
      if (Math.hypot(candPx.x - curPx.x, candPx.y - curPx.y) <= radius) {
        snapped = { x: cand.x, y: cand.y };
        break;
      }
    }
    out.push(snapped);
  }
  return out;
}

// ---------------------------------------------------------------------------
// HSV cell classification
// ---------------------------------------------------------------------------

export interface HSV {
  h: number; // 0..360
  s: number; // 0..1
  v: number; // 0..1
}

export function rgbToHsv(r: number, g: number, b: number): HSV {
  const rn = r / 255;
  const gn = g / 255;
  const bn = b / 255;
  const max = Math.max(rn, gn, bn);
  const min = Math.min(rn, gn, bn);
  const d = max - min;
  let h = 0;
  if (d > 1e-9) {
    if (max === rn) h = 60 * (((gn - bn) / d) % 6);
    else if (max === gn) h = 60 * ((bn - rn) / d + 2);
    else h = 60 * ((rn - gn) / d + 4);
  }
  if (h < 0) h += 360;
  const s = max === 0 ? 0 : d / max;
  return { h, s, v: max };
}

export interface ClassifyResult {
  raw: Grid16; // 0 floor, 99 wall, RED_MARK, COOL_MARK
  confidence: number; // 0..1
  cellConfidence: Uint8Array; // 256 values 0..100
  paperV: number;
  counts: { floor: number; wall: number; red: number; cool: number };
}

export const RED_SAT_MIN = 0.28;
export const COOL_SAT_MIN = 0.25;
export const INK_RATIO_MIN = 0.12;
export const BLACK_RATIO_MIN = 0.14;

// Pencil / graphite strokes are almost achromatic (saturation ~0) and lighter
// than black ink, so a second achromatic cut catches them relative to the paper.
const PENCIL_SAT_MAX = 0.16;
const PENCIL_CUT_FRAC = 0.62;
const WALL_RATIO_MIN = BLACK_RATIO_MIN * 0.4;

interface LocalPaperField {
  field: Float32Array;
  active: boolean;
}

const FIELD_BINS = 32;

/**
 * Estimate local paper luminance over a rectangular region on a coarse grid.
 * Each block takes the 85th percentile of V (max channel) via a small
 * histogram; blocks are then smoothed with a 3x3 75th-percentile filter so an
 * ink-heavy cell borrows the paper level of its neighbours. `active` is true
 * only when the smoothed field actually varies enough to be a shadow gradient,
 * which keeps clean, uniformly lit cards on the exact legacy thresholds.
 */
function computeLocalPaperField(
  w: number,
  h: number,
  data: Uint8ClampedArray,
  x0: number,
  x1: number,
  y0: number,
  y1: number,
  cols: number,
  rows: number,
): LocalPaperField {
  const raw = new Float32Array(cols * rows);
  const rw = Math.max(1, x1 - x0 + 1);
  const rh = Math.max(1, y1 - y0 + 1);
  for (let by = 0; by < rows; by++) {
    const ya = y0 + Math.floor((by * rh) / rows);
    const yb = y0 + Math.floor(((by + 1) * rh) / rows);
    for (let bx = 0; bx < cols; bx++) {
      const xa = x0 + Math.floor((bx * rw) / cols);
      const xb = x0 + Math.floor(((bx + 1) * rw) / cols);
      const hist = new Uint32Array(FIELD_BINS);
      let n = 0;
      for (let y = Math.max(0, ya); y < Math.min(h, yb); y++) {
        for (let x = Math.max(0, xa); x < Math.min(w, xb); x++) {
          const i = (y * w + x) * 4;
          const v = Math.max(data[i], data[i + 1], data[i + 2]) / 255;
          hist[Math.min(FIELD_BINS - 1, Math.floor(v * FIELD_BINS))]++;
          n++;
        }
      }
      if (n > 0) {
        const target = Math.max(1, Math.ceil(n * 0.85));
        let acc = 0;
        let val = 0;
        for (let b = 0; b < FIELD_BINS; b++) {
          acc += hist[b];
          if (acc >= target) {
            val = (b + 0.5) / FIELD_BINS;
            break;
          }
        }
        raw[by * cols + bx] = val;
      } else {
        raw[by * cols + bx] = NaN;
      }
    }
  }
  const field = new Float32Array(cols * rows);
  const vals: number[] = [];
  for (let by = 0; by < rows; by++) {
    for (let bx = 0; bx < cols; bx++) {
      const nb: number[] = [];
      for (let dy = -1; dy <= 1; dy++) {
        for (let dx = -1; dx <= 1; dx++) {
          const xx = bx + dx;
          const yy = by + dy;
          if (xx < 0 || yy < 0 || xx >= cols || yy >= rows) continue;
          const v = raw[yy * cols + xx];
          if (Number.isFinite(v)) nb.push(v);
        }
      }
      if (!nb.length) {
        field[by * cols + bx] = NaN;
        continue;
      }
      nb.sort((a, b) => a - b);
      const v = nb[Math.min(nb.length - 1, Math.floor((nb.length - 1) * 0.75))];
      field[by * cols + bx] = v;
      vals.push(v);
    }
  }
  let active = false;
  if (vals.length > 1) {
    vals.sort((a, b) => a - b);
    const lo = vals[Math.floor((vals.length - 1) * 0.1)];
    const hi = vals[Math.floor((vals.length - 1) * 0.9)];
    active = hi - lo > 0.08 && hi / Math.max(lo, 0.05) > 1.12;
  }
  return { field, active };
}

interface CellStats {
  valid: boolean;
  paperV: number;
  rr: Float32Array;
  cr: Float32Array;
  br: Float32Array;
}

/**
 * Shared pixel analysis for classify() and reviewCells(): shadow-normalised
 * HSV counts per 16x16 cell, pencil-aware ink detection, and 1-pixel speckle
 * removal. Produces the exact legacy ratios when the raster is evenly lit.
 */
function analyzeRaster(img: Raster): CellStats {
  const rr = new Float32Array(GRID * GRID);
  const cr = new Float32Array(GRID * GRID);
  const br = new Float32Array(GRID * GRID);
  const w = img && Number.isFinite(img.width) ? Math.floor(img.width) : 0;
  const h = img && Number.isFinite(img.height) ? Math.floor(img.height) : 0;
  const data = img ? img.data : undefined;
  if (w <= 0 || h <= 0 || !data || data.length < w * h * 4) {
    return { valid: false, paperV: 0.85, rr, cr, br };
  }

  const mask = new Uint8Array(w * h);
  const classifyPixels = (paperV: number, blackCut: number, normAt: ((x: number, y: number) => number) | null): void => {
    for (let y = 0; y < h; y++) {
      for (let x = 0; x < w; x++) {
        const i = (y * w + x) * 4;
        const { h: hue, s, v } = rgbToHsv(data[i], data[i + 1], data[i + 2]);
        const vN = normAt ? v * normAt(x, y) : v;
        let m = 0;
        if (s > RED_SAT_MIN && (hue <= 22 || hue >= 335) && vN > 0.14) m = 1;
        else if (s > COOL_SAT_MIN && hue >= 85 && hue <= 255 && vN > 0.12) m = 2;
        else if ((s <= 0.32 && vN < blackCut) || (s <= PENCIL_SAT_MAX && vN < paperV * PENCIL_CUT_FRAC)) m = 3;
        mask[y * w + x] = m;
      }
    }
  };
  // Ignore isolated 1-pixel speckle: a candidate pixel counts only when at
  // least one 8-neighbour shares its class.
  const solidAt = (x: number, y: number, m: number): boolean => {
    for (let dy = -1; dy <= 1; dy++) {
      const yy = y + dy;
      if (yy < 0 || yy >= h) continue;
      for (let dx = -1; dx <= 1; dx++) {
        if (!dx && !dy) continue;
        const xx = x + dx;
        if (xx < 0 || xx >= w) continue;
        if (mask[yy * w + xx] === m) return true;
      }
    }
    return false;
  };

  // Tiny rasters: aggregate the whole image into one uniform cell profile.
  if (w < GRID || h < GRID) {
    const samples: number[] = [];
    for (let i = 0; i < w * h; i++) {
      samples.push(Math.max(data[i * 4], data[i * 4 + 1], data[i * 4 + 2]));
    }
    samples.sort((a, b) => a - b);
    const paperV = Math.max(0.35, samples[Math.min(samples.length - 1, Math.floor(samples.length * 0.85))] / 255);
    classifyPixels(paperV, paperV * 0.5, null);
    let red = 0;
    let cool = 0;
    let black = 0;
    const n = w * h;
    for (let y = 0; y < h; y++) {
      for (let x = 0; x < w; x++) {
        const m = mask[y * w + x];
        if (!m || !solidAt(x, y, m)) continue;
        if (m === 1) red++;
        else if (m === 2) cool++;
        else black++;
      }
    }
    rr.fill(red / n);
    cr.fill(cool / n);
    br.fill(black / n);
    return { valid: true, paperV, rr, cr, br };
  }

  const cw = w / GRID;
  const ch = h / GRID;
  let skip = Math.max(3, Math.floor(Math.min(cw, ch) * 0.22));
  if (Math.min(cw, ch) - 2 * skip < 1) skip = 0;
  const bx0 = new Int32Array(GRID * GRID);
  const bx1 = new Int32Array(GRID * GRID);
  const by0 = new Int32Array(GRID * GRID);
  const by1 = new Int32Array(GRID * GRID);
  const samples: number[] = [];
  for (let gy = 0; gy < GRID; gy++) {
    for (let gx = 0; gx < GRID; gx++) {
      const idx = gy * GRID + gx;
      let x0 = Math.max(0, Math.min(w - 1, Math.floor(gx * cw + skip)));
      let x1 = Math.max(0, Math.min(w, Math.floor((gx + 1) * cw - skip)));
      let y0 = Math.max(0, Math.min(h - 1, Math.floor(gy * ch + skip)));
      let y1 = Math.max(0, Math.min(h, Math.floor((gy + 1) * ch - skip)));
      if (x1 <= x0) x1 = Math.min(w, x0 + 1);
      if (y1 <= y0) y1 = Math.min(h, y0 + 1);
      bx0[idx] = x0;
      bx1[idx] = x1;
      by0[idx] = y0;
      by1[idx] = y1;
      // Paper luminance samples use the same (ceil-edged) interior as the
      // legacy classifier so clean cards keep an identical paperV.
      const sx0 = Math.max(0, Math.min(w - 1, Math.floor(gx * cw + skip)));
      const sx1 = Math.max(0, Math.min(w, Math.ceil((gx + 1) * cw - skip)));
      const sy0 = Math.max(0, Math.min(h - 1, Math.floor(gy * ch + skip)));
      const sy1 = Math.max(0, Math.min(h, Math.ceil((gy + 1) * ch - skip)));
      for (let y = sy0; y < sy1; y++) {
        for (let x = sx0; x < sx1; x++) {
          const i = (y * w + x) * 4;
          samples.push(Math.max(data[i], data[i + 1], data[i + 2]));
        }
      }
    }
  }
  let paperV = 0.85;
  if (samples.length) {
    samples.sort((a, b) => a - b);
    paperV = samples[Math.min(samples.length - 1, Math.floor(samples.length * 0.85))] / 255;
  }
  paperV = Math.max(0.35, paperV);

  const local = computeLocalPaperField(w, h, data, 0, w - 1, 0, h - 1, GRID, GRID);
  const shadow = local.active;
  const normFor = (x: number, y: number): number => {
    const gx = Math.min(GRID - 1, Math.max(0, Math.floor(x / cw)));
    const gy = Math.min(GRID - 1, Math.max(0, Math.floor(y / ch)));
    const lp = local.field[gy * GRID + gx];
    if (!Number.isFinite(lp) || lp <= 0.02) return 1;
    return Math.max(0.5, Math.min(4, paperV / lp));
  };
  classifyPixels(paperV, paperV * 0.5, shadow ? normFor : null);

  for (let gy = 0; gy < GRID; gy++) {
    for (let gx = 0; gx < GRID; gx++) {
      const idx = gy * GRID + gx;
      let red = 0;
      let cool = 0;
      let black = 0;
      let n = 0;
      for (let y = by0[idx]; y < by1[idx]; y++) {
        for (let x = bx0[idx]; x < bx1[idx]; x++) {
          n++;
          const m = mask[y * w + x];
          if (!m || !solidAt(x, y, m)) continue;
          if (m === 1) red++;
          else if (m === 2) cool++;
          else black++;
        }
      }
      rr[idx] = n ? red / n : 0;
      cr[idx] = n ? cool / n : 0;
      br[idx] = n ? black / n : 0;
    }
  }
  return { valid: true, paperV, rr, cr, br };
}

/** Classify a rectified square raster (normally 320x320 = 20px cells). */
export function classify(img: Raster): ClassifyResult {
  const stats = analyzeRaster(img);
  const { paperV, rr: redRatios, cr: coolRatios, br: blackRatios } = stats;

  const raw = new Uint8Array(GRID * GRID);
  const cellConfidence = new Uint8Array(GRID * GRID);
  const counts = { floor: 0, wall: 0, red: 0, cool: 0 };
  let confSum = 0;

  for (let idx = 0; idx < GRID * GRID; idx++) {
    const rr = redRatios[idx];
    const cr = coolRatios[idx];
    const br = blackRatios[idx];
    let cell = 0;
    let conf = 100;
    if (rr >= INK_RATIO_MIN || cr >= INK_RATIO_MIN) {
      if (rr >= cr && rr >= INK_RATIO_MIN) {
        cell = RED_MARK;
        conf = Math.min(100, Math.round((rr / (INK_RATIO_MIN * 2.2)) * 100));
      } else if (cr >= INK_RATIO_MIN) {
        cell = COOL_MARK;
        conf = Math.min(100, Math.round((cr / (INK_RATIO_MIN * 2.2)) * 100));
      }
    } else if (br >= WALL_RATIO_MIN) {
      cell = WALL;
      conf = Math.min(100, Math.round((br / (WALL_RATIO_MIN * 2.2)) * 100));
    } else {
      // Floor is clear only when every ink ratio sits well below threshold.
      const maxRatio = Math.max(rr / INK_RATIO_MIN, cr / INK_RATIO_MIN, br / WALL_RATIO_MIN);
      conf = maxRatio < 0.5 ? 100 : Math.round((1 - (maxRatio - 0.5) * 2) * 60);
    }
    raw[idx] = cell;
    cellConfidence[idx] = Math.max(0, Math.min(100, conf));
    confSum += cellConfidence[idx];
    if (cell === 0) counts.floor++;
    else if (cell === WALL) counts.wall++;
    else if (cell === RED_MARK) counts.red++;
    else counts.cool++;
  }
  return { raw, confidence: confSum / 256 / 100, cellConfidence, paperV, counts };
}

// ---------------------------------------------------------------------------
// Per-cell review (confidence 0..1 for UI colour-coding + tap-to-correct)
// ---------------------------------------------------------------------------

export interface CellReview {
  index: number;
  row: number;
  col: number;
  kind: 'machine' | 'cold' | 'wall' | 'floor';
  confidence: number;
  low: boolean;
}

/**
 * Review all 256 cells of a rectified raster against a 16x16 grid (row-major,
 * 0 = floor, 99 = wall, 1..40 = asset id, 254/253 = raw red/cool markers).
 * Confidence is a deterministic 0..1 score from the cell's HSV statistics:
 * strong saturated red/cool ink or dense dark/pencil ink scores high; ratios
 * near the classify thresholds or mixed signals score low (< 0.55 => `low`).
 * Never throws: unusable/blank rasters degrade to uniform floor entries.
 */
export function reviewCells(raster: Raster, grid: Grid16): CellReview[] {
  const stats = analyzeRaster(raster);
  const out: CellReview[] = new Array(GRID * GRID);
  for (let idx = 0; idx < GRID * GRID; idx++) {
    const row = Math.floor(idx / GRID);
    const col = idx % GRID;
    const g = grid && idx < grid.length ? grid[idx] : 0;
    if (!stats.valid) {
      out[idx] = { index: idx, row, col, kind: 'floor', confidence: 0, low: true };
      continue;
    }
    const rr = stats.rr[idx];
    const cr = stats.cr[idx];
    const br = stats.br[idx];
    let kind: CellReview['kind'];
    let conf: number;
    if (g === 0) {
      kind = 'floor';
      const maxRatio = Math.max(rr / INK_RATIO_MIN, cr / INK_RATIO_MIN, br / WALL_RATIO_MIN);
      conf = Math.max(0, Math.min(1, 1 - maxRatio));
    } else if (g === WALL) {
      kind = 'wall';
      const base = br / (WALL_RATIO_MIN * 2.2);
      const conflict = Math.max(rr / INK_RATIO_MIN, cr / INK_RATIO_MIN);
      conf = Math.max(0, Math.min(1, base * (conflict >= 1 ? 0.5 : 1)));
    } else if (g === RED_MARK) {
      kind = 'machine';
      const dominant = Math.max(0, rr - Math.max(cr, br * 0.5));
      conf = Math.max(0, Math.min(1, dominant / (INK_RATIO_MIN * 2.2)));
    } else if (g === COOL_MARK) {
      kind = 'cold';
      const dominant = Math.max(0, cr - Math.max(rr, br * 0.5));
      conf = Math.max(0, Math.min(1, dominant / (INK_RATIO_MIN * 2.2)));
    } else {
      kind = cr > rr ? 'cold' : 'machine';
      const dominant = kind === 'cold'
        ? Math.max(0, cr - Math.max(rr, br * 0.5))
        : Math.max(0, rr - Math.max(cr, br * 0.5));
      conf = Math.max(0, Math.min(1, dominant / (INK_RATIO_MIN * 2.2)));
    }
    conf = Math.round(conf * 1000) / 1000;
    out[idx] = { index: idx, row, col, kind, confidence: conf, low: conf < 0.55 };
  }
  return out;
}

/** Count cells flagged `low` by reviewCells(). */
export function lowConfidenceCount(reviews: CellReview[]): number {
  let n = 0;
  for (const r of reviews) if (r && r.low) n++;
  return n;
}

/**
 * Bilinear map of the center of cell (row, col) of a 16x16 grid onto a
 * normalized quad in TL, TR, BR, BL order. Returns normalized coordinates in
 * the same space as the quad (e.g. a full-image quad gives ~0.03 for cell 0,0
 * and ~0.97 for cell 15,15).
 */
export function cellCenterFromQuad(quad: Point[], row: number, col: number): Point {
  const r = Number.isFinite(row) ? Math.max(0, Math.min(GRID - 1, row)) : 0;
  const c = Number.isFinite(col) ? Math.max(0, Math.min(GRID - 1, col)) : 0;
  const u = (c + 0.5) / GRID;
  const v = (r + 0.5) / GRID;
  const fallback: Point[] = [
    { x: 0, y: 0 },
    { x: 1, y: 0 },
    { x: 1, y: 1 },
    { x: 0, y: 1 },
  ];
  const q = (i: number): Point => {
    const p = Array.isArray(quad) ? quad[i] : undefined;
    if (!p || !Number.isFinite(p.x) || !Number.isFinite(p.y)) return fallback[i];
    return p;
  };
  const tl = q(0);
  const tr = q(1);
  const br = q(2);
  const bl = q(3);
  const topX = tl.x + (tr.x - tl.x) * u;
  const topY = tl.y + (tr.y - tl.y) * u;
  const botX = bl.x + (br.x - bl.x) * u;
  const botY = bl.y + (br.y - bl.y) * u;
  return { x: topX + (botX - topX) * v, y: topY + (botY - topY) * v };
}

// ---------------------------------------------------------------------------
// Connected-component grouping, blob splitting, corridor guard
// ---------------------------------------------------------------------------

/** Split one connected blob into chunks of at most `chunkSize` cells (compact BFS growth). */
export function splitBlob(cells: number[], chunkSize = 4): number[][] {
  const chunks: number[][] = [];
  const remaining = new Set(cells);
  while (remaining.size) {
    let start = -1;
    for (const c of remaining) if (start < 0 || c < start) start = c;
    const chunk: number[] = [start];
    remaining.delete(start);
    if (chunkSize > 1) {
      const q: number[] = [start];
      for (let qi = 0; qi < q.length && chunk.length < chunkSize; qi++) {
        const cur = q[qi];
        const x = cur % GRID;
        const y = Math.floor(cur / GRID);
        const choices = [x > 0 ? cur - 1 : -1, x < GRID - 1 ? cur + 1 : -1, y > 0 ? cur - GRID : -1, y < GRID - 1 ? cur + GRID : -1];
        for (const nb of choices) {
          if (nb < 0 || !remaining.has(nb)) continue;
          remaining.delete(nb);
          chunk.push(nb);
          q.push(nb);
          if (chunk.length >= chunkSize) break;
        }
      }
    }
    chunks.push(chunk);
  }
  return chunks.sort((a, b) => Math.min(...a) - Math.min(...b));
}

export interface GroupResult {
  grid: Grid16;
  seeds: AssetSeed[];
  warnings: string[];
}

/**
 * Convert classified raw cells (RED_MARK / COOL_MARK) or manual marker grids
 * into asset IDs 1..40. Red components come first so bottlenecks take IDs early.
 * If the grid already contains IDs, those are re-seeded in place.
 */
export function groupCells(raw: Grid16): GroupResult {
  const out = new Uint8Array(raw);
  const seeds: AssetSeed[] = [];
  const warnings: string[] = [];
  let hasMarkers = false;
  let hasIds = false;
  for (let i = 0; i < out.length; i++) {
    if (out[i] === RED_MARK || out[i] === COOL_MARK) hasMarkers = true;
    else if (out[i] >= 1 && out[i] <= MAX_ASSETS) hasIds = true;
  }

  const pushSeed = (cells: number[], kind: AssetKind) => {
    if (!cells.length) return;
    if (seeds.length >= MAX_ASSETS) {
      for (const c of cells) out[c] = 0;
      return;
    }
    const id = seeds.length + 1;
    let sx = 0;
    let sy = 0;
    for (const c of cells) {
      out[c] = id;
      sx += c % GRID;
      sy += Math.floor(c / GRID);
    }
    seeds.push({ id, kind, cells: [...cells].sort((a, b) => a - b), cx: sx / cells.length, cy: sy / cells.length });
  };

  if (hasMarkers) {
    // Clear any stray IDs; classification marks are authoritative.
    for (let i = 0; i < out.length; i++) if (out[i] !== WALL && out[i] !== 0) out[i] = out[i] === RED_MARK || out[i] === COOL_MARK ? out[i] : 0;
    for (const mark of [RED_MARK, COOL_MARK] as const) {
      const comps = components4(out, (v) => v === mark);
      comps.sort((a, b) => Math.min(...a) - Math.min(...b));
      for (const comp of comps) {
        // Blobs up to 4 cells are one asset; bigger blobs are cut into compact 4-cell machines.
        const chunks = comp.length <= 4 ? [comp] : splitBlob(comp, 4);
        for (const chunk of chunks) pushSeed(chunk, mark === RED_MARK ? 'red' : 'cool');
      }
    }
    if (seeds.length >= MAX_ASSETS) warnings.push(`Asset cap reached (${MAX_ASSETS}); extra shapes were cleared to floor.`);
  } else if (hasIds) {
    // Group existing numeric IDs.
    const kind: AssetKind = 'manual';
    const cellsById = new Map<number, number[]>();
    for (let i = 0; i < out.length; i++) {
      const v = out[i];
      if (v >= 1 && v <= MAX_ASSETS) {
        if (!cellsById.has(v)) cellsById.set(v, []);
        cellsById.get(v)!.push(i);
      }
    }
    for (const id of [...cellsById.keys()].sort((a, b) => a - b)) {
      const cells = cellsById.get(id)!;
      let sx = 0;
      let sy = 0;
      for (const c of cells) {
        sx += c % GRID;
        sy += Math.floor(c / GRID);
      }
      seeds.push({ id, kind, cells, cx: sx / cells.length, cy: sy / cells.length });
    }
  }
  return { grid: out, seeds, warnings };
}

/** 4-connected BFS over walkable (0) cells. Returns components sorted largest first. */
export function walkableComponents(grid: Grid16): number[][] {
  const comps = components4(grid, (v) => v === 0);
  comps.sort((a, b) => b.length - a.length);
  return comps;
}

/**
 * Corridor guard: if floor pockets are disconnected, carve through non-border
 * 99 walls until a single walkable graph exists. Never touches assets or borders.
 */
export function ensureWalkableConnected(input: Grid16): { grid: Grid16; warnings: string[] } {
  const grid = new Uint8Array(input);
  const warnings: string[] = [];
  let comps = walkableComponents(grid);
  if (comps.length === 0) {
    // All walls or assets: carve a tiny central aisle so the twin is still walkable.
    const c = GRID / 2;
    for (const [dx, dy] of [[0, 0], [1, 0], [0, 1], [1, 1]] as const) {
      grid[(c - 1 + dy) * GRID + (c - 1 + dx)] = 0;
    }
    warnings.push('No walkable floor detected; carved a central 2x2 aisle.');
    return { grid, warnings };
  }
  let guard = 0;
  while (comps.length > 1 && guard++ < 32) {
    const [main, ...rest] = comps;
    const isMain = new Uint8Array(GRID * GRID);
    for (const c of main) isMain[c] = 1;
    let connected = false;
    for (const comp of rest) {
      // BFS through 0 and 99 cells from this pocket toward the main component.
      // parent[c] === -1 means unvisited; pocket cells point to themselves.
      const parent = new Int32Array(GRID * GRID).fill(-1);
      const q: number[] = [];
      for (const c of comp) {
        parent[c] = c;
        q.push(c);
      }
      let found = -1;
      for (let qi = 0; qi < q.length && found < 0; qi++) {
        const cur = q[qi];
        const x = cur % GRID;
        const y = Math.floor(cur / GRID);
        const nbrs = [x > 0 ? cur - 1 : -1, x < GRID - 1 ? cur + 1 : -1, y > 0 ? cur - GRID : -1, y < GRID - 1 ? cur + GRID : -1];
        for (const nb of nbrs) {
          if (nb < 0 || parent[nb] !== -1) continue;
          if (isMain[nb]) {
            found = cur;
            break;
          }
          if (grid[nb] === 0 || grid[nb] === WALL) {
            parent[nb] = cur;
            q.push(nb);
          }
        }
      }
      if (found >= 0 && found !== parent[found]) {
        // Walk back to the pocket, carving 99 walls into floor along the way.
        let cur = found;
        while (parent[cur] !== cur) {
          if (grid[cur] === WALL) grid[cur] = 0;
          cur = parent[cur];
        }
        connected = true;
      }
    }
    comps = walkableComponents(grid);
    if (!connected) break;
  }
  if (comps.length > 1) warnings.push('Some floor pockets are still isolated by equipment.');
  return { grid, warnings };
}

// ---------------------------------------------------------------------------
// map18 conversion
// ---------------------------------------------------------------------------

/** 18x18 matrix with a locked border of 99 and the 16x16 grid inside. */
export function gridToMap18(grid: Grid16): number[][] {
  const m: number[][] = [];
  for (let y = 0; y < MAP; y++) {
    const row: number[] = new Array(MAP).fill(WALL);
    for (let x = 0; x < MAP; x++) {
      if (x >= 1 && x <= GRID && y >= 1 && y <= GRID) {
        row[x] = grid[(y - 1) * GRID + (x - 1)];
      }
    }
    m.push(row);
  }
  return m;
}

export function map18ToGrid(map18: number[][]): Grid16 {
  const grid = new Uint8Array(GRID * GRID);
  for (let gy = 0; gy < GRID; gy++) {
    for (let gx = 0; gx < GRID; gx++) {
      grid[gy * GRID + gx] = map18[gy + 1]?.[gx + 1] ?? 0;
    }
  }
  return grid;
}

export function rasterToCanvas(raster: Raster, canvas: HTMLCanvasElement): void {
  canvas.width = raster.width;
  canvas.height = raster.height;
  const ctx = canvas.getContext('2d');
  if (!ctx) return;
  const img = new ImageData(new Uint8ClampedArray(raster.data), raster.width, raster.height);
  ctx.putImageData(img, 0, 0);
}

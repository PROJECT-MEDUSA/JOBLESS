import { losClear } from './dda';
import { GRID, MAP, WALL, clamp, type Asset, type Grid16, type RailPoint } from './types';

export interface Vec {
  x: number;
  y: number;
}

export interface RailResult {
  rail: RailPoint[];
  waypoints: Vec[];
  controlPoints: Vec[];
  triage: Map<number, number>; // asset id -> 0..100 Path_T
  warnings: string[];
}

const encode = (x: number, y: number): number => y * MAP + x;
const decode = (c: number): [number, number] => [c % MAP, Math.floor(c / MAP)];

export function wrapPi(a: number): number {
  let r = a;
  while (r > Math.PI) r -= Math.PI * 2;
  while (r < -Math.PI) r += Math.PI * 2;
  return r;
}

/** Map a 0..100 Path_T value to a 0..99 rail step index. */
export function stepFromT(t: number): number {
  return Math.min(99, Math.max(0, Math.round((clamp(t, 0, 100) / 100) * 99)));
}

/** Multi-source BFS wall-clearance transform on the 18x18 map. */
export function clearanceField(map: number[][]): number[][] {
  const dist: number[][] = Array.from({ length: MAP }, () => new Array<number>(MAP).fill(1e9));
  const q: number[] = [];
  for (let y = 0; y < MAP; y++) {
    for (let x = 0; x < MAP; x++) {
      if (map[y][x] !== 0) {
        dist[y][x] = 0;
        q.push(encode(x, y));
      }
    }
  }
  for (let qi = 0; qi < q.length; qi++) {
    const [x, y] = decode(q[qi]);
    const d = dist[y][x];
    const nbrs: Array<[number, number]> = [
      [x + 1, y],
      [x - 1, y],
      [x, y + 1],
      [x, y - 1],
    ];
    for (const [nx, ny] of nbrs) {
      if (nx < 0 || nx >= MAP || ny < 0 || ny >= MAP) continue;
      if (dist[ny][nx] > d + 1) {
        dist[ny][nx] = d + 1;
        q.push(encode(nx, ny));
      }
    }
  }
  return dist;
}

/** Largest 4-connected walkable (tile 0) component, as encoded cells. */
export function largestWalkableComponent(map: number[][]): Set<number> {
  const seen = new Uint8Array(MAP * MAP);
  let best: number[] = [];
  for (let y = 0; y < MAP; y++) {
    for (let x = 0; x < MAP; x++) {
      if (seen[encode(x, y)] || map[y][x] !== 0) continue;
      const q = [encode(x, y)];
      seen[q[0]] = 1;
      for (let qi = 0; qi < q.length; qi++) {
        const [cx, cy] = decode(q[qi]);
        const nbrs: Array<[number, number]> = [
          [cx + 1, cy],
          [cx - 1, cy],
          [cx, cy + 1],
          [cx, cy - 1],
        ];
        for (const [nx, ny] of nbrs) {
          if (nx < 0 || nx >= MAP || ny < 0 || ny >= MAP) continue;
          const nc = encode(nx, ny);
          if (!seen[nc] && map[ny][nx] === 0) {
            seen[nc] = 1;
            q.push(nc);
          }
        }
      }
      if (q.length > best.length) best = q;
    }
  }
  return new Set(best);
}

/** Distance from a point to the nearest non-zero tile square (0 if inside one). */
export function clearanceAt(map: number[][], x: number, y: number): number {
  if (x < 0 || y < 0 || x > MAP || y > MAP) return 0;
  const cx = Math.floor(x);
  const cy = Math.floor(y);
  let best = 1e9;
  for (let gy = cy - 2; gy <= cy + 2; gy++) {
    for (let gx = cx - 2; gx <= cx + 2; gx++) {
      const solid = gy < 0 || gy >= MAP || gx < 0 || gx >= MAP || map[gy][gx] !== 0;
      if (!solid) continue;
      const dx = Math.max(gx - x, 0, x - (gx + 1));
      const dy = Math.max(gy - y, 0, y - (gy + 1));
      const d = Math.hypot(dx, dy);
      if (d < best) best = d;
    }
  }
  return best;
}

/** True when the whole segment stays at least `radius` away from every solid tile. */
export function lineClear(map: number[][], a: Vec, b: Vec, radius = 0.35): boolean {
  const dist = Math.hypot(b.x - a.x, b.y - a.y);
  // Coarse pass first: most shortcuts through walls fail on a handful of samples.
  const coarse = Math.max(1, Math.ceil(dist / 0.25));
  for (let i = 0; i <= coarse; i++) {
    const t = i / coarse;
    if (clearanceAt(map, a.x + (b.x - a.x) * t, a.y + (b.y - a.y) * t) < radius - 1e-9) return false;
  }
  const fine = Math.max(1, Math.ceil(dist / 0.06));
  for (let i = 0; i <= fine; i++) {
    const t = i / fine;
    if (clearanceAt(map, a.x + (b.x - a.x) * t, a.y + (b.y - a.y) * t) < radius - 1e-9) return false;
  }
  return true;
}

/** Clearance-weighted A* between two encoded walkable cells (lazy binary heap, a few hundred cells). */
export function astar(map: number[][], dist: number[][], startCell: number, goalCell: number): number[] {
  if (startCell === goalCell) return [startCell];
  const n = MAP * MAP;
  const gScore = new Float64Array(n).fill(Infinity);
  const came = new Int32Array(n).fill(-1);
  const closed = new Uint8Array(n);
  const heapF: number[] = [];
  const heapC: number[] = [];
  const push = (c: number, f: number): void => {
    heapC.push(c);
    heapF.push(f);
    let i = heapC.length - 1;
    while (i > 0) {
      const parent = (i - 1) >> 1;
      if (heapF[parent] <= heapF[i]) break;
      [heapF[parent], heapF[i]] = [heapF[i], heapF[parent]];
      [heapC[parent], heapC[i]] = [heapC[i], heapC[parent]];
      i = parent;
    }
  };
  const pop = (): number => {
    const top = heapC[0];
    const lastC = heapC.pop()!;
    const lastF = heapF.pop()!;
    if (heapC.length) {
      heapC[0] = lastC;
      heapF[0] = lastF;
      let i = 0;
      const len = heapC.length;
      for (;;) {
        const l = i * 2 + 1;
        const r = l + 1;
        let m = i;
        if (l < len && heapF[l] < heapF[m]) m = l;
        if (r < len && heapF[r] < heapF[m]) m = r;
        if (m === i) break;
        [heapF[m], heapF[i]] = [heapF[i], heapF[m]];
        [heapC[m], heapC[i]] = [heapC[i], heapC[m]];
        i = m;
      }
    }
    return top;
  };
  const [gx, gy] = decode(goalCell);
  const goalX = gx + 0.5;
  const goalY = gy + 0.5;
  const heuristic = (c: number): number => {
    const x = c % MAP;
    const y = (c / MAP) | 0;
    return Math.hypot(x + 0.5 - goalX, y + 0.5 - goalY);
  };
  gScore[startCell] = 0;
  push(startCell, heuristic(startCell));

  while (heapC.length) {
    const cur = pop();
    if (closed[cur]) continue;
    if (cur === goalCell) {
      const path: number[] = [];
      let c = cur;
      while (c !== -1) {
        path.push(c);
        c = came[c];
      }
      return path.reverse();
    }
    closed[cur] = 1;
    const cx = cur % MAP;
    const cy = (cur / MAP) | 0;
    for (let dy = -1; dy <= 1; dy++) {
      for (let dx = -1; dx <= 1; dx++) {
        if (!dx && !dy) continue;
        const nx = cx + dx;
        const ny = cy + dy;
        if (nx < 1 || nx >= MAP - 1 || ny < 1 || ny >= MAP - 1) continue;
        if (map[ny][nx] !== 0) continue;
        if (dx && dy && (map[cy][nx] !== 0 || map[ny][cx] !== 0)) continue; // no corner cutting
        const nc = ny * MAP + nx;
        if (closed[nc]) continue;
        const base = dx && dy ? Math.SQRT2 : 1;
        const stepCost = base * (1.0 + 3.0 / Math.max(1, dist[ny][nx]));
        const tentative = gScore[cur] + stepCost;
        if (tentative < gScore[nc] - 1e-9) {
          gScore[nc] = tentative;
          came[nc] = cur;
          push(nc, tentative + heuristic(nc));
        }
      }
    }
  }
  return [];
}

function assetCentroids(grid: Grid16): Map<number, Vec> {
  const sums = new Map<number, { x: number; y: number; n: number }>();
  for (let gy = 0; gy < GRID; gy++) {
    for (let gx = 0; gx < GRID; gx++) {
      const v = grid[gy * GRID + gx];
      if (v < 1 || v > 40) continue;
      const s = sums.get(v) ?? { x: 0, y: 0, n: 0 };
      // grid cell (gx,gy) maps to map18 cell (gx+1,gy+1); a cell's center is (gx+1.5, gy+1.5).
      s.x += gx + 0.5;
      s.y += gy + 0.5;
      s.n++;
      sums.set(v, s);
    }
  }
  const out = new Map<number, Vec>();
  for (const [id, s] of sums) out.set(id, { x: s.x / s.n + 1, y: s.y / s.n + 1 });
  return out;
}

interface WalkCell {
  code: number;
  x: number;
  y: number;
}

function vantageForAsset(
  map: number[][],
  dist: number[][],
  W: WalkCell[],
  centroid: Vec,
): { cell: number; focal: boolean } {
  let best = -Infinity;
  let bestCell = -1;
  for (const wc of W) {
    const d = Math.hypot(wc.x - centroid.x, wc.y - centroid.y);
    if (d < 1.2 || d > 4.0) continue;
    if (!losClear(map, wc.x, wc.y, centroid.x, centroid.y)) continue;
    const score = 2.0 * dist[wc.y | 0][wc.x | 0] - Math.abs(d - 2.2);
    if (score > best) {
      best = score;
      bestCell = wc.code;
    }
  }
  if (bestCell >= 0) return { cell: bestCell, focal: true };
  // Fallback: nearest walkable cell to the asset even if LOS is blocked.
  let nearest = -1;
  let nd = Infinity;
  for (const wc of W) {
    const d = Math.hypot(wc.x - centroid.x, wc.y - centroid.y);
    if (d < nd) {
      nd = d;
      nearest = wc.code;
    }
  }
  return { cell: nearest, focal: false };
}

function twoOpt(order: number[], pos: (c: number) => Vec): number[] {
  const better = [...order];
  let improved = true;
  let guard = 0;
  const d = (a: number, b: number): number => {
    const pa = pos(a);
    const pb = pos(b);
    return Math.hypot(pa.x - pb.x, pa.y - pb.y);
  };
  while (improved && guard++ < 100) {
    improved = false;
    for (let i = 1; i < better.length - 1; i++) {
      for (let k = i + 1; k < better.length - 1; k++) {
        const a = better[i - 1];
        const b = better[i];
        const c = better[k];
        const e = better[k + 1];
        if (d(a, c) + d(b, e) + 1e-9 < d(a, b) + d(c, e)) {
          let lo = i;
          let hi = k;
          while (lo < hi) {
            [better[lo], better[hi]] = [better[hi], better[lo]];
            lo++;
            hi--;
          }
          improved = true;
        }
      }
    }
  }
  return better;
}

function stringPull(map: number[][], pts: Vec[], radius: number): Vec[] {
  // Visibility-string simplification over the decimated A* path.
  // Every candidate shortcut is bounded (<= 32 cells) and every segment is checked
  // with clearanceAt, so this stays linear-ish even on long winding paths.
  if (pts.length <= 2) return pts;
  const n = pts.length;
  const out: Vec[] = [pts[0]];
  let i = 0;
  while (i < n - 1) {
    const maxJ = Math.min(n - 1, i + 32);
    let pick = i + 1;
    for (let j = maxJ; j > i + 1; j--) {
      if (lineClear(map, pts[i], pts[j], radius)) {
        pick = j;
        break;
      }
    }
    out.push(pts[pick]);
    i = pick;
  }
  return out;
}

function centripetalCatmullRom(pts: Vec[], samplesPerSeg = 10): Vec[] {
  const n = pts.length;
  if (n === 0) return [];
  if (n === 1) return [pts[0]];
  const out: Vec[] = [];
  const tj = (ti: number, a: Vec, b: Vec): number => ti + Math.pow(Math.max(1e-4, Math.hypot(b.x - a.x, b.y - a.y)), 0.5);
  for (let i = 0; i < n - 1; i++) {
    const p0 = i > 0 ? pts[i - 1] : pts[i];
    const p1 = pts[i];
    const p2 = pts[i + 1];
    const p3 = i + 2 < n ? pts[i + 2] : pts[i + 1];
    if (Math.hypot(p2.x - p1.x, p2.y - p1.y) < 1e-7) continue;
    const t0 = 0;
    const t1 = tj(t0, p0, p1);
    const t2 = tj(t1, p1, p2);
    const t3 = tj(t2, p2, p3);
    const last = i === n - 2 ? samplesPerSeg : samplesPerSeg - 1;
    for (let s = 0; s <= last; s++) {
      const t = t1 + ((t2 - t1) * s) / samplesPerSeg;
      const lerp = (a: Vec, b: Vec, ta: number, tb: number): Vec => {
        const denom = tb - ta || 1e-9;
        return { x: ((tb - t) / denom) * a.x + ((t - ta) / denom) * b.x, y: ((tb - t) / denom) * a.y + ((t - ta) / denom) * b.y };
      };
      const A1 = lerp(p0, p1, t0, t1);
      const A2 = lerp(p1, p2, t1, t2);
      const A3 = lerp(p2, p3, t2, t3);
      const B1 = lerp(A1, A2, t0, t2);
      const B2 = lerp(A2, A3, t1, t3);
      const C = lerp(B1, B2, t1, t2);
      out.push(C);
    }
  }
  return out.length ? out : [pts[0]];
}

function resampleUniform(pts: Vec[], count: number): Vec[] {
  if (!pts.length) return [];
  if (pts.length === 1) return new Array(count).fill(0).map(() => ({ ...pts[0] }));
  const cum = [0];
  for (let i = 1; i < pts.length; i++) {
    cum.push(cum[i - 1] + Math.hypot(pts[i].x - pts[i - 1].x, pts[i].y - pts[i - 1].y));
  }
  const total = cum[cum.length - 1];
  if (total < 1e-7) return new Array(count).fill(0).map(() => ({ ...pts[0] }));
  const out: Vec[] = [];
  let seg = 0;
  for (let i = 0; i < count; i++) {
    const s = (total * i) / (count - 1);
    while (seg < pts.length - 2 && cum[seg + 1] < s) seg++;
    const span = cum[seg + 1] - cum[seg] || 1e-9;
    const t = clamp((s - cum[seg]) / span, 0, 1);
    out.push({ x: pts[seg].x + (pts[seg + 1].x - pts[seg].x) * t, y: pts[seg].y + (pts[seg + 1].y - pts[seg].y) * t });
  }
  return out;
}

function pushOutOfSolid(map: number[][], p: Vec, radius: number): void {
  for (let pass = 0; pass < 2; pass++) {
    const cx = Math.floor(p.x);
    const cy = Math.floor(p.y);
    for (let gy = cy - 1; gy <= cy + 1; gy++) {
      for (let gx = cx - 1; gx <= cx + 1; gx++) {
        const solid = gy < 0 || gy >= MAP || gx < 0 || gx >= MAP || map[gy][gx] !== 0;
        if (!solid) continue;
        const qx = clamp(p.x, gx, gx + 1);
        const qy = clamp(p.y, gy, gy + 1);
        let dx = p.x - qx;
        let dy = p.y - qy;
        const d = Math.hypot(dx, dy);
        if (d < 1e-9) {
          const dl = p.x - gx;
          const dr = gx + 1 - p.x;
          const dt = p.y - gy;
          const db = gy + 1 - p.y;
          const m = Math.min(dl, dr, dt, db);
          if (m === dl) p.x = gx - radius;
          else if (m === dr) p.x = gx + 1 + radius;
          else if (m === dt) p.y = gy - radius;
          else p.y = gy + 1 + radius;
        } else if (d < radius) {
          dx /= d;
          dy /= d;
          p.x += dx * (radius - d);
          p.y += dy * (radius - d);
        }
      }
    }
  }
}

function projectToAlloc(map: number[][], p: Vec, radius: number): void {
  pushOutOfSolid(map, p, radius);
  p.x = clamp(p.x, 1 + radius + 1e-4, 17 - radius - 1e-4);
  p.y = clamp(p.y, 1 + radius + 1e-4, 17 - radius - 1e-4);
}

function snapToOpen(map: number[][], walkCells: WalkCell[], p: Vec, radius: number): void {
  const cx = Math.min(MAP - 1, Math.max(0, Math.floor(p.x)));
  const cy = Math.min(MAP - 1, Math.max(0, Math.floor(p.y)));
  if (map[cy][cx] === 0 && clearanceAt(map, p.x, p.y) >= radius - 0.001) return;
  let best: WalkCell | null = null;
  let bd = Infinity;
  for (const wc of walkCells) {
    const d = Math.hypot(wc.x - p.x, wc.y - p.y);
    if (d < bd) {
      bd = d;
      best = wc;
    }
  }
  if (best) {
    p.x = best.x;
    p.y = best.y;
  }
}

export interface TriageResult {
  triage: Map<number, number>; // asset id -> Path_T (0..100)
}

export function computeTriage(grid: Grid16, map: number[][], rail: RailPoint[]): Map<number, number> {
  const centroids = assetCentroids(grid);
  const triage = new Map<number, number>();
  for (const [id, c] of centroids) {
    let bestCost = Infinity;
    let bestIdx = 0;
    for (let i = 0; i < rail.length; i++) {
      const r = rail[i];
      const dx = c.x - r.x;
      const dy = c.y - r.y;
      const di = Math.hypot(dx, dy);
      const los = losClear(map, r.x, r.y, c.x, c.y);
      const lookYaw = Math.atan2(dy, dx);
      const cost = (los ? 0 : 100) + Math.abs(di - 2.0) + 0.8 * Math.abs(wrapPi(lookYaw - r.yaw));
      if (cost < bestCost - 1e-9) {
        bestCost = cost;
        bestIdx = i;
      }
    }
    triage.set(id, Math.round((bestIdx / 99) * 100));
  }
  return triage;
}

/**
 * Build a 100-step collision-free camera rail (>= 0.35 clearance) on the 18x18 map.
 * If there are no assets, a short scenic loop is generated so the rail is always 100 steps.
 */
export function buildRail(grid: Grid16, assets: Asset[] = []): RailResult {
  const warnings: string[] = [];
  const map: number[][] = Array.from({ length: MAP }, (_, y) =>
    Array.from({ length: MAP }, (_, x) => (x >= 1 && x <= GRID && y >= 1 && y <= GRID ? grid[(y - 1) * GRID + (x - 1)] : WALL)),
  );
  const dist = clearanceField(map);
  let W = largestWalkableComponent(map);
  if (!W.size) {
    warnings.push('No walkable cells — rail fallback used.');
    const fallback: RailPoint[] = new Array(100).fill(0).map((_, i) => ({ x: 8.5, y: 8.5, yaw: (i / 99) * Math.PI * 2 }));
    return { rail: fallback, waypoints: [{ x: 8.5, y: 8.5 }], controlPoints: [{ x: 8.5, y: 8.5 }], triage: new Map(), warnings };
  }

  const centroids = assetCentroids(grid);
  const walkCells: WalkCell[] = [...W].map((c) => {
    const [x, y] = decode(c);
    return { code: c, x: x + 0.5, y: y + 0.5 };
  });
  // Start cell anchored near (1.5, 15.5) — bottom-left of the 16x16 floor.
  let startCell = -1;
  let startDist = Infinity;
  for (const wc of walkCells) {
    const d = Math.hypot(wc.x - 1.5, wc.y - 15.5);
    if (d < startDist) {
      startDist = d;
      startCell = wc.code;
    }
  }
  const startPos = (c: number): Vec => {
    const [x, y] = decode(c);
    return { x: x + 0.5, y: y + 0.5 };
  };

  // Top 8 riskiest assets (fallback to highest load*scrap*heat when risk not derived).
  const ranked = [...assets]
    .filter((a) => centroids.has(a.id))
    .sort((a, b) => (b.risk || b.load) - (a.risk || a.load) || a.id - b.id)
    .slice(0, 8);
  const waypointSet = new Set<number>([startCell]);
  for (const a of ranked) {
    const c = centroids.get(a.id)!;
    const { cell, focal } = vantageForAsset(map, dist, walkCells, c);
    if (cell >= 0) {
      waypointSet.add(cell);
      if (!focal) warnings.push(`No clear line of sight to asset ${a.id}; used nearest vantage.`);
    }
  }
  // Always give the rail at least 4 waypoints so a small map still produces a proper tour.
  const allW = walkCells;
  while (waypointSet.size < Math.min(4, allW.length)) {
    let farCell = -1;
    let farD = -1;
    for (const wc of allW) {
      if (waypointSet.has(wc.code)) continue;
      let minD = Infinity;
      for (const w of waypointSet) {
        const [wx, wy] = decode(w);
        minD = Math.min(minD, Math.hypot(wc.x - (wx + 0.5), wc.y - (wy + 0.5)));
      }
      if (minD > farD) {
        farD = minD;
        farCell = wc.code;
      }
    }
    if (farCell < 0) break;
    waypointSet.add(farCell);
  }

  let order = [...waypointSet];
  // Nearest-neighbour ordering from the start.
  const nn: number[] = [startCell];
  const left = new Set(order.filter((c) => c !== startCell));
  while (left.size) {
    let best = -1;
    let bd = Infinity;
    const cur = startPos(nn[nn.length - 1]);
    for (const c of left) {
      const p = startPos(c);
      const d = Math.hypot(p.x - cur.x, p.y - cur.y);
      if (d < bd) {
        bd = d;
        best = c;
      }
    }
    nn.push(best);
    left.delete(best);
  }
  order = twoOpt(nn, startPos);

  // A* between consecutive waypoints.
  const rawCells: number[] = [];
  for (let i = 0; i < order.length - 1; i++) {
    const seg = astar(map, dist, order[i], order[i + 1]);
    if (!seg.length) {
      warnings.push('A* could not connect two waypoints; skipped segment.');
      continue;
    }
    if (rawCells.length) seg.shift();
    rawCells.push(...seg);
  }
  if (!rawCells.length) rawCells.push(startCell);
  const rawPts: Vec[] = rawCells.map(startPos);
  // Decimate the cell centers (keep every 2nd interior point) before string pulling so the
  // visibility graph stays tiny even on long winding paths.
  const decimated: Vec[] = [];
  for (let i = 0; i < rawPts.length; i++) {
    if (i === 0 || i === rawPts.length - 1 || i % 2 === 0) decimated.push(rawPts[i]);
  }
  // Pull the string with a wider berth than the hard minimum so the camera
  // keeps a comfortable distance from machines in open rooms; tight 1-cell
  // corridors simply keep their cell-centre line (clearance 0.5).
  const pulled = stringPull(map, decimated, 0.6);
  const curved = centripetalCatmullRom(pulled, 10);
  const sampled = resampleUniform(curved, 100);
  for (const p of sampled) projectToAlloc(map, p, 0.35);
  for (const p of sampled) snapToOpen(map, walkCells, p, 0.35);

  // Base yaw: travel tangent, 35% blend toward a visible nearby asset centroid.
  const assetList = [...centroids.values()];
  const yaws: number[] = [];
  for (let i = 0; i < sampled.length; i++) {
    const prev = sampled[Math.max(0, i - 1)];
    const next = sampled[Math.min(sampled.length - 1, i + 1)];
    let yaw = Math.atan2(next.y - prev.y, next.x - prev.x);
    if (!Number.isFinite(yaw)) yaw = 0;
    let near: Vec | null = null;
    let nd = 4.0;
    for (const c of assetList) {
      const d = Math.hypot(c.x - sampled[i].x, c.y - sampled[i].y);
      if (d <= nd && losClear(map, sampled[i].x, sampled[i].y, c.x, c.y)) {
        nd = d;
        near = c;
      }
    }
    if (near) {
      const want = Math.atan2(near.y - sampled[i].y, near.x - sampled[i].x);
      yaw += 0.35 * wrapPi(want - yaw);
    }
    yaws.push(yaw);
  }
  // Circular 9-tap Gaussian on (cos, sin); clamped edges. Keeps the walk smooth on tight rails.
  const kernel = [1, 2, 4, 6, 8, 6, 4, 2, 1];
  const smoothed: number[] = [];
  for (let i = 0; i < yaws.length; i++) {
    let sx = 0;
    let sy = 0;
    let sw = 0;
    for (let k = -4; k <= 4; k++) {
      const j = clamp(i + k, 0, yaws.length - 1);
      const w = kernel[k + 4];
      sx += Math.cos(yaws[j]) * w;
      sy += Math.sin(yaws[j]) * w;
      sw += w;
    }
    smoothed.push(Math.atan2(sy / sw, sx / sw));
  }

  const rail: RailPoint[] = sampled.map((p, i) => ({ x: p.x, y: p.y, yaw: smoothed[i] }));
  const triage = computeTriage(grid, map, rail);
  return {
    rail,
    waypoints: order.map(startPos),
    controlPoints: pulled,
    triage,
    warnings,
  };
}

/** Nearest rail step for a 0..100 Path_T value. */
export function railAtT(rail: RailPoint[], t: number): RailPoint {
  return rail[stepFromT(t)] ?? rail[0];
}

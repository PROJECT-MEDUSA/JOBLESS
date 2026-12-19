import {
  GRID,
  MAX_ASSETS,
  WALL,
  defaultAssetForSeed,
  playbookFor,
  type Asset,
  type AssetKind,
  type AssetSeed,
  type Grid16,
} from './types';

export type PaintTool = 'floor' | 'wall' | 'red' | 'cool';

export interface PaintResult {
  grid: Grid16;
  activeId: number | null;
  created: boolean;
  /** Kind of the asset that was painted (null for floor/wall tools). */
  kind: AssetKind | null;
}

/** Cells belonging to an asset id. */
export function cellsOfAsset(grid: Grid16, id: number): number[] {
  const cells: number[] = [];
  for (let i = 0; i < grid.length; i++) if (grid[i] === id) cells.push(i);
  return cells;
}

function seedFromCells(id: number, cells: number[], kind: 'red' | 'cool' | 'manual'): AssetSeed {
  let sx = 0;
  let sy = 0;
  for (const c of cells) {
    sx += c % GRID;
    sy += Math.floor(c / GRID);
  }
  return { id, kind, cells, cx: sx / cells.length, cy: sy / cells.length };
}

function nextFreeId(grid: Grid16, assets: Asset[]): number | null {
  const used = new Set<number>();
  for (const v of grid) if (v >= 1 && v <= MAX_ASSETS) used.add(v);
  for (const a of assets) used.add(a.id);
  for (let id = 1; id <= MAX_ASSETS; id++) if (!used.has(id)) return id;
  return null;
}

/**
 * Apply one paint action at cell (x,y).
 * The caller keeps `activeId` between drag events; clicks on an existing
 * machine adopt its id so dragging extends that machine.
 */
export function paintCell(
  input: Grid16,
  x: number,
  y: number,
  tool: PaintTool,
  activeId: number | null,
  assets: Asset[],
): PaintResult {
  if (x < 0 || x >= GRID || y < 0 || y >= GRID) return { grid: input, activeId, created: false, kind: null };
  const grid = new Uint8Array(input);
  const idx = y * GRID + x;
  const cur = grid[idx];
  const curAsset = cur >= 1 && cur <= MAX_ASSETS ? assets.find((a) => a.id === cur) : undefined;

  if (tool === 'floor') {
    if (cur !== WALL && cur >= 1 && cur <= MAX_ASSETS) grid[idx] = 0;
    else if (cur === WALL) grid[idx] = 0;
    return { grid, activeId, created: false, kind: cur >= 1 && cur <= MAX_ASSETS ? (curAsset ? curAsset.kind : null) : null };
  }
  if (tool === 'wall') {
    grid[idx] = WALL;
    return { grid, activeId, created: false, kind: null };
  }

  // Asset tool (red / cool)
  if (cur >= 1 && cur <= MAX_ASSETS) {
    if (curAsset) {
      if (curAsset.kind === tool || curAsset.kind === 'manual') {
        return { grid, activeId: cur, created: false, kind: curAsset.kind };
      }
      // Cell belongs to an asset of the other class: create/extend a new asset over it.
      if (activeId !== null) {
        const active = assets.find((a) => a.id === activeId);
        if (active && active.kind === tool) {
          grid[idx] = activeId;
          return { grid, activeId, created: false, kind: active.kind };
        }
      }
    }
  }

  let id = activeId;
  const active = id !== null ? assets.find((a) => a.id === id) : undefined;
  let created = false;
  if (!active || active.kind !== tool) {
    const next = nextFreeId(grid, assets);
    if (next === null) return { grid: input, activeId, created: false, kind: null };
    id = next;
    created = true;
  }
  grid[idx] = id!;
  return { grid, activeId: id, created, kind: id !== null ? tool : null };
}

/** Drop assets with no cells, create defaults for new IDs, keep existing stats. */
export function reconcileAssets(grid: Grid16, assets: Asset[], kindHints: Record<number, AssetKind> = {}): Asset[] {
  const byId = new Map(assets.map((a) => [a.id, a]));
  const cellsById = new Map<number, number[]>();
  for (let i = 0; i < grid.length; i++) {
    const v = grid[i];
    if (v < 1 || v > MAX_ASSETS) continue;
    if (!cellsById.has(v)) cellsById.set(v, []);
    cellsById.get(v)!.push(i);
  }
  const out: Asset[] = [];
  for (const id of [...cellsById.keys()].sort((a, b) => a - b)) {
    const cells = cellsById.get(id)!;
    const existing = byId.get(id);
    if (existing) {
      const updated = { ...existing, id };
      if (!updated.playbook) updated.playbook = playbookFor(updated.zone, updated);
      out.push(updated);
    } else {
      const kind: AssetKind = kindHints[id] ?? 'manual';
      const seed = seedFromCells(id, cells, kind);
      out.push(defaultAssetForSeed(seed));
    }
  }
  return out;
}

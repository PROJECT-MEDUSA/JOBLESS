import {
  GRID,
  WALL,
  defaultAssetForSeed,
  deriveAssets,
  playbookFor,
  sanitizeText,
  type Asset,
  type Grid16,
  type Params,
} from './types';
import { buildRail, computeTriage } from './rail';
import { ensureWalkableConnected, groupCells } from './capture';
import type { Cartridge } from './types';

interface PresetAssetDef {
  id: number;
  name: string;
  zone: string;
  load: number;
  temp: number;
  scrap: number;
  kw: number;
  active: 0 | 1;
}

interface PresetDef {
  id: string;
  title: string;
  params: Params;
  rows: string[]; // 16 strings of 16 chars: '.' floor, '#' wall, digits encode asset ids in base 36
  assets: PresetAssetDef[];
}

function parseRows(rows: string[]): Grid16 {
  const grid = new Uint8Array(GRID * GRID);
  for (let y = 0; y < GRID; y++) {
    const row = rows[y] ?? '.'.repeat(GRID);
    for (let x = 0; x < GRID; x++) {
      const ch = row[x] ?? '.';
      if (ch === '#') grid[y * GRID + x] = WALL;
      else if (ch === '.') grid[y * GRID + x] = 0;
      else {
        const v = parseInt(ch, 36);
        grid[y * GRID + x] = Number.isFinite(v) && v > 0 ? v : 0;
      }
    }
  }
  // Simplify to red/cool style markers via grouping by id.
  const raw = new Uint8Array(grid);
  // groupCells supports numeric IDs directly; red/green visual kind comes from asset kind.
  return raw;
}

const PET_PARAMS: Params = { downtimeNprHr: 2500, tariffNprKwh: 12.5, unitsPerHr: 600, unitMarginNpr: 18 };
const COLD_PARAMS: Params = { downtimeNprHr: 4200, tariffNprKwh: 12.5, unitsPerHr: 400, unitMarginNpr: 26 };
const CAMPUS_PARAMS: Params = { downtimeNprHr: 900, tariffNprKwh: 12.5, unitsPerHr: 0, unitMarginNpr: 0 };

/**
 * Biratnagar Works — field-sample composite (see src/sources.ts). Tariff is the
 * NEA 11 kV industrial normal-hour ToD charge, wet season: NPR 8.55/kWh
 * (peak 10.50, off-peak 5.40), used flat. Verify with the latest NEA tariff order.
 */
const WORKS_PARAMS: Params = { downtimeNprHr: 2100, tariffNprKwh: 8.55, unitsPerHr: 420, unitMarginNpr: 16 };

export const WORKS_PRESET_ID = 'works';

const PET: PresetDef = {
  id: 'pet-plant',
  title: 'Sunsari PET & Packaging',
  params: PET_PARAMS,
  rows: [
    '..#..#..#..#....',
    '..#..#..#..#....',
    '................',
    '..aa....cc......',
    '..aa....cc......',
    '................',
    '................',
    '....#......#....',
    '....#......#....',
    '................',
    '..bb....dd......',
    '..bb....dd......',
    '................',
    '..#..#....#.....',
    '..#..#....#.....',
    '................',
  ],
  assets: [
    { id: 1, name: 'Blow Moulder 1', zone: 'Forming', load: 92, temp: 91, scrap: 7, kw: 72, active: 1 },
    { id: 2, name: 'Capsule Press', zone: 'Compress', load: 74, temp: 71, scrap: 3, kw: 38, active: 1 },
    { id: 3, name: 'Preform QC', zone: 'QC', load: 66, temp: 42, scrap: 2, kw: 16, active: 1 },
    { id: 4, name: 'Label Line', zone: 'Packing', load: 58, temp: 39, scrap: 1, kw: 21, active: 1 },
  ],
};

const COLD: PresetDef = {
  id: 'cold-chain',
  title: 'Biratnagar Cold Chain Hub',
  params: COLD_PARAMS,
  rows: [
    '..#..#..#.......',
    '..#..#..#.......',
    '................',
    '..aa........bb..',
    '..aa........bb..',
    '................',
    '##..............',
    '........cc......',
    '........cc......',
    '................',
    '..dd........ee..',
    '..dd........ee..',
    '................',
    '....#.....ff....',
    '....#.....ff....',
    '................',
  ],
  assets: [
    { id: 1, name: 'Blast Freezer 1', zone: 'Freezer', load: 88, temp: 62, scrap: 2, kw: 58, active: 1 },
    { id: 2, name: 'Chiller 2', zone: 'Chiller', load: 72, temp: 68, scrap: 1, kw: 44, active: 1 },
    { id: 3, name: 'Sorting Bay', zone: 'Sort', load: 64, temp: 44, scrap: 3, kw: 18, active: 1 },
    { id: 4, name: 'Dock 1', zone: 'Dock', load: 80, temp: 51, scrap: 2, kw: 12, active: 1 },
    { id: 5, name: 'Dock 2', zone: 'Dock', load: 55, temp: 45, scrap: 1, kw: 10, active: 1 },
    { id: 6, name: 'Ice Plant', zone: 'Utility', load: 70, temp: 70, scrap: 1, kw: 36, active: 1 },
  ],
};

const CAMPUS: PresetDef = {
  id: 'civic-campus',
  title: 'Civic Campus Block',
  params: CAMPUS_PARAMS,
  rows: [
    '..#..#..#..#....',
    '..#..#..#..#....',
    '................',
    '..aa......cc....',
    '..aa......cc....',
    '................',
    '................',
    '......##..dd....',
    '......##..dd....',
    '................',
    '..bb........ee..',
    '..bb........ee..',
    '................',
    '..#..#....#.....',
    '..#..#....#.....',
    '................',
  ],
  assets: [
    { id: 1, name: 'Lab Server Rack', zone: 'Lab', load: 86, temp: 78, scrap: 0, kw: 48, active: 1 },
    { id: 2, name: 'Library AC', zone: 'Library', load: 70, temp: 52, scrap: 0, kw: 32, active: 1 },
    { id: 3, name: 'Maker Lab', zone: 'Lab', load: 60, temp: 47, scrap: 2, kw: 26, active: 1 },
    { id: 4, name: 'Kitchen', zone: 'Canteen', load: 76, temp: 58, scrap: 1, kw: 30, active: 1 },
    { id: 5, name: 'Pump House', zone: 'Utility', load: 68, temp: 49, scrap: 0, kw: 22, active: 1 },
  ],
};

const WORKS: PresetDef = {
  id: WORKS_PRESET_ID,
  title: 'Biratnagar Works',
  params: WORKS_PARAMS,
  rows: [
    '..#..#..#..#....',
    '..#..#..#..#....',
    '................',
    '..11......22....',
    '..11......22....',
    '................',
    '................',
    '....#..33..#....',
    '....#..33..#....',
    '................',
    '..44......55....',
    '..44......55....',
    '................',
    '..#..#....#.....',
    '..#..#....#.....',
    '................',
  ],
  assets: [
    { id: 1, name: 'Injection Moulder', zone: 'Forming', load: 88, temp: 86, scrap: 6.5, kw: 62, active: 1 },
    { id: 2, name: 'Chiller Unit', zone: 'Utility', load: 74, temp: 68, scrap: 0, kw: 40, active: 1 },
    { id: 3, name: 'Granulator', zone: 'Recycling', load: 70, temp: 58, scrap: 4.5, kw: 24, active: 1 },
    { id: 4, name: 'Printing Line', zone: 'Printing', load: 78, temp: 64, scrap: 3.2, kw: 30, active: 1 },
    { id: 5, name: 'Packing Bench', zone: 'Packing', load: 55, temp: 40, scrap: 1.2, kw: 9, active: 1 },
  ],
};

// Order matters: hotkeys 1–3 map to PET / Cold / Campus; Works is appended as the 4th entry.
export const PRESET_DEFS = [PET, COLD, CAMPUS, WORKS];

function buildPreset(def: PresetDef): Cartridge {
  const t0 = performance.now();
  const raw = parseRows(def.rows);
  const grouped = groupCells(raw);
  // Normalise IDs to 1..N by centroid order for determinism.
  const grid = new Uint8Array(grouped.grid);
  const seeds = grouped.seeds.map((s, i) => ({ ...s, id: i + 1 }));
  for (const s of seeds) for (const c of s.cells) grid[c] = s.id;
  const ensured = ensureWalkableConnected(grid);
  const finalGrid = ensured.grid;
  // Re-group after any wall carving because connectivity does not alter assets.
  const finalSeeds = groupCells(finalGrid).seeds;
  const assets: Asset[] = [];
  for (const seed of finalSeeds) {
    const meta = def.assets[seed.id - 1];
    if (!meta) continue;
    const base = defaultAssetForSeed(seed);
    const a: Asset = {
      ...base,
      id: seed.id,
      name: sanitizeText(meta.name, 24),
      zone: sanitizeText(meta.zone, 16),
      load: meta.load,
      temp: meta.temp,
      scrap: meta.scrap,
      kw: meta.kw,
      active: meta.active,
      // Presets carry no marker colour, so encode the story: id 1 is the red bottleneck, the rest are cool machines.
      kind: seed.id === 1 ? 'red' : 'cool',
    };
    a.playbook = sanitizeText(meta.zone + ': ' + playbookFor(meta.zone, a).split(': ').slice(1).join(': '), 64);
    assets.push(a);
  }
  const rail = buildRail(finalGrid, deriveAssets(assets, def.params, 100));
  const triage = computeTriage(finalGrid, (() => {
    const map: number[][] = Array.from({ length: 18 }, (_, y) =>
      Array.from({ length: 18 }, (_, x) => (x >= 1 && x <= 16 && y >= 1 && y <= 16 ? finalGrid[(y - 1) * 16 + (x - 1)] : WALL)),
    );
    return map;
  })(), rail.rail);
  const withTriage = assets.map((a) => ({ ...a, nearestRailT: triage.get(a.id) ?? 0 }));
  return {
    schemaVersion: '2.1',
    id: def.id,
    title: def.title,
    grid: finalGrid,
    assets: deriveAssets(withTriage, def.params, 100),
    rail: rail.rail,
    params: def.params,
    meta: {
      source: 'preset',
      compileMs: Math.round((performance.now() - t0) * 10) / 10,
      parser: 'preset',
      warnings: [...ensured.warnings, ...rail.warnings],
    },
  };
}

let cache: Cartridge[] | null = null;

export function getPresets(): Cartridge[] {
  if (!cache) cache = PRESET_DEFS.map(buildPreset);
  return cache;
}

export function getPreset(id: string): Cartridge {
  const presets = getPresets();
  return presets.find((p) => p.id === id) ?? presets[0];
}

/** Small readable ASCII maps, used in docs and debugging. */
export function presetAscii(c: Cartridge): string {
  const lines: string[] = [];
  for (let y = 0; y < GRID; y++) {
    let line = '';
    for (let x = 0; x < GRID; x++) {
      const v = c.grid[y * GRID + x];
      line += v === 0 ? '.' : v === WALL ? '#' : v < 10 ? String(v) : String.fromCharCode(55 + v);
    }
    lines.push(line);
  }
  return lines.join('\n');
}

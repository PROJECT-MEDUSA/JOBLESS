import { gridToMap18, map18ToGrid } from './capture';
import { buildRail, computeTriage, railAtT, stepFromT } from './rail';
import {
  DEFAULT_PARAMS,
  deriveAssets,
  playbookFor,
  sanitizeText,
  type Asset,
  type AssetKind,
  type AssetSeed,
  type Cartridge,
  type Grid16,
  type Params,
  type RailPoint,
  type SourceKind,
} from './types';

export function slugifyId(input: string): string {
  const s = String(input ?? '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 40);
  return s || 'cartridge';
}

export function nowMs(): number {
  return typeof performance !== 'undefined' ? performance.now() : Date.now();
}

/** Merge new seeds into an existing asset list, keeping user-edited stats. */
export function mergeSeedAssets(seeds: AssetSeed[], existing: Asset[]): Asset[] {
  const byId = new Map(existing.map((a) => [a.id, a]));
  const out: Asset[] = [];
  for (const seed of seeds) {
    const prev = byId.get(seed.id);
    const zone = prev?.zone ?? ['Zone A', 'Zone B', 'Zone C', 'Zone D'][(seed.cy >= 8 ? 2 : 0) + (seed.cx >= 8 ? 1 : 0)];
    const kind: AssetKind = seed.kind === 'manual' ? prev?.kind ?? 'manual' : seed.kind;
    const base: Asset = prev
      ? { ...prev, kind }
      : {
          id: seed.id,
          name: seed.kind === 'red' ? `Bottleneck ${seed.id}` : `Machine ${seed.id}`,
          zone,
          load: seed.kind === 'red' ? 86 : 62,
          temp: seed.kind === 'red' ? 84 : 48,
          scrap: seed.kind === 'red' ? 8 : 4,
          kw: seed.kind === 'red' ? 55 : 28,
          active: 1,
          nearestRailT: 0,
          playbook: '',
          kind,
          risk: 0,
          burn: 0,
          energy: 0,
          scrapLoss: 0,
          riskCost: 0,
          rank: 0,
        };
    base.id = seed.id;
    base.name = sanitizeText(base.name, 24) || `Asset ${seed.id}`;
    base.zone = sanitizeText(base.zone, 16) || 'Plant';
    base.playbook = prev?.playbook || playbookFor(base.zone, base);
    out.push(base);
  }
  return out;
}

export interface CompileInput {
  title: string;
  id?: string;
  grid: Grid16;
  assets: Asset[];
  rail?: RailPoint[];
  params?: Params;
  source: SourceKind;
  parser?: string;
  compileMs?: number;
  warnings?: string[];
  /** Assets whose stats came from CSV: rail T is recomputed, playbook is kept. */
  triage?: Map<number, number>;
}

/** Single entry point that turns any edit into a valid, fully derived Cartridge. */
export function compileCartridge(input: CompileInput): Cartridge {
  const t0 = nowMs();
  const params = input.params ?? { ...DEFAULT_PARAMS };
  const warnings = [...(input.warnings ?? [])];
  const rail = input.rail ?? buildRail(input.grid, input.assets).rail;
  let triage = input.triage;
  if (!triage) {
    triage = computeTriage(input.grid, gridToMap18(input.grid), rail);
  }
  const withTriage = input.assets.map((a) => ({ ...a, nearestRailT: triage!.get(a.id) ?? a.nearestRailT ?? 0 }));
  const assets = deriveAssets(withTriage, params, 100);
  const ms = input.compileMs ?? Math.round((nowMs() - t0) * 10) / 10;
  return {
    schemaVersion: '2.1',
    id: slugifyId(input.id ?? input.title),
    title: sanitizeText(input.title, 80) || 'Paper Twin',
    grid: new Uint8Array(input.grid),
    assets,
    rail,
    params,
    meta: {
      source: input.source,
      compileMs: ms,
      parser: input.parser,
      warnings: warnings.slice(0, 12),
    },
  };
}

/** Triage pointer string for the HUD: step, map coordinates and yaw facing the target. */
export function triagePointer(c: Cartridge, t: number): { step: number; x: number; y: number; yaw: number; headingDeg: number } {
  const step = stepFromT(t);
  const p = railAtT(c.rail, t);
  return { step, x: p.x, y: p.y, yaw: p.yaw, headingDeg: Math.round((p.yaw * 180) / Math.PI) };
}

export { map18ToGrid };

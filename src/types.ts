export const GRID = 16;
export const MAP = 18;
export const WALL = 99;
export const MAX_ASSETS = 40;
export const RED_MARK = 254;
export const COOL_MARK = 253;

export interface Point {
  x: number;
  y: number;
}

/** Flat RGBA raster. Browser ImageData is structurally compatible. */
export interface Raster {
  width: number;
  height: number;
  data: Uint8ClampedArray;
}

export type Grid16 = Uint8Array; // 256 cells, row-major

export type AssetKind = 'red' | 'cool' | 'manual';

export interface Asset {
  id: number;
  name: string;
  zone: string;
  load: number; // 0..100
  temp: number; // -25..140
  scrap: number; // 0..100
  kw: number; // 0..500
  active: 0 | 1;
  nearestRailT: number; // 0..100
  playbook: string; // <= 64 chars
  kind: AssetKind;
  // derived, recomputed by deriveAssets
  risk: number;
  burn: number;
  energy: number;
  scrapLoss: number;
  riskCost: number;
  rank: number;
}

export interface Params {
  downtimeNprHr: number;
  tariffNprKwh: number;
  unitsPerHr: number;
  unitMarginNpr: number;
}

export type SourceKind = 'preset' | 'offline-cv' | 'paint';

export interface RailPoint {
  x: number; // map18 coordinate 1.35..16.65
  y: number; // map18 coordinate 1.35..16.65
  yaw: number; // radians
}

export interface Cartridge {
  schemaVersion: '2.1';
  id: string;
  title: string;
  grid: Grid16;
  assets: Asset[];
  rail: RailPoint[];
  params: Params;
  meta: {
    source: SourceKind;
    compileMs: number;
    parser?: string;
    warnings: string[];
  };
}

export interface AssetSeed {
  id: number;
  kind: AssetKind;
  cells: number[];
  cx: number; // grid coordinate (0..15)
  cy: number;
}

export const DEFAULT_PARAMS: Params = {
  downtimeNprHr: 2500,
  tariffNprKwh: 12.5,
  unitsPerHr: 600,
  unitMarginNpr: 18,
};

export const clamp = (v: number, lo: number, hi: number): number =>
  Math.max(lo, Math.min(hi, v));

export const round = (v: number, digits = 0): number => {
  const f = 10 ** digits;
  return Math.round(v * f) / f;
};

/**
 * Clean text for UI and workbook output: strip control characters (illegal in
 * XML 1.0), collapse whitespace, and cap code points. Markup characters are
 * preserved here and escaped properly at the XML boundary in export.ts.
 */
export function sanitizeText(raw: string, max = 64): string {
  return Array.from(
    String(raw ?? '')
      .replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/g, ' ')
      .replace(/\s+/g, ' ')
      .trim(),
  )
    .slice(0, max)
    .join('');
}

/** Escape text for XML element content. */
export function escapeXml(raw: string): string {
  return String(raw ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;');
}

export function riskOf(a: Pick<Asset, 'load' | 'temp' | 'scrap' | 'active'>, stress = 100): number {
  if (!a.active) return 0;
  const f = stress / 100;
  const load = clamp(a.load * f, 0, 100);
  const temp = clamp(a.temp + (stress - 100) * 0.55, -25, 140);
  const tempNorm = clamp((temp - 25) / 75, 0, 1);
  return round(100 * (0.4 * (load / 100) + 0.3 * (clamp(a.scrap, 0, 100) / 100) + 0.3 * tempNorm), 1);
}

export interface MetricSet {
  risk: number;
  burn: number;
  energy: number;
  scrapLoss: number;
  riskCost: number;
  rank: number;
}

/** Transparent NPR/hr burn model. All inputs are visible in Params. */
export function metricsOf(
  a: Pick<Asset, 'load' | 'temp' | 'scrap' | 'kw' | 'active'>,
  params: Params,
  stress = 100,
): MetricSet {
  if (!a.active) return { risk: 0, burn: 0, energy: 0, scrapLoss: 0, riskCost: 0, rank: 0 };
  const risk = riskOf(a, stress);
  const energy = round(a.kw * params.tariffNprKwh, 0);
  const scrapLoss = round((clamp(a.scrap, 0, 100) / 100) * params.unitsPerHr * params.unitMarginNpr, 0);
  // Round each component first so the JS twin and the Excel formulas agree to the rupee.
  const riskCost = round((risk / 100) * params.downtimeNprHr, 0);
  const burn = round(energy + scrapLoss + riskCost, 0);
  return { risk, burn, energy, scrapLoss, riskCost, rank: 0 };
}

/** Recompute all derived fields and rank active assets by burn (1 = worst). */
export function deriveAssets(assets: Asset[], params: Params, stress = 100): Asset[] {
  const out = assets.map((a) => {
    const m = metricsOf(a, params, stress);
    return { ...a, risk: m.risk, burn: m.burn, energy: m.energy, scrapLoss: m.scrapLoss, riskCost: m.riskCost, rank: 0 };
  });
  const active = out.filter((a) => a.active).sort((a, b) => b.burn - a.burn || a.id - b.id);
  active.forEach((a, i) => (a.rank = i + 1));
  return out.sort((a, b) => a.id - b.id);
}

export function worstOffender(assets: Asset[]): Asset | undefined {
  return assets
    .filter((a) => a.active)
    .sort((a, b) => b.burn - a.burn || b.risk - a.risk || a.id - b.id)[0];
}

export function topMetric(a: Pick<Asset, 'load' | 'temp' | 'scrap' | 'kw' | 'active'>): 'offline' | 'temp' | 'load' | 'scrap' | 'power' {
  if (!a.active) return 'offline';
  if (a.temp >= 75) return 'temp';
  if (a.scrap >= 8) return 'scrap';
  if (a.load >= 70) return 'load';
  return 'power';
}

const PLAYBOOKS: Record<string, string[]> = {
  offline: ['Lock out, verify guard, book maintenance window', 'Confirm isolation, check spare parts, plan restart'],
  temp: ['Check coolant flow, clean heat exchanger, verify fan', 'Reduce speed 10%, inspect bearing temp, log reading'],
  load: ['Split batch, clear queue, inspect belt and drive', 'Shift 1 batch to next line, check jam sensor, log OEE'],
  scrap: ['Recalibrate sensor, audit last 50 units, check mould', 'Hold lot, inspect die, retrain operator on feed'],
  power: ['Audit motor current, tighten belts, log kWh shift', 'Check idle draw, schedule off-shift shutdown'],
};

/** Deterministic playbook seed from zone + dominant metric. Sanitized to <= 64 chars. */
export function playbookFor(zone: string, a: Pick<Asset, 'load' | 'temp' | 'scrap' | 'kw' | 'active' | 'id'>): string {
  const m = topMetric(a);
  const options = PLAYBOOKS[m];
  const pick = options[Math.abs(a.id + zone.length) % options.length];
  return sanitizeText(`${zone}: ${pick}`, 64);
}

export function defaultAssetForSeed(seed: AssetSeed, existing?: Asset): Asset {
  const kind = seed.kind;
  const zone = ['Zone A', 'Zone B', 'Zone C', 'Zone D'][(seed.cy >= 8 ? 2 : 0) + (seed.cx >= 8 ? 1 : 0)];
  const base: Asset = {
    id: seed.id,
    name: kind === 'red' ? `Bottleneck ${seed.id}` : kind === 'cool' ? `Machine ${seed.id}` : `Asset ${seed.id}`,
    zone,
    load: kind === 'red' ? 86 : 62,
    temp: kind === 'red' ? 84 : 48,
    scrap: kind === 'red' ? 8 : 4,
    kw: kind === 'red' ? 55 : 28,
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
  const merged = existing ? { ...base, ...existing, id: seed.id, kind: existing.kind ?? kind } : base;
  if (!merged.playbook) merged.playbook = playbookFor(merged.zone, merged);
  return merged;
}

export function emptyGrid(): Grid16 {
  return new Uint8Array(GRID * GRID);
}

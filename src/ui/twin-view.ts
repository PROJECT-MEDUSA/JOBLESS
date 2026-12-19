import { GRID, WALL, worstOffender, type Asset, type Cartridge } from '../types';
import { previewPlaybook } from './shift-lab';

// ---------------------------------------------------------------------------
// Twin View — preview-only, paper-styled "Excel-native voxel" cutaway.
//
// Pure, deterministic projection of the live Cartridge's 16×16 grid into a
// DOM colour grid. No assets, no clock, no randomness, no locale formatting:
// the same cartridge + options always produces byte-identical output.
// ---------------------------------------------------------------------------

export type TwinViewLens = 1 | 2 | 3;

export interface TwinViewOptions {
  lens?: TwinViewLens;
  angle?: 0 | 1 | 2;
  applyFix?: boolean;
}

export interface TwinViewCell {
  row: number;
  col: number;
  /** materialId * 10 + shadeBand (material 1..6, shade 0..3); 0 = empty. */
  code: number;
  label: string;
}

export interface TwinViewLegendEntry {
  code: number;
  label: string;
  hex: string;
}

export interface TwinViewResult {
  cells: TwinViewCell[];
  plantBurn: number;
  totalBefore: number;
  totalAfter: number;
  cooledAssetId: number | null;
  legend: TwinViewLegendEntry[];
}

/**
 * Deterministic palette keyed by code = material * 10 + shade band.
 * Materials: 1 concrete floor · 2 safety lane / lamp · 3 wall ·
 * 4 CAT-yellow machine · 5 brushed steel · 6 thermal / cooled.
 * Bands: 1 lit · 2 top · 3 shadow (lane uses 0 black stripe; thermal uses
 * 0 cooled teal, 1 amber, 2 orange, 3 red).
 */
export const TWIN_PALETTE: Record<number, { hex: string; label: string }> = {
  11: { hex: '#E4DED2', label: 'Concrete floor · lit' },
  12: { hex: '#D5CEC0', label: 'Concrete floor · mid' },
  13: { hex: '#A9A091', label: 'Concrete floor · AO shadow' },
  20: { hex: '#2B2823', label: 'Safety lane · black' },
  21: { hex: '#E3B93C', label: 'Safety lane · yellow' },
  22: { hex: '#F2D06A', label: 'Safety lane · yellow lit' },
  23: { hex: '#FFE7A6', label: 'Lamp glow' },
  31: { hex: '#9C9384', label: 'Wall · lit' },
  32: { hex: '#B6AD9D', label: 'Wall · top' },
  33: { hex: '#676055', label: 'Wall · shadow' },
  41: { hex: '#E6B52C', label: 'CAT-yellow machine · lit' },
  42: { hex: '#F3C94C', label: 'CAT-yellow machine · top' },
  43: { hex: '#A87B14', label: 'CAT-yellow machine · shadow' },
  51: { hex: '#B2B7BC', label: 'Brushed steel · lit' },
  52: { hex: '#CDD1D5', label: 'Brushed steel · top' },
  53: { hex: '#70777D', label: 'Brushed steel · shadow' },
  60: { hex: '#2E9C8A', label: 'Cooled · teal' },
  61: { hex: '#E7A63A', label: 'Thermal burn · amber' },
  62: { hex: '#E8631F', label: 'Thermal burn · orange' },
  63: { hex: '#C9321A', label: 'Thermal burn · red' },
};

const MAT_FLOOR = 1;
const MAT_LANE = 2;
const MAT_WALL = 3;
const MAT_CAT = 4;
const MAT_STEEL = 5;
const MAT_THERMAL = 6;

const BAND_LIT = 1;
const BAND_TOP = 2;
const BAND_SHADOW = 3;

const LENS_NAMES: Record<TwinViewLens, string> = {
  1: 'Natural',
  2: 'Risk',
  3: 'Burn / Thermal',
};

const ANGLE_NAMES: readonly string[] = ['Front-left', 'Front-right', 'High top'];

const HOURS_PER_YEAR = 2496;

const codeOf = (material: number, band: number): number => material * 10 + band;

const normLens = (v: TwinViewLens | undefined): TwinViewLens =>
  v === 1 || v === 3 ? v : 2;

const normAngle = (v: 0 | 1 | 2 | undefined): 0 | 1 | 2 =>
  v === 1 || v === 2 ? v : 0;

/** Deterministic integer formatter — no locale, no Intl. */
function fmtInt(n: number): string {
  const s = String(Math.round(Math.abs(n))).replace(/\B(?=(\d{3})+(?!\d))/g, ',');
  return n < 0 ? `-${s}` : s;
}

const esc = (v: unknown): string =>
  String(v).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c] as string));

/** Natural material for a machine: CAT-yellow for the bottleneck / odd manual, steel otherwise. */
function naturalMachineMaterial(a: Asset): number {
  if (a.kind === 'red') return MAT_CAT;
  if (a.kind === 'cool') return MAT_STEEL;
  return a.id % 2 === 1 ? MAT_CAT : MAT_STEEL;
}

function riskBand(risk: number): number {
  return risk >= 65 ? BAND_SHADOW : risk >= 40 ? BAND_TOP : BAND_LIT;
}

function burnBand(burn: number, maxBurn: number): number {
  if (maxBurn <= 0) return BAND_LIT;
  const t = burn / maxBurn;
  return t >= 0.85 ? BAND_SHADOW : t >= 0.7 ? BAND_TOP : BAND_LIT;
}

export function renderTwinView(cart: Cartridge, opts: TwinViewOptions = {}): TwinViewResult {
  const lens = normLens(opts.lens);
  const angle = normAngle(opts.angle);
  const applyFix = opts.applyFix === true;

  const assets = [...cart.assets].sort((a, b) => a.id - b.id);
  const byId = new Map<number, Asset>(assets.map((a) => [a.id, a]));
  const grid = cart.grid;

  const at = (r: number, c: number): number =>
    r < 0 || r >= GRID || c < 0 || c >= GRID ? -1 : grid[r * GRID + c];
  const solid = (r: number, c: number): boolean => at(r, c) > 0;

  const worst = worstOffender(assets);
  const cooledId = applyFix && worst ? worst.id : null;

  const totalBefore = assets.reduce((s, a) => s + a.burn, 0);
  const totalAfter = assets.reduce((s, a) => s + previewPlaybook(a, cart.params).afterBurn, 0);
  const plantBurn = applyFix ? totalAfter : totalBefore;
  const maxBurn = assets.reduce((m, a) => Math.max(m, a.burn), 0);

  // Central safety aisles: the fully open floor row and column nearest the
  // middle of the 16×16 plan (ties keep the lower index). Derived from the
  // grid itself so every cartridge — preset, captured or painted — gets lanes.
  const center = (GRID - 1) / 2;
  let laneRow = -1;
  let laneCol = -1;
  let bestRowDist = Infinity;
  let bestColDist = Infinity;
  for (let r = 0; r < GRID; r++) {
    let open = true;
    for (let c = 0; c < GRID; c++) {
      if (at(r, c) !== 0) {
        open = false;
        break;
      }
    }
    if (open) {
      const d = Math.abs(r - center);
      if (d < bestRowDist) {
        bestRowDist = d;
        laneRow = r;
      }
    }
  }
  for (let c = 0; c < GRID; c++) {
    let open = true;
    for (let r = 0; r < GRID; r++) {
      if (at(r, c) !== 0) {
        open = false;
        break;
      }
    }
    if (open) {
      const d = Math.abs(c - center);
      if (d < bestColDist) {
        bestColDist = d;
        laneCol = c;
      }
    }
  }

  const laneBand = (r: number, c: number): number => {
    if (r === laneRow && c === laneCol) return 3; // lamp glow at the aisle crossing
    const onRow = r === laneRow;
    const dark = onRow ? c % 2 === 0 : r % 2 === 0;
    if (dark) return 0;
    const nearSolid = onRow
      ? solid(r - 1, c) || solid(r + 1, c)
      : solid(r, c - 1) || solid(r, c + 1);
    return nearSolid ? 2 : 1;
  };

  const isAO = (r: number, c: number): boolean => {
    if (angle === 0) return solid(r - 1, c) || solid(r, c - 1);
    if (angle === 1) return solid(r - 1, c) || solid(r, c + 1);
    return solid(r - 1, c) || solid(r + 1, c) || solid(r, c - 1) || solid(r, c + 1);
  };

  const wallBand = (r: number, c: number): number => {
    if (at(r - 1, c) !== WALL) return BAND_TOP;
    if (angle === 0) return at(r, c + 1) !== WALL ? BAND_SHADOW : BAND_LIT;
    if (angle === 1) return at(r, c - 1) !== WALL ? BAND_SHADOW : BAND_LIT;
    return at(r + 1, c) !== WALL ? BAND_SHADOW : BAND_LIT;
  };

  const machineBand = (r: number, c: number, id: number): number => {
    if (at(r - 1, c) !== id) return BAND_TOP;
    if (angle === 0) return at(r, c + 1) !== id ? BAND_SHADOW : BAND_LIT;
    if (angle === 1) return at(r, c - 1) !== id ? BAND_SHADOW : BAND_LIT;
    return at(r + 1, c) !== id ? BAND_SHADOW : BAND_LIT;
  };

  const floorShade = (r: number, c: number): number => {
    const h = (r * 31 + c * 17 + ((r * c) % 7) * 13 + (r ^ c) * 3) % 5;
    return h < 2 ? 1 : 2;
  };

  const cells: TwinViewCell[] = [];
  for (let r = 0; r < GRID; r++) {
    for (let c = 0; c < GRID; c++) {
      const v = at(r, c);
      let code: number;
      let asset: Asset | undefined;

      if (v === WALL) {
        code = codeOf(MAT_WALL, wallBand(r, c));
      } else if (v > 0) {
        asset = byId.get(v);
        if (!asset) {
          // Unknown id in the grid: render like the Map sheet's wall fallback.
          code = codeOf(MAT_WALL, BAND_LIT);
        } else if (cooledId != null && asset.id === cooledId) {
          code = codeOf(MAT_THERMAL, 0); // 60 · cooled teal
        } else if (lens === 1) {
          const mat = naturalMachineMaterial(asset);
          const band = asset.active ? machineBand(r, c, asset.id) : BAND_SHADOW;
          code = codeOf(mat, band);
        } else if (!asset.active) {
          code = codeOf(MAT_STEEL, BAND_SHADOW); // 53 · offline steel
        } else if (lens === 2) {
          code = codeOf(MAT_THERMAL, riskBand(asset.risk));
        } else {
          code = codeOf(MAT_THERMAL, burnBand(asset.burn, maxBurn));
        }
      } else {
        const onLane = (laneRow >= 0 && r === laneRow) || (laneCol >= 0 && c === laneCol);
        if (onLane) {
          code = codeOf(MAT_LANE, laneBand(r, c));
        } else if (isAO(r, c)) {
          code = codeOf(MAT_FLOOR, BAND_SHADOW);
        } else {
          code = codeOf(MAT_FLOOR, floorShade(r, c));
        }
      }

      const pal = TWIN_PALETTE[code] ?? { hex: '#D5CEC0', label: 'Cell' };
      const label = asset ? `${asset.name} · ${pal.label}` : pal.label;
      cells.push({ row: r, col: c, code, label });
    }
  }

  const legendCodes: number[] = [];
  const addLegend = (code: number): void => {
    if (TWIN_PALETTE[code] && !legendCodes.includes(code)) legendCodes.push(code);
  };
  addLegend(12);
  addLegend(13);
  addLegend(21);
  addLegend(20);
  addLegend(23);
  addLegend(32);
  if (lens === 1) {
    addLegend(42);
    addLegend(52);
  } else {
    addLegend(61);
    addLegend(62);
    addLegend(63);
    addLegend(53);
  }
  if (cooledId != null) addLegend(60);
  const legend: TwinViewLegendEntry[] = legendCodes.map((code) => ({
    code,
    label: TWIN_PALETTE[code].label,
    hex: TWIN_PALETTE[code].hex,
  }));

  return {
    cells,
    plantBurn,
    totalBefore,
    totalAfter,
    cooledAssetId: cooledId,
    legend,
  };
}

const TWIN_STYLE = `<style id="tv-style">
.tv-panel { display: flex; flex-direction: column; gap: 14px; min-width: 0; }
.tv-head { display: flex; align-items: flex-start; justify-content: space-between; gap: 16px; flex-wrap: wrap; }
.tv-head-copy { flex: 1 1 340px; min-width: 0; }
.tv-head h3 { font-family: var(--sans); font-size: 22px; font-weight: 700; letter-spacing: -0.02em; line-height: 1.15; color: var(--ink); margin: 4px 0; }
.tv-head p { margin: 0; font-size: var(--fs-sm); line-height: 1.5; color: var(--muted); max-width: 72ch; }
.tv-burn { flex: 0 1 280px; min-width: 220px; }
.tv-burn i { white-space: normal; }
.tv-controls { display: flex; flex-wrap: wrap; gap: 10px 18px; align-items: flex-end; padding: 10px 12px; background: var(--surface-2); border: 1px solid var(--line); border-radius: var(--radius-sm); }
.tv-ctl { display: flex; flex-direction: column; gap: 4px; min-width: 0; }
.tv-ctl-lbl { font-family: var(--mono); font-size: 9.5px; font-weight: 500; letter-spacing: 0.08em; text-transform: uppercase; color: var(--muted); }
.tv-seg { display: inline-flex; flex-wrap: wrap; gap: 2px; padding: 2px; background: var(--console); border: 1px solid var(--line); border-radius: var(--radius-sm); }
.tv-btn { appearance: none; border: 1px solid transparent; background: transparent; color: var(--muted); font-family: var(--mono); font-size: 10.5px; font-weight: 500; letter-spacing: 0.02em; padding: 4px 8px; border-radius: 3px; cursor: pointer; white-space: nowrap; }
.tv-btn b { font-weight: 600; color: var(--ink); }
.tv-btn:hover { color: var(--ink); background: var(--surface); }
.tv-btn.active { background: var(--signal); border-color: var(--signal); color: #FFF8F2; }
.tv-btn.active b { color: #FFF8F2; }
.tv-btn:focus-visible { outline: 2px solid var(--ink); outline-offset: 1px; }
.tv-body { display: grid; grid-template-columns: minmax(0, 520px) minmax(0, 1fr); gap: 18px; align-items: start; }
.tv-grid-wrap { min-width: 0; }
.tv-grid { display: flex; flex-direction: column; gap: 1px; width: 100%; max-width: 520px; aspect-ratio: 1; padding: 4px; background: var(--console); border: 1px solid var(--line-strong); border-radius: var(--radius-sm); }
.tv-row { display: grid; grid-template-columns: repeat(16, minmax(0, 1fr)); gap: 1px; flex: 1 1 0; min-height: 0; }
.tv-cell { display: block; min-width: 0; min-height: 0; border-radius: 1px; }
.tv-side { display: flex; flex-direction: column; gap: 10px; min-width: 0; }
.tv-side p { margin: 0; font-size: var(--fs-sm); line-height: 1.5; color: var(--muted); }
.tv-legend { margin-top: 0; }
.tv-legend i { width: 10px; height: 10px; border-radius: 2px; border: 1px solid var(--line); }
.tv-meta { display: flex; flex-wrap: wrap; gap: 6px 14px; font-family: var(--mono); font-size: 10px; letter-spacing: 0.04em; color: var(--faint); }
.tv-meta b { color: var(--ink); font-weight: 600; }
.tv-note { border-top: 1px solid var(--line); padding-top: 10px; }
@media (max-width: 900px) {
  .tv-body { grid-template-columns: minmax(0, 1fr); }
  .tv-grid { max-width: 460px; }
}
</style>`;

export function renderTwinViewHtml(cart: Cartridge, opts: TwinViewOptions = {}): string {
  const lens = normLens(opts.lens);
  const angle = normAngle(opts.angle);
  const applyFix = opts.applyFix === true;
  const view = renderTwinView(cart, { lens, angle, applyFix });

  const cooled =
    view.cooledAssetId != null
      ? cart.assets.find((a) => a.id === view.cooledAssetId)
      : undefined;
  const activeCount = cart.assets.filter((a) => a.active).length;
  const savedHr = Math.max(0, view.totalBefore - view.totalAfter);
  const savedYear = savedHr * HOURS_PER_YEAR;

  const burnSub = applyFix
    ? `was NPR ${fmtInt(view.totalBefore)}/hr → now NPR ${fmtInt(view.totalAfter)}/hr · −NPR ${fmtInt(savedHr)}/hr · −NPR ${fmtInt(savedYear)}/yr`
    : `${activeCount} active line${activeCount === 1 ? '' : 's'} · sum of Data!L · ${LENS_NAMES[lens]} lens`;

  const lensBtns = ([1, 2, 3] as TwinViewLens[])
    .map(
      (n) =>
        `<button type="button" class="tv-btn${lens === n ? ' active' : ''}" data-tv-lens="${n}" aria-pressed="${lens === n ? 'true' : 'false'}">${n} ${esc(LENS_NAMES[n])}</button>`,
    )
    .join('');
  const angleBtns = ([0, 1, 2] as const)
    .map(
      (n) =>
        `<button type="button" class="tv-btn${angle === n ? ' active' : ''}" data-tv-angle="${n}" aria-pressed="${angle === n ? 'true' : 'false'}">${esc(ANGLE_NAMES[n])}</button>`,
    )
    .join('');
  const fixOn = applyFix ? 1 : 0;
  const fixBtns = ([0, 1] as const)
    .map(
      (n) =>
        `<button type="button" class="tv-btn${fixOn === n ? ' active' : ''}" data-tv-fix="${n}" aria-pressed="${fixOn === n ? 'true' : 'false'}">${n === 1 ? 'On' : 'Off'}</button>`,
    )
    .join('');

  const rows: string[] = [];
  for (let r = 0; r < GRID; r++) {
    let rowHtml = '';
    for (let c = 0; c < GRID; c++) {
      const cell = view.cells[r * GRID + c];
      const pal = TWIN_PALETTE[cell.code] ?? { hex: '#D5CEC0', label: 'Cell' };
      const tip = `${cell.row},${cell.col} · ${cell.label}`;
      rowHtml += `<i class="tv-cell" style="background:${pal.hex}" title="${esc(tip)}" aria-label="${esc(tip)}"></i>`;
    }
    rows.push(`<div class="tv-row">${rowHtml}</div>`);
  }

  const legendHtml = view.legend
    .map((l) => `<span><i style="background:${l.hex}"></i>${esc(l.label)}</span>`)
    .join('');

  return `<div class="tv-panel" data-tv-panel>
  ${TWIN_STYLE}
  <div class="tv-head">
    <div class="tv-head-copy">
      <div class="wbo-kicker">EXCEL-NATIVE VOXEL CUTAWAY · PREVIEW — THE .XLSX IS UNCHANGED</div>
      <h3>Twin View · ${esc(cart.title || 'Paper Twin')}</h3>
      <p>A deterministic 2.5D cutaway of the factory floor rendered as a DOM colour grid from the live Cartridge — the same 16×16 grid and NPR/hr cost model that ship in the workbook.</p>
    </div>
    <div class="wbo-kpi hot tv-burn" role="status" aria-live="polite">
      <span>PLANT BURN</span>
      <b>NPR ${fmtInt(view.plantBurn)}/hr</b>
      <i>${esc(burnSub)}</i>
      ${cooled ? `<i>Cooled: ${esc(cooled.name)} · ${esc(cooled.zone)}</i>` : ''}
    </div>
  </div>
  <div class="tv-controls" role="group" aria-label="Twin View controls">
    <div class="tv-ctl">
      <span class="tv-ctl-lbl">Lens</span>
      <div class="tv-seg" role="group" aria-label="Lens">${lensBtns}</div>
    </div>
    <div class="tv-ctl">
      <span class="tv-ctl-lbl">Camera angle</span>
      <div class="tv-seg" role="group" aria-label="Camera angle">${angleBtns}</div>
    </div>
    <div class="tv-ctl">
      <span class="tv-ctl-lbl">Cool the worst machine (Apply AI fix)</span>
      <div class="tv-seg" role="group" aria-label="Cool the worst machine (Apply AI fix)">${fixBtns}</div>
    </div>
  </div>
  <div class="tv-body">
    <div class="tv-grid-wrap">
      <div class="tv-grid" role="img" aria-label="16 by 16 Excel-native voxel cutaway of the factory floor">${rows.join('')}</div>
    </div>
    <div class="tv-side">
      <div class="wbo-chart-title">Voxel cutaway <span>16×16 · 256 cells · ${esc(LENS_NAMES[lens])} lens</span></div>
      <p>One tile per cell of the same 16×16 plan the twin and workbook use: concrete floor, central safety lanes, wall blocks and machine footprints. Shading is a deterministic three-face model (top · lit · shadow) with floor contact shadows — same input, same output, no clock and no randomness.</p>
      <div class="tv-meta">
        <span>LENS <b>${lens} ${esc(LENS_NAMES[lens])}</b></span>
        <span>ANGLE <b>${angle} ${esc(ANGLE_NAMES[angle])}</b></span>
        <span>APPLY AI FIX <b>${fixOn ? 'ON' : 'OFF'}</b></span>
        <span>PLANT BURN <b>NPR ${fmtInt(view.plantBurn)}/hr</b></span>
      </div>
      <div class="wbo-legend col tv-legend" aria-label="Legend">${legendHtml}</div>
      <p>Lens 1 shows natural materials; Lens 2 recolours machines by live risk %; Lens 3 by burn share. Apply AI fix cools the worst active machine (max burn, tie risk, then id) and re-prices the plant with the workbook playbook engine.</p>
    </div>
  </div>
  <p class="wbo-note tv-note">Preview only — this is a preview of the same 16×16 grid and NPR/hr cost model that ships in the workbook: no new sheet, <b>5 sheets / 956 formulas / 31 checks</b> unchanged and the exported <code>.xlsx</code> stays byte-identical. Controls only re-render this panel.</p>
</div>`;
}

interface TwinState {
  lens: TwinViewLens;
  angle: 0 | 1 | 2;
  applyFix: boolean;
}

function readTwinState(root: ParentNode): TwinState {
  const state: TwinState = { lens: 2, angle: 0, applyFix: false };
  const lensEl = root.querySelector('[data-tv-lens].active') as HTMLElement | null;
  if (lensEl) {
    const n = Number(lensEl.getAttribute('data-tv-lens'));
    if (n === 1 || n === 2 || n === 3) state.lens = n;
  }
  const angleEl = root.querySelector('[data-tv-angle].active') as HTMLElement | null;
  if (angleEl) {
    const n = Number(angleEl.getAttribute('data-tv-angle'));
    if (n === 0 || n === 1 || n === 2) state.angle = n;
  }
  const fixEl = root.querySelector('[data-tv-fix].active') as HTMLElement | null;
  if (fixEl) state.applyFix = fixEl.getAttribute('data-tv-fix') === '1';
  return state;
}

/**
 * Delegated controller for the Twin View panel. One click listener on `root`
 * survives innerHTML swaps of `[data-tv-root]`; `destroy()` removes it.
 */
export function bindTwinView(
  root: ParentNode,
  getCart: () => Cartridge | null,
  opts?: { onLog?: (label: string) => void },
): { destroy(): void } {
  const state = readTwinState(root);

  const findMount = (): HTMLElement | null => {
    const self = root as unknown as { matches?: (sel: string) => boolean };
    if (typeof self.matches === 'function' && self.matches('[data-tv-root]')) {
      return root as unknown as HTMLElement;
    }
    return (root.querySelector('[data-tv-root]') as HTMLElement | null) ?? null;
  };

  const onClick = (ev: Event): void => {
    const targetEl = ev.target as Element | null;
    const control =
      targetEl && typeof targetEl.closest === 'function'
        ? (targetEl.closest('[data-tv-lens], [data-tv-angle], [data-tv-fix]') as HTMLElement | null)
        : null;
    if (!control) return;
    const mount = findMount();
    if (mount && !mount.contains(control)) return;

    const lensAttr = control.getAttribute('data-tv-lens');
    const angleAttr = control.getAttribute('data-tv-angle');
    const fixAttr = control.getAttribute('data-tv-fix');
    let changed = false;

    if (lensAttr != null) {
      const n = Number(lensAttr);
      if (n === 1 || n === 2 || n === 3) {
        state.lens = n;
        changed = true;
        opts?.onLog?.(`Twin View · lens ${n}`);
      }
    } else if (angleAttr != null) {
      const n = Number(angleAttr);
      if (n === 0 || n === 1 || n === 2) {
        state.angle = n;
        changed = true;
        opts?.onLog?.(`Twin View · angle ${n}`);
      }
    } else if (fixAttr != null) {
      state.applyFix = fixAttr === '1';
      changed = true;
      opts?.onLog?.(`Twin View · apply AI fix ${state.applyFix ? 'on' : 'off'}`);
    }
    if (!changed) return;

    const cart = getCart();
    const mountEl = findMount();
    if (cart && mountEl) {
      mountEl.innerHTML = renderTwinViewHtml(cart, {
        lens: state.lens,
        angle: state.angle,
        applyFix: state.applyFix,
      });
    }
  };

  const target = root as unknown as EventTarget;
  target.addEventListener('click', onClick);
  return {
    destroy(): void {
      target.removeEventListener('click', onClick);
    },
  };
}

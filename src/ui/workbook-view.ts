import type { ExportCheck } from '../export';
import { gridToMap18 } from '../capture';
import { clamp, metricsOf, WALL, type Asset, type Cartridge, type Params } from '../types';
import type { PlaybookResult } from './shift-lab';
import { renderTwinViewHtml } from './twin-view';

export interface WbColDef {
  col: string;
  label: string;
  align: 'left' | 'right' | 'center';
}

export const WB_COLS: WbColDef[] = [
  { col: 'B', label: 'Machine', align: 'left' },
  { col: 'C', label: 'Zone', align: 'left' },
  { col: 'D', label: 'Load %', align: 'right' },
  { col: 'E', label: 'Temp °C', align: 'right' },
  { col: 'F', label: 'Scrap %', align: 'right' },
  { col: 'G', label: 'Power kW', align: 'right' },
  { col: 'H', label: 'Active', align: 'center' },
  { col: 'I', label: 'Risk %', align: 'right' },
  { col: 'J', label: 'Stress L', align: 'right' },
  { col: 'K', label: 'Stress T', align: 'right' },
  { col: 'L', label: 'Burn NPR/hr', align: 'right' },
  { col: 'N', label: 'Energy', align: 'right' },
  { col: 'O', label: 'Scrap Loss', align: 'right' },
  { col: 'P', label: 'Risk Cost', align: 'right' },
];

export const WB_FORMULA: Record<string, (r: number) => string> = {
  I: (r) => `=IF($H${r}=0,0,ROUND(100*(0.4*(J${r}/100)+0.3*(MIN(100,MAX(0,F${r}))/100)+0.3*MIN(1,MAX(0,(K${r}-25)/75))),1))`,
  J: (r) => `=MIN(100,MAX(0,D${r}*$T$10/100))`,
  K: (r) => `=MIN(140,MAX(-25,E${r}+($T$10-100)*0.55))`,
  L: (r) => `=IF($H${r}=0,0,ROUND(N${r}+O${r}+P${r},0))`,
  N: (r) => `=IF($H${r}=0,0,ROUND(G${r}*$T$7,0))`,
  O: (r) => `=IF($H${r}=0,0,ROUND(MIN(100,MAX(0,F${r}))/100*$T$8*$T$9,0))`,
  P: (r) => `=IF($H${r}=0,0,ROUND(I${r}/100*$T$6,0))`,
};

/** Same-row precedent columns highlighted when a calculated cell is selected. */
export const WB_PRECEDENTS: Record<string, string[]> = {
  I: ['H', 'J', 'F', 'K'],
  J: ['D'],
  K: ['E'],
  L: ['H', 'N', 'O', 'P'],
  N: ['H', 'G'],
  O: ['H', 'F'],
  P: ['H', 'I'],
};

const WB_CHAIN_DESC: Record<string, (r: number, params: Params) => string> = {
  I: (r) => `Data!J${r} (Stress L) + Data!F${r} (Scrap %) + Data!K${r} (Stress T) + Data!H${r} (Active) -> Data!I${r} (Risk %)`,
  J: (r) => `Data!D${r} (Load %) × Data!$T$10 (Stress 100%) -> Data!J${r} (Stress L)`,
  K: (r) => `Data!E${r} (Temp °C) + (Data!$T$10 - 100) × 0.55 -> Data!K${r} (Stress T)`,
  L: (r) => `Data!N${r} (Energy) + Data!O${r} (Scrap Loss) + Data!P${r} (Risk Cost) -> Data!L${r} (Burn NPR/hr)`,
  N: (r, p) => `Data!G${r} (Power kW) × Data!$T$7 (Tariff NPR ${p.tariffNprKwh}) -> Data!N${r} (Energy)`,
  O: (r, p) => `Data!F${r} (Scrap %) × Data!$T$8 (${p.unitsPerHr} units/hr) × Data!$T$9 (NPR ${p.unitMarginNpr}) -> Data!O${r} (Scrap Loss)`,
  P: (r, p) => `Data!I${r} (Risk %) × Data!$T$6 (Downtime NPR ${Math.round(p.downtimeNprHr)}/hr) -> Data!P${r} (Risk Cost)`,
};

export type WbValues = {
  B: string;
  C: string;
  D: number;
  E: number;
  F: number;
  G: number;
  H: number;
  I: number;
  J: number;
  K: number;
  L: number;
  N: number;
  O: number;
  P: number;
};

const esc = (v: unknown): string =>
  String(v).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c] as string));

const fmt = (n: number): string => Math.round(n).toLocaleString('en-US');
const fmt1 = (n: number): string => (Math.round(n * 10) / 10).toFixed(1);

export function wbRowValues(a: Asset, params: Params): WbValues {
  const m = metricsOf(a, params, 100);
  return {
    B: a.name,
    C: a.zone,
    D: clamp(a.load, 0, 100),
    E: clamp(a.temp, -25, 140),
    F: clamp(a.scrap, 0, 100),
    G: clamp(a.kw, 0, 500),
    H: a.active ? 1 : 0,
    I: m.risk,
    J: clamp(a.load, 0, 100),
    K: clamp(a.temp, -25, 140),
    L: m.burn,
    N: m.energy,
    O: m.scrapLoss,
    P: m.riskCost,
  };
}

function formatCellValue(col: string, raw: string | number): string {
  if (typeof raw === 'string') return esc(raw);
  if (col === 'D' || col === 'E' || col === 'G' || col === 'H') return String(Math.round(raw));
  if (col === 'F' || col === 'I' || col === 'J' || col === 'K') {
    return Number.isInteger(raw) ? String(raw) : raw.toFixed(1);
  }
  return fmt(raw);
}

export interface WorkbookElements {
  grid: HTMLElement;
  refEl: HTMLElement;
  formulaEl: HTMLElement;
  chainEl: HTMLElement;
  rangeEl: HTMLElement;
}

export function renderWorkbookTable(
  els: WorkbookElements,
  cart: Cartridge,
  wbSel: { row: number; col: string },
  selectedId: number | null,
): void {
  const assets = [...cart.assets].sort((a, b) => a.id - b.id);
  if (!assets.length) {
    els.grid.innerHTML = '';
    els.refEl.textContent = 'Data!A6';
    els.formulaEl.textContent = '// no machine rows yet — paint or capture a plan';
    els.chainEl.textContent = 'Add or capture a machine to inspect live Excel precedent chains.';
    els.rangeEl.textContent = 'Data empty';
    return;
  }

  const maxRow = 5 + assets.length;
  wbSel.row = clamp(wbSel.row, 6, maxRow);
  const precedents = new Set(WB_PRECEDENTS[wbSel.col] ?? []);

  const head = `<thead><tr><th class="col-idx">#</th>${WB_COLS.map(
    (c) =>
      `<th class="align-${c.align}${c.col === 'B' ? ' sticky-col' : ''}">${c.col}<span>${c.label}</span></th>`,
  ).join('')}</tr></thead>`;

  const body = assets
    .map((a, i) => {
      const r = 6 + i;
      const v = wbRowValues(a, cart.params);
      const isActiveRow = wbSel.row === r;
      const cells = WB_COLS.map(({ col, align }) => {
        const raw = v[col as keyof WbValues];
        const txt = formatCellValue(col, raw);
        const cls = [
          `align-${align}`,
          col === 'B' ? 'txt sticky-col' : '',
          col === 'C' ? 'zone-txt' : '',
          col === 'L' ? 'burn' : '',
          col !== 'B' && col !== 'C' && Number(raw) === 0 ? 'zero' : '',
          isActiveRow && wbSel.col === col ? 'cell-on' : '',
          isActiveRow && precedents.has(col) ? 'cell-prec' : '',
        ]
          .filter(Boolean)
          .join(' ');
        return `<td class="${cls}" data-row="${r}" data-col="${col}" data-id="${a.id}" title="Data!${col}${r}">${txt}</td>`;
      }).join('');
      return `<tr class="${a.id === selectedId ? 'sel' : ''}"><td class="col-idx">${r}</td>${cells}</tr>`;
    })
    .join('');

  els.grid.innerHTML = head + `<tbody>${body}</tbody>`;

  const col = wbSel.col;
  const rowData = assets.find((_, i) => 6 + i === wbSel.row) ?? assets[0];
  const v = wbRowValues(rowData, cart.params);
  const val = v[col as keyof WbValues] ?? '';
  const formula = WB_FORMULA[col]
    ? WB_FORMULA[col](wbSel.row)
    : col === 'B' || col === 'C'
      ? `inlineStr · "${String(val)}"  // patched into Data!${col}${wbSel.row}`
      : `numeric input ${String(val)}  // patched into Data!${col}${wbSel.row}`;
  const chain = WB_CHAIN_DESC[col]
    ? WB_CHAIN_DESC[col](wbSel.row, cart.params)
    : `Raw input cell Data!${col}${wbSel.row} (${WB_COLS.find((c) => c.col === col)?.label ?? col}) feeding downstream risk & burn formulas.`;

  els.refEl.textContent = `Data!${col}${wbSel.row}`;
  els.formulaEl.textContent = formula;
  els.chainEl.textContent = chain;
  els.rangeEl.textContent = `Data!A6:Q${maxRow}`;
}

// ---------------------------------------------------------------------------
// In-app previews for the other four sheets (Read Me · Dashboard · Map · Path).
// These read the exact same cart the exporter writes, so the pills show the
// workbook you are about to download — not a mockup.
// ---------------------------------------------------------------------------

// Preview-only tabs such as 'twin' are accepted through the open string arm so
// main.ts's existing Record<WorkbookView, …> stays valid until the sheet pill
// and WB_RANGE entry are wired; existing members keep their order.
export type WorkbookView = 'readme' | 'dashboard' | 'data' | 'map' | 'path' | (string & {});

export function renderSheetOther(
  kind: Exclude<WorkbookView, 'data'>,
  cart: Cartridge,
  fix: PlaybookResult | null = null,
): string {
  const assets = [...cart.assets].sort((a, b) => a.id - b.id);
  const active = assets.filter((a) => a.active);
  const totalBurn = assets.reduce((s, a) => s + a.burn, 0);
  const fixOn = !!fix && fix.savedHr > 0.5 && assets.some((a) => a.id === fix.id);
  const beforeTotal = fixOn && fix ? totalBurn + fix.savedHr : totalBurn;
  const totalEnergy = assets.reduce((s, a) => s + a.energy, 0);
  const totalScrap = assets.reduce((s, a) => s + a.scrapLoss, 0);
  const totalRisk = assets.reduce((s, a) => s + a.riskCost, 0);
  const avgRisk = active.length ? active.reduce((s, a) => s + a.risk, 0) / active.length : 0;
  const maxBurn = Math.max(1, ...assets.map((a) => a.burn));

  if (kind === 'readme') {
    const rows = assets.length
      ? assets
          .map((a) => `<tr><td>${esc(a.name)}</td><td>${esc(a.zone)}</td><td class="num">${fmt(a.burn)}</td><td class="num">${fmt1(a.risk)}%</td></tr>`)
          .join('')
      : `<tr><td colspan="4">No machines yet — capture or paint a plan, then come back.</td></tr>`;
    return `<div class="wbo wbo-readme">
      <div class="wbo-rm-head">
        <div>
          <div class="wbo-kicker">Workbook · ${esc(cart.title || 'Paper Twin')}</div>
          <h3>An Excel your factory actually owns.</h3>
          <p>Five linked sheets, zero macros, Excel 2007-safe formulas. Every figure below is written into the <code>.xlsx</code> and recalculates on open in desktop Excel.</p>
        </div>
        <div class="wbo-rm-badge"><b>5</b><span>SHEETS</span><i>3 native charts</i></div>
      </div>
      <div class="wbo-rm-cards">
        <div class="wbo-rm-card"><b>Read Me</b><span>How to read the model, parameter ledger and sheet map.</span><code>Read Me!A1</code></div>
        <div class="wbo-rm-card"><b>Dashboard</b><span>KPI tiles and three native charts: burn by line, component split, risk.</span><code>Dashboard!A1</code></div>
        <div class="wbo-rm-card on"><b>Data</b><span>Raw inputs in B–H, formulas in I–L and N–P, parameters in T6:T10.</span><code>Data!A6:Q${5 + Math.max(1, assets.length)}</code></div>
        <div class="wbo-rm-card"><b>Map</b><span>18×18 heat grid of the floor: border, walls and machine burn.</span><code>Map!A1:R18</code></div>
        <div class="wbo-rm-card"><b>Path</b><span>The ${cart.rail.length}-step inspection rail with coordinates and heading.</span><code>Path!A2:E${cart.rail.length + 1}</code></div>
      </div>
      <div class="wbo-rm-tablewrap">
        <div class="wbo-chart-title">Machines in this workbook <span>Data!B6:P${5 + Math.max(1, assets.length)}</span></div>
        <table class="wbo-table"><thead><tr><th>Machine</th><th>Zone</th><th class="num">Burn NPR/hr</th><th class="num">Risk %</th></tr></thead><tbody>${rows}</tbody></table>
      </div>
    </div>`;
  }

  if (kind === 'dashboard') {
    const maxScale = Math.max(1, maxBurn, fixOn && fix ? fix.beforeBurn : 0);
    const bars = assets
      .map((a) => {
        const w = (a.burn / maxScale) * 100;
        const isFix = fixOn && fix && fix.id === a.id;
        const gw = isFix && fix ? (fix.beforeBurn / maxScale) * 100 : 0;
        return `<div class="wbo-bar-row${isFix ? ' fixed' : ''}">
          <span class="wbo-bar-name">${esc(a.name)}${a.active ? '' : ' <em>offline</em>'}</span>
          <span class="wbo-bar-track">${isFix ? `<i class="ghost" style="width:${gw.toFixed(1)}%"></i>` : ''}<i class="now" style="width:${w.toFixed(1)}%"></i></span>
          <b class="wbo-bar-val">${isFix && fix ? `<s>NPR ${fmt(fix.beforeBurn)}</s> ` : ''}NPR ${fmt(a.burn)}</b>
        </div>`;
      })
      .join('');
    const sum = Math.max(1, totalBurn);
    const eW = (totalEnergy / sum) * 100;
    const sW = (totalScrap / sum) * 100;
    const rW = (totalRisk / sum) * 100;
    const fixBanner =
      fixOn && fix
        ? `<div class="wbo-fix" role="status">
            <div class="wbo-fix-main"><b>Playbook applied · ${esc(fix.name)}</b><span>${esc(fix.playbook)} · load ${fix.beforeLoad}% → ${fix.afterLoad}% · temp ${fix.beforeTemp}°C → ${fix.afterTemp}°C</span></div>
            <div class="wbo-fix-nums">
              <span class="was">was NPR ${fmt(fix.beforeBurn)}/hr</span>
              <span class="now">now NPR ${fmt(fix.afterBurn)}/hr</span>
              <b>−NPR ${fmt(fix.savedHr)}/hr</b>
              <i>−NPR ${fmt(fix.savedWeek)}/wk · −NPR ${fmt(fix.savedYear)}/yr</i>
            </div>
          </div>`
        : '';
    return `<div class="wbo wbo-dash">
      ${fixBanner}
      <div class="wbo-kpis">
        <div class="wbo-kpi hot"><span>BURN / HR</span><b>NPR ${fmt(totalBurn)}</b><i>${fixOn ? `was NPR ${fmt(beforeTotal)} — after fix` : `sum of ${active.length} active line${active.length === 1 ? '' : 's'}`}</i></div>
        <div class="wbo-kpi"><span>ANNUALIZED</span><b>NPR ${fmt(totalBurn * 2496)}</b><i>${fixOn ? `−NPR ${fmt((beforeTotal - totalBurn) * 2496)}/yr vs before` : '× 2,496 hrs / yr'}</i></div>
        <div class="wbo-kpi"><span>AVG RISK</span><b>${fmt1(avgRisk)}%</b><i>active lines</i></div>
        <div class="wbo-kpi"><span>ACTIVE</span><b>${active.length} / ${assets.length}</b><i>${cart.rail.length} rail pts</i></div>
      </div>
      <div class="wbo-chart">
        <div class="wbo-chart-title">Burn by machine <span>${fixOn ? 'ghost = before fix · solid = now' : `NPR / hr · Data!L6:L${5 + Math.max(1, assets.length)}`}</span></div>
        ${bars || '<div class="wbo-empty">No machines yet.</div>'}
      </div>
      <div class="wbo-chart">
        <div class="wbo-chart-title">Where the burn comes from <span>Energy + Scrap loss + Risk cost</span></div>
        <div class="wbo-stack" role="img" aria-label="Energy ${fmt(totalEnergy)}, scrap ${fmt(totalScrap)}, risk ${fmt(totalRisk)} NPR per hour">
          <i class="e" style="width:${eW.toFixed(1)}%"></i><i class="s" style="width:${sW.toFixed(1)}%"></i><i class="r" style="width:${rW.toFixed(1)}%"></i>
        </div>
        <div class="wbo-legend">
          <span><i class="e"></i>Energy <b>NPR ${fmt(totalEnergy)}</b></span>
          <span><i class="s"></i>Scrap loss <b>NPR ${fmt(totalScrap)}</b></span>
          <span><i class="r"></i>Risk cost <b>NPR ${fmt(totalRisk)}</b></span>
        </div>
      </div>
      <p class="wbo-note">Mirrors the <b>Dashboard</b> sheet, which ships 3 native Excel charts and recalculates on open — the numbers here are the same cells the export writes.</p>
    </div>`;
  }

  if (kind === 'map') {
    const map18 = gridToMap18(cart.grid);
    const byId = new Map(assets.map((a) => [a.id, a]));
    let cells = '';
    for (let y = 0; y < map18.length; y++) {
      for (let x = 0; x < map18[y].length; x++) {
        const v = map18[y][x];
        let cls = 'floor';
        let style = '';
        let title = `Map!${String.fromCharCode(65 + x)}${y + 1} · floor`;
        if (v === WALL) {
          cls = 'wall';
          title = `Map!${String.fromCharCode(65 + x)}${y + 1} · 99`;
        } else if (v > 0) {
          const a = byId.get(v);
          if (a) {
            cls = a.active ? 'mach' : 'mach off';
            const t = a.active ? a.burn / maxBurn : 0;
            style = ` style="--h:${(0.22 + 0.78 * t).toFixed(2)}"`;
            title = `Map!${String.fromCharCode(65 + x)}${y + 1} · ${a.name} · NPR ${fmt(a.burn)}/hr`;
          } else {
            cls = 'wall';
          }
        }
        cells += `<i class="mg ${cls}"${style} title="${esc(title)}"></i>`;
      }
    }
    return `<div class="wbo wbo-map">
      <div class="wbo-map-grid" role="img" aria-label="18 by 18 map heat grid of the factory floor">${cells}</div>
      <div class="wbo-map-side">
        <div class="wbo-chart-title">Heat-grid floor map <span>Map!A1:R18 · 324 cells</span></div>
        <p>One cell per square of the 16×16 plan, wrapped in a border row. Machine cells are shaded by <b>burn NPR/hr</b> — darker red burns more. Hover any cell for its cell address and value.</p>
        <div class="wbo-legend col">
          <span><i class="sw wall"></i>99 · wall / border</span>
          <span><i class="sw hot"></i>machine · higher burn</span>
          <span><i class="sw floor"></i>0 · open floor</span>
        </div>
      </div>
    </div>`;
  }

  if (kind === 'twin') {
    const applyFix = !!fix && fix.savedHr > 0.5;
    return `<div class="wbo wbo-twin" data-tv-root>${renderTwinViewHtml(cart, { lens: 2, angle: 0, applyFix })}</div>`;
  }

  // path
  const rail = cart.rail;
  const rows = rail
    .map((p, i) => {
      const deg = Math.round((p.yaw * 180) / Math.PI);
      return `<tr><td>${String(i + 1).padStart(3, '0')}</td><td class="num">${p.x.toFixed(2)}</td><td class="num">${p.y.toFixed(2)}</td><td class="num">${deg}°</td><td>${i === 0 ? 'start' : i === rail.length - 1 ? 'end' : ''}</td></tr>`;
    })
    .join('');
  return `<div class="wbo wbo-path">
    <div class="wbo-path-head">
      <div class="wbo-chart-title">Inspection rail <span>Path!A2:E${rail.length + 1} · ${rail.length} points</span></div>
      <p>The same ${rail.length}-step DDA walkthrough the twin's <b>Follow</b> camera drives — written row by row so a plant can re-walk the floor with a phone or a robot later.</p>
    </div>
    <div class="wbo-path-scroll">
      <table class="wbo-table"><thead><tr><th>#</th><th class="num">X</th><th class="num">Y</th><th class="num">Heading</th><th>Note</th></tr></thead><tbody>${rows || '<tr><td colspan="5">No rail points yet.</td></tr>'}</tbody></table>
    </div>
  </div>`;
}

export interface ExportViewState {
  revision: number;
  ok: boolean;
  checks: ExportCheck[];
  fileName?: string;
  bytes?: number;
  error?: string;
}

export function renderReadinessView(
  root: ParentNode,
  cart: Cartridge,
  assetCount: number,
  checks: ExportCheck[],
  fresh: ExportViewState | null,
): void {
  const okCount = checks.filter((c) => c.ok).length;
  const total = checks.length || 1;
  const ring = root.querySelector<HTMLElement>('#ready-ring');
  if (ring) ring.style.setProperty('--ok', String(okCount / total));
  const pct = root.querySelector('#ready-pct');
  if (pct) pct.textContent = `${okCount}/${checks.length}`;
  const fails = checks.filter((c) => !c.ok);
  const titleEl = root.querySelector('#ready-title');
  if (titleEl) titleEl.textContent = fails.length ? 'Needs attention' : fresh?.ok ? 'Workbook exported' : 'Ready to export';
  const subEl = root.querySelector('#ready-sub');
  if (subEl) {
    subEl.innerHTML = fails.length
      ? `${fails.length} check${fails.length === 1 ? '' : 's'} failing — fix before exporting.`
      : `<b>${assetCount}</b> machines · <b>${cart.rail.length}</b> rail points · formulas recalculate on open`;
  }
  const checksEl = root.querySelector('#checks');
  if (checksEl) {
    checksEl.innerHTML = checks
      .map(
        (c) =>
          `<div class="check ${c.ok ? 'ok' : 'bad'}"><span class="ic">${c.ok ? '✓' : '×'}</span><span class="cid">${esc(c.id)}</span><span class="cdetail">${esc(c.detail)}</span></div>`,
      )
      .join('');
  }
  const result = root.querySelector('#export-result');
  if (result) {
    if (fresh?.ok) {
      result.innerHTML = `<div class="export-ok">Saved <b>${esc(fresh.fileName ?? '')}</b> · ${fmt((fresh.bytes ?? 0) / 1024)} KB · validated ZIP + XML before download. Open in Excel to recalculate every sheet to the rupee.</div>`;
    } else if (fresh && !fresh.ok) {
      result.innerHTML = `<div class="export-err"><strong>Export failed:</strong> ${esc(fresh.error ?? 'validation error')}</div>`;
    } else {
      result.innerHTML = '';
    }
  }
  const metaEl = root.querySelector('#export-meta');
  if (metaEl) metaEl.textContent = fresh?.ok ? '.xlsx · exported' : '.xlsx · golden template';
}

export interface ParityViewResult {
  ok: boolean;
  checked: number;
  mismatches: Array<{ ref: string; expected: number; actual: number }>;
}

/**
 * Render the in-app workbook parity result: not yet verified, all-clear, or a
 * bounded list of mismatching cell refs. Text is escaped; the container keeps
 * its id/class so the hub can drop it anywhere in the Workbook stage.
 */
export function renderParityView(el: HTMLElement | null, res: ParityViewResult | null): void {
  if (!el) return;
  if (!res) {
    el.textContent = 'Not verified yet';
    return;
  }
  const checked = Number.isFinite(res.checked) ? Math.max(0, Math.floor(res.checked)) : 0;
  if (res.ok) {
    el.innerHTML = `<div class="parity-ok">0 mismatches · ${checked} cells checked · workbook matches the twin to the rupee</div>`;
    return;
  }
  const mismatches = Array.isArray(res.mismatches) ? res.mismatches : [];
  const count = mismatches.length;
  const rows = mismatches
    .slice(0, 5)
    .map((m) => `<div class="parity-row">${esc(m.ref)}: ${esc(m.expected)} vs ${esc(m.actual)}</div>`)
    .join('');
  const more = count > 5 ? `<div class="parity-more">+${count - 5} more</div>` : '';
  el.innerHTML = `<div class="parity-bad"><b>${count} mismatch${count === 1 ? '' : 'es'}</b> · ${checked} cells checked${rows}${more}</div>`;
}

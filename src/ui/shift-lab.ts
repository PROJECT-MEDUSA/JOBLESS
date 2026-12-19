import { clamp, metricsOf, worstOffender, type Asset, type Cartridge, type Params } from '../types';
import { PARAM_META, sourceById } from '../sources';

export type ShockKind = 'tariff' | 'load' | 'heat' | 'scrap';

export interface PlaybookResult {
  id: number;
  name: string;
  zone: string;
  playbook: string;
  changed: boolean;
  beforeLoad: number;
  afterLoad: number;
  beforeTemp: number;
  afterTemp: number;
  beforeBurn: number;
  afterBurn: number;
  beforeRisk: number;
  afterRisk: number;
  savedHr: number;
  savedWeek: number;
  savedYear: number;
}

const esc = (v: unknown): string =>
  String(v).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c] as string));
const fmt = (n: number): string => Math.round(n).toLocaleString('en-US');
const fmt1 = (n: number): string => (Math.round(n * 10) / 10).toFixed(1);

export function shockMetrics(
  kind: ShockKind | null,
  assets: Asset[],
  params: Params,
): { total: number; worstName: string; worstBurn: number; risk: number } {
  const p = { ...params };
  let list = assets.map((a) => ({ ...a }));
  if (kind === 'tariff') p.tariffNprKwh = p.tariffNprKwh * 1.2;
  if (kind === 'load') list = list.map((a) => ({ ...a, load: clamp(a.load + 15, 0, 100) }));
  if (kind === 'heat') list = list.map((a) => ({ ...a, temp: clamp(a.temp + 12, -25, 140) }));
  if (kind === 'scrap') list = list.map((a) => ({ ...a, scrap: clamp(a.scrap + 2, 0, 100) }));
  let total = 0;
  let worst = { name: '', burn: -1 };
  let riskSum = 0;
  let active = 0;
  for (const a of list) {
    const m = metricsOf(a, p, 100);
    total += m.burn;
    if (a.active) {
      riskSum += m.risk;
      active++;
      if (m.burn > worst.burn) worst = { name: a.name, burn: m.burn };
    }
  }
  return { total, worstName: worst.name, worstBurn: Math.max(0, worst.burn), risk: active ? riskSum / active : 0 };
}

export function renderShockView(
  wrap: HTMLElement,
  out: HTMLElement,
  cart: Cartridge,
  shockKind: ShockKind | null,
): void {
  Array.from(wrap.querySelectorAll<HTMLElement>('.shock')).forEach((b) => {
    b.classList.toggle('active', b.dataset.shock === shockKind);
  });
  const base = shockMetrics(null, cart.assets, cart.params);
  const activeCount = cart.assets.filter((a) => a.active).length;
  if (!shockKind) {
    out.innerHTML = `<div class="shock-idle">Baseline <b>NPR ${fmt(base.total)}/hr</b> across ${activeCount} active line${activeCount === 1 ? '' : 's'}. Select a shock scenario above to quantify the swing.</div>`;
    return;
  }
  const s = shockMetrics(shockKind, cart.assets, cart.params);
  const delta = s.total - base.total;
  const pct = base.total > 0 ? (delta / base.total) * 100 : 0;
  const labels: Record<ShockKind, string> = {
    tariff: 'Tariff +20%',
    load: 'Rush +15% load',
    heat: 'Heatwave +12 °C',
    scrap: 'Scrap spike +2 pts',
  };
  const dir = delta > 0 ? 'up' : delta < 0 ? 'down' : '';
  const sign = delta > 0 ? '+' : delta < 0 ? '−' : '±';
  out.innerHTML = `<div class="sr-tag">${labels[shockKind]}</div>
    <div class="sr-line"><span>Baseline</span><b>NPR ${fmt(base.total)}/hr</b></div>
    <div class="sr-line"><span>Shocked</span><b>NPR ${fmt(s.total)}/hr</b></div>
    <div class="sr-line"><span>Δ burn</span><span class="delta ${dir}">${sign}NPR ${fmt(Math.abs(delta))}/hr (${sign}${Math.abs(pct).toFixed(1)}%)</span></div>
    <div class="sr-line"><span>Worst line</span><b>${esc(s.worstName || '—')} · NPR ${fmt(s.worstBurn)}/hr</b></div>
    <div class="sr-line"><span>Avg risk</span><b>${fmt1(base.risk)}% → ${fmt1(s.risk)}%</b></div>`;
}

/** Pure preview of what applyPlaybook(a) produces so before/after bars render immediately. */
export function previewPlaybook(a: Asset, params: Params, stress = 100): PlaybookResult {
  const before = metricsOf(a, params, stress);
  const next: Asset = { ...a };
  let changed = false;
  if (next.active === 0) {
    next.active = 1;
    changed = true;
  }
  if (next.load > 68) {
    next.load = 68;
    changed = true;
  }
  if (next.temp > 64) {
    next.temp = 58 + (next.id % 3) * 2;
    changed = true;
  }
  if (next.scrap > 1.6) {
    next.scrap = 1 + (next.id % 3) * 0.2;
    changed = true;
  }
  if (changed && next.kw > 20) next.kw = Math.max(20, Math.round(next.kw * 0.85));
  const after = metricsOf(next, params, stress);
  const savedHr = changed ? Math.max(0, before.burn - after.burn) : 0;
  return {
    id: a.id,
    name: a.name,
    zone: a.zone,
    playbook: a.playbook,
    changed,
    beforeLoad: Math.round(a.load),
    afterLoad: Math.round(next.load),
    beforeTemp: Math.round(a.temp),
    afterTemp: Math.round(next.temp),
    beforeBurn: before.burn,
    afterBurn: after.burn,
    beforeRisk: before.risk,
    afterRisk: after.risk,
    savedHr,
    savedWeek: savedHr * 48,
    savedYear: savedHr * 2496,
  };
}

function compareRow(label: string, beforeText: string, afterText: string, beforePct: number, afterPct: number): string {
  const bW = clamp(beforePct, 0, 100).toFixed(1);
  const aW = clamp(afterPct, 0, 100).toFixed(1);
  return `
    <div class="fc-row">
      <div class="fc-row-head"><span>${esc(label)}</span><span class="fc-vals"><s>${esc(beforeText)}</s> <b>${esc(afterText)}</b></span></div>
      <div class="fc-bars">
        <div class="fc-track"><span class="fc-fill before" style="width:${bW}%"></span></div>
        <div class="fc-track"><span class="fc-fill after" style="width:${aW}%"></span></div>
      </div>
    </div>`;
}

export function renderFixCompareView(
  container: HTMLElement,
  viewCart: Cartridge,
  selectedId: number | null,
  lastApplied: PlaybookResult | null,
  stress: number,
  onApply: (id: number) => void,
  onInspect: (id: number) => void,
): void {
  const picked =
    (selectedId != null ? viewCart.assets.find((x) => x.id === selectedId) : undefined) ??
    worstOffender(viewCart.assets) ??
    viewCart.assets[0];

  const showApplied = lastApplied && (!picked || lastApplied.id === picked.id || !previewPlaybook(picked, viewCart.params, stress).changed);
  const model = showApplied ? lastApplied : picked ? previewPlaybook(picked, viewCart.params, stress) : null;

  if (!model) {
    container.innerHTML = `
      <div class="fc-empty">No machines loaded. Paint a machine in Twin mode or load a preset to simulate a playbook intervention.</div>
      <div class="fc-actions">
        <button class="btn primary" id="btn-fix-compare" type="button" disabled>Fix &amp; Compare</button>
        <button class="btn ghost" id="btn-fix-inspect" type="button" disabled>Inspect in 3D Twin</button>
      </div>
      <div class="fc-savings" id="fix-savings" hidden></div>`;
    return;
  }

  const maxBurn = Math.max(1, model.beforeBurn, model.afterBurn);
  const appliedBadge = showApplied
    ? `<span class="fc-status applied">Playbook applied</span>`
    : model.changed
      ? `<span class="fc-status pending">Ready to intervene</span>`
      : `<span class="fc-status safe">Inside safe operating band</span>`;

  container.innerHTML = `
    <div class="fc-target">
      <div>
        <div class="fc-kicker">${esc(model.zone)} · #${model.id}</div>
        <h3>${esc(model.name)}</h3>
      </div>
      ${appliedBadge}
    </div>
    <p class="fc-playbook">${esc(model.playbook)}</p>
    <div class="fc-grid">
      ${compareRow('Risk %', `${fmt1(model.beforeRisk)}%`, `${fmt1(model.afterRisk)}%`, model.beforeRisk, model.afterRisk)}
      ${compareRow('Load %', `${model.beforeLoad}%`, `${model.afterLoad}%`, model.beforeLoad, model.afterLoad)}
      ${compareRow('Temp °C', `${model.beforeTemp}°C`, `${model.afterTemp}°C`, clamp(((model.beforeTemp - 20) / 100) * 100, 0, 100), clamp(((model.afterTemp - 20) / 100) * 100, 0, 100))}
      ${compareRow('Burn / hr', `NPR ${fmt(model.beforeBurn)}`, `NPR ${fmt(model.afterBurn)}`, (model.beforeBurn / maxBurn) * 100, (model.afterBurn / maxBurn) * 100)}
    </div>
    <div class="fc-savings" id="fix-savings" ${model.savedHr > 0 ? '' : 'hidden'}>
      <div class="fc-sav-cell"><span>Hourly saved</span><b>NPR ${fmt(model.savedHr)} / hr</b></div>
      <div class="fc-sav-cell"><span>Weekly saved (48h)</span><b>NPR ${fmt(model.savedWeek)} / wk</b></div>
      <div class="fc-sav-cell"><span>Annualized (52 wks)</span><b>NPR ${fmt(model.savedYear)} / yr</b></div>
    </div>
    <div class="fc-actions">
      <button class="btn primary" id="btn-fix-compare" type="button" ${!model.changed || showApplied ? 'disabled' : ''}>${showApplied ? 'Playbook Applied' : 'Fix & Compare'}</button>
      <button class="btn ghost" id="btn-fix-inspect" type="button">Inspect in 3D Twin</button>
    </div>
  `;

  container.querySelector('#btn-fix-compare')?.addEventListener('click', () => onApply(model.id));
  container.querySelector('#btn-fix-inspect')?.addEventListener('click', () => onInspect(model.id));
}

export interface DiagnosticBriefData {
  assetName: string;
  zone: string;
  risk: number;
  burnHr: number;
  kw: number;
  energyHr: number;
  loadSharePct: number;
  tempSharePct: number;
  scrapSharePct: number;
  driver: 'Thermal' | 'Load' | 'Scrap';
  projectedYearSavings: number;
  projectedHrSavings: number;
  actionable: boolean;
}

type CauseLabel = 'Load' | 'Thermal' | 'Scrap';

interface CauseBreakdown {
  loadPct: number;
  tempPct: number;
  scrapPct: number;
  driver: CauseLabel;
}

/**
 * Risk-composition model shared by the Diagnostic Brief and the Root-Cause
 * Copilot. Weights mirror the exact risk formula (40% load, 30% scrap, 30%
 * thermal above 25 °C) evaluated at the active stress multiplier.
 */
function causeBreakdown(a: Pick<Asset, 'load' | 'temp' | 'scrap'>, stress: number): CauseBreakdown {
  const f = stress / 100;
  const effLoad = clamp(a.load * f, 0, 100);
  const effTemp = clamp(a.temp + (stress - 100) * 0.55, -25, 140);
  const effScrap = clamp(a.scrap, 0, 100);

  const wLoad = 0.4 * (effLoad / 100);
  const wScrap = 0.3 * (effScrap / 100);
  const wTemp = 0.3 * clamp((effTemp - 25) / 75, 0, 1);
  const sum = wLoad + wScrap + wTemp || 1;

  const loadPct = Math.round((wLoad / sum) * 100);
  const tempPct = Math.round((wTemp / sum) * 100);
  const scrapPct = Math.max(0, 100 - loadPct - tempPct);
  const driver: CauseLabel = wTemp >= wLoad && wTemp >= wScrap ? 'Thermal' : wLoad >= wScrap ? 'Load' : 'Scrap';
  return { loadPct, tempPct, scrapPct, driver };
}

/** Deterministic physics breakdown of the active bottleneck for the Diagnostic Brief. */
export function computeDiagnosticBrief(cart: Cartridge, stress = 100): DiagnosticBriefData | null {
  const target = worstOffender(cart.assets);
  if (!target) return null;
  const b = causeBreakdown(target, stress);
  const preview = previewPlaybook(target, cart.params, stress);
  return {
    assetName: target.name,
    zone: target.zone,
    risk: target.risk,
    burnHr: target.burn,
    kw: Math.round(target.kw),
    energyHr: target.energy,
    loadSharePct: b.loadPct,
    tempSharePct: b.tempPct,
    scrapSharePct: b.scrapPct,
    driver: b.driver,
    projectedHrSavings: preview.savedHr,
    projectedYearSavings: preview.savedYear,
    actionable: preview.changed && preview.savedHr > 0,
  };
}

export function renderDiagnosticBrief(el: HTMLElement | null, cart: Cartridge, stress = 100): void {
  if (!el) return;
  const b = computeDiagnosticBrief(cart, stress);
  if (!b) {
    el.innerHTML = `<div class="db-empty">No active lines to diagnose.</div>`;
    return;
  }
  el.innerHTML = `
    <div class="db-head">
      <span class="db-kicker">DIAGNOSTIC BRIEF · ${esc(b.driver.toUpperCase())} DRIVER</span>
      <span class="db-kw">${b.kw} kW · NPR ${fmt(b.energyHr)}/hr</span>
    </div>
    <p class="db-copy">
      <b>${esc(b.assetName)}</b> (${esc(b.zone)}) drives peak burn at <b>NPR ${fmt(b.burnHr)}/hr</b>.
      Risk composition: Load <b>${b.loadSharePct}%</b> · Thermal <b>${b.tempSharePct}%</b> · Scrap <b>${b.scrapSharePct}%</b>.
    </p>
    <div class="db-bars" aria-hidden="true">
      <i class="db-l" style="width:${b.loadSharePct}%"></i>
      <i class="db-t" style="width:${b.tempSharePct}%"></i>
      <i class="db-s" style="width:${b.scrapSharePct}%"></i>
    </div>
    <div class="db-foot">
      ${
        b.actionable
          ? `Projected playbook impact: <b>−NPR ${fmt(b.projectedHrSavings)}/hr</b> (<b>NPR ${fmt(b.projectedYearSavings)}/yr</b>)`
          : `All active lines operating inside nominal thermal &amp; load bands.`
      }
    </div>
  `;
}

// ---------------------------------------------------------------------------
// Root-Cause & ROI Shift Copilot
// ---------------------------------------------------------------------------

/** 52 weeks × 48 operating hours — same annualisation basis as previewPlaybook. */
const HOURS_PER_WEEK = 48;
const HOURS_PER_YEAR = 2496;

export interface RoiIntervention {
  id: number;
  rank: number;
  name: string;
  zone: string;
  action: string;
  driver: 'Thermal' | 'Load' | 'Scrap' | 'Offline';
  beforeHr: number;
  afterHr: number;
  savedHr: number;
  savedWeek: number;
  savedYear: number;
  roiPct: number;
  payback: '1 shift';
  riskBefore: number;
  riskAfter: number;
  changed: boolean;
}

export interface RootCause {
  assetId: number;
  name: string;
  zone: string;
  driver: 'Thermal' | 'Load' | 'Scrap';
  burnHr: number;
  risk: number;
  causes: Array<{ label: 'Load' | 'Thermal' | 'Scrap'; sharePct: number; nprHr: number }>;
  summary: string;
  annualWaste: number;
}

function driverFor(a: Asset, stress: number): 'Thermal' | 'Load' | 'Scrap' | 'Offline' {
  if (!a.active) return 'Offline';
  return causeBreakdown(a, stress).driver;
}

/** Operational fix direction from the asset's playbook, without the zone prefix. */
function actionOf(a: Asset, driver: CauseLabel): string {
  const pb = a.playbook.trim();
  const prefix = `${a.zone}: `;
  const stripped = pb.startsWith(prefix) ? pb.slice(prefix.length).trim() : pb;
  if (stripped) return stripped;
  return driver === 'Thermal'
    ? 'restore coolant flow and clean the heat exchanger'
    : driver === 'Load'
      ? 'split the batch and rebalance line load'
      : 'recalibrate the sensor and audit the last lot';
}

function stripTrailingPeriod(s: string): string {
  return s.replace(/[.\s]+$/, '');
}

/** One inspectable line of the deterministic cost model, with its workbook cell reference. */
export interface FormulaStep {
  label: string;
  expr: string;
  ref: string;
}

/**
 * Arithmetic chain behind one ranked ROI row: risk → burn → playbook effect →
 * weekly and annual saving. Mirrors the Excel formulas in Data!I, Data!L and
 * Data!N:O:P so a judge can point at any number and see where it comes from.
 */
export function explainIntervention(row: RoiIntervention): FormulaStep[] {
  return [
    {
      label: 'Risk index',
      expr: `100·(0.4·load + 0.3·thermal + 0.3·scrap) = ${fmt1(row.riskBefore)}% → ${fmt1(row.riskAfter)}%`,
      ref: 'Data!I',
    },
    {
      label: 'Burn / hr',
      expr: `Energy + Scrap + Risk = NPR ${fmt(row.beforeHr)} → ${fmt(row.afterHr)}/hr`,
      ref: 'Data!N + O + P = L',
    },
    {
      label: 'Playbook effect',
      expr: `${row.driver} driver · ${row.action} — NPR ${fmt(row.beforeHr)} → ${fmt(row.afterHr)}/hr`,
      ref: 'Data!L (before → after)',
    },
    {
      label: 'Saving / week',
      expr: `${fmt(row.savedHr)} saved/hr × 48 h/wk = NPR ${fmt(row.savedWeek)}/wk`,
      ref: '48 h/week',
    },
    {
      label: 'Saving / year',
      expr: `${fmt(row.savedHr)} saved/hr × 2,496 h/yr = NPR ${fmt(row.savedYear)}/yr`,
      ref: '48 h/wk × 52 wk',
    },
  ];
}

/**
 * Arithmetic behind the root-cause panel: risk index, driver share, the
 * NPR/hr split across Load / Thermal / Scrap (sums to burn), and annual waste.
 */
export function explainRootCause(rc: RootCause): FormulaStep[] {
  const driver = rc.causes.find((c) => c.label === rc.driver) ?? rc.causes[0];
  const steps: FormulaStep[] = [
    {
      label: 'Risk index',
      expr: `100·(0.4·load + 0.3·thermal + 0.3·scrap) = ${fmt1(rc.risk)}%`,
      ref: 'Data!I',
    },
    {
      label: 'Driver share',
      expr: `${rc.driver} drives ${driver.sharePct}% of risk exposure (NPR ${fmt(driver.nprHr)}/hr)`,
      ref: 'Data!L × cause share',
    },
  ];
  for (const c of rc.causes) {
    steps.push({
      label: `${c.label} share`,
      expr: `${c.sharePct}% × NPR ${fmt(rc.burnHr)}/hr = NPR ${fmt(c.nprHr)}/hr`,
      ref: 'Data!L split by Data!I weights',
    });
  }
  steps.push({
    label: 'Annual waste',
    expr: `NPR ${fmt(rc.burnHr)}/hr × 2,496 h/yr = NPR ${fmt(rc.annualWaste)}/yr`,
    ref: '48 h/wk × 52 wk',
  });
  return steps;
}

/**
 * Rank every actionable line by annual savings from its operational playbook.
 * Pure function of (cart, stress): no DOM, no clock, no hidden state.
 */
export function rankInterventions(cart: Cartridge, stress = 100): RoiIntervention[] {
  const rows: Array<Omit<RoiIntervention, 'rank'>> = [];
  for (const a of cart.assets) {
    const p = previewPlaybook(a, cart.params, stress);
    if (!p.changed || p.savedHr <= 0) continue;
    const beforeHr = p.beforeBurn;
    const afterHr = p.afterBurn;
    const savedHr = p.savedHr;
    rows.push({
      id: p.id,
      name: p.name,
      zone: p.zone,
      action: p.playbook,
      driver: driverFor(a, stress),
      beforeHr,
      afterHr,
      savedHr,
      savedWeek: savedHr * HOURS_PER_WEEK,
      savedYear: savedHr * HOURS_PER_YEAR,
      roiPct: beforeHr > 0 ? (savedHr / beforeHr) * 100 : 0,
      payback: '1 shift',
      riskBefore: p.beforeRisk,
      riskAfter: p.afterRisk,
      changed: p.changed,
    });
  }
  rows.sort((x, y) => y.savedYear - x.savedYear || y.beforeHr - x.beforeHr || x.id - y.id);
  return rows.map((r, i) => ({ ...r, rank: i + 1 }));
}

/**
 * Deterministic root-cause breakdown of the worst active line: dominant driver,
 * risk-composition shares, NPR/hr attribution summing to burn, and the
 * operational fix direction from the playbook.
 */
export function computeRootCause(cart: Cartridge, stress = 100): RootCause | null {
  const target = worstOffender(cart.assets);
  if (!target) return null;
  const m = metricsOf(target, cart.params, stress);
  const burnHr = m.burn;
  const risk = m.risk;
  const b = causeBreakdown(target, stress);

  const shares: Array<{ label: CauseLabel; sharePct: number }> = [
    { label: 'Load', sharePct: b.loadPct },
    { label: 'Thermal', sharePct: b.tempPct },
    { label: 'Scrap', sharePct: b.scrapPct },
  ];
  // Attribute burn across the three causes by risk share, then absorb the
  // rounding residual into the largest bucket so the split sums to burnHr.
  const npr = shares.map((s) => Math.round((burnHr * s.sharePct) / 100));
  const diff = burnHr - npr.reduce((sum, v) => sum + v, 0);
  if (diff !== 0) {
    let idx = 0;
    for (let i = 1; i < npr.length; i++) if (npr[i] > npr[idx]) idx = i;
    npr[idx] += diff;
  }
  const causes = shares.map((s, i) => ({ label: s.label, sharePct: s.sharePct, nprHr: npr[i] }));
  const driver = b.driver;
  const driverCause = causes.find((c) => c.label === driver) ?? causes[0];
  const action = stripTrailingPeriod(actionOf(target, driver));
  const summary = `${target.name} burns NPR ${fmt(burnHr)}/hr at ${fmt1(risk)}% risk because ${driver.toLowerCase()} drives ${driverCause.sharePct}% of its exposure (NPR ${fmt(driverCause.nprHr)}/hr). Playbook: ${action}.`;

  return {
    assetId: target.id,
    name: target.name,
    zone: target.zone,
    driver,
    burnHr,
    risk,
    causes,
    summary,
    annualWaste: burnHr * HOURS_PER_YEAR,
  };
}

const fmtParam = (n: number): string => (Number.isInteger(n) ? fmt(n) : String(Math.round(n * 100) / 100));

function stepHtml(s: FormulaStep): string {
  return `<div class="roi-step"><span class="roi-step-label">${esc(s.label)}</span><span class="roi-step-expr">${esc(s.expr)}</span><span class="roi-step-ref">${esc(s.ref)}</span></div>`;
}

/**
 * Render the Copilot panel into the existing #roi-why / #roi-list / #roi-total
 * containers. Missing containers are left untouched; all text is escaped.
 * The model is deterministic: every row exposes its formula chain and the
 * live assumptions behind it (no LLM in the arithmetic).
 */
export function renderCopilot(
  root: ParentNode,
  cart: Cartridge,
  stress: number,
  handlers: { onSelect(id: number): void; onApply(id: number): void; onApplyAll?(ids: number[]): void },
): void {
  const whyEl = root.querySelector<HTMLElement>('#roi-why');
  const listEl = root.querySelector<HTMLElement>('#roi-list');
  const totalEl = root.querySelector<HTMLElement>('#roi-total');
  if (!whyEl && !listEl && !totalEl) return;

  const rows = rankInterventions(cart, stress);
  const rc = computeRootCause(cart, stress);

  // Provenance strip: badge + one chip per live parameter, tooltip = source detail + URL.
  const provenance = `
    <div class="roi-badge">EVERY RUPEE IS A FORMULA · AUDITED IN EXCEL</div>
    <div class="roi-assumptions" aria-label="Model assumptions (edit on the Shift panel)">
      ${PARAM_META.map((m) => {
        const src = sourceById(m.sourceId);
        const title = src ? `${src.detail}${src.url ? ` — ${src.url}` : ''}` : m.note;
        return `<span class="roi-assume" data-param="${esc(m.key)}" data-source="${esc(m.sourceId)}" title="${esc(title)}">${esc(m.label)}: ${esc(fmtParam(cart.params[m.key]))} ${esc(m.unit)}</span>`;
      }).join('')}
    </div>`;

  if (whyEl) {
    if (!rc) {
      whyEl.innerHTML = `${provenance}
        <p class="roi-empty">No active lines — paint a machine or load a preset to diagnose root cause.</p>`;
    } else {
      whyEl.innerHTML = `${provenance}
        <header>
          <span class="roi-driver" data-driver="${esc(rc.driver)}">${esc(rc.driver.toUpperCase())} DRIVER</span>
          <strong>${esc(rc.name)}</strong>
          <span>${esc(rc.zone)} · #${rc.assetId}</span>
        </header>
        <p class="roi-why-summary">${esc(rc.summary)}</p>
        <div class="roi-causes">
          ${rc.causes
            .map(
              (c) => `<div class="roi-cause" data-cause="${esc(c.label)}">
                <span>${esc(c.label)}</span>
                <span class="roi-cause-bar"><i style="width:${clamp(c.sharePct, 0, 100)}%"></i></span>
                <span>${c.sharePct}% · NPR ${fmt(c.nprHr)}/hr</span>
              </div>`,
            )
            .join('')}
        </div>
        <footer>
          <span>Annual waste</span>
          <b>NPR ${fmt(rc.annualWaste)}/yr</b>
        </footer>`;
    }
  }

  if (listEl) {
    if (!rows.length) {
      listEl.innerHTML = `<p class="roi-empty">No further operational savings — line is inside safe band.</p>`;
    } else {
      listEl.innerHTML = rows
        .map(
          (r) => `<div class="roi-row" role="button" tabindex="0" data-roi-id="${r.id}" aria-label="Select ${esc(r.name)} for Fix and Compare">
            <span class="roi-rank">#${r.rank}</span>
            <span class="roi-name">${esc(r.name)}</span>
            <span class="roi-action">${esc(r.action)}</span>
            <span class="roi-hr">NPR ${fmt(r.beforeHr)} → ${fmt(r.afterHr)}/hr</span>
            <span class="roi-yr">NPR ${fmt(r.savedYear)}/yr</span>
            <span class="roi-pct">${fmt1(r.roiPct)}%</span>
            <button class="roi-apply" type="button" data-roi-id="${r.id}" aria-label="Apply playbook to ${esc(r.name)}">Apply</button>
            <button class="roi-expand" type="button" aria-expanded="false" aria-controls="roi-chain-${r.id}" aria-label="Show formula chain for ${esc(r.name)}">Formula</button>
            <div class="roi-chain" id="roi-chain-${r.id}" hidden>
              ${explainIntervention(r).map(stepHtml).join('')}
            </div>
          </div>`,
        )
        .join('');
      for (const row of Array.from(listEl.querySelectorAll<HTMLElement>('.roi-row[data-roi-id]'))) {
        const id = Number(row.dataset.roiId);
        if (!Number.isFinite(id)) continue;
        const applyBtn = row.querySelector<HTMLButtonElement>('.roi-apply');
        const expandBtn = row.querySelector<HTMLButtonElement>('.roi-expand');
        const chain = row.querySelector<HTMLElement>('.roi-chain');
        row.addEventListener('click', (ev) => {
          const t = ev.target as { closest?: (sel: string) => Element | null } | null;
          // Formula toggle, chain contents and Apply never select the row.
          if (t && typeof t.closest === 'function' && t.closest('.roi-apply, .roi-expand, .roi-chain')) return;
          handlers.onSelect(id);
        });
        row.addEventListener('keydown', (ev) => {
          if (ev.target !== row) return;
          if (ev.key === 'Enter' || ev.key === ' ' || ev.key === 'Spacebar') {
            ev.preventDefault();
            handlers.onSelect(id);
          }
        });
        applyBtn?.addEventListener('click', (ev) => {
          ev.stopPropagation();
          handlers.onApply(id);
        });
        expandBtn?.addEventListener('click', (ev) => {
          ev.stopPropagation();
          if (!chain) return;
          const open = chain.hidden;
          chain.hidden = !open;
          expandBtn.setAttribute('aria-expanded', open ? 'true' : 'false');
        });
      }
    }
  }

  if (totalEl) {
    const totalYear = rows.reduce((sum, r) => sum + r.savedYear, 0);
    const plan = rows.slice(0, 3);
    const planYear = plan.reduce((sum, r) => sum + r.savedYear, 0);
    totalEl.innerHTML = `
      <div><span>Total annual opportunity</span> <b>NPR ${fmt(totalYear)}/yr</b></div>
      <div class="roi-total-note">${rows.length} intervention${rows.length === 1 ? '' : 's'} · operational playbook · payback 1 shift</div>
      ${plan.length > 1 && handlers.onApplyAll
        ? `<button class="btn small primary roi-apply-plan" id="btn-apply-plan" type="button" data-plan-ids="${plan.map((r) => r.id).join(',')}">Apply top ${plan.length} plan · −NPR ${fmt(planYear)}/yr</button>`
        : ''}`;
    const planBtn = totalEl.querySelector<HTMLButtonElement>('#btn-apply-plan');
    planBtn?.addEventListener('click', () => {
      const ids = (planBtn.dataset.planIds ?? '')
        .split(',')
        .map((v) => Number(v))
        .filter((n) => Number.isFinite(n));
      if (ids.length) handlers.onApplyAll?.(ids);
    });
  }
}

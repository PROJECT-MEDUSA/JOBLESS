// Printable shift receipt — the one-pager you hand a judge or a plant owner.
// Pure string builder: every number comes from the deterministic model; no DOM
// access, no network, no AI. Printed via @media print on #brief-sheet.

import { ANNUAL_HOURS, ANNUAL_HOURS_NOTE, sourcesFor } from '../sources';
import { metricsOf, worstOffender, type Cartridge } from '../types';
import { computeAlerts, computeSensitivity } from './analysis';
import { computeDiagnosticBrief, previewPlaybook, rankInterventions } from './shift-lab';

export interface BriefOptions {
  parity?: { ok: boolean; checked: number } | null;
  checks?: { ok: number; total: number } | null;
  date?: string;
}

const fmt = (n: number): string => Math.round(n).toLocaleString('en-US');
const fmt1 = (n: number): string => (Math.round(n * 10) / 10).toFixed(1);
const esc = (v: unknown): string =>
  String(v ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]!));

export function buildBriefHtml(cart: Cartridge, opts: BriefOptions = {}): string {
  const p = cart.params;
  const date = opts.date ?? new Date().toISOString().slice(0, 10);
  const assets = cart.assets;
  const derived = assets.map((a) => ({ a, m: metricsOf(a, p, 100) }));
  const total = derived.reduce((s, d) => s + d.m.burn, 0);
  const active = derived.filter((d) => d.a.active).length;
  const db = computeDiagnosticBrief(cart, 100);
  const worst = worstOffender(assets);
  const worstFix = worst ? previewPlaybook(worst, p, 100) : null;
  const fixes = assets.map((a) => previewPlaybook(a, p, 100));
  const afterAll = fixes.reduce((s, f) => s + f.afterBurn, 0);
  const savedAll = Math.max(0, total - afterAll);
  const roi = rankInterventions(cart).slice(0, 3);
  const src = sourcesFor(cart);
  const tariffDetail = src.find((s) => s.id === 'nea-tariff-2078')?.detail ?? '';
  const tariffLead = tariffDetail ? `${tariffDetail.split('. ')[0]}.` : '';
  const alerts = computeAlerts(cart, 100);
  const sens = computeSensitivity(cart, 30, 100);
  const alertLine = alerts.length
    ? alerts
        .slice(0, 4)
        .map((a) => `${esc(a.title)}`)
        .join(' · ')
    : 'No threshold breached — every active line is inside the safe band.';
  const sensLine = sens.base > 0
    ? `${sens.rows
        .filter((r) => r.swing > 0)
        .map((r) => `${esc(r.label)} ±NPR ${fmt(r.swing)}/hr`)
        .join(' · ')} · all four: −30% → NPR ${fmt(sens.stackedLow)}/hr, +30% → NPR ${fmt(sens.stackedHigh)}/hr`
    : '';

  const roiRows = roi.length
    ? roi
        .map(
          (r, i) => `<tr>
            <td class="num">${i + 1}</td>
            <td><b>${esc(r.name)}</b><span class="sub">${esc(r.zone)} · ${esc(r.action)}</span></td>
            <td class="num">${fmt(r.beforeHr)}</td>
            <td class="num">${fmt(r.afterHr)}</td>
            <td class="num ok">−${fmt(r.savedHr)}/hr</td>
            <td class="num ok">−NPR ${fmt(r.savedYear)}/yr</td>
          </tr>`,
        )
        .join('')
    : '<tr><td colspan="6">No row sits outside the safe operating band — nothing to fix right now.</td></tr>';

  const sourceRows = src
    .map((s) => `<li><b>${esc(s.label)}</b>${s.url ? ` — <span class="url">${esc(s.url)}</span>` : ''} <span class="sub">(checked ${esc(s.accessed)})</span></li>`)
    .join('');

  const parityLine = opts.parity
    ? `Re-verified in the browser: <b>${opts.parity.checked} cells checked, ${opts.parity.ok ? '0 mismatches' : 'MISMATCHES FOUND'}</b>.`
    : '';
  const checkLine = opts.checks ? `Export pre-flight + post-build checks: <b>${opts.checks.ok}/${opts.checks.total} passed</b>.` : '';

  return `<article class="brief-doc">
  <header class="brief-head">
    <div class="brief-kicker">PAPER TWIN · SHIFT RECEIPT</div>
    <h1>${esc(cart.title)}</h1>
    <div class="brief-meta">${esc(date)} · ${assets.length} machines · ${active} active · tariff NPR ${esc(p.tariffNprKwh)}/kWh · downtime NPR ${fmt(p.downtimeNprHr)}/hr · ${ANNUAL_HOURS} h/yr (${ANNUAL_HOURS_NOTE})</div>
  </header>

  <section class="brief-hero">
    <div><span>PLANT BURN</span><b>NPR ${fmt(total)}/hr</b><i>NPR ${fmt(total * ANNUAL_HOURS)}/yr at ${ANNUAL_HOURS} h</i></div>
    <div><span>WORST LINE</span><b>${db ? esc(db.assetName) : '—'}</b><i>${db ? `NPR ${fmt(db.burnHr)}/hr · ${fmt1(db.risk)}% risk · ${esc(db.driver)} driver` : 'no active machines'}</i></div>
    <div><span>FIX THE WORST</span><b>−NPR ${fmt(worstFix?.savedHr ?? 0)}/hr</b><i>−NPR ${fmt(worstFix?.savedYear ?? 0)}/yr${worstFix ? ` · ${esc(worstFix.name)}` : ''}</i></div>
    <div><span>FIX EVERY ROW</span><b>−NPR ${fmt(savedAll)}/hr</b><i>−NPR ${fmt(savedAll * ANNUAL_HOURS)}/yr</i></div>
  </section>

  <div class="brief-signals">
    <div><span>ALERTS NOW</span>${alertLine}</div>
    ${sensLine ? `<div><span>±30% SENSITIVITY</span>${sensLine}</div>` : ''}
  </div>

  <section>
    <h2>Top 3 actions by annual saving</h2>
    <table class="brief-table">
      <thead><tr><th>#</th><th>Machine · action</th><th>Now /hr</th><th>After /hr</th><th>Saved</th><th>Per year</th></tr></thead>
      <tbody>${roiRows}</tbody>
    </table>
  </section>

  <section>
    <h2>Assumptions</h2>
    <ul class="brief-assume">
      <li><b>Downtime</b> NPR ${fmt(p.downtimeNprHr)}/hr · <b>Tariff</b> NPR ${esc(p.tariffNprKwh)}/kWh (Data!T7) · <b>Output</b> ${fmt(p.unitsPerHr)} units/hr · <b>Margin</b> NPR ${esc(p.unitMarginNpr)}/unit</li>
      <li><b>Risk</b> = 100 × (0.4 × Load + 0.3 × Scrap + 0.3 × clamp((Temp − 25)/75)) · <b>Burn</b> = ROUND(kW × tariff) + ROUND(scrap% × units × margin) + ROUND(risk% × downtime)</li>
      <li><b>Apply-fix</b> (the workbook mirror): load ≤ 68%, temp 58–62 °C, scrap 1.0–1.4%, kW × 0.85 when a row changed, idle rows revived.</li>
      <li>${esc(tariffLead)}</li>
    </ul>
    <ul class="brief-sources">${sourceRows}</ul>
  </section>

  <section class="brief-proof">
    <h2>Proof</h2>
    <p>Every figure above is a live Excel formula in the exported workbook: Risk <b>Data!I</b>, Burn <b>Data!L</b>, the apply-fix mirror <b>Data!U:AE</b> and <b>Dashboard O9:Q15</b>. No macros, no add-ins, Excel 2007-safe. ${parityLine} ${checkLine}</p>
    <p class="sub">Generated offline in the browser. Deterministic arithmetic — no LLM touches any number.</p>
  </section>

  <footer class="brief-foot">
    <span>Paper Twin · Sheet-Engine v2 · Catalyst 2026, Biratnagar</span>
    <span>${esc(cart.id)} · ${esc(date)}</span>
  </footer>
</article>`;
}

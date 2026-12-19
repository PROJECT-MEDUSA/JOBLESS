/**
 * Written-card numbers panel.
 *
 * A judge draws a floor sketch and writes machine numbers on a paper sheet.
 * The team photographs the sheet in 01 Capture, then types the written values
 * here. The rows become a plain CSV and go through the same deterministic
 * parseCsv -> mergeCsv -> recompile path as any imported shift log. No new
 * arithmetic, no hidden defaults: every value on screen comes from the sheet.
 */
import type { Asset } from '../types';

export interface CardNumbersRow {
  name: string;
  load: number;
  temp: number;
  scrap: number;
  kw: number;
  active: 0 | 1;
}

export interface CardNumbersHooks {
  onApply: (csv: string, count: number) => void;
}

function esc(s: string): string {
  return s.replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]!);
}

function csvCell(s: string): string {
  return /[",\r\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
}

function num(v: unknown, fallback: number): number {
  const n = Number(v);
  return Number.isFinite(n) ? n : fallback;
}

/** Build the CSV text for the deterministic merge path (one row per machine). */
export function cardRowsToCsv(rows: CardNumbersRow[]): string {
  const head = 'machine,load,temp,scrap,kw,active';
  const lines = rows.map((r) => [csvCell(r.name), r.load, r.temp, r.scrap, r.kw, r.active].join(','));
  return [head, ...lines].join('\n');
}

export function renderCardNumbers(mount: HTMLElement, assets: Asset[], hooks: CardNumbersHooks): void {
  if (!assets.length) {
    mount.innerHTML =
      '<p class="hint">Build a twin from a sketch first — then type the numbers the judge wrote on the sheet.</p>';
    return;
  }

  const rows = assets
    .map((a) => {
      const field = (key: 'load' | 'temp' | 'scrap' | 'kw', label: string, unit: string) =>
        `<input type="number" inputmode="decimal" data-k="${key}" data-default="${a[key]}" value="${a[key]}" step="any" aria-label="${esc(a.name)} ${label} (${unit})">`;
      return (
        `<div class="cn-row" data-id="${a.id}" data-name="${esc(a.name)}">` +
        `<span class="cn-name" title="${esc(a.name)}">${esc(a.name)}</span>` +
        field('load', 'load', '%') +
        field('temp', 'temperature', '°C') +
        field('scrap', 'scrap', '%') +
        `<input type="number" inputmode="decimal" data-k="kw" data-default="${a.kw}" value="${a.kw}" step="any" aria-label="${esc(a.name)} power (kW)">` +
        `<select data-k="active" data-default="${a.active ? 1 : 0}" aria-label="${esc(a.name)} running (1 = on, 0 = off)">` +
        `<option value="1"${a.active ? ' selected' : ''}>1</option>` +
        `<option value="0"${a.active ? '' : ' selected'}>0</option>` +
        `</select>` +
        `</div>`
      );
    })
    .join('');

  mount.innerHTML =
    `<p class="hint">Type the numbers the judge wrote for each machine on the paper sheet. <b>On</b>: 1 = running, 0 = stopped. The four cost numbers live in <b>Cost model parameters</b> above.</p>` +
    `<div class="cn-wrap"><div class="cn-table" role="group" aria-label="Judge sheet numbers">` +
    `<div class="cn-head" aria-hidden="true"><span>Machine</span><span>Load %</span><span>Temp °C</span><span>Scrap %</span><span>kW</span><span>On</span></div>` +
    rows +
    `</div></div>` +
    `<div class="cn-actions"><button type="button" class="btn primary small" id="btn-card-apply">Apply card numbers →</button>` +
    `<span class="hint" id="card-apply-note">Same merge path as a CSV shift log.</span></div>`;

  const btn = mount.querySelector<HTMLButtonElement>('#btn-card-apply');
  btn?.addEventListener('click', () => {
    const out: CardNumbersRow[] = [];
    mount.querySelectorAll<HTMLElement>('.cn-row').forEach((row) => {
      const get = (k: string, fallback: number): number => {
        const el = row.querySelector<HTMLInputElement | HTMLSelectElement>(`[data-k="${k}"]`);
        return num(el?.value, fallback);
      };
      const d = (k: string, fallback: number): number => {
        const el = row.querySelector<HTMLInputElement | HTMLSelectElement>(`[data-k="${k}"]`);
        return num(el?.dataset.default, fallback);
      };
      out.push({
        name: row.dataset.name ?? 'Machine',
        load: Math.min(100, Math.max(0, get('load', d('load', 65)))),
        temp: Math.min(140, Math.max(-25, get('temp', d('temp', 50)))),
        scrap: Math.min(100, Math.max(0, get('scrap', d('scrap', 4)))),
        kw: Math.max(0, get('kw', d('kw', 30))),
        active: get('active', d('active', 1)) >= 0.5 ? 1 : 0,
      });
    });
    if (!out.length) return;
    hooks.onApply(cardRowsToCsv(out), out.length);
  });
}

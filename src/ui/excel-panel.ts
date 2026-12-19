/**
 * Live Excel bridge — Workbook-stage panel (lazy-loaded module).
 *
 * Mounted only when the Workbook stage opens (or at boot probe), so this code
 * and the bridge client stay off the initial bundle path. With no local bridge
 * running (`npm run excel`), the panel shows the offline state and every other
 * workbook proof keeps working.
 */
import {
  buildExcelExpected,
  bytesToBase64,
  compareExcelValues,
  fetchExcelHealth,
  mergePulledInputs,
  postExcelBridge,
  summarizeHeadline,
  type ExcelCheckResult,
  type ExcelCheckRow,
  type ExcelHealth,
  type PulledExcelInputs,
} from '../excel-bridge';
import type { Asset, Cartridge, Params } from '../types';

export interface ExcelPanelDeps {
  getCart: () => Cartridge | null;
  getDoc: () => { params: Params; assets: Asset[] } | null;
  buildWorkbook: () => Promise<{ bytes: Uint8Array; fileName: string }>;
  applyPulled: (merged: { params: Params; assets: Asset[]; changed: string[] }) => void;
  logAudit: (kind: 'import' | 'export', label: string, detail?: string) => void;
  toast: (msg: string, kind?: string) => void;
}

export interface ExcelPanelHandle {
  probe: () => Promise<void>;
}

function esc(s: string): string {
  return String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
}

export function mountExcelPanel(deps: ExcelPanelDeps): ExcelPanelHandle {
  let xlHealth: ExcelHealth | null = null;
  let xlProbing = false;
  let xlBusy = false;
  let xlOutFilled = false;
  // No automatic network call by default: a failed fetch would print a
  // "net::ERR_CONNECTION_REFUSED" line in the console for an optional feature.
  // The panel only auto-probes when the bridge answered before (remembered in
  // localStorage) or when an explicit endpoint override is set; otherwise the
  // user presses "Check bridge" once after starting `npm run excel`.
  const REMEMBER_KEY = 'paper-twin-excel-bridge-v1';
  const bridgeRemembered = (): boolean => {
    try {
      return localStorage.getItem(REMEMBER_KEY) === '1';
    } catch {
      return false;
    }
  };
  const rememberBridge = (on: boolean): void => {
    try {
      if (on) localStorage.setItem(REMEMBER_KEY, '1');
      else localStorage.removeItem(REMEMBER_KEY);
    } catch {
      /* storage unavailable — probing stays manual */
    }
  };
  const hasExplicitEndpoint = (): boolean => {
    const w = window as unknown as { __PT_EXCEL_ENDPOINT__?: string };
    return typeof w.__PT_EXCEL_ENDPOINT__ === 'string' && w.__PT_EXCEL_ENDPOINT__.length > 0;
  };

  const xlWrite = (html: string): void => {
    const out = document.querySelector<HTMLElement>('#excel-out');
    if (!out) return;
    out.innerHTML = html;
    xlOutFilled = true;
  };

  const xlIdle = (html: string): void => {
    const out = document.querySelector<HTMLElement>('#excel-out');
    if (!out || xlOutFilled) return;
    out.innerHTML = html;
  };

  function syncExcelUi(): void {
    const openBtn = document.querySelector<HTMLButtonElement>('#btn-xl-open');
    const verifyBtn = document.querySelector<HTMLButtonElement>('#btn-xl-verify');
    const pullBtn = document.querySelector<HTMLButtonElement>('#btn-xl-pull');
    const closeBtn = document.querySelector<HTMLButtonElement>('#btn-xl-close');
    const retryBtn = document.querySelector<HTMLButtonElement>('#btn-xl-retry');
    const chip = document.querySelector<HTMLElement>('#xl-status');
    const h = xlHealth;
    const ready = Boolean(h && h.available && !xlBusy);
    if (openBtn) openBtn.disabled = !ready;
    if (verifyBtn) verifyBtn.disabled = !ready;
    if (pullBtn) pullBtn.disabled = !(ready && h?.live);
    if (closeBtn) closeBtn.disabled = !(ready && h?.live);
    if (retryBtn) retryBtn.disabled = xlProbing || xlBusy;
    if (chip) {
      let text = 'EXCEL BRIDGE OFFLINE';
      let cls = 'off';
      if (xlBusy) {
        text = 'EXCEL BRIDGE · WORKING…';
        cls = 'busy';
      } else if (h?.available) {
        text = `EXCEL ${h.excel ?? ''} · BRIDGE READY${h.live ? ' · FILE OPEN' : ''}`.replace(/\s+/g, ' ').trim();
        cls = 'ready';
      } else if (h) {
        text = 'BRIDGE UP · EXCEL NOT FOUND';
        cls = 'off';
      }
      chip.textContent = text;
      chip.classList.toggle('ready', cls === 'ready');
      chip.classList.toggle('busy', cls === 'busy');
    }
    if (xlBusy) return;
    if (!h) {
      xlIdle(
        '<p class="parity-idle">Bridge offline — run <code>npm run excel</code> in a second terminal, then press <b>Check bridge</b>. Everything else on this page works without it.</p>',
      );
    } else if (!h.available) {
      xlIdle(
        '<p class="parity-idle">The bridge is running but desktop Excel was not found on this machine. The in-app parity and recalc proofs work without it.</p>',
      );
    } else {
      xlIdle(
        `<p class="parity-idle">Excel ${esc(h.excel ?? '')} is reachable${h.live ? ` · <b>${esc(h.live.name)}</b> is open in Excel` : ''}. Press <b>Open in Excel</b> to hand this workbook to desktop Excel, or <b>Verify in Excel</b> to recalculate it there and compare every checked cell.</p>`,
      );
    }
  }

  async function probe(): Promise<void> {
    if (xlProbing) return;
    xlProbing = true;
    syncExcelUi();
    try {
      // One retry: the very first /excel/health may race a cold bridge start.
      let health = await fetchExcelHealth();
      if (!health) {
        await new Promise((r) => setTimeout(r, 600));
        health = await fetchExcelHealth();
      }
      const wasLive = xlHealth?.live?.name ?? null;
      xlHealth = health;
      if (health) rememberBridge(true);
      if ((health?.live?.name ?? null) !== wasLive) xlOutFilled = false;
    } finally {
      xlProbing = false;
      syncExcelUi();
    }
  }

  function renderStats(stats: Array<{ label: string; value: string }>): string {
    if (!stats.length) return '';
    return `<div class="xl-stats">${stats.map((s) => `<div class="xl-stat"><span>${esc(s.label)}</span><b>${esc(s.value)}</b></div>`).join('')}</div>`;
  }

  function renderCheck(cmp: ExcelCheckResult, excel: string, fileName: string, live: boolean): string {
    const ok = cmp.mismatches === 0;
    const keyRefs = new Set([
      'Data!T14',
      'Data!T16',
      'Data!T17',
      'Data!T18',
      'Data!T11',
      'Dashboard!B5',
      'Dashboard!P11',
      'Dashboard!P12',
      'Dashboard!P13',
      'Dashboard!P15',
    ]);
    const bad = cmp.rows.filter((r) => !r.ok);
    const key = cmp.rows.filter((r) => r.ok && keyRefs.has(r.ref));
    const rowHtml = (r: ExcelCheckRow): string =>
      `<tr class="${r.ok ? '' : 'bad'}"><td class="mono">${esc(r.ref)}</td><td>${esc(r.label)}</td><td class="num">${esc(r.excel)}</td><td class="num">${esc(r.js)}</td><td class="tick">${r.ok ? '✓' : '✗'}</td></tr>`;
    const table = (rows: ExcelCheckRow[]): string =>
      `<table class="recalc-table xl-table"><thead><tr><th>Cell</th><th>What</th><th>Excel ${esc(excel)}</th><th>JS twin</th><th></th></tr></thead><tbody>${rows
        .map(rowHtml)
        .join('')}</tbody></table>`;
    const how = live
      ? `${esc(fileName)} — the workbook open in desktop Excel, full recalculation forced, values read back`
      : `${esc(fileName)} opened in a hidden Excel instance, full recalculation forced, values read back`;
    const badHead = live ? 'MISMATCH — Excel differs from the twin (Pull edits from Excel, or check the cells below)' : 'MISMATCH — Excel and the JS twin disagree';
    return `
      <div class="recalc-head ${ok ? 'ok' : 'bad'}">
        <b>${ok ? `Excel ${esc(excel)} = JS twin` : badHead}</b>
        <span>${cmp.passed}/${cmp.checked} cells agree · ${cmp.mismatches} mismatch${cmp.mismatches === 1 ? '' : 'es'} · ${how}</span>
      </div>
      ${bad.length ? table(bad.slice(0, 40)) : table(key)}
      ${bad.length ? '' : `<details class="xl-details"><summary>Show all ${cmp.checked} cells checked in Excel</summary>${table(cmp.rows)}</details>`}
      <p class="parity-idle">Checked in real Excel: rows H/I/L/N/O/P, apply-fix mirror AA/AE, empty-slot zeros, summary T11/T14/T16/T17/T18, Dashboard B5 and the P10:P15 fix block.</p>`;
  }

  async function runOpen(): Promise<void> {
    if (xlBusy || !deps.getCart()) return;
    xlBusy = true;
    xlOutFilled = true;
    syncExcelUi();
    xlWrite('<p class="parity-idle">Building the workbook and opening it in desktop Excel…</p>');
    try {
      const built = await deps.buildWorkbook();
      const res = await postExcelBridge<{ ok: boolean; error?: string; excel?: string; sheets?: string; values?: Record<string, unknown>; fileName?: string }>(
        '/excel/open',
        { fileName: built.fileName, dataBase64: bytesToBase64(built.bytes) },
      );
      if (!res.ok) throw new Error(res.error || 'Excel bridge failed');
      const name = res.fileName || built.fileName;
      xlHealth = xlHealth ? { ...xlHealth, live: { name } } : xlHealth;
      deps.logAudit('export', 'Opened in Excel', `${name} · Excel ${res.excel ?? ''}`);
      xlWrite(`
        <div class="recalc-head ok"><b>Opened in Excel ${esc(res.excel ?? '')}</b><span>${esc(name)} · ${esc(res.sheets ?? '')} · full recalculation forced · values read back from Excel</span></div>
        ${renderStats(summarizeHeadline(res.values))}
        <p class="parity-idle">Edit any amber cell in Excel (for example <code>Data!T7</code> tariff), press Enter, then hit <b>Pull edits from Excel</b> to re-price the twin from the workbook.</p>`);
      deps.toast(`Opened ${name} in Excel ${res.excel ?? ''}`);
    } catch (err) {
      xlWrite(`<div class="parity-bad"><b>Could not open Excel</b> · ${esc(err instanceof Error ? err.message : String(err))}</div>`);
    } finally {
      xlBusy = false;
      syncExcelUi();
    }
  }

  async function runVerify(): Promise<void> {
    const cart = deps.getCart();
    if (xlBusy || !cart) return;
    xlBusy = true;
    xlOutFilled = true;
    syncExcelUi();
    xlWrite('<p class="parity-idle">Opening the workbook in a hidden Excel instance, recalculating, and reading the cells back…</p>');
    try {
      const expected = buildExcelExpected(cart);
      const built = await deps.buildWorkbook();
      const res = await postExcelBridge<{ ok: boolean; error?: string; excel?: string; values?: Record<string, unknown>; live?: boolean }>('/excel/verify', {
        fileName: built.fileName,
        dataBase64: bytesToBase64(built.bytes),
        refs: expected.map((e) => e.ref),
      });
      if (!res.ok) throw new Error(res.error || 'Excel bridge failed');
      const cmp = compareExcelValues(res.values ?? {}, expected);
      xlWrite(renderCheck(cmp, res.excel ?? '', built.fileName, res.live === true));
      deps.logAudit('export', 'Verified in Excel', `${cmp.passed}/${cmp.checked} cells agree with Excel ${res.excel ?? ''}`);
      deps.toast(
        cmp.mismatches === 0 ? `Excel ${res.excel ?? ''} = JS twin · ${cmp.passed}/${cmp.checked} cells agree` : `Excel mismatch: ${cmp.mismatches} cell(s) differ`,
        cmp.mismatches === 0 ? '' : 'err',
      );
    } catch (err) {
      xlWrite(`<div class="parity-bad"><b>Excel verification failed</b> · ${esc(err instanceof Error ? err.message : String(err))}</div>`);
    } finally {
      xlBusy = false;
      syncExcelUi();
    }
  }

  async function runPull(): Promise<void> {
    const current = deps.getDoc();
    if (xlBusy || !current) return;
    xlBusy = true;
    xlOutFilled = true;
    syncExcelUi();
    xlWrite('<p class="parity-idle">Reading the edited inputs from the open Excel workbook…</p>');
    try {
      const res = await postExcelBridge<{
        ok: boolean;
        error?: string;
        excel?: string;
        attached?: boolean;
        params?: PulledExcelInputs['params'];
        rows?: PulledExcelInputs['rows'];
        values?: Record<string, unknown>;
      }>('/excel/read', {});
      if (!res.ok) throw new Error(res.error || 'Excel bridge failed');
      const merged = mergePulledInputs(current.params, current.assets, { params: res.params, rows: res.rows });
      if (merged.changed.length) {
        deps.applyPulled(merged);
        deps.logAudit('import', 'Pulled edits from Excel', merged.changed.slice(0, 6).join(' · '));
        deps.toast(`Twin re-priced from Excel · ${merged.changed.length} change${merged.changed.length === 1 ? '' : 's'}`);
      } else {
        deps.toast('Excel and the twin already agree — nothing to pull');
      }
      const detail = merged.changed.length
        ? `${esc(merged.changed.slice(0, 8).join(' · '))}${merged.changed.length > 8 ? ` · +${merged.changed.length - 8} more` : ''}`
        : 'The open workbook already matches the twin inputs.';
      xlWrite(`
        <div class="recalc-head ${merged.changed.length ? 'ok' : ''}"><b>${merged.changed.length ? 'Twin re-priced from Excel' : 'No changes to pull'}</b><span>${detail}</span></div>
        ${renderStats(summarizeHeadline(res.values))}
        <p class="parity-idle">Inputs read back from Excel ${esc(res.excel ?? '')} after a full recalculation — the twin now uses the same numbers as the workbook.</p>`);
    } catch (err) {
      xlWrite(`<div class="parity-bad"><b>Could not pull from Excel</b> · ${esc(err instanceof Error ? err.message : String(err))}</div>`);
    } finally {
      xlBusy = false;
      syncExcelUi();
    }
  }

  async function runClose(): Promise<void> {
    if (xlBusy) return;
    xlBusy = true;
    syncExcelUi();
    try {
      const res = await postExcelBridge<{ ok: boolean; error?: string; closed?: boolean; note?: string }>('/excel/close', {});
      if (!res.ok) throw new Error(res.error || 'Excel bridge failed');
      xlHealth = xlHealth ? { ...xlHealth, live: null } : xlHealth;
      xlOutFilled = false;
      deps.toast(res.closed ? 'Closed the Excel workbook' : res.note || 'Nothing to close');
    } catch (err) {
      deps.toast(`Could not close Excel: ${err instanceof Error ? err.message : String(err)}`, 'err');
    } finally {
      xlBusy = false;
      syncExcelUi();
    }
  }

  document.querySelector('#btn-xl-retry')?.addEventListener('click', () => void probe());
  document.querySelector('#btn-xl-open')?.addEventListener('click', () => void runOpen());
  document.querySelector('#btn-xl-verify')?.addEventListener('click', () => void runVerify());
  document.querySelector('#btn-xl-pull')?.addEventListener('click', () => void runPull());
  document.querySelector('#btn-xl-close')?.addEventListener('click', () => void runClose());
  syncExcelUi();
  if (bridgeRemembered() || hasExplicitEndpoint()) void probe();

  return { probe };
}

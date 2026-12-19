/**
 * Live Excel bridge — client side (optional, local-only).
 *
 * The bridge (server/excel-bridge.mjs, `npm run excel`) drives desktop Excel
 * over COM. This module holds the pure helpers (expected cells, diff, pull
 * merge) plus the thin fetch wrappers. The deterministic offline core never
 * calls any of this: with no bridge running, every helper here is unused and
 * the UI simply shows the bridge as offline.
 */
import { applyFixToAsset } from './export';
import { clamp, deriveAssets, sanitizeText, worstOffender, type Asset, type Cartridge, type Params } from './types';

export const EXCEL_BRIDGE_DEFAULT = 'http://127.0.0.1:8788';

export interface ExcelLiveInfo {
  name: string;
  file?: string;
  openedAt?: string;
}

export interface ExcelHealth {
  available: boolean;
  excel: string | null;
  live: ExcelLiveInfo | null;
  platform?: string;
}

export interface ExcelExpectedCell {
  ref: string;
  label: string;
  kind: 'num' | 'text';
  value: number | string;
  tol: number;
  digits: number;
}

export interface ExcelCheckRow {
  ref: string;
  label: string;
  kind: 'num' | 'text';
  excel: string;
  js: string;
  ok: boolean;
}

export interface ExcelCheckResult {
  rows: ExcelCheckRow[];
  checked: number;
  passed: number;
  mismatches: number;
}

export interface PulledExcelInputs {
  params?: Partial<Record<keyof Params, number>>;
  rows?: Array<{ id: number; load?: number; temp?: number; scrap?: number; kw?: number; active?: number }>;
}

export interface PulledMerge {
  params: Params;
  assets: Asset[];
  changed: string[];
}

export function excelBridgeBase(): string {
  const w = typeof window !== 'undefined' ? (window as unknown as { __PT_EXCEL_ENDPOINT__?: string }) : undefined;
  const raw = typeof w?.__PT_EXCEL_ENDPOINT__ === 'string' && w.__PT_EXCEL_ENDPOINT__ ? w.__PT_EXCEL_ENDPOINT__ : EXCEL_BRIDGE_DEFAULT;
  return String(raw).replace(/\/+$/, '');
}

export function bytesToBase64(bytes: Uint8Array): string {
  let binary = '';
  const chunk = 0x2000;
  for (let i = 0; i < bytes.length; i += chunk) {
    binary += String.fromCharCode(...bytes.subarray(i, Math.min(i + chunk, bytes.length)));
  }
  return btoa(binary);
}

export function formatExcelNumber(n: number, digits = 0): string {
  if (!Number.isFinite(n)) return '—';
  return n.toLocaleString('en-US', { minimumFractionDigits: digits, maximumFractionDigits: digits });
}

/** GET /excel/health — resolves null when no bridge answers (never throws). */
export async function fetchExcelHealth(base = excelBridgeBase(), timeoutMs = 2500): Promise<ExcelHealth | null> {
  try {
    const ctrl = typeof AbortController !== 'undefined' ? new AbortController() : null;
    const timer = ctrl ? setTimeout(() => ctrl.abort(), timeoutMs) : null;
    const res = await fetch(`${base}/excel/health`, { signal: ctrl?.signal ?? undefined, cache: 'no-store' });
    if (timer) clearTimeout(timer);
    if (!res.ok) return null;
    const j = (await res.json()) as Record<string, unknown>;
    if (!j || j.ok !== true || j.service !== 'paper-twin-excel') return null;
    const live = j.live && typeof j.live === 'object' ? (j.live as ExcelLiveInfo) : null;
    return {
      available: j.available === true,
      excel: typeof j.excel === 'string' ? j.excel : null,
      live: live && typeof live.name === 'string' ? live : null,
      platform: typeof j.platform === 'string' ? j.platform : undefined,
    };
  } catch {
    return null;
  }
}

/** POST JSON to the bridge; resolves `{ ok:false, error }` on any failure. */
export async function postExcelBridge<T extends Record<string, unknown>>(
  pathName: string,
  body: unknown,
  base = excelBridgeBase(),
  timeoutMs = 180_000,
): Promise<T> {
  try {
    const ctrl = typeof AbortController !== 'undefined' ? new AbortController() : null;
    const timer = ctrl ? setTimeout(() => ctrl.abort(), timeoutMs) : null;
    const res = await fetch(`${base}${pathName}`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(body),
      signal: ctrl?.signal ?? undefined,
    });
    if (timer) clearTimeout(timer);
    const j = (await res.json().catch(() => null)) as T | null;
    if (!j || typeof j !== 'object') return { ok: false, error: `bridge returned HTTP ${res.status}` } as unknown as T;
    return j;
  } catch (err) {
    return { ok: false, error: err instanceof Error ? err.message : String(err) } as unknown as T;
  }
}

/**
 * The cells "Verify in Excel" reads back from the workbook and compares with
 * the JS model. Mirrors verifyWorkbookParity(): rows H/I/L/N/O/P + apply-fix
 * AA/AE, placeholder zeros, summary T11/T14/T16/T17/T18, Dashboard B5 + P10:P15.
 */
export function buildExcelExpected(cart: Cartridge): ExcelExpectedCell[] {
  const params: Params = {
    downtimeNprHr: clamp(cart.params.downtimeNprHr, 0, 1e9),
    tariffNprKwh: clamp(cart.params.tariffNprKwh, 0, 1e6),
    unitsPerHr: clamp(cart.params.unitsPerHr, 0, 1e9),
    unitMarginNpr: clamp(cart.params.unitMarginNpr, 0, 1e9),
  };
  const norm: Asset[] = cart.assets.map((a) => ({
    ...a,
    name: sanitizeText(a.name, 24) || `Asset ${a.id}`,
    zone: sanitizeText(a.zone, 16) || 'Plant',
    playbook: sanitizeText(a.playbook, 64) || `${sanitizeText(a.zone, 16) || 'Plant'}: inspect before next batch`,
    load: clamp(a.load, 0, 100),
    temp: clamp(a.temp, -25, 140),
    scrap: clamp(a.scrap, 0, 100),
    kw: clamp(a.kw, 0, 500),
    active: (a.active ? 1 : 0) as 0 | 1,
    nearestRailT: Math.round(clamp(a.nearestRailT, 0, 100)),
  }));
  const derived = deriveAssets(norm, params, 100);
  const byId = new Map(derived.map((a) => [a.id, a]));
  const rows = Math.min(norm.length, 40);
  const out: ExcelExpectedCell[] = [];
  const push = (ref: string, label: string, value: number, tol: number, digits: number): void => {
    out.push({ ref, label, kind: 'num', value, tol, digits });
  };
  for (let i = 0; i < rows; i++) {
    const r = 6 + i;
    const a = norm[i];
    const m = byId.get(a.id)!;
    out.push({ ref: `Data!H${r}`, label: `${a.name} · active`, kind: 'num', value: a.active ? 1 : 0, tol: 0.001, digits: 0 });
    push(`Data!I${r}`, `${a.name} · risk`, m.risk, 0.11, 1);
    push(`Data!L${r}`, `${a.name} · burn NPR/hr`, m.burn, 0.51, 0);
    push(`Data!N${r}`, `${a.name} · energy`, m.energy, 0.51, 0);
    push(`Data!O${r}`, `${a.name} · scrap loss`, m.scrapLoss, 0.51, 0);
    push(`Data!P${r}`, `${a.name} · risk cost`, m.riskCost, 0.51, 0);
  }
  const fixedNorm = norm.map((a) => applyFixToAsset(a));
  const fixedById = new Map(deriveAssets(fixedNorm, params, 100).map((a) => [a.id, a]));
  for (let i = 0; i < rows; i++) {
    const r = 6 + i;
    const a = norm[i];
    const fm = fixedById.get(a.id)!;
    push(`Data!AA${r}`, `${a.name} · fix risk`, fm.risk, 0.11, 1);
    push(`Data!AE${r}`, `${a.name} · fix burn`, fm.burn, 0.51, 0);
  }
  for (let i = rows; i < 40; i++) {
    const r = 6 + i;
    push(`Data!L${r}`, `Row ${r} · burn (empty slot)`, 0, 0.51, 0);
    push(`Data!AE${r}`, `Row ${r} · fix burn (empty slot)`, 0, 0.51, 0);
  }
  const rowDerived = norm.slice(0, rows).map((a) => byId.get(a.id)!);
  const totalBurn = rowDerived.reduce((s, m) => s + m.burn, 0);
  const maxBurn = Math.max(0, ...rowDerived.map((m) => m.burn));
  const worstIdx = maxBurn > 0 ? rowDerived.findIndex((m) => m.burn === maxBurn) : -1;
  const worstName = worstIdx >= 0 ? norm[worstIdx].name : 'No active assets';
  const peakRisk = Math.max(0, ...rowDerived.map((m) => m.risk));
  const activeCount = norm.filter((a) => a.active).length;
  const fixedTotal = fixedNorm.reduce((s, a) => s + (fixedById.get(a.id)?.burn ?? 0), 0);
  const fixedPeak = Math.max(0, ...fixedNorm.map((a) => fixedById.get(a.id)?.risk ?? 0));
  const savedHr = Math.max(0, totalBurn - fixedTotal);
  out.push({ ref: 'Data!T14', label: 'Worst offender name', kind: 'text', value: worstName, tol: 0, digits: 0 });
  push('Data!T16', 'Worst offender burn', maxBurn, 0.51, 0);
  push('Data!T17', 'Plant burn NPR/hr', totalBurn, 0.51, 0);
  push('Data!T18', 'Peak risk', peakRisk, 0.11, 1);
  push('Data!T11', 'Active machines', activeCount, 0.01, 0);
  push('Dashboard!B5', 'Dashboard burn/hr', totalBurn, 0.51, 0);
  push('Dashboard!P10', 'Fix block · burn now', totalBurn, 0.51, 0);
  push('Dashboard!P11', 'Fix block · after fix', fixedTotal, 0.51, 0);
  push('Dashboard!P12', 'Fix block · saved/hr', savedHr, 0.51, 0);
  push('Dashboard!P13', 'Fix block · saved/yr', savedHr * 2496, 1.5, 0);
  push('Dashboard!P14', 'Fix block · peak risk now', peakRisk, 0.11, 1);
  push('Dashboard!P15', 'Fix block · peak risk after', fixedPeak, 0.11, 1);
  return out;
}

/** Compare the values Excel returned with the JS-model expectations. */
export function compareExcelValues(values: Record<string, unknown>, expected: ExcelExpectedCell[]): ExcelCheckResult {
  const rows: ExcelCheckRow[] = expected.map((e) => {
    const raw = values ? values[e.ref] : undefined;
    if (e.kind === 'text') {
      const ex = raw === null || raw === undefined ? '' : String(raw).trim();
      const want = String(e.value).trim();
      return { ref: e.ref, label: e.label, kind: e.kind, excel: ex || '—', js: want, ok: ex === want };
    }
    const ex = typeof raw === 'number' ? raw : raw === null || raw === undefined || raw === '' ? NaN : Number(raw);
    const want = Number(e.value);
    const ok = Number.isFinite(ex) && Math.abs(ex - want) <= e.tol + 1e-9;
    return {
      ref: e.ref,
      label: e.label,
      kind: e.kind,
      excel: Number.isFinite(ex) ? formatExcelNumber(ex, e.digits) : '—',
      js: formatExcelNumber(want, e.digits),
      ok,
    };
  });
  const passed = rows.filter((r) => r.ok).length;
  return { rows, checked: rows.length, passed, mismatches: rows.length - passed };
}

/**
 * Merge inputs read back from the open Excel workbook (Data!T6:T10 + rows D:H)
 * into the app's params/assets. Only real changes are reported in `changed`.
 */
export function mergePulledInputs(params: Params, assets: Asset[], pulled: PulledExcelInputs): PulledMerge {
  const nextParams: Params = { ...params };
  const changed: string[] = [];
  const p = pulled?.params ?? {};
  const takeParam = (key: keyof Params, max: number, label: string): void => {
    const raw = Number(p[key]);
    if (!Number.isFinite(raw)) return;
    const v = clamp(raw, 0, max);
    if (Math.abs(v - nextParams[key]) > 1e-9) {
      changed.push(`${label} ${nextParams[key]} → ${v}`);
      nextParams[key] = v;
    }
  };
  takeParam('downtimeNprHr', 100000, 'downtime');
  takeParam('tariffNprKwh', 100, 'tariff');
  takeParam('unitsPerHr', 100000, 'units/hr');
  takeParam('unitMarginNpr', 10000, 'margin');
  const rowById = new Map<number, { id: number; load?: number; temp?: number; scrap?: number; kw?: number; active?: number }>();
  for (const r of Array.isArray(pulled?.rows) ? pulled.rows : []) {
    const id = Number(r?.id);
    if (Number.isFinite(id)) rowById.set(id, r);
  }
  const nextAssets: Asset[] = assets.map((a) => {
    const r = rowById.get(a.id);
    if (!r) return a;
    const b: Asset = { ...a };
    const num = (v: unknown): number => (v === null || v === undefined || v === '' ? NaN : Number(v));
    const load = num(r.load);
    const temp = num(r.temp);
    const scrap = num(r.scrap);
    const kw = num(r.kw);
    const active = num(r.active);
    if (Number.isFinite(load)) b.load = clamp(load, 0, 100);
    if (Number.isFinite(temp)) b.temp = clamp(temp, -25, 140);
    if (Number.isFinite(scrap)) b.scrap = clamp(scrap, 0, 100);
    if (Number.isFinite(kw)) b.kw = clamp(kw, 0, 500);
    if (Number.isFinite(active)) b.active = (active ? 1 : 0) as 0 | 1;
    if (b.load !== a.load) changed.push(`${a.name} load ${a.load} → ${b.load}`);
    if (b.temp !== a.temp) changed.push(`${a.name} temp ${a.temp} → ${b.temp}`);
    if (b.scrap !== a.scrap) changed.push(`${a.name} scrap ${a.scrap} → ${b.scrap}`);
    if (b.kw !== a.kw) changed.push(`${a.name} kW ${a.kw} → ${b.kw}`);
    if (b.active !== a.active) changed.push(`${a.name} active ${a.active} → ${b.active}`);
    return b;
  });
  return { params: nextParams, assets: nextAssets, changed };
}

/** Short human summary of the headline cells Excel returned on open. */
export function summarizeHeadline(values: Record<string, unknown> | null | undefined): Array<{ label: string; value: string }> {
  const v = values ?? {};
  const n = (k: string): number => Number(v[k]);
  const has = (k: string): boolean => Number.isFinite(n(k));
  const out: Array<{ label: string; value: string }> = [];
  if (typeof v['Data!T14'] === 'string') out.push({ label: 'Worst offender', value: String(v['Data!T14']) });
  if (has('Data!T16')) out.push({ label: 'Worst burn', value: `NPR ${formatExcelNumber(n('Data!T16'))}/hr` });
  if (has('Data!T17')) out.push({ label: 'Plant burn', value: `NPR ${formatExcelNumber(n('Data!T17'))}/hr` });
  if (has('Dashboard!P11')) out.push({ label: 'After fix', value: `NPR ${formatExcelNumber(n('Dashboard!P11'))}/hr` });
  if (has('Dashboard!P12')) out.push({ label: 'Saved', value: `NPR ${formatExcelNumber(n('Dashboard!P12'))}/hr` });
  if (has('Dashboard!P13')) out.push({ label: 'Saved / yr', value: `NPR ${formatExcelNumber(n('Dashboard!P13'))}` });
  if (has('Dashboard!P14') && has('Dashboard!P15')) {
    out.push({ label: 'Peak risk', value: `${formatExcelNumber(n('Dashboard!P14'), 1)} → ${formatExcelNumber(n('Dashboard!P15'), 1)}` });
  }
  return out;
}

// Re-exported so callers can show the same "worst offender" label without importing types.
export function worstNameOf(assets: Asset[]): string {
  return worstOffender(assets)?.name ?? 'No active assets';
}

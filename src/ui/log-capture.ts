/**
 * Paper-slip reader panel for 01 Capture.
 *
 * Mounted into #cap-slip-panel. Model text is written via textContent.
 * Live reads go through aiReadLogImage; offline sample slips are cached JSON
 * files labelled "cached read — offline sample".
 */
import { IDS } from '../state/ids';
import type {
  CapturedLogDiff,
  LogField,
  LogVisionResponse,
  SlipSampleFile,
  VisionField,
} from '../state/types';
import type { Asset, Cartridge } from '../types';
import { rasterToCanvas } from '../capture';
import {
  LOGVISION_TIMEOUT_MS,
  aiReadLogImage,
  guardLogVision,
} from '../ai/logvision';
import {
  assetUrl,
  cameraSupported,
  imageToRaster,
  loadImage,
  startCamera,
} from '../samples';

export interface LogCaptureHooks {
  getCart(): Cartridge | null;
  onApply(diffs: CapturedLogDiff[]): void;
  toast(msg: string, kind?: '' | 'warn' | 'err'): void;
  logAudit?(kind: string, label: string, detail?: string): void;
}

export interface LogCaptureHandle {
  destroy(): void;
  loadSample(id: 'morning' | 'night'): Promise<void>;
  reset(): void;
}

type Tag = keyof HTMLElementTagNameMap;

const SAMPLE_FILES: Record<'morning' | 'night', string> = {
  morning: 'samples/slips/morning_normal.json',
  night: 'samples/slips/night_valve_diesel.json',
};

const SAMPLE_LABELS: Record<'morning' | 'night', string> = {
  morning: 'Morning Shift — Normal',
  night: 'Night Shift — Blow Moulder Valve Leak & Diesel Fallback',
};

const FIELD_META: Record<LogField, { label: string; unit: string; min: number; max: number }> = {
  load: { label: 'Load', unit: '%', min: 0, max: 100 },
  temp: { label: 'Temp', unit: '°C', min: -25, max: 140 },
  scrap: { label: 'Scrap', unit: '%', min: 0, max: 100 },
  kw: { label: 'Power', unit: 'kW', min: 0, max: 500 },
  active: { label: 'Status', unit: '', min: 0, max: 1 },
};

const ENTRY_ROWS: Array<{ key: keyof LogVisionResponse['entries'][number]; label: string }> = [
  { key: 'asset_name', label: 'Machine' },
  { key: 'asset_id', label: 'Machine ID' },
  { key: 'load_pct', label: 'Load %' },
  { key: 'temp_c', label: 'Temp °C' },
  { key: 'scrap_pct', label: 'Scrap %' },
  { key: 'kw', label: 'Power kW' },
  { key: 'downtime_min', label: 'Downtime min' },
  { key: 'status', label: 'Status' },
  { key: 'notes', label: 'Notes' },
];

function make<K extends Tag>(tag: K, cls?: string, text?: string): HTMLElementTagNameMap[K] {
  const node = document.createElement(tag);
  if (cls) node.className = cls;
  if (text !== undefined) node.textContent = text;
  return node;
}

function isRecord(v: unknown): v is Record<string, unknown> {
  return !!v && typeof v === 'object' && !Array.isArray(v);
}

function normalizeName(s: string): string {
  return s
    .toLowerCase()
    .replace(/[^\p{L}\p{N}]+/gu, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

function normalizeDigits(s: string): string {
  return s.replace(/[०-९]/g, (d) => String('०१२३४५६७८९'.indexOf(d)));
}

function parseNumeric(v: unknown): number | null {
  if (typeof v === 'number') return Number.isFinite(v) ? v : null;
  if (typeof v !== 'string') return null;
  const raw = normalizeDigits(v).replace(/,/g, '').trim();
  if (!raw) return null;
  const n = Number(raw);
  return Number.isFinite(n) ? n : null;
}

function confBand(conf: number): { cls: 'high' | 'med' | 'low'; label: string } {
  if (conf >= 0.8) return { cls: 'high', label: 'High' };
  if (conf >= 0.5) return { cls: 'med', label: 'Medium' };
  return { cls: 'low', label: 'Low' };
}

function confBadge(conf: number): HTMLSpanElement {
  const safe = Number.isFinite(conf) ? Math.max(0, Math.min(1, conf)) : 0;
  const band = confBand(safe);
  return make('span', `conf-badge ${band.cls}`, `${band.label} ${Math.round(safe * 100)}%`);
}

function valueText(field: VisionField): string {
  if (field.value === null || field.value === undefined) return '—';
  const s = String(field.value).trim();
  return s ? s : '—';
}

function quoteText(field: VisionField): string {
  const q = (field.quote || '').trim();
  return q ? `“${q}”` : '';
}

function matchAsset(
  entry: LogVisionResponse['entries'][number],
  assets: readonly Asset[],
): Asset | undefined {
  if (!assets.length) return undefined;
  const nameVal = entry.asset_name.value;
  if (typeof nameVal === 'string' && nameVal.trim()) {
    const norm = normalizeName(nameVal);
    if (norm) {
      for (const a of assets) {
        if (normalizeName(a.name) === norm) return a;
      }
      let best: Asset | undefined;
      let bestLen = 0;
      for (const a of assets) {
        const known = normalizeName(a.name);
        if (!known) continue;
        if (known.includes(norm) || norm.includes(known)) {
          if (known.length > bestLen) {
            best = a;
            bestLen = known.length;
          }
        }
      }
      if (best) return best;
    }
  }
  const idVal = parseNumeric(entry.asset_id.value);
  if (idVal !== null && Number.isInteger(idVal)) {
    return assets.find((a) => a.id === idVal);
  }
  return undefined;
}

function buildDiffs(resp: LogVisionResponse, assets: readonly Asset[]): CapturedLogDiff[] {
  const out: CapturedLogDiff[] = [];
  const seen = new Set<string>();
  for (const entry of resp.entries) {
    const asset = matchAsset(entry, assets);
    if (!asset) continue;

    const push = (field: 'load' | 'temp' | 'scrap' | 'kw', vf: VisionField): void => {
      const meta = FIELD_META[field];
      const n = parseNumeric(vf.value);
      if (n === null) return;
      if (n < meta.min || n > meta.max) return;
      const before = asset[field];
      if (n === before) return;
      const key = `${asset.id}:${field}`;
      if (seen.has(key)) return;
      seen.add(key);
      out.push({
        machineId: asset.id,
        field,
        label: meta.label,
        unit: meta.unit,
        before,
        after: n,
        confidence: vf.confidence,
        quote: vf.quote,
        applied: false,
      });
    };

    push('load', entry.load_pct);
    push('temp', entry.temp_c);
    push('scrap', entry.scrap_pct);
    push('kw', entry.kw);

    // status → active only when clearly 0 / offline.
    const sv = entry.status.value;
    let offline = false;
    if (typeof sv === 'number') offline = sv === 0;
    else if (typeof sv === 'string') {
      const s = normalizeDigits(sv).trim().toLowerCase();
      offline = /^(0|off|offline|stopped|down|band|closed)$/.test(s) || /offline|stopped|बन्द/.test(s);
    }
    if (offline && asset.active !== 0) {
      const key = `${asset.id}:active`;
      if (!seen.has(key)) {
        seen.add(key);
        out.push({
          machineId: asset.id,
          field: 'active',
          label: FIELD_META.active.label,
          unit: '',
          before: asset.active,
          after: 0,
          confidence: entry.status.confidence,
          quote: entry.status.quote,
          applied: false,
        });
      }
    }
  }
  return out;
}

async function blobToDownscaledDataUrl(file: Blob): Promise<string> {
  if (typeof URL === 'undefined' || typeof URL.createObjectURL !== 'function') {
    throw new Error('Object URLs unavailable');
  }
  const url = URL.createObjectURL(file);
  try {
    const img = await loadImage(url);
    const raster = imageToRaster(img, 1600);
    const cv = document.createElement('canvas');
    rasterToCanvas(raster, cv);
    const dataUrl = cv.toDataURL('image/jpeg', 0.82);
    if (!/^data:image\//i.test(dataUrl)) throw new Error('Canvas could not encode the photo');
    return dataUrl;
  } finally {
    try {
      URL.revokeObjectURL(url);
    } catch {
      /* already revoked */
    }
  }
}

export function mountLogCapture(host: HTMLElement, hooks: LogCaptureHooks): LogCaptureHandle {
  const ac = new AbortController();
  const sig = { signal: ac.signal };
  const root = make('div', 'slip-panel');

  const on = (target: EventTarget, type: string, fn: (ev: Event) => void): void => {
    target.addEventListener(type, fn, sig);
  };

  // --- DOM -----------------------------------------------------------------
  const drop = make('div', 'slip-drop');
  drop.id = IDS.capSlipDrop;
  drop.setAttribute('role', 'button');
  drop.setAttribute('tabindex', '0');
  drop.setAttribute('aria-label', 'Drop or choose a shift-slip photo');
  const fileInput = make('input', 'slip-file-input');
  fileInput.id = IDS.capSlipFile;
  fileInput.type = 'file';
  fileInput.accept = 'image/*';
  fileInput.hidden = true;
  drop.append(
    make('div', 'slip-drop-title', 'Drop a shift-slip photo or click to browse'),
    make('div', 'slip-drop-sub', 'JPG / PNG · handwriting in English, नेपाली or Romanized Nepali'),
    fileInput,
  );

  const actions = make('div', 'slip-actions');
  const cameraBtn = make('button', 'ai-btn', 'Use camera');
  cameraBtn.id = IDS.capSlipCamera;
  cameraBtn.type = 'button';
  const samples = make('div', 'slip-samples');
  const sampleMorning = make('button', 'ai-btn', 'Morning Shift — Normal');
  sampleMorning.id = IDS.capSlipSampleMorning;
  sampleMorning.type = 'button';
  const sampleNight = make('button', 'ai-btn', 'Night Shift — Blow Moulder Valve Leak & Diesel Fallback');
  sampleNight.id = IDS.capSlipSampleNight;
  sampleNight.type = 'button';
  samples.append(sampleMorning, sampleNight);
  actions.append(cameraBtn, samples);

  const camBox = make('div', 'slip-cam');
  camBox.hidden = true;
  const videoEl = make('video', 'slip-cam-video');
  videoEl.muted = true;
  videoEl.playsInline = true;
  const camRow = make('div', 'ai-row');
  const captureBtn = make('button', 'ai-btn primary', 'Capture photo');
  captureBtn.type = 'button';
  const closeCamBtn = make('button', 'ai-btn', 'Close camera');
  closeCamBtn.type = 'button';
  camRow.append(captureBtn, closeCamBtn);
  camBox.append(videoEl, camRow);

  const preview = make('img', 'slip-preview');
  preview.id = IDS.capSlipPreview;
  preview.alt = 'Selected shift slip preview';
  preview.hidden = true;

  const statusRow = make('div', 'slip-status-row');
  const statusEl = make('div', 'slip-status', 'No slip loaded — upload a photo or pick a sample.');
  statusEl.id = IDS.capSlipStatus;
  statusEl.setAttribute('role', 'status');
  statusEl.dataset.state = 'offline';
  const sourceBadge = make('span', 'slip-source-badge');
  sourceBadge.hidden = true;
  statusRow.append(statusEl, sourceBadge);

  const loadingRow = make('div', 'loading-row');
  loadingRow.hidden = true;
  const cancelBtn = make('button', 'ai-btn cancel-btn', 'Cancel · use offline sample');
  cancelBtn.type = 'button';
  cancelBtn.dataset.role = 'cancel';
  loadingRow.append(cancelBtn);

  const jsonDetails = make('details', 'ai-sec slip-json');
  jsonDetails.id = IDS.capSlipJson;
  jsonDetails.hidden = true;
  const jsonSummary = make('summary', 'ai-sum', 'Strict JSON response');
  const jsonPre = make('pre', 'slip-json-pre');
  jsonDetails.append(jsonSummary, jsonPre);

  const fieldsEl = make('div', 'slip-fields');
  fieldsEl.id = IDS.capSlipFields;

  const diffWrap = make('div', 'slip-diff');
  diffWrap.id = IDS.capSlipDiff;

  const bottom = make('div', 'slip-actions slip-bottom');
  const applyBtn = make('button', 'ai-btn primary', 'Apply to 3D Twin');
  applyBtn.id = IDS.capSlipApply;
  applyBtn.type = 'button';
  applyBtn.disabled = true;
  const resetBtn = make('button', 'ai-btn', 'Reset');
  resetBtn.id = IDS.capSlipReset;
  resetBtn.type = 'button';
  bottom.append(applyBtn, resetBtn);

  root.append(
    drop,
    actions,
    camBox,
    preview,
    statusRow,
    loadingRow,
    jsonDetails,
    fieldsEl,
    diffWrap,
    bottom,
  );
  host.append(root);

  // --- State ---------------------------------------------------------------
  let response: LogVisionResponse | null = null;
  let source: 'live' | 'offline-sample' | null = null;
  let sourceLabel = '';
  let diffRows: Array<{ diff: CapturedLogDiff; input: HTMLInputElement; tr: HTMLTableRowElement }> = [];
  let inFlight: AbortController | null = null;
  let seq = 0;
  let destroyed = false;
  let camera: { stop(): void } | null = null;
  let sampleChoice: 'morning' | 'night' = 'night';

  const toast = (msg: string, kind?: '' | 'warn' | 'err'): void => {
    try {
      hooks.toast(msg, kind);
    } catch {
      /* host toast threw — never break the reader */
    }
  };
  const audit = (kind: string, label: string, detail?: string): void => {
    try {
      hooks.logAudit?.(kind, label, detail);
    } catch {
      /* audit is best-effort */
    }
  };
  const cartAssets = (): Asset[] => {
    try {
      const cart = hooks.getCart();
      return cart && Array.isArray(cart.assets) ? cart.assets : [];
    } catch {
      return [];
    }
  };

  const setStatus = (text: string, state: 'ready' | 'offline' | 'error'): void => {
    statusEl.textContent = text;
    statusEl.dataset.state = state;
  };

  const clearRead = (): void => {
    response = null;
    source = null;
    sourceLabel = '';
    diffRows = [];
    fieldsEl.replaceChildren();
    diffWrap.replaceChildren();
    jsonPre.textContent = '';
    jsonDetails.hidden = true;
    jsonDetails.open = false;
    sourceBadge.hidden = true;
    sourceBadge.textContent = '';
    sourceBadge.classList.remove('cached');
    applyBtn.disabled = true;
  };

  const resetPreview = (): void => {
    preview.hidden = true;
    preview.removeAttribute('src');
  };

  const clearOutput = (): void => {
    clearRead();
    resetPreview();
  };

  const stopCamera = (): void => {
    if (camera) {
      try {
        camera.stop();
      } catch {
        /* already stopped */
      }
      camera = null;
    }
    camBox.hidden = true;
  };

  const abortInFlight = (): void => {
    seq++;
    if (inFlight) {
      try {
        inFlight.abort();
      } catch {
        /* already aborted */
      }
      inFlight = null;
    }
  };

  const readRowValue = (diff: CapturedLogDiff, input: HTMLInputElement): number | null => {
    const meta = FIELD_META[diff.field];
    const n = parseNumeric(input.value);
    if (n === null) return null;
    if (diff.field === 'active') return n === 0 || n === 1 ? n : null;
    return n >= meta.min && n <= meta.max ? n : null;
  };

  const collectValidDiffs = (): CapturedLogDiff[] => {
    const out: CapturedLogDiff[] = [];
    for (const row of diffRows) {
      if (row.diff.applied) continue;
      const n = readRowValue(row.diff, row.input);
      if (n === null) continue;
      row.diff.after = n;
      out.push(row.diff);
    }
    return out;
  };

  const updateApplyEnabled = (): void => {
    applyBtn.disabled = !loadingRow.hidden || collectValidDiffs().length === 0;
  };

  const renderFields = (resp: LogVisionResponse, isSample: boolean): void => {
    fieldsEl.replaceChildren();
    const head = make('div', 'slip-fields-head');
    head.append(make('span', 'slip-fields-title', 'Extracted fields'));
    head.append(
      make(
        'span',
        `slip-source-badge${isSample ? ' cached' : ''}`,
        isSample ? 'cached read — offline sample' : 'live AI read',
      ),
    );
    fieldsEl.append(head);

    const fieldRow = (label: string, vf: VisionField): HTMLDivElement => {
      const row = make('div', 'slip-field');
      row.append(make('span', 'slip-field-label', label));
      row.append(make('span', 'slip-field-val', valueText(vf)));
      row.append(confBadge(vf.confidence));
      const q = quoteText(vf);
      if (q) row.append(make('span', 'slip-field-quote', q));
      return row;
    };

    const shiftGroup = make('div', 'slip-field-group');
    shiftGroup.append(make('div', 'slip-field-group-head', 'Shift'));
    shiftGroup.append(
      fieldRow('Date', resp.shift.date),
      fieldRow('Shift', resp.shift.shift_name),
      fieldRow('Supervisor', resp.shift.supervisor),
    );
    fieldsEl.append(shiftGroup);

    resp.entries.forEach((entry, i) => {
      const group = make('div', 'slip-field-group');
      group.append(
        make('div', 'slip-field-group-head', `Entry ${i + 1} · ${valueText(entry.asset_name)}`),
      );
      for (const spec of ENTRY_ROWS) {
        group.append(fieldRow(spec.label, entry[spec.key]));
      }
      fieldsEl.append(group);
    });

    if (resp.events.length) {
      const evGroup = make('div', 'slip-field-group');
      evGroup.append(make('div', 'slip-field-group-head', 'Events'));
      for (const ev of resp.events) {
        const row = make('div', 'slip-field slip-event');
        row.append(make('span', 'slip-field-label', ev.kind));
        const mag = valueText(ev.magnitude);
        const unit = valueText(ev.unit);
        const summary = `${valueText(ev.asset_name)} · ${mag}${unit !== '—' ? ` ${unit}` : ''}`;
        row.append(make('span', 'slip-field-val', summary));
        row.append(confBadge(Math.max(ev.asset_name.confidence, ev.magnitude.confidence)));
        const q = quoteText(ev.note) || quoteText(ev.asset_name);
        if (q) row.append(make('span', 'slip-field-quote', q));
        evGroup.append(row);
      }
      fieldsEl.append(evGroup);
    }

    if (resp.warnings && resp.warnings.length) {
      fieldsEl.append(make('div', 'slip-warnings', `Warnings: ${resp.warnings.join(' · ')}`));
    }
  };

  const renderDiff = (diffs: CapturedLogDiff[]): void => {
    diffWrap.replaceChildren();
    diffRows = [];
    if (!response) return;
    if (!diffs.length) {
      diffWrap.append(
        make(
          'p',
          'ai-note',
          'No applicable field changes — values already match the twin, or the fields were unreadable.',
        ),
      );
      return;
    }

    const table = make('table', 'slip-diff-table');
    const thead = make('thead');
    const headRow = make('tr');
    for (const h of ['Machine', 'Field', 'Current → New', 'Confidence', 'Quote']) {
      headRow.append(make('th', undefined, h));
    }
    thead.append(headRow);
    table.append(thead);

    const tbody = make('tbody');
    const assets = cartAssets();
    for (const diff of diffs) {
      const meta = FIELD_META[diff.field];
      const asset = assets.find((a) => a.id === diff.machineId);
      const tr = make('tr');
      tr.dataset.machine = String(diff.machineId);
      tr.dataset.field = diff.field;

      const tdMachine = make('td', 'slip-diff-machine', asset ? `${asset.name} (#${asset.id})` : `#${diff.machineId}`);
      const tdField = make('td', undefined, diff.unit ? `${diff.label} (${diff.unit})` : diff.label);

      const tdVal = make('td', 'slip-diff-new');
      const beforeText = diff.unit ? `${diff.before} ${diff.unit}` : String(diff.before);
      tdVal.append(
        make('span', 'slip-diff-before', beforeText),
        make('span', 'slip-diff-arrow', ' → '),
      );
      const input = make('input', 'slip-diff-input');
      input.type = 'number';
      input.step = diff.field === 'active' ? '1' : 'any';
      input.min = String(meta.min);
      input.max = String(meta.max);
      input.value = String(diff.after);
      input.setAttribute(
        'aria-label',
        `New ${diff.label} for ${asset ? asset.name : `machine ${diff.machineId}`}`,
      );
      on(input, 'input', () => {
        const n = readRowValue(diff, input);
        if (n === null) {
          input.classList.add('invalid');
          input.setAttribute('aria-invalid', 'true');
        } else {
          input.classList.remove('invalid');
          input.removeAttribute('aria-invalid');
          diff.after = n;
        }
        updateApplyEnabled();
      });
      tdVal.append(input);

      const tdConf = make('td');
      tdConf.append(confBadge(diff.confidence));
      const tdQuote = make('td', 'slip-diff-quote', diff.quote || '—');

      tr.append(tdMachine, tdField, tdVal, tdConf, tdQuote);
      tbody.append(tr);
      diffRows.push({ diff, input, tr });
    }
    table.append(tbody);
    diffWrap.append(table);
  };

  const showResponse = (
    resp: LogVisionResponse,
    src: 'live' | 'offline-sample',
    label: string,
    jsonPayload: unknown,
  ): void => {
    response = resp;
    source = src;
    sourceLabel = label;
    jsonPre.textContent = JSON.stringify(jsonPayload, null, 2);
    jsonDetails.hidden = false;
    jsonDetails.open = false;
    jsonSummary.textContent =
      src === 'offline-sample'
        ? 'Strict JSON response — cached read (offline sample)'
        : 'Strict JSON response — live AI read';
    sourceBadge.hidden = false;
    sourceBadge.textContent = src === 'offline-sample' ? 'cached read — offline sample' : 'live AI read';
    sourceBadge.classList.toggle('cached', src === 'offline-sample');
    renderFields(resp, src === 'offline-sample');
    const diffs = buildDiffs(resp, cartAssets());
    renderDiff(diffs);
    updateApplyEnabled();
  };

  // --- Live photo flow -----------------------------------------------------
  const processLive = async (dataUrl: string): Promise<void> => {
    if (destroyed) return;
    abortInFlight();
    stopCamera();
    const mySeq = seq;
    const ctrl = new AbortController();
    inFlight = ctrl;
    clearRead();
    preview.src = dataUrl;
    preview.hidden = false;
    setStatus('Reading paper… (18 s timeout)', 'ready');
    loadingRow.hidden = false;
    applyBtn.disabled = true;

    const assets = cartAssets();
    let result: Awaited<ReturnType<typeof aiReadLogImage>>;
    try {
      result = await aiReadLogImage(dataUrl, {
        assetNames: assets.map((a) => a.name),
        signal: ctrl.signal,
        timeoutMs: LOGVISION_TIMEOUT_MS,
      });
    } catch (err) {
      result = {
        ok: false,
        response: null,
        error: err instanceof Error ? err.message : 'AI log read failed',
        elapsedMs: 0,
      };
    }
    if (destroyed || mySeq !== seq) return; // superseded or cancelled
    if (inFlight === ctrl) inFlight = null;
    loadingRow.hidden = true;

    if (result.ok && result.response) {
      showResponse(result.response, 'live', 'Live AI read', result.response);
      const pct = Math.round(result.response.overall_confidence * 100);
      setStatus(
        `AI read · ${result.response.entries.length} entries · ${pct}% overall confidence · ${Math.round(result.elapsedMs)} ms`,
        'ready',
      );
      toast('Paper slip read by AI — review the diffs before applying.');
      audit('capture', 'Paper slip read (live AI)', `${result.response.entries.length} entries · ${pct}%`);
    } else {
      // Honest failure: never silently substitute a sample.
      clearRead();
      setStatus('AI offline — photo not read. Use a sample slip.', 'error');
      const detail = result.error || 'AI unavailable';
      toast(`AI offline — photo not read. Use a sample slip. (${detail})`, 'err');
      audit('capture', 'Paper slip read failed', detail);
    }
  };

  const handleFile = async (file: File | null | undefined): Promise<void> => {
    if (!file || destroyed) return;
    if (!/^image\//i.test(file.type) && !/\.(png|jpe?g|webp|gif|bmp)$/i.test(file.name || '')) {
      toast('Please choose an image file (JPG / PNG).', 'warn');
      return;
    }
    try {
      const dataUrl = await blobToDownscaledDataUrl(file);
      if (destroyed) return;
      await processLive(dataUrl);
    } catch (err) {
      if (destroyed) return;
      setStatus('Could not read that image — try another photo or a sample slip.', 'error');
      toast(`Could not read image: ${err instanceof Error ? err.message : 'unknown error'}`, 'err');
    }
  };

  // --- Camera --------------------------------------------------------------
  const openCamera = async (): Promise<void> => {
    if (!cameraSupported()) {
      toast('Camera unavailable in this browser — upload a photo or use a sample slip.', 'warn');
      return;
    }
    stopCamera();
    camBox.hidden = false;
    try {
      camera = await startCamera(videoEl);
    } catch (err) {
      camBox.hidden = true;
      camera = null;
      toast(err instanceof Error ? err.message : 'Camera unavailable — use a sample slip.', 'warn');
    }
  };

  const captureCamera = (): void => {
    if (!camera) {
      toast('Camera is not running.', 'warn');
      return;
    }
    try {
      const raster = imageToRaster(videoEl, 1600);
      const cv = document.createElement('canvas');
      rasterToCanvas(raster, cv);
      const dataUrl = cv.toDataURL('image/jpeg', 0.82);
      stopCamera();
      void processLive(dataUrl);
    } catch (err) {
      toast(`Camera capture failed: ${err instanceof Error ? err.message : 'unknown error'}`, 'err');
    }
  };

  // --- Offline samples -----------------------------------------------------
  const loadSample = async (id: 'morning' | 'night'): Promise<void> => {
    if (destroyed) return;
    abortInFlight();
    stopCamera();
    sampleChoice = id;
    const mySeq = seq;
    clearOutput();
    loadingRow.hidden = true;
    setStatus('Loading offline sample slip…', 'offline');
    try {
      const res = await fetch(assetUrl(SAMPLE_FILES[id]), { cache: 'no-store' });
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      const json: unknown = await res.json();
      if (destroyed || mySeq !== seq) return;
      if (!isRecord(json) || json.source !== 'offline-sample') {
        throw new Error('Invalid sample file');
      }
      const guarded = guardLogVision(json.response, cartAssets().map((a) => a.name));
      if (!guarded) throw new Error('Sample response rejected by guard');
      const label = typeof json.label === 'string' && json.label.trim() ? json.label : SAMPLE_LABELS[id];
      const slip: SlipSampleFile = {
        id: typeof json.id === 'string' ? json.id : id,
        label,
        source: 'offline-sample',
        response: guarded,
      };
      resetPreview();
      showResponse(guarded, 'offline-sample', label, slip);
      const pct = Math.round(guarded.overall_confidence * 100);
      setStatus(
        `cached read — offline sample · ${label} · ${guarded.entries.length} entries · ${pct}% overall confidence`,
        'offline',
      );
      toast(`Loaded cached offline sample: ${label}`);
      audit('capture', 'Offline sample slip loaded', label);
    } catch (err) {
      if (destroyed || mySeq !== seq) return;
      clearOutput();
      setStatus('Offline sample could not be loaded. Upload a photo instead.', 'error');
      toast(`Offline sample failed: ${err instanceof Error ? err.message : 'unknown error'}`, 'err');
    }
  };

  // --- Apply / reset -------------------------------------------------------
  const applyDiffs = (): void => {
    const diffs = collectValidDiffs();
    if (!diffs.length) return;
    for (const d of diffs) d.applied = true;
    for (const row of diffRows) {
      if (row.diff.applied) {
        row.input.disabled = true;
        row.tr.classList.add('applied');
      }
    }
    applyBtn.disabled = true;
    try {
      hooks.onApply(diffs);
    } catch (err) {
      toast(`Could not apply slip values: ${err instanceof Error ? err.message : 'unknown error'}`, 'err');
      return;
    }
    const noun = diffs.length === 1 ? 'field' : 'fields';
    setStatus(
      `Applied ${diffs.length} ${noun} from ${source === 'offline-sample' ? 'offline sample (cached read)' : 'paper slip'} to the 3D Twin.`,
      'ready',
    );
    toast(`Applied ${diffs.length} ${noun} to the 3D Twin.`);
    audit('correct', 'Paper slip applied', `${diffs.length} ${noun} · ${sourceLabel || source || 'slip'}`);
  };

  const reset = (): void => {
    abortInFlight();
    stopCamera();
    clearOutput();
    loadingRow.hidden = true;
    setStatus('No slip loaded — upload a photo or pick a sample.', 'offline');
  };

  const cancelToSample = async (): Promise<void> => {
    abortInFlight();
    loadingRow.hidden = true;
    setStatus('Live read cancelled — loading offline sample…', 'offline');
    toast('Live read cancelled — loaded offline sample (cached).', 'warn');
    audit('capture', 'Live read cancelled', 'offline sample fallback');
    await loadSample(sampleChoice);
  };

  // --- Events --------------------------------------------------------------
  on(drop, 'click', (ev) => {
    if (ev.target === fileInput) return;
    fileInput.click();
  });
  on(drop, 'keydown', (ev) => {
    const ke = ev as KeyboardEvent;
    if (ke.key === 'Enter' || ke.key === ' ' || ke.key === 'Spacebar') {
      ev.preventDefault();
      fileInput.click();
    }
  });
  on(drop, 'dragover', (ev) => {
    ev.preventDefault();
    drop.classList.add('dragover');
  });
  on(drop, 'dragleave', () => {
    drop.classList.remove('dragover');
  });
  on(drop, 'drop', (ev) => {
    ev.preventDefault();
    drop.classList.remove('dragover');
    const de = ev as DragEvent;
    const file = de.dataTransfer?.files?.[0] ?? null;
    void handleFile(file);
  });
  on(fileInput, 'change', () => {
    const file = fileInput.files?.[0] ?? null;
    fileInput.value = '';
    void handleFile(file);
  });
  on(cameraBtn, 'click', () => {
    void openCamera();
  });
  on(captureBtn, 'click', () => captureCamera());
  on(closeCamBtn, 'click', () => stopCamera());
  on(sampleMorning, 'click', () => {
    void loadSample('morning');
  });
  on(sampleNight, 'click', () => {
    void loadSample('night');
  });
  on(cancelBtn, 'click', () => {
    void cancelToSample();
  });
  on(applyBtn, 'click', () => applyDiffs());
  on(resetBtn, 'click', () => reset());

  const destroy = (): void => {
    if (destroyed) return;
    destroyed = true;
    abortInFlight();
    stopCamera();
    ac.abort();
    root.remove();
  };

  return { destroy, loadSample, reset };
}

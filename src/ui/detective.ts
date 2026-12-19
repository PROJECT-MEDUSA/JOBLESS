/**
 * Shift Loss Detective — UI panel (mounted inside #stage-capture, below the
 * capture theatre). Vanilla DOM, all untrusted text via textContent.
 *
 * Flow: slip photo (live AI via gateway) or clearly-labelled synthetic sample
 * or hand entry -> editable draft with confidence + quoted paper text ->
 * supervisor approval -> deterministic cost maths (src/detective/engine.ts)
 * against an explicitly chosen baseline -> ONE supported anomaly -> ONE
 * cautious investigation step -> affected machine on the factory map ->
 * optional basic .xlsx export of the confirmed shift.
 */
import type {
  AnomalyResult,
  CostInputs,
  MachineFieldKey,
  ShiftDraft,
  ShiftMachineRow,
  ShiftSnapshot,
} from '../detective/types';
import {
  computeCosts,
  detectAnomaly,
  draftFromSlip,
  emptyDraft,
  fmtNum,
  fmtSigned,
  snapshotFromDraft,
  suggestionFor,
} from '../detective/engine';
import { SHIFTLOSS_TIMEOUT_MS, aiReadShiftSlip, guardDetectiveSlip } from '../ai/shiftloss';
import { assetUrl, imageToRaster, loadImage } from '../samples';
import { rasterToCanvas } from '../capture';

export interface DetectiveMap {
  grid: Uint8Array;
  assets: Array<{ id: number; name: string }>;
}

export interface DetectiveHooks {
  getMachineNames(): string[];
  getMap(): DetectiveMap | null;
  resolveAssetId(name: string): number | null;
  onShowInTwin?(assetId: number): void;
  toast(msg: string, kind?: '' | 'warn' | 'err'): void;
  logAudit?(kind: string, label: string, detail?: string): void;
}

export interface DetectiveHandle {
  destroy(): void;
  reset(): void;
  refresh(): void;
}

const LS_KEY = 'pt.detective.savedShift.v1';
const SAMPLE_SLIP_URL = 'samples/detective/night_shift.json';
const SAMPLE_BASE_URL = 'samples/detective/morning_baseline.json';
const SYNTHETIC_LABEL = 'Synthetic sample slip (night shift) — NOT a real factory log';
const EXAMPLE_NOTE =
  'Example inputs: tariff 8.55 (NEA 11 kV normal, published), margin NPR 12, downtime NPR 900/hr — labelled examples, not from a real plant. Confirm before relying on them.';

type Tag = keyof HTMLElementTagNameMap;

function el<K extends Tag>(tag: K, cls?: string, text?: string): HTMLElementTagNameMap[K] {
  const node = document.createElement(tag);
  if (cls) node.className = cls;
  if (text !== undefined) node.textContent = text;
  return node;
}

function isRecord(v: unknown): v is Record<string, unknown> {
  return !!v && typeof v === 'object' && !Array.isArray(v);
}

function parseNum(raw: string): number | null {
  const s = raw
    .replace(/[०-९]/g, (d) => String('०१२३४५६७८९'.indexOf(d)))
    .replace(/,/g, '')
    .trim();
  if (!s) return null;
  const n = Number(s);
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
  return el('span', `conf-badge ${band.cls}`, `${band.label} ${Math.round(safe * 100)}%`);
}

const NUM_FIELDS: Array<{ key: Exclude<MachineFieldKey, 'machine'>; label: string; unit: string; max: number }> = [
  { key: 'runtimeMin', label: 'Runtime', unit: 'min', max: 1440 },
  { key: 'outputUnits', label: 'Output', unit: 'units', max: 10_000_000 },
  { key: 'rejectedUnits', label: 'Rejected', unit: 'units', max: 10_000_000 },
  { key: 'energyKwh', label: 'Energy', unit: 'kWh', max: 1_000_000 },
];

function loadSavedBaseline(): ShiftSnapshot | null {
  try {
    if (typeof localStorage === 'undefined') return null;
    const raw = localStorage.getItem(LS_KEY);
    if (!raw) return null;
    const j: unknown = JSON.parse(raw);
    if (!isRecord(j) || !Array.isArray(j.machines)) return null;
    const machines = j.machines
      .filter(isRecord)
      .map((m) => ({
        machine: typeof m.machine === 'string' ? m.machine : 'Machine',
        runtimeMin: typeof m.runtimeMin === 'number' ? m.runtimeMin : null,
        outputUnits: typeof m.outputUnits === 'number' ? m.outputUnits : null,
        rejectedUnits: typeof m.rejectedUnits === 'number' ? m.rejectedUnits : null,
        energyKwh: typeof m.energyKwh === 'number' ? m.energyKwh : null,
      }));
    if (!machines.length) return null;
    return {
      label: typeof j.label === 'string' ? j.label : 'Previous confirmed shift',
      origin: 'saved-confirmed',
      shiftLengthMin: typeof j.shiftLengthMin === 'number' ? j.shiftLengthMin : null,
      machines,
    };
  } catch {
    return null;
  }
}

function saveSavedBaseline(snap: ShiftSnapshot): boolean {
  try {
    if (typeof localStorage === 'undefined') return false;
    localStorage.setItem(LS_KEY, JSON.stringify(snap));
    return true;
  } catch {
    return false;
  }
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

const KIND_LABEL: Record<AnomalyResult['kind'], string> = {
  reject_rate: 'SUPPORTED ANOMALY · REJECT RATE',
  downtime: 'SUPPORTED ANOMALY · DOWNTIME',
  output: 'SUPPORTED ANOMALY · OUTPUT',
  'below-materiality': 'METRIC SHIFT · BELOW MATERIALITY THRESHOLD',
  none: 'NO SUPPORTED ANOMALY',
  'needs-approval': 'STEP 2 NEEDED · APPROVE VALUES',
  'needs-baseline': 'STEP 3 NEEDED · CHOOSE A BASELINE',
  'insufficient-data': 'NOT ENOUGH CONFIRMED DATA',
};

export function mountDetective(host: HTMLElement, hooks: DetectiveHooks): DetectiveHandle {
  const ac = new AbortController();
  const sig = { signal: ac.signal };
  const root = el('div', 'det-panel');
  const on = (target: EventTarget, type: string, fn: (ev: Event) => void): void => {
    target.addEventListener(type, fn, sig);
  };

  // --- State ---------------------------------------------------------------
  let draft: ShiftDraft | null = null;
  let inputs: CostInputs = { tariffNprKwh: null, unitMarginNpr: null, downtimeNprHr: null, shiftLengthMin: null };
  let baselineMode: 'synthetic' | 'saved' | 'manual' = 'synthetic';
  let syntheticBaseline: ShiftSnapshot | null = null;
  let savedBaseline: ShiftSnapshot | null = loadSavedBaseline();
  let manualBaseline: ShiftSnapshot | null = null;
  let inFlight: AbortController | null = null;
  let seq = 0;
  let destroyed = false;
  let lastAnomaly: AnomalyResult | null = null;
  let baselineLoading = false;

  const toast = (msg: string, kind?: '' | 'warn' | 'err'): void => {
    try {
      hooks.toast(msg, kind);
    } catch {
      /* host toast threw — never break the panel */
    }
  };
  const audit = (kind: string, label: string, detail?: string): void => {
    try {
      hooks.logAudit?.(kind, label, detail);
    } catch {
      /* best effort */
    }
  };

  // --- Static skeleton -----------------------------------------------------
  const head = el('div', 'det-head');
  const titleWrap = el('div', 'det-title-wrap');
  titleWrap.append(
    el('div', 'det-kicker', 'SHIFT LOSS DETECTIVE · PHOTO → REVIEW → CALCULATION → DECISION'),
    el('h3', 'det-title', 'Find the one loss worth investigating'),
    el(
      'div',
      'det-sub',
      'AI/OCR turns a shift-log photo into a draft. You correct and approve it. Plain code does the money maths with formulas shown. Missing inputs stay unknown — never invented.',
    ),
  );
  const honestyChip = el('span', 'det-honesty-chip', 'No data yet — start with the synthetic sample');
  honestyChip.id = 'det-honesty-chip';
  honestyChip.dataset.kind = 'synthetic';
  head.append(titleWrap, honestyChip);

  const stepsEl = el('div', 'det-steps');
  const stepDefs = [
    ['1', 'Source'],
    ['2', 'Review & approve'],
    ['3', 'Inputs & baseline'],
    ['4', 'Decision'],
  ];
  const stepNodes = stepDefs.map(([n, l]) => {
    const s = el('div', 'det-step');
    s.dataset.active = '0';
    s.dataset.done = '0';
    s.append(el('span', 'det-step-n', n), el('span', 'det-step-l', l));
    stepsEl.append(s);
    return s;
  });

  const grid = el('div', 'det-grid');
  const colLeft = el('div', 'det-col');
  const colRight = el('div', 'det-col');
  grid.append(colLeft, colRight);

  // --- Card 1: source ------------------------------------------------------
  const srcCard = el('div', 'det-card det-source');
  const srcHead = el('div', 'det-card-head');
  srcHead.append(el('h4', undefined, '1 · Shift-log source'), el('span', 'det-meta', 'SYNTHETIC SAMPLE OR YOUR PHOTO'));
  const drop = el('div', 'det-drop');
  drop.id = 'det-slip-drop';
  drop.setAttribute('role', 'button');
  drop.setAttribute('tabindex', '0');
  drop.setAttribute('aria-label', 'Drop or choose a shift-log photo');
  const fileInput = el('input');
  fileInput.id = 'det-slip-file';
  fileInput.type = 'file';
  fileInput.accept = 'image/*';
  fileInput.hidden = true;
  drop.append(
    el('div', 'det-drop-title', 'Drop a shift-log photo or click to browse'),
    el('div', 'det-drop-sub', 'Permissioned & anonymized · JPG / PNG · read by the local AI gateway into a draft'),
    fileInput,
  );
  const previewWrap = el('div', 'det-preview-wrap');
  previewWrap.hidden = true;
  const preview = el('img', 'det-preview');
  preview.id = 'det-preview';
  preview.alt = 'Shift-log slip being reviewed';
  const cropEl = el('div', 'det-crop');
  cropEl.id = 'det-crop';
  cropEl.hidden = true;
  previewWrap.append(preview, cropEl);

  const actions = el('div', 'det-actions');
  const sampleBtn = el('button', 'det-btn primary', 'Use synthetic sample slip (night shift)');
  sampleBtn.id = 'det-slip-sample';
  sampleBtn.type = 'button';
  const manualBtn = el('button', 'det-btn', 'Enter values by hand');
  manualBtn.id = 'det-manual';
  manualBtn.type = 'button';
  const resetBtn = el('button', 'det-btn ghost', 'Reset');
  resetBtn.id = 'det-reset';
  resetBtn.type = 'button';
  actions.append(sampleBtn, manualBtn, resetBtn);

  const statusEl = el('div', 'det-status', 'No slip loaded — try the synthetic sample, or enter values by hand.');
  statusEl.id = 'det-status';
  statusEl.dataset.state = 'idle';
  statusEl.setAttribute('role', 'status');

  const loadingRow = el('div', 'det-loading');
  loadingRow.hidden = true;
  const loadingText = el('span', 'det-loading-text', 'Reading the slip with AI… (18 s timeout)');
  const cancelBtn = el('button', 'det-btn cancel', 'Cancel');
  cancelBtn.id = 'det-cancel';
  cancelBtn.type = 'button';
  loadingRow.append(el('span', 'det-spinner'), loadingText, cancelBtn);

  const srcNote = el(
    'div',
    'det-source-note',
    'Synthetic sample = generated for this demo, not a real factory log. A live photo is read by the AI gateway and always stays a draft until you approve it.',
  );
  srcCard.append(srcHead, drop, previewWrap, actions, statusEl, loadingRow, srcNote);

  // --- Card 2: review ------------------------------------------------------
  const revCard = el('div', 'det-card det-review');
  const revHead = el('div', 'det-card-head');
  const revMeta = el('span', 'det-meta', 'NO DRAFT YET');
  revHead.append(el('h4', undefined, '2 · Review & approve'), revMeta);
  const revTableWrap = el('div', 'det-review-table');
  revTableWrap.id = 'det-review-wrap';
  const approveRow = el('div', 'det-approve-row');
  const approveBtn = el('button', 'det-btn primary', 'Approve values for calculation');
  approveBtn.id = 'det-approve';
  approveBtn.type = 'button';
  approveBtn.disabled = true;
  const approvedNote = el('span', 'det-approved-note', 'Confirmed by the supervisor — only these approved numbers are used in the cost maths.');
  approvedNote.id = 'det-approved-note';
  approvedNote.hidden = true;
  approveRow.append(approveBtn, approvedNote);
  revCard.append(revHead, revTableWrap, approveRow);

  // --- Card 3: inputs & baseline ------------------------------------------
  const inpCard = el('div', 'det-card det-inputs');
  const inpHead = el('div', 'det-card-head');
  inpHead.append(el('h4', undefined, '3 · Cost inputs & baseline'), el('span', 'det-meta', 'BLANK = UNKNOWN · NEVER INVENTED'));
  const fieldGrid = el('div', 'det-field-grid');
  const inputDefs: Array<{ id: string; label: string; key: keyof CostInputs; placeholder: string; step: string }> = [
    { id: 'det-tariff', label: 'Tariff (NPR/kWh)', key: 'tariffNprKwh', placeholder: 'unknown — ask the plant', step: '0.01' },
    { id: 'det-margin', label: 'Unit margin (NPR/unit)', key: 'unitMarginNpr', placeholder: 'unknown — ask the plant', step: '0.1' },
    { id: 'det-downtime', label: 'Downtime cost (NPR/hr)', key: 'downtimeNprHr', placeholder: 'unknown — ask the plant', step: '1' },
    { id: 'det-shiftlen', label: 'Shift length (min)', key: 'shiftLengthMin', placeholder: 'unknown — e.g. 480', step: '1' },
  ];
  const inputEls: Array<{ input: HTMLInputElement; flag: HTMLElement; key: keyof CostInputs }> = [];
  for (const d of inputDefs) {
    const field = el('label', 'det-field');
    const lab = el('span', undefined, d.label);
    const input = el('input', 'det-input');
    input.id = d.id;
    input.type = 'number';
    input.min = '0';
    input.step = d.step;
    input.placeholder = d.placeholder;
    input.autocomplete = 'off';
    const flag = el('span', 'det-unknown-flag', 'unknown');
    field.append(lab, input, flag);
    fieldGrid.append(field);
    inputEls.push({ input, flag, key: d.key });
  }
  const exampleRow = el('div', 'det-example-row');
  const exampleBtn = el('button', 'det-btn', 'Load example inputs (labelled)');
  exampleBtn.id = 'det-example-inputs';
  exampleBtn.type = 'button';
  const exampleNote = el('span', 'det-source-note', EXAMPLE_NOTE);
  exampleRow.append(exampleBtn, exampleNote);

  const baselineWrap = el('div', 'det-baseline');
  const baseLabel = el('span', undefined, 'Baseline to compare against');
  const baseSelect = el('select', 'det-select');
  baseSelect.id = 'det-baseline-src';
  const optSynthetic = el('option', undefined, 'Synthetic sample baseline — morning shift (not real)');
  optSynthetic.value = 'synthetic';
  const optSaved = el('option', undefined, 'Previous confirmed shift — saved on this device');
  optSaved.value = 'saved';
  const optManual = el('option', undefined, 'Enter baseline values by hand');
  optManual.value = 'manual';
  baseSelect.append(optSynthetic, optSaved, optManual);
  const baseNote = el('div', 'det-baseline-note', 'Synthetic baseline loading…');
  baseNote.id = 'det-baseline-note';
  baselineWrap.append(baseLabel, baseSelect, baseNote);

  const manualBox = el('div', 'det-manual-base');
  manualBox.id = 'det-manual-base';
  manualBox.hidden = true;
  inpCard.append(inpHead, fieldGrid, exampleRow, baselineWrap, manualBox);

  // --- Card 4: result ------------------------------------------------------
  const resCard = el('div', 'det-card det-result');
  const resHead = el('div', 'det-card-head');
  resHead.append(el('h4', undefined, '4 · Supported anomaly & next step'), el('span', 'det-meta', 'ONE ANOMALY · WORKING SHOWN'));
  const resultHost = el('div', 'det-result-host');
  resultHost.id = 'det-result';
  resCard.append(resHead, resultHost);

  // --- Card 5: map ---------------------------------------------------------
  const mapCard = el('div', 'det-card det-map-card');
  const mapHead = el('div', 'det-card-head');
  mapHead.append(el('h4', undefined, 'Affected machine on the factory map'), el('span', 'det-meta', '16×16 FLOOR GRID'));
  const mapHost = el('div', 'det-map');
  mapHost.id = 'det-map';
  const mapCaption = el('div', 'det-map-caption', 'No affected machine yet.');
  mapCaption.id = 'det-map-caption';
  const showTwinBtn = el('button', 'det-btn', 'Show in 3D Twin');
  showTwinBtn.id = 'det-show-twin';
  showTwinBtn.type = 'button';
  showTwinBtn.disabled = true;
  mapCard.append(mapHead, mapHost, mapCaption, showTwinBtn);

  // --- Footer --------------------------------------------------------------
  const foot = el('div', 'det-foot');
  const saveBtn = el('button', 'det-btn', 'Confirm shift & save as previous baseline');
  saveBtn.id = 'det-save-baseline';
  saveBtn.type = 'button';
  saveBtn.disabled = true;
  const exportBtn = el('button', 'det-btn primary', 'Download confirmed shift (.xlsx)');
  exportBtn.id = 'det-export';
  exportBtn.type = 'button';
  exportBtn.disabled = true;
  const footNote = el(
    'span',
    'det-foot-note',
    'The .xlsx holds the confirmed values, the formulas and the anomaly as text — anything unknown is written as “unknown”, never estimated.',
  );
  foot.append(saveBtn, exportBtn, footNote);

  colLeft.append(srcCard, revCard);
  colRight.append(inpCard, resCard, mapCard);
  root.append(head, stepsEl, grid, foot);
  host.append(root);

  // --- Helpers -------------------------------------------------------------
  const setStatus = (text: string, state: 'idle' | 'working' | 'ready' | 'error' | 'offline'): void => {
    statusEl.textContent = text;
    statusEl.dataset.state = state;
  };

  const setPreview = (url: string | null): void => {
    if (url) {
      preview.src = url;
      previewWrap.hidden = false;
    } else {
      preview.hidden = true;
      preview.removeAttribute('src');
      previewWrap.hidden = true;
      hideCrop();
    }
  };

  function hideCrop(): void {
    cropEl.hidden = true;
  }

  const showCrop = (row: ShiftMachineRow, field: MachineFieldKey): void => {
    const c = row.crops?.[field];
    if (!c || !draft?.imageUrl) {
      hideCrop();
      return;
    }
    cropEl.style.left = `${c.x}%`;
    cropEl.style.top = `${c.y}%`;
    cropEl.style.width = `${c.w}%`;
    cropEl.style.height = `${c.h}%`;
    cropEl.hidden = false;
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
    loadingRow.hidden = true;
  };

  const currentBaseline = (): ShiftSnapshot | null => {
    if (baselineMode === 'synthetic') return syntheticBaseline;
    if (baselineMode === 'saved') return savedBaseline;
    return manualBaseline;
  };

  const baselineLabelOf = (b: ShiftSnapshot | null): string | undefined => {
    if (!b) return undefined;
    return b.origin === 'synthetic-sample' ? `${b.label} (synthetic sample)` : b.label;
  };

  // --- Rendering -----------------------------------------------------------
  function renderHonestyChip(): void {
    if (!draft) {
      honestyChip.dataset.kind = 'synthetic';
      honestyChip.textContent = 'No data yet — start with the synthetic sample';
      return;
    }
    if (draft.approved) {
      honestyChip.dataset.kind = 'confirmed';
      honestyChip.textContent =
        draft.source === 'synthetic-sample'
          ? 'Confirmed sample values — synthetic data, not a real factory log'
          : 'Confirmed by supervisor — user-approved values';
      return;
    }
    if (draft.source === 'synthetic-sample') {
      honestyChip.dataset.kind = 'synthetic';
      honestyChip.textContent = 'Synthetic sample data — not a real factory log';
    } else if (draft.source === 'live-ai') {
      honestyChip.dataset.kind = 'live';
      honestyChip.textContent = 'Live AI read — draft, not yet approved';
    } else {
      honestyChip.dataset.kind = 'manual';
      honestyChip.textContent = 'Entered by hand — user-supplied, not yet approved';
    }
  }

  function inputsComplete(): boolean {
    const shiftLen = inputs.shiftLengthMin ?? draft?.shiftLengthMin ?? null;
    return inputs.tariffNprKwh !== null && inputs.unitMarginNpr !== null && inputs.downtimeNprHr !== null && shiftLen !== null;
  }

  function renderSteps(): void {
    const decided =
      lastAnomaly !== null &&
      (lastAnomaly.kind === 'reject_rate' || lastAnomaly.kind === 'downtime' || lastAnomaly.kind === 'output' || lastAnomaly.kind === 'none');
    const done = [!!draft, !!draft?.approved, !!draft?.approved && inputsComplete() && !!currentBaseline(), decided];
    let active = done.findIndex((d) => !d);
    if (active < 0) active = 3;
    stepNodes.forEach((node, i) => {
      node.dataset.done = done[i] ? '1' : '0';
      node.dataset.active = i === active ? '1' : '0';
    });
  }

  function markCorrected(row: ShiftMachineRow, field: MachineFieldKey): void {
    if (!row.corrected.includes(field)) row.corrected.push(field);
  }

  function unapprove(): void {
    if (!draft) return;
    draft.approved = false;
    draft.approvedAt = null;
    approvedNote.hidden = true;
    approveBtn.disabled = false;
    approveBtn.textContent = 'Approve values for calculation';
    renderHonestyChip();
  }

  function renderReview(): void {
    revTableWrap.replaceChildren();
    if (!draft) {
      revMeta.textContent = 'NO DRAFT YET';
      revTableWrap.append(
        el(
          'p',
          'det-empty',
          'Load a slip or enter values by hand — extracted fields appear here with confidence and the quoted paper text.',
        ),
      );
      approveBtn.disabled = true;
      approveBtn.textContent = 'Approve values for calculation';
      approvedNote.hidden = true;
      return;
    }
    const kindText =
      draft.source === 'synthetic-sample' ? 'SYNTHETIC SAMPLE' : draft.source === 'live-ai' ? 'LIVE AI READ' : 'MANUAL ENTRY';
    revMeta.textContent = `${kindText} · ${draft.shiftName || 'Shift'} ${draft.date || ''} · SUPERVISOR ${draft.supervisor || '—'} · ${Math.round(
      draft.overallConfidence * 100,
    )}% OVERALL`;

    const table = el('table', 'det-table');
    const thead = el('thead');
    const hrow = el('tr');
    for (const h of ['Machine', 'Runtime (min)', 'Output (units)', 'Rejected (units)', 'Energy (kWh)', 'Paper evidence']) {
      hrow.append(el('th', undefined, h));
    }
    thead.append(hrow);
    table.append(thead);
    const tbody = el('tbody');

    for (const row of draft.machines) {
      const tr = el('tr', 'det-row');
      tr.dataset.machine = row.key;
      let tdEv: HTMLTableCellElement | null = null;
      const syncEdited = (): void => {
        if (!tdEv) return;
        let flag = tdEv.querySelector<HTMLElement>('.det-corrected-flag');
        if (!row.corrected.length) {
          flag?.remove();
          return;
        }
        if (!flag) {
          flag = el('span', 'det-corrected-flag');
          tdEv.append(flag);
        }
        flag.textContent = `edited: ${row.corrected.join(', ')}`;
      };

      // Machine name
      const tdName = el('td');
      const nameInput = el('input', 'det-input');
      nameInput.type = 'text';
      nameInput.value = row.machine;
      nameInput.setAttribute('aria-label', 'Machine name');
      on(nameInput, 'input', () => {
        row.machine = nameInput.value;
        markCorrected(row, 'machine');
        syncEdited();
        unapprove();
        renderResult();
      });
      on(nameInput, 'focus', () => showCrop(row, 'machine'));
      on(nameInput, 'blur', () => hideCrop());
      tdName.append(nameInput);
      tr.append(tdName);

      // Numeric fields
      for (const spec of NUM_FIELDS) {
        const td = el('td');
        const cell = el('div', 'det-cell');
        const input = el('input', 'det-input');
        input.type = 'number';
        input.step = 'any';
        input.min = '0';
        input.max = String(spec.max);
        input.placeholder = 'unknown';
        const cur = row[spec.key];
        input.value = cur === null ? '' : String(cur);
        input.setAttribute('aria-label', `${spec.label} (${spec.unit}) for ${row.machine}`);
        on(input, 'input', () => {
          const raw = input.value;
          if (raw.trim() === '') {
            row[spec.key] = null;
            input.classList.remove('invalid');
            input.removeAttribute('aria-invalid');
          } else {
            const n = parseNum(raw);
            if (n === null || n < 0 || n > spec.max) {
              input.classList.add('invalid');
              input.setAttribute('aria-invalid', 'true');
              return;
            }
            input.classList.remove('invalid');
            input.removeAttribute('aria-invalid');
            row[spec.key] = n;
          }
          markCorrected(row, spec.key);
          syncEdited();
          unapprove();
          renderResult();
        });
        on(input, 'focus', () => showCrop(row, spec.key));
        on(input, 'blur', () => hideCrop());
        cell.append(input);
        if (cur === null) {
          cell.append(el('span', 'conf-badge low', 'not read'));
        } else {
          cell.append(confBadge(row.confidence[spec.key]));
        }
        const q = row.quotes[spec.key];
        if (q) cell.append(el('span', 'det-quote', `“${q}”`));
        td.append(cell);
        tr.append(td);
      }

      // Evidence column
      tdEv = el('td');
      tdEv.append(confBadge(row.confidence.machine));
      const qm = row.quotes.machine;
      if (qm) tdEv.append(el('span', 'det-quote', `“${qm}”`));
      if (row.corrected.length) tdEv.append(el('span', 'det-corrected-flag', `edited: ${row.corrected.join(', ')}`));
      tr.append(tdEv);

      tbody.append(tr);
    }
    table.append(tbody);
    revTableWrap.append(table);

    if (draft.notes.length) {
      revTableWrap.append(el('div', 'det-source-note', `Paper notes: ${draft.notes.join(' · ')}`));
    }
    if (draft.warnings.length) {
      const ul = el('ul', 'det-unknowns');
      for (const w of draft.warnings) ul.append(el('li', undefined, `Reader warning: ${w}`));
      revTableWrap.append(ul);
    }

    approveBtn.disabled = draft.approved || draft.machines.length === 0;
    approveBtn.textContent = draft.approved ? 'Approved — values confirmed' : 'Approve values for calculation';
    approvedNote.hidden = !draft.approved;
  }

  function syncInputsUi(): void {
    for (const { input, flag, key } of inputEls) {
      const v = inputs[key];
      if (document.activeElement !== input) input.value = v === null ? '' : String(v);
      flag.hidden = v !== null;
    }
    optSaved.disabled = !savedBaseline;
    optSaved.textContent = savedBaseline
      ? `Previous confirmed shift — ${savedBaseline.label}`
      : 'Previous confirmed shift — none saved yet';
    baseSelect.value = baselineMode;
    if (baselineMode === 'synthetic') {
      baseNote.textContent = baselineLoading
        ? 'Synthetic baseline loading…'
        : syntheticBaseline
          ? `Baseline: ${syntheticBaseline.label} — synthetic sample, not a real factory log.`
          : 'Synthetic baseline could not be loaded — choose manual entry.';
    } else if (baselineMode === 'saved') {
      baseNote.textContent = savedBaseline
        ? `Baseline: ${savedBaseline.label} — confirmed and saved on this device (${savedBaseline.machines.length} machines).`
        : 'No previous confirmed shift saved yet — approve a shift and save it as the baseline first.';
    } else {
      baseNote.textContent = 'Enter baseline values below — blank fields stay unknown.';
    }
    manualBox.hidden = baselineMode !== 'manual';
  }

  function renderManualBaseline(): void {
    manualBox.replaceChildren();
    if (baselineMode !== 'manual') return;
    const names = draft ? draft.machines.map((m) => m.machine) : hooks.getMachineNames();
    const useNames = names.length ? names : ['Machine 1'];
    if (
      !manualBaseline ||
      manualBaseline.machines.length !== useNames.length ||
      manualBaseline.machines.some((m, i) => m.machine !== useNames[i])
    ) {
      manualBaseline = {
        label: 'Manual baseline (entered by user)',
        origin: 'manual',
        shiftLengthMin: null,
        machines: useNames.map((n) => ({ machine: n, runtimeMin: null, outputUnits: null, rejectedUnits: null, energyKwh: null })),
      };
    }
    const base = manualBaseline;
    const table = el('table', 'det-table');
    const thead = el('thead');
    const hrow = el('tr');
    for (const h of ['Baseline machine', 'Runtime', 'Output', 'Rejected', 'kWh']) hrow.append(el('th', undefined, h));
    thead.append(hrow);
    table.append(thead);
    const tbody = el('tbody');
    base.machines.forEach((bm, idx) => {
      const tr = el('tr', 'det-row');
      const tdN = el('td');
      const nameInput = el('input', 'det-input');
      nameInput.type = 'text';
      nameInput.value = bm.machine;
      on(nameInput, 'input', () => {
        bm.machine = nameInput.value;
        renderResult();
      });
      tdN.append(nameInput);
      tr.append(tdN);
      for (const spec of NUM_FIELDS) {
        const td = el('td');
        const input = el('input', 'det-input');
        input.type = 'number';
        input.step = 'any';
        input.min = '0';
        input.max = String(spec.max);
        input.placeholder = 'unknown';
        input.value = bm[spec.key] === null ? '' : String(bm[spec.key]);
        input.setAttribute('aria-label', `Baseline ${spec.label} for ${bm.machine}`);
        on(input, 'input', () => {
          if (input.value.trim() === '') {
            bm[spec.key] = null;
            input.classList.remove('invalid');
          } else {
            const n = parseNum(input.value);
            if (n === null || n < 0 || n > spec.max) {
              input.classList.add('invalid');
              return;
            }
            input.classList.remove('invalid');
            bm[spec.key] = n;
          }
          if (idx === 0) base.shiftLengthMin = base.shiftLengthMin; // keep object identity explicit
          renderResult();
        });
        td.append(input);
        tr.append(td);
      }
      tbody.append(tr);
    });
    table.append(tbody);
    manualBox.append(table);
  }

  function metricNode(label: string, value: string, sub?: string, sign?: 'pos' | 'neg' | 'zero'): HTMLDivElement {
    const m = el('div', 'det-metric');
    m.append(el('div', 'det-metric-label', label));
    const val = el('div', 'det-metric-val', value);
    if (sign) {
      val.dataset.sign = sign;
      if (sign === 'pos') val.classList.add('pos');
      if (sign === 'neg') val.classList.add('neg');
    }
    m.append(val);
    if (sub) m.append(el('div', 'det-metric-baseline', sub));
    return m;
  }

  function buildAnomalyBlock(a: AnomalyResult): HTMLElement {
    const box = el('div', 'det-anomaly');
    box.id = 'det-anomaly';
    box.dataset.kind = a.kind;
    const headEl = el('div', 'det-anomaly-head');
    headEl.append(el('span', 'det-anomaly-kind', KIND_LABEL[a.kind]), el('h4', 'det-anomaly-headline', a.headline));
    box.append(headEl);

    if (a.machine && (a.kind === 'reject_rate' || a.kind === 'downtime' || a.kind === 'output')) {
      const metrics = el('div', 'det-anomaly-metrics');
      const unitTxt = a.unit === '%' ? '%' : ` ${a.unit}`;
      const deltaUnit = a.unit === '%' ? ' pp' : ` ${a.unit}`;
      const sign: 'pos' | 'neg' | 'zero' = a.delta === null ? 'zero' : a.delta > 0 ? 'pos' : a.delta < 0 ? 'neg' : 'zero';
      metrics.append(
        metricNode('Current (approved)', `${fmtNum(a.current)}${unitTxt}`),
        metricNode('Baseline', `${fmtNum(a.baseline)}${unitTxt}`),
        metricNode('Change', `${fmtSigned(a.delta)}${deltaUnit}`, a.deltaPct !== null ? `${fmtSigned(a.deltaPct)}% vs baseline` : undefined, sign),
      );
      const costVal = a.costDeltaNpr === null ? 'unknown' : `NPR ${fmtSigned(a.costDeltaNpr)}`;
      const costSign: 'pos' | 'neg' | 'zero' =
        a.costDeltaNpr === null ? 'zero' : a.costDeltaNpr > 0 ? 'pos' : a.costDeltaNpr < 0 ? 'neg' : 'zero';
      metrics.append(
        metricNode(
          'Shift-loss cost change',
          costVal,
          a.costDeltaFormula ?? a.costDeltaUnknownReason ?? undefined,
          costSign,
        ),
      );
      box.append(metrics);
    }

    if (a.formulaLines.length) {
      const f = el('div', 'det-formula');
      f.append(el('div', 'det-formula-title', 'How this is calculated (plain code — not the language model)'));
      const ul = el('ul', 'det-formula-list');
      for (const line of a.formulaLines) ul.append(el('li', undefined, line));
      f.append(ul);
      box.append(f);
    }

    box.append(el('div', 'det-source-line', `Source: ${a.source}`));
    if (a.evidenceQuote) box.append(el('div', 'det-source-line', `Paper says: “${a.evidenceQuote}”`));
    box.append(
      el(
        'div',
        'det-source-line',
        `Thresholds: reject rate +${a.thresholds.rejectDeltaPp} pp · downtime +${a.thresholds.downtimeDeltaMin} min · output shortfall -${a.thresholds.outputShortfallPct}%`,
      ),
    );

    const pct = Math.round(a.confidence.score * 100);
    const conf = el('div', 'det-conf');
    conf.dataset.band = a.confidence.label;
    const bar = el('div', 'det-conf-bar');
    const fill = el('div', 'det-conf-fill');
    fill.style.width = `${Math.max(0, Math.min(100, pct))}%`;
    bar.append(fill);
    conf.append(bar, el('div', 'det-conf-text', `Confidence: ${a.confidence.label} (${pct}%) — ${a.confidence.basis}`));
    box.append(conf);

    if (a.unknowns.length) {
      const ul = el('ul', 'det-unknowns');
      for (const u of a.unknowns) ul.append(el('li', undefined, `Unknown — ${u}`));
      box.append(ul);
    }
    return box;
  }

  function buildSuggestionBlock(s: { text: string; safety: string }): HTMLElement {
    const box = el('div', 'det-suggestion');
    box.id = 'det-suggestion';
    box.append(el('div', 'det-suggestion-label', 'One investigation step for the supervisor to review'), el('p', undefined, s.text));
    box.append(el('div', 'det-safety', s.safety));
    return box;
  }

  function renderResult(): void {
    lastAnomaly = null;
    resultHost.replaceChildren();
    if (!draft) {
      resultHost.append(
        el('div', 'det-result-empty', 'Nothing to compare yet — load a slip, approve its values, and choose a baseline.'),
      );
      renderSteps();
      renderMap();
      renderFoot();
      return;
    }
    const baseline = currentBaseline();
    const a = detectAnomaly({
      draft,
      baseline,
      inputs,
      baselineLabel: baselineLabelOf(baseline),
      resolveAssetId: (name) => hooks.resolveAssetId(name),
    });
    lastAnomaly = a;
    resultHost.append(buildAnomalyBlock(a), buildSuggestionBlock(suggestionFor(a)));
    renderSteps();
    renderMap();
    renderFoot();
  }

  function renderMap(): void {
    mapHost.replaceChildren();
    const map = hooks.getMap();
    if (!map || !map.grid || map.grid.length < 256) {
      mapHost.append(el('div', 'det-empty', 'Factory map appears once the twin is loaded.'));
      mapCaption.textContent = 'No twin loaded yet.';
      showTwinBtn.disabled = true;
      return;
    }
    const affectedId = lastAnomaly?.assetId ?? null;
    const nameById = new Map(map.assets.map((a) => [a.id, a.name]));
    const gridEl = el('div', 'det-map-grid');
    for (let i = 0; i < 256; i++) {
      const v = map.grid[i] ?? 0;
      const cell = el('div', 'det-map-cell');
      if (v === 99) {
        cell.style.background = '#3A352C';
        cell.title = 'Wall';
      } else if (v > 0 && v < 99) {
        cell.dataset.asset = String(v);
        cell.title = nameById.get(v) ?? `Machine ${v}`;
        const affected = affectedId === v;
        cell.classList.toggle('is-affected', affected);
        cell.style.background = affected ? '#E8450C' : '#CFC7B8';
      } else {
        cell.style.background = '#F0ECE4';
      }
      gridEl.append(cell);
    }
    const legend = el('div', 'det-map-legend');
    const sw = (color: string, label: string): HTMLElement => {
      const wrap = el('span', 'det-map-leg-item');
      const s = el('span', 'det-map-sw');
      s.style.background = color;
      wrap.append(s, el('span', undefined, label));
      return wrap;
    };
    legend.append(sw('#E8450C', 'Affected'), sw('#CFC7B8', 'Other machine'), sw('#F0ECE4', 'Floor'), sw('#3A352C', 'Wall'));
    mapHost.append(gridEl, legend);

    if (affectedId !== null && lastAnomaly?.machine) {
      mapCaption.textContent = `Highlighted in orange: ${lastAnomaly.machine} (machine #${affectedId}) on the current twin map.`;
    } else if (lastAnomaly?.machine) {
      mapCaption.textContent = `${lastAnomaly.machine} is not on the current twin map — load the PET preset to see it highlighted.`;
    } else {
      mapCaption.textContent = 'No affected machine highlighted yet.';
    }
    showTwinBtn.disabled = affectedId === null;
  }

  function renderFoot(): void {
    saveBtn.disabled = !draft?.approved;
    exportBtn.disabled = !draft?.approved;
  }

  function renderAll(): void {
    renderHonestyChip();
    renderReview();
    syncInputsUi();
    renderManualBaseline();
    renderResult();
  }

  // --- Actions -------------------------------------------------------------
  const approve = (): void => {
    if (!draft || draft.approved) return;
    if (!draft.machines.length) {
      toast('No machine rows to approve.', 'warn');
      return;
    }
    draft.approved = true;
    draft.approvedAt = new Date().toISOString();
    if (inputs.shiftLengthMin === null && draft.shiftLengthMin !== null) {
      inputs.shiftLengthMin = draft.shiftLengthMin;
    }
    syncInputsUi();
    renderHonestyChip();
    renderReview();
    renderResult();
    toast('Values approved — cost maths now uses only these confirmed numbers.');
    audit('correct', 'Shift Loss Detective: values approved', `${draft.machines.length} machines · ${draft.sourceLabel}`);
  };

  const saveAsBaseline = (): void => {
    if (!draft?.approved) {
      toast('Approve the values first.', 'warn');
      return;
    }
    const label = `Confirmed shift — ${draft.shiftName || 'Shift'}${draft.date ? ` · ${draft.date}` : ''}`;
    const snap = snapshotFromDraft(draft, label);
    if (!saveSavedBaseline(snap)) {
      toast('Could not save the baseline (storage unavailable).', 'warn');
      return;
    }
    savedBaseline = snap;
    // Keep the current comparison on screen — the saved shift becomes the
    // "previous confirmed shift" option for the next one.
    syncInputsUi();
    renderResult();
    toast(`Saved “${snap.label}” as the previous confirmed shift — pick it in the baseline list next time.`);
    audit('correct', 'Shift Loss Detective: shift saved as baseline', snap.label);
  };

  const exportXlsx = async (): Promise<void> => {
    if (!draft?.approved) {
      toast('Approve the values first.', 'warn');
      return;
    }
    const baseline = currentBaseline();
    const effInputs: CostInputs = {
      ...inputs,
      shiftLengthMin: inputs.shiftLengthMin ?? draft.shiftLengthMin ?? baseline?.shiftLengthMin ?? null,
    };
    const breakdown = computeCosts(draft.machines, effInputs);
    const baselineBreakdown = baseline ? computeCosts(baseline.machines, effInputs) : null;
    const a =
      lastAnomaly ??
      detectAnomaly({ draft, baseline, inputs, baselineLabel: baselineLabelOf(baseline), resolveAssetId: (n) => hooks.resolveAssetId(n) });
    try {
      const { buildDetectiveXlsx, detectiveXlsxFilename, downloadBytes } = await import('../detective/xlsx');
      const bytes = await buildDetectiveXlsx({
        draft,
        inputs: effInputs,
        breakdown,
        baseline,
        baselineLabel: baselineLabelOf(baseline) ?? null,
        baselineBreakdown,
        anomaly: a,
        suggestion: suggestionFor(a),
      });
      const filename = detectiveXlsxFilename(draft);
      downloadBytes(bytes, filename, 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet');
      toast('Confirmed shift exported as .xlsx');
      audit('export', 'Shift Loss Detective: confirmed shift exported', filename);
    } catch (err) {
      toast(`Export failed: ${err instanceof Error ? err.message : 'unknown error'}`, 'err');
    }
  };

  const loadSyntheticBaseline = async (): Promise<void> => {
    if (syntheticBaseline || baselineLoading) return;
    baselineLoading = true;
    syncInputsUi();
    try {
      const res = await fetch(assetUrl(SAMPLE_BASE_URL), { cache: 'no-store' });
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      const json: unknown = await res.json();
      if (!isRecord(json) || json.source !== 'synthetic-sample' || !isRecord(json.snapshot)) throw new Error('Invalid baseline file');
      const s = json.snapshot;
      if (!Array.isArray(s.machines)) throw new Error('Invalid baseline machines');
      syntheticBaseline = {
        label: typeof s.label === 'string' ? s.label : 'Synthetic baseline',
        origin: 'synthetic-sample',
        shiftLengthMin: typeof s.shiftLengthMin === 'number' ? s.shiftLengthMin : 480,
        machines: s.machines.filter(isRecord).map((m) => ({
          machine: typeof m.machine === 'string' ? m.machine : 'Machine',
          runtimeMin: typeof m.runtimeMin === 'number' ? m.runtimeMin : null,
          outputUnits: typeof m.outputUnits === 'number' ? m.outputUnits : null,
          rejectedUnits: typeof m.rejectedUnits === 'number' ? m.rejectedUnits : null,
          energyKwh: typeof m.energyKwh === 'number' ? m.energyKwh : null,
        })),
      };
    } catch {
      syntheticBaseline = null;
    } finally {
      baselineLoading = false;
      if (!destroyed) {
        syncInputsUi();
        renderResult();
      }
    }
  };

  const loadSyntheticSample = async (): Promise<void> => {
    if (destroyed) return;
    abortInFlight();
    const my = ++seq;
    setStatus('Loading synthetic sample slip…', 'working');
    try {
      const res = await fetch(assetUrl(SAMPLE_SLIP_URL), { cache: 'no-store' });
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      const json: unknown = await res.json();
      if (destroyed || my !== seq) return;
      if (!isRecord(json) || json.source !== 'synthetic-sample') throw new Error('Not a synthetic sample file');
      const wire = guardDetectiveSlip(json.response);
      if (!wire) throw new Error('Sample rejected by guard');
      const imageUrl = typeof json.image === 'string' ? assetUrl(json.image) : null;
      draft = draftFromSlip(wire, { source: 'synthetic-sample', sourceLabel: SYNTHETIC_LABEL, imageUrl });
      setPreview(imageUrl);
      if (inputs.shiftLengthMin === null && draft.shiftLengthMin !== null) inputs.shiftLengthMin = draft.shiftLengthMin;
      setStatus(
        `Synthetic sample loaded — ${draft.machines.length} machines · cached read. Data is generated for this demo, not a real factory log.`,
        'offline',
      );
      toast('Synthetic sample slip loaded — review the values, then approve.');
      audit('detective', 'Synthetic sample slip loaded', SYNTHETIC_LABEL);
      renderAll();
    } catch (err) {
      if (destroyed || my !== seq) return;
      setStatus('Synthetic sample could not be loaded — try entering values by hand.', 'error');
      toast(`Synthetic sample failed: ${err instanceof Error ? err.message : 'unknown error'}`, 'err');
    }
  };

  const startManual = (): void => {
    abortInFlight();
    seq++;
    const names = hooks.getMachineNames();
    draft = emptyDraft(names);
    setPreview(null);
    setStatus('Manual entry — every field starts unknown. Type only what the supervisor confirms.', 'idle');
    toast('Manual entry started — type the confirmed values.');
    audit('detective', 'Manual shift entry started', `${draft.machines.length} machine rows`);
    renderAll();
  };

  const processLive = async (dataUrl: string): Promise<void> => {
    if (destroyed) return;
    abortInFlight();
    const my = ++seq;
    const ctrl = new AbortController();
    inFlight = ctrl;
    draft = null;
    setPreview(dataUrl);
    renderAll();
    setStatus('Reading the slip with AI… (18 s timeout)', 'working');
    loadingRow.hidden = false;

    // No gateway opt-in (window.__PT_AI_ENDPOINT__ / ?ai=1): never fire a doomed
    // network request — say so plainly instead of substituting a sample.
    const endpoint = typeof window !== 'undefined' ? window.__PT_AI_ENDPOINT__ : undefined;
    if (!endpoint) {
      inFlight = null;
      loadingRow.hidden = true;
      setStatus(
        'AI gateway is off in this session — photo not read. Use the synthetic sample or enter values by hand. Nothing was invented.',
        'error',
      );
      toast('AI gateway is off — photo not read. Use the synthetic sample or enter values by hand.', 'warn');
      audit('detective', 'Shift slip photo not read (gateway off)', 'no request sent');
      renderAll();
      return;
    }

    let result: Awaited<ReturnType<typeof aiReadShiftSlip>>;
    try {
      result = await aiReadShiftSlip(dataUrl, {
        assetNames: hooks.getMachineNames(),
        signal: ctrl.signal,
        timeoutMs: SHIFTLOSS_TIMEOUT_MS,
      });
    } catch (err) {
      result = { ok: false, response: null, error: err instanceof Error ? err.message : 'AI read failed', elapsedMs: 0 };
    }
    if (destroyed || my !== seq) return;
    if (inFlight === ctrl) inFlight = null;
    loadingRow.hidden = true;

    if (result.ok && result.response) {
      draft = draftFromSlip(result.response, {
        source: 'live-ai',
        sourceLabel: 'Live AI read of uploaded slip — draft, review before approving',
        imageUrl: dataUrl,
      });
      setStatus(
        `Live AI read — ${draft.machines.length} machines · ${Math.round(draft.overallConfidence * 100)}% overall confidence · ${Math.round(
          result.elapsedMs,
        )} ms. Review before approving.`,
        'ready',
      );
      toast('Slip read by AI — check the values and approve them.');
      audit('detective', 'Shift slip read (live AI)', `${draft.machines.length} machines`);
      renderAll();
    } else {
      const detail = result.error || 'AI unavailable';
      setStatus('AI gateway unavailable — photo not read. Use the synthetic sample or enter values by hand. Nothing was invented.', 'error');
      toast(`Photo not read: ${detail}`, 'err');
      audit('detective', 'Shift slip read failed', detail);
      renderAll();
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
      setStatus('Could not read that image — try another photo or the synthetic sample.', 'error');
      toast(`Could not read image: ${err instanceof Error ? err.message : 'unknown error'}`, 'err');
    }
  };

  const reset = (): void => {
    abortInFlight();
    seq++;
    draft = null;
    setPreview(null);
    loadingRow.hidden = true;
    setStatus('No slip loaded — try the synthetic sample, or enter values by hand.', 'idle');
    renderAll();
  };

  const cancelLive = (): void => {
    abortInFlight();
    setStatus('Live read cancelled — nothing was read or applied.', 'offline');
    toast('Live read cancelled.', 'warn');
    audit('detective', 'Live shift-slip read cancelled', 'no data applied');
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
  on(drop, 'dragleave', () => drop.classList.remove('dragover'));
  on(drop, 'drop', (ev) => {
    ev.preventDefault();
    drop.classList.remove('dragover');
    const de = ev as DragEvent;
    void handleFile(de.dataTransfer?.files?.[0] ?? null);
  });
  on(fileInput, 'change', () => {
    const file = fileInput.files?.[0] ?? null;
    fileInput.value = '';
    void handleFile(file);
  });
  on(sampleBtn, 'click', () => void loadSyntheticSample());
  on(manualBtn, 'click', () => startManual());
  on(resetBtn, 'click', () => reset());
  on(cancelBtn, 'click', () => cancelLive());
  on(approveBtn, 'click', () => approve());
  on(saveBtn, 'click', () => saveAsBaseline());
  on(exportBtn, 'click', () => void exportXlsx());
  on(showTwinBtn, 'click', () => {
    const id = lastAnomaly?.assetId ?? null;
    if (id !== null) hooks.onShowInTwin?.(id);
  });

  for (const { input, key } of inputEls) {
    on(input, 'input', () => {
      const raw = input.value;
      if (raw.trim() === '') {
        inputs = { ...inputs, [key]: null };
        input.classList.remove('invalid');
      } else {
        const n = parseNum(raw);
        if (n === null || n < 0) {
          input.classList.add('invalid');
          return;
        }
        input.classList.remove('invalid');
        inputs = { ...inputs, [key]: n };
      }
      syncInputsUi();
      renderResult();
    });
  }

  on(exampleBtn, 'click', () => {
    inputs = {
      tariffNprKwh: 8.55,
      unitMarginNpr: 12,
      downtimeNprHr: 900,
      shiftLengthMin: inputs.shiftLengthMin ?? draft?.shiftLengthMin ?? 480,
    };
    exampleNote.textContent = `Example values loaded — ${EXAMPLE_NOTE}`;
    syncInputsUi();
    renderResult();
    toast('Example inputs loaded (labelled examples — confirm with the plant).', 'warn');
    audit('detective', 'Example cost inputs loaded', 'tariff 8.55 · margin 12 · downtime 900/hr');
  });

  on(baseSelect, 'change', () => {
    const v = baseSelect.value;
    baselineMode = v === 'saved' ? 'saved' : v === 'manual' ? 'manual' : 'synthetic';
    syncInputsUi();
    renderManualBaseline();
    renderResult();
  });

  // --- Boot ----------------------------------------------------------------
  renderAll();
  void loadSyntheticBaseline();

  const destroy = (): void => {
    if (destroyed) return;
    destroyed = true;
    abortInFlight();
    ac.abort();
    root.remove();
  };

  const refresh = (): void => {
    if (destroyed) return;
    renderManualBaseline();
    renderResult();
  };

  return { destroy, reset, refresh };
}

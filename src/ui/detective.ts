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
  FieldAuditEntry,
  MachineFieldKey,
  QuoteTier,
  ShiftDraft,
  ShiftMachineRow,
  ShiftSnapshot,
  StopReason,
} from '../detective/types';
import {
  AVERAGE_TARIFF_LABEL,
  STOP_REASONS,
  STOP_REASON_LABELS,
  averageTariffFromBill,
  baselineKeyOf,
  computeCosts,
  detectAnomaly,
  draftFromSlip,
  draftHasUnclassifiedStops,
  emptyDraft,
  fmtNum,
  fmtSigned,
  matchesBaselineKey,
  rollingBaseline,
  snapshotFromDraft,
  stopTotals,
  suggestionFor,
} from '../detective/engine';
import { parseTypedSlip, typedSlipToWire } from '../detective/textparse';
import {
  SHIFTLOSS_TIMEOUT_MS,
  aiReadShiftSlipWithSecondLook,
  guardDetectiveSlip,
  type SecondLookShiftLossResult,
} from '../ai/shiftloss';
import {
  runInvestigation,
  type EvidenceItem,
  type InvestigationInput,
  type InvestigationResult,
  type PlantSource,
} from '../ai/agent';
import {
  HISTORY_KEY,
  entryMatchesKey,
  exportHistory,
  importHistory,
  isBaselineEligible,
  loadHistory,
  medianOfEntries,
  saveConfirmedShift,
  type HistoryDataset,
  type HistoryEntry,
  type HistoryKey,
  type HistoryMeta,
} from '../detective/history';
import {
  nextShiftCard,
  nextShiftCardText,
  recurrenceVerdict,
  type NextShiftCard,
  type RecurrenceResult,
  type RecurrenceVerdict,
} from '../detective/followup';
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
  getAiMode?(): 'hosted' | 'local' | 'offline';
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
const NEXT_SHIFT_URL = 'samples/detective/next_night_shift.json';
const NEXT_SHIFT_LABEL = 'Synthetic sample slip (next night shift) — NOT a real factory log';
const PLANT_SOURCES_URL = 'knowledge/plant_sources.json';
const SYNTHETIC_LABEL = 'Synthetic sample slip (night shift) — NOT a real factory log';
const TYPED_LABEL = 'Typed text — parsed draft, review before approving';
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

/** Map one synthetic demo baseline file to a ShiftSnapshot; null when invalid. */
function snapshotFromSyntheticBaseline(
  json: unknown,
  fallbackMeta?: Record<string, unknown>,
): ShiftSnapshot | null {
  if (!isRecord(json) || json.source !== 'synthetic-sample' || !isRecord(json.snapshot)) return null;
  const s = json.snapshot;
  if (!Array.isArray(s.machines)) return null;
  const meta = isRecord(json.meta) ? json.meta : {};
  const fb = fallbackMeta ?? {};
  const tag = (k: 'sku' | 'line' | 'dataset' | 'shiftName'): string | undefined => {
    const sv = s[k];
    if (typeof sv === 'string') return sv;
    const mv = meta[k];
    if (typeof mv === 'string') return mv;
    const fv = fb[k];
    if (typeof fv === 'string') return fv;
    return undefined;
  };
  const sku = tag('sku');
  const line = tag('line');
  const dataset = tag('dataset');
  const shiftName = tag('shiftName');
  return {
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
    ...(sku !== undefined ? { sku } : {}),
    ...(line !== undefined ? { line } : {}),
    ...(dataset !== undefined ? { dataset } : {}),
    ...(shiftName !== undefined ? { shiftName } : {}),
  };
}

function tierSpan(tier: QuoteTier): HTMLSpanElement {
  const s = el('span', 'det-tier', tier);
  s.dataset.tier = tier;
  return s;
}

function isPlantSourceLike(v: unknown): v is PlantSource {
  if (!isRecord(v)) return false;
  return (
    typeof v.id === 'string' &&
    typeof v.title === 'string' &&
    typeof v.publisher === 'string' &&
    typeof v.snippet === 'string' &&
    Array.isArray(v.tags) &&
    (v.kind === 'reference' || v.kind === 'assumption' || v.kind === 'safety')
  );
}

const VERDICT_LABEL: Record<RecurrenceVerdict, string> = {
  Recurred: 'RECURRED',
  Improved: 'IMPROVED',
  'Not enough data': 'NOT ENOUGH DATA',
  'metric recheck — cost unknown': 'METRIC RECHECK — COST UNKNOWN',
  'Crossed — below materiality': 'CROSSED — BELOW MATERIALITY',
};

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
  let baselineMode: 'synthetic' | 'saved' | 'manual' | 'rolling' = 'synthetic';
  let syntheticBaseline: ShiftSnapshot | null = null;
  let syntheticPriors: ShiftSnapshot[] = [];
  let savedBaseline: ShiftSnapshot | null = loadSavedBaseline();
  let manualBaseline: ShiftSnapshot | null = null;
  let tariffSource: 'manual' | 'example' | 'bill' = 'manual';
  let supervisorQuestion: string | null = null;
  let inFlight: AbortController | null = null;
  let seq = 0;
  let destroyed = false;
  let lastAnomaly: AnomalyResult | null = null;
  let baselineLoading = false;
  let currentAiMode: 'hosted' | 'local' | 'offline' = hooks.getAiMode?.() ?? 'offline';
  let investigationSig = '';
  let investigationRunId = 0;
  let investigating = false;
  let plantSourcesCache: PlantSource[] | null = null;
  let loadingNextShift = false;
  let lastRecurrenceCard: NextShiftCard | null = null;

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
  const aiPill = el('span', 'det-ai-pill', 'AI offline · deterministic mode');
  aiPill.id = 'det-ai-mode';
  aiPill.dataset.mode = 'offline';
  const headChips = el('div', 'det-head-chips');
  headChips.append(honestyChip, aiPill);
  head.append(titleWrap, headChips);
  const hostedBanner = el(
    'div',
    'det-hosted-banner',
    'Demo data — not a real plant. AI runs through the hosted proxy; every rupee still comes from the deterministic engine.',
  );
  hostedBanner.id = 'det-hosted-banner';
  hostedBanner.hidden = true;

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

  // Typed / pasted intake (P3.5): plain text -> the same editable draft, never auto-approved.
  const typedWrap = el('div', 'det-typed');
  const typedHint = el('div', 'det-typed-hint', 'OR TYPE / PASTE THE FIGURES — ONE MACHINE PER LINE, LABELLED NUMBERS');
  const textInput = el('textarea', 'det-typed-input');
  textInput.id = 'det-text-input';
  textInput.rows = 3;
  textInput.placeholder = 'Blow Moulder 1: runtime 428 min, output 4320, rejected 372, energy 310 kWh';
  textInput.setAttribute('aria-label', 'Type or paste shift figures');
  const textBtn = el('button', 'det-btn', 'Read typed slip');
  textBtn.id = 'det-text-read';
  textBtn.type = 'button';
  typedWrap.append(typedHint, textInput, textBtn);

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
  srcCard.append(srcHead, drop, previewWrap, actions, typedWrap, statusEl, loadingRow, srcNote);

  // --- Card 2: review ------------------------------------------------------
  const revCard = el('div', 'det-card det-review');
  const revHead = el('div', 'det-card-head');
  const revMeta = el('span', 'det-meta', 'NO DRAFT YET');
  revHead.append(el('h4', undefined, '2 · Review & approve'), revMeta);
  const revNote = el('div', 'det-review-note', 'Output = good units; gross = output + rejected');
  const supBanner = el('div', 'det-needs-supervisor');
  supBanner.id = 'det-needs-supervisor';
  supBanner.hidden = true;
  const supBannerTitle = el(
    'div',
    'det-needs-supervisor-title',
    'Two readings disagreed — confirm the flagged values before approving.',
  );
  const supQuestionEl = el('div', 'det-needs-supervisor-question');
  const supConfirmBtn = el('button', 'det-btn', 'Supervisor confirmed the disputed values');
  supConfirmBtn.id = 'det-confirm-supervisor';
  supConfirmBtn.type = 'button';
  supBanner.append(supBannerTitle, supQuestionEl, supConfirmBtn);
  const revTableWrap = el('div', 'det-review-table');
  revTableWrap.id = 'det-review-wrap';
  const auditLog = el('div', 'det-audit-log');
  auditLog.id = 'det-audit-log';
  auditLog.hidden = true;
  const approveRow = el('div', 'det-approve-row');
  const approveBtn = el('button', 'det-btn primary', 'Approve values for calculation');
  approveBtn.id = 'det-approve';
  approveBtn.type = 'button';
  approveBtn.disabled = true;
  const approvedNote = el('span', 'det-approved-note', 'Confirmed by the supervisor — only these approved numbers are used in the cost maths.');
  approvedNote.id = 'det-approved-note';
  approvedNote.hidden = true;
  const approveBlock = el('div', 'det-approve-block', 'Classify unclassified stop minutes before approving.');
  approveBlock.id = 'det-approve-block';
  approveBlock.hidden = true;
  approveRow.append(approveBtn, approvedNote, approveBlock);
  revCard.append(revHead, revNote, supBanner, revTableWrap, auditLog, approveRow);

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
  let tariffBillLabel: HTMLElement | null = null;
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
    if (d.id === 'det-tariff') {
      tariffBillLabel = el('span', 'det-tariff-bill-label', AVERAGE_TARIFF_LABEL);
      tariffBillLabel.id = 'det-tariff-bill-label';
      tariffBillLabel.hidden = true;
      field.append(tariffBillLabel);
    }
    fieldGrid.append(field);
    inputEls.push({ input, flag, key: d.key });
  }
  const exampleRow = el('div', 'det-example-row');
  const exampleBtn = el('button', 'det-btn', 'Load example inputs (labelled)');
  exampleBtn.id = 'det-example-inputs';
  exampleBtn.type = 'button';
  const exampleNote = el('span', 'det-source-note', EXAMPLE_NOTE);
  exampleRow.append(exampleBtn, exampleNote);

  // NEA bill helper — computes an AVERAGE tariff from the last bill.
  const billDetails = el('details', 'det-bill');
  const billSummary = el('summary', 'det-bill-summary', 'Compute average tariff from last NEA bill');
  billDetails.append(billSummary);
  const billGrid = el('div', 'det-bill-grid');
  const billDefs: Array<{ id: string; label: string; step: string }> = [
    { id: 'det-bill-total', label: 'Bill total (NPR)', step: '0.01' },
    { id: 'det-bill-demand', label: 'Demand charge (NPR)', step: '0.01' },
    { id: 'det-bill-kwh', label: 'kWh billed', step: '1' },
  ];
  const billInputs: Record<string, HTMLInputElement> = {};
  for (const bd of billDefs) {
    const field = el('label', 'det-field');
    const input = el('input', 'det-input');
    input.id = bd.id;
    input.type = 'number';
    input.min = '0';
    input.step = bd.step;
    input.placeholder = 'unknown';
    input.autocomplete = 'off';
    field.append(el('span', undefined, bd.label), input);
    billGrid.append(field);
    billInputs[bd.id] = input;
  }
  const billApplyBtn = el('button', 'det-btn', 'Use average tariff from bill');
  billApplyBtn.id = 'det-bill-apply';
  billApplyBtn.type = 'button';
  const billNote = el('div', 'det-bill-note');
  billNote.id = 'det-bill-note';
  billDetails.append(billGrid, billApplyBtn, billNote);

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
  const optRolling = el('option', undefined, 'Rolling median of last 3 synthetic night baselines (n=3 claim rule)');
  optRolling.value = 'rolling';
  optRolling.disabled = true;
  baseSelect.append(optSynthetic, optSaved, optManual, optRolling);
  const rollingHint = el('div', 'det-rolling-hint');
  rollingHint.id = 'det-rolling-hint';
  rollingHint.hidden = true;
  const baseNote = el('div', 'det-baseline-note', 'Synthetic baseline loading…');
  baseNote.id = 'det-baseline-note';
  baselineWrap.append(baseLabel, baseSelect, rollingHint, baseNote);

  const manualBox = el('div', 'det-manual-base');
  manualBox.id = 'det-manual-base';
  manualBox.hidden = true;
  inpCard.append(inpHead, fieldGrid, exampleRow, billDetails, baselineWrap, manualBox);

  // --- Card 4: result ------------------------------------------------------
  const resCard = el('div', 'det-card det-result');
  const resHead = el('div', 'det-card-head');
  resHead.append(el('h4', undefined, '4 · Supported anomaly & next step'), el('span', 'det-meta', 'ONE ANOMALY · WORKING SHOWN'));
  const resultHost = el('div', 'det-result-host');
  resultHost.id = 'det-result';
  const investigateBox = el('div', 'det-investigate-box');
  const investigateBtn = el('button', 'det-btn', 'Investigate with AI');
  investigateBtn.id = 'det-investigate';
  investigateBtn.type = 'button';
  investigateBtn.disabled = true;
  investigateBtn.title = 'Approve the values and get a decided anomaly first';
  const investigateOut = el('div', 'det-investigate-out');
  investigateOut.id = 'det-investigate-out';
  investigateBox.append(investigateBtn, investigateOut);
  resCard.append(resHead, resultHost, investigateBox);

  // --- Card 5: map ---------------------------------------------------------
  const recurrenceHost = el('div', 'det-recurrence-host');
  recurrenceHost.id = 'det-recurrence-host';
  recurrenceHost.hidden = true;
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
  const nextShiftBtn = el('button', 'det-btn', 'Load next shift → check recurrence');
  nextShiftBtn.id = 'det-next-shift';
  nextShiftBtn.type = 'button';
  nextShiftBtn.disabled = true;
  nextShiftBtn.title = 'Loads the synthetic 5th shift and checks whether the flagged anomaly recurred';
  const exportBtn = el('button', 'det-btn primary', 'Download confirmed shift (.xlsx)');
  exportBtn.id = 'det-export';
  exportBtn.type = 'button';
  exportBtn.disabled = true;
  const footNote = el(
    'span',
    'det-foot-note',
    'The .xlsx holds the confirmed values, the formulas and the anomaly as text — anything unknown is written as “unknown”, never estimated.',
  );
  foot.append(saveBtn, nextShiftBtn, exportBtn, footNote);

  const ledgerRow = el('div', 'det-ledger-row');
  const ledgerBadge = el('span', 'det-ledger-badge', 'Ledger: on this device only · 0 confirmed shifts');
  ledgerBadge.id = 'det-ledger-badge';
  const historyExportBtn = el('button', 'det-btn ghost', 'Export history (.json)');
  historyExportBtn.id = 'det-history-export';
  historyExportBtn.type = 'button';
  const historyImportBtn = el('button', 'det-btn ghost', 'Import history (.json)');
  historyImportBtn.id = 'det-history-import';
  historyImportBtn.type = 'button';
  const historyFileInput = el('input');
  historyFileInput.id = 'det-history-file';
  historyFileInput.type = 'file';
  historyFileInput.accept = 'application/json,.json';
  historyFileInput.hidden = true;
  ledgerRow.append(ledgerBadge, historyExportBtn, historyImportBtn, historyFileInput);

  colLeft.append(srcCard, revCard);
  colRight.append(inpCard, resCard, recurrenceHost, mapCard);
  root.append(head, stepsEl, hostedBanner, grid, foot, ledgerRow);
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

  function renderAiMode(mode: 'hosted' | 'local' | 'offline'): void {
    currentAiMode = mode;
    aiPill.dataset.mode = mode;
    aiPill.textContent =
      mode === 'hosted'
        ? 'Live AI · hosted proxy'
        : mode === 'local'
          ? 'Live AI · local gateway'
          : 'AI offline · deterministic mode';
    hostedBanner.hidden = mode !== 'hosted';
  }

  const updateLedgerBadge = (): void => {
    const n = loadHistory().length;
    ledgerBadge.textContent = `Ledger: on this device only · ${n} confirmed shift${n === 1 ? '' : 's'}`;
  };

  const historyDatasetOf = (d: ShiftDraft): HistoryDataset =>
    d.dataset === 'synthetic-demo'
      ? 'synthetic-demo'
      : d.dataset === 'plant-a'
        ? 'plant-a'
        : d.source === 'synthetic-sample'
          ? 'synthetic-demo'
          : 'user-upload';

  const historyMetaFromDraft = (d: ShiftDraft, approvedAtOverride?: string): HistoryMeta => ({
    sku: d.sku ?? '',
    line: d.line ?? '',
    dataset: historyDatasetOf(d),
    shiftName: d.shiftName || '',
    date: d.date || '',
    approvedAt: approvedAtOverride ?? d.approvedAt ?? new Date().toISOString(),
  });

  const historyKeyFromDraft = (d: ShiftDraft): HistoryKey => {
    const meta = historyMetaFromDraft(d);
    return { sku: meta.sku, line: meta.line, dataset: meta.dataset, shiftName: meta.shiftName };
  };

  const snapshotFromHistoryEntry = (e: HistoryEntry): ShiftSnapshot => ({
    label: e.snapshot.label,
    origin: e.snapshot.origin,
    shiftLengthMin: e.snapshot.shiftLengthMin,
    machines: e.snapshot.machines,
    ...(e.meta.sku ? { sku: e.meta.sku } : {}),
    ...(e.meta.line ? { line: e.meta.line } : {}),
    dataset: e.meta.dataset,
    ...(e.meta.shiftName ? { shiftName: e.meta.shiftName } : {}),
  });

  const ledgerPriorsFor = (d: ShiftDraft): HistoryEntry[] => {
    const key = historyKeyFromDraft(d);
    let entries = loadHistory().filter((e) => entryMatchesKey(e, key) && isBaselineEligible(e.meta));
    const curDate = (d.date || '').trim().toLowerCase();
    const curShift = (d.shiftName || '').trim().toLowerCase();
    if (curDate) {
      entries = entries.filter(
        (e) => !(e.meta.date.trim().toLowerCase() === curDate && e.meta.shiftName.trim().toLowerCase() === curShift),
      );
    }
    return entries;
  };

  const rollingContext = (
    d: ShiftDraft,
  ): { baseline: ShiftSnapshot | null; prior: ShiftSnapshot[]; count: number } => {
    const ledgerPriors = ledgerPriorsFor(d);
    if (ledgerPriors.length >= 3) {
      const last = ledgerPriors.slice(-7);
      return {
        baseline: medianOfEntries(last),
        prior: last.map(snapshotFromHistoryEntry),
        count: last.length,
      };
    }
    const key = baselineKeyOf(d);
    const sp = syntheticPriors.filter((s) => matchesBaselineKey(s, key));
    if (sp.length >= 3) {
      return { baseline: rollingBaseline(sp, key), prior: sp, count: Math.min(sp.length, 7) };
    }
    return { baseline: null, prior: [], count: sp.length };
  };

  const rollingForDraft = (): ShiftSnapshot | null => {
    if (!draft) return null;
    return rollingContext(draft).baseline;
  };

  const rollingLabel = (): string => {
    if (!draft) return 'Rolling median of last 3 matching synthetic night shifts (synthetic demo)';
    const n = rollingContext(draft).count;
    return `Rolling median of last ${n} matching synthetic night shifts (synthetic demo)`;
  };

  const currentBaseline = (): ShiftSnapshot | null => {
    if (baselineMode === 'synthetic') return syntheticBaseline;
    if (baselineMode === 'saved') return savedBaseline;
    if (baselineMode === 'rolling') return rollingForDraft();
    return manualBaseline;
  };

  const baselineLabelOf = (b: ShiftSnapshot | null): string | undefined => {
    if (!b) return undefined;
    return b.origin === 'synthetic-sample' ? `${b.label} (synthetic sample)` : b.label;
  };

  const currentBaselineLabel = (): string | undefined => {
    if (baselineMode === 'rolling') {
      return rollingForDraft() ? rollingLabel() : undefined;
    }
    return baselineLabelOf(currentBaseline());
  };

  const detectFor = (d: ShiftDraft, baseline: ShiftSnapshot | null): AnomalyResult => {
    const key = baselineMode === 'rolling' ? baselineKeyOf(d) : undefined;
    let prior: ShiftSnapshot[] | undefined;
    if (baselineMode === 'rolling') {
      const rc = rollingContext(d);
      prior = rc.prior.length ? rc.prior : undefined;
    }
    return detectAnomaly({
      draft: d,
      baseline,
      inputs,
      baselineLabel: currentBaselineLabel(),
      resolveAssetId: (name) => hooks.resolveAssetId(name),
      ...(key ? { baselineKey: key } : {}),
      ...(prior ? { prior } : {}),
    });
  };

  function seedDemoHistory(items: Array<{ url: string; json: unknown }>, sampleMeta: Record<string, unknown>): void {
    const entries: HistoryEntry[] = [];
    items.forEach((item, idx) => {
      const bj = item.json;
      if (!isRecord(bj) || bj.source !== 'synthetic-sample' || !isRecord(bj.snapshot)) return;
      const snap = snapshotFromSyntheticBaseline(bj, sampleMeta);
      if (!snap) return;
      const metaRaw = isRecord(bj.meta) ? bj.meta : {};
      const str = (k: string, fallback?: unknown): string => {
        const v = metaRaw[k];
        if (typeof v === 'string') return v;
        return typeof fallback === 'string' ? fallback : '';
      };
      const match = /night_(\d+)\.json/i.exec(item.url);
      const num = match ? Number(match[1]) : idx + 1;
      const day = String(14 + (Number.isFinite(num) && num > 0 ? num : idx + 1)).padStart(2, '0');
      const savedAt = `2026-12-${day}T07:30:00.000Z`;
      const meta: HistoryMeta = {
        sku: str('sku', sampleMeta.sku),
        line: str('line', sampleMeta.line),
        dataset: 'synthetic-demo',
        shiftName: str('shiftName', sampleMeta.shiftName),
        date: str('date'),
        approvedAt: str('approvedAt') || savedAt,
      };
      const snapshot: ShiftSnapshot = {
        label: snap.label,
        origin: 'synthetic-sample',
        shiftLengthMin: snap.shiftLengthMin,
        machines: snap.machines,
      };
      entries.push({ id: `demo-night-${num}`, meta, snapshot, savedAt });
    });
    if (!entries.length) return;
    try {
      importHistory(JSON.stringify({ version: 1, key: HISTORY_KEY, entries }));
    } catch {
      /* seeding is best-effort */
    }
  }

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

  function syncAuditLog(): void {
    const entries: FieldAuditEntry[] = [];
    if (draft) {
      for (const row of draft.machines) {
        if (row.audit) for (const e of row.audit) entries.push(e);
      }
    }
    const last = entries.slice(-6);
    auditLog.replaceChildren();
    auditLog.hidden = last.length === 0;
    for (const e of last) {
      const when = new Date(e.at);
      const time = Number.isNaN(when.getTime()) ? e.at : when.toTimeString().slice(0, 8);
      const from = e.from === null ? '—' : String(e.from);
      const to = e.to === null ? '—' : String(e.to);
      auditLog.append(el('div', 'det-audit-line', `${e.field}: ${from} → ${to} · by ${e.by} · ${time}`));
    }
  }

  function logFieldEdit(
    row: ShiftMachineRow,
    field: string,
    from: number | string | null,
    to: number | string | null,
  ): void {
    if (!draft) return;
    const entry: FieldAuditEntry = {
      field,
      by: draft.supervisor || 'Supervisor',
      at: new Date().toISOString(),
      from,
      to,
    };
    if (!row.audit) row.audit = [];
    row.audit.push(entry);
    syncAuditLog();
  }

  function syncApproveUi(): void {
    if (!draft) {
      approveBtn.disabled = true;
      approveBtn.textContent = 'Approve values for calculation';
      approvedNote.hidden = true;
      approveBlock.hidden = true;
      return;
    }
    const blockedStops = draftHasUnclassifiedStops(draft);
    const blockedSupervisor = draft.needs_supervisor === true;
    approveBtn.disabled = draft.approved || draft.machines.length === 0 || blockedStops || blockedSupervisor;
    approveBtn.textContent = draft.approved ? 'Approved — values confirmed' : 'Approve values for calculation';
    approvedNote.hidden = !draft.approved;
    approveBlock.hidden = !blockedStops;
    approveBlock.textContent = 'Classify unclassified stop minutes before approving.';
  }

  function renderNeedsSupervisor(): void {
    const show = !!draft && draft.needs_supervisor === true;
    supBanner.hidden = !show;
    if (!show) return;
    supQuestionEl.textContent = supervisorQuestion ?? '';
    supQuestionEl.hidden = !supervisorQuestion;
  }

  function unapprove(): void {
    if (!draft) return;
    draft.approved = false;
    draft.approvedAt = null;
    renderHonestyChip();
    syncApproveUi();
  }

  function updateStopTotals(row: ShiftMachineRow, elTotals: HTMLElement): void {
    const t = stopTotals(row.stops);
    elTotals.dataset.controllable = String(t.controllable);
    elTotals.dataset.external = String(t.external);
    elTotals.dataset.unclassified = String(t.unclassified);
    const hasStops = Array.isArray(row.stops) && row.stops.length > 0;
    const parts: string[] = [];
    if (t.controllable > 0) parts.push(`controllable ${fmtNum(t.controllable)} min (priced)`);
    if (t.external > 0) parts.push(`external ${fmtNum(t.external)} min (not priced)`);
    if (t.unclassified > 0) parts.push(`unclassified ${fmtNum(t.unclassified)} min (blocked)`);
    if (parts.length) elTotals.textContent = parts.join(' · ');
    else elTotals.textContent = hasStops ? '0 stop minutes recorded' : 'no stops — downtime = shift length − runtime fallback';
  }

  function renderReview(): void {
    revTableWrap.replaceChildren();
    renderNeedsSupervisor();
    if (!draft) {
      revMeta.textContent = 'NO DRAFT YET';
      revTableWrap.append(
        el(
          'p',
          'det-empty',
          'Load a slip or enter values by hand — extracted fields appear here with confidence and the quoted paper text.',
        ),
      );
      syncApproveUi();
      syncAuditLog();
      return;
    }
    const kindText =
      draft.source === 'synthetic-sample' ? 'SYNTHETIC SAMPLE' : draft.source === 'live-ai' ? 'LIVE AI READ' : 'MANUAL ENTRY';
    const handwrittenNote = draft.slip_meta?.handwritten ? ' · handwritten slip' : '';
    revMeta.textContent = `${kindText} · ${draft.shiftName || 'Shift'} ${draft.date || ''} · SUPERVISOR ${draft.supervisor || '—'} · ${Math.round(
      draft.overallConfidence * 100,
    )}% OVERALL${handwrittenNote}`;

    const table = el('table', 'det-table');
    const thead = el('thead');
    const hrow = el('tr');
    for (const h of ['Machine', 'Runtime (min)', 'Output (units)', 'Rejected (units)', 'Energy (kWh)', 'Paper evidence', 'Stops']) {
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
        const prev = row.machine;
        row.machine = nameInput.value;
        markCorrected(row, 'machine');
        if (prev !== row.machine) logFieldEdit(row, 'machine', prev, row.machine);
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
          const prev = row[spec.key];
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
          if (prev !== row[spec.key]) logFieldEdit(row, spec.key, prev, row[spec.key]);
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
        const tier = row.quoteTiers?.[spec.key];
        if (tier) cell.append(tierSpan(tier));
        td.append(cell);
        tr.append(td);
      }

      // Evidence column
      tdEv = el('td');
      tdEv.append(confBadge(row.confidence.machine));
      const qm = row.quotes.machine;
      if (qm) tdEv.append(el('span', 'det-quote', `“${qm}”`));
      const tierM = row.quoteTiers?.machine;
      if (tierM) tdEv.append(tierSpan(tierM));
      if (row.corrected.length) tdEv.append(el('span', 'det-corrected-flag', `edited: ${row.corrected.join(', ')}`));
      tr.append(tdEv);

      // Stops column — per-segment reason + minutes; external shown, never priced.
      const tdStops = el('td', 'det-stops-cell');
      const stopsWrap = el('div', 'det-stops');
      const stopsList = el('div', 'det-stops-list');
      const totalsEl = el('div', 'det-stop-totals');
      const addStopBtn = el('button', 'det-stop-add', '+ stop');
      addStopBtn.type = 'button';
      addStopBtn.setAttribute('aria-label', `Add stop segment for ${row.machine}`);

      const renderStopsList = (): void => {
        stopsList.replaceChildren();
        const stops = row.stops ?? [];
        stops.forEach((seg, i) => {
          const line = el('div', 'det-stop-row');
          const sel = el('select', 'det-stop-reason');
          for (const r of STOP_REASONS) {
            const opt = el('option', undefined, STOP_REASON_LABELS[r]);
            opt.value = r;
            sel.append(opt);
          }
          sel.value = seg.reason;
          sel.setAttribute('aria-label', `Stop reason for ${row.machine} segment ${i + 1}`);
          on(sel, 'change', () => {
            const prev = seg.reason;
            const next = sel.value as StopReason;
            if (!STOP_REASONS.includes(next) || prev === next) return;
            seg.reason = next;
            logFieldEdit(row, `stops[${i}].reason`, prev, next);
            updateStopTotals(row, totalsEl);
            unapprove();
            renderResult();
          });
          const min = el('input', 'det-stop-min');
          min.type = 'number';
          min.min = '0';
          min.max = '1440';
          min.step = '1';
          min.placeholder = 'min';
          min.value = String(seg.minutes);
          min.setAttribute('aria-label', `Stop minutes for ${row.machine} segment ${i + 1}`);
          on(min, 'input', () => {
            const prev = seg.minutes;
            if (min.value.trim() === '') {
              seg.minutes = 0;
              min.classList.remove('invalid');
              min.removeAttribute('aria-invalid');
            } else {
              const n = parseNum(min.value);
              if (n === null || n < 0 || n > 1440) {
                min.classList.add('invalid');
                min.setAttribute('aria-invalid', 'true');
                return;
              }
              min.classList.remove('invalid');
              min.removeAttribute('aria-invalid');
              seg.minutes = n;
            }
            if (prev !== seg.minutes) logFieldEdit(row, `stops[${i}].minutes`, prev, seg.minutes);
            updateStopTotals(row, totalsEl);
            unapprove();
            renderResult();
          });
          const rm = el('button', 'det-stop-remove', '×');
          rm.type = 'button';
          rm.setAttribute('aria-label', `Remove stop segment ${i + 1} for ${row.machine}`);
          on(rm, 'click', () => {
            if (!row.stops) return;
            const removed = row.stops[i];
            row.stops.splice(i, 1);
            if (!row.stops.length) delete row.stops;
            if (removed) logFieldEdit(row, `stops[${i}].reason`, removed.reason, null);
            updateStopTotals(row, totalsEl);
            syncApproveUi();
            renderStopsList();
            renderResult();
          });
          line.append(sel, min, rm);
          stopsList.append(line);
        });
        if (!stops.length) {
          stopsList.append(el('div', 'det-stop-empty', 'No stops recorded — fallback downtime = shift length − runtime.'));
        }
        updateStopTotals(row, totalsEl);
      };

      on(addStopBtn, 'click', () => {
        if (!row.stops) row.stops = [];
        row.stops.push({ reason: 'unclassified', minutes: 0 });
        const idx = row.stops.length - 1;
        logFieldEdit(row, `stops[${idx}].reason`, null, 'unclassified');
        renderStopsList();
        unapprove();
        renderResult();
      });

      renderStopsList();
      stopsWrap.append(stopsList, addStopBtn, totalsEl);
      tdStops.append(stopsWrap);
      tr.append(tdStops);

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

    syncApproveUi();
    syncAuditLog();
  }

  function syncInputsUi(): void {
    for (const { input, flag, key } of inputEls) {
      const v = inputs[key];
      if (document.activeElement !== input) input.value = v === null ? '' : String(v);
      flag.hidden = v !== null;
    }
    if (tariffBillLabel) tariffBillLabel.hidden = tariffSource !== 'bill';
    optSaved.disabled = !savedBaseline;
    optSaved.textContent = savedBaseline
      ? `Previous confirmed shift — ${savedBaseline.label}`
      : 'Previous confirmed shift — none saved yet';
    const rollingCount = draft ? rollingContext(draft).count : syntheticPriors.length;
    optRolling.disabled = rollingCount < 3;
    rollingHint.hidden = rollingCount < 3;
    rollingHint.textContent = `${rollingCount} matching night baselines loaded — choose the rolling median to apply the claim rule (n≥3).`;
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
    } else if (baselineMode === 'rolling') {
      baseNote.textContent = rollingForDraft()
        ? `Baseline: ${rollingLabel()} — synthetic demo, not a real factory log.`
        : 'No matching synthetic night baselines for this slip — choose another baseline.';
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

    if (a.claim) {
      const claimEl = el('div', 'det-claim');
      const materialText =
        a.claim.material === null ? 'unknown — cost inputs incomplete' : a.claim.material ? 'yes' : 'no';
      claimEl.dataset.n = String(a.claim.n);
      claimEl.dataset.crossing = a.claim.crossing ? 'yes' : 'no';
      claimEl.dataset.material = a.claim.material === null ? 'unknown' : a.claim.material ? 'yes' : 'no';
      claimEl.textContent = `Claim rule: n=${a.claim.n} matching priors · crossing: ${
        a.claim.crossing ? 'yes' : 'no'
      } · material: ${materialText}`;
      box.append(claimEl);
    }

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
          'Extra cost vs baseline',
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

  // --- Investigation (evidence-bound brief) --------------------------------
  const evChips = (ids: readonly string[]): HTMLSpanElement => {
    const wrap = el('span', 'ev-chips');
    for (const id of ids) {
      const chip = el('span', 'ev-chip', id);
      chip.dataset.evidenceId = id;
      wrap.append(chip);
    }
    return wrap;
  };

  const appendInvestItem = (
    box: HTMLElement,
    item: { text: string; evidence_ids: string[] },
  ): void => {
    const row = el('div', 'det-item');
    row.append(el('span', 'det-item-text', item.text), evChips(item.evidence_ids));
    box.append(row);
  };

  const investSection = (title: string, body: HTMLElement): HTMLElement => {
    const wrap = el('div', 'det-invest-section');
    wrap.append(el('div', 'det-invest-title', title), body);
    return wrap;
  };

  const formatWhatIf = (ev: EvidenceItem): string => {
    const d = ev.data;
    if (d.available === false) return `${ev.label} — what-if unavailable`;
    const num = (v: unknown): number | null =>
      typeof v === 'number' && Number.isFinite(v) ? v : null;
    const scenario = typeof d.scenario === 'string' ? d.scenario : '';
    if (scenario === 'reject_rate_to_baseline') {
      const cur = num(d.currentRejectRatePct);
      const base = num(d.baselineRejectRatePct);
      const diff = num(d.rejectedLossDifferenceNpr);
      const parts: string[] = [ev.label];
      if (cur !== null && base !== null) parts.push(`reject rate ${fmtNum(cur)}% → ${fmtNum(base)}%`);
      if (diff !== null) parts.push(`rejected loss difference ${fmtNum(diff)}`);
      return parts.join(' · ');
    }
    if (scenario === 'controllable_downtime_to_baseline') {
      const cur = num(d.currentControllableDowntimeMin);
      const base = num(d.baselineControllableDowntimeMin);
      const diff = num(d.downtimeLossDifferenceNpr);
      const parts: string[] = [ev.label];
      if (cur !== null && base !== null) parts.push(`controllable downtime ${fmtNum(cur)} min → ${fmtNum(base)} min`);
      if (diff !== null) parts.push(`downtime loss difference ${fmtNum(diff)}`);
      return parts.join(' · ');
    }
    if (scenario === 'output_to_baseline') {
      const cur = num(d.currentOutputUnits);
      const base = num(d.baselineOutputUnits);
      const shortfall = num(d.outputShortfallUnits);
      const pct = num(d.outputDeltaPct);
      const parts: string[] = [ev.label];
      if (cur !== null && base !== null) parts.push(`output ${fmtNum(cur)} → ${fmtNum(base)}`);
      if (shortfall !== null) parts.push(`shortfall ${fmtNum(shortfall)} units`);
      if (pct !== null) parts.push(`${fmtSigned(pct)}%`);
      return parts.join(' · ');
    }
    const parts: string[] = [ev.label];
    for (const [k, v] of Object.entries(d)) {
      if (k === 'available' || k === 'scenario' || k === 'machine' || k === 'reason') continue;
      if (typeof v === 'number' && Number.isFinite(v)) parts.push(`${k} ${fmtNum(v)}`);
    }
    return parts.join(' · ');
  };

  function renderInvestigation(result: InvestigationResult): void {
    investigateOut.replaceChildren();
    const meta = el('div', 'det-investigate-meta');
    meta.id = 'det-investigate-meta';
    meta.dataset.fallback = result.usedFallback ? 'true' : 'false';
    meta.dataset.modelCalls = String(result.modelCalls);
    meta.textContent = result.usedFallback
      ? `deterministic brief · AI offline · ${result.latencyMs} ms`
      : `live AI · ${result.modelCalls} model call${result.modelCalls === 1 ? '' : 's'} · ${result.latencyMs} ms`;
    investigateOut.append(meta);

    // Trace timeline
    const trace = el('div', 'det-trace');
    trace.id = 'det-trace';
    const stepName: Record<string, string> = {
      check: 'Check',
      compare: 'Compare',
      sources: 'Sources',
      what_if: 'What-if',
    };
    for (const step of result.trace) {
      const row = el('div', 'det-trace-step');
      row.dataset.step = step.step;
      row.append(el('span', 'det-trace-label', `${stepName[step.step] ?? step.step} · ${step.label}`));
      row.append(el('span', 'det-trace-detail', step.detail));
      if (step.evidence_ids.length) row.append(evChips(step.evidence_ids));
      trace.append(row);
    }
    if (!result.trace.length) trace.append(el('div', 'det-trace-step', 'No trace steps recorded.'));
    investigateOut.append(trace);

    // What-if evidence chips (engine arithmetic only)
    const whatIf = result.evidence.filter((e) => e.tool === 'what_if');
    if (whatIf.length) {
      const wrap = el('div', 'det-whatif-row');
      wrap.append(el('div', 'det-invest-title', 'What-if (engine arithmetic only)'));
      for (const ev of whatIf) {
        const chip = el('div', 'det-whatif', formatWhatIf(ev));
        chip.dataset.evidenceId = ev.id;
        wrap.append(chip);
      }
      investigateOut.append(wrap);
    }

    // Claims
    const claims = el('div', 'det-claims');
    claims.id = 'det-claims';
    for (const item of result.final.claims) appendInvestItem(claims, item);
    investigateOut.append(investSection('Claims', claims));

    // Hypothesis (first item)
    const hypothesis = el('div', 'det-hypothesis');
    const hypItem = result.final.hypothesis[0];
    if (hypItem) appendInvestItem(hypothesis, hypItem);
    else hypothesis.append(el('div', 'det-item-text', 'No hypothesis proposed.'));
    investigateOut.append(investSection('Hypothesis (unconfirmed)', hypothesis));

    // Alternatives
    const alternatives = el('div', 'det-alternatives');
    for (const item of result.final.alternatives) appendInvestItem(alternatives, item);
    if (!result.final.alternatives.length) {
      alternatives.append(el('div', 'det-item-text', 'No alternatives recorded.'));
    }
    investigateOut.append(investSection('Alternatives', alternatives));

    // Observation-only checks
    const checks = el('div', 'det-checks');
    for (const item of result.final.checks) appendInvestItem(checks, item);
    investigateOut.append(investSection('Observation-only checks', checks));

    // Brief EN
    const briefEn = el('div', 'det-brief-en');
    for (const item of result.final.brief_en) appendInvestItem(briefEn, item);
    investigateOut.append(investSection('Brief (English)', briefEn));

    // Brief NE (Devanagari)
    const briefNe = el('div', 'det-brief-ne');
    briefNe.lang = 'ne';
    for (const item of result.final.brief_ne) appendInvestItem(briefNe, item);
    investigateOut.append(investSection('Brief (Nepali)', briefNe));
  }

  const canInvestigateNow = (): boolean =>
    !!draft?.approved &&
    !!lastAnomaly &&
    lastAnomaly.kind !== 'needs-approval' &&
    lastAnomaly.kind !== 'needs-baseline';

  function syncInvestigateButton(can: boolean): void {
    if (investigating) {
      investigateBtn.disabled = true;
      investigateBtn.textContent = 'Investigating…';
      investigateBtn.title = 'Investigation in progress…';
      return;
    }
    investigateBtn.disabled = !can;
    investigateBtn.textContent = 'Investigate with AI';
    investigateBtn.title = can
      ? 'Run an evidence-bound investigation (deterministic offline, AI when reachable)'
      : 'Approve the values and get a decided anomaly first';
  }

  const investigationSignature = (d: ShiftDraft, a: AnomalyResult): string => {
    try {
      return JSON.stringify({
        kind: a.kind,
        machine: a.machine,
        current: a.current,
        baseline: a.baseline,
        delta: a.delta,
        cost: a.costDeltaNpr,
        claim: a.claim ?? null,
        approved: d.approved,
        baselineMode,
        baselineLabel: currentBaselineLabel() ?? null,
        inputs,
        machines: d.machines.map((m) => [
          m.machine,
          m.runtimeMin,
          m.outputUnits,
          m.rejectedUnits,
          m.energyKwh,
          m.stops ?? null,
        ]),
      });
    } catch {
      return '';
    }
  };

  const loadPlantSources = async (): Promise<PlantSource[]> => {
    if (plantSourcesCache) return plantSourcesCache;
    try {
      const res = await fetch(assetUrl(PLANT_SOURCES_URL), { cache: 'no-store' });
      if (!res.ok) return [];
      const json: unknown = await res.json();
      const list = Array.isArray(json) ? json.filter(isPlantSourceLike) : [];
      plantSourcesCache = list;
      return list;
    } catch {
      return [];
    }
  };

  const runInvestigate = async (): Promise<void> => {
    if (investigating) return;
    const d = draft;
    const anomaly = lastAnomaly;
    if (!d || !anomaly || !d.approved) return;
    if (anomaly.kind === 'needs-approval' || anomaly.kind === 'needs-baseline') return;
    investigating = true;
    const runId = ++investigationRunId;
    investigateBtn.disabled = true;
    investigateBtn.textContent = 'Investigating…';
    investigateBtn.title = 'Investigation in progress…';
    investigateOut.replaceChildren(
      el('div', 'det-investigate-working', 'Running deterministic checks and building an evidence-bound brief…'),
    );
    try {
      const baseline = currentBaseline();
      const baselineLabel = currentBaselineLabel();
      const effInputs: CostInputs = {
        ...inputs,
        shiftLengthMin: inputs.shiftLengthMin ?? d.shiftLengthMin ?? baseline?.shiftLengthMin ?? null,
      };
      const sources = await loadPlantSources();
      if (destroyed || runId !== investigationRunId) return;
      const hasTags = !!(d.sku || d.line || d.dataset || baselineMode === 'rolling');
      const rc = baselineMode === 'rolling' ? rollingContext(d) : null;
      const priorForInvest =
        rc && rc.prior.length >= 3 ? rc.prior : syntheticPriors.length >= 3 ? syntheticPriors : undefined;
      const input: InvestigationInput = {
        anomaly,
        draftMachines: d.machines,
        baseline,
        baselineLabel,
        inputs: effInputs,
        shiftLengthMin: effInputs.shiftLengthMin,
        approved: d.approved,
        sourceLabel: d.sourceLabel,
        source: d.source,
        sources,
        ...(priorForInvest ? { prior: priorForInvest } : {}),
        ...(hasTags ? { baselineKey: baselineKeyOf(d) } : {}),
      };
      const offline =
        currentAiMode === 'offline' ||
        !(typeof window !== 'undefined' && window.__PT_AI_ENDPOINT__);
      const deps = offline
        ? {
            sources,
            callModel: async () => ({ ok: false, error: 'AI offline — deterministic mode' }),
          }
        : { sources };
      const result = await runInvestigation(input, deps);
      if (destroyed || runId !== investigationRunId) return;
      renderInvestigation(result);
      audit(
        'detective',
        'Investigation brief generated',
        `${result.usedFallback ? 'deterministic fallback' : 'live AI'} · ${result.modelCalls} model call(s) · ${result.latencyMs} ms`,
      );
    } catch (err) {
      if (destroyed || runId !== investigationRunId) return;
      investigateOut.replaceChildren(
        el(
          'div',
          'det-investigate-error',
          `Investigation failed: ${err instanceof Error ? err.message : 'unknown error'}`,
        ),
      );
    } finally {
      if (!destroyed && runId === investigationRunId) {
        investigating = false;
        syncInvestigateButton(canInvestigateNow());
      }
    }
  };

  // --- Return loop: recurrence card + history ledger -----------------------
  function clearRecurrence(): void {
    recurrenceHost.replaceChildren();
    recurrenceHost.hidden = true;
    lastRecurrenceCard = null;
  }

  const copyCardText = async (): Promise<void> => {
    if (!lastRecurrenceCard) return;
    const text = nextShiftCardText(lastRecurrenceCard);
    let copied = false;
    try {
      if (typeof navigator !== 'undefined' && navigator.clipboard?.writeText) {
        await navigator.clipboard.writeText(text);
        copied = true;
      }
    } catch {
      copied = false;
    }
    if (!copied) {
      try {
        const ta = document.createElement('textarea');
        ta.value = text;
        ta.setAttribute('readonly', '');
        ta.style.position = 'fixed';
        ta.style.left = '-9999px';
        document.body.append(ta);
        ta.select();
        copied = document.execCommand('copy');
        ta.remove();
      } catch {
        copied = false;
      }
    }
    toast(copied ? 'Card copied (EN + NE)' : 'Could not copy the card — select the text manually.', copied ? '' : 'warn');
  };

  const printRecurrenceCard = (): void => {
    const cleanup = (): void => document.body.classList.remove('det-print-card');
    try {
      document.body.classList.add('det-print-card');
      window.print();
    } catch {
      cleanup();
    }
    window.setTimeout(cleanup, 800);
    try {
      window.addEventListener('afterprint', cleanup, { once: true });
    } catch {
      /* afterprint unavailable */
    }
  };

  function renderRecurrence(rec: RecurrenceResult): void {
    const card = el('div', 'det-recurrence-card');
    card.id = 'det-recurrence-card';
    card.dataset.verdict = rec.verdict;
    card.dataset.priorCount = String(rec.priorCount);
    card.dataset.extraCost = rec.extraCostNpr === null ? '' : String(rec.extraCostNpr);
    const head = el('div', 'det-card-head');
    head.append(el('h4', undefined, 'Next shift — recurrence check'), el('span', 'det-meta', 'ON THIS DEVICE ONLY'));
    card.append(head);
    const verdict = el('div', 'det-verdict', VERDICT_LABEL[rec.verdict] ?? rec.verdict);
    verdict.dataset.verdict = rec.verdict;
    card.append(verdict);
    card.append(
      el(
        'div',
        'det-recurrence-meta',
        `Compared against ${rec.priorCount} prior confirmed shift${rec.priorCount === 1 ? '' : 's'}`,
      ),
    );
    card.append(
      el(
        'div',
        'det-recurrence-extra',
        rec.extraCostNpr === null
          ? 'Extra cost vs baseline: unknown'
          : `Extra cost vs baseline: NPR ${fmtSigned(rec.extraCostNpr)}`,
      ),
    );
    if (rec.reasons.length) {
      const ul = el('ul', 'det-recurrence-reasons');
      for (const r of rec.reasons) ul.append(el('li', undefined, r));
      card.append(ul);
    }
    const crossing = rec.crossings[0] ?? null;
    let metricLine: string | undefined;
    if (crossing) {
      metricLine =
        crossing.metric === 'reject_rate'
          ? `${crossing.machine} reject rate ${fmtNum(crossing.current)}% vs ${fmtNum(crossing.baseline)}% (${fmtSigned(crossing.delta)} pp)`
          : crossing.metric === 'downtime'
            ? `${crossing.machine} downtime ${fmtNum(crossing.current)} min vs ${fmtNum(crossing.baseline)} min (${fmtSigned(crossing.delta)} min)`
            : `${crossing.machine} output ${fmtNum(crossing.current)} vs ${fmtNum(crossing.baseline)} (${fmtSigned(crossing.delta)}%)`;
    }
    const cardText = nextShiftCard({
      machine: crossing?.machine ?? lastAnomaly?.machine ?? 'Blow Moulder 1',
      verdict: rec.verdict,
      lastShifts: rec.priorCount,
      ...(metricLine ? { metricLine } : {}),
    });
    lastRecurrenceCard = cardText;
    const enBlock = el('div', 'det-card-en');
    for (const line of cardText.en) enBlock.append(el('p', undefined, line));
    const neBlock = el('div', 'det-card-ne');
    neBlock.lang = 'ne';
    for (const line of cardText.ne) neBlock.append(el('p', undefined, line));
    card.append(enBlock, neBlock);
    const actions = el('div', 'det-card-actions');
    const copyBtn = el('button', 'det-btn', 'Copy card (EN + NE)');
    copyBtn.id = 'det-card-copy';
    copyBtn.type = 'button';
    const printBtn = el('button', 'det-btn', 'Print card');
    printBtn.id = 'det-card-print';
    printBtn.type = 'button';
    actions.append(copyBtn, printBtn);
    card.append(actions);
    on(copyBtn, 'click', () => void copyCardText());
    on(printBtn, 'click', () => printRecurrenceCard());
    recurrenceHost.replaceChildren(card);
    recurrenceHost.hidden = false;
  }

  const downloadHistory = (): void => {
    try {
      const text = exportHistory();
      const blob = new Blob([text], { type: 'application/json' });
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = 'paper-twin-history.json';
      document.body.append(a);
      a.click();
      a.remove();
      window.setTimeout(() => {
        try {
          URL.revokeObjectURL(url);
        } catch {
          /* already revoked */
        }
      }, 1000);
      toast('History exported as paper-twin-history.json');
      audit('export', 'Shift Loss Detective: history exported', 'paper-twin-history.json');
    } catch (err) {
      toast(`History export failed: ${err instanceof Error ? err.message : 'unknown error'}`, 'err');
    }
  };

  const importHistoryFile = async (file: File | null): Promise<void> => {
    if (!file) return;
    try {
      const text = await file.text();
      const res = importHistory(text);
      if (!res.ok) {
        toast(`History import failed: ${res.error ?? 'invalid file'}`, 'err');
        return;
      }
      updateLedgerBadge();
      syncInputsUi();
      renderResult();
      toast(`Imported ${res.imported ?? 0} shift(s)`);
      audit('correct', 'Shift Loss Detective: history imported', `${res.imported ?? 0} shift(s)`);
    } catch (err) {
      toast(`History import failed: ${err instanceof Error ? err.message : 'unknown error'}`, 'err');
    }
  };

  const loadNextShift = async (): Promise<void> => {
    if (loadingNextShift || !draft?.approved) return;
    loadingNextShift = true;
    nextShiftBtn.disabled = true;
    try {
      const res = await fetch(assetUrl(NEXT_SHIFT_URL), { cache: 'no-store' });
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      const json: unknown = await res.json();
      if (destroyed) return;
      if (!isRecord(json) || json.source !== 'synthetic-sample') {
        throw new Error('Not a synthetic next-shift file');
      }
      const wire = guardDetectiveSlip(json.response);
      if (!wire) throw new Error('Next shift rejected by guard');
      const imageUrl = typeof json.image === 'string' ? assetUrl(json.image) : null;
      const nextDraft = draftFromSlip(wire, {
        source: 'synthetic-sample',
        sourceLabel: NEXT_SHIFT_LABEL,
        imageUrl,
      });
      const metaRaw = isRecord(json.meta) ? json.meta : {};
      const strTag = (k: 'sku' | 'line' | 'dataset'): string | undefined => {
        const top = json[k];
        if (typeof top === 'string') return top;
        const mv = metaRaw[k];
        return typeof mv === 'string' ? mv : undefined;
      };
      const sku = strTag('sku');
      const line = strTag('line');
      const dataset = strTag('dataset');
      if (sku !== undefined) nextDraft.sku = sku;
      if (line !== undefined) nextDraft.line = line;
      if (dataset !== undefined) nextDraft.dataset = dataset;
      nextDraft.approved = false;
      nextDraft.approvedAt = null;
      draft = nextDraft;
      supervisorQuestion = null;
      setPreview(imageUrl);
      setStatus(
        'Next synthetic shift loaded — synthetic data, not a real factory log. Approve its values to compare.',
        'offline',
      );
      renderAll();
      const flaggedMeta = historyMetaFromDraft(nextDraft, new Date().toISOString());
      const flaggedSnap = snapshotFromDraft(nextDraft, 'Next shift (flagged)');
      const effInputs: CostInputs = {
        ...inputs,
        shiftLengthMin: inputs.shiftLengthMin ?? nextDraft.shiftLengthMin ?? 480,
      };
      const rec = recurrenceVerdict({ snapshot: flaggedSnap, meta: flaggedMeta }, loadHistory(), effInputs);
      renderRecurrence(rec);
      toast(`Next shift loaded — recurrence verdict: ${rec.verdict}.`);
      audit('detective', 'Next shift recurrence checked', `${rec.verdict} · ${rec.priorCount} prior shift(s)`);
    } catch (err) {
      if (destroyed) return;
      toast(`Next shift failed: ${err instanceof Error ? err.message : 'unknown error'}`, 'err');
    } finally {
      loadingNextShift = false;
      if (!destroyed) renderFoot();
    }
  };

  function renderResult(): void {
    lastAnomaly = null;
    resultHost.replaceChildren();
    if (!draft) {
      if (investigationSig !== '') {
        investigationSig = '';
        investigationRunId++;
        investigating = false;
      }
      investigateOut.replaceChildren();
      syncInvestigateButton(false);
      resultHost.append(
        el('div', 'det-result-empty', 'Nothing to compare yet — load a slip, approve its values, and choose a baseline.'),
      );
      renderSteps();
      renderMap();
      renderFoot();
      return;
    }
    const baseline = currentBaseline();
    const a = detectFor(draft, baseline);
    lastAnomaly = a;
    const sig = investigationSignature(draft, a);
    if (sig !== investigationSig) {
      investigationSig = sig;
      investigationRunId++;
      investigating = false;
      investigateOut.replaceChildren();
    }
    resultHost.append(buildAnomalyBlock(a), buildSuggestionBlock(suggestionFor(a)));
    syncInvestigateButton(canInvestigateNow());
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
    const approved = !!draft?.approved;
    saveBtn.disabled = !approved;
    exportBtn.disabled = !approved;
    nextShiftBtn.disabled = !approved || loadingNextShift;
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
    if (draftHasUnclassifiedStops(draft)) {
      toast('Classify unclassified stop minutes before approving.', 'warn');
      return;
    }
    if (draft.needs_supervisor === true) {
      toast('Two readings disagreed — confirm the flagged values before approving.', 'warn');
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
    const d = draft;
    const label = `Confirmed shift — ${d.shiftName || 'Shift'}${d.date ? ` · ${d.date}` : ''}`;
    const snap = snapshotFromDraft(d, label);
    if (!saveSavedBaseline(snap)) {
      toast('Could not save the baseline (storage unavailable).', 'warn');
      return;
    }
    savedBaseline = snap;
    const meta = historyMetaFromDraft(d, d.approvedAt || new Date().toISOString());
    const ledgerRes = saveConfirmedShift(snap, meta);
    updateLedgerBadge();
    // Keep the current comparison on screen — the saved shift becomes the
    // "previous confirmed shift" option for the next one.
    syncInputsUi();
    renderResult();
    if (ledgerRes.stored) {
      toast(`Saved “${snap.label}” as the previous confirmed shift and added to the ledger.`);
    } else if (ledgerRes.reason) {
      toast(`Saved as previous baseline — ${ledgerRes.reason}`, 'warn');
    } else if (ledgerRes.error) {
      toast(`Saved as previous baseline, but the ledger did not store it: ${ledgerRes.error}`, 'warn');
    } else {
      toast(`Saved “${snap.label}” as the previous confirmed shift — pick it in the baseline list next time.`);
    }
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
    const a = lastAnomaly ?? detectFor(draft, baseline);
    try {
      const { buildDetectiveXlsx, detectiveXlsxFilename, downloadBytes } = await import('../detective/xlsx');
      const bytes = await buildDetectiveXlsx({
        draft,
        inputs: effInputs,
        breakdown,
        baseline,
        baselineLabel: currentBaselineLabel() ?? null,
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
      const metaRaw = isRecord(json.meta) ? json.meta : {};
      const strTag = (k: 'sku' | 'line' | 'dataset'): string | undefined => {
        const top = json[k];
        if (typeof top === 'string') return top;
        const mv = metaRaw[k];
        return typeof mv === 'string' ? mv : undefined;
      };
      const sku = strTag('sku');
      const line = strTag('line');
      const dataset = strTag('dataset');
      if (sku !== undefined) draft.sku = sku;
      if (line !== undefined) draft.line = line;
      if (dataset !== undefined) draft.dataset = dataset;
      supervisorQuestion = null;

      // Synthetic demo priors (rolling median / claim rule). Failures leave
      // priors empty — never fail the sample load because of a baseline fetch.
      if (Array.isArray(json.baselines)) {
        const urls = json.baselines.filter((u): u is string => typeof u === 'string');
        const fetched = await Promise.all(
          urls.map(async (u) => {
            try {
              const r = await fetch(assetUrl(u), { cache: 'no-store' });
              if (!r.ok) return null;
              const bj: unknown = await r.json();
              return { url: u, json: bj };
            } catch {
              return null;
            }
          }),
        );
        if (destroyed || my !== seq) return;
        const valid = fetched.filter((x): x is { url: string; json: unknown } => x !== null);
        syntheticPriors = valid
          .map((x) => snapshotFromSyntheticBaseline(x.json, metaRaw))
          .filter((s): s is ShiftSnapshot => s !== null);
        seedDemoHistory(valid, metaRaw);
        updateLedgerBadge();
      }

      clearRecurrence();
      setPreview(imageUrl);
      if (inputs.shiftLengthMin === null && draft.shiftLengthMin !== null) inputs.shiftLengthMin = draft.shiftLengthMin;
      setStatus(
        `Synthetic sample loaded — ${draft.machines.length} machines · local fixture read. Data is generated for this demo, not a real factory log.`,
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
    supervisorQuestion = null;
    clearRecurrence();
    setPreview(null);
    setStatus('Manual entry — every field starts unknown. Type only what the supervisor confirms.', 'idle');
    toast('Manual entry started — type the confirmed values.');
    audit('detective', 'Manual shift entry started', `${draft.machines.length} machine rows`);
    renderAll();
  };

  /**
   * P3.5 typed intake. Deterministic parser only — no network, no invented values.
   * A parsed slip is an ordinary unapproved draft: review first, then approve.
   */
  const readTyped = (): void => {
    if (destroyed) return;
    abortInFlight();
    seq++;
    const raw = textInput.value ?? '';
    if (!raw.trim()) {
      setStatus('Type or paste the shift figures first — one machine per line with labelled numbers.', 'error');
      return;
    }
    const parsed = parseTypedSlip(raw, hooks.getMachineNames());
    if (!parsed) {
      setStatus(
        'Could not parse the typed text — label the numbers (runtime, output, rejected, energy) or use "Enter values by hand". Nothing was loaded.',
        'error',
      );
      toast('Could not parse the typed slip.', 'warn');
      audit('detective', 'Typed slip parse failed', `${raw.trim().length} chars`);
      return;
    }
    const wire = guardDetectiveSlip(typedSlipToWire(parsed));
    if (!wire) {
      setStatus('Typed slip rejected by the guard — use "Enter values by hand". Nothing was loaded.', 'error');
      return;
    }
    draft = draftFromSlip(wire, { source: 'manual', sourceLabel: TYPED_LABEL, imageUrl: null });
    supervisorQuestion = null;
    clearRecurrence();
    setPreview(null);
    const notes = parsed.warnings.length ? ` · ${parsed.warnings.length} note(s)` : '';
    setStatus(
      `Typed text parsed — ${draft.machines.length} machine row(s) as a draft${notes}. Review every value, then approve.`,
      'ready',
    );
    toast('Typed slip parsed — review before approving.');
    audit('detective', 'Typed slip parsed', `${draft.machines.length} rows · ${parsed.warnings.length} note(s)`);
    renderAll();
  };

  const processLive = async (dataUrl: string): Promise<void> => {
    if (destroyed) return;
    abortInFlight();
    const my = ++seq;
    const ctrl = new AbortController();
    inFlight = ctrl;
    draft = null;
    supervisorQuestion = null;
    clearRecurrence();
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

    let result: SecondLookShiftLossResult;
    try {
      result = await aiReadShiftSlipWithSecondLook(dataUrl, {
        assetNames: hooks.getMachineNames(),
        signal: ctrl.signal,
        timeoutMs: SHIFTLOSS_TIMEOUT_MS,
      });
    } catch (err) {
      result = {
        ok: false,
        response: null,
        error: err instanceof Error ? err.message : 'AI read failed',
        elapsedMs: 0,
        secondLookUsed: false,
        reconciliation: null,
      };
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
      if (result.reconciliation?.needsSupervisor) draft.needs_supervisor = true;
      supervisorQuestion = result.reconciliation?.question ?? null;
      const extraParts: string[] = [];
      if (result.secondLookUsed) extraParts.push('second look ran');
      if (result.secondLookError && !result.secondLookUsed) extraParts.push('second look unavailable — first pass only');
      if (draft.slip_meta?.handwritten) extraParts.push('handwritten slip');
      const extraTxt = extraParts.length ? ` · ${extraParts.join(' · ')}` : '';
      setStatus(
        `Live AI read — ${draft.machines.length} machines · ${Math.round(draft.overallConfidence * 100)}% overall confidence · ${Math.round(
          result.elapsedMs,
        )} ms${extraTxt}. Review before approving.`,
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
    supervisorQuestion = null;
    clearRecurrence();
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
  on(textBtn, 'click', readTyped);
  on(resetBtn, 'click', () => reset());
  on(cancelBtn, 'click', () => cancelLive());
  on(approveBtn, 'click', () => approve());
  on(saveBtn, 'click', () => saveAsBaseline());
  on(exportBtn, 'click', () => void exportXlsx());
  on(nextShiftBtn, 'click', () => void loadNextShift());
  on(investigateBtn, 'click', () => void runInvestigate());
  on(historyExportBtn, 'click', () => downloadHistory());
  on(historyImportBtn, 'click', () => historyFileInput.click());
  on(historyFileInput, 'change', () => {
    const file = historyFileInput.files?.[0] ?? null;
    historyFileInput.value = '';
    void importHistoryFile(file);
  });
  on(window, 'pt-ai-mode', (ev) => {
    const ce = ev as CustomEvent<{ mode?: string }>;
    const m = ce.detail?.mode;
    if (m === 'hosted' || m === 'local' || m === 'offline') renderAiMode(m);
  });
  on(showTwinBtn, 'click', () => {
    const id = lastAnomaly?.assetId ?? null;
    if (id !== null) hooks.onShowInTwin?.(id);
  });
  on(supConfirmBtn, 'click', () => {
    if (!draft) return;
    draft.needs_supervisor = false;
    const by = draft.supervisor || 'Supervisor';
    const at = new Date().toISOString();
    const first = draft.machines[0];
    if (first) {
      if (!first.audit) first.audit = [];
      first.audit.push({ field: 'supervisor-confirm', by, at, from: 'disputed', to: 'confirmed' });
    }
    audit('supervisor-confirm', 'Shift Loss Detective: supervisor confirmed disputed values', by);
    supervisorQuestion = null;
    syncAuditLog();
    unapprove();
    renderReview();
    renderResult();
    toast('Supervisor confirmed the disputed values — you can approve the draft now.');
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
      if (key === 'tariffNprKwh') tariffSource = 'manual';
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
    tariffSource = 'example';
    exampleNote.textContent = `Example values loaded — ${EXAMPLE_NOTE}`;
    syncInputsUi();
    renderResult();
    toast('Example inputs loaded (labelled examples — confirm with the plant).', 'warn');
    audit('detective', 'Example cost inputs loaded', 'tariff 8.55 · margin 12 · downtime 900/hr');
  });

  on(billApplyBtn, 'click', () => {
    const total = parseNum(billInputs['det-bill-total'].value);
    const demand = parseNum(billInputs['det-bill-demand'].value);
    const kwh = parseNum(billInputs['det-bill-kwh'].value);
    const avg = averageTariffFromBill(total, demand, kwh);
    if (avg === null) {
      billNote.dataset.state = 'error';
      billNote.textContent = 'Enter bill total, demand charge and kWh (kWh must be > 0)';
      return;
    }
    inputs = { ...inputs, tariffNprKwh: avg };
    tariffSource = 'bill';
    billNote.dataset.state = 'ok';
    billNote.textContent = `NPR ${avg.toFixed(2)}/kWh — ${AVERAGE_TARIFF_LABEL}`;
    syncInputsUi();
    renderResult();
    toast(`Average tariff from bill: NPR ${avg.toFixed(2)}/kWh (not marginal).`);
    audit('detective', 'Average tariff computed from NEA bill', `NPR ${avg.toFixed(2)}/kWh · kWh ${kwh}`);
  });

  on(baseSelect, 'change', () => {
    const v = baseSelect.value;
    const rollingCount = draft ? rollingContext(draft).count : syntheticPriors.length;
    baselineMode =
      v === 'saved' ? 'saved' : v === 'manual' ? 'manual' : v === 'rolling' ? (rollingCount >= 3 ? 'rolling' : 'synthetic') : 'synthetic';
    syncInputsUi();
    renderManualBaseline();
    renderResult();
  });

  // --- Boot ----------------------------------------------------------------
  renderAiMode(hooks.getAiMode?.() ?? 'offline');
  updateLedgerBadge();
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

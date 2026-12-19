/**
 * Optional AI shift-slip reader for the Shift Loss Detective (task: "shiftloss").
 *
 * Sends a photographed shift-log slip to the local AI gateway, then validates
 * the wire response with a strict guard before any UI touches it. Never throws.
 *
 * Second look: when the first pass looks risky (handwritten / degraded photo /
 * non-English / low confidence), an independent second pass (`mode:
 * 'secondlook'`) re-reads the SAME image and the two wires are reconciled.
 * Each call keeps the same SHIFTLOSS_TIMEOUT_MS budget, so the full pipeline
 * is bounded at ~2× SHIFTLOSS_TIMEOUT_MS (36 s by default).
 */
import type {
  CropMap,
  CropRect,
  DetectiveSlipMachineWire,
  DetectiveSlipWire,
  MachineFieldKey,
  QuoteTier,
  SecondLookDispute,
  SecondLookReconciliation,
} from '../detective/types';
import type { VisionField } from '../state/types';
import { aiRequestTask } from './client';
import { clampText, guardNumber } from './types';

/** Client-side budget for a vision read (gateway allows up to 45 s). */
export const SHIFTLOSS_TIMEOUT_MS = 18000;

/** Default per-field confidence below which a non-null machine value triggers a second look. */
export const SECOND_LOOK_CONFIDENCE_THRESHOLD = 0.85;

const MAX_MACHINES = 12;
const MAX_QUOTE_CHARS = 200;
const MAX_STRING_VALUE_CHARS = 120;
const MAX_LANGUAGE_CHARS = 16;
const MAX_NOTES = 10;
const MAX_WARNINGS = 8;
const MAX_LIST_ITEM_CHARS = 200;
const MAX_STOPS = 24;
const MAX_STOP_REASON_CHARS = 40;

const RUNTIME_RANGE = [0, 1440] as const;
const OUTPUT_RANGE = [0, 1e7] as const;
const REJECTED_RANGE = [0, 1e7] as const;
const ENERGY_RANGE = [0, 1e6] as const;

export interface ShiftLossResult {
  ok: boolean;
  response: DetectiveSlipWire | null;
  error?: string;
  elapsedMs: number;
}

/** Result of the first-pass + optional second-look pipeline. */
export interface SecondLookShiftLossResult extends ShiftLossResult {
  /** True only when the second look was triggered, succeeded and was reconciled. */
  secondLookUsed: boolean;
  /** Reconciliation details when `secondLookUsed` is true; null otherwise. */
  reconciliation: SecondLookReconciliation | null;
  /** Set when a triggered second look failed and pass 1 was kept instead. */
  secondLookError?: string;
}

function nowMs(): number {
  return typeof performance !== 'undefined' ? performance.now() : Date.now();
}

function isRecord(v: unknown): v is Record<string, unknown> {
  return !!v && typeof v === 'object' && !Array.isArray(v);
}

function clampConfidence(v: unknown): number {
  let n: number;
  if (typeof v === 'number') n = v;
  else if (typeof v === 'string' && v.trim() !== '') n = Number(v);
  else return 0;
  if (!Number.isFinite(n)) return 0;
  return Math.max(0, Math.min(1, n));
}

function guardQuote(v: unknown): string {
  return clampText(v, MAX_QUOTE_CHARS);
}

/** Guard one VisionField whose value is a numeric quantity inside [min, max]. */
function guardNumericField(raw: unknown, min: number, max: number): VisionField {
  if (!isRecord(raw)) return { value: null, confidence: 0, quote: '' };
  return {
    value: guardNumber(raw.value, min, max),
    confidence: clampConfidence(raw.confidence),
    quote: guardQuote(raw.quote),
  };
}

/** Guard one VisionField whose value is free text (clamped, control chars stripped). */
function guardTextField(raw: unknown): VisionField {
  if (!isRecord(raw)) return { value: null, confidence: 0, quote: '' };
  let value: number | string | null = null;
  if (typeof raw.value === 'string') {
    const s = clampText(raw.value, MAX_STRING_VALUE_CHARS);
    value = s ? s : null;
  } else if (typeof raw.value === 'number' && Number.isFinite(raw.value)) {
    value = raw.value;
  }
  return {
    value,
    confidence: clampConfidence(raw.confidence),
    quote: guardQuote(raw.quote),
  };
}

function inPercentRange(v: unknown): v is number {
  return typeof v === 'number' && Number.isFinite(v) && v >= 0 && v <= 100;
}

function guardCrops(raw: unknown): CropMap | undefined {
  if (!isRecord(raw)) return undefined;
  const out: CropMap = {};
  let count = 0;
  for (const key of Object.keys(raw)) {
    const item = raw[key];
    if (!isRecord(item)) continue;
    const { x, y, w, h } = item;
    if (!inPercentRange(x) || !inPercentRange(y) || !inPercentRange(w) || !inPercentRange(h)) {
      continue;
    }
    const rect: CropRect = { x, y, w, h };
    (out as Record<string, CropRect>)[key] = rect;
    count++;
  }
  return count > 0 ? out : undefined;
}

/** Guard optional stop segments: reason clamped ≤40 chars, minutes finite 0..1440, max 24 entries. */
function guardStops(raw: unknown): Array<{ reason?: string; minutes?: number }> | undefined {
  if (!Array.isArray(raw)) return undefined;
  const out: Array<{ reason?: string; minutes?: number }> = [];
  for (const item of raw) {
    if (out.length >= MAX_STOPS) break;
    if (!isRecord(item)) continue;
    const entry: { reason?: string; minutes?: number } = {};
    if (typeof item.reason === 'string') {
      const reason = clampText(item.reason, MAX_STOP_REASON_CHARS);
      if (reason) entry.reason = reason;
    }
    if (
      typeof item.minutes === 'number' &&
      Number.isFinite(item.minutes) &&
      item.minutes >= 0 &&
      item.minutes <= 1440
    ) {
      entry.minutes = item.minutes;
    }
    if (entry.reason !== undefined || entry.minutes !== undefined) out.push(entry);
  }
  return out.length > 0 ? out : undefined;
}

/** Guard slip provenance: keep only boolean handwritten / degraded flags. */
function guardSlipMeta(raw: unknown): { handwritten?: boolean; degraded?: boolean } | undefined {
  if (!isRecord(raw)) return undefined;
  const out: { handwritten?: boolean; degraded?: boolean } = {};
  if (typeof raw.handwritten === 'boolean') out.handwritten = raw.handwritten;
  if (typeof raw.degraded === 'boolean') out.degraded = raw.degraded;
  return Object.keys(out).length > 0 ? out : undefined;
}

function guardMachine(raw: unknown): DetectiveSlipMachineWire | null {
  if (!isRecord(raw)) return null;
  const machine: DetectiveSlipMachineWire = {
    machine: guardTextField(raw.machine),
    runtime_min: guardNumericField(raw.runtime_min, RUNTIME_RANGE[0], RUNTIME_RANGE[1]),
    output_units: guardNumericField(raw.output_units, OUTPUT_RANGE[0], OUTPUT_RANGE[1]),
    rejected_units: guardNumericField(raw.rejected_units, REJECTED_RANGE[0], REJECTED_RANGE[1]),
    energy_kwh: guardNumericField(raw.energy_kwh, ENERGY_RANGE[0], ENERGY_RANGE[1]),
  };
  const crops = guardCrops(raw.crops);
  if (crops) machine.crops = crops;
  const stops = guardStops(raw.stops);
  if (stops) machine.stops = stops;
  return machine;
}

function guardStringList(raw: unknown, maxItems: number): string[] {
  if (!Array.isArray(raw)) return [];
  const out: string[] = [];
  for (const item of raw) {
    if (typeof item !== 'string') continue;
    const text = clampText(item, MAX_LIST_ITEM_CHARS);
    if (text) out.push(text);
    if (out.length >= maxItems) break;
  }
  return out;
}

/**
 * Strict, pure shape guard for a `shiftloss` response. Returns null only when
 * `raw` is not a plain object or has no `machines` array; every other field is
 * sanitised into a safe value. Never throws.
 */
export function guardDetectiveSlip(raw: unknown): DetectiveSlipWire | null {
  try {
    if (!isRecord(raw)) return null;
    if (!Array.isArray(raw.machines)) return null;

    const docType: DetectiveSlipWire['doc_type'] =
      raw.doc_type === 'shift_log' ? 'shift_log' : 'unknown';

    const language = clampText(raw.language, MAX_LANGUAGE_CHARS);

    const shiftRaw = isRecord(raw.shift) ? raw.shift : {};
    const shift: DetectiveSlipWire['shift'] = {
      date: guardTextField(shiftRaw.date),
      shift_name: guardTextField(shiftRaw.shift_name),
      supervisor: guardTextField(shiftRaw.supervisor),
      shift_length_min: guardNumericField(
        shiftRaw.shift_length_min,
        RUNTIME_RANGE[0],
        RUNTIME_RANGE[1],
      ),
    };

    const machines: DetectiveSlipMachineWire[] = [];
    for (const item of raw.machines) {
      if (machines.length >= MAX_MACHINES) break;
      const machine = guardMachine(item);
      if (machine) machines.push(machine);
    }

    const out: DetectiveSlipWire = {
      doc_type: docType,
      language,
      shift,
      machines,
      notes: guardStringList(raw.notes, MAX_NOTES),
      overall_confidence: clampConfidence(raw.overall_confidence),
    };

    const warnings = guardStringList(raw.warnings, MAX_WARNINGS);
    if (warnings.length) out.warnings = warnings;

    const slipMeta = guardSlipMeta(raw.slip_meta);
    if (slipMeta) out.slip_meta = slipMeta;

    if (raw.needs_supervisor === true) out.needs_supervisor = true;

    return out;
  } catch {
    return null;
  }
}

// ---------------------------------------------------------------------------
// Second-look trigger
// ---------------------------------------------------------------------------

const MACHINE_NUMERIC_WIRE_KEYS = [
  'runtime_min',
  'output_units',
  'rejected_units',
  'energy_kwh',
] as const;

/**
 * True when the first-pass wire is risky enough to warrant an independent
 * second read. Triggers on:
 *  - `slip_meta.handwritten === true` or `slip_meta.degraded === true`;
 *  - any language other than `'en'` / `'unknown'` — per the wire contract
 *    `'ne'`, `'ne-roman'` and `'mixed'` all trigger (Romanized Nepali is
 *    included because digit/name confusions are common in handwritten
 *    Romanized logs, and an empty/unknown-script value is also not confirmed
 *    Latin English);
 *  - any non-null numeric machine field whose confidence is below the
 *    threshold (default 0.85).
 * A clean printed English slip with every confidence >= 0.85 returns false.
 * Never throws.
 */
export function needsSecondLook(
  wire: DetectiveSlipWire,
  opts: { confidenceThreshold?: number } = {},
): boolean {
  try {
    if (!wire || typeof wire !== 'object') return false;
    if (wire.slip_meta?.handwritten === true) return true;
    if (wire.slip_meta?.degraded === true) return true;

    const lang = typeof wire.language === 'string' ? wire.language.trim().toLowerCase() : '';
    if (lang !== 'en' && lang !== 'unknown') return true;

    const threshold =
      typeof opts?.confidenceThreshold === 'number' && Number.isFinite(opts.confidenceThreshold)
        ? opts.confidenceThreshold
        : SECOND_LOOK_CONFIDENCE_THRESHOLD;

    const machines = Array.isArray(wire.machines) ? wire.machines : [];
    for (const m of machines) {
      if (!m || typeof m !== 'object') continue;
      for (const key of MACHINE_NUMERIC_WIRE_KEYS) {
        const f = m[key];
        if (!f || typeof f.value !== 'number' || !Number.isFinite(f.value)) continue;
        if (!(typeof f.confidence === 'number' && f.confidence >= threshold)) return true;
      }
    }
    return false;
  } catch {
    return false;
  }
}

// ---------------------------------------------------------------------------
// Quote-tier logic
// ---------------------------------------------------------------------------

const DEVANAGARI_DIGITS = '०१२३४५६७८९';

/**
 * Normalise text for quote comparison: Devanagari digits -> ASCII digits,
 * thousands commas between digits removed (`4,320` -> `4320`), whitespace
 * collapsed, trimmed and lower-cased.
 */
export function normalizeQuoteText(text: string): string {
  if (typeof text !== 'string') return '';
  let out = '';
  for (const ch of text) {
    const idx = DEVANAGARI_DIGITS.indexOf(ch);
    out += idx >= 0 ? String(idx) : ch;
  }
  return out
    .replace(/(\d),\s*(?=\d)/g, '$1')
    .replace(/\s+/g, ' ')
    .trim()
    .toLowerCase();
}

/**
 * Split normalised text into comparison tokens. Tokens are runs of Unicode
 * letters/digits, keeping a decimal point only between digits (`12.5` stays
 * one token). Punctuation such as `?` or `/` separates tokens, so `"372"` is a
 * whole token inside `"372?"` (=> verified), while `"12"` is NOT a whole token
 * inside `"120"` or `"312"`.
 */
export function quoteTokens(text: string): string[] {
  const norm = normalizeQuoteText(text);
  if (!norm) return [];
  const matches = norm.match(/[\p{L}\p{N}]+(?:\.\p{N}+)*/gu);
  return matches ? matches : [];
}

/**
 * Whole-token match: the quote's token sequence must appear as a contiguous
 * token run inside the transcript. Commas/whitespace/Devanagari digits are
 * normalised first. Empty quotes never match. Never throws.
 */
export function wholeTokenMatch(quote: string, transcript: string): boolean {
  try {
    const q = quoteTokens(quote);
    if (!q.length) return false;
    const t = quoteTokens(transcript);
    if (t.length < q.length) return false;
    for (let i = 0; i <= t.length - q.length; i++) {
      let ok = true;
      for (let j = 0; j < q.length; j++) {
        if (t[i + j] !== q[j]) {
          ok = false;
          break;
        }
      }
      if (ok) return true;
    }
    return false;
  } catch {
    return false;
  }
}

function normalizeNumericValue(v: number | string | null | undefined): number | null {
  if (typeof v === 'number') return Number.isFinite(v) ? v : null;
  if (typeof v === 'string' && v.trim() !== '') {
    const n = Number(v.replace(/,/g, '').trim());
    return Number.isFinite(n) ? n : null;
  }
  return null;
}

function normalizeTextValue(v: number | string | null | undefined): string | null {
  if (typeof v === 'string') {
    const s = v.trim().toLowerCase();
    return s ? s : null;
  }
  if (typeof v === 'number' && Number.isFinite(v)) return String(v);
  return null;
}

function valuesAgree(
  a: number | string,
  b: number | string,
  kind: 'number' | 'text',
): boolean {
  if (kind === 'number') {
    const na = normalizeNumericValue(a);
    const nb = normalizeNumericValue(b);
    return na !== null && nb !== null && na === nb;
  }
  const sa = normalizeTextValue(a);
  const sb = normalizeTextValue(b);
  return sa !== null && sb !== null && sa === sb;
}

export interface QuoteTierInput {
  /** Verbatim quote from pass 1. */
  quote: string;
  /** Optional OCR transcript of the crop region, when available. */
  transcript?: string | null;
  pass1Value: number | string | null;
  pass2Value?: number | string | null;
  /** False when pass 2 has no corresponding row/field (default true). */
  hasPass2?: boolean;
  /** Numeric fields compare numerically; text fields trimmed/case-insensitive. Default 'text'. */
  kind?: 'number' | 'text';
}

/**
 * Pick one of the four quote tiers:
 *  1. `verified` — whole-token match of the quote inside the crop transcript;
 *  2. `two-pass agreed` — pass 1 and pass 2 are both non-null and agree;
 *  3. `pass-1 only` — pass 1 is non-null and pass 2 is absent/null;
 *  4. `unverified` — everything else (disagreement, pass-2-only adoption,
 *     both null, or a quote that does not match the transcript).
 * Never throws.
 */
export function quoteTierFor(input: QuoteTierInput): QuoteTier {
  try {
    if (!input || typeof input !== 'object') return 'unverified';
    const transcript = typeof input.transcript === 'string' ? input.transcript : '';
    if (transcript && typeof input.quote === 'string' && wholeTokenMatch(input.quote, transcript)) {
      return 'verified';
    }
    const hasPass2 = input.hasPass2 !== false;
    const p1 = input.pass1Value ?? null;
    const p2 = input.pass2Value ?? null;
    if (hasPass2 && p1 !== null && p2 !== null && valuesAgree(p1, p2, input.kind ?? 'text')) {
      return 'two-pass agreed';
    }
    if (p1 !== null && (!hasPass2 || p2 === null)) {
      return 'pass-1 only';
    }
    return 'unverified';
  } catch {
    return 'unverified';
  }
}

/** Per-machine crop transcripts keyed by the engine's camelCase field keys. */
export type QuoteTranscriptMap = Partial<Record<MachineFieldKey, string>>;

type MachineWireKey = 'machine' | 'runtime_min' | 'output_units' | 'rejected_units' | 'energy_kwh';

const MACHINE_FIELD_SPECS: ReadonlyArray<{
  key: MachineFieldKey;
  wire: MachineWireKey;
  kind: 'number' | 'text';
}> = [
  { key: 'machine', wire: 'machine', kind: 'text' },
  { key: 'runtimeMin', wire: 'runtime_min', kind: 'number' },
  { key: 'outputUnits', wire: 'output_units', kind: 'number' },
  { key: 'rejectedUnits', wire: 'rejected_units', kind: 'number' },
  { key: 'energyKwh', wire: 'energy_kwh', kind: 'number' },
];

function fieldComparable(
  f: VisionField | undefined,
  kind: 'number' | 'text',
): number | string | null {
  if (!f || f.value === null || f.value === undefined) return null;
  if (kind === 'number') return normalizeNumericValue(f.value);
  return normalizeTextValue(f.value);
}

/**
 * Compute per-machine quote tiers by aligning pass-1 and pass-2 rows by index.
 * Extra pass-2 rows are ignored. Optional `transcripts` (same row order) let a
 * field reach `verified` via whole-token match. Never throws.
 */
export function assignQuoteTiers(
  pass1: DetectiveSlipWire,
  pass2: DetectiveSlipWire | null,
  transcripts?: ReadonlyArray<QuoteTranscriptMap | undefined>,
): Array<Partial<Record<MachineFieldKey, QuoteTier>>> {
  try {
    const out: Array<Partial<Record<MachineFieldKey, QuoteTier>>> = [];
    const rows1 = pass1 && Array.isArray(pass1.machines) ? pass1.machines : [];
    const rows2 = pass2 && Array.isArray(pass2.machines) ? pass2.machines : [];
    for (let i = 0; i < rows1.length; i++) {
      const m1 = rows1[i];
      const m2 = i < rows2.length ? rows2[i] : undefined;
      const tr = transcripts?.[i];
      const tiers: Partial<Record<MachineFieldKey, QuoteTier>> = {};
      for (const spec of MACHINE_FIELD_SPECS) {
        const f1 = m1 ? m1[spec.wire] : undefined;
        const f2 = m2 ? m2[spec.wire] : undefined;
        tiers[spec.key] = quoteTierFor({
          quote: typeof f1?.quote === 'string' ? f1.quote : '',
          transcript: tr?.[spec.key] ?? null,
          pass1Value: fieldComparable(f1, spec.kind),
          pass2Value: fieldComparable(f2, spec.kind),
          hasPass2: !!m2,
          kind: spec.kind,
        });
      }
      out.push(tiers);
    }
    return out;
  } catch {
    return [];
  }
}

// ---------------------------------------------------------------------------
// Second-look reconciliation
// ---------------------------------------------------------------------------

interface MergedField {
  field: VisionField;
  tier: QuoteTier;
  dispute: { pass1: number | string; pass2: number | string } | null;
}

function cloneField(f: VisionField | undefined): VisionField {
  if (!f) return { value: null, confidence: 0, quote: '' };
  return { value: f.value, confidence: f.confidence, quote: f.quote };
}

function mergeField(
  f1: VisionField | undefined,
  f2: VisionField | undefined,
  kind: 'number' | 'text',
  transcript?: string | null,
): MergedField {
  const a = cloneField(f1);
  const b = cloneField(f2);
  const v1 = fieldComparable(a, kind);
  const v2 = f2 ? fieldComparable(b, kind) : null;
  const quote = a.quote || b.quote;
  const verified =
    typeof transcript === 'string' && transcript.length > 0 && wholeTokenMatch(quote, transcript);

  if (v1 !== null && v2 !== null) {
    if (valuesAgree(v1, v2, kind)) {
      return {
        field: { value: a.value, confidence: a.confidence, quote },
        tier: verified ? 'verified' : 'two-pass agreed',
        dispute: null,
      };
    }
    const d1: number | string = kind === 'number' ? v1 : String(a.value ?? '').trim();
    const d2: number | string = kind === 'number' ? v2 : String(b.value ?? '').trim();
    return {
      field: { value: null, confidence: 0, quote },
      tier: 'unverified',
      dispute: { pass1: d1, pass2: d2 },
    };
  }
  if (v1 !== null) {
    return {
      field: { value: a.value, confidence: a.confidence, quote },
      tier: verified ? 'verified' : 'pass-1 only',
      dispute: null,
    };
  }
  if (v2 !== null) {
    // Pass 2 alone: adopt its value and confidence (not a dispute). The tier is
    // 'unverified' because none of the four tiers means "pass-2 only".
    return {
      field: { value: b.value, confidence: b.confidence, quote },
      tier: 'unverified',
      dispute: null,
    };
  }
  return {
    field: { value: null, confidence: 0, quote },
    tier: 'unverified',
    dispute: null,
  };
}

function formatDisputeValue(v: number | string | null): string {
  if (v === null || v === undefined) return 'अज्ञात';
  return String(v);
}

/**
 * Merge pass 1 and pass 2 of the same slip:
 *  - numeric machine/shift fields and text fields that agree keep the pass-1
 *    value (`two-pass agreed`); disagreements null the value, set confidence 0,
 *    record a dispute and require supervisor confirmation;
 *  - pass-1-only values are kept (`pass-1 only`); pass-2-only values are adopted;
 *  - machine rows align by index; extra pass-2 rows are ignored;
 *  - merged `slip_meta` is `handwritten: true` / `degraded: true` when either
 *    pass says so;
 *  - `question` is ONE Nepali (Devanagari) confirmation question naming the
 *    first disputed machine + field and both candidate values, else null.
 * Never throws.
 */
export function reconcileSecondLook(
  pass1: DetectiveSlipWire,
  pass2: DetectiveSlipWire,
  opts: { transcripts?: ReadonlyArray<QuoteTranscriptMap | undefined> } = {},
): SecondLookReconciliation {
  try {
    const disputes: SecondLookDispute[] = [];
    const rows1 = pass1 && Array.isArray(pass1.machines) ? pass1.machines : [];
    const rows2 = pass2 && Array.isArray(pass2.machines) ? pass2.machines : [];
    const transcripts = opts?.transcripts;
    const machines: DetectiveSlipMachineWire[] = [];

    for (let i = 0; i < rows1.length; i++) {
      const m1 = rows1[i];
      const m2 = i < rows2.length ? rows2[i] : undefined;
      const tr = transcripts?.[i];
      const machineName = guardTextField(m1.machine).value;
      const machineLabel =
        typeof machineName === 'string' && machineName.trim() ? machineName.trim() : `Machine ${i + 1}`;
      const tiers: Partial<Record<MachineFieldKey, QuoteTier>> = {};

      const pushDispute = (
        field: string,
        d: { pass1: number | string; pass2: number | string } | null,
      ): void => {
        if (d) disputes.push({ machine: machineLabel, field, pass1: d.pass1, pass2: d.pass2 });
      };

      const machineF = mergeField(m1.machine, m2?.machine, 'text', tr?.machine);
      tiers.machine = machineF.tier;
      pushDispute('machine', machineF.dispute);

      const runtimeF = mergeField(m1.runtime_min, m2?.runtime_min, 'number', tr?.runtimeMin);
      tiers.runtimeMin = runtimeF.tier;
      pushDispute('runtime_min', runtimeF.dispute);

      const outputF = mergeField(m1.output_units, m2?.output_units, 'number', tr?.outputUnits);
      tiers.outputUnits = outputF.tier;
      pushDispute('output_units', outputF.dispute);

      const rejectedF = mergeField(m1.rejected_units, m2?.rejected_units, 'number', tr?.rejectedUnits);
      tiers.rejectedUnits = rejectedF.tier;
      pushDispute('rejected_units', rejectedF.dispute);

      const energyF = mergeField(m1.energy_kwh, m2?.energy_kwh, 'number', tr?.energyKwh);
      tiers.energyKwh = energyF.tier;
      pushDispute('energy_kwh', energyF.dispute);

      const mergedMachine: DetectiveSlipMachineWire = {
        machine: machineF.field,
        runtime_min: runtimeF.field,
        output_units: outputF.field,
        rejected_units: rejectedF.field,
        energy_kwh: energyF.field,
        quote_tiers: tiers,
      };
      const crops = m1.crops ?? m2?.crops;
      if (crops) mergedMachine.crops = crops;
      const stops = m1.stops ?? m2?.stops;
      if (stops) mergedMachine.stops = stops.map((s) => ({ ...s }));
      machines.push(mergedMachine);
    }

    const shift1 = pass1?.shift;
    const shift2 = pass2?.shift;
    const dateF = mergeField(shift1?.date, shift2?.date, 'text');
    const shiftNameF = mergeField(shift1?.shift_name, shift2?.shift_name, 'text');
    const supervisorF = mergeField(shift1?.supervisor, shift2?.supervisor, 'text');
    const shiftLenF = mergeField(shift1?.shift_length_min, shift2?.shift_length_min, 'number');

    const pushShiftDispute = (
      field: string,
      d: { pass1: number | string; pass2: number | string } | null,
    ): void => {
      if (d) disputes.push({ machine: 'Shift', field, pass1: d.pass1, pass2: d.pass2 });
    };
    pushShiftDispute('date', dateF.dispute);
    pushShiftDispute('shift_name', shiftNameF.dispute);
    pushShiftDispute('supervisor', supervisorF.dispute);
    pushShiftDispute('shift_length_min', shiftLenF.dispute);

    const needsSupervisor = disputes.length > 0;
    let question: string | null = null;
    if (needsSupervisor) {
      const first = disputes[0];
      question =
        `कृपया पुष्टि गर्नुहोस्: ${first.machine} को ${first.field} मा ` +
        `पहिलो पढाइ ${formatDisputeValue(first.pass1)} र दोस्रो पढाइ ${formatDisputeValue(first.pass2)} फरक छ — कुन सही हो?`;
    }

    const mergedWire: DetectiveSlipWire = {
      doc_type: pass1?.doc_type === 'shift_log' ? 'shift_log' : 'unknown',
      language: typeof pass1?.language === 'string' && pass1.language ? pass1.language : pass2?.language ?? '',
      shift: {
        date: dateF.field,
        shift_name: shiftNameF.field,
        supervisor: supervisorF.field,
        shift_length_min: shiftLenF.field,
      },
      machines,
      notes: Array.isArray(pass1?.notes) ? pass1.notes.slice(0, MAX_NOTES) : [],
      overall_confidence: clampConfidence(pass1?.overall_confidence),
    };
    if (Array.isArray(pass1?.warnings) && pass1.warnings.length) {
      mergedWire.warnings = pass1.warnings.slice(0, MAX_WARNINGS);
    }

    const h1 = pass1?.slip_meta?.handwritten;
    const h2 = pass2?.slip_meta?.handwritten;
    const d1 = pass1?.slip_meta?.degraded;
    const d2 = pass2?.slip_meta?.degraded;
    const handwritten = h1 === true || h2 === true ? true : h1 === false || h2 === false ? false : undefined;
    const degraded = d1 === true || d2 === true ? true : d1 === false || d2 === false ? false : undefined;
    if (handwritten !== undefined || degraded !== undefined) {
      const slipMeta: { handwritten?: boolean; degraded?: boolean } = {};
      if (handwritten !== undefined) slipMeta.handwritten = handwritten;
      if (degraded !== undefined) slipMeta.degraded = degraded;
      mergedWire.slip_meta = slipMeta;
    }

    if (needsSupervisor || pass1?.needs_supervisor === true || pass2?.needs_supervisor === true) {
      mergedWire.needs_supervisor = true;
    }

    return { wire: mergedWire, disputes, needsSupervisor, question };
  } catch {
    const safePass1: DetectiveSlipWire | null = pass1 ?? null;
    return {
      wire: safePass1
        ? {
            ...safePass1,
            shift: { ...safePass1.shift },
            machines: Array.isArray(safePass1.machines) ? safePass1.machines.map((m) => ({ ...m })) : [],
          }
        : {
            doc_type: 'unknown',
            language: '',
            shift: {
              date: { value: null, confidence: 0, quote: '' },
              shift_name: { value: null, confidence: 0, quote: '' },
              supervisor: { value: null, confidence: 0, quote: '' },
              shift_length_min: { value: null, confidence: 0, quote: '' },
            },
            machines: [],
            notes: [],
            overall_confidence: 0,
          },
      disputes: [],
      needsSupervisor: false,
      question: null,
    };
  }
}

// ---------------------------------------------------------------------------
// Gateway calls
// ---------------------------------------------------------------------------

interface ShiftLossRequestOpts {
  assetNames?: string[];
  signal?: AbortSignal;
  timeoutMs?: number;
}

async function requestShiftSlip(
  imageDataUrl: string,
  mode: 'first' | 'secondlook',
  opts: ShiftLossRequestOpts,
): Promise<ShiftLossResult> {
  const started = nowMs();
  const elapsedNow = (): number => Math.max(0, Math.round(nowMs() - started));

  try {
    const input =
      mode === 'secondlook'
        ? { image: imageDataUrl, asset_names: opts?.assetNames ?? [], mode: 'secondlook' as const }
        : { image: imageDataUrl, asset_names: opts?.assetNames ?? [] };
    const envelope = await aiRequestTask<unknown>('shiftloss', input, {
      timeoutMs: opts?.timeoutMs ?? SHIFTLOSS_TIMEOUT_MS,
      signal: opts?.signal,
    });
    const elapsedMs =
      typeof envelope?.elapsedMs === 'number' && Number.isFinite(envelope.elapsedMs)
        ? envelope.elapsedMs
        : elapsedNow();
    if (!envelope || envelope.ok !== true) {
      return {
        ok: false,
        response: null,
        error: envelope?.error || 'AI shift slip read failed',
        elapsedMs,
      };
    }
    const response = guardDetectiveSlip(envelope.data);
    if (!response) {
      return {
        ok: false,
        response: null,
        error: 'AI shift slip read rejected by guardrails',
        elapsedMs,
      };
    }
    return { ok: true, response, elapsedMs };
  } catch (err) {
    const detail = err instanceof Error && err.message ? err.message : 'AI shift slip read failed';
    return { ok: false, response: null, error: detail, elapsedMs: elapsedNow() };
  }
}

/**
 * Read a photographed shift-log slip through the local AI gateway. Never
 * throws; returns `{ ok: false, response: null, error }` on offline / timeout /
 * guard rejection.
 */
export async function aiReadShiftSlip(
  imageDataUrl: string,
  opts: { assetNames?: string[]; signal?: AbortSignal; timeoutMs?: number } = {},
): Promise<ShiftLossResult> {
  return requestShiftSlip(imageDataUrl, 'first', opts);
}

/**
 * ONE batched `shiftloss` call with `mode: 'secondlook'` (independent re-read
 * of the same image). Same timeout budget as pass 1; never throws.
 */
export async function aiSecondLookShiftSlip(
  imageDataUrl: string,
  opts: { assetNames?: string[]; signal?: AbortSignal; timeoutMs?: number } = {},
): Promise<ShiftLossResult> {
  return requestShiftSlip(imageDataUrl, 'secondlook', opts);
}

/**
 * Convenience pipeline: read pass 1; when `needsSecondLook` is true, run the
 * second look and reconcile the two wires. If the second call fails the
 * pass-1 wire is returned with `secondLookUsed: false` and a note in `error`
 * (the read never fails just because the second look failed). Each call keeps
 * the same timeout budget, so the pipeline is bounded at ~2×
 * SHIFTLOSS_TIMEOUT_MS.
 */
export async function aiReadShiftSlipWithSecondLook(
  imageDataUrl: string,
  opts: {
    assetNames?: string[];
    signal?: AbortSignal;
    timeoutMs?: number;
    confidenceThreshold?: number;
  } = {},
): Promise<SecondLookShiftLossResult> {
  const first = await aiReadShiftSlip(imageDataUrl, opts);
  if (!first.ok || !first.response) {
    return { ...first, secondLookUsed: false, reconciliation: null };
  }

  let triggered = false;
  try {
    triggered = needsSecondLook(first.response, { confidenceThreshold: opts.confidenceThreshold });
  } catch {
    triggered = false;
  }
  if (!triggered) {
    return { ...first, secondLookUsed: false, reconciliation: null };
  }

  const requestOpts: ShiftLossRequestOpts = {
    assetNames: opts.assetNames,
    signal: opts.signal,
    timeoutMs: opts.timeoutMs,
  };
  let second: ShiftLossResult;
  try {
    second = await aiSecondLookShiftSlip(imageDataUrl, requestOpts);
  } catch (err) {
    const detail = err instanceof Error && err.message ? err.message : 'second look failed';
    second = { ok: false, response: null, error: detail, elapsedMs: 0 };
  }

  if (!second.ok || !second.response) {
    const detail = second.error || 'second look failed';
    return {
      ok: true,
      response: first.response,
      error: `Second look unavailable (${detail}); showing first-pass reading`,
      secondLookError: detail,
      elapsedMs: first.elapsedMs + second.elapsedMs,
      secondLookUsed: false,
      reconciliation: null,
    };
  }

  const reconciliation = reconcileSecondLook(first.response, second.response);
  return {
    ok: true,
    response: reconciliation.wire,
    elapsedMs: first.elapsedMs + second.elapsedMs,
    secondLookUsed: true,
    reconciliation,
  };
}

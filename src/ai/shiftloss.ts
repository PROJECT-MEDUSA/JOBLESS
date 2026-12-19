/**
 * Optional AI shift-slip reader for the Shift Loss Detective (task: "shiftloss").
 *
 * Sends a photographed shift-log slip to the local AI gateway, then validates
 * the wire response with a strict guard before any UI touches it. Never throws.
 */
import type {
  CropMap,
  CropRect,
  DetectiveSlipMachineWire,
  DetectiveSlipWire,
} from '../detective/types';
import type { VisionField } from '../state/types';
import { aiRequestTask } from './client';
import { clampText, guardNumber } from './types';

/** Client-side budget for a vision read (gateway allows up to 45 s). */
export const SHIFTLOSS_TIMEOUT_MS = 18000;

const MAX_MACHINES = 12;
const MAX_QUOTE_CHARS = 200;
const MAX_STRING_VALUE_CHARS = 120;
const MAX_LANGUAGE_CHARS = 16;
const MAX_NOTES = 10;
const MAX_WARNINGS = 8;
const MAX_LIST_ITEM_CHARS = 200;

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

    return out;
  } catch {
    return null;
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
  const started = nowMs();
  const elapsedNow = (): number => Math.max(0, Math.round(nowMs() - started));

  try {
    const envelope = await aiRequestTask<unknown>(
      'shiftloss',
      { image: imageDataUrl, asset_names: opts?.assetNames ?? [] },
      {
        timeoutMs: opts?.timeoutMs ?? SHIFTLOSS_TIMEOUT_MS,
        signal: opts?.signal,
      },
    );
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

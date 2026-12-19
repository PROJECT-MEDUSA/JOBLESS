/**
 * Optional AI paper-slip reader (task: "logvision").
 *
 * Sends a photographed handwritten shift log / maintenance slip to the local
 * AI gateway, then validates the wire response with a strict guard before any
 * UI touches it. Never throws; never mutates plant state.
 */
import type {
  LogVisionEntryWire,
  LogVisionEventWire,
  LogVisionResponse,
  VisionField,
} from '../state/types';
import { aiRequestTask } from './client';
import { clampText } from './types';

/** Client-side budget for a vision read (gateway allows up to 45 s). */
export const LOGVISION_TIMEOUT_MS = 18000;

const DOC_TYPES = ['shift_log', 'maintenance_slip', 'floor_sketch', 'unknown'] as const;
const LANGUAGES = ['en', 'ne', 'ne-roman', 'mixed', 'unknown'] as const;
const EVENT_KINDS = ['diesel_fallback', 'power_spike', 'valve_leak', 'other'] as const;

const MAX_ENTRIES = 20;
const MAX_EVENTS = 10;
const MAX_QUOTE_CHARS = 200;
const MAX_STRING_VALUE_CHARS = 120;
const MAX_NAME_CHARS = 60;

export interface LogVisionResult {
  ok: boolean;
  response: LogVisionResponse | null;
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

/** Validate one wire VisionField; bad pieces degrade to null/0/'' instead of throwing. */
function guardVisionField(raw: unknown): VisionField {
  if (!isRecord(raw)) return { value: null, confidence: 0, quote: '' };
  let value: number | string | null = null;
  const rv = raw.value;
  if (typeof rv === 'number' && Number.isFinite(rv)) {
    value = rv;
  } else if (typeof rv === 'string') {
    const s = clampText(rv, MAX_STRING_VALUE_CHARS);
    value = s ? s : null;
  }
  const confidence = clampConfidence(raw.confidence);
  const quote = clampText(raw.quote, MAX_QUOTE_CHARS);
  return { value, confidence, quote };
}

function normalizeName(s: string): string {
  return s
    .toLowerCase()
    .replace(/[^\p{L}\p{N}]+/gu, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

function sanitizeAssetNames(assetNames: unknown): string[] {
  if (!Array.isArray(assetNames)) return [];
  const out: string[] = [];
  for (const raw of assetNames) {
    if (typeof raw !== 'string') continue;
    const name = clampText(raw, MAX_NAME_CHARS);
    if (name && !out.includes(name)) out.push(name);
    if (out.length >= 60) break;
  }
  return out;
}

/** Prefer an exact / fuzzy known machine name over a messy handwritten one. */
function canonicalName(value: string, assetNames: readonly string[]): string {
  if (!assetNames.length) return value;
  const norm = normalizeName(value);
  if (!norm) return value;
  for (const name of assetNames) {
    if (normalizeName(name) === norm) return name;
  }
  let best: string | null = null;
  let bestLen = 0;
  for (const name of assetNames) {
    const known = normalizeName(name);
    if (!known) continue;
    if (known.includes(norm) || norm.includes(known)) {
      if (known.length > bestLen) {
        best = name;
        bestLen = known.length;
      }
    }
  }
  return best ?? value;
}

function canonicalizeField(field: VisionField, assetNames: readonly string[]): VisionField {
  if (typeof field.value !== 'string' || !assetNames.length) return field;
  const value = canonicalName(field.value, assetNames);
  return value === field.value ? field : { ...field, value };
}

function guardEntry(raw: Record<string, unknown>, assetNames: readonly string[]): LogVisionEntryWire {
  const f = (key: string): VisionField => guardVisionField(raw[key]);
  return {
    asset_name: canonicalizeField(f('asset_name'), assetNames),
    asset_id: f('asset_id'),
    load_pct: f('load_pct'),
    temp_c: f('temp_c'),
    scrap_pct: f('scrap_pct'),
    kw: f('kw'),
    downtime_min: f('downtime_min'),
    status: f('status'),
    notes: f('notes'),
  };
}

function guardEvent(raw: Record<string, unknown>, assetNames: readonly string[]): LogVisionEventWire | null {
  const kind = typeof raw.kind === 'string' && (EVENT_KINDS as readonly string[]).includes(raw.kind)
    ? (raw.kind as LogVisionEventWire['kind'])
    : 'other';
  return {
    kind,
    asset_name: canonicalizeField(guardVisionField(raw.asset_name), assetNames),
    magnitude: guardVisionField(raw.magnitude),
    unit: guardVisionField(raw.unit),
    note: guardVisionField(raw.note),
  };
}

/**
 * Strict, pure shape guard for a `logvision` response. Returns null when the
 * overall envelope is invalid; per-field values are sanitised (value coerced
 * to number|string|null, confidence clamped 0..1, quote clamped 200 chars).
 * Never throws.
 */
export function guardLogVision(raw: unknown, assetNames?: string[]): LogVisionResponse | null {
  try {
    if (!isRecord(raw)) return null;

    const docType = typeof raw.doc_type === 'string' && (DOC_TYPES as readonly string[]).includes(raw.doc_type)
      ? (raw.doc_type as LogVisionResponse['doc_type'])
      : null;
    if (!docType) return null;

    const language = typeof raw.language === 'string' && (LANGUAGES as readonly string[]).includes(raw.language)
      ? (raw.language as LogVisionResponse['language'])
      : null;
    if (!language) return null;

    if (!isRecord(raw.shift)) return null;
    const shiftRaw = raw.shift;
    const shift = {
      date: guardVisionField(shiftRaw.date),
      shift_name: guardVisionField(shiftRaw.shift_name),
      supervisor: guardVisionField(shiftRaw.supervisor),
    };

    if (!Array.isArray(raw.entries) || !Array.isArray(raw.events)) return null;

    const names = sanitizeAssetNames(assetNames);
    const entries: LogVisionEntryWire[] = [];
    for (const item of raw.entries) {
      if (!isRecord(item)) return null;
      if (entries.length >= MAX_ENTRIES) break;
      entries.push(guardEntry(item, names));
    }

    const events: LogVisionEventWire[] = [];
    for (const item of raw.events) {
      if (!isRecord(item)) return null;
      if (events.length >= MAX_EVENTS) break;
      const ev = guardEvent(item, names);
      if (ev) events.push(ev);
    }

    const oc = raw.overall_confidence;
    let overall: number;
    if (typeof oc === 'number' && Number.isFinite(oc)) overall = Math.max(0, Math.min(1, oc));
    else if (typeof oc === 'string' && oc.trim() !== '' && Number.isFinite(Number(oc))) {
      overall = Math.max(0, Math.min(1, Number(oc)));
    } else {
      return null;
    }

    const out: LogVisionResponse = {
      doc_type: docType,
      language,
      shift,
      entries,
      events,
      overall_confidence: overall,
    };

    if (Array.isArray(raw.warnings)) {
      const warnings: string[] = [];
      for (const w of raw.warnings) {
        if (typeof w !== 'string') continue;
        const text = clampText(w, 200);
        if (text) warnings.push(text);
        if (warnings.length >= 10) break;
      }
      if (warnings.length) out.warnings = warnings;
    }

    return out;
  } catch {
    return null;
  }
}

/**
 * Read a photographed shift slip through the local AI gateway. Never throws;
 * returns `{ ok: false, response: null, error }` on offline / timeout / guard
 * rejection. The caller is responsible for the offline-sample escape hatch.
 */
export async function aiReadLogImage(
  imageDataUrl: string,
  opts: { assetNames?: string[]; hint?: string; signal?: AbortSignal; timeoutMs?: number } = {},
): Promise<LogVisionResult> {
  const started = nowMs();
  const elapsedNow = (): number => Math.max(0, Math.round(nowMs() - started));

  if (
    typeof imageDataUrl !== 'string' ||
    !/^data:image\/[a-z0-9.+-]+;base64,/i.test(imageDataUrl)
  ) {
    return { ok: false, response: null, error: 'Log image must be an image data URL', elapsedMs: 0 };
  }

  const assetNames = sanitizeAssetNames(opts.assetNames);
  const input: Record<string, unknown> = { image: imageDataUrl };
  if (assetNames.length) input.assetNames = assetNames;
  const hint = typeof opts.hint === 'string' ? clampText(opts.hint, 300) : '';
  if (hint) input.hint = hint;

  const timeoutMs =
    typeof opts.timeoutMs === 'number' && Number.isFinite(opts.timeoutMs) && opts.timeoutMs > 0
      ? opts.timeoutMs
      : LOGVISION_TIMEOUT_MS;

  try {
    const envelope = await aiRequestTask<LogVisionResponse>('logvision', input, {
      timeoutMs,
      signal: opts.signal,
    });
    const elapsedMs =
      typeof envelope?.elapsedMs === 'number' && Number.isFinite(envelope.elapsedMs)
        ? envelope.elapsedMs
        : elapsedNow();
    if (!envelope || envelope.ok !== true) {
      return {
        ok: false,
        response: null,
        error: envelope?.error || 'AI log read failed',
        elapsedMs,
      };
    }
    const response = guardLogVision(envelope.data, assetNames);
    if (!response) {
      return {
        ok: false,
        response: null,
        error: 'AI log read rejected by guardrails',
        elapsedMs,
      };
    }
    return { ok: true, response, elapsedMs };
  } catch (err) {
    const detail = err instanceof Error && err.message ? err.message : 'AI log read failed';
    return { ok: false, response: null, error: detail, elapsedMs: elapsedNow() };
  }
}

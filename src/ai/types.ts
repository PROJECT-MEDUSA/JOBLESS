// Optional AI layer — shared types, config and input guards.
// Browser-only globals are guarded so importing this module is safe under SSR/tests.

export type AiTask = 'sketch' | 'explain' | 'playbook' | 'log' | 'report' | 'voice' | 'shiftloss';

export interface AiConfig {
  endpoint: string;
  timeoutMs: number;
  enabled: boolean;
}

export interface AiEnvelope<T = unknown> {
  ok: boolean;
  data?: T;
  error?: string;
  model?: string;
  elapsedMs: number;
  fallback: boolean;
}

export interface AiFact {
  label: string;
  value: string | number;
  unit?: string;
  ref?: string;
}

export interface AiGuardResult<T> {
  ok: boolean;
  value?: T;
  reasons: string[];
}

export const AI_TASKS: readonly AiTask[] = ['sketch', 'explain', 'playbook', 'log', 'report', 'voice', 'shiftloss'];

const DEFAULT_ENDPOINT = 'http://127.0.0.1:8787';
const DEFAULT_TIMEOUT_MS = 15000;

declare global {
  interface Window {
    __PT_AI_ENDPOINT__?: string;
    __PT_AI_DISABLED__?: boolean;
  }
}

/** Read endpoint / enabled flags from the page, with safe defaults. Never throws. */
export function getAiConfig(): AiConfig {
  if (typeof window === 'undefined') {
    return { endpoint: DEFAULT_ENDPOINT, timeoutMs: DEFAULT_TIMEOUT_MS, enabled: false };
  }
  const w = window;
  const raw = w.__PT_AI_ENDPOINT__;
  const endpoint =
    typeof raw === 'string' && raw.trim() ? raw.trim().replace(/\/+$/, '') : DEFAULT_ENDPOINT;
  return {
    endpoint,
    timeoutMs: DEFAULT_TIMEOUT_MS,
    enabled: !w.__PT_AI_DISABLED__,
  };
}

/** Strip control characters, trim, and truncate to `max` chars. */
export function clampText(v: unknown, max: number): string {
  if (!Number.isFinite(max) || max <= 0) return '';
  const s = v == null ? '' : String(v);
  return s
    .replace(/[\u0000-\u001F\u007F-\u009F]/g, '')
    .trim()
    .slice(0, Math.floor(max));
}

/** Finite number within [min, max], otherwise null. Accepts numeric strings. */
export function guardNumber(v: unknown, min: number, max: number): number | null {
  let n: number;
  if (typeof v === 'number') n = v;
  else if (typeof v === 'string' && v.trim() !== '') n = Number(v);
  else return null;
  if (!Number.isFinite(n)) return null;
  return n >= min && n <= max ? n : null;
}

/** String that is one of `allowed`, otherwise null. */
export function guardEnum<T extends string>(v: unknown, allowed: readonly T[]): T | null {
  if (typeof v !== 'string' || !allowed.includes(v as T)) return null;
  return v as T;
}

/** Sanitise an array of `{label, value, unit, ref}` facts; drop bad entries, cap 40. */
export function guardFacts(value: unknown): AiFact[] {
  if (!Array.isArray(value)) return [];
  const out: AiFact[] = [];
  for (const raw of value) {
    if (out.length >= 40) break;
    if (!raw || typeof raw !== 'object' || Array.isArray(raw)) continue;
    const rec = raw as Record<string, unknown>;
    const label = clampText(rec.label, 80);
    if (!label) continue;

    let val: string | number;
    if (typeof rec.value === 'number' && Number.isFinite(rec.value)) {
      val = rec.value;
    } else if (typeof rec.value === 'string') {
      val = clampText(rec.value, 200);
      if (!val) continue;
    } else {
      continue;
    }

    const fact: AiFact = { label, value: val };
    const unit = clampText(rec.unit, 32);
    if (unit) fact.unit = unit;
    const ref = clampText(rec.ref, 160);
    if (ref) fact.ref = ref;
    out.push(fact);
  }
  return out;
}

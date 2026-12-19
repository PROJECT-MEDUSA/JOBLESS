/**
 * Optional AI triage layer (task: "triage") + the deterministic engine bridge.
 *
 * The LLM may only PROPOSE parameter patches. Every proposal is priced by the
 * same deterministic engine (metricsOf / deriveAssets / previewPlaybook) in
 * `verifyPatch` before the UI is allowed to show a saving or enable Apply.
 * Never throws; never mutates the live Cartridge.
 */
import {
  clamp,
  deriveAssets,
  metricsOf,
  topMetric,
  type Asset,
  type Cartridge,
  type Params,
} from '../types';
import type {
  LogField,
  ParameterPatch,
  TriageInterventionWire,
  TriagePatchWire,
  TriageResponse,
  VerifiedIntervention,
} from '../state/types';
import { applyFixToAsset } from '../export';
import { previewPlaybook } from '../ui/shift-lab';
import { buildCostFacts } from './explain';
import { aiRequestTask } from './client';
import { clampText, guardEnum, type AiFact } from './types';

/** Client-side budget for a triage call (gateway allows up to 25 s). */
export const TRIAGE_TIMEOUT_MS = 12000;

export const ALLOWED_FIELDS: readonly LogField[] = ['load', 'temp', 'scrap', 'kw', 'active'];

export const FIELD_RANGES: Record<LogField, readonly [number, number]> = {
  load: [0, 100],
  temp: [-25, 140],
  scrap: [0, 100],
  kw: [0, 500],
  active: [0, 1],
};

const FIELD_UNITS: Record<LogField, string> = {
  load: '%',
  temp: '°C',
  scrap: '%',
  kw: 'kW',
  active: '',
};

const MAX_CANDIDATES = 6;
const ANNUAL_HOURS = 2496;

export interface TriageBeforeAfter {
  load: number;
  temp: number;
  scrap: number;
  kw: number;
  active: 0 | 1;
}

export interface TriageCandidate {
  asset_id: number;
  name: string;
  driver: string;
  engine_action: string;
  before: TriageBeforeAfter;
  after: TriageBeforeAfter;
  burn: number;
  risk: number;
}

export interface TriageLogFinding {
  asset_name: string;
  notes: string;
  quote?: string;
}

export interface TriageInput {
  facts: AiFact[];
  candidates: TriageCandidate[];
  log_findings?: TriageLogFinding[];
}

export interface VerifyResult {
  verified: boolean;
  beforeBurn: number;
  afterBurn: number;
  riskBefore: number;
  riskAfter: number;
  savedHr: number;
  savedYear: number;
  reason: string;
}

export interface TriageResult {
  ok: boolean;
  response: TriageResponse | null;
  error?: string;
  elapsedMs: number;
}

function nowMs(): number {
  return typeof performance !== 'undefined' ? performance.now() : Date.now();
}

function isRecord(v: unknown): v is Record<string, unknown> {
  return !!v && typeof v === 'object' && !Array.isArray(v);
}

function clamp01(v: unknown): number | null {
  let n: number;
  if (typeof v === 'number') n = v;
  else if (typeof v === 'string' && v.trim() !== '') n = Number(v);
  else return null;
  if (!Number.isFinite(n)) return null;
  return Math.max(0, Math.min(1, n));
}

/** Clamp a patch value into the engine's legal operating range. */
function clampFieldValue(field: LogField, value: number): number {
  const [lo, hi] = FIELD_RANGES[field];
  if (field === 'active') return value >= 0.5 ? 1 : 0;
  return clamp(value, lo, hi);
}

function driverLabel(a: Asset): string {
  const metric = topMetric(a);
  switch (metric) {
    case 'temp':
      return 'Thermal';
    case 'load':
      return 'Load';
    case 'scrap':
      return 'Scrap';
    case 'offline':
      return 'Offline';
    default:
      return 'Power';
  }
}

function snapshot(a: Pick<Asset, 'load' | 'temp' | 'scrap' | 'kw' | 'active'>): TriageBeforeAfter {
  return { load: a.load, temp: a.temp, scrap: a.scrap, kw: a.kw, active: a.active };
}

/**
 * Pure: build the grounded `triage` request input from the live cart.
 * Candidates are only assets whose deterministic playbook both changes a
 * field and saves money; the top 6 by hourly saving are sent.
 */
export function buildTriageInput(
  cart: Cartridge,
  notes: Array<{ assetName: string; note: string; quote?: string }> = [],
): TriageInput {
  const facts = buildCostFacts(cart);
  const params = cart.params;
  const scored: Array<{ candidate: TriageCandidate; savedHr: number }> = [];

  for (const a of cart.assets) {
    const preview = previewPlaybook(a, params, 100);
    if (!preview.changed || !(preview.savedHr > 0)) continue;
    const m = metricsOf(a, params, 100);
    const next = applyFixToAsset(a);
    const action = (preview.playbook || a.playbook || '').trim();
    scored.push({
      savedHr: preview.savedHr,
      candidate: {
        asset_id: a.id,
        name: a.name,
        driver: driverLabel(a),
        engine_action: clampText(action, 160),
        before: snapshot(a),
        after: snapshot(next),
        burn: m.burn,
        risk: m.risk,
      },
    });
  }

  scored.sort(
    (x, y) =>
      y.savedHr - x.savedHr ||
      y.candidate.burn - x.candidate.burn ||
      x.candidate.asset_id - y.candidate.asset_id,
  );
  const candidates = scored.slice(0, MAX_CANDIDATES).map((s) => s.candidate);

  const findings: TriageLogFinding[] = [];
  for (const n of Array.isArray(notes) ? notes : []) {
    if (!n || typeof n !== 'object') continue;
    const assetName = clampText(n.assetName, 60);
    const note = clampText(n.note, 300);
    if (!assetName && !note) continue;
    const finding: TriageLogFinding = { asset_name: assetName, notes: note };
    const quote = clampText(n.quote, 200);
    if (quote) finding.quote = quote;
    findings.push(finding);
    if (findings.length >= 10) break;
  }

  const out: TriageInput = { facts, candidates };
  if (findings.length) out.log_findings = findings;
  return out;
}

/**
 * Deterministic pricing of one proposed patch. Only the five whitelisted
 * fields are accepted, values must be in range, at least one field must
 * actually change, and the engine must show a strictly lower burn.
 */
export function verifyPatch(asset: Asset, params: Params, patch: ParameterPatch): VerifyResult {
  const beforeM = metricsOf(asset, params, 100);
  const beforeBurn = beforeM.burn;
  const riskBefore = beforeM.risk;

  const reject = (reason: string): VerifyResult => ({
    verified: false,
    beforeBurn,
    afterBurn: beforeBurn,
    riskBefore,
    riskAfter: riskBefore,
    savedHr: 0,
    savedYear: 0,
    reason,
  });

  if (!isRecord(patch)) return reject('Rejected: patch must be an object');
  const entries = Object.entries(patch as Record<string, unknown>);
  if (entries.length === 0) return reject('Rejected: empty patch');

  for (const [key, rawValue] of entries) {
    if (!(ALLOWED_FIELDS as readonly string[]).includes(key)) {
      return reject(`Rejected: field "${key}" is not patchable`);
    }
    const field = key as LogField;
    if (typeof rawValue !== 'number' || !Number.isFinite(rawValue)) {
      return reject(`Rejected: ${field} must be a finite number`);
    }
    const [lo, hi] = FIELD_RANGES[field];
    if (field === 'active') {
      if (rawValue !== 0 && rawValue !== 1) {
        return reject('Rejected: active must be 0 or 1');
      }
    } else if (rawValue < lo || rawValue > hi) {
      return reject(`Rejected: ${field} ${rawValue} outside ${lo}–${hi}${FIELD_UNITS[field] ? ` ${FIELD_UNITS[field]}` : ''}`);
    }
  }

  const clone: Asset = { ...asset };
  let changed = false;
  for (const [key, rawValue] of entries) {
    const field = key as LogField;
    const value = rawValue as number;
    if (clone[field] !== value) changed = true;
    if (field === 'active') clone.active = value === 1 ? 1 : 0;
    else clone[field] = value;
  }
  if (!changed) return reject('No change — patch values match current settings');

  const [afterAsset] = deriveAssets([clone], params, 100);
  const afterBurn = afterAsset.burn;
  const riskAfter = afterAsset.risk;
  const savedHr = Math.max(0, beforeBurn - afterBurn);
  const savedYear = savedHr * ANNUAL_HOURS;

  if (!(afterBurn < beforeBurn) || !(savedHr > 0)) {
    return {
      verified: false,
      beforeBurn,
      afterBurn,
      riskBefore,
      riskAfter,
      savedHr: 0,
      savedYear: 0,
      reason: `Rejected: engine burn NPR ${Math.round(beforeBurn)} → ${Math.round(afterBurn)}/hr — no saving`,
    };
  }

  const pct = beforeBurn > 0 ? (savedHr / beforeBurn) * 100 : 0;
  return {
    verified: true,
    beforeBurn,
    afterBurn,
    riskBefore,
    riskAfter,
    savedHr,
    savedYear,
    reason: `Engine: burn NPR ${Math.round(beforeBurn)} → ${Math.round(afterBurn)}/hr, −${Math.round(savedHr)}/hr (−${pct.toFixed(1)}%)`,
  };
}

/**
 * Strict guard for a `triage` wire response: 2–3 interventions, whitelisted
 * fields only, numeric patch values clamped into range, strings clamped.
 * Returns null when nothing usable remains. Never throws.
 */
export function guardTriage(raw: unknown): TriageResponse | null {
  try {
    if (!isRecord(raw) || !Array.isArray(raw.interventions)) return null;
    const items: TriageInterventionWire[] = [];

    for (let i = 0; i < raw.interventions.length; i++) {
      const w = raw.interventions[i];
      if (!isRecord(w)) continue;

      const assetIdRaw =
        typeof w.asset_id === 'number'
          ? w.asset_id
          : typeof w.asset_id === 'string' && w.asset_id.trim() !== ''
            ? Number(w.asset_id)
            : NaN;
      if (!Number.isFinite(assetIdRaw)) continue;
      const assetId = Math.trunc(assetIdRaw);
      if (assetId < 1) continue;

      const rankRaw =
        typeof w.rank === 'number'
          ? w.rank
          : typeof w.rank === 'string' && w.rank.trim() !== ''
            ? Number(w.rank)
            : NaN;
      const rank = Number.isFinite(rankRaw) && Math.trunc(rankRaw) >= 1 ? Math.trunc(rankRaw) : i + 1;

      const patch: TriagePatchWire[] = [];
      for (const p of Array.isArray(w.parameter_patch) ? w.parameter_patch : []) {
        if (!isRecord(p)) continue;
        const field = guardEnum(p.field, ALLOWED_FIELDS);
        if (!field) continue;
        let valueNum: number;
        if (typeof p.value === 'number') valueNum = p.value;
        else if (typeof p.value === 'string' && p.value.trim() !== '') valueNum = Number(p.value);
        else continue;
        if (!Number.isFinite(valueNum)) continue;
        const value = clampFieldValue(field, valueNum);

        let patchAsset = assetId;
        if (p.asset_id !== undefined && p.asset_id !== null) {
          const n =
            typeof p.asset_id === 'number'
              ? p.asset_id
              : typeof p.asset_id === 'string' && p.asset_id.trim() !== ''
                ? Number(p.asset_id)
                : NaN;
          if (Number.isFinite(n)) patchAsset = Math.trunc(n);
        }
        patch.push({ asset_id: patchAsset, field, value });
      }
      if (patch.length === 0) continue;

      const out: TriageInterventionWire = {
        rank,
        asset_id: assetId,
        title: clampText(w.title, 120) || `Fix asset ${assetId}`,
        root_cause: clampText(w.root_cause, 300),
        action_steps: (Array.isArray(w.action_steps) ? w.action_steps : [])
          .filter((s): s is string => typeof s === 'string')
          .map((s) => clampText(s, 160))
          .filter(Boolean)
          .slice(0, 6),
        nepali_summary: clampText(w.nepali_summary, 400),
        parameter_patch: patch,
      };

      if (Array.isArray(w.evidence_quotes)) {
        const quotes = w.evidence_quotes
          .filter((q): q is string => typeof q === 'string')
          .map((q) => clampText(q, 200))
          .filter(Boolean)
          .slice(0, 5);
        if (quotes.length) out.evidence_quotes = quotes;
      }
      if (w.confidence !== undefined) {
        const c = clamp01(w.confidence);
        if (c !== null) out.confidence = c;
      }

      items.push(out);
    }

    if (items.length < 2) return null;
    items.sort((a, b) => a.rank - b.rank);
    return { interventions: items.slice(0, 3) };
  } catch {
    return null;
  }
}

/**
 * Map a guarded wire response to engine-priced VerifiedInterventions.
 * Interventions with an unknown asset_id or an empty/foreign patch are
 * discarded; unverified (non-saving) patches are kept so the UI can explain
 * why Apply is disabled. Sorted by rank.
 */
export function toVerifiedInterventions(
  wire: TriageResponse,
  cart: Cartridge,
  params: Params,
): VerifiedIntervention[] {
  const out: VerifiedIntervention[] = [];
  if (!wire || !Array.isArray(wire.interventions)) return out;
  const assetById = new Map(cart.assets.map((a) => [a.id, a] as const));

  wire.interventions.forEach((rawWire, idx) => {
    if (!isRecord(rawWire)) return;
    const rec = rawWire as Record<string, unknown>;
    const assetIdRaw =
      typeof rec.asset_id === 'number'
        ? rec.asset_id
        : typeof rec.asset_id === 'string' && rec.asset_id.trim() !== ''
          ? Number(rec.asset_id)
          : NaN;
    if (!Number.isFinite(assetIdRaw)) return;
    const assetId = Math.trunc(assetIdRaw);
    const asset = assetById.get(assetId);
    if (!asset) return;

    const patch: ParameterPatch = {};
    const rawPatch = Array.isArray(rec.parameter_patch) ? rec.parameter_patch : [];
    for (const item of rawPatch) {
      if (!isRecord(item)) continue;
      const field = guardEnum(item.field, ALLOWED_FIELDS);
      if (!field) continue;
      if (typeof item.value !== 'number' || !Number.isFinite(item.value)) continue;
      if (item.asset_id !== undefined && item.asset_id !== null) {
        const n = typeof item.asset_id === 'number' ? item.asset_id : Number(item.asset_id);
        if (!Number.isFinite(n) || Math.trunc(n) !== asset.id) continue;
      }
      if (field === 'active') patch.active = item.value === 1 ? 1 : 0;
      else patch[field] = item.value;
    }
    if (Object.keys(patch).length === 0) return;

    const rankRaw =
      typeof rec.rank === 'number'
        ? rec.rank
        : typeof rec.rank === 'string' && rec.rank.trim() !== ''
          ? Number(rec.rank)
          : NaN;
    const rank = Number.isFinite(rankRaw) && Math.trunc(rankRaw) >= 1 ? Math.trunc(rankRaw) : idx + 1;

    const v = verifyPatch(asset, params, patch);
    const actionSteps = (Array.isArray(rec.action_steps) ? rec.action_steps : [])
      .filter((s): s is string => typeof s === 'string')
      .map((s) => clampText(s, 160))
      .filter(Boolean)
      .slice(0, 6);

    out.push({
      id: `ai-fix-${rank}`,
      rank,
      assetId: asset.id,
      title: clampText(rec.title, 120) || `Fix ${asset.name}`,
      rootCause: clampText(rec.root_cause, 300),
      actionSteps,
      nepaliSummary: clampText(rec.nepali_summary, 400),
      parameterPatch: patch,
      verified: v.verified,
      verifiedSavedHr: v.savedHr,
      verifiedSavedYear: v.savedYear,
      beforeBurn: v.beforeBurn,
      afterBurn: v.afterBurn,
      riskBefore: v.riskBefore,
      riskAfter: v.riskAfter,
      engineReason: v.reason,
    });
  });

  out.sort(
    (a, b) => a.rank - b.rank || b.verifiedSavedHr - a.verifiedSavedHr || a.assetId - b.assetId,
  );
  return out;
}

/**
 * Ask the local AI gateway for triage proposals. Never throws; a failure or
 * guard rejection resolves to `{ ok: false, response: null, error }`.
 */
export async function aiTriage(
  input: TriageInput,
  opts: { signal?: AbortSignal } = {},
): Promise<TriageResult> {
  const started = nowMs();
  const elapsedNow = (): number => Math.max(0, Math.round(nowMs() - started));

  if (!input || !Array.isArray(input.candidates) || input.candidates.length === 0) {
    return { ok: false, response: null, error: 'No triage candidates', elapsedMs: 0 };
  }

  try {
    const envelope = await aiRequestTask<TriageResponse>('triage', input, {
      timeoutMs: TRIAGE_TIMEOUT_MS,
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
        error: envelope?.error || 'AI triage failed',
        elapsedMs,
      };
    }
    const response = guardTriage(envelope.data);
    if (!response) {
      return {
        ok: false,
        response: null,
        error: 'AI triage rejected by guardrails',
        elapsedMs,
      };
    }
    return { ok: true, response, elapsedMs };
  } catch (err) {
    const detail = err instanceof Error && err.message ? err.message : 'AI triage failed';
    return { ok: false, response: null, error: detail, elapsedMs: elapsedNow() };
  }
}

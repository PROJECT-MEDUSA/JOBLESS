// Optional AI layer — playbook suggestions.
//
// IMPORTANT: this module only SUGGESTS. It never mutates the Cartridge, never
// changes the deterministic cost model, and never calls applyPlaybook(). The
// engine's deterministic playbook is the source of truth; the AI may only
// rephrase its actions and provide guarded expectations/rationale.

import { playbookFor, worstOffender, type Asset, type Cartridge } from '../types';
import {
  computeDiagnosticBrief,
  previewPlaybook,
  type DiagnosticBriefData,
  type PlaybookResult,
} from '../ui/shift-lab';
import { aiRequest } from './client';
import { clampText, guardFacts, guardNumber, type AiFact } from './types';

export interface AiPlaybookResult {
  actions: string[];
  rationale: string;
  expected: { loadPct?: number; tempC?: number; scrapPct?: number };
  aiUsed: boolean;
  error?: string;
}

interface ExpectedValues {
  loadPct?: number;
  tempC?: number;
  scrapPct?: number;
}

interface AiPlaybookPayload {
  actions?: string[];
  rationale?: string;
  expected?: ExpectedValues;
}

interface Baseline {
  asset?: Asset;
  preview?: PlaybookResult;
  brief?: DiagnosticBriefData | null;
  playbookText: string;
  actions: string[];
  rationale: string;
  expected: ExpectedValues;
}

const MAX_ACTIONS = 4;
const MAX_ACTION_CHARS = 120;
const MAX_RATIONALE_CHARS = 500;

/** Split the engine playbook into individual maintenance steps. */
function splitActions(text: string): string[] {
  return String(text || '')
    .split(/[,;]+/)
    .map((part) => clampText(part, MAX_ACTION_CHARS))
    .filter((part) => part.length > 0)
    .slice(0, MAX_ACTIONS);
}

function briefRationale(b: DiagnosticBriefData): string {
  return (
    `${b.assetName} (${b.zone}) drives peak burn at NPR ${b.burnHr}/hr; ${b.driver} driver. ` +
    `Risk composition: load ${b.loadSharePct}%, thermal ${b.tempSharePct}%, scrap ${b.scrapSharePct}%. ` +
    `Risk index ${b.risk}%.`
  );
}

/**
 * Deterministic baseline for one asset. `previewPlaybook` supplies before/after
 * values; `computeDiagnosticBrief` supplies the rationale. No AI is involved.
 */
function baseline(cart: Cartridge, assetId: number, stress: number): Baseline {
  const brief = computeDiagnosticBrief(cart, stress);
  const asset = cart.assets.find((a) => a.id === assetId) ?? worstOffender(cart.assets) ?? cart.assets[0];
  if (!asset) {
    return {
      brief,
      playbookText: '',
      actions: [],
      rationale: 'No assets available to build a playbook.',
      expected: {},
    };
  }

  const preview = previewPlaybook(asset, cart.params, stress);
  const enginePlaybook = playbookFor(asset.zone, asset);
  const playbookText = preview.playbook.trim() ? preview.playbook : enginePlaybook;
  const actions = splitActions(playbookText);
  const rationale = clampText(
    brief ? briefRationale(brief) : `Deterministic playbook for ${asset.name} (${asset.zone}): ${playbookText}`,
    MAX_RATIONALE_CHARS,
  );

  // Only fields the engine actually reports. previewPlaybook has no scrap
  // before/after fields, so scrapPct is deliberately omitted (never invented).
  const expected: ExpectedValues = {};
  if (Number.isFinite(preview.afterLoad)) expected.loadPct = preview.afterLoad;
  if (Number.isFinite(preview.afterTemp)) expected.tempC = preview.afterTemp;

  return { asset, preview, brief, playbookText, actions, rationale, expected };
}

/** Facts shaped for guardFacts(); includes brief numbers so a grounded rationale can reuse them. */
function buildFacts(b: Baseline, stress: number): AiFact[] {
  const facts: AiFact[] = [];
  const a = b.asset;
  const p = b.preview;
  const br = b.brief;

  if (a) {
    facts.push({ label: 'machine_name', value: a.name });
    facts.push({ label: 'zone', value: a.zone });
    facts.push({ label: 'load', value: a.load, unit: '%' });
    facts.push({ label: 'temp', value: a.temp, unit: 'C' });
    facts.push({ label: 'scrap', value: a.scrap, unit: '%' });
    facts.push({ label: 'kw', value: a.kw, unit: 'kW' });
    facts.push({ label: 'risk', value: a.risk, unit: '%' });
    facts.push({ label: 'burn', value: a.burn, unit: 'NPR/hr' });
    facts.push({ label: 'current_playbook', value: b.playbookText });
  }
  if (p) {
    facts.push({ label: 'before_load', value: p.beforeLoad, unit: '%' });
    facts.push({ label: 'after_load', value: p.afterLoad, unit: '%' });
    facts.push({ label: 'before_temp', value: p.beforeTemp, unit: 'C' });
    facts.push({ label: 'after_temp', value: p.afterTemp, unit: 'C' });
    facts.push({ label: 'before_burn', value: p.beforeBurn, unit: 'NPR/hr' });
    facts.push({ label: 'after_burn', value: p.afterBurn, unit: 'NPR/hr' });
    facts.push({ label: 'before_risk', value: p.beforeRisk, unit: '%' });
    facts.push({ label: 'after_risk', value: p.afterRisk, unit: '%' });
  }
  facts.push({ label: 'stress', value: stress, unit: '%' });
  if (br) {
    facts.push({ label: 'brief_risk', value: br.risk, unit: '%' });
    facts.push({ label: 'brief_burn_hr', value: br.burnHr, unit: 'NPR/hr' });
    facts.push({ label: 'brief_kw', value: br.kw, unit: 'kW' });
    facts.push({ label: 'brief_load_share', value: br.loadSharePct, unit: '%' });
    facts.push({ label: 'brief_temp_share', value: br.tempSharePct, unit: '%' });
    facts.push({ label: 'brief_scrap_share', value: br.scrapSharePct, unit: '%' });
    facts.push({ label: 'brief_saved_hr', value: br.projectedHrSavings, unit: 'NPR/hr' });
    facts.push({ label: 'brief_saved_year', value: br.projectedYearSavings, unit: 'NPR/yr' });
  }
  facts.push({ label: 'allowed_actions', value: b.actions.join('; ') });
  return facts;
}

const NUMERIC = /\d[\d,]*(?:\.\d+)?/g;

function numbersIn(text: string): number[] {
  const out: number[] = [];
  for (const match of text.matchAll(NUMERIC)) {
    const n = Number(match[0].replace(/,/g, ''));
    if (Number.isFinite(n)) out.push(n);
  }
  return out;
}

/**
 * Numbers in `text` that are not backed by a fact value. Same numeric-grounding
 * idea as ai-explain: a rationale may only reuse numbers the engine supplied.
 */
function ungroundedNumbers(text: string, facts: readonly AiFact[]): string[] {
  const grounded = new Set<number>();
  for (const fact of facts) {
    if (typeof fact.value === 'number') grounded.add(fact.value);
    else for (const n of numbersIn(fact.value)) grounded.add(n);
  }
  const ungrounded: string[] = [];
  for (const match of text.matchAll(NUMERIC)) {
    const n = Number(match[0].replace(/,/g, ''));
    if (Number.isFinite(n) && !grounded.has(n)) ungrounded.push(match[0]);
  }
  return ungrounded;
}

const STOPWORDS = new Set([
  'a', 'an', 'the', 'and', 'or', 'of', 'to', 'in', 'on', 'at', 'for', 'from',
  'with', 'by', 'is', 'are', 'be', 'it', 'its', 'this', 'that',
]);

function tokens(text: string): string[] {
  return text
    .toLowerCase()
    .replace(/[^a-z0-9\s]/g, ' ')
    .split(/\s+/)
    .filter((t) => t.length >= 3 && !STOPWORDS.has(t));
}

/**
 * Accept an AI action only if it is exactly an engine action, or a short
 * rewrite sharing at least one key token with one (case/punctuation ignored).
 */
function guardAction(raw: unknown, allowed: readonly string[]): string | null {
  if (typeof raw !== 'string') return null;
  const text = clampText(raw, MAX_ACTION_CHARS);
  if (!text) return null;
  const trimmed = text.trim();
  if (allowed.some((a) => a.trim() === trimmed)) return text;

  const candidate = new Set(tokens(text));
  if (candidate.size === 0) return null;
  for (const action of allowed) {
    for (const token of tokens(action)) {
      if (candidate.has(token)) return text;
    }
  }
  return null;
}

/** Keep an AI expected value only if it is in range and within ±25% of the engine before-value. */
function guardExpected(raw: unknown, before: { load: number; temp: number; scrap: number }): ExpectedValues {
  const out: ExpectedValues = {};
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return out;
  const rec = raw as Record<string, unknown>;
  const accept = (v: unknown, min: number, max: number, base: number): number | null => {
    const n = guardNumber(v, min, max);
    if (n == null) return null;
    const tolerance = Math.abs(base) * 0.25 + 1e-9;
    return Math.abs(n - base) <= tolerance ? n : null;
  };

  const load = accept(rec.loadPct, 0, 100, before.load);
  if (load != null) out.loadPct = load;
  const temp = accept(rec.tempC, 0, 200, before.temp);
  if (temp != null) out.tempC = temp;
  const scrap = accept(rec.scrapPct, 0, 100, before.scrap);
  if (scrap != null) out.scrapPct = scrap;
  return out;
}

/** Engine-only playbook. No network, no AI, no mutations. */
export function deterministicPlaybook(cart: Cartridge, assetId: number): AiPlaybookResult {
  const b = baseline(cart, assetId, 100);
  return { actions: b.actions, rationale: b.rationale, expected: b.expected, aiUsed: false };
}

/**
 * AI-assisted, whitelist-guarded playbook suggestions. Falls back to the
 * deterministic result on any failure; never throws and never mutates `cart`.
 */
export async function aiPlaybook(cart: Cartridge, assetId: number, stress = 100): Promise<AiPlaybookResult> {
  const b = baseline(cart, assetId, stress);
  const fallback = (error?: string): AiPlaybookResult => ({
    actions: b.actions,
    rationale: b.rationale,
    expected: b.expected,
    aiUsed: false,
    ...(error ? { error } : {}),
  });

  try {
    const facts = guardFacts(buildFacts(b, stress));
    const env = await aiRequest<AiPlaybookPayload>('playbook', {
      facts,
      allowedActions: b.actions,
    });
    if (!env.ok || !env.data || typeof env.data !== 'object' || Array.isArray(env.data)) {
      const error = typeof env.error === 'string' && env.error ? env.error : undefined;
      return fallback(error);
    }
    const data = env.data;
    let aiUsed = false;

    const accepted: string[] = [];
    const seen = new Set<string>();
    for (const raw of Array.isArray(data.actions) ? data.actions : []) {
      const action = guardAction(raw, b.actions);
      if (action == null) continue;
      const key = action.toLowerCase();
      if (seen.has(key)) continue;
      seen.add(key);
      accepted.push(action);
      if (accepted.length >= MAX_ACTIONS) break;
    }
    const actions = accepted.length > 0 ? accepted : b.actions.slice(0, MAX_ACTIONS);
    if (accepted.length > 0) aiUsed = true;

    let rationale = b.rationale;
    if (typeof data.rationale === 'string' && data.rationale.trim()) {
      const cleaned = clampText(data.rationale, MAX_RATIONALE_CHARS);
      if (cleaned && ungroundedNumbers(cleaned, facts).length === 0) {
        rationale = cleaned;
        aiUsed = true;
      }
    }

    const expected = guardExpected(data.expected, {
      load: b.preview?.beforeLoad ?? 0,
      temp: b.preview?.beforeTemp ?? 0,
      scrap: b.asset?.scrap ?? 0,
    });

    return {
      actions,
      rationale,
      expected,
      aiUsed,
      ...(typeof env.error === 'string' && env.error ? { error: env.error } : {}),
    };
  } catch (err) {
    const error = err instanceof Error && err.message ? err.message : 'AI playbook error';
    return fallback(error);
  }
}

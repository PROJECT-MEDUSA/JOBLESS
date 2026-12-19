/**
 * Optional AI explanation layer for the deterministic cost model.
 *
 * The math never changes: every figure handed to the model is produced by the
 * same functions the app uses (finalizeAssets/deriveAssets and
 * computeDiagnosticBrief). The model is only allowed to *rephrase* those
 * ground-truth facts. If it introduces any number that is not in the facts (or
 * in the small set of documented formula constants), the answer is discarded
 * and a locally-built deterministic explanation is returned instead.
 */

import type { Cartridge } from '../types';
import { worstOffender } from '../types';
import { finalizeAssets } from '../export';
import { computeDiagnosticBrief } from '../ui/shift-lab';
import { aiRequest } from './client';
import { clampText, guardFacts, type AiFact } from './types';

export interface AiExplainResult {
  answer: string;
  refs: string[];
  aiUsed: boolean;
  error?: string;
}

/** Stable fact labels, shared by fact construction and the deterministic fallback. */
const L = {
  worstName: 'Worst machine',
  worstZone: 'Worst machine zone',
  worstBurn: 'Worst machine burn',
  worstRisk: 'Worst machine risk',
  worstLoad: 'Worst machine load',
  worstTemp: 'Worst machine temp',
  worstScrap: 'Worst machine scrap',
  worstKw: 'Worst machine kW',
  energy: 'Energy cost',
  scrapLoss: 'Scrap loss',
  riskCost: 'Risk cost',
  plantBurn: 'Plant burn',
  activeLines: 'Active lines',
  peakRisk: 'Peak risk',
  totalKw: 'Installed kW',
  loadShare: 'Load share of risk',
  tempShare: 'Thermal share of risk',
  scrapShare: 'Scrap share of risk',
  leadDriver: 'Lead risk driver',
} as const;

/** Formula constants the model may legitimately quote even when not in a fact. */
const ALLOWED_CONSTANTS = ['100', '0.4', '0.3', '2496', '48', '52'];

/** Currency / number token: digits, optional thousands commas, optional decimal. */
const NUM_RE = /\d[\d,]*(?:\.\d+)?/g;
/** A real Excel cell reference we are willing to echo back. */
const CELL_RE = /^(?:Data|Dashboard)!\$?[A-Z]{1,3}\$?\d+$/;

const isCellRef = (v: string | undefined): v is string => !!v && CELL_RE.test(v);

/** Canonicalise a numeric token so "3,289" and "3289" compare equal. */
function normalizeNumber(token: string): string {
  const bare = token.replace(/,/g, '');
  const n = Number(bare);
  return Number.isFinite(n) ? String(n) : bare;
}

/** Numbers cited via cell refs are provenance, not claims — remove before checking. */
function stripRefs(answer: string): string {
  return answer
    .replace(/\[[^\]]*(?:Data|Dashboard)![^\]]*\]/g, ' ')
    .replace(/(?:Data|Dashboard)!\$?[A-Z]{1,3}\$?\d+/g, ' ');
}

function numbersIn(text: string): string[] {
  return text.match(NUM_RE) ?? [];
}

/** Every number the model may mention: fact values/units + documented constants. */
function buildAllowedNumbers(facts: AiFact[]): Set<string> {
  const allowed = new Set<string>();
  for (const c of ALLOWED_CONSTANTS) {
    allowed.add(c);
    allowed.add(normalizeNumber(c));
  }
  for (const f of facts) {
    for (const source of [String(f.value), f.unit ?? '']) {
      for (const token of numbersIn(source)) {
        allowed.add(token);
        allowed.add(normalizeNumber(token));
      }
    }
  }
  return allowed;
}

function formatValue(v: string | number | undefined): string {
  const raw = String(v ?? '').replace(/,/g, '');
  if (!/^-?\d+(?:\.\d+)?$/.test(raw)) return String(v ?? '');
  const n = Number(raw);
  const decimals = (raw.split('.')[1] ?? '').length;
  return n.toLocaleString('en-US', {
    minimumFractionDigits: decimals,
    maximumFractionDigits: decimals,
  });
}

function dedupe(xs: string[]): string[] {
  return Array.from(new Set(xs));
}

function errorText(e: unknown): string {
  const s = e instanceof Error ? e.message : String(e);
  return clampText(s, 200) || 'AI request failed';
}

/**
 * ALLOWED ground truth for the cost model, derived only from `cart` via the
 * exact functions the app uses. No invented figures. Refs mirror the real
 * workbook cells (Data!L = burn, Data!I = risk, Data!T6:T9 = params,
 * Data!T17 = plant burn). `assetId`, when valid, focuses the per-machine facts.
 */
export function buildCostFacts(cart: Cartridge, assetId?: number): AiFact[] {
  const derived = finalizeAssets(cart); // deriveAssets(cart.assets, cart.params, 100)
  const viewCart: Cartridge = { ...cart, assets: derived };
  const brief = computeDiagnosticBrief(viewCart, 100);

  const rowOf = new Map<number, number>();
  derived.forEach((a, i) => rowOf.set(a.id, 6 + i)); // DATA_FIRST_ROW = 6

  const focused =
    (assetId != null ? derived.find((a) => a.id === assetId && a.active) : undefined) ??
    worstOffender(derived);

  const p = cart.params;
  const active = derived.filter((a) => a.active);
  const totalBurn = active.reduce((s, a) => s + a.burn, 0);
  const peakRisk = active.reduce((m, a) => Math.max(m, a.risk), 0);
  const totalKw = active.reduce((s, a) => s + a.kw, 0);
  const worst = worstOffender(derived);

  const facts: AiFact[] = [
    // Live assumptions (Params).
    { label: 'Downtime cost', value: String(p.downtimeNprHr), unit: 'NPR/hr', ref: 'Data!T6' },
    { label: 'Electricity tariff', value: String(p.tariffNprKwh), unit: 'NPR/kWh', ref: 'Data!T7' },
    { label: 'Units per hour', value: String(p.unitsPerHr), unit: 'units/hr', ref: 'Data!T8' },
    { label: 'Unit margin', value: String(p.unitMarginNpr), unit: 'NPR/unit', ref: 'Data!T9' },

    // Plant roll-up.
    { label: L.plantBurn, value: String(totalBurn), unit: 'NPR/hr', ref: 'Data!T17' },
    { label: L.activeLines, value: String(active.length), unit: 'lines', ref: 'Data!T11' },
    { label: L.peakRisk, value: String(peakRisk), unit: '%', ref: 'Data!T18' },
    { label: L.totalKw, value: String(totalKw), unit: 'kW', ref: 'Data!T19' },

    // Formula constants / annualisation basis (part of the deterministic model).
    { label: 'Risk formula weights', value: '0.4 load, 0.3 thermal, 0.3 scrap (100 scale)', ref: worst ? `Data!I${rowOf.get(worst.id)}` : 'Data!I6' },
    { label: 'Burn formula', value: 'energy + scrapLoss + riskCost', ref: worst ? `Data!L${rowOf.get(worst.id)}` : 'Data!L6' },
    { label: 'Operating hours', value: '48 h/week × 52 weeks = 2496 h/year', unit: 'h/yr' },
  ];

  // Focus machine (worst offender unless a valid assetId was supplied).
  if (focused) {
    facts.push(
      { label: L.worstName, value: focused.name, ref: `Data!B${rowOf.get(focused.id)}` },
      { label: L.worstZone, value: focused.zone, ref: `Data!C${rowOf.get(focused.id)}` },
      { label: L.worstBurn, value: String(focused.burn), unit: 'NPR/hr', ref: `Data!L${rowOf.get(focused.id)}` },
      { label: L.worstRisk, value: String(focused.risk), unit: '%', ref: `Data!I${rowOf.get(focused.id)}` },
      { label: L.worstLoad, value: String(focused.load), unit: '%', ref: `Data!D${rowOf.get(focused.id)}` },
      { label: L.worstTemp, value: String(focused.temp), unit: '°C', ref: `Data!E${rowOf.get(focused.id)}` },
      { label: L.worstScrap, value: String(focused.scrap), unit: '%', ref: `Data!F${rowOf.get(focused.id)}` },
      { label: L.worstKw, value: String(focused.kw), unit: 'kW', ref: `Data!G${rowOf.get(focused.id)}` },
      { label: L.energy, value: String(focused.energy), unit: 'NPR/hr', ref: `Data!N${rowOf.get(focused.id)}` },
      { label: L.scrapLoss, value: String(focused.scrapLoss), unit: 'NPR/hr', ref: `Data!O${rowOf.get(focused.id)}` },
      { label: L.riskCost, value: String(focused.riskCost), unit: 'NPR/hr', ref: `Data!P${rowOf.get(focused.id)}` },
    );
  }

  // Diagnostic composition of the plant bottleneck.
  if (brief) {
    const wr = worst ? `Data!I${rowOf.get(worst.id)}` : 'Data!I6';
    facts.push(
      { label: L.leadDriver, value: brief.driver },
      { label: L.loadShare, value: String(brief.loadSharePct), unit: '%', ref: wr },
      { label: L.tempShare, value: String(brief.tempSharePct), unit: '%', ref: wr },
      { label: L.scrapShare, value: String(brief.scrapSharePct), unit: '%', ref: wr },
      { label: 'Projected hourly saving', value: String(brief.projectedHrSavings), unit: 'NPR/hr' },
      { label: 'Projected annual saving', value: String(brief.projectedYearSavings), unit: 'NPR/yr', ref: 'Data!T17' },
    );
  }

  // One compact fact per active line: name + all per-machine metrics + ref.
  for (const a of [...active].sort((x, y) => y.burn - x.burn || x.id - y.id)) {
    facts.push({
      label: `Line ${a.id} ${a.name}`,
      value: `burn ${a.burn} NPR/hr, risk ${a.risk}%, load ${a.load}%, temp ${a.temp}°C, scrap ${a.scrap}%, ${a.kw} kW`,
      ref: `Data!L${rowOf.get(a.id)}`,
    });
  }

  // Cap to the guard-compatible shape (<= 40 facts).
  return guardFacts(facts);
}

/**
 * Pure, locally-built explanation used whenever the AI answer is rejected.
 * Reads only the facts, is at most three sentences, and cites 1-2 real refs.
 */
export function deterministicExplain(facts: AiFact[]): string {
  const get = (label: string): string | number | undefined => facts.find((f) => f.label === label)?.value;
  const refFor = (label: string): string | undefined => {
    const f = facts.find((x) => x.label === label);
    return f && isCellRef(f.ref) ? f.ref : undefined;
  };

  const name = get(L.worstName) || 'The worst line';
  const burn = formatValue(get(L.worstBurn));
  const risk = formatValue(get(L.worstRisk));
  const load = formatValue(get(L.loadShare));
  const driver = get(L.leadDriver);
  const energy = formatValue(get(L.energy));
  const scrap = formatValue(get(L.scrapLoss));

  const refA = refFor(L.worstBurn) ?? refFor(L.plantBurn);
  const refB = refFor(L.plantBurn) ?? refFor(L.worstRisk);
  const refs = dedupe([refA, refB].filter(isCellRef)).slice(0, 2);
  const tail = refs.length ? ` [${refs.join(', ')}]` : '';

  let text = `${name} burns NPR ${burn}/hr at ${risk}% risk.`;
  if (load) {
    text += ` ${driver ? `${driver} leads` : 'Load leads'} — load contributes ${load}% of that risk, and burn = energy (NPR ${energy}/hr) + scrap loss (NPR ${scrap}/hr) + risk cost.`;
  } else {
    text += ' Burn = energy + scrap loss + risk cost.';
  }
  // Three sentences by construction; the trailing refs stay attached.
  text += ` Annualised over 2,496 h/yr${tail}.`;
  return clampText(text, 1200);
}

/**
 * Ask the optional AI layer to rephrase the grounded facts. Every returned
 * number is checked against the facts (plus documented constants); refs are
 * filtered to real workbook cells; anything suspicious falls back to a
 * deterministic answer. This function never throws.
 */
export async function aiExplainCost(
  cart: Cartridge,
  question: string,
  opts: { assetId?: number; stress?: number } = {},
): Promise<AiExplainResult> {
  const facts = buildCostFacts(cart, opts.assetId);
  const allowedRefs = new Set(facts.map((f) => f.ref).filter(isCellRef));
  const fallbackRefs = dedupe(facts.map((f) => f.ref).filter(isCellRef)).slice(0, 8);
  const fallback = (error: string): AiExplainResult => ({
    answer: deterministicExplain(facts),
    refs: fallbackRefs,
    aiUsed: false,
    error,
  });

  let envelope: Awaited<ReturnType<typeof aiRequest<{ answer?: string; refs?: string[] }>>>;
  try {
    envelope = await aiRequest<{ answer?: string; refs?: string[] }>('explain', {
      question: clampText(question, 400),
      facts,
      factsOnly: true,
    });
  } catch (e) {
    return fallback(`AI layer unavailable: ${errorText(e)}`);
  }

  if (!envelope?.ok || envelope.fallback || !envelope.data) {
    return fallback(`AI layer unavailable: ${envelope?.error || 'no data'}`);
  }
  const data = envelope.data;
  const answer = clampText(typeof data.answer === 'string' ? data.answer : '', 1200);
  if (answer.trim().length < 30) {
    return fallback('AI answer missing or too short');
  }

  // Vague, number-free prose cannot be grounded — reject it.
  const citedNumbers = numbersIn(stripRefs(answer));
  if (citedNumbers.length === 0) {
    return fallback('AI answer contained no figures to verify');
  }

  // Hallucination guard: every number must be in the facts or a known constant.
  const allowed = buildAllowedNumbers(facts);
  const ungrounded = citedNumbers.find(
    (token) => !allowed.has(token) && !allowed.has(normalizeNumber(token)),
  );
  if (ungrounded) {
    return fallback(`AI answer introduced an ungrounded number (${ungrounded})`);
  }

  // A model must cite at least one machine-specific figure, not just formula constants
  // (which also appear in the fact list as formula notes).
  const factNumbers = new Set<string>();
  for (const f of facts) {
    for (const token of numbersIn(String(f.value))) {
      if ((ALLOWED_CONSTANTS as readonly string[]).includes(token)) continue;
      factNumbers.add(token);
      factNumbers.add(normalizeNumber(token));
    }
  }
  const hasFactFigure = citedNumbers.some(
    (t) => factNumbers.has(t) || factNumbers.has(normalizeNumber(t)),
  );
  if (!hasFactFigure) {
    return fallback('AI answer contained no machine-specific figure');
  }

  // Refs: whitelist only cells present in facts; never echo arbitrary strings.
  const refs = dedupe(
    (Array.isArray(data.refs) ? data.refs : []).filter(
      (r): r is string => typeof r === 'string' && allowedRefs.has(r),
    ),
  ).slice(0, 8);

  // Never echo a fabricated cell reference in prose (the refs array is whitelisted above).
  const safeAnswer = answer.replace(/(?:Data|Dashboard)!\$?[A-Z]{1,3}\(?\$?\d+/g, (m) =>
    allowedRefs.has(m) ? m : '',
  );
  return { answer: safeAnswer, refs, aiUsed: true };
}

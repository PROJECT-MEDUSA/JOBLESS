// Optional AI layer — grounded one-page shift brief.
// Deterministic numbers always lead; the LLM may only add prose that cites
// figures already present in the model. Never throws.

import { aiRequest } from './client';
import { clampText, type AiFact } from './types';
import { metricsOf, type Cartridge } from '../types';
import { ANNUAL_HOURS, ANNUAL_HOURS_NOTE, FIELD_SAMPLE_NOTE } from '../sources';
import { computeDiagnosticBrief, rankInterventions } from '../ui/shift-lab';
import { auditText } from '../audit';

export interface AiReportResult {
  markdown: string;
  title: string;
  aiUsed: boolean;
  error?: string;
}

const METHOD = 'Deterministic cost model, formulas in Data!I:L; no LLM used for numbers.';
const AI_HEADING = 'AI commentary (grounded in the figures above):';
const MAX_FACTS = 40;
const NARRATIVE_MIN = 80;
const NARRATIVE_MAX = 1400;

const fmt = (n: number): string => Math.round(n).toLocaleString('en-US');
const fmt1 = (n: number): string => (Math.round(n * 10) / 10).toFixed(1);
const fmtNum = (n: number): string =>
  Number.isFinite(n) ? (Number.isInteger(n) ? fmt(n) : String(Math.round(n * 100) / 100)) : '0';

interface BriefModel {
  title: string;
  date: string;
  bullets: string[];
  facts: AiFact[];
}

/** Numeric tokens, comma-normalised so "2,496" and "2496" compare equal. */
function numericTokens(text: string): string[] {
  const out: string[] = [];
  const re = /\d[\d,]*(?:\.\d+)?/g;
  let m: RegExpExecArray | null;
  while ((m = re.exec(text)) !== null) out.push(m[0].replace(/,/g, ''));
  return out;
}

const URL_RE = /https?:\/\/[^\s<>"')]+/g;
function urls(text: string): string[] {
  return (text.match(URL_RE) ?? []).map((u) => u.replace(/[.,;:!?)\]}'"]+$/, ''));
}

/** Build the single deterministic model shared by both the brief and the AI facts. */
function buildModel(cart: Cartridge): BriefModel {
  const title = clampText(cart.title, 80) || 'Shift brief';
  const date = new Date().toISOString().slice(0, 10);
  const p = cart.params;

  const plantBurn = cart.assets.reduce((sum, a) => sum + metricsOf(a, p).burn, 0);
  const db = computeDiagnosticBrief(cart);
  const roi = rankInterventions(cart).slice(0, 3);

  const bullets: string[] = [
    `Plant burn today: NPR ${fmt(plantBurn)}/hr (NPR ${fmt(plantBurn * ANNUAL_HOURS)}/yr at ${fmt(ANNUAL_HOURS)} h/yr).`,
  ];
  if (db) {
    bullets.push(
      `Worst line: ${db.assetName} (${clampText(db.zone, 40)}) — NPR ${fmt(db.burnHr)}/hr at ${fmt1(db.risk)}% risk; ${db.driver.toLowerCase()} driver.`,
    );
  } else {
    bullets.push('Worst line: no active machines to diagnose.');
  }
  if (roi.length) {
    bullets.push(
      `Top 3 interventions by annual saving: ${roi
        .map((r, i) => `#${i + 1} ${clampText(r.name, 48)} — NPR ${fmt(r.savedYear)}/yr`)
        .join('; ')}.`,
    );
  } else {
    bullets.push('Top 3 interventions: none actionable inside the safe operating band.');
  }
  bullets.push(
    `Operating assumptions: downtime NPR ${fmtNum(p.downtimeNprHr)}/hr · tariff NPR ${fmtNum(p.tariffNprKwh)}/kWh · output ${fmtNum(p.unitsPerHr)} units/hr · margin NPR ${fmtNum(p.unitMarginNpr)}/unit · annualised ${fmt(ANNUAL_HOURS)} h/yr (${ANNUAL_HOURS_NOTE}).`,
  );
  const note = clampText(FIELD_SAMPLE_NOTE, 400);
  if (note) bullets.push(`Sources: ${note}`);

  const facts: AiFact[] = [
    { label: 'Cart title', value: title },
    { label: 'Date', value: date },
    { label: 'Plant burn', value: plantBurn, unit: 'NPR/hr', ref: 'Data!L' },
    { label: 'Plant burn annual', value: plantBurn * ANNUAL_HOURS, unit: 'NPR/yr', ref: ANNUAL_HOURS_NOTE },
  ];
  if (db) {
    facts.push(
      { label: 'Worst line', value: `${db.assetName} (${db.zone})` },
      { label: 'Worst line burn', value: db.burnHr, unit: 'NPR/hr', ref: 'Data!L' },
      { label: 'Worst line risk', value: db.risk, unit: '%', ref: 'Data!I' },
    );
  }
  for (const r of roi) {
    facts.push({ label: `ROI #${r.rank} ${r.name}`, value: r.savedYear, unit: 'NPR/yr', ref: r.action });
  }
  facts.push(
    { label: 'Downtime cost', value: p.downtimeNprHr, unit: 'NPR/hr', ref: 'Data!T6' },
    { label: 'Electricity tariff', value: p.tariffNprKwh, unit: 'NPR/kWh', ref: 'Data!T7' },
    { label: 'Line output', value: p.unitsPerHr, unit: 'units/hr', ref: 'Data!T8' },
    { label: 'Unit margin', value: p.unitMarginNpr, unit: 'NPR/unit', ref: 'Data!T9' },
    { label: 'Operating hours per year', value: ANNUAL_HOURS, unit: 'h/yr', ref: ANNUAL_HOURS_NOTE },
  );
  if (note) facts.push({ label: 'Sources note', value: note });

  return { title, date, bullets, facts: facts.slice(0, MAX_FACTS) };
}

function factText(facts: AiFact[]): string {
  return facts.map((f) => `${f.label} ${String(f.value)} ${f.unit ?? ''} ${f.ref ?? ''}`).join(' ');
}

/** Reject prose that introduces a figure or URL absent from the deterministic facts. */
function isGrounded(narrative: string, model: BriefModel): boolean {
  const allowed = new Set<string>(['100', '2496', '48', '52']);
  for (const t of numericTokens(factText(model.facts))) allowed.add(t);
  for (const part of model.date.split('-')) for (const t of numericTokens(part)) allowed.add(t);
  allowed.add(model.date.replace(/-/g, ''));
  for (const t of numericTokens(narrative)) if (!allowed.has(t)) return false;

  const allowedUrls = new Set(urls(factText(model.facts)));
  for (const u of urls(narrative)) if (!allowedUrls.has(u)) return false;
  return true;
}

function assemble(model: BriefModel, narrative: string | null, includeAudit: boolean): string {
  const parts: string[] = [
    `# Shift brief — ${model.title}`,
    '',
    model.date,
    '',
    ...model.bullets.map((b) => `- ${b}`),
    '',
  ];
  if (narrative) parts.push(AI_HEADING, '', narrative, '');
  parts.push(`Method: ${METHOD}`);
  if (includeAudit) {
    parts.push('', '## Audit trail', '');
    let trail = '';
    try {
      trail = clampText(auditText(), 4000);
    } catch {
      trail = '';
    }
    parts.push(trail || '(no audit events recorded)');
  }
  return `${parts.join('\n').trim()}\n`;
}

export function deterministicBrief(
  cart: Cartridge,
  opts: { includeAudit?: boolean } = {},
): AiReportResult {
  try {
    const model = buildModel(cart);
    return { markdown: assemble(model, null, !!opts.includeAudit), title: model.title, aiUsed: false };
  } catch {
    const title = clampText(cart?.title, 80) || 'Shift brief';
    return {
      markdown: `# Shift brief — ${title}\n\nMethod: ${METHOD}\n`,
      title,
      aiUsed: false,
      error: 'Brief generation failed; showing minimal fallback.',
    };
  }
}

export async function aiPlantBrief(
  cart: Cartridge,
  opts: { includeAudit?: boolean } = {},
): Promise<AiReportResult> {
  let model: BriefModel;
  try {
    model = buildModel(cart);
  } catch {
    return deterministicBrief(cart, opts);
  }

  try {
    const envelope = await aiRequest<{ narrative?: string }>('report', {
      facts: model.facts,
      title: cart.title,
      factsOnly: true,
    });
    const raw = envelope?.ok && !envelope.fallback ? envelope.data?.narrative : undefined;
    if (typeof raw === 'string') {
      const narrative = clampText(raw, NARRATIVE_MAX);
      if (
        narrative.length >= NARRATIVE_MIN &&
        narrative.length <= NARRATIVE_MAX &&
        isGrounded(narrative, model)
      ) {
        return { markdown: assemble(model, narrative, !!opts.includeAudit), title: model.title, aiUsed: true };
      }
      return {
        ...deterministicBrief(cart, opts),
        error: 'AI narrative rejected by grounding guard (unsupported figure or URL); deterministic brief shown.',
      };
    }
    return {
      ...deterministicBrief(cart, opts),
      error: envelope?.error ?? 'AI returned no narrative; deterministic brief shown.',
    };
  } catch (err) {
    return {
      ...deterministicBrief(cart, opts),
      error: err instanceof Error ? err.message : 'AI request failed; deterministic brief shown.',
    };
  }
}

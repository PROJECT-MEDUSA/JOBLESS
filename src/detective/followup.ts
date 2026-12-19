/**
 * Shift Loss Detective — return-loop follow-up.
 *
 * recurrenceVerdict re-applies the CLAIM RULE to the rolling median of prior
 * confirmed shifts (same sku/line/dataset/shiftName, flagged shift excluded):
 *   n >= 3 priors AND >= 1 crossing
 *     reject:  delta >= +1.0 pp AND current >= 1.5x baseline rate
 *     downtime: delta >= +15 min
 *     output:  shortfall <= -5%
 *   plus materiality when cost inputs are complete:
 *     extra cost >= NPR 1,000 OR >= 10% of baseline loss.
 *
 * nextShiftCard renders ONE safe, observation-only next-shift check in
 * English + Nepali. It never instructs a settings change or maintenance, and
 * any figures it shows must come from the deterministic engine.
 */
import { THRESHOLDS, computeCosts, fmtNum, fmtSigned } from './engine';
import type { CostInputs, ShiftSnapshot, SnapshotMachine } from './types';
import {
  entryMatchesKey,
  isBaselineEligible,
  medianOfEntries,
  ROLLING_WINDOW,
  type HistoryDataset,
  type HistoryEntry,
  type HistoryKey,
  type HistoryMeta,
} from './history';
/** Local guard (kept here so the return-loop module has no dependency on the not-yet-built agent orchestrator). */
function containsMaintenanceImperative(text: string): boolean {
  return /\b(?:change|adjust|increase|decrease|repair|replace|reset|set|turn|switch|tighten|loosen|clean|calibrate|lubricate)\s+(?:the\s+|a\s+)?(?:machine|setting|load|temperature|temp|pressure|valve|speed|heater|motor|belt|bearing|filter|nozzle|pump|fan|sensor|gauge|part|component|control|panel|fuse|wire|seal|blade)\b/i.test(
    text,
  );
}

export const CLAIM_RULE = {
  minPriors: 3,
  rejectMultiple: 1.5,
  materialityNpr: 1000,
  materialityPct: 10,
} as const;

export type RecurrenceVerdict =
  | 'Recurred'
  | 'Improved'
  | 'Not enough data'
  | 'metric recheck — cost unknown'
  | 'Crossed — below materiality';

export interface MetricCrossing {
  machine: string;
  metric: 'reject_rate' | 'downtime' | 'output';
  current: number;
  baseline: number;
  delta: number;
}

export interface RecurrenceResult {
  verdict: RecurrenceVerdict;
  reasons: string[];
  crossings: MetricCrossing[];
  priorCount: number;
  baseline: ShiftSnapshot | null;
  currentCostNpr: number | null;
  baselineCostNpr: number | null;
  extraCostNpr: number | null;
  /** null when cost inputs are incomplete (materiality cannot be judged). */
  material: boolean | null;
}

/** The flagged shift under review (may or may not already be in the ledger). */
export interface FlaggedShift {
  id?: string;
  snapshot: ShiftSnapshot;
  meta: HistoryMeta;
}

function normName(s: string): string {
  return s
    .toLowerCase()
    .replace(/[^\p{L}\p{N}]+/gu, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

const r2 = (v: number): number => Math.round(v * 100) / 100;

function isSameShift(e: HistoryEntry, current: FlaggedShift): boolean {
  if (current.id && e.id === current.id) return true;
  return (
    !!current.meta.date &&
    !!current.meta.approvedAt &&
    e.meta.date === current.meta.date &&
    e.meta.approvedAt === current.meta.approvedAt &&
    e.meta.shiftName === current.meta.shiftName
  );
}

function isUsableEntry(e: unknown): e is HistoryEntry {
  if (!e || typeof e !== 'object') return false;
  const cand = e as { meta?: unknown; snapshot?: unknown };
  if (!cand.meta || typeof cand.meta !== 'object') return false;
  if (!cand.snapshot || typeof cand.snapshot !== 'object') return false;
  const snap = cand.snapshot as { machines?: unknown; shiftLengthMin?: unknown };
  if (!Array.isArray(snap.machines)) return false;
  if (snap.shiftLengthMin !== null && typeof snap.shiftLengthMin !== 'number') return false;
  const numOrNull = (v: unknown): boolean =>
    v === null || (typeof v === 'number' && Number.isFinite(v));
  return snap.machines.every((m) => {
    if (!m || typeof m !== 'object') return false;
    const row = m as Record<string, unknown>;
    return (
      typeof row.machine === 'string' &&
      numOrNull(row.runtimeMin) &&
      numOrNull(row.outputUnits) &&
      numOrNull(row.rejectedUnits) &&
      numOrNull(row.energyKwh)
    );
  });
}

function usableMachines(snap: unknown): SnapshotMachine[] {
  if (!snap || typeof snap !== 'object') return [];
  const machines = (snap as { machines?: unknown }).machines;
  if (!Array.isArray(machines)) return [];
  return machines.filter(
    (m): m is SnapshotMachine =>
      !!m && typeof m === 'object' && typeof (m as { machine?: unknown }).machine === 'string',
  );
}

/**
 * Pure CLAIM RULE recheck. `priorConfirmed` are ledger entries; only those
 * matching the flagged shift's key (and baseline-eligible) count, and the
 * flagged shift itself is excluded. Never throws.
 */
export function recurrenceVerdict(
  current: FlaggedShift,
  priorConfirmed: HistoryEntry[],
  inputs: CostInputs,
): RecurrenceResult {
  const rawCurrent: Partial<FlaggedShift> = current && typeof current === 'object' ? current : {};
  const curMeta: Partial<HistoryMeta> =
    rawCurrent.meta && typeof rawCurrent.meta === 'object' ? rawCurrent.meta : {};
  const curSnapshot: ShiftSnapshot =
    rawCurrent.snapshot && typeof rawCurrent.snapshot === 'object'
      ? rawCurrent.snapshot
      : { label: 'Invalid shift', origin: 'manual', shiftLengthMin: null, machines: [] };
  const strOf = (v: unknown): string => (typeof v === 'string' ? v : '');
  const keyDataset: HistoryDataset =
    curMeta.dataset === 'plant-a' || curMeta.dataset === 'user-upload' || curMeta.dataset === 'synthetic-demo'
      ? curMeta.dataset
      : 'synthetic-demo';
  const safeCurrent: FlaggedShift = {
    ...(typeof rawCurrent.id === 'string' ? { id: rawCurrent.id } : {}),
    snapshot: curSnapshot,
    meta: {
      sku: strOf(curMeta.sku),
      line: strOf(curMeta.line),
      dataset: keyDataset,
      shiftName: strOf(curMeta.shiftName),
      date: strOf(curMeta.date),
      approvedAt: strOf(curMeta.approvedAt),
      ...(curMeta.consent === true ? { consent: true } : {}),
    },
  };
  const key: HistoryKey = {
    sku: safeCurrent.meta.sku,
    line: safeCurrent.meta.line,
    dataset: safeCurrent.meta.dataset,
    shiftName: safeCurrent.meta.shiftName,
  };
  const priorList = Array.isArray(priorConfirmed) ? priorConfirmed : [];
  const priors = priorList.filter(
    (e) =>
      isUsableEntry(e) &&
      entryMatchesKey(e, key) &&
      isBaselineEligible(e.meta) &&
      !isSameShift(e, safeCurrent),
  );

  const base: RecurrenceResult = {
    verdict: 'Not enough data',
    reasons: [],
    crossings: [],
    priorCount: priors.length,
    baseline: null,
    currentCostNpr: null,
    baselineCostNpr: null,
    extraCostNpr: null,
    material: null,
  };

  if (priors.length < CLAIM_RULE.minPriors) {
    base.reasons.push(
      `Only ${priors.length} prior confirmed shift${priors.length === 1 ? '' : 's'} match ${key.shiftName || 'this shift'} (${key.dataset}) — at least ${CLAIM_RULE.minPriors} are needed for a claim.`,
    );
    return base;
  }

  const baseline = medianOfEntries(priors.slice(-ROLLING_WINDOW));
  if (!baseline) {
    base.reasons.push('Prior shifts could not be summarised into a baseline.');
    return base;
  }
  base.baseline = baseline;

  const rawInputs: Partial<CostInputs> = inputs && typeof inputs === 'object' ? inputs : {};
  const curShiftLen =
    typeof curSnapshot.shiftLengthMin === 'number' && Number.isFinite(curSnapshot.shiftLengthMin)
      ? curSnapshot.shiftLengthMin
      : null;
  const effInputs: CostInputs = {
    tariffNprKwh: rawInputs.tariffNprKwh ?? null,
    unitMarginNpr: rawInputs.unitMarginNpr ?? null,
    downtimeNprHr: rawInputs.downtimeNprHr ?? null,
    shiftLengthMin: rawInputs.shiftLengthMin ?? curShiftLen ?? baseline.shiftLengthMin,
  };
  const cur = computeCosts(usableMachines(curSnapshot), effInputs);
  const prev = computeCosts(baseline.machines, effInputs);
  base.currentCostNpr = cur.totalLossNpr;
  base.baselineCostNpr = prev.totalLossNpr;

  let comparable = false;
  const crossings: MetricCrossing[] = [];
  for (const m of cur.machines) {
    const b = prev.machines.find((x) => normName(x.machine) === normName(m.machine));
    if (!b) continue;

    if (m.rejectRatePct !== null && b.rejectRatePct !== null) {
      comparable = true;
      const delta = r2(m.rejectRatePct - b.rejectRatePct);
      if (
        delta >= THRESHOLDS.rejectDeltaPp &&
        b.rejectRatePct > 0 &&
        m.rejectRatePct >= CLAIM_RULE.rejectMultiple * b.rejectRatePct
      ) {
        crossings.push({ machine: m.machine, metric: 'reject_rate', current: m.rejectRatePct, baseline: b.rejectRatePct, delta });
      }
    }
    if (m.downtimeMin !== null && b.downtimeMin !== null) {
      comparable = true;
      const delta = r2(m.downtimeMin - b.downtimeMin);
      if (delta >= THRESHOLDS.downtimeDeltaMin) {
        crossings.push({ machine: m.machine, metric: 'downtime', current: m.downtimeMin, baseline: b.downtimeMin, delta });
      }
    }
    if (m.outputUnits !== null && b.outputUnits !== null && b.outputUnits > 0) {
      comparable = true;
      const pct = r2(((m.outputUnits - b.outputUnits) / b.outputUnits) * 100);
      if (pct <= -THRESHOLDS.outputShortfallPct) {
        crossings.push({ machine: m.machine, metric: 'output', current: m.outputUnits, baseline: b.outputUnits, delta: pct });
      }
    }
  }
  base.crossings = crossings;

  if (!comparable) {
    base.reasons.push('No machine had both current and baseline values to compare — missing fields.');
    return base;
  }
  if (!crossings.length) {
    base.verdict = 'Improved';
    base.reasons.push('No metric crossed the claim thresholds against the rolling median of prior confirmed shifts.');
    return base;
  }

  const crossingText = crossings
    .map((c) =>
      c.metric === 'reject_rate'
        ? `${c.machine} reject rate ${fmtNum(c.current)}% vs ${fmtNum(c.baseline)}% (${fmtSigned(c.delta)} pp, >= ${CLAIM_RULE.rejectMultiple}x baseline)`
        : c.metric === 'downtime'
          ? `${c.machine} downtime ${fmtNum(c.current)} min vs ${fmtNum(c.baseline)} min (${fmtSigned(c.delta)} min)`
          : `${c.machine} output ${fmtNum(c.current)} vs ${fmtNum(c.baseline)} (${fmtSigned(c.delta)}%)`,
    )
    .join('; ');

  const complete = cur.complete && prev.complete;
  if (!complete) {
    base.verdict = 'metric recheck — cost unknown';
    const missing = Array.from(new Set([...cur.missingInputs, ...prev.missingInputs]));
    base.reasons.push(`Crossing: ${crossingText}.`);
    base.reasons.push(
      `Cost inputs are incomplete${missing.length ? ` (missing: ${missing.join(', ')})` : ''} — recheck the metric; the rupee impact is unknown.`,
    );
    return base;
  }

  const extra =
    cur.totalLossNpr !== null && prev.totalLossNpr !== null
      ? r2(cur.totalLossNpr - prev.totalLossNpr)
      : null;
  base.extraCostNpr = extra;
  const material =
    extra !== null &&
    (extra >= CLAIM_RULE.materialityNpr ||
      (prev.totalLossNpr !== null && prev.totalLossNpr > 0 && extra >= (CLAIM_RULE.materialityPct / 100) * prev.totalLossNpr));
  base.material = material;

  if (material) {
    base.verdict = 'Recurred';
    base.reasons.push(`Crossing: ${crossingText}.`);
    base.reasons.push(
      `Extra loss NPR ${fmtNum(extra)} vs the median baseline meets materiality (>= NPR ${fmtNum(CLAIM_RULE.materialityNpr)} or >= ${CLAIM_RULE.materialityPct}% of baseline).`,
    );
  } else {
    base.verdict = 'Crossed — below materiality';
    base.reasons.push(`Crossing: ${crossingText}.`);
    base.reasons.push(
      `Extra loss NPR ${fmtNum(extra)} is below materiality (< NPR ${fmtNum(CLAIM_RULE.materialityNpr)} and < ${CLAIM_RULE.materialityPct}% of baseline) — not a supported claim.`,
    );
  }
  return base;
}

// ---------------------------------------------------------------------------
// Bilingual next-shift card (print + copy-text)
// ---------------------------------------------------------------------------

export const CARD_SAFETY_EN =
  'Observation only — do not change machine settings or perform maintenance from this card. Supervisor review is required.';
export const CARD_SAFETY_NE =
  'यो केवल अवलोकन हो — यस कार्डका आधारमा मेसिनको सेटिङ नबदल्नुहोस् वा मर्मत नगर्नुहोस्। सुपरभाइजरको समीक्षा आवश्यक छ।';

const VERDICT_NE: Record<RecurrenceVerdict, string> = {
  Recurred: 'दोहोरियो',
  Improved: 'सुधार भयो',
  'Not enough data': 'पर्याप्त तथ्याङ्क छैन',
  'metric recheck — cost unknown': 'मेट्रिक पुनः जाँच — लागत अज्ञात',
  'Crossed — below materiality': 'सीमा नाघ्यो — भौतिकता भन्दा कम',
};

export interface NextShiftCardInput {
  machine: string;
  verdict: RecurrenceVerdict;
  /** How many confirmed shifts the verdict compared against. */
  lastShifts: number;
  /** Optional engine-derived metric summary (numbers must come from the engine). */
  metricLine?: string;
  /** Optional observation-only check override; unsafe overrides are replaced. */
  recheck?: string;
  recheckNe?: string;
}

export interface NextShiftCard {
  en: string[];
  ne: string[];
  machine: string;
  recheck: string;
  lastShifts: number;
}

/** ONE safe next-shift check — observation, never a settings change. */
export function defaultRecheck(machine: string): string {
  return `Observe the first 3 cycles of ${machine} on the next shift, write down exactly what you see, and share the note with the shift supervisor.`;
}

export function defaultRecheckNe(machine: string): string {
  return `अर्को सिफ्टमा ${machine} का पहिलो 3 चक्र अवलोकन गर्नुहोस्, देखेको कुरा ठ्याक्कै लेख्नुहोस्, र सिफ्ट सुपरभाइजरलाई जानकारी दिनुहोस्।`;
}

/**
 * Build the bilingual card. Any recheck override that reads as a maintenance
 * imperative is replaced with the safe default observation.
 */
export function nextShiftCard(input: NextShiftCardInput): NextShiftCard {
  const machine = input.machine.trim() || 'the affected machine';
  const lastShifts = Number.isFinite(input.lastShifts) ? Math.max(0, Math.floor(input.lastShifts)) : 0;
  const unsafe = (s: string | undefined): boolean => !!s && containsMaintenanceImperative(s);
  const recheck =
    input.recheck && input.recheck.trim() && !unsafe(input.recheck)
      ? input.recheck.trim()
      : defaultRecheck(machine);
  const recheckNe =
    input.recheckNe && input.recheckNe.trim() && !unsafe(input.recheckNe)
      ? input.recheckNe.trim()
      : defaultRecheckNe(machine);

  const en = [
    `Next shift check — ${machine}`,
    `Verdict: ${input.verdict} (based on ${lastShifts} confirmed shift${lastShifts === 1 ? '' : 's'})`,
  ];
  const ne = [
    `अर्को सिफ्ट जाँच — ${machine}`,
    `निष्कर्ष: ${VERDICT_NE[input.verdict]} (${lastShifts} पुष्टि गरिएका सिफ्टका आधारमा)`,
  ];
  if (input.metricLine && input.metricLine.trim()) {
    en.push(input.metricLine.trim());
    ne.push(input.metricLine.trim());
  }
  en.push(`One safe check: ${recheck}`, CARD_SAFETY_EN);
  ne.push(`एउटा सुरक्षित जाँच: ${recheckNe}`, CARD_SAFETY_NE);

  return { en, ne, machine, recheck, lastShifts };
}

/** Plain-text rendering for copy-to-clipboard / print (EN block, then NE block). */
export function nextShiftCardText(card: NextShiftCard): string {
  return `${card.en.join('\n')}\n\n${card.ne.join('\n')}`;
}
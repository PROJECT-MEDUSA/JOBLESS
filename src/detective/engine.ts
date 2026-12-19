/**
 * Shift Loss Detective — deterministic engine (no DOM, no AI, no network).
 *
 * Money maths lives here and ONLY here. The AI reader produces a draft; this
 * module turns supervisor-approved values into costs using formulas that are
 * printed back to the user line by line. Missing inputs stay `null` ("unknown")
 * and are never estimated.
 */
import type {
  AnomalyResult,
  CostBreakdown,
  CostInputs,
  CropMap,
  CropRect,
  DetectiveSlipWire,
  DraftSource,
  InvestigationSuggestion,
  MachineCalc,
  MachineFieldKey,
  ShiftDraft,
  ShiftMachineRow,
  ShiftSnapshot,
  SnapshotMachine,
  VisionFieldLike,
} from './types';

export const THRESHOLDS = {
  rejectDeltaPp: 1.0,
  downtimeDeltaMin: 15,
  outputShortfallPct: 5,
} as const;

export const SUGGESTION_SAFETY =
  'Investigation suggestion only — requires supervisor review. Do not change machine settings or perform maintenance based on this output.';

export const UNKNOWN = 'unknown';

const r2 = (v: number): number => Math.round(v * 100) / 100;

/** Thousands-separated number with at most 2 decimals (locale-stable). */
export function fmtNum(v: number | null | undefined): string {
  if (v === null || v === undefined || !Number.isFinite(v)) return UNKNOWN;
  return v.toLocaleString('en-US', { maximumFractionDigits: 2 });
}

export function fmtSigned(v: number | null | undefined): string {
  if (v === null || v === undefined || !Number.isFinite(v)) return UNKNOWN;
  return `${v > 0 ? '+' : v < 0 ? '-' : ''}${fmtNum(Math.abs(v))}`;
}

function normName(s: string): string {
  return s
    .toLowerCase()
    .replace(/[^\p{L}\p{N}]+/gu, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

// ---------------------------------------------------------------------------
// Cost formulas
// ---------------------------------------------------------------------------

/** reject rate % = rejected / (output + rejected) * 100 — null when inputs are unknown/invalid. */
export function rejectRatePct(outputUnits: number | null, rejectedUnits: number | null): number | null {
  if (outputUnits === null || rejectedUnits === null) return null;
  if (!Number.isFinite(outputUnits) || !Number.isFinite(rejectedUnits)) return null;
  if (outputUnits < 0 || rejectedUnits < 0) return null;
  const total = outputUnits + rejectedUnits;
  if (!(total > 0)) return null;
  return r2((rejectedUnits / total) * 100);
}

/** Cost inputs that are still unknown (labels shown to the user). */
export function missingCostInputs(inputs: CostInputs): string[] {
  const out: string[] = [];
  if (inputs.tariffNprKwh === null) out.push('Tariff (NPR/kWh)');
  if (inputs.unitMarginNpr === null) out.push('Unit margin (NPR/unit)');
  if (inputs.downtimeNprHr === null) out.push('Downtime cost (NPR/hr)');
  if (inputs.shiftLengthMin === null) out.push('Shift length (min)');
  return out;
}

export function computeMachineCost(
  m: Pick<SnapshotMachine, 'machine' | 'runtimeMin' | 'outputUnits' | 'rejectedUnits' | 'energyKwh'>,
  inputs: CostInputs,
): MachineCalc {
  const missing: string[] = [];

  const rate = rejectRatePct(m.outputUnits, m.rejectedUnits);
  if (rate === null) missing.push('Output / rejected units');

  let downtimeMin: number | null = null;
  if (inputs.shiftLengthMin === null) {
    missing.push('Shift length (min)');
  } else if (m.runtimeMin === null) {
    missing.push('Runtime (min)');
  } else {
    downtimeMin = Math.max(0, r2(inputs.shiftLengthMin - m.runtimeMin));
  }

  let rejectedLossNpr: number | null = null;
  if (m.rejectedUnits === null) {
    // already flagged through the reject-rate check
  } else if (inputs.unitMarginNpr === null) {
    missing.push('Unit margin (NPR/unit)');
  } else {
    rejectedLossNpr = r2(m.rejectedUnits * inputs.unitMarginNpr);
  }

  let downtimeLossNpr: number | null = null;
  if (downtimeMin !== null) {
    if (inputs.downtimeNprHr === null) missing.push('Downtime cost (NPR/hr)');
    else downtimeLossNpr = r2((downtimeMin / 60) * inputs.downtimeNprHr);
  }

  let energyLossNpr: number | null = null;
  if (m.energyKwh !== null) {
    if (inputs.tariffNprKwh === null) missing.push('Tariff (NPR/kWh)');
    else energyLossNpr = r2(m.energyKwh * inputs.tariffNprKwh);
  }

  const knownTerms = [rejectedLossNpr, downtimeLossNpr, energyLossNpr].filter(
    (v): v is number => v !== null,
  );
  const totalLossNpr = knownTerms.length ? r2(knownTerms.reduce((a, b) => a + b, 0)) : null;
  const complete = rejectedLossNpr !== null && downtimeLossNpr !== null && energyLossNpr !== null;

  return {
    machine: m.machine,
    runtimeMin: m.runtimeMin,
    outputUnits: m.outputUnits,
    rejectedUnits: m.rejectedUnits,
    energyKwh: m.energyKwh,
    rejectRatePct: rate,
    downtimeMin,
    rejectedLossNpr,
    downtimeLossNpr,
    energyLossNpr,
    totalLossNpr,
    missing: Array.from(new Set(missing)),
    complete,
  };
}

export function computeCosts(
  rows: ReadonlyArray<Pick<SnapshotMachine, 'machine' | 'runtimeMin' | 'outputUnits' | 'rejectedUnits' | 'energyKwh'>>,
  inputs: CostInputs,
): CostBreakdown {
  const machines = rows.map((r) => computeMachineCost(r, inputs));
  const totals = machines.map((m) => m.totalLossNpr).filter((v): v is number => v !== null);
  return {
    machines,
    totalLossNpr: totals.length ? r2(totals.reduce((a, b) => a + b, 0)) : null,
    complete: machines.length > 0 && machines.every((m) => m.complete),
    missingInputs: missingCostInputs(inputs),
  };
}

// ---------------------------------------------------------------------------
// Drafts from AI wire / manual entry
// ---------------------------------------------------------------------------

function fieldNum(f: VisionFieldLike | undefined, min: number, max: number): number | null {
  if (!f) return null;
  const v = f.value;
  const n = typeof v === 'number' ? v : typeof v === 'string' && v.trim() !== '' ? Number(v.replace(/,/g, '')) : NaN;
  if (!Number.isFinite(n)) return null;
  if (n < min || n > max) return null;
  return n;
}

function fieldStr(f: VisionFieldLike | undefined): string {
  if (!f || f.value === null || f.value === undefined) return '';
  return String(f.value).trim();
}

function fieldConf(f: VisionFieldLike | undefined): number {
  if (!f || typeof f.confidence !== 'number' || !Number.isFinite(f.confidence)) return 0;
  return Math.max(0, Math.min(1, f.confidence));
}

function fieldQuote(f: VisionFieldLike | undefined): string {
  return f && typeof f.quote === 'string' ? f.quote : '';
}

function guardCrops(raw: CropMap | undefined): CropMap | undefined {
  if (!raw || typeof raw !== 'object') return undefined;
  const out: CropMap = {};
  const keys: MachineFieldKey[] = ['machine', 'runtimeMin', 'outputUnits', 'rejectedUnits', 'energyKwh'];
  for (const k of keys) {
    const c = raw[k] as CropRect | undefined;
    if (!c || typeof c !== 'object') continue;
    const ok = [c.x, c.y, c.w, c.h].every((v) => typeof v === 'number' && Number.isFinite(v) && v >= 0 && v <= 100);
    if (ok) out[k] = { x: c.x, y: c.y, w: c.w, h: c.h };
  }
  return Object.keys(out).length ? out : undefined;
}

export interface DraftMeta {
  source: DraftSource;
  sourceLabel: string;
  imageUrl: string | null;
}

/** Map a guarded `shiftloss` wire response to an editable (unapproved) draft. */
export function draftFromSlip(wire: DetectiveSlipWire, meta: DraftMeta): ShiftDraft {
  const machines: ShiftMachineRow[] = wire.machines.map((mw, i) => {
    const runtimeMin = fieldNum(mw.runtime_min, 0, 1440);
    const outputUnits = fieldNum(mw.output_units, 0, 10_000_000);
    const rejectedUnits = fieldNum(mw.rejected_units, 0, 10_000_000);
    const energyKwh = fieldNum(mw.energy_kwh, 0, 1_000_000);
    return {
      key: `row-${i + 1}`,
      machine: fieldStr(mw.machine) || `Machine ${i + 1}`,
      runtimeMin,
      outputUnits,
      rejectedUnits,
      energyKwh,
      confidence: {
        machine: fieldConf(mw.machine),
        runtimeMin: runtimeMin === null ? 0 : fieldConf(mw.runtime_min),
        outputUnits: outputUnits === null ? 0 : fieldConf(mw.output_units),
        rejectedUnits: rejectedUnits === null ? 0 : fieldConf(mw.rejected_units),
        energyKwh: energyKwh === null ? 0 : fieldConf(mw.energy_kwh),
      },
      quotes: {
        machine: fieldQuote(mw.machine),
        runtimeMin: fieldQuote(mw.runtime_min),
        outputUnits: fieldQuote(mw.output_units),
        rejectedUnits: fieldQuote(mw.rejected_units),
        energyKwh: fieldQuote(mw.energy_kwh),
      },
      crops: guardCrops(mw.crops),
      corrected: [],
    };
  });

  const shiftLen = fieldNum(wire.shift.shift_length_min, 30, 1440);
  const overall = Math.max(0, Math.min(1, Number.isFinite(wire.overall_confidence) ? wire.overall_confidence : 0));

  return {
    source: meta.source,
    sourceLabel: meta.sourceLabel,
    imageUrl: meta.imageUrl,
    date: fieldStr(wire.shift.date),
    shiftName: fieldStr(wire.shift.shift_name),
    supervisor: fieldStr(wire.shift.supervisor),
    shiftLengthMin: shiftLen,
    machines,
    notes: Array.isArray(wire.notes) ? wire.notes.slice(0, 10) : [],
    overallConfidence: overall,
    warnings: Array.isArray(wire.warnings) ? wire.warnings.slice(0, 8) : [],
    approved: false,
    approvedAt: null,
  };
}

/** Blank manual draft (no AI involved) — every field starts unknown until typed. */
export function emptyDraft(machineNames: readonly string[], sourceLabel = 'Entered by hand — no AI extraction'): ShiftDraft {
  const names = machineNames.length ? machineNames : ['Machine 1'];
  const zero: Record<MachineFieldKey, number> = {
    machine: 0,
    runtimeMin: 0,
    outputUnits: 0,
    rejectedUnits: 0,
    energyKwh: 0,
  };
  const empty: Record<MachineFieldKey, string> = {
    machine: '',
    runtimeMin: '',
    outputUnits: '',
    rejectedUnits: '',
    energyKwh: '',
  };
  return {
    source: 'manual',
    sourceLabel,
    imageUrl: null,
    date: '',
    shiftName: '',
    supervisor: '',
    shiftLengthMin: null,
    machines: names.map((name, i) => ({
      key: `manual-${i + 1}`,
      machine: name,
      runtimeMin: null,
      outputUnits: null,
      rejectedUnits: null,
      energyKwh: null,
      confidence: { ...zero },
      quotes: { ...empty },
      corrected: [],
    })),
    notes: [],
    overallConfidence: 0,
    warnings: [],
    approved: false,
    approvedAt: null,
  };
}

/** Freeze an approved draft into a baseline snapshot that can be saved / compared later. */
export function snapshotFromDraft(draft: ShiftDraft, label?: string): ShiftSnapshot {
  return {
    label: label ?? `${draft.shiftName || 'Shift'}${draft.date ? ` · ${draft.date}` : ''}`.trim(),
    origin: 'saved-confirmed',
    shiftLengthMin: draft.shiftLengthMin,
    machines: draft.machines.map((m) => ({
      machine: m.machine,
      runtimeMin: m.runtimeMin,
      outputUnits: m.outputUnits,
      rejectedUnits: m.rejectedUnits,
      energyKwh: m.energyKwh,
    })),
  };
}

// ---------------------------------------------------------------------------
// Anomaly detection — ONE most important supported anomaly
// ---------------------------------------------------------------------------

export interface AnomalyArgs {
  draft: ShiftDraft;
  baseline: ShiftSnapshot | null;
  inputs: CostInputs;
  baselineLabel?: string;
  resolveAssetId?: (machineName: string) => number | null;
}

type MetricKind = 'reject_rate' | 'downtime' | 'output';

interface Candidate {
  metric: MetricKind;
  severity: number;
}

interface Compared {
  m: MachineCalc;
  b: MachineCalc;
  rejectDelta: number | null;
  downtimeDelta: number | null;
  outputDeltaPct: number | null;
  costDeltaNpr: number | null;
  candidates: Candidate[];
  best: Candidate | null;
}

function emptyAnomaly(kind: AnomalyResult['kind'], headline: string, extra: Partial<AnomalyResult> = {}): AnomalyResult {
  return {
    kind,
    machine: null,
    assetId: null,
    headline,
    metricLabel: '',
    unit: '',
    current: null,
    baseline: null,
    delta: null,
    deltaPct: null,
    costDeltaNpr: null,
    costDeltaFormula: null,
    costDeltaUnknownReason: null,
    formulaLines: [],
    source: '',
    evidenceQuote: '',
    confidence: {
      score: 0,
      label: 'low',
      basis: 'No comparison has been run yet.',
    },
    unknowns: [],
    thresholds: { ...THRESHOLDS },
    ...extra,
  };
}

export function detectAnomaly(args: AnomalyArgs): AnomalyResult {
  const { draft, baseline, inputs, baselineLabel, resolveAssetId } = args;

  if (!draft.approved) {
    return emptyAnomaly(
      'needs-approval',
      'Review the extracted values, correct anything misread, then approve them to run the comparison.',
      {
        unknowns: missingCostInputs(inputs),
        source: draft.sourceLabel,
      },
    );
  }
  if (!baseline || !baseline.machines.length) {
    return emptyAnomaly(
      'needs-baseline',
      'No baseline supplied — choose a previous confirmed shift or enter baseline values.',
      { unknowns: missingCostInputs(inputs), source: draft.sourceLabel },
    );
  }

  const effInputs: CostInputs = {
    ...inputs,
    shiftLengthMin: inputs.shiftLengthMin ?? draft.shiftLengthMin ?? baseline.shiftLengthMin,
  };
  const cur = computeCosts(draft.machines, effInputs);
  const base = computeCosts(baseline.machines, effInputs);
  const missingInputs = missingCostInputs(effInputs);
  const unknowns: string[] = [...missingInputs];
  const baseLabel = baselineLabel ?? baseline.label;
  const source = `${draft.sourceLabel} vs ${baseLabel}`;

  const compared: Compared[] = [];
  draft.machines.forEach((row, i) => {
    const m = cur.machines[i];
    const j = baseline.machines.findIndex((bm) => normName(bm.machine) === normName(row.machine));
    if (j < 0) {
      const miss = `No baseline row for ${row.machine}`;
      if (!unknowns.includes(miss)) unknowns.push(miss);
      return;
    }
    const b = base.machines[j];

    const rejectDelta =
      m.rejectRatePct !== null && b.rejectRatePct !== null ? r2(m.rejectRatePct - b.rejectRatePct) : null;
    const downtimeDelta =
      m.downtimeMin !== null && b.downtimeMin !== null ? r2(m.downtimeMin - b.downtimeMin) : null;
    const outputDeltaPct =
      m.outputUnits !== null && b.outputUnits !== null && b.outputUnits > 0
        ? r2(((m.outputUnits - b.outputUnits) / b.outputUnits) * 100)
        : null;
    const costDeltaNpr =
      m.complete && b.complete && m.totalLossNpr !== null && b.totalLossNpr !== null
        ? r2(m.totalLossNpr - b.totalLossNpr)
        : null;

    const candidates: Candidate[] = [];
    if (rejectDelta !== null && rejectDelta >= THRESHOLDS.rejectDeltaPp) {
      candidates.push({ metric: 'reject_rate', severity: rejectDelta / THRESHOLDS.rejectDeltaPp });
    }
    if (downtimeDelta !== null && downtimeDelta >= THRESHOLDS.downtimeDeltaMin) {
      candidates.push({ metric: 'downtime', severity: downtimeDelta / THRESHOLDS.downtimeDeltaMin });
    }
    if (outputDeltaPct !== null && outputDeltaPct <= -THRESHOLDS.outputShortfallPct) {
      candidates.push({ metric: 'output', severity: -outputDeltaPct / THRESHOLDS.outputShortfallPct });
    }
    candidates.sort((a, b2) => b2.severity - a.severity);
    compared.push({
      m,
      b,
      rejectDelta,
      downtimeDelta,
      outputDeltaPct,
      costDeltaNpr,
      candidates,
      best: candidates[0] ?? null,
    });
  });

  const supported = compared.filter((c) => c.best !== null);
  if (!supported.length) {
    const anyComparable = compared.some(
      (c) => c.rejectDelta !== null || c.downtimeDelta !== null || c.outputDeltaPct !== null,
    );
    if (!anyComparable) {
      return emptyAnomaly(
        'insufficient-data',
        'Not enough confirmed values to compare — enter runtime, output and rejected units for at least one machine.',
        {
          source,
          unknowns,
          confidence: {
            score: 0,
            label: 'low',
            basis: 'Heuristic: no machine had both current and baseline values to compare.',
          },
        },
      );
    }
    const basis =
      'Heuristic: no machine crossed the anomaly thresholds against the supplied baseline.';
    return emptyAnomaly('none', 'No supported anomaly against this baseline — keep collecting confirmed shifts.', {
      source,
      unknowns,
      confidence: { score: 0.3, label: 'low', basis },
    });
  }

  // Prefer the anomaly with the largest supported positive cost change; fall back to severity.
  const positiveCost = supported.filter((c) => c.costDeltaNpr !== null && c.costDeltaNpr > 0);
  const pool = positiveCost.length ? positiveCost : supported;
  const winner = pool.reduce((best, c) => {
    if (positiveCost.length) {
      return (c.costDeltaNpr ?? -Infinity) > (best.costDeltaNpr ?? -Infinity) ? c : best;
    }
    return (c.best?.severity ?? 0) > (best.best?.severity ?? 0) ? c : best;
  });

  const { m, b, rejectDelta, downtimeDelta, outputDeltaPct, costDeltaNpr } = winner;
  const metric = winner.best!.metric;
  const row = draft.machines.find((r) => r.key && normName(r.machine) === normName(m.machine));
  const shiftLen = effInputs.shiftLengthMin as number;
  const margin = effInputs.unitMarginNpr;
  const downRate = effInputs.downtimeNprHr;

  let kind: AnomalyResult['kind'];
  let metricLabel: string;
  let unit: string;
  let current: number | null;
  let baseVal: number | null;
  let delta: number | null;
  let deltaPct: number | null;
  let headline: string;
  let formulaLines: string[];
  let evidenceQuote: string;
  let confFields: MachineFieldKey[];

  if (metric === 'reject_rate') {
    kind = 'reject_rate';
    metricLabel = 'Reject rate';
    unit = '%';
    current = m.rejectRatePct;
    baseVal = b.rejectRatePct;
    delta = rejectDelta;
    deltaPct = baseVal !== null && baseVal > 0 && delta !== null ? r2((delta / baseVal) * 100) : null;
    headline = `${m.machine} — reject rate ${fmtNum(current)}% vs ${fmtNum(baseVal)}% baseline (${fmtSigned(delta)} pp)`;
    formulaLines = [
      `Reject rate now = rejected ÷ (output + rejected) = ${fmtNum(m.rejectedUnits)} ÷ (${fmtNum(m.outputUnits)} + ${fmtNum(m.rejectedUnits)}) = ${fmtNum(current)}%`,
      `Reject rate baseline = ${fmtNum(b.rejectedUnits)} ÷ (${fmtNum(b.outputUnits)} + ${fmtNum(b.rejectedUnits)}) = ${fmtNum(baseVal)}%`,
      `Change = ${fmtNum(current)}% - ${fmtNum(baseVal)}% = ${fmtSigned(delta)} percentage points`,
      m.rejectedLossNpr !== null
        ? `Rejected loss now = ${fmtNum(m.rejectedUnits)} rejected × NPR ${fmtNum(margin)} = NPR ${fmtNum(m.rejectedLossNpr)}`
        : `Rejected loss now = unknown (unit margin not supplied)`,
      b.rejectedLossNpr !== null
        ? `Rejected loss baseline = ${fmtNum(b.rejectedUnits)} rejected × NPR ${fmtNum(margin)} = NPR ${fmtNum(b.rejectedLossNpr)}`
        : `Rejected loss baseline = unknown (unit margin not supplied)`,
    ];
    if (m.rejectedLossNpr !== null && b.rejectedLossNpr !== null) {
      formulaLines.push(
        `Rejected-loss change = NPR ${fmtNum(m.rejectedLossNpr)} - NPR ${fmtNum(b.rejectedLossNpr)} = NPR ${fmtSigned(r2(m.rejectedLossNpr - b.rejectedLossNpr))}`,
      );
    }
    evidenceQuote = row?.quotes.rejectedUnits || row?.quotes.machine || '';
    confFields = ['outputUnits', 'rejectedUnits'];
  } else if (metric === 'downtime') {
    kind = 'downtime';
    metricLabel = 'Downtime';
    unit = 'min';
    current = m.downtimeMin;
    baseVal = b.downtimeMin;
    delta = downtimeDelta;
    deltaPct = baseVal !== null && baseVal > 0 && delta !== null ? r2((delta / baseVal) * 100) : null;
    headline = `${m.machine} — downtime ${fmtNum(current)} min vs ${fmtNum(baseVal)} min baseline (${fmtSigned(delta)} min)`;
    formulaLines = [
      `Downtime now = shift length - runtime = ${fmtNum(shiftLen)} - ${fmtNum(m.runtimeMin)} = ${fmtNum(current)} min`,
      `Downtime baseline = ${fmtNum(shiftLen)} - ${fmtNum(b.runtimeMin)} = ${fmtNum(baseVal)} min`,
      `Change = ${fmtNum(current)} - ${fmtNum(baseVal)} = ${fmtSigned(delta)} min`,
      m.downtimeLossNpr !== null
        ? `Downtime cost now = ${fmtNum(current)} min ÷ 60 × NPR ${fmtNum(downRate)}/hr = NPR ${fmtNum(m.downtimeLossNpr)}`
        : `Downtime cost now = unknown (downtime cost per hour not supplied)`,
      b.downtimeLossNpr !== null
        ? `Downtime cost baseline = ${fmtNum(baseVal)} min ÷ 60 × NPR ${fmtNum(downRate)}/hr = NPR ${fmtNum(b.downtimeLossNpr)}`
        : `Downtime cost baseline = unknown (downtime cost per hour not supplied)`,
    ];
    if (m.downtimeLossNpr !== null && b.downtimeLossNpr !== null) {
      formulaLines.push(
        `Downtime-cost change = NPR ${fmtNum(m.downtimeLossNpr)} - NPR ${fmtNum(b.downtimeLossNpr)} = NPR ${fmtSigned(r2(m.downtimeLossNpr - b.downtimeLossNpr))}`,
      );
    }
    evidenceQuote = row?.quotes.runtimeMin || row?.quotes.machine || '';
    confFields = ['runtimeMin'];
  } else {
    kind = 'output';
    metricLabel = 'Output';
    unit = 'units';
    current = m.outputUnits;
    baseVal = b.outputUnits;
    delta = current !== null && baseVal !== null ? r2(current - baseVal) : null;
    deltaPct = outputDeltaPct;
    headline = `${m.machine} — output ${fmtNum(current)} vs ${fmtNum(baseVal)} baseline (${fmtSigned(outputDeltaPct)}%)`;
    formulaLines = [
      `Output change = (${fmtNum(current)} - ${fmtNum(baseVal)}) ÷ ${fmtNum(baseVal)} = ${fmtSigned(outputDeltaPct)}%`,
      `Shortfall = ${fmtNum(baseVal)} - ${fmtNum(current)} = ${fmtNum(delta === null ? null : Math.abs(delta))} units`,
    ];
    evidenceQuote = row?.quotes.outputUnits || row?.quotes.machine || '';
    confFields = ['outputUnits'];
  }

  // Cost change line (only when both machines have every cost term).
  let costDeltaFormula: string | null = null;
  let costDeltaUnknownReason: string | null = null;
  if (costDeltaNpr !== null && m.totalLossNpr !== null && b.totalLossNpr !== null) {
    costDeltaFormula = `Shift loss now NPR ${fmtNum(m.totalLossNpr)} - baseline NPR ${fmtNum(b.totalLossNpr)} = NPR ${fmtSigned(costDeltaNpr)} (rejected + downtime + energy)`;
  } else {
    const missingHere = Array.from(new Set([...m.missing, ...b.missing, ...missingInputs]));
    costDeltaUnknownReason = missingHere.length
      ? `Cost change is unknown — missing: ${missingHere.join(', ')}`
      : 'Cost change is unknown — baseline values are incomplete';
  }

  // Confidence heuristic — explicit about what it is.
  const confs = confFields.map((f) => (row ? row.confidence[f] : 0));
  const minConf = confs.length ? Math.min(...confs) : 0;
  const factor = costDeltaNpr !== null ? 1 : 0.85;
  const score = Math.max(0, Math.min(1, r2(minConf * factor)));
  const label: 'high' | 'medium' | 'low' = score >= 0.8 ? 'high' : score >= 0.5 ? 'medium' : 'low';
  const correctedUsed = row ? confFields.filter((f) => row.corrected.includes(f)) : [];
  const basisParts = [
    `Heuristic from extraction confidence (${Math.round(minConf * 100)}% on the fields used) and completeness (${costDeltaNpr !== null ? 'all cost inputs supplied' : 'some cost inputs unknown'}) — not a statistical probability.`,
  ];
  if (correctedUsed.length) basisParts.push(`Supervisor-corrected fields (${correctedUsed.join(', ')}) are treated as confirmed.`);
  if (draft.approvedAt) basisParts.push(`Values approved by the supervisor at ${draft.approvedAt}.`);

  const assetId = resolveAssetId ? resolveAssetId(m.machine) : null;

  return {
    kind,
    machine: m.machine,
    assetId,
    headline,
    metricLabel,
    unit,
    current,
    baseline: baseVal,
    delta,
    deltaPct,
    costDeltaNpr,
    costDeltaFormula,
    costDeltaUnknownReason,
    formulaLines,
    source,
    evidenceQuote,
    confidence: { score, label, basis: basisParts.join(' ') },
    unknowns,
    thresholds: { ...THRESHOLDS },
  };
}

/** ONE cautious investigation suggestion derived from the anomaly kind. Never a settings change. */
export function suggestionFor(anomaly: AnomalyResult): InvestigationSuggestion {
  const machine = anomaly.machine ?? 'the affected machine';
  let text: string;
  switch (anomaly.kind) {
    case 'reject_rate':
      text = `Ask the shift supervisor to recount the rejected units against the reject bin and watch the next 3 cycles of ${machine} for the same defect, writing down what is seen. Share the count with the plant engineer before any adjustment is considered.`;
      break;
    case 'downtime':
      text = `Ask the supervisor to confirm the stop reason and duration for ${machine} in the shift log, and to note whether the same stop recurs on the next shift. Do not attempt repairs or settings changes on the floor.`;
      break;
    case 'output':
      text = `Ask the supervisor to check the output count for ${machine} against the packing slip and confirm whether the shortfall matches the recorded runtime.`;
      break;
    case 'none':
      text = 'No supported anomaly this shift — keep collecting supervisor-confirmed shifts so the baseline becomes more reliable.';
      break;
    case 'needs-approval':
    case 'needs-baseline':
    case 'insufficient-data':
    default:
      text = 'Approve the extracted values and choose an explicit baseline to run the comparison.';
      break;
  }
  return { text, safety: SUGGESTION_SAFETY };
}

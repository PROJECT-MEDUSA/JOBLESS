// Shift Loss Detective — deterministic calculation, anomaly and suggestion tests.
// No DOM, no network, no AI: the engine is pure.
import { describe, expect, it } from 'vitest';
import {
  SUGGESTION_SAFETY,
  THRESHOLDS,
  computeCosts,
  computeMachineCost,
  detectAnomaly,
  draftFromSlip,
  emptyDraft,
  missingCostInputs,
  rejectRatePct,
  snapshotFromDraft,
  suggestionFor,
} from '../src/detective/engine';
import type {
  CostInputs,
  DetectiveSlipWire,
  ShiftDraft,
  ShiftMachineRow,
  ShiftSnapshot,
} from '../src/detective/types';

const FULL_INPUTS: CostInputs = {
  tariffNprKwh: 8.55,
  unitMarginNpr: 12,
  downtimeNprHr: 900,
  shiftLengthMin: 480,
};

function row(
  machine: string,
  runtimeMin: number | null,
  outputUnits: number | null,
  rejectedUnits: number | null,
  energyKwh: number | null = 100,
  conf = 0.9,
): ShiftMachineRow {
  return {
    key: machine,
    machine,
    runtimeMin,
    outputUnits,
    rejectedUnits,
    energyKwh,
    confidence: { machine: 0.95, runtimeMin: conf, outputUnits: conf, rejectedUnits: conf, energyKwh: conf },
    quotes: { machine, runtimeMin: String(runtimeMin ?? ''), outputUnits: String(outputUnits ?? ''), rejectedUnits: String(rejectedUnits ?? ''), energyKwh: String(energyKwh ?? '') },
    corrected: [],
  };
}

function draftOf(machines: ShiftMachineRow[], approved = true): ShiftDraft {
  return {
    source: 'synthetic-sample',
    sourceLabel: 'Synthetic sample slip — NOT a real factory log',
    imageUrl: null,
    date: '18 Dec 2026',
    shiftName: 'Night',
    supervisor: 'R. Thapa',
    shiftLengthMin: 480,
    machines,
    notes: [],
    overallConfidence: 0.87,
    warnings: [],
    approved,
    approvedAt: approved ? '2026-12-19T10:00:00.000Z' : null,
  };
}

const NIGHT_MACHINES = [
  row('Blow Moulder 1', 428, 4320, 372, 448, 0.62),
  row('Capsule Press', 466, 3560, 58, 242, 0.9),
  row('Preform QC', 474, 4790, 22, 92, 0.9),
  row('Label Line', 470, 4790, 20, 108, 0.9),
];

const BASELINE: ShiftSnapshot = {
  label: 'Morning shift — synthetic baseline (18 Dec 2026)',
  origin: 'synthetic-sample',
  shiftLengthMin: 480,
  machines: [
    { machine: 'Blow Moulder 1', runtimeMin: 470, outputUnits: 4800, rejectedUnits: 96, energyKwh: 412 },
    { machine: 'Capsule Press', runtimeMin: 468, outputUnits: 3600, rejectedUnits: 54, energyKwh: 240 },
    { machine: 'Preform QC', runtimeMin: 475, outputUnits: 4800, rejectedUnits: 24, energyKwh: 90 },
    { machine: 'Label Line', runtimeMin: 472, outputUnits: 4800, rejectedUnits: 19, energyKwh: 110 },
  ],
};

describe('rejectRatePct', () => {
  it('computes rejected / (output + rejected) * 100', () => {
    expect(rejectRatePct(4800, 96)).toBe(1.96);
    expect(rejectRatePct(4320, 372)).toBe(7.93);
    expect(rejectRatePct(90, 10)).toBe(10);
  });

  it('returns null (unknown) when an input is missing or invalid', () => {
    expect(rejectRatePct(null, 10)).toBeNull();
    expect(rejectRatePct(100, null)).toBeNull();
    expect(rejectRatePct(0, 0)).toBeNull();
    expect(rejectRatePct(-5, 10)).toBeNull();
    expect(rejectRatePct(Number.NaN, 10)).toBeNull();
  });
});

describe('computeMachineCost', () => {
  it('computes every term with explicit formulas', () => {
    const c = computeMachineCost(
      { machine: 'Blow Moulder 1', runtimeMin: 428, outputUnits: 4320, rejectedUnits: 372, energyKwh: 448 },
      FULL_INPUTS,
    );
    expect(c.rejectRatePct).toBe(7.93);
    expect(c.downtimeMin).toBe(52);
    expect(c.rejectedLossNpr).toBe(4464);
    expect(c.downtimeLossNpr).toBe(780);
    expect(c.energyLossNpr).toBe(3830.4);
    expect(c.totalLossNpr).toBe(9074.4);
    expect(c.complete).toBe(true);
    expect(c.missing).toEqual([]);
  });

  it('missing tariff -> energy loss is unknown, total is partial and flagged incomplete', () => {
    const c = computeMachineCost(
      { machine: 'Blow Moulder 1', runtimeMin: 428, outputUnits: 4320, rejectedUnits: 372, energyKwh: 448 },
      { ...FULL_INPUTS, tariffNprKwh: null },
    );
    expect(c.energyLossNpr).toBeNull();
    expect(c.totalLossNpr).toBe(5244); // 4464 + 780, energy excluded — not invented
    expect(c.complete).toBe(false);
    expect(c.missing).toContain('Tariff (NPR/kWh)');
  });

  it('missing unit margin -> rejected loss is unknown', () => {
    const c = computeMachineCost(
      { machine: 'Blow Moulder 1', runtimeMin: 428, outputUnits: 4320, rejectedUnits: 372, energyKwh: 448 },
      { ...FULL_INPUTS, unitMarginNpr: null },
    );
    expect(c.rejectedLossNpr).toBeNull();
    expect(c.totalLossNpr).toBe(4610.4); // 780 + 3830.4
    expect(c.complete).toBe(false);
    expect(c.missing).toContain('Unit margin (NPR/unit)');
  });

  it('missing shift length -> downtime is unknown; missing runtime -> downtime unknown too', () => {
    const noShift = computeMachineCost(
      { machine: 'X', runtimeMin: 400, outputUnits: 100, rejectedUnits: 1, energyKwh: 10 },
      { ...FULL_INPUTS, shiftLengthMin: null },
    );
    expect(noShift.downtimeMin).toBeNull();
    expect(noShift.downtimeLossNpr).toBeNull();
    expect(noShift.missing).toContain('Shift length (min)');

    const noRuntime = computeMachineCost(
      { machine: 'X', runtimeMin: null, outputUnits: 100, rejectedUnits: 1, energyKwh: 10 },
      FULL_INPUTS,
    );
    expect(noRuntime.downtimeMin).toBeNull();
    expect(noRuntime.missing).toContain('Runtime (min)');
  });

  it('energy not recorded on the slip is simply excluded (not an error)', () => {
    const c = computeMachineCost(
      { machine: 'X', runtimeMin: 470, outputUnits: 1000, rejectedUnits: 10, energyKwh: null },
      FULL_INPUTS,
    );
    expect(c.energyLossNpr).toBeNull();
    expect(c.totalLossNpr).toBe(270); // 10*12 + 10/60*900
    expect(c.missing).not.toContain('Tariff (NPR/kWh)');
    expect(c.complete).toBe(false);
  });
});

describe('computeCosts', () => {
  it('sums machine totals and reports missing inputs', () => {
    const rows = [
      { machine: 'A', runtimeMin: 470, outputUnits: 1000, rejectedUnits: 10, energyKwh: 100 },
      { machine: 'B', runtimeMin: 460, outputUnits: 1000, rejectedUnits: 20, energyKwh: 50 },
    ];
    const full = computeCosts(rows, FULL_INPUTS);
    // A: 120 + 150 + 855 = 1125 · B: 240 + 300 + 427.5 = 967.5
    expect(full.totalLossNpr).toBe(2092.5);
    expect(full.complete).toBe(true);
    expect(full.missingInputs).toEqual([]);

    const noTariff = computeCosts(rows, { ...FULL_INPUTS, tariffNprKwh: null });
    expect(noTariff.totalLossNpr).toBe(810); // 120 + 150 + 240 + 300; energy terms dropped
    expect(noTariff.complete).toBe(false);
    expect(noTariff.missingInputs).toEqual(['Tariff (NPR/kWh)']);
  });

  it('reports nothing computable as null total, never zero', () => {
    const none = computeCosts(
      [{ machine: 'A', runtimeMin: null, outputUnits: null, rejectedUnits: null, energyKwh: null }],
      { tariffNprKwh: null, unitMarginNpr: null, downtimeNprHr: null, shiftLengthMin: null },
    );
    expect(none.totalLossNpr).toBeNull();
    expect(missingCostInputs({ tariffNprKwh: null, unitMarginNpr: null, downtimeNprHr: null, shiftLengthMin: null })).toEqual([
      'Tariff (NPR/kWh)',
      'Unit margin (NPR/unit)',
      'Downtime cost (NPR/hr)',
      'Shift length (min)',
    ]);
  });
});

describe('draftFromSlip', () => {
  const vf = (value: number | string | null, confidence = 0.9, quote = '') => ({ value, confidence, quote });
  const wire: DetectiveSlipWire = {
    doc_type: 'shift_log',
    language: 'en',
    shift: {
      date: vf('18 Dec 2026', 0.95, '18/12'),
      shift_name: vf('Night', 0.97, 'Night'),
      supervisor: vf('R. Thapa', 0.72, 'R Thapa'),
      shift_length_min: vf(480, 0.9, '480'),
    },
    machines: [
      {
        machine: vf('Blow Moulder 1', 0.96, 'Blow Moulder 1'),
        runtime_min: vf(428, 0.9, '428'),
        output_units: vf(4320, 0.92, '4,320'),
        rejected_units: vf(372, 0.62, '372?'),
        energy_kwh: vf(448, 0.8, '448'),
        crops: {
          rejectedUnits: { x: 64.3, y: 34.7, w: 13.9, h: 8.4 },
          outputUnits: { x: 47.3, y: 34.7, w: 15.4, h: 8.4 },
          machine: { x: 200, y: 10, w: 10, h: 10 }, // out of range -> dropped
        },
      },
      {
        machine: vf('Capsule Press', 0.95, 'Capsule Press'),
        runtime_min: vf(466, 0.9, '466'),
        output_units: vf(3560, 0.9, '3560'),
        rejected_units: vf('', 0.3, ''), // unreadable -> null
        energy_kwh: vf(null, 0, ''),
      },
    ],
    notes: ['valve leak? stop ~52 min'],
    overall_confidence: 0.87,
    warnings: ['Rejected count for Blow Moulder 1 is hard to read — confirm.'],
  };

  it('maps wire fields into an unapproved editable draft', () => {
    const d = draftFromSlip(wire, {
      source: 'synthetic-sample',
      sourceLabel: 'Synthetic sample slip — NOT a real factory log',
      imageUrl: 'samples/detective/night_shift_slip.svg',
    });
    expect(d.approved).toBe(false);
    expect(d.approvedAt).toBeNull();
    expect(d.shiftLengthMin).toBe(480);
    expect(d.supervisor).toBe('R. Thapa');
    expect(d.machines).toHaveLength(2);
    const bm = d.machines[0];
    expect(bm.runtimeMin).toBe(428);
    expect(bm.rejectedUnits).toBe(372);
    expect(bm.confidence.rejectedUnits).toBe(0.62);
    expect(bm.quotes.rejectedUnits).toBe('372?');
    expect(bm.corrected).toEqual([]);
    expect(bm.crops?.rejectedUnits).toEqual({ x: 64.3, y: 34.7, w: 13.9, h: 8.4 });
    expect(bm.crops?.machine).toBeUndefined(); // invalid crop dropped
    const cp = d.machines[1];
    expect(cp.rejectedUnits).toBeNull();
    expect(cp.confidence.rejectedUnits).toBe(0);
    expect(cp.energyKwh).toBeNull();
    expect(d.warnings).toHaveLength(1);
  });

  it('emptyDraft starts with every value unknown', () => {
    const d = emptyDraft(['Blow Moulder 1', 'Label Line']);
    expect(d.source).toBe('manual');
    expect(d.machines).toHaveLength(2);
    expect(d.machines[0].runtimeMin).toBeNull();
    expect(d.approved).toBe(false);
    expect(emptyDraft([]).machines).toHaveLength(1);
  });
});

describe('detectAnomaly', () => {
  it('needs approval before any comparison', () => {
    const a = detectAnomaly({
      draft: draftOf(NIGHT_MACHINES, false),
      baseline: BASELINE,
      inputs: FULL_INPUTS,
    });
    expect(a.kind).toBe('needs-approval');
    expect(a.headline).toMatch(/approve/i);
  });

  it('needs an explicit baseline', () => {
    const a = detectAnomaly({ draft: draftOf(NIGHT_MACHINES), baseline: null, inputs: FULL_INPUTS });
    expect(a.kind).toBe('needs-baseline');
    expect(a.headline).toMatch(/baseline/i);
  });

  it('picks the single most important supported anomaly with formulas and cost change', () => {
    const a = detectAnomaly({
      draft: draftOf(NIGHT_MACHINES),
      baseline: BASELINE,
      inputs: FULL_INPUTS,
      resolveAssetId: (name) => (name === 'Blow Moulder 1' ? 1 : null),
    });
    expect(a.kind).toBe('reject_rate');
    expect(a.machine).toBe('Blow Moulder 1');
    expect(a.assetId).toBe(1);
    expect(a.current).toBe(7.93);
    expect(a.baseline).toBe(1.96);
    expect(a.delta).toBe(5.97);
    expect(a.deltaPct).toBe(304.59);
    expect(a.headline).toContain('Blow Moulder 1');
    expect(a.headline).toContain('+5.97 pp');
    // cost delta: (9074.4) - (1152 + 150 + 3522.6 = 4824.6) = 4249.8
    expect(a.costDeltaNpr).toBe(4249.8);
    expect(a.costDeltaFormula).toContain('9,074.4');
    expect(a.costDeltaFormula).toContain('4,824.6');
    expect(a.costDeltaFormula).toContain('+4,249.8');
    expect(a.formulaLines[0]).toContain('Reject rate now = rejected ÷ (output + rejected) = 372 ÷ (4,320 + 372) = 7.93%');
    expect(a.formulaLines[3]).toContain('372 rejected × NPR 12 = NPR 4,464');
    expect(a.evidenceQuote).toBe('372');
    expect(a.source).toContain('Synthetic sample slip');
    expect(a.source).toContain('Morning shift');
    expect(a.confidence.score).toBe(0.62);
    expect(a.confidence.label).toBe('medium');
    expect(a.confidence.basis).toMatch(/not a statistical probability/i);
    expect(a.unknowns).toEqual([]);
    expect(a.thresholds).toEqual(THRESHOLDS);
  });

  it('missing cost inputs -> anomaly still found, cost change shown as unknown with reasons', () => {
    const a = detectAnomaly({
      draft: draftOf(NIGHT_MACHINES),
      baseline: BASELINE,
      inputs: { tariffNprKwh: null, unitMarginNpr: null, downtimeNprHr: null, shiftLengthMin: 480 },
    });
    expect(a.kind).toBe('reject_rate');
    expect(a.machine).toBe('Blow Moulder 1');
    expect(a.costDeltaNpr).toBeNull();
    expect(a.costDeltaFormula).toBeNull();
    expect(a.costDeltaUnknownReason).toMatch(/unknown/i);
    expect(a.costDeltaUnknownReason).toContain('Tariff (NPR/kWh)');
    expect(a.costDeltaUnknownReason).toContain('Unit margin (NPR/unit)');
    expect(a.costDeltaUnknownReason).toContain('Downtime cost (NPR/hr)');
    expect(a.formulaLines.join(' ')).toContain('unit margin not supplied');
    expect(a.unknowns).toContain('Unit margin (NPR/unit)');
    expect(a.confidence.score).toBe(0.53); // 0.62 * 0.85 completeness factor
  });

  it('supervisor-corrected fields are noted in the confidence basis', () => {
    const machines = NIGHT_MACHINES.map((r) =>
      r.machine === 'Blow Moulder 1' ? { ...r, corrected: ['rejectedUnits' as const] } : r,
    );
    const a = detectAnomaly({ draft: draftOf(machines), baseline: BASELINE, inputs: FULL_INPUTS });
    expect(a.confidence.basis).toContain('Supervisor-corrected fields (rejectedUnits)');
    expect(a.confidence.basis).toContain('approved by the supervisor');
  });

  it('picks the machine with the largest positive cost change when several qualify', () => {
    const baseline: ShiftSnapshot = {
      label: 'b',
      origin: 'manual',
      shiftLengthMin: 480,
      machines: [
        { machine: 'A', runtimeMin: 470, outputUnits: 1000, rejectedUnits: 10, energyKwh: 100 },
        { machine: 'B', runtimeMin: 470, outputUnits: 1000, rejectedUnits: 10, energyKwh: 100 },
      ],
    };
    const machines = [
      row('A', 440, 900, 80, 100), // reject + downtime
      row('B', 470, 1000, 150, 100), // reject only, larger cost
    ];
    const a = detectAnomaly({ draft: draftOf(machines), baseline, inputs: FULL_INPUTS });
    expect(a.kind).toBe('reject_rate');
    expect(a.machine).toBe('B');
  });

  it('returns no supported anomaly when nothing crosses the thresholds', () => {
    const a = detectAnomaly({
      draft: draftOf(NIGHT_MACHINES),
      baseline: BASELINE,
      inputs: FULL_INPUTS,
      baselineLabel: undefined,
    });
    expect(a.kind).toBe('reject_rate'); // sanity: fixture is anomalous
    const quiet: ShiftSnapshot = {
      label: 'quiet',
      origin: 'manual',
      shiftLengthMin: 480,
      machines: [{ machine: 'Blow Moulder 1', runtimeMin: 428, outputUnits: 4320, rejectedUnits: 372, energyKwh: 448 }],
    };
    const b = detectAnomaly({
      draft: draftOf([row('Blow Moulder 1', 428, 4300, 370, 448)]),
      baseline: quiet,
      inputs: FULL_INPUTS,
    });
    expect(b.kind).toBe('none');
    expect(b.machine).toBeNull();
    expect(b.headline).toMatch(/No supported anomaly/i);
  });

  it('detects an output shortfall when output drops >= 5% and nothing else crosses', () => {
    const baseline: ShiftSnapshot = {
      label: 'b',
      origin: 'manual',
      shiftLengthMin: 480,
      machines: [{ machine: 'A', runtimeMin: 470, outputUnits: 1000, rejectedUnits: 10, energyKwh: 100 }],
    };
    const a = detectAnomaly({
      draft: draftOf([row('A', 470, 900, 10, 100)]),
      baseline,
      inputs: FULL_INPUTS,
    });
    expect(a.kind).toBe('output');
    expect(a.machine).toBe('A');
    expect(a.deltaPct).toBe(-10);
    expect(a.delta).toBe(-100);
    expect(a.formulaLines[0]).toContain('Output change = (900 - 1,000) ÷ 1,000 = -10%');
  });

  it('reports insufficient data (not "no anomaly") when every value is unknown', () => {
    const blank = draftOf([row('Blow Moulder 1', null, null, null, null, 0)]);
    const a = detectAnomaly({ draft: blank, baseline: BASELINE, inputs: FULL_INPUTS });
    expect(a.kind).toBe('insufficient-data');
    expect(a.headline).toMatch(/Not enough confirmed values/i);
    expect(a.costDeltaNpr).toBeNull();
  });

  it('notes machines that have no baseline row instead of guessing one', () => {
    const baseline: ShiftSnapshot = {
      label: 'b',
      origin: 'manual',
      shiftLengthMin: 480,
      machines: [{ machine: 'Blow Moulder 1', runtimeMin: 470, outputUnits: 4800, rejectedUnits: 96, energyKwh: 412 }],
    };
    const a = detectAnomaly({
      draft: draftOf([row('Blow Moulder 1', 428, 4320, 372, 448), row('New Machine', 470, 500, 1, 50)]),
      baseline,
      inputs: FULL_INPUTS,
    });
    expect(a.kind).toBe('reject_rate');
    expect(a.unknowns).toContain('No baseline row for New Machine');
  });
});

describe('suggestionFor', () => {
  const base = detectAnomaly({
    draft: draftOf(NIGHT_MACHINES),
    baseline: BASELINE,
    inputs: FULL_INPUTS,
  });

  it('gives exactly one cautious investigation step with the safety note', () => {
    const s = suggestionFor(base);
    expect(s.text).toContain('Blow Moulder 1');
    expect(s.text).toMatch(/Ask the shift supervisor/i);
    expect(s.text).toMatch(/Do not|before any adjustment/i);
    expect(s.safety).toBe(SUGGESTION_SAFETY);
    expect(s.safety).toMatch(/Do not change machine settings or perform maintenance/i);
  });

  it('never tells anyone to change settings for any kind', () => {
    for (const kind of ['reject_rate', 'downtime', 'output', 'none', 'needs-approval', 'needs-baseline'] as const) {
      const s = suggestionFor({ ...base, kind });
      expect(s.safety).toBe(SUGGESTION_SAFETY);
      expect(s.text.length).toBeGreaterThan(20);
      expect(s.text).not.toMatch(/set the (load|temperature|temp)|increase the temperature|replace the/i);
    }
  });
});

describe('snapshotFromDraft', () => {
  it('freezes approved values into a baseline snapshot', () => {
    const snap = snapshotFromDraft(draftOf(NIGHT_MACHINES));
    expect(snap.origin).toBe('saved-confirmed');
    expect(snap.label).toBe('Night · 18 Dec 2026');
    expect(snap.shiftLengthMin).toBe(480);
    expect(snap.machines[0]).toEqual({
      machine: 'Blow Moulder 1',
      runtimeMin: 428,
      outputUnits: 4320,
      rejectedUnits: 372,
      energyKwh: 448,
    });
  });
});

describe('claim rule block', () => {
  it('returns the claim assessment (n, crossing, material) when >= 3 priors match', () => {
    const tags = { sku: 'pet-line-1', line: 'Line 1', dataset: 'synthetic-demo', shiftName: 'Night' };
    const draft = { ...draftOf(NIGHT_MACHINES), ...tags };
    const tagged = { ...BASELINE, ...tags };
    const prior = [tagged, tagged, tagged];
    const a = detectAnomaly({ draft, baseline: null, inputs: FULL_INPUTS, prior });
    expect(a.kind).toBe('reject_rate');
    expect(a.claim).toEqual({ n: 3, crossing: true, material: true });
    expect(a.costDeltaNpr).toBe(4249.8);
  });

  it('omits the claim block on the single-baseline path', () => {
    const a = detectAnomaly({ draft: draftOf(NIGHT_MACHINES), baseline: BASELINE, inputs: FULL_INPUTS });
    expect(a.kind).toBe('reject_rate');
    expect(a.claim).toBeUndefined();
  });
});

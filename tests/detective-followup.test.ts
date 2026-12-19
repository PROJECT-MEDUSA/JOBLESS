// Shift Loss Detective — return-loop follow-up (followup.ts) tests.
// Pure functions: no DOM, no storage, no AI.
import { describe, expect, it } from 'vitest';
import {
  CARD_SAFETY_EN,
  CARD_SAFETY_NE,
  CLAIM_RULE,
  defaultRecheck,
  defaultRecheckNe,
  nextShiftCard,
  nextShiftCardText,
  recurrenceVerdict,
} from '../src/detective/followup';
import type { FlaggedShift, NextShiftCardInput } from '../src/detective/followup';
import { computeCosts } from '../src/detective/engine';
import type { HistoryEntry, HistoryMeta } from '../src/detective/history';
import type { CostInputs, ShiftSnapshot, SnapshotMachine } from '../src/detective/types';

const FULL: CostInputs = {
  tariffNprKwh: 8.55,
  unitMarginNpr: 12,
  downtimeNprHr: 900,
  shiftLengthMin: 480,
};

const BASE_META: HistoryMeta = {
  sku: 'SKU-1',
  line: 'Line A',
  dataset: 'synthetic-demo',
  shiftName: 'Night',
  date: '2026-11-01',
  approvedAt: '2026-11-01T22:00:00.000Z',
};

const CURRENT_META: HistoryMeta = {
  ...BASE_META,
  date: '2026-12-19',
  approvedAt: '2026-12-19T22:00:00.000Z',
};

function snapOf(
  machine: Partial<SnapshotMachine> = {},
  shiftLengthMin: number | null = 480,
): ShiftSnapshot {
  return {
    label: 'Shift',
    origin: 'saved-confirmed',
    shiftLengthMin,
    machines: [
      {
        machine: 'Blow Moulder 1',
        runtimeMin: 470,
        outputUnits: 990,
        rejectedUnits: 10,
        energyKwh: 100,
        ...machine,
      },
    ],
  };
}

function prior(
  index: number,
  snapshot: ShiftSnapshot,
  meta: Partial<HistoryMeta> = {},
): HistoryEntry {
  const day = String(index).padStart(2, '0');
  return {
    id: `prior-${index}`,
    meta: {
      ...BASE_META,
      date: `2026-11-${day}`,
      approvedAt: `2026-11-${day}T22:00:00.000Z`,
      ...meta,
    },
    snapshot,
    savedAt: `2026-11-${day}T22:05:00.000Z`,
  };
}

function priors(
  count: number,
  snapshot: ShiftSnapshot,
  meta: Partial<HistoryMeta> = {},
): HistoryEntry[] {
  return Array.from({ length: count }, (_, i) => prior(i + 1, snapshot, meta));
}

function flagged(
  snapshot: ShiftSnapshot,
  meta: Partial<HistoryMeta> = {},
  id?: string,
): FlaggedShift {
  return {
    ...(id !== undefined ? { id } : {}),
    snapshot,
    meta: { ...CURRENT_META, ...meta },
  };
}

describe('recurrenceVerdict', () => {
  it('returns Not enough data with a reason mentioning the count when fewer than 3 priors match', () => {
    const current = flagged(snapOf());

    const none = recurrenceVerdict(current, [], FULL);
    expect(none.verdict).toBe('Not enough data');
    expect(none.priorCount).toBe(0);
    expect(none.reasons.join(' ')).toContain('0 prior');
    expect(none.baseline).toBeNull();
    expect(none.material).toBeNull();

    const one = recurrenceVerdict(current, priors(1, snapOf()), FULL);
    expect(one.verdict).toBe('Not enough data');
    expect(one.priorCount).toBe(1);
    expect(one.reasons.join(' ')).toContain('1 prior confirmed shift');

    const two = recurrenceVerdict(current, priors(2, snapOf()), FULL);
    expect(two.verdict).toBe('Not enough data');
    expect(two.priorCount).toBe(2);
    expect(two.reasons.join(' ')).toContain('2 prior confirmed shifts');
    expect(two.material).toBeNull();
  });

  it('returns Improved when 3+ priors exist and nothing crosses', () => {
    const res = recurrenceVerdict(flagged(snapOf()), priors(3, snapOf()), FULL);
    expect(res.verdict).toBe('Improved');
    expect(res.priorCount).toBe(3);
    expect(res.crossings).toEqual([]);
    expect(res.baseline).not.toBeNull();
    expect(res.reasons.join(' ')).toMatch(/No metric crossed/i);
  });

  it('returns Improved for small shifts just under the thresholds', () => {
    // reject 10/1000 = 1.00% -> 12/992 = 1.21% (delta +0.21 pp); downtime +5 min; output -1.01%
    const current = snapOf({ rejectedUnits: 12, runtimeMin: 465, outputUnits: 980 });
    const res = recurrenceVerdict(flagged(current), priors(3, snapOf()), FULL);
    expect(res.crossings).toEqual([]);
    expect(res.verdict).toBe('Improved');
  });

  it('does not cross on reject rate when delta >= 1.0 pp but ratio < 1.5x', () => {
    // baseline 100/1000 = 10.00%, current 111/1001 = 11.09% (delta +1.09 pp, ratio 1.11x)
    const baseSnap = snapOf({ outputUnits: 900, rejectedUnits: 100 });
    const current = snapOf({ outputUnits: 890, rejectedUnits: 111 });
    const res = recurrenceVerdict(flagged(current), priors(3, baseSnap), FULL);
    expect(res.baseline!.machines[0].rejectedUnits).toBe(100);
    expect(res.crossings).toEqual([]);
    expect(res.verdict).toBe('Improved');
  });

  it('does not cross on reject rate when ratio >= 1.5x but delta < 1.0 pp', () => {
    // baseline 50/10000 = 0.50%, current 75/10000 = 0.75% (ratio 1.5x, delta +0.25 pp)
    const baseSnap = snapOf({ outputUnits: 9950, rejectedUnits: 50 });
    const current = snapOf({ outputUnits: 9925, rejectedUnits: 75 });
    const res = recurrenceVerdict(flagged(current), priors(3, baseSnap), FULL);
    expect(res.crossings).toEqual([]);
    expect(res.verdict).toBe('Improved');
  });

  it('crosses on reject rate only when BOTH delta >= 1.0 pp AND current >= 1.5x baseline', () => {
    // baseline 10/1000 = 1.00%, current 30/1020 = 2.94% (delta +1.94 pp, ratio 2.94x)
    const baseSnap = snapOf({ outputUnits: 990, rejectedUnits: 10 });
    const current = snapOf({ outputUnits: 990, rejectedUnits: 30 });
    const res = recurrenceVerdict(flagged(current), priors(3, baseSnap), FULL);

    expect(res.verdict).toBe('Recurred');
    expect(res.crossings).toHaveLength(1);
    expect(res.crossings[0]).toMatchObject({
      machine: 'Blow Moulder 1',
      metric: 'reject_rate',
      current: 2.94,
      baseline: 1,
      delta: 1.94,
    });
    expect(res.material).toBe(true);
    expect(res.extraCostNpr).toBe(240);
  });

  it('crosses on downtime when delta >= +15 min', () => {
    const baseSnap = snapOf({ runtimeMin: 470 }); // downtime 10
    const current = snapOf({ runtimeMin: 455 }); // downtime 25, delta +15
    const inputs: CostInputs = { ...FULL, downtimeNprHr: 4800 };
    const res = recurrenceVerdict(flagged(current), priors(3, baseSnap), inputs);

    expect(res.crossings).toHaveLength(1);
    expect(res.crossings[0]).toMatchObject({
      metric: 'downtime',
      current: 25,
      baseline: 10,
      delta: 15,
    });
    expect(res.verdict).toBe('Recurred');
    expect(res.material).toBe(true);
    expect(res.extraCostNpr).toBe(1200);

    // extraCostNpr equals the deterministic engine delta against the median baseline.
    const curCost = computeCosts(current.machines, inputs).totalLossNpr ?? 0;
    const baseCost = computeCosts(res.baseline!.machines, inputs).totalLossNpr ?? 0;
    expect(res.extraCostNpr).toBe(Math.round((curCost - baseCost) * 100) / 100);
  });

  it('does not cross on downtime when delta is below +15 min', () => {
    const baseSnap = snapOf({ runtimeMin: 470 });
    const current = snapOf({ runtimeMin: 456 }); // downtime 24, delta +14
    const res = recurrenceVerdict(flagged(current), priors(3, baseSnap), FULL);
    expect(res.crossings).toEqual([]);
    expect(res.verdict).toBe('Improved');
  });

  it('crosses on output shortfall when <= -5%', () => {
    const baseSnap = snapOf({ outputUnits: 1000, rejectedUnits: 10 });
    const current = snapOf({ outputUnits: 950, rejectedUnits: 10 }); // -5.00%
    const res = recurrenceVerdict(flagged(current), priors(3, baseSnap), FULL);

    expect(res.crossings).toHaveLength(1);
    expect(res.crossings[0]).toMatchObject({
      metric: 'output',
      current: 950,
      baseline: 1000,
      delta: -5,
    });
    expect(res.verdict).toBe('Crossed — below materiality');
  });

  it('does not cross on output when the shortfall is smaller than 5%', () => {
    const baseSnap = snapOf({ outputUnits: 1000, rejectedUnits: 10 });
    const current = snapOf({ outputUnits: 951, rejectedUnits: 10 }); // -4.90%
    const res = recurrenceVerdict(flagged(current), priors(3, baseSnap), FULL);
    expect(res.crossings).toEqual([]);
    expect(res.verdict).toBe('Improved');
  });

  it('reports metric recheck — cost unknown when cost inputs are incomplete', () => {
    const baseSnap = snapOf({ outputUnits: 990, rejectedUnits: 10 });
    const current = snapOf({ outputUnits: 990, rejectedUnits: 30 });
    const res = recurrenceVerdict(flagged(current), priors(3, baseSnap), {
      ...FULL,
      tariffNprKwh: null,
    });

    expect(res.verdict).toBe('metric recheck — cost unknown');
    expect(res.material).toBeNull();
    expect(res.extraCostNpr).toBeNull();
    expect(res.crossings.length).toBeGreaterThan(0);
    expect(res.reasons.join(' ')).toMatch(/Cost inputs are incomplete/i);
    expect(res.reasons.join(' ')).toContain('Tariff (NPR/kWh)');
  });

  it('returns Crossed — below materiality when extra cost is under both thresholds', () => {
    const baseSnap = snapOf({ runtimeMin: 470 }); // downtime 10
    const current = snapOf({ runtimeMin: 455 }); // downtime 25, delta +15
    const inputs: CostInputs = { ...FULL, downtimeNprHr: 60 };
    const res = recurrenceVerdict(flagged(current), priors(3, baseSnap), inputs);

    expect(res.crossings).toHaveLength(1);
    expect(res.baselineCostNpr).toBe(985); // 120 + 10 + 855
    expect(res.currentCostNpr).toBe(1000); // 120 + 25 + 855
    expect(res.extraCostNpr).toBe(15);
    expect(res.material).toBe(false);
    expect(res.verdict).toBe('Crossed — below materiality');
    expect(res.reasons.join(' ')).toMatch(/below materiality/i);
  });

  it('treats extra cost >= 10% of baseline as material even when under NPR 1,000', () => {
    // baseline: rejected 120 + downtime 400 + energy 3480 = 4000
    // current:  rejected 120 + downtime 1000 + energy 3480 = 4600 -> extra 600 = 15%
    const baseSnap = snapOf({
      runtimeMin: 470,
      outputUnits: 1000,
      rejectedUnits: 10,
      energyKwh: 348,
    });
    const current = snapOf({
      runtimeMin: 455,
      outputUnits: 1000,
      rejectedUnits: 10,
      energyKwh: 348,
    });
    const inputs: CostInputs = {
      tariffNprKwh: 10,
      unitMarginNpr: 12,
      downtimeNprHr: 2400,
      shiftLengthMin: 480,
    };
    const res = recurrenceVerdict(flagged(current), priors(3, baseSnap), inputs);

    expect(res.crossings).toHaveLength(1);
    expect(res.crossings[0].metric).toBe('downtime');
    expect(res.baselineCostNpr).toBe(4000);
    expect(res.currentCostNpr).toBe(4600);
    expect(res.extraCostNpr).toBe(600);
    expect(res.extraCostNpr!).toBeLessThan(CLAIM_RULE.materialityNpr);
    expect(res.material).toBe(true);
    expect(res.verdict).toBe('Recurred');
  });

  it('ignores priors from a different dataset, sku, line or shiftName', () => {
    const baseSnap = snapOf({ outputUnits: 990, rejectedUnits: 10 });
    const current = flagged(snapOf({ outputUnits: 990, rejectedUnits: 30 }));
    const mismatched: HistoryEntry[] = [
      prior(11, baseSnap, { dataset: 'plant-a', consent: true }),
      prior(12, baseSnap, { sku: 'SKU-2' }),
      prior(13, baseSnap, { line: 'Line B' }),
      prior(14, baseSnap, { shiftName: 'Day' }),
    ];

    const onlyTwo = recurrenceVerdict(current, [...priors(2, baseSnap), ...mismatched], FULL);
    expect(onlyTwo.priorCount).toBe(2);
    expect(onlyTwo.verdict).toBe('Not enough data');
    expect(onlyTwo.reasons.join(' ')).toContain('2 prior confirmed shifts');

    const withThree = recurrenceVerdict(current, [...priors(3, baseSnap), ...mismatched], FULL);
    expect(withThree.priorCount).toBe(3);
    expect(withThree.verdict).toBe('Recurred');
  });

  it('ignores user-upload priors (permanently read-through)', () => {
    const current = flagged(snapOf(), { dataset: 'user-upload' });
    const uploadPriors = priors(3, snapOf(), { dataset: 'user-upload' });
    const res = recurrenceVerdict(current, uploadPriors, FULL);
    expect(res.priorCount).toBe(0);
    expect(res.verdict).toBe('Not enough data');
  });

  it('ignores unconsented plant-a priors but uses consented ones', () => {
    const current = flagged(snapOf({ outputUnits: 990, rejectedUnits: 30 }), {
      dataset: 'plant-a',
      consent: true,
    });
    const unconsented = priors(3, snapOf({ outputUnits: 990, rejectedUnits: 10 }), {
      dataset: 'plant-a',
    });

    const blocked = recurrenceVerdict(current, unconsented, FULL);
    expect(blocked.priorCount).toBe(0);
    expect(blocked.verdict).toBe('Not enough data');

    const consented = unconsented.map((e) => ({ ...e, meta: { ...e.meta, consent: true } }));
    const ok = recurrenceVerdict(current, consented, FULL);
    expect(ok.priorCount).toBe(3);
    expect(ok.verdict).toBe('Recurred');
  });

  it('excludes the flagged shift itself by id', () => {
    const baseSnap = snapOf();
    const current = flagged(snapOf(), {}, 'flagged-1');
    const entries: HistoryEntry[] = [
      { ...prior(1, baseSnap), id: 'flagged-1' },
      prior(2, baseSnap),
      prior(3, baseSnap),
      prior(4, baseSnap),
    ];

    const res = recurrenceVerdict(current, entries, FULL);
    expect(res.priorCount).toBe(3);
    expect(res.verdict).toBe('Improved');
  });

  it('excludes the flagged shift itself by date + approvedAt + shiftName fallback', () => {
    const baseSnap = snapOf();
    const current = flagged(snapOf(), {}, 'current-id');
    const dupByFallback: HistoryEntry = {
      ...prior(10, baseSnap),
      id: 'other-id',
      meta: {
        ...BASE_META,
        date: CURRENT_META.date,
        approvedAt: CURRENT_META.approvedAt,
        shiftName: CURRENT_META.shiftName,
      },
    };
    const sameDateDifferentApproval: HistoryEntry = {
      ...prior(11, baseSnap),
      id: 'other-id-2',
      meta: {
        ...BASE_META,
        date: CURRENT_META.date,
        approvedAt: '2026-12-19T21:00:00.000Z',
        shiftName: CURRENT_META.shiftName,
      },
    };
    const entries: HistoryEntry[] = [
      prior(1, baseSnap),
      prior(2, baseSnap),
      prior(3, baseSnap),
      dupByFallback,
      sameDateDifferentApproval,
    ];

    const res = recurrenceVerdict(current, entries, FULL);
    expect(res.priorCount).toBe(4);
    expect(res.verdict).toBe('Improved');
  });

  it('uses only the last ROLLING_WINDOW (7) priors for the baseline', () => {
    const oldSnap = snapOf({ runtimeMin: 400 }); // downtime 80
    const recentSnap = snapOf({ runtimeMin: 470 }); // downtime 10
    const entries: HistoryEntry[] = [
      ...Array.from({ length: 8 }, (_, i) => prior(i + 1, oldSnap)),
      ...Array.from({ length: 7 }, (_, i) => prior(i + 9, recentSnap)),
    ];
    // downtime 25: +15 vs the recent-7 median (10) but -55 vs all-15 median (80)
    const current = snapOf({ runtimeMin: 455 });

    const res = recurrenceVerdict(flagged(current), entries, FULL);
    expect(res.priorCount).toBe(15);
    expect(res.baseline!.machines[0].runtimeMin).toBe(470);
    expect(res.crossings).toHaveLength(1);
    expect(res.crossings[0].metric).toBe('downtime');
    expect(res.crossings[0].delta).toBe(15);
    expect(res.verdict).toBe('Recurred');
  });

  it('never throws on empty or garbage inputs', () => {
    const current = flagged(snapOf());
    expect(() => recurrenceVerdict(current, [], FULL)).not.toThrow();

    const garbage = [
      null,
      {},
      'junk',
      42,
      { id: 'bad', meta: BASE_META, snapshot: { label: 'x', origin: 'manual', shiftLengthMin: 480, machines: [null] } },
    ] as unknown as HistoryEntry[];
    expect(() => recurrenceVerdict(current, garbage, FULL)).not.toThrow();
    const garbageRes = recurrenceVerdict(current, garbage, FULL);
    expect(garbageRes.verdict).toBe('Not enough data');
    expect(garbageRes.priorCount).toBe(0);

    const emptyCurrent: FlaggedShift = {
      snapshot: { label: 'blank', origin: 'manual', shiftLengthMin: null, machines: [] },
      meta: CURRENT_META,
    };
    const noMachines = recurrenceVerdict(emptyCurrent, priors(3, snapOf()), FULL);
    expect(noMachines.priorCount).toBe(3);
    expect(noMachines.verdict).toBe('Not enough data');
    expect(noMachines.reasons.join(' ')).toMatch(/No machine had both/i);

    expect(() => recurrenceVerdict(null as unknown as FlaggedShift, priors(3, snapOf()), FULL)).not.toThrow();
    expect(() =>
      recurrenceVerdict(current, priors(3, snapOf()), null as unknown as CostInputs),
    ).not.toThrow();

    const noInputs = recurrenceVerdict(
      flagged(snapOf({ runtimeMin: 455 })),
      priors(3, snapOf()),
      null as unknown as CostInputs,
    );
    expect(noInputs.verdict).toBe('metric recheck — cost unknown');
  });
});

describe('nextShiftCard', () => {
  it('includes EN + NE verdict blocks, lastShifts, machine, metricLine and safety lines', () => {
    const metricLine = 'Reject rate 2.94% vs 1% (+1.94 pp)';
    const card = nextShiftCard({
      machine: 'Blow Moulder 1',
      verdict: 'Recurred',
      lastShifts: 4,
      metricLine,
    });

    expect(card.machine).toBe('Blow Moulder 1');
    expect(card.lastShifts).toBe(4);

    const en = card.en.join('\n');
    const ne = card.ne.join('\n');
    expect(en).toContain('Blow Moulder 1');
    expect(en).toContain('Verdict: Recurred');
    expect(en).toContain('4 confirmed shifts');
    expect(en).toContain(metricLine);
    expect(en).toContain(CARD_SAFETY_EN);
    expect(ne).toContain('Blow Moulder 1');
    expect(ne).toContain('दोहोरियो');
    expect(ne).toContain('4 पुष्टि गरिएका सिफ्टका आधारमा');
    expect(ne).toContain(metricLine);
    expect(ne).toContain(CARD_SAFETY_NE);
    expect(card.recheck).toBe(defaultRecheck('Blow Moulder 1'));
  });

  it('maps every verdict to its Nepali label', () => {
    const cases: Array<[NextShiftCardInput['verdict'], string]> = [
      ['Recurred', 'दोहोरियो'],
      ['Improved', 'सुधार भयो'],
      ['Not enough data', 'पर्याप्त तथ्याङ्क छैन'],
      ['metric recheck — cost unknown', 'मेट्रिक पुनः जाँच — लागत अज्ञात'],
      ['Crossed — below materiality', 'सीमा नाघ्यो — भौतिकता भन्दा कम'],
    ];
    for (const [verdict, neWord] of cases) {
      const card = nextShiftCard({ machine: 'Capsule Press', verdict, lastShifts: 3 });
      expect(card.en.join('\n')).toContain(`Verdict: ${verdict}`);
      expect(card.ne.join('\n')).toContain(neWord);
    }
  });

  it('uses the singular shift label and clamps invalid lastShifts', () => {
    const one = nextShiftCard({ machine: 'M1', verdict: 'Improved', lastShifts: 1 });
    expect(one.en.join('\n')).toContain('1 confirmed shift)');

    const negative = nextShiftCard({ machine: 'M1', verdict: 'Improved', lastShifts: -3 });
    expect(negative.lastShifts).toBe(0);

    const nan = nextShiftCard({ machine: 'M1', verdict: 'Improved', lastShifts: Number.NaN });
    expect(nan.lastShifts).toBe(0);

    const blank = nextShiftCard({ machine: '   ', verdict: 'Improved', lastShifts: 2 });
    expect(blank.machine).toBe('the affected machine');
  });

  it('replaces unsafe recheck overrides with the safe default observation', () => {
    const unsafeTexts = ['Adjust the machine temperature', 'reset the valve', 'replace the heater'];
    for (const text of unsafeTexts) {
      const card = nextShiftCard({
        machine: 'Blow Moulder 1',
        verdict: 'Recurred',
        lastShifts: 3,
        recheck: text,
        recheckNe: text,
      });
      expect(card.recheck).toBe(defaultRecheck('Blow Moulder 1'));
      expect(card.recheck).not.toContain(text);
      expect(card.en.join('\n')).not.toContain(text);
      expect(card.ne.join('\n')).toContain(defaultRecheckNe('Blow Moulder 1'));
      expect(card.ne.join('\n')).not.toContain(text);
    }
  });

  it('keeps safe observation-only overrides in both languages', () => {
    const safeEn = 'Watch the reject bin for the first 3 cycles and write down what you see.';
    const safeNe = 'अर्को सिफ्टमा रिजेक्ट बिन अवलोकन गर्नुहोस्।';
    const card = nextShiftCard({
      machine: 'Blow Moulder 1',
      verdict: 'Improved',
      lastShifts: 5,
      recheck: `  ${safeEn}  `,
      recheckNe: `  ${safeNe}  `,
    });
    expect(card.recheck).toBe(safeEn);
    expect(card.en.join('\n')).toContain(safeEn);
    expect(card.ne.join('\n')).toContain(safeNe);
  });

  it('renders the EN block then the NE block separated by a blank line', () => {
    const card = nextShiftCard({ machine: 'Blow Moulder 1', verdict: 'Recurred', lastShifts: 4 });
    const text = nextShiftCardText(card);
    expect(text).toBe(`${card.en.join('\n')}\n\n${card.ne.join('\n')}`);
    const parts = text.split('\n\n');
    expect(parts).toHaveLength(2);
    expect(parts[0]).toBe(card.en.join('\n'));
    expect(parts[1]).toBe(card.ne.join('\n'));
    expect(parts[0]).toContain('Next shift check');
    expect(parts[1]).toContain('अर्को सिफ्ट जाँच');
  });
});

describe('defaultRecheck / defaultRecheckNe', () => {
  const banned = /\b(?:adjust|change|reset|repair|replace|set|increase|decrease|turn|switch|clean|calibrate)\b/i;

  it('mentions the machine and stays observation-only in English', () => {
    const text = defaultRecheck('Blow Moulder 1');
    expect(text).toContain('Blow Moulder 1');
    expect(text).toMatch(/Observe/i);
    expect(text).not.toMatch(banned);
  });

  it('mentions the machine and stays observation-only in Nepali', () => {
    const text = defaultRecheckNe('Blow Moulder 1');
    expect(text).toContain('Blow Moulder 1');
    expect(text).toMatch(/अवलोकन/);
    expect(text).not.toMatch(banned);
  });
});

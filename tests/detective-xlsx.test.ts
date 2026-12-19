import { describe, expect, it } from 'vitest';
import JSZip from 'jszip';
import { buildDetectiveXlsx, detectiveXlsxFilename, type DetectiveXlsxArgs } from '../src/detective/xlsx';
import type {
  AnomalyResult,
  CostBreakdown,
  CostInputs,
  InvestigationSuggestion,
  MachineCalc,
  ShiftDraft,
  ShiftSnapshot,
} from '../src/detective/types';

function makeCalc(over: Partial<MachineCalc> & { machine: string }): MachineCalc {
  return {
    runtimeMin: 428,
    outputUnits: 4320,
    rejectedUnits: 372,
    energyKwh: 120,
    rejectRatePct: 7.93,
    downtimeMin: 52,
    controllableDowntimeMin: 52,
    externalDowntimeMin: 0,
    unclassifiedDowntimeMin: 0,
    rejectedLossNpr: null,
    downtimeLossNpr: 1300,
    energyLossNpr: 1440,
    totalLossNpr: 2740,
    missing: ['Unit margin (NPR/unit)'],
    complete: false,
    ...over,
  };
}

function makeFixture(): DetectiveXlsxArgs {
  const draft: ShiftDraft = {
    source: 'synthetic-sample',
    sourceLabel: 'Synthetic sample slip — NOT a real factory log',
    imageUrl: null,
    date: '2026-12-18',
    shiftName: 'Night Shift',
    supervisor: 'S. Karki',
    shiftLengthMin: 480,
    machines: [],
    notes: [],
    overallConfidence: 0.86,
    warnings: [],
    approved: true,
    approvedAt: '2026-12-18T22:10:00.000Z',
  };

  const inputs: CostInputs = {
    tariffNprKwh: 12,
    unitMarginNpr: null,
    downtimeNprHr: 1500,
    shiftLengthMin: 480,
  };

  const machines: MachineCalc[] = [
    makeCalc({ machine: 'Press & <Line> > "A"' }),
    makeCalc({
      machine: 'Filling Line 2',
      runtimeMin: 480,
      outputUnits: 5000,
      rejectedUnits: 100,
      energyKwh: null,
      rejectRatePct: 1.96,
      downtimeMin: 0,
      downtimeLossNpr: 0,
      energyLossNpr: null,
      totalLossNpr: 0,
      missing: ['Energy kWh', 'Unit margin (NPR/unit)'],
    }),
  ];

  const breakdown: CostBreakdown = {
    machines,
    totalLossNpr: 2740,
    complete: false,
    missingInputs: ['Unit margin (NPR/unit)'],
  };

  const baseline: ShiftSnapshot = {
    label: 'Confirmed shift 2026-12-17 (night)',
    origin: 'saved-confirmed',
    shiftLengthMin: 480,
    machines: [
      { machine: 'Press & <Line> > "A"', runtimeMin: 470, outputUnits: 4400, rejectedUnits: 120, energyKwh: 110 },
    ],
  };

  const baselineBreakdown: CostBreakdown = {
    machines: [
      makeCalc({
        machine: 'Press & <Line> > "A"',
        runtimeMin: 470,
        outputUnits: 4400,
        rejectedUnits: 120,
        energyKwh: 110,
        rejectRatePct: 2.65,
        downtimeMin: 10,
        downtimeLossNpr: 250,
        energyLossNpr: 1320,
        totalLossNpr: 1570,
      }),
    ],
    totalLossNpr: 1570,
    complete: false,
    missingInputs: ['Unit margin (NPR/unit)'],
  };

  const anomaly: AnomalyResult = {
    kind: 'reject_rate',
    machine: 'Press & <Line> > "A"',
    assetId: null,
    headline: 'Reject rate on Press & <Line> > "A" is 7.93% vs 2.65% baseline',
    metricLabel: 'Reject rate',
    unit: '%',
    current: 7.93,
    baseline: 2.65,
    delta: 5.28,
    deltaPct: 199.25,
    costDeltaNpr: null,
    costDeltaFormula: null,
    costDeltaUnknownReason: 'Unit margin (NPR/unit) is unknown',
    formulaLines: [
      'Reject rate now = 372 ÷ (4320 + 372) = 7.93%',
      'Reject rate baseline = 120 ÷ (4400 + 120) = 2.65%',
    ],
    source: 'Synthetic sample slip 2026-12-18 night vs confirmed shift 2026-12-17 night',
    evidenceQuote: 'rejected 372 pcs',
    confidence: { score: 0.82, label: 'high', basis: 'clear quote and complete reject fields' },
    unknowns: ['Unit margin (NPR/unit)'],
    thresholds: { rejectDeltaPp: 2, downtimeDeltaMin: 20, outputShortfallPct: 10 },
  };

  const suggestion: InvestigationSuggestion = {
    text: 'Check the Press & <Line> > "A" reject bin and recent changeover records with the line supervisor.',
    safety: 'Supervisor review required. Do not adjust machine settings based on this draft export.',
  };

  return {
    draft,
    inputs,
    breakdown,
    baseline,
    baselineLabel: baseline.label,
    baselineBreakdown,
    anomaly,
    suggestion,
    generatedAt: '2026-12-18T23:00:00.000Z',
  };
}

async function readPart(bytes: Uint8Array, path: string): Promise<string> {
  const zip = await JSZip.loadAsync(bytes);
  const file = zip.file(path);
  if (!file) throw new Error(`missing part ${path}`);
  return file.async('string');
}

describe('buildDetectiveXlsx', () => {
  it('returns a Uint8Array starting with PK and larger than 2000 bytes', async () => {
    const bytes = await buildDetectiveXlsx(makeFixture());
    expect(bytes).toBeInstanceOf(Uint8Array);
    expect(bytes[0]).toBe(0x50);
    expect(bytes[1]).toBe(0x4b);
    expect(bytes.length).toBeGreaterThan(2000);
  });

  it('is byte-deterministic for identical args', async () => {
    const a = await buildDetectiveXlsx(makeFixture());
    const b = await buildDetectiveXlsx(makeFixture());
    expect(a.length).toBe(b.length);
    expect(Buffer.from(a).equals(Buffer.from(b))).toBe(true);
  });

  it('writes the expected OOXML parts without sharedStrings or calcChain', async () => {
    const bytes = await buildDetectiveXlsx(makeFixture());
    const zip = await JSZip.loadAsync(bytes);
    const names = Object.keys(zip.files);
    for (const part of [
      '[Content_Types].xml',
      '_rels/.rels',
      'xl/workbook.xml',
      'xl/_rels/workbook.xml.rels',
      'xl/styles.xml',
      'xl/worksheets/sheet1.xml',
      'xl/worksheets/sheet2.xml',
    ]) {
      expect(names).toContain(part);
    }
    expect(names).not.toContain('xl/sharedStrings.xml');
    expect(names).not.toContain('xl/calcChain.xml');

    const workbook = await readPart(bytes, 'xl/workbook.xml');
    expect(workbook).toContain('name="Shift Loss"');
    expect(workbook).toContain('name="Formulas &amp; Notes"');

    const styles = await readPart(bytes, 'xl/styles.xml');
    expect(styles).toMatch(/<cellXfs count="3">/);
  });

  it('sheet1 carries provenance, unknown markers, machine names, anomaly and safety note', async () => {
    const bytes = await buildDetectiveXlsx(makeFixture());
    const sheet1 = await readPart(bytes, 'xl/worksheets/sheet1.xml');
    expect(sheet1).toContain('Synthetic sample slip — NOT a real factory log');
    expect(sheet1).toContain('unknown');
    expect(sheet1).toContain('Filling Line 2');
    expect(sheet1).toContain('Most important supported anomaly');
    expect(sheet1).toContain('is 7.93% vs 2.65% baseline');
    expect(sheet1).toContain('Supervisor review required. Do not adjust machine settings based on this draft export.');
    expect(sheet1).toContain('Values marked unknown were not supplied and were NOT estimated.');
    expect(sheet1).toContain('Baseline machines');
    expect(sheet1).toContain('2026-12-18T23:00:00.000Z');
    expect(sheet1).toContain('7.93');
  });

  it('sheet2 lists the formulas, thresholds and synthetic-sample disclaimer', async () => {
    const bytes = await buildDetectiveXlsx(makeFixture());
    const sheet2 = await readPart(bytes, 'xl/worksheets/sheet2.xml');
    expect(sheet2).toContain('Reject rate % = Rejected units ÷ (Output units + Rejected units) × 100');
    expect(sheet2).toContain('Downtime loss NPR = (Downtime min ÷ 60) × Downtime cost NPR/hr');
    expect(sheet2).toContain('Energy loss NPR = Energy kWh × Tariff NPR/kWh');
    expect(sheet2).toContain('Anomaly thresholds');
    expect(sheet2).toContain('Confidence heuristic');
    expect(sheet2).toContain('synthetic sample data');
  });

  it('writes numeric cells for known values and the string unknown for nulls', async () => {
    const bytes = await buildDetectiveXlsx(makeFixture());
    const sheet1 = await readPart(bytes, 'xl/worksheets/sheet1.xml');
    expect(sheet1).toContain('<v>428</v>');
    expect(sheet1).toContain('<v>4320</v>');
    expect(sheet1).toContain('<v>480</v>');
    expect(sheet1).toContain('<v>12</v>');
    expect(sheet1).toContain('<v>1500</v>');
    expect(sheet1).toContain('<v>2740</v>');
    expect(sheet1).not.toContain('<v>NaN</v>');
    expect(sheet1).not.toContain('<v>null</v>');
    // Null unit margin is rendered as an inline string, never as a number.
    expect(sheet1).toMatch(/t="inlineStr"><is><t xml:space="preserve">unknown<\/t><\/is><\/c>/);
    expect(sheet1).toContain('unknown — Unit margin (NPR/unit) is unknown');
  });

  it('escapes & < > " in machine names and text', async () => {
    const bytes = await buildDetectiveXlsx(makeFixture());
    const sheet1 = await readPart(bytes, 'xl/worksheets/sheet1.xml');
    expect(sheet1).toContain('Press &amp; &lt;Line&gt; &gt; &quot;A&quot;');
    expect(sheet1).not.toContain('Press & <Line>');
    expect(sheet1).not.toContain('<Line>');
  });
});

describe('detectiveXlsxFilename', () => {
  it('builds an ASCII-safe slug from shift name and date', () => {
    const draft = makeFixture().draft;
    expect(detectiveXlsxFilename(draft)).toBe('paper-twin-shift-loss-night-shift-2026-12-18.xlsx');
    expect(detectiveXlsxFilename({ ...draft, shiftName: 'Night', date: '2026-12-18' })).toBe(
      'paper-twin-shift-loss-night-2026-12-18.xlsx',
    );
  });

  it('falls back to "shift" for empty or non-ASCII shift names', () => {
    const draft = makeFixture().draft;
    expect(detectiveXlsxFilename({ ...draft, shiftName: '   ', date: '2026-12-18' })).toBe(
      'paper-twin-shift-loss-shift-2026-12-18.xlsx',
    );
    expect(detectiveXlsxFilename({ ...draft, shiftName: 'रात्री', date: '' })).toBe(
      'paper-twin-shift-loss-shift.xlsx',
    );
  });
});

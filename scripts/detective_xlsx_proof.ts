/**
 * Recorded edit→recalc proof for the Shift Loss Detective .xlsx export.
 *
 * Builds a confirmed-shift Detective workbook from the synthetic night-shift
 * sample (with stop segments on Blow Moulder 1 so the stop columns are
 * exercised), writes it to out/detective-proof.xlsx, and writes the
 * deterministic-engine values that the workbook's live Excel formulas must
 * produce after recalculation:
 *   - out/detective-proof-expected.json       (original inputs)
 *   - out/detective-proof-edit-expected.json  (unit margin 12→15, tariff 8.55→9)
 *
 * scripts/verify_detective_xlsx.ps1 opens the workbook in desktop Excel via
 * COM, forces CalculateFullRebuild, compares every formula cell against these
 * files, edits B14/B13, recalculates, and compares again.
 *
 * Run: npx vite-node scripts/detective_xlsx_proof.ts
 */
import fs from 'node:fs';
import path from 'node:path';
import JSZip from 'jszip';
import { guardDetectiveSlip } from '../src/ai/shiftloss';
import { computeCosts, detectAnomaly, draftFromSlip, suggestionFor } from '../src/detective/engine';
import { buildDetectiveXlsx } from '../src/detective/xlsx';
import type {
  AnomalyResult,
  CostBreakdown,
  CostInputs,
  MachineCalc,
  ShiftDraft,
  ShiftSnapshot,
  StopSegment,
} from '../src/detective/types';

const APPROVED_AT = '2026-12-19T12:40:00.000Z';
const GENERATED_AT = '2026-12-19T12:55:00.000Z';
const SYNTHETIC_LABEL = 'Synthetic sample slip (night shift) — NOT a real factory log';

const r2 = (v: number): number => Math.round(v * 100) / 100;

function normName(s: string): string {
  return s
    .toLowerCase()
    .replace(/[^\p{L}\p{N}]+/gu, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

function decodeXml(raw: string): string {
  return raw
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&apos;/g, "'")
    .replace(/&amp;/g, '&');
}

/** Column-A labels (row number → text) read from the generated sheet1.xml. */
async function readColumnALabels(bytes: Uint8Array): Promise<Map<number, string>> {
  const zip = await JSZip.loadAsync(bytes);
  const file = zip.file('xl/worksheets/sheet1.xml');
  if (!file) throw new Error('generated workbook is missing xl/worksheets/sheet1.xml');
  const xml = await file.async('string');
  const labels = new Map<number, string>();
  const cellRe = /<c r="A(\d+)"[^>]*><is><t[^>]*>([\s\S]*?)<\/t><\/is><\/c>/g;
  let m: RegExpExecArray | null;
  while ((m = cellRe.exec(xml))) {
    labels.set(Number(m[1]), decodeXml(m[2]));
  }
  return labels;
}

function rowOfLabel(labels: Map<number, string>, label: string): number {
  for (const [row, text] of labels) {
    if (text === label) return row;
  }
  throw new Error(`column A label not found in generated sheet: "${label}"`);
}

type AnomalyKey = 'extraCost' | 'rejectRateDelta' | 'downtimeDelta' | 'outputDelta' | 'outputDeltaPct';

interface CellRef {
  row: number;
  cell: string;
  label: string;
}

interface Layout {
  inputCells: {
    tariff: CellRef;
    margin: CellRef;
    downtime: CellRef;
    shiftLength: CellRef;
  };
  currentRows: number[];
  baselineRows: number[];
  shiftTotalRow: number;
  baselineTotalRow: number;
  anomaly: Record<AnomalyKey, CellRef>;
}

const INPUT_LABELS = {
  tariff: 'Tariff (NPR/kWh)',
  margin: 'Unit margin (NPR/unit)',
  downtime: 'Downtime cost (NPR/hr)',
  shiftLength: 'Shift length (min)',
} as const;

const ANOMALY_LABELS: Record<AnomalyKey, string> = {
  extraCost: 'Extra cost vs baseline NPR',
  rejectRateDelta: 'Reject-rate delta (pp)',
  downtimeDelta: 'Downtime delta (min)',
  outputDelta: 'Output delta (units)',
  outputDeltaPct: 'Output delta (%)',
};

function inputRef(labels: Map<number, string>, label: string): CellRef {
  const row = rowOfLabel(labels, label);
  return { row, cell: `B${row}`, label };
}

function anomalyRef(labels: Map<number, string>, key: AnomalyKey): CellRef {
  const label = ANOMALY_LABELS[key];
  const row = rowOfLabel(labels, label);
  return { row, cell: `B${row}`, label };
}

async function readLayout(bytes: Uint8Array, draft: ShiftDraft, baseline: ShiftSnapshot): Promise<Layout> {
  const labels = await readColumnALabels(bytes);
  const sorted = [...labels.entries()].sort((a, b) => a[0] - b[0]);
  const nameSet = new Set([...draft.machines.map((m) => m.machine), ...baseline.machines.map((m) => m.machine)]);
  const machineRows: number[] = [];
  for (const [row, text] of sorted) {
    if (nameSet.has(text)) machineRows.push(row);
  }
  const curCount = draft.machines.length;
  const baseCount = baseline.machines.length;
  if (machineRows.length !== curCount + baseCount) {
    throw new Error(
      `expected ${curCount + baseCount} machine rows in generated sheet, found ${machineRows.length} (${machineRows.join(', ')})`,
    );
  }
  const currentRows = machineRows.slice(0, curCount);
  const baselineRows = machineRows.slice(curCount);
  currentRows.forEach((row, i) => {
    if (labels.get(row) !== draft.machines[i].machine) {
      throw new Error(`row ${row} label "${labels.get(row)}" != draft machine "${draft.machines[i].machine}"`);
    }
  });
  baselineRows.forEach((row, i) => {
    if (labels.get(row) !== baseline.machines[i].machine) {
      throw new Error(`row ${row} label "${labels.get(row)}" != baseline machine "${baseline.machines[i].machine}"`);
    }
  });
  return {
    inputCells: {
      tariff: inputRef(labels, INPUT_LABELS.tariff),
      margin: inputRef(labels, INPUT_LABELS.margin),
      downtime: inputRef(labels, INPUT_LABELS.downtime),
      shiftLength: inputRef(labels, INPUT_LABELS.shiftLength),
    },
    currentRows,
    baselineRows,
    shiftTotalRow: rowOfLabel(labels, 'Shift total (known terms)'),
    baselineTotalRow: rowOfLabel(labels, 'Baseline total (known terms)'),
    anomaly: {
      extraCost: anomalyRef(labels, 'extraCost'),
      rejectRateDelta: anomalyRef(labels, 'rejectRateDelta'),
      downtimeDelta: anomalyRef(labels, 'downtimeDelta'),
      outputDelta: anomalyRef(labels, 'outputDelta'),
      outputDeltaPct: anomalyRef(labels, 'outputDeltaPct'),
    },
  };
}

/** Mirrors rowHasStops() in src/detective/xlsx.ts: no stops → F/G/H blank. */
function stopInputs(
  stops: StopSegment[] | undefined,
  calc: MachineCalc,
): { controllableStopMin: number | null; externalStopMin: number | null; unclassifiedStopMin: number | null } {
  const hasStops =
    (Array.isArray(stops) && stops.length > 0) ||
    (calc.externalDowntimeMin ?? 0) > 0 ||
    (calc.unclassifiedDowntimeMin ?? 0) > 0;
  if (!hasStops) return { controllableStopMin: null, externalStopMin: null, unclassifiedStopMin: null };
  return {
    controllableStopMin: calc.controllableDowntimeMin,
    externalStopMin: calc.externalDowntimeMin,
    unclassifiedStopMin: calc.unclassifiedDowntimeMin,
  };
}

function sumKnown(values: Array<number | null>): number | null {
  const nums = values.filter((v): v is number => typeof v === 'number' && Number.isFinite(v));
  if (!nums.length) return null;
  return r2(nums.reduce((a, b) => a + b, 0));
}

interface MachineExpected {
  row: number;
  label: string;
  rejectRatePct: number | null;
  rejectedLossNpr: number | null;
  downtimeLossNpr: number | null;
  energyLossNpr: number | null;
  totalLossNpr: number | null;
  controllableStopMin: number | null;
  externalStopMin: number | null;
  unclassifiedStopMin: number | null;
}

function machineExpected(
  row: number,
  calc: MachineCalc,
  stops: StopSegment[] | undefined,
): MachineExpected {
  return {
    row,
    label: calc.machine,
    rejectRatePct: calc.rejectRatePct,
    rejectedLossNpr: calc.rejectedLossNpr,
    downtimeLossNpr: calc.downtimeLossNpr,
    energyLossNpr: calc.energyLossNpr,
    totalLossNpr: calc.totalLossNpr,
    ...stopInputs(stops, calc),
  };
}

function totalsExpected(row: number, label: string, breakdown: CostBreakdown) {
  const machines = breakdown.machines;
  return {
    row,
    label,
    rejectedLossNpr: sumKnown(machines.map((m) => m.rejectedLossNpr)),
    downtimeLossNpr: sumKnown(machines.map((m) => m.downtimeLossNpr)),
    energyLossNpr: sumKnown(machines.map((m) => m.energyLossNpr)),
    totalLossNpr: sumKnown(machines.map((m) => m.totalLossNpr)),
  };
}

interface ScenarioArgs {
  draft: ShiftDraft;
  baseline: ShiftSnapshot;
  baselineLabel: string;
  inputs: CostInputs;
  breakdown: CostBreakdown;
  baselineBreakdown: CostBreakdown;
  anomaly: AnomalyResult;
  layout: Layout;
}

function buildScenarioExpected(args: ScenarioArgs) {
  const { draft, baseline, baselineLabel, inputs, breakdown, baselineBreakdown, anomaly, layout } = args;

  const machines = breakdown.machines.map((m, i) =>
    machineExpected(layout.currentRows[i], m, draft.machines[i]?.stops),
  );
  const baselineRows = baselineBreakdown.machines.map((m, i) =>
    machineExpected(layout.baselineRows[i], m, baseline.machines[i]?.stops),
  );
  const shiftTotal = totalsExpected(layout.shiftTotalRow, 'Shift total (known terms)', breakdown);
  const baselineTotal = totalsExpected(layout.baselineTotalRow, 'Baseline total (known terms)', baselineBreakdown);

  // Engine values for the compared machine's deltas (same matching as engine/xlsx).
  const target = anomaly.machine ? normName(anomaly.machine) : '';
  const cur = breakdown.machines.find((m) => normName(m.machine) === target);
  const base = baselineBreakdown.machines.find((m) => normName(m.machine) === target);
  if (!cur || !base) throw new Error(`anomaly machine "${anomaly.machine ?? 'none'}" missing from current/baseline breakdown`);
  if (cur.rejectRatePct === null || base.rejectRatePct === null) throw new Error('reject rate unknown for anomaly machine');
  if (cur.downtimeMin === null || base.downtimeMin === null) throw new Error('downtime unknown for anomaly machine');
  if (cur.outputUnits === null || base.outputUnits === null || !(base.outputUnits > 0)) {
    throw new Error('output unknown for anomaly machine');
  }
  if (anomaly.costDeltaNpr === null || !Number.isFinite(anomaly.costDeltaNpr)) {
    throw new Error('extra cost vs baseline is unknown — cost inputs must be complete for this proof');
  }

  const extraCost = r2(anomaly.costDeltaNpr);
  const rejectRateDelta = r2(cur.rejectRatePct - base.rejectRatePct);
  const downtimeDelta = r2(cur.downtimeMin - base.downtimeMin);
  const outputDelta = r2(cur.outputUnits - base.outputUnits);
  const outputDeltaPct = r2(((cur.outputUnits - base.outputUnits) / base.outputUnits) * 100);

  // Cross-check the engine's own extra cost against the row totals.
  if (cur.totalLossNpr === null || base.totalLossNpr === null) throw new Error('total loss unknown for anomaly machine');
  if (Math.abs(extraCost - r2(cur.totalLossNpr - base.totalLossNpr)) > 0.005) {
    throw new Error('anomaly.costDeltaNpr disagrees with machine total difference');
  }

  const stopRow = layout.currentRows[0];
  const stopCalc = breakdown.machines[0];
  return {
    inputs,
    inputCells: layout.inputCells,
    machines,
    shiftTotal,
    baseline: baselineRows,
    baselineTotal,
    anomaly: {
      kind: anomaly.kind,
      machine: anomaly.machine,
      headline: anomaly.headline,
      extraCost: { ...layout.anomaly.extraCost, value: extraCost },
      rejectRateDelta: { ...layout.anomaly.rejectRateDelta, value: rejectRateDelta },
      downtimeDelta: { ...layout.anomaly.downtimeDelta, value: downtimeDelta },
      outputDelta: { ...layout.anomaly.outputDelta, value: outputDelta },
      outputDeltaPct: { ...layout.anomaly.outputDeltaPct, value: outputDeltaPct },
    },
    stopColumns: {
      row: stopRow,
      machine: stopCalc.machine,
      controllableCell: `F${stopRow}`,
      externalCell: `G${stopRow}`,
      unclassifiedCell: `H${stopRow}`,
      pricedDowntimeLossCell: `K${stopRow}`,
      controllableStopMin: stopCalc.controllableDowntimeMin,
      externalStopMin: stopCalc.externalDowntimeMin,
      unclassifiedStopMin: stopCalc.unclassifiedDowntimeMin,
      pricedDowntimeLossNpr: stopCalc.downtimeLossNpr,
      note: 'controllable stop minutes are priced into downtime loss; external (power_cut/planned) and unclassified minutes are shown but never priced',
    },
    baselineLabel,
  };
}

function collectNumericCells(exp: ReturnType<typeof buildScenarioExpected>): string[] {
  const cells: string[] = [];
  for (const m of [...exp.machines, ...exp.baseline]) {
    for (const col of ['J', 'L', 'M']) cells.push(`${col}${m.row}`);
  }
  for (const t of [exp.shiftTotal, exp.baselineTotal]) {
    for (const col of ['J', 'L', 'M']) cells.push(`${col}${t.row}`);
  }
  cells.push(exp.anomaly.extraCost.cell);
  return cells;
}

function collectInvariantCells(exp: ReturnType<typeof buildScenarioExpected>): string[] {
  const cells: string[] = [];
  for (const m of [...exp.machines, ...exp.baseline]) {
    cells.push(`I${m.row}`, `K${m.row}`);
  }
  cells.push(
    exp.anomaly.rejectRateDelta.cell,
    exp.anomaly.downtimeDelta.cell,
    exp.anomaly.outputDelta.cell,
    exp.anomaly.outputDeltaPct.cell,
  );
  return cells;
}

async function main(): Promise<void> {
  const root = path.resolve(import.meta.dirname, '..');
  const outDir = path.join(root, 'out');
  const samplesDir = path.join(root, 'public', 'samples', 'detective');
  fs.mkdirSync(outDir, { recursive: true });

  // --- Load the synthetic sample slip + morning baseline (same path as the UI).
  const sampleJson = JSON.parse(fs.readFileSync(path.join(samplesDir, 'night_shift.json'), 'utf8'));
  if (sampleJson?.source !== 'synthetic-sample') throw new Error('night_shift.json is not marked synthetic-sample');
  const wire = guardDetectiveSlip(sampleJson.response);
  if (!wire) throw new Error('night_shift.json response rejected by guardDetectiveSlip');
  const draft: ShiftDraft = draftFromSlip(wire, {
    source: 'synthetic-sample',
    sourceLabel: SYNTHETIC_LABEL,
    imageUrl: typeof sampleJson.image === 'string' ? sampleJson.image : null,
  });
  for (const key of ['sku', 'line', 'dataset'] as const) {
    const tag = typeof sampleJson[key] === 'string' ? sampleJson[key] : sampleJson.meta?.[key];
    if (typeof tag === 'string') draft[key] = tag;
  }

  // Stop segments on Blow Moulder 1: breakdown 20 min (controllable → priced)
  // and power_cut 15 min (external → shown, never priced).
  const blow = draft.machines.find((m) => m.machine === 'Blow Moulder 1');
  if (!blow) throw new Error('Blow Moulder 1 not found in synthetic sample');
  blow.stops = [
    { reason: 'breakdown', minutes: 20 },
    { reason: 'power_cut', minutes: 15 },
  ];

  // Supervisor approval is fixed (no wall-clock in the workbook).
  draft.approved = true;
  draft.approvedAt = APPROVED_AT;

  const baselineJson = JSON.parse(fs.readFileSync(path.join(samplesDir, 'morning_baseline.json'), 'utf8'));
  const snap = baselineJson?.snapshot;
  if (!snap || !Array.isArray(snap.machines)) throw new Error('morning_baseline.json has no snapshot.machines');
  const baseline: ShiftSnapshot = {
    label: typeof snap.label === 'string' ? snap.label : 'Morning shift baseline',
    origin: 'synthetic-sample',
    shiftLengthMin: typeof snap.shiftLengthMin === 'number' ? snap.shiftLengthMin : 480,
    machines: snap.machines.map((m: Record<string, unknown>) => ({
      machine: String(m.machine ?? 'Machine'),
      runtimeMin: typeof m.runtimeMin === 'number' ? m.runtimeMin : null,
      outputUnits: typeof m.outputUnits === 'number' ? m.outputUnits : null,
      rejectedUnits: typeof m.rejectedUnits === 'number' ? m.rejectedUnits : null,
      energyKwh: typeof m.energyKwh === 'number' ? m.energyKwh : null,
    })),
  };
  const baselineLabel = baseline.origin === 'synthetic-sample' ? `${baseline.label} (synthetic sample)` : baseline.label;

  const inputs: CostInputs = {
    tariffNprKwh: 8.55,
    unitMarginNpr: 12,
    downtimeNprHr: 900,
    shiftLengthMin: 480,
  };
  const effInputs: CostInputs = {
    ...inputs,
    shiftLengthMin: inputs.shiftLengthMin ?? draft.shiftLengthMin ?? baseline.shiftLengthMin,
  };

  // --- Engine values for the original inputs.
  const breakdown = computeCosts(draft.machines, effInputs);
  const baselineBreakdown = computeCosts(baseline.machines, effInputs);
  const anomaly = detectAnomaly({ draft, baseline, inputs: effInputs, baselineLabel });
  const suggestion = suggestionFor(anomaly);

  // --- Build the workbook (fixed generatedAt → deterministic bytes).
  const bytes = await buildDetectiveXlsx({
    draft,
    inputs: effInputs,
    breakdown,
    baseline,
    baselineLabel,
    baselineBreakdown,
    anomaly,
    suggestion,
    generatedAt: GENERATED_AT,
  });
  const workbookPath = path.join(outDir, 'detective-proof.xlsx');
  fs.writeFileSync(workbookPath, bytes);

  // Discover actual rows/cells from the generated sheet1.xml (source of truth).
  const layout = await readLayout(bytes, draft, baseline);
  const expected = {
    workbook: 'out/detective-proof.xlsx',
    sheet: 'Shift Loss',
    generatedAt: GENERATED_AT,
    approvedAt: APPROVED_AT,
    ...buildScenarioExpected({
      draft,
      baseline,
      baselineLabel,
      inputs: effInputs,
      breakdown,
      baselineBreakdown,
      anomaly,
      layout,
    }),
  };
  const expectedPath = path.join(outDir, 'detective-proof-expected.json');
  fs.writeFileSync(expectedPath, JSON.stringify(expected, null, 2) + '\n', 'utf8');

  // --- Edit scenario: unit margin 12→15 and tariff 8.55→9.00.
  const editedInputs: CostInputs = { ...effInputs, unitMarginNpr: 15, tariffNprKwh: 9 };
  const breakdownEdited = computeCosts(draft.machines, editedInputs);
  const baselineBreakdownEdited = computeCosts(baseline.machines, editedInputs);
  const anomalyEdited = detectAnomaly({ draft, baseline, inputs: editedInputs, baselineLabel });
  const editExpected = {
    workbook: 'out/detective-proof.xlsx',
    sheet: 'Shift Loss',
    generatedAt: GENERATED_AT,
    approvedAt: APPROVED_AT,
    ...buildScenarioExpected({
      draft,
      baseline,
      baselineLabel,
      inputs: editedInputs,
      breakdown: breakdownEdited,
      baselineBreakdown: baselineBreakdownEdited,
      anomaly: anomalyEdited,
      layout,
    }),
    editedInputs,
    edits: [
      {
        cell: layout.inputCells.margin.cell,
        label: layout.inputCells.margin.label,
        from: effInputs.unitMarginNpr,
        to: editedInputs.unitMarginNpr,
      },
      {
        cell: layout.inputCells.tariff.cell,
        label: layout.inputCells.tariff.label,
        from: effInputs.tariffNprKwh,
        to: editedInputs.tariffNprKwh,
      },
    ],
    mustChange: collectNumericCells(expected),
    mustStaySame: collectInvariantCells(expected),
  };
  const editExpectedPath = path.join(outDir, 'detective-proof-edit-expected.json');
  fs.writeFileSync(editExpectedPath, JSON.stringify(editExpected, null, 2) + '\n', 'utf8');

  // --- Short summary.
  console.log(`wrote ${path.relative(root, workbookPath)} (${bytes.length} bytes, generatedAt ${GENERATED_AT})`);
  console.log(`wrote ${path.relative(root, expectedPath)}`);
  console.log(`wrote ${path.relative(root, editExpectedPath)}`);
  console.log(
    `inputs: tariff ${effInputs.tariffNprKwh} NPR/kWh | margin ${effInputs.unitMarginNpr} NPR/unit | downtime ${effInputs.downtimeNprHr} NPR/hr | shift ${effInputs.shiftLengthMin} min`,
  );
  console.log(`input cells: tariff ${layout.inputCells.tariff.cell} | margin ${layout.inputCells.margin.cell} | downtime ${layout.inputCells.downtime.cell} | shift ${layout.inputCells.shiftLength.cell}`);
  console.log(`rows: machines ${layout.currentRows.join(',')} | shift total ${layout.shiftTotalRow} | baseline ${layout.baselineRows.join(',')} | baseline total ${layout.baselineTotalRow}`);
  for (const m of expected.machines) {
    console.log(
      `  row ${m.row} ${m.label}: rate ${m.rejectRatePct}% | reject ${m.rejectedLossNpr} | downtime ${m.downtimeLossNpr} | energy ${m.energyLossNpr} | total ${m.totalLossNpr} | stops F/G/H ${m.controllableStopMin}/${m.externalStopMin}/${m.unclassifiedStopMin}`,
    );
  }
  console.log(
    `  shift total: reject ${expected.shiftTotal.rejectedLossNpr} | downtime ${expected.shiftTotal.downtimeLossNpr} | energy ${expected.shiftTotal.energyLossNpr} | total ${expected.shiftTotal.totalLossNpr}`,
  );
  console.log(
    `  baseline total: reject ${expected.baselineTotal.rejectedLossNpr} | downtime ${expected.baselineTotal.downtimeLossNpr} | energy ${expected.baselineTotal.energyLossNpr} | total ${expected.baselineTotal.totalLossNpr}`,
  );
  console.log(
    `  anomaly (${expected.anomaly.kind}, ${expected.anomaly.machine}): extra cost ${expected.anomaly.extraCost.value} | reject delta ${expected.anomaly.rejectRateDelta.value} pp | downtime delta ${expected.anomaly.downtimeDelta.value} min | output delta ${expected.anomaly.outputDelta.value} units (${expected.anomaly.outputDeltaPct.value}%)`,
  );
  console.log(
    `  edit: ${layout.inputCells.margin.cell} ${effInputs.unitMarginNpr}→${editedInputs.unitMarginNpr} and ${layout.inputCells.tariff.cell} ${effInputs.tariffNprKwh}→${editedInputs.tariffNprKwh} → row ${layout.currentRows[0]} total ${breakdown.machines[0].totalLossNpr}→${breakdownEdited.machines[0].totalLossNpr}, extra cost ${expected.anomaly.extraCost.value}→${editExpected.anomaly.extraCost.value}`,
  );
}

main().catch((err) => {
  console.error(err instanceof Error ? err.stack ?? err.message : String(err));
  process.exit(1);
});

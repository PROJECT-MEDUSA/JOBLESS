/**
 * Shift Loss Detective — deterministic live-formula .xlsx writer.
 *
 * A small, dependency-light single-file export (JSZip only): two sheets,
 * inline strings, numeric input cells, live Excel formulas (no cached <v>),
 * three cell styles, fixed zip timestamps. Unknown inputs are left blank —
 * never 0, never estimated — and the adjacent status column says what is
 * missing. Excel recalculates every formula on open (fullCalcOnLoad).
 */
import JSZip from 'jszip';
import { CLAIM_RULE, THRESHOLDS } from './engine';
import type {
  AnomalyResult,
  CostBreakdown,
  CostInputs,
  InvestigationSuggestion,
  MachineCalc,
  ShiftDraft,
  ShiftSnapshot,
  StopSegment,
} from './types';

export interface DetectiveXlsxArgs {
  draft: ShiftDraft;
  inputs: CostInputs;
  breakdown: CostBreakdown;
  baseline: ShiftSnapshot | null;
  baselineLabel: string | null;
  baselineBreakdown: CostBreakdown | null;
  anomaly: AnomalyResult;
  suggestion: InvestigationSuggestion;
  generatedAt?: string;
}

const FIXED_ZIP_DATE = new Date('2026-01-01T00:00:00Z');
const UNKNOWN = 'unknown';
const MAX_CELL_TEXT = 32767;

function escapeXmlText(raw: string): string {
  return String(raw ?? '')
    .replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F]/g, '')
    .slice(0, MAX_CELL_TEXT)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&apos;');
}

/** XML-escape formula text (element content: quotes need no escaping). */
function escapeFormulaXml(raw: string): string {
  return String(raw ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;');
}

function colLetter(index: number): string {
  let n = index;
  let out = '';
  while (n > 0) {
    const rem = (n - 1) % 26;
    out = String.fromCharCode(65 + rem) + out;
    n = Math.floor((n - 1) / 26);
  }
  return out;
}

function numText(v: number): string {
  const r = Object.is(v, -0) ? 0 : v;
  return String(r);
}

/** Number when known and finite; the string "unknown" otherwise (narrative text only). */
function knownOrUnknown(v: number | null | undefined): string | number {
  return typeof v === 'number' && Number.isFinite(v) ? v : UNKNOWN;
}

/** Numeric input cell: a finite number, or null (cell omitted = blank). */
function numCell(v: number | null | undefined): number | null {
  return typeof v === 'number' && Number.isFinite(v) ? v : null;
}

function normalizeName(s: string): string {
  return s
    .toLowerCase()
    .replace(/[^\p{L}\p{N}]+/gu, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

interface FormulaCell {
  /** Excel formula without a leading "=". No cached <v> is written. */
  readonly f: string;
}

type CellValue = string | number | null | undefined | FormulaCell;

function isFormulaCell(v: CellValue): v is FormulaCell {
  return typeof v === 'object' && v !== null && typeof (v as FormulaCell).f === 'string';
}

interface SheetRow {
  cells: CellValue[];
  /** Style applied to every cell in the row (0 default, 1 bold, 2 title). */
  style?: number;
}

function buildSheetXml(rows: SheetRow[], colWidths: number[]): string {
  const cols =
    colWidths.length > 0
      ? `<cols>${colWidths
          .map((w, i) => `<col min="${i + 1}" max="${i + 1}" width="${w}" customWidth="1"/>`)
          .join('')}</cols>`
      : '';
  const rowXml: string[] = [];
  rows.forEach((row, rIdx) => {
    const r = rIdx + 1;
    const cells: string[] = [];
    row.cells.forEach((val, cIdx) => {
      if (val === null || val === undefined) return;
      const ref = `${colLetter(cIdx + 1)}${r}`;
      const styleAttr = row.style && row.style > 0 ? ` s="${row.style}"` : '';
      if (isFormulaCell(val)) {
        // Live formula cell: NO cached <v> so Excel recalculates on open.
        cells.push(`<c r="${ref}"${styleAttr}><f>${escapeFormulaXml(val.f)}</f></c>`);
        return;
      }
      if (typeof val === 'number') {
        if (Number.isFinite(val)) {
          cells.push(`<c r="${ref}"${styleAttr}><v>${numText(val)}</v></c>`);
        } else {
          cells.push(`<c r="${ref}"${styleAttr} t="inlineStr"><is><t xml:space="preserve">${UNKNOWN}</t></is></c>`);
        }
      } else {
        const text = String(val);
        if (text === '') return;
        cells.push(
          `<c r="${ref}"${styleAttr} t="inlineStr"><is><t xml:space="preserve">${escapeXmlText(text)}</t></is></c>`,
        );
      }
    });
    if (cells.length > 0) rowXml.push(`<row r="${r}">${cells.join('')}</row>`);
  });
  return (
    '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>' +
    '<worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main">' +
    cols +
    `<sheetData>${rowXml.join('')}</sheetData>` +
    '</worksheet>'
  );
}

// ---------------------------------------------------------------------------
// Live Excel formulas (Excel-2007-safe: IF, AND, OR, ISNUMBER, ROUND, SUM,
// MAX, COUNT, IFERROR only — no _xlfn / OFFSET / INDIRECT / volatile funcs).
// ---------------------------------------------------------------------------

interface CostInputRefs {
  tariff: string;
  margin: string;
  downtime: string;
  shiftLength: string;
}

function rejectRateFormula(r: number): string {
  return `IF(AND(ISNUMBER(C${r}),ISNUMBER(D${r})),IF(C${r}+D${r}>0,ROUND(D${r}/(C${r}+D${r})*100,2),""),"")`;
}

function rejectedLossFormula(r: number, ref: CostInputRefs): string {
  return `IF(AND(ISNUMBER(D${r}),ISNUMBER(${ref.margin})),ROUND(D${r}*${ref.margin},2),"")`;
}

/** Controllable downtime: stop-minute input when stops exist, else MAX(0, shift − runtime). */
function controllableDowntimeExpr(r: number, ref: CostInputRefs): string {
  return `IF(ISNUMBER(F${r}),F${r},IF(AND(ISNUMBER(${ref.shiftLength}),ISNUMBER(B${r})),ROUND(MAX(0,${ref.shiftLength}-B${r}),2),""))`;
}

function downtimeLossFormula(r: number, ref: CostInputRefs): string {
  const ctrl = controllableDowntimeExpr(r, ref);
  // External (G) and unclassified (H) minutes are deliberately NOT referenced.
  return `IF(ISNUMBER(${ctrl}),IF(ISNUMBER(${ref.downtime}),ROUND((${ctrl})/60*${ref.downtime},2),""),"")`;
}

function energyLossFormula(r: number, ref: CostInputRefs): string {
  return `IF(AND(ISNUMBER(E${r}),ISNUMBER(${ref.tariff})),ROUND(E${r}*${ref.tariff},2),"")`;
}

function totalLossFormula(r: number): string {
  return `IF(COUNT(J${r},K${r},L${r})>0,ROUND(SUM(J${r},K${r},L${r}),2),"")`;
}

/** Total downtime minutes: stop sum when stop segments exist, else runtime fallback. */
function downtimeMinutesExpr(r: number, ref: CostInputRefs): string {
  return `IF(ISNUMBER(F${r}),F${r}+IF(ISNUMBER(G${r}),G${r},0)+IF(ISNUMBER(H${r}),H${r},0),IF(AND(ISNUMBER(${ref.shiftLength}),ISNUMBER(B${r})),ROUND(MAX(0,${ref.shiftLength}-B${r}),2),""))`;
}

function extraCostFormula(cur: number, base: number): string {
  return `IF(AND(ISNUMBER(M${cur}),ISNUMBER(M${base}),ISNUMBER(J${cur}),ISNUMBER(K${cur}),ISNUMBER(L${cur}),ISNUMBER(J${base}),ISNUMBER(K${base}),ISNUMBER(L${base})),ROUND(M${cur}-M${base},2),"")`;
}

function rejectDeltaFormula(cur: number, base: number): string {
  return `IF(AND(ISNUMBER(I${cur}),ISNUMBER(I${base})),ROUND(I${cur}-I${base},2),"")`;
}

function downtimeDeltaFormula(cur: number, base: number, ref: CostInputRefs): string {
  const c = downtimeMinutesExpr(cur, ref);
  const b = downtimeMinutesExpr(base, ref);
  return `IF(AND(ISNUMBER(${c}),ISNUMBER(${b})),ROUND((${c})-(${b}),2),"")`;
}

function outputDeltaFormula(cur: number, base: number): string {
  return `IF(AND(ISNUMBER(C${cur}),ISNUMBER(C${base})),ROUND(C${cur}-C${base},2),"")`;
}

function outputDeltaPctFormula(cur: number, base: number): string {
  return `IF(AND(ISNUMBER(C${cur}),ISNUMBER(C${base}),C${base}>0),ROUND((C${cur}-C${base})/C${base}*100,2),"")`;
}

function sumRangeFormula(col: string, first: number, last: number): string {
  const range = `${col}${first}:${col}${last}`;
  return `IF(COUNT(${range})>0,ROUND(SUM(${range}),2),"")`;
}

// ---------------------------------------------------------------------------
// Status texts
// ---------------------------------------------------------------------------

function machineStatus(m: MachineCalc): string {
  const missing = [...m.missing];
  if ((m.unclassifiedDowntimeMin ?? 0) > 0 && !missing.some((x) => /unclassified/i.test(x))) {
    missing.push('Unclassified stop minutes — classify to price');
  }
  if (missing.length) return `unknown — missing: ${missing.join('; ')}`;
  if (!m.complete) return 'unknown — some cost terms are missing';
  return 'complete';
}

function breakdownStatus(b: CostBreakdown): string {
  if (b.complete) return 'complete';
  if (b.missingInputs.length) return `incomplete — missing: ${b.missingInputs.join('; ')}`;
  return 'incomplete — some terms unknown';
}

function extraCostStatus(
  anomaly: AnomalyResult,
  cur: MachineCalc | undefined,
  base: MachineCalc | undefined,
  hasBaseline: boolean,
): string {
  if (anomaly.costDeltaNpr !== null && Number.isFinite(anomaly.costDeltaNpr)) return 'known — live formula';
  if (!hasBaseline) return 'unknown — no baseline supplied';
  if (!cur) return 'unknown — no matching machine row in current shift';
  if (!base) return 'unknown — no matching baseline machine row';
  if (anomaly.costDeltaUnknownReason) return `unknown — ${anomaly.costDeltaUnknownReason}`;
  return 'unknown — missing cost inputs or baseline incomplete';
}

function noPairStatus(curRow: number | null, baseRow: number | null, hasBaseline: boolean): string {
  if (!hasBaseline) return 'unknown — no baseline supplied';
  if (curRow === null) return 'unknown — no matching machine row in current shift';
  if (baseRow === null) return 'unknown — no matching baseline machine row';
  return UNKNOWN;
}

function deltaRejectStatus(cur: MachineCalc | undefined, base: MachineCalc | undefined): string {
  if (cur && base && cur.rejectRatePct !== null && base.rejectRatePct !== null) return 'known — live formula';
  return 'unknown — missing: Output / rejected units';
}

function deltaDowntimeStatus(cur: MachineCalc | undefined, base: MachineCalc | undefined): string {
  if (cur && base && cur.downtimeMin !== null && base.downtimeMin !== null) return 'known — live formula';
  const missing = [...(cur?.missing ?? []), ...(base?.missing ?? [])];
  const labels: string[] = [];
  if (missing.includes('Shift length (min)')) labels.push('Shift length (min)');
  if (missing.includes('Runtime (min)')) labels.push('Runtime (min)');
  if (!labels.length) labels.push('Shift length (min) / Runtime (min)');
  return `unknown — missing: ${Array.from(new Set(labels)).join('; ')}`;
}

function deltaOutputStatus(cur: MachineCalc | undefined, base: MachineCalc | undefined, pct: boolean): string {
  if (cur && base && cur.outputUnits !== null && base.outputUnits !== null) {
    if (pct && !(base.outputUnits > 0)) return 'unknown — baseline output is 0';
    return 'known — live formula';
  }
  return 'unknown — missing: Output units';
}

// ---------------------------------------------------------------------------
// Stop-segment handling for input columns
// ---------------------------------------------------------------------------

/**
 * True when the machine row carries stop segments (so F/G/H hold the summed
 * stop minutes); false when the legacy shift-length − runtime fallback applies
 * (F/G/H left blank so the live formula computes the fallback). External and
 * unclassified minutes can only come from stop segments, so they also mark a
 * stop-based row.
 */
function rowHasStops(stops: ReadonlyArray<StopSegment> | undefined, calc: MachineCalc): boolean {
  if (Array.isArray(stops) && stops.length > 0) return true;
  return (calc.externalDowntimeMin ?? 0) > 0 || (calc.unclassifiedDowntimeMin ?? 0) > 0;
}

const MACHINE_HEADERS = [
  'Machine',
  'Runtime min',
  'Output units',
  'Rejected units',
  'Energy kWh',
  'Controllable stop min',
  'External stop min (not priced)',
  'Unclassified stop min (not priced)',
  'Reject rate %',
  'Rejected loss NPR',
  'Downtime loss NPR',
  'Energy cost change NPR',
  'Total loss NPR',
  'Status',
];

interface ShiftLossLayout {
  rows: SheetRow[];
  inputRef: CostInputRefs;
}

function buildShiftLossRows(args: DetectiveXlsxArgs): ShiftLossLayout {
  const { draft, inputs, breakdown, baseline, baselineLabel, baselineBreakdown, anomaly, suggestion } = args;
  const exportedAt = args.generatedAt ?? new Date().toISOString();
  const rows: SheetRow[] = [];
  const rowNo = (): number => rows.length + 1;
  const blank = (): void => {
    rows.push({ cells: [] });
  };
  const header = (title: string): void => {
    rows.push({ cells: [title], style: 1 });
  };
  const kv = (label: string, value: CellValue): void => {
    rows.push({ cells: [label, value] });
  };

  rows.push({ cells: ['Paper Twin — Shift Loss Detective (confirmed shift)'], style: 2 });
  blank();

  header('Provenance');
  kv('Source', draft.sourceLabel);
  kv('Source kind', draft.source);
  kv('Shift', `${draft.shiftName} / ${draft.date}`);
  kv('Supervisor', draft.supervisor);
  kv('Approved at', draft.approvedAt ?? 'NOT APPROVED');
  kv('Baseline', baselineLabel ?? 'none supplied');
  kv('Exported at', exportedAt);
  blank();

  // Confirmed cost inputs live in fixed labelled cells (B13..B16) referenced
  // by absolute address from every dependent formula. Null = blank cell.
  header('Confirmed inputs');
  const inputRef: CostInputRefs = { tariff: '', margin: '', downtime: '', shiftLength: '' };
  const inputDefs: Array<{ key: keyof CostInputRefs; label: string; value: number | null }> = [
    { key: 'tariff', label: 'Tariff (NPR/kWh)', value: inputs.tariffNprKwh },
    { key: 'margin', label: 'Unit margin (NPR/unit)', value: inputs.unitMarginNpr },
    { key: 'downtime', label: 'Downtime cost (NPR/hr)', value: inputs.downtimeNprHr },
    { key: 'shiftLength', label: 'Shift length (min)', value: inputs.shiftLengthMin },
  ];
  for (const def of inputDefs) {
    const r = rowNo();
    rows.push({ cells: [def.label, numCell(def.value), 'blank = unknown'] });
    inputRef[def.key] = `$B$${r}`;
  }
  blank();

  header('Machines');
  rows.push({ cells: MACHINE_HEADERS, style: 1 });
  const machineRowNumbers: number[] = [];
  breakdown.machines.forEach((m, i) => {
    const r = rowNo();
    machineRowNumbers.push(r);
    const stops = draft.machines[i]?.stops;
    const hasStops = rowHasStops(stops, m);
    rows.push({
      cells: [
        m.machine,
        numCell(m.runtimeMin),
        numCell(m.outputUnits),
        numCell(m.rejectedUnits),
        numCell(m.energyKwh),
        hasStops ? numCell(m.controllableDowntimeMin) : null,
        hasStops ? numCell(m.externalDowntimeMin) : null,
        hasStops ? numCell(m.unclassifiedDowntimeMin) : null,
        { f: rejectRateFormula(r) },
        { f: rejectedLossFormula(r, inputRef) },
        { f: downtimeLossFormula(r, inputRef) },
        { f: energyLossFormula(r, inputRef) },
        { f: totalLossFormula(r) },
        machineStatus(m),
      ],
    });
  });
  const totalCells: CellValue[] = Array.from({ length: MACHINE_HEADERS.length }, () => null);
  totalCells[0] = 'Shift total (known terms)';
  if (machineRowNumbers.length > 0) {
    const first = machineRowNumbers[0];
    const last = machineRowNumbers[machineRowNumbers.length - 1];
    totalCells[9] = { f: sumRangeFormula('J', first, last) };
    totalCells[10] = { f: sumRangeFormula('K', first, last) };
    totalCells[11] = { f: sumRangeFormula('L', first, last) };
    totalCells[12] = { f: sumRangeFormula('M', first, last) };
  }
  totalCells[13] = breakdownStatus(breakdown);
  rows.push({ cells: totalCells });
  blank();

  const baselineRowNumbers: number[] = [];
  if (baselineBreakdown) {
    header('Baseline machines');
    kv('Baseline label', baselineLabel ?? 'none supplied');
    rows.push({ cells: MACHINE_HEADERS, style: 1 });
    baselineBreakdown.machines.forEach((m, i) => {
      const r = rowNo();
      baselineRowNumbers.push(r);
      const stops = baseline?.machines[i]?.stops;
      const hasStops = rowHasStops(stops, m);
      rows.push({
        cells: [
          m.machine,
          numCell(m.runtimeMin),
          numCell(m.outputUnits),
          numCell(m.rejectedUnits),
          numCell(m.energyKwh),
          hasStops ? numCell(m.controllableDowntimeMin) : null,
          hasStops ? numCell(m.externalDowntimeMin) : null,
          hasStops ? numCell(m.unclassifiedDowntimeMin) : null,
          { f: rejectRateFormula(r) },
          { f: rejectedLossFormula(r, inputRef) },
          { f: downtimeLossFormula(r, inputRef) },
          { f: energyLossFormula(r, inputRef) },
          { f: totalLossFormula(r) },
          machineStatus(m),
        ],
      });
    });
    const baseTotalCells: CellValue[] = Array.from({ length: MACHINE_HEADERS.length }, () => null);
    baseTotalCells[0] = 'Baseline total (known terms)';
    if (baselineRowNumbers.length > 0) {
      const first = baselineRowNumbers[0];
      const last = baselineRowNumbers[baselineRowNumbers.length - 1];
      baseTotalCells[9] = { f: sumRangeFormula('J', first, last) };
      baseTotalCells[10] = { f: sumRangeFormula('K', first, last) };
      baseTotalCells[11] = { f: sumRangeFormula('L', first, last) };
      baseTotalCells[12] = { f: sumRangeFormula('M', first, last) };
    }
    baseTotalCells[13] = breakdownStatus(baselineBreakdown);
    rows.push({ cells: baseTotalCells });
    blank();
  }

  // Anomaly vs baseline — live formula cells + status text when unknown.
  const targetName = anomaly.machine ? normalizeName(anomaly.machine) : null;
  const curIdx = targetName ? breakdown.machines.findIndex((m) => normalizeName(m.machine) === targetName) : -1;
  const baseIdx =
    targetName && baselineBreakdown
      ? baselineBreakdown.machines.findIndex((m) => normalizeName(m.machine) === targetName)
      : -1;
  const curRow = curIdx >= 0 ? machineRowNumbers[curIdx] : null;
  const baseRow = baseIdx >= 0 ? baselineRowNumbers[baseIdx] : null;
  const curCalc = curIdx >= 0 ? breakdown.machines[curIdx] : undefined;
  const baseCalc = baselineBreakdown && baseIdx >= 0 ? baselineBreakdown.machines[baseIdx] : undefined;
  const hasBaseline = baselineBreakdown !== null;

  rows.push({ cells: ['Anomaly vs baseline', 'Value (live formula)', 'Status'], style: 1 });
  const anomalyFormulaRow = (label: string, formula: string | null, status: string): void => {
    rows.push({ cells: [label, formula ? { f: formula } : null, status] });
  };
  const pairMissingStatus = noPairStatus(curRow, baseRow, hasBaseline);

  anomalyFormulaRow(
    'Extra cost vs baseline NPR',
    curRow !== null && baseRow !== null ? extraCostFormula(curRow, baseRow) : null,
    extraCostStatus(anomaly, curCalc, baseCalc, hasBaseline),
  );
  anomalyFormulaRow(
    'Reject-rate delta (pp)',
    curRow !== null && baseRow !== null ? rejectDeltaFormula(curRow, baseRow) : null,
    curRow !== null && baseRow !== null ? deltaRejectStatus(curCalc, baseCalc) : pairMissingStatus,
  );
  anomalyFormulaRow(
    'Downtime delta (min)',
    curRow !== null && baseRow !== null ? downtimeDeltaFormula(curRow, baseRow, inputRef) : null,
    curRow !== null && baseRow !== null ? deltaDowntimeStatus(curCalc, baseCalc) : pairMissingStatus,
  );
  anomalyFormulaRow(
    'Output delta (units)',
    curRow !== null && baseRow !== null ? outputDeltaFormula(curRow, baseRow) : null,
    curRow !== null && baseRow !== null ? deltaOutputStatus(curCalc, baseCalc, false) : pairMissingStatus,
  );
  anomalyFormulaRow(
    'Output delta (%)',
    curRow !== null && baseRow !== null ? outputDeltaPctFormula(curRow, baseRow) : null,
    curRow !== null && baseRow !== null ? deltaOutputStatus(curCalc, baseCalc, true) : pairMissingStatus,
  );
  blank();

  header('Most important supported anomaly');
  kv('Kind', anomaly.kind);
  kv('Machine', anomaly.machine ?? 'none');
  kv('Headline', anomaly.headline);
  kv('Metric', anomaly.unit ? `${anomaly.metricLabel} (${anomaly.unit})` : anomaly.metricLabel);
  kv('Current', knownOrUnknown(anomaly.current));
  kv('Baseline', knownOrUnknown(anomaly.baseline));
  kv('Delta', knownOrUnknown(anomaly.delta));
  kv('Delta %', knownOrUnknown(anomaly.deltaPct));
  if (anomaly.costDeltaNpr !== null && Number.isFinite(anomaly.costDeltaNpr)) {
    kv('Cost delta NPR', anomaly.costDeltaNpr);
  } else {
    const reason = anomaly.costDeltaUnknownReason ? ` — ${anomaly.costDeltaUnknownReason}` : '';
    kv('Cost delta NPR', `${UNKNOWN}${reason}`);
  }
  if (anomaly.costDeltaFormula) kv('Cost delta formula', anomaly.costDeltaFormula);
  if (anomaly.claim) {
    kv('Claim rule n (matching priors)', anomaly.claim.n);
    kv('Claim rule crossing', anomaly.claim.crossing ? 'yes' : 'no');
    kv(
      'Claim rule material',
      anomaly.claim.material === null
        ? 'unknown — cost inputs incomplete'
        : anomaly.claim.material
          ? 'yes'
          : 'no',
    );
  }
  kv('Source', anomaly.source);
  kv('Evidence quote', anomaly.evidenceQuote || '(none)');
  kv('Confidence score', knownOrUnknown(anomaly.confidence.score));
  kv('Confidence label', anomaly.confidence.label);
  kv('Confidence basis', anomaly.confidence.basis);
  kv('Unknowns', anomaly.unknowns.length ? anomaly.unknowns.join('; ') : '(none)');
  blank();

  header('Formulas');
  for (const line of anomaly.formulaLines) rows.push({ cells: [line] });
  blank();

  header('Investigation suggestion (supervisor review required)');
  kv('Suggestion', suggestion.text);
  kv('Safety', suggestion.safety);
  blank();

  rows.push({
    cells: [
      'Values marked unknown were not supplied and were NOT estimated. AI extraction is a draft; only supervisor-approved values are used in cost maths. Formulas are live: edit a confirmed input cell and dependent cells recalculate (no cached values are trusted).',
    ],
  });

  return { rows, inputRef };
}

function buildFormulasNotesRows(args: DetectiveXlsxArgs, inputRef: CostInputRefs): SheetRow[] {
  const { draft, anomaly } = args;
  const formulaLines: string[] = [
    'Reject rate % = Rejected units ÷ (Output units + Rejected units) × 100',
    'Controllable downtime min = sum of controllable stop minutes (breakdown, material_wait, changeover) when stop segments exist; else MAX(0, Shift length min − Runtime min) fallback',
    'Downtime min = Controllable stop min + External stop min + Unclassified stop min (when stop segments exist), else MAX(0, Shift length min − Runtime min)',
    'Downtime loss NPR = (Downtime min ÷ 60) × Downtime cost NPR/hr',
    'Downtime loss NPR prices controllable downtime only — External stop min (power_cut, planned) and Unclassified stop min are never priced.',
    'Rejected loss NPR = Rejected units × Unit margin NPR/unit',
    'Energy loss NPR = Energy kWh × Tariff NPR/kWh',
    'Total loss NPR = Sum of known loss terms (rejected + downtime + energy); unknown terms are excluded, never estimated',
    'Cost delta NPR = Current supported loss − Baseline supported loss (only when every required cost input is known)',
    'Extra cost vs baseline NPR = Current total loss NPR − Baseline total loss NPR (only when both machines have every cost term known)',
    'Delta reject-rate pp = Current reject rate % − Baseline reject rate %; Delta downtime min = Current downtime min − Baseline downtime min; Delta output units / % = Current output − Baseline output (and ÷ Baseline output × 100)',
    'Stop-reason pricing rule: controllable reasons (breakdown, material_wait, changeover) are priced into downtime loss; external reasons (power_cut, planned) are shown but NEVER priced; unclassified minutes are unpriced and block supervisor approval until classified.',
    `Claim rule constants: min matching prior baselines n = ${CLAIM_RULE.minBaselines}; max prior shifts = ${CLAIM_RULE.maxPriorShifts}; reject ratio = ${CLAIM_RULE.rejectRatio}×; materiality = NPR ${CLAIM_RULE.materialityNpr} or ${CLAIM_RULE.materialityPct}% of baseline cost.`,
    `Claim rule crossing thresholds: reject Δ ≥ +${numText(THRESHOLDS.rejectDeltaPp)} pp AND current ≥ ${CLAIM_RULE.rejectRatio}× baseline; OR downtime Δ ≥ +${numText(THRESHOLDS.downtimeDeltaMin)} min; OR output shortfall ≤ −${numText(THRESHOLDS.outputShortfallPct)}%.`,
    `Anomaly thresholds: reject rate delta ≥ ${numText(anomaly.thresholds.rejectDeltaPp)} percentage points; downtime delta ≥ ${numText(anomaly.thresholds.downtimeDeltaMin)} min; output shortfall ≥ ${numText(anomaly.thresholds.outputShortfallPct)}%`,
    `Confidence heuristic: score ${numText(anomaly.confidence.score)} (${anomaly.confidence.label}) — ${anomaly.confidence.basis}. This is a heuristic, not a statistical probability.`,
    `Cost inputs are fixed cells: Tariff ${inputRef.tariff}, Unit margin ${inputRef.margin}, Downtime cost ${inputRef.downtime}, Shift length ${inputRef.shiftLength}. Edit one input cell and dependent formulas recalculate (fullCalcOnLoad; no cached values are trusted).`,
  ];
  if (anomaly.costDeltaFormula) formulaLines.push(`Cost delta substitution: ${anomaly.costDeltaFormula}`);
  const noteLines: string[] = [
    'Unknown inputs are left blank (never 0) and the adjacent Status column says what is missing; unknown values are never estimated or imputed.',
    'Controllable stop min is left blank when no stop segments were recorded; the downtime formula then falls back to MAX(0, Shift length min − Runtime min).',
  ];
  if (draft.source === 'synthetic-sample') {
    noteLines.push('Disclaimer: this workbook uses synthetic sample data — it is NOT a real factory log.');
  }
  const rows: SheetRow[] = [{ cells: ['Formulas & Notes'], style: 2 }, { cells: [] }];
  rows.push({ cells: ['Formulas'], style: 1 });
  for (const line of formulaLines) rows.push({ cells: [line] });
  rows.push({ cells: [] });
  rows.push({ cells: ['Notes'], style: 1 });
  for (const line of noteLines) rows.push({ cells: [line] });
  return rows;
}

function contentTypesXml(): string {
  return (
    '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>' +
    '<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types">' +
    '<Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/>' +
    '<Default Extension="xml" ContentType="application/xml"/>' +
    '<Override PartName="/xl/workbook.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml"/>' +
    '<Override PartName="/xl/worksheets/sheet1.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml"/>' +
    '<Override PartName="/xl/worksheets/sheet2.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml"/>' +
    '<Override PartName="/xl/styles.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.styles+xml"/>' +
    '</Types>'
  );
}

function rootRelsXml(): string {
  return (
    '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>' +
    '<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">' +
    '<Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="xl/workbook.xml"/>' +
    '</Relationships>'
  );
}

function workbookXml(): string {
  return (
    '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>' +
    '<workbook xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships">' +
    '<sheets>' +
    '<sheet name="Shift Loss" sheetId="1" r:id="rId1"/>' +
    '<sheet name="Formulas &amp; Notes" sheetId="2" r:id="rId2"/>' +
    '</sheets>' +
    '<calcPr calcMode="auto" fullCalcOnLoad="1" forceFullCalc="1"/>' +
    '</workbook>'
  );
}

function workbookRelsXml(): string {
  return (
    '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>' +
    '<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">' +
    '<Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/worksheet" Target="worksheets/sheet1.xml"/>' +
    '<Relationship Id="rId2" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/worksheet" Target="worksheets/sheet2.xml"/>' +
    '<Relationship Id="rId3" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/styles" Target="styles.xml"/>' +
    '</Relationships>'
  );
}

function stylesXml(): string {
  return (
    '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>' +
    '<styleSheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main">' +
    '<fonts count="3">' +
    '<font><sz val="11"/><name val="Calibri"/><family val="2"/></font>' +
    '<font><b/><sz val="11"/><name val="Calibri"/><family val="2"/></font>' +
    '<font><b/><sz val="14"/><name val="Calibri"/><family val="2"/></font>' +
    '</fonts>' +
    '<fills count="2">' +
    '<fill><patternFill patternType="none"/></fill>' +
    '<fill><patternFill patternType="gray125"/></fill>' +
    '</fills>' +
    '<borders count="1"><border><left/><right/><top/><bottom/><diagonal/></border></borders>' +
    '<cellStyleXfs count="1"><xf numFmtId="0" fontId="0" fillId="0" borderId="0"/></cellStyleXfs>' +
    '<cellXfs count="3">' +
    '<xf numFmtId="0" fontId="0" fillId="0" borderId="0" xfId="0"/>' +
    '<xf numFmtId="0" fontId="1" fillId="0" borderId="0" xfId="0" applyFont="1"/>' +
    '<xf numFmtId="0" fontId="2" fillId="0" borderId="0" xfId="0" applyFont="1"/>' +
    '</cellXfs>' +
    '<cellStyles count="1"><cellStyle name="Normal" xfId="0" builtinId="0"/></cellStyles>' +
    '<dxfs count="0"/>' +
    '<tableStyles count="0" defaultTableStyle="TableStyleMedium2" defaultPivotStyle="PivotStyleLight16"/>' +
    '</styleSheet>'
  );
}

export async function buildDetectiveXlsx(args: DetectiveXlsxArgs): Promise<Uint8Array> {
  const layout = buildShiftLossRows(args);
  const sheet1 = buildSheetXml(layout.rows, [34, 12, 12, 12, 12, 16, 16, 18, 12, 16, 16, 18, 16, 46]);
  const sheet2 = buildSheetXml(buildFormulasNotesRows(args, layout.inputRef), [120]);

  const parts: Array<[string, string]> = [
    ['[Content_Types].xml', contentTypesXml()],
    ['_rels/.rels', rootRelsXml()],
    ['xl/workbook.xml', workbookXml()],
    ['xl/_rels/workbook.xml.rels', workbookRelsXml()],
    ['xl/styles.xml', stylesXml()],
    ['xl/worksheets/sheet1.xml', sheet1],
    ['xl/worksheets/sheet2.xml', sheet2],
  ];

  const zip = new JSZip();
  for (const [path, content] of parts) {
    zip.file(path, content, { date: FIXED_ZIP_DATE, createFolders: false });
  }
  // Pin every entry date so identical args produce byte-identical output.
  zip.forEach((_path, entry) => {
    entry.date = FIXED_ZIP_DATE;
  });

  return zip.generateAsync({
    type: 'uint8array',
    compression: 'DEFLATE',
    compressionOptions: { level: 6 },
    mimeType: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
  });
}

function asciiSlug(raw: string, fallback: string): string {
  const s = String(raw ?? '')
    .normalize('NFKD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 48);
  return s || fallback;
}

export function detectiveXlsxFilename(draft: ShiftDraft): string {
  const shift = asciiSlug(draft.shiftName, 'shift');
  const date = String(draft.date ?? '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '');
  return `paper-twin-shift-loss-${shift}${date ? `-${date}` : ''}.xlsx`;
}

export function downloadBytes(bytes: Uint8Array, filename: string, mime?: string): void {
  if (typeof document === 'undefined') return;
  const copy = new Uint8Array(bytes.length);
  copy.set(bytes);
  const blob = new Blob([copy], {
    type: mime ?? 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
  });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  a.style.display = 'none';
  document.body.appendChild(a);
  a.click();
  setTimeout(() => {
    a.remove();
    URL.revokeObjectURL(url);
  }, 1500);
}

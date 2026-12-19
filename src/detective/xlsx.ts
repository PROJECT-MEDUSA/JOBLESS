/**
 * Shift Loss Detective — minimal deterministic .xlsx writer.
 *
 * A small, dependency-light single-file export (JSZip only): two sheets,
 * inline strings, numeric cells, three cell styles, fixed zip timestamps.
 * Unknown values are written as the literal text "unknown" — never estimated.
 */
import JSZip from 'jszip';
import type {
  AnomalyResult,
  CostBreakdown,
  CostInputs,
  InvestigationSuggestion,
  MachineCalc,
  ShiftDraft,
  ShiftSnapshot,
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

/** Number when known and finite; the string "unknown" otherwise. */
function knownOrUnknown(v: number | null | undefined): string | number {
  return typeof v === 'number' && Number.isFinite(v) ? v : UNKNOWN;
}

type CellValue = string | number | null | undefined;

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

const MACHINE_HEADERS = [
  'Machine',
  'Runtime min',
  'Output units',
  'Rejected units',
  'Reject rate %',
  'Downtime min',
  'Rejected loss NPR',
  'Downtime loss NPR',
  'Energy loss NPR',
  'Total loss NPR',
  'Missing inputs',
];

function machineRow(m: MachineCalc): CellValue[] {
  return [
    m.machine,
    knownOrUnknown(m.runtimeMin),
    knownOrUnknown(m.outputUnits),
    knownOrUnknown(m.rejectedUnits),
    knownOrUnknown(m.rejectRatePct),
    knownOrUnknown(m.downtimeMin),
    knownOrUnknown(m.rejectedLossNpr),
    knownOrUnknown(m.downtimeLossNpr),
    knownOrUnknown(m.energyLossNpr),
    knownOrUnknown(m.totalLossNpr),
    m.missing.length ? m.missing.join('; ') : '(none)',
  ];
}

function buildShiftLossRows(args: DetectiveXlsxArgs): SheetRow[] {
  const { draft, inputs, breakdown, baselineLabel, baselineBreakdown, anomaly, suggestion } = args;
  const exportedAt = args.generatedAt ?? new Date().toISOString();
  const rows: SheetRow[] = [];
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

  header('Confirmed inputs');
  kv('Tariff (NPR/kWh)', knownOrUnknown(inputs.tariffNprKwh));
  kv('Unit margin (NPR/unit)', knownOrUnknown(inputs.unitMarginNpr));
  kv('Downtime cost (NPR/hr)', knownOrUnknown(inputs.downtimeNprHr));
  kv('Shift length (min)', knownOrUnknown(inputs.shiftLengthMin));
  blank();

  header('Machines');
  rows.push({ cells: MACHINE_HEADERS, style: 1 });
  for (const m of breakdown.machines) rows.push({ cells: machineRow(m) });
  blank();

  header('Shift total');
  kv('Total shift loss (known terms)', knownOrUnknown(breakdown.totalLossNpr));
  kv('Complete', breakdown.complete ? 'yes' : 'no');
  kv('Missing cost inputs', breakdown.missingInputs.length ? breakdown.missingInputs.join('; ') : '(none)');
  blank();

  if (baselineBreakdown) {
    header('Baseline machines');
    kv('Baseline label', baselineLabel ?? 'none supplied');
    rows.push({ cells: MACHINE_HEADERS, style: 1 });
    for (const m of baselineBreakdown.machines) rows.push({ cells: machineRow(m) });
    kv('Baseline total loss (known terms)', knownOrUnknown(baselineBreakdown.totalLossNpr));
    kv('Baseline complete', baselineBreakdown.complete ? 'yes' : 'no');
    blank();
  }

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
      'Values marked unknown were not supplied and were NOT estimated. AI extraction is a draft; only supervisor-approved values are used in cost maths.',
    ],
  });

  return rows;
}

function buildFormulasNotesRows(args: DetectiveXlsxArgs): SheetRow[] {
  const { draft, anomaly } = args;
  const lines: string[] = [
    'Reject rate % = Rejected units ÷ (Output units + Rejected units) × 100',
    'Downtime min = max(0, Shift length min − Runtime min)',
    'Rejected loss NPR = Rejected units × Unit margin NPR/unit',
    'Downtime loss NPR = (Downtime min ÷ 60) × Downtime cost NPR/hr',
    'Energy loss NPR = Energy kWh × Tariff NPR/kWh',
    'Total loss NPR = Sum of known loss terms (rejected + downtime + energy); unknown terms are excluded, never estimated',
    'Cost delta NPR = Current supported loss − Baseline supported loss (only when every required cost input is known)',
    `Anomaly thresholds: reject rate delta ≥ ${numText(anomaly.thresholds.rejectDeltaPp)} percentage points; downtime delta ≥ ${numText(anomaly.thresholds.downtimeDeltaMin)} min; output shortfall ≥ ${numText(anomaly.thresholds.outputShortfallPct)}%`,
    `Confidence heuristic: score ${numText(anomaly.confidence.score)} (${anomaly.confidence.label}) — ${anomaly.confidence.basis}. This is a heuristic, not a statistical probability.`,
    'Unknown values are written as "unknown" and are never estimated or imputed.',
  ];
  if (anomaly.costDeltaFormula) lines.push(`Cost delta substitution: ${anomaly.costDeltaFormula}`);
  if (draft.source === 'synthetic-sample') {
    lines.push('Disclaimer: this workbook uses synthetic sample data — it is NOT a real factory log.');
  }
  const rows: SheetRow[] = [{ cells: ['Formulas & Notes'], style: 2 }, { cells: [] }];
  rows.push({ cells: ['Formulas'], style: 1 });
  for (const line of lines.slice(0, 10)) rows.push({ cells: [line] });
  if (lines.length > 10) {
    rows.push({ cells: [] });
    rows.push({ cells: ['Notes'], style: 1 });
    for (const line of lines.slice(10)) rows.push({ cells: [line] });
  }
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
  const sheet1 = buildSheetXml(buildShiftLossRows(args), [40, 18, 16, 16, 14, 14, 18, 18, 16, 16, 32]);
  const sheet2 = buildSheetXml(buildFormulasNotesRows(args), [120]);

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

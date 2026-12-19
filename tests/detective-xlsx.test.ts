import { describe, expect, it } from 'vitest';
import { JSDOM } from 'jsdom';
import JSZip from 'jszip';
import { buildDetectiveXlsx, detectiveXlsxFilename, type DetectiveXlsxArgs } from '../src/detective/xlsx';
import { CLAIM_RULE, computeCosts, detectAnomaly, suggestionFor } from '../src/detective/engine';
import type {
  AnomalyResult,
  CostBreakdown,
  CostInputs,
  InvestigationSuggestion,
  MachineCalc,
  ShiftDraft,
  ShiftMachineRow,
  ShiftSnapshot,
  StopSegment,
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

function makeMachineRow(
  machine: string,
  runtimeMin: number | null,
  outputUnits: number | null,
  rejectedUnits: number | null,
  energyKwh: number | null,
  stops?: StopSegment[],
): ShiftMachineRow {
  return {
    key: machine,
    machine,
    runtimeMin,
    outputUnits,
    rejectedUnits,
    energyKwh,
    confidence: { machine: 0.95, runtimeMin: 0.9, outputUnits: 0.9, rejectedUnits: 0.9, energyKwh: 0.9 },
    quotes: {
      machine,
      runtimeMin: String(runtimeMin ?? ''),
      outputUnits: String(outputUnits ?? ''),
      rejectedUnits: String(rejectedUnits ?? ''),
      energyKwh: String(energyKwh ?? ''),
    },
    corrected: [],
    ...(stops ? { stops } : {}),
  };
}

/** Full-inputs fixture whose costs come straight from computeCosts (Blow Moulder 1). */
function makeEngineFixture(): DetectiveXlsxArgs {
  const inputs: CostInputs = {
    tariffNprKwh: 8.55,
    unitMarginNpr: 12,
    downtimeNprHr: 900,
    shiftLengthMin: 480,
  };
  const draft: ShiftDraft = {
    source: 'manual',
    sourceLabel: 'Entered by hand — test fixture',
    imageUrl: null,
    date: '2026-12-19',
    shiftName: 'Night',
    supervisor: 'R. Thapa',
    shiftLengthMin: 480,
    machines: [makeMachineRow('Blow Moulder 1', 428, 4320, 372, 448)],
    notes: [],
    overallConfidence: 0.9,
    warnings: [],
    approved: true,
    approvedAt: '2026-12-19T10:00:00.000Z',
  };
  const baseline: ShiftSnapshot = {
    label: 'Morning shift baseline',
    origin: 'saved-confirmed',
    shiftLengthMin: 480,
    machines: [{ machine: 'Blow Moulder 1', runtimeMin: 470, outputUnits: 4800, rejectedUnits: 96, energyKwh: 412 }],
  };
  const breakdown = computeCosts(draft.machines, inputs);
  const baselineBreakdown = computeCosts(baseline.machines, inputs);
  const anomaly = detectAnomaly({ draft, baseline, inputs, baselineLabel: baseline.label });
  return {
    draft,
    inputs,
    breakdown,
    baseline,
    baselineLabel: baseline.label,
    baselineBreakdown,
    anomaly,
    suggestion: suggestionFor(anomaly),
    generatedAt: '2026-12-19T11:00:00.000Z',
  };
}

/** Fixture with stop segments: controllable priced, external/unclassified never priced. */
function makeStopsFixture(): DetectiveXlsxArgs {
  const inputs: CostInputs = {
    tariffNprKwh: 10,
    unitMarginNpr: 5,
    downtimeNprHr: 600,
    shiftLengthMin: 480,
  };
  const stops: StopSegment[] = [
    { reason: 'breakdown', minutes: 25 },
    { reason: 'material_wait', minutes: 5 },
    { reason: 'power_cut', minutes: 40 },
    { reason: 'planned', minutes: 10 },
    { reason: 'unclassified', minutes: 5 },
  ];
  const draft: ShiftDraft = {
    source: 'manual',
    sourceLabel: 'Entered by hand — stops fixture',
    imageUrl: null,
    date: '2026-12-19',
    shiftName: 'Night',
    supervisor: 'R. Thapa',
    shiftLengthMin: 480,
    machines: [makeMachineRow('Blow Moulder 1', 428, 4320, 372, 100, stops)],
    notes: [],
    overallConfidence: 0.9,
    warnings: [],
    approved: false,
    approvedAt: null,
  };
  const breakdown = computeCosts(draft.machines, inputs);
  const anomaly = detectAnomaly({ draft, baseline: null, inputs });
  return {
    draft,
    inputs,
    breakdown,
    baseline: null,
    baselineLabel: null,
    baselineBreakdown: null,
    anomaly,
    suggestion: suggestionFor(anomaly),
    generatedAt: '2026-12-19T11:00:00.000Z',
  };
}

async function readPart(bytes: Uint8Array, path: string): Promise<string> {
  const zip = await JSZip.loadAsync(bytes);
  const file = zip.file(path);
  if (!file) throw new Error(`missing part ${path}`);
  return file.async('string');
}

// ---------------------------------------------------------------------------
// Tiny deterministic Excel-formula evaluator for the generated sheet.
// Supports the subset the Detective workbook uses (cell refs, ranges,
// arithmetic, comparisons, strings, IF/IFERROR/AND/OR/ISNUMBER/ROUND/SUM/MAX/COUNT).
// ---------------------------------------------------------------------------

interface SheetCellDef {
  f?: string;
  v?: string;
  inline?: string;
}

function decodeXml(raw: string): string {
  return raw
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&apos;/g, "'")
    .replace(/&amp;/g, '&');
}

function parseSheetCells(xml: string): Map<string, SheetCellDef> {
  const cells = new Map<string, SheetCellDef>();
  const cellRe = /<c\b([^>]*?)(?:\/>|>([\s\S]*?)<\/c>)/g;
  let m: RegExpExecArray | null;
  while ((m = cellRe.exec(xml))) {
    const attrs = m[1] ?? '';
    const ref = /\br="([A-Z]+\d+)"/.exec(attrs)?.[1];
    if (!ref) continue;
    const inner = m[2] ?? '';
    const def: SheetCellDef = {};
    const fm = /<f\b[^>]*>([\s\S]*?)<\/f>/.exec(inner);
    if (fm) def.f = decodeXml(fm[1]);
    const vm = /<v\b[^>]*>([\s\S]*?)<\/v>/.exec(inner);
    if (vm) def.v = decodeXml(vm[1]);
    const im = /<t\b[^>]*>([\s\S]*?)<\/t>/.exec(inner);
    if (im) def.inline = decodeXml(im[1]);
    cells.set(ref, def);
  }
  return cells;
}

interface FormulaCellInfo {
  ref: string;
  f: string;
  inner: string;
  attrs: string;
}

function formulaCells(xml: string): FormulaCellInfo[] {
  const out: FormulaCellInfo[] = [];
  const re = /<c\b([^>]*?)>([\s\S]*?)<\/c>/g;
  let m: RegExpExecArray | null;
  while ((m = re.exec(xml))) {
    const inner = m[2] ?? '';
    if (!/<f\b/.test(inner)) continue;
    const attrs = m[1] ?? '';
    const ref = /\br="([A-Z]+\d+)"/.exec(attrs)?.[1] ?? '';
    const fm = /<f\b[^>]*>([\s\S]*?)<\/f>/.exec(inner);
    out.push({ ref, f: decodeXml(fm?.[1] ?? ''), inner, attrs });
  }
  return out;
}

function rowsWithLabel(cells: Map<string, SheetCellDef>, label: string): number[] {
  const rows: number[] = [];
  for (const [ref, def] of cells) {
    const m = /^A(\d+)$/.exec(ref);
    if (m && def.inline === label) rows.push(Number(m[1]));
  }
  return rows.sort((a, b) => a - b);
}

function findRowByLabel(cells: Map<string, SheetCellDef>, label: string): number {
  const rows = rowsWithLabel(cells, label);
  if (!rows.length) throw new Error(`label not found: ${label}`);
  return rows[0];
}

type Scalar = number | string | boolean;
interface RangeVal {
  __range: true;
  a: string;
  b: string;
}
type EvalVal = Scalar | RangeVal;
type EvalNode =
  | { k: 'num'; v: number }
  | { k: 'str'; v: string }
  | { k: 'ref'; ref: string }
  | { k: 'range'; a: string; b: string }
  | { k: 'un'; op: string; x: EvalNode }
  | { k: 'bin'; op: string; l: EvalNode; r: EvalNode }
  | { k: 'call'; name: string; args: EvalNode[] };

function isRange(v: EvalVal): v is RangeVal {
  return typeof v === 'object' && v !== null && (v as RangeVal).__range === true;
}

function evalToNum(v: EvalVal): number {
  if (isRange(v)) throw new Error('range used as scalar');
  if (typeof v === 'number') return v;
  if (typeof v === 'boolean') return v ? 1 : 0;
  const t = String(v).trim().replace(/,/g, '');
  if (t === '') return 0;
  const n = Number(t);
  if (!Number.isFinite(n)) throw new Error(`#VALUE! ${String(v)}`);
  return n;
}

function evalToStr(v: EvalVal): string {
  if (isRange(v)) throw new Error('range used as text');
  if (typeof v === 'boolean') return v ? 'TRUE' : 'FALSE';
  return String(v);
}

function evalTruthy(v: EvalVal): boolean {
  if (isRange(v)) throw new Error('range used as condition');
  if (typeof v === 'boolean') return v;
  if (typeof v === 'number') return v !== 0;
  return v !== '' && v.toUpperCase() !== 'FALSE';
}

function roundExcel(x: number, digits: number): number {
  const f = Math.pow(10, digits);
  const y = Math.abs(x) * f;
  const r = Math.floor(y + 0.5 + 1e-9) / f;
  return x < 0 ? -r : r;
}

function splitCellRef(ref: string): { col: number; row: number } {
  const m = /^([A-Z]+)(\d+)$/.exec(ref.replace(/\$/g, '').toUpperCase());
  if (!m) throw new Error(`Bad ref ${ref}`);
  let col = 0;
  for (const ch of m[1]) col = col * 26 + (ch.charCodeAt(0) - 64);
  return { col, row: Number(m[2]) };
}

function colToLetters(n: number): string {
  let s = '';
  let x = n;
  while (x > 0) {
    const r = (x - 1) % 26;
    s = String.fromCharCode(65 + r) + s;
    x = Math.floor((x - 1) / 26);
  }
  return s;
}

class MiniEvaluator {
  private cells: Map<string, SheetCellDef>;
  private overrides = new Map<string, number>();
  private memo = new Map<string, Scalar>();
  private visiting = new Set<string>();

  constructor(cells: Map<string, SheetCellDef>, overrides: Record<string, number> = {}) {
    this.cells = cells;
    for (const [k, v] of Object.entries(overrides)) this.overrides.set(k.replace(/\$/g, '').toUpperCase(), v);
  }

  cell(ref: string): Scalar {
    const clean = ref.replace(/\$/g, '').toUpperCase();
    if (this.overrides.has(clean)) return this.overrides.get(clean)!;
    if (this.memo.has(clean)) return this.memo.get(clean)!;
    if (this.visiting.has(clean)) throw new Error(`circular reference ${clean}`);
    const def = this.cells.get(clean);
    let out: Scalar = '';
    if (def) {
      if (def.f !== undefined) {
        this.visiting.add(clean);
        try {
          out = this.evalFormula(def.f);
        } finally {
          this.visiting.delete(clean);
        }
      } else if (def.inline !== undefined) {
        out = def.inline;
      } else if (def.v !== undefined && def.v !== '') {
        const n = Number(def.v);
        out = Number.isFinite(n) ? n : def.v;
      } else {
        out = '';
      }
    }
    this.memo.set(clean, out);
    return out;
  }

  private scalar(v: EvalVal): Scalar {
    if (isRange(v)) throw new Error('range used as scalar');
    return v;
  }

  private rangeValues(r: RangeVal): Scalar[] {
    const a = splitCellRef(r.a);
    const b = splitCellRef(r.b);
    const c1 = Math.min(a.col, b.col);
    const c2 = Math.max(a.col, b.col);
    const r1 = Math.min(a.row, b.row);
    const r2 = Math.max(a.row, b.row);
    const out: Scalar[] = [];
    for (let row = r1; row <= r2; row++) {
      for (let col = c1; col <= c2; col++) out.push(this.cell(`${colToLetters(col)}${row}`));
    }
    return out;
  }

  private evalFormula(src: string): Scalar {
    let i = 0;
    const ws = (): void => {
      while (i < src.length && /\s/.test(src[i])) i++;
    };
    const peek = (): string => src[i] ?? '';
    const fail = (msg: string): never => {
      throw new Error(`${msg} at ${i} in "${src.slice(0, 80)}"`);
    };

    function parseExpr(): EvalNode {
      return parseCmp();
    }
    function parseCmp(): EvalNode {
      let left = parseConcat();
      for (;;) {
        ws();
        const two = src.slice(i, i + 2);
        const ch = peek();
        let op = '';
        if (two === '<>' || two === '<=' || two === '>=') op = two;
        else if (ch === '=' || ch === '<' || ch === '>') op = ch;
        if (!op) return left;
        i += op.length;
        left = { k: 'bin', op, l: left, r: parseConcat() };
      }
    }
    function parseConcat(): EvalNode {
      let left = parseAdd();
      for (;;) {
        ws();
        if (peek() === '&') {
          i++;
          left = { k: 'bin', op: '&', l: left, r: parseAdd() };
        } else return left;
      }
    }
    function parseAdd(): EvalNode {
      let left = parseMul();
      for (;;) {
        ws();
        const ch = peek();
        if (ch === '+' || ch === '-') {
          i++;
          left = { k: 'bin', op: ch, l: left, r: parseMul() };
        } else return left;
      }
    }
    function parseMul(): EvalNode {
      let left = parsePow();
      for (;;) {
        ws();
        const ch = peek();
        if (ch === '*' || ch === '/') {
          i++;
          left = { k: 'bin', op: ch, l: left, r: parsePow() };
        } else return left;
      }
    }
    function parsePow(): EvalNode {
      let left = parseUnary();
      for (;;) {
        ws();
        if (peek() === '^') {
          i++;
          left = { k: 'bin', op: '^', l: left, r: parseUnary() };
        } else return left;
      }
    }
    function parseUnary(): EvalNode {
      ws();
      const ch = peek();
      if (ch === '-' || ch === '+') {
        i++;
        const x = parseUnary();
        return ch === '-' ? { k: 'un', op: '-', x } : x;
      }
      return parsePostfix();
    }
    function parsePostfix(): EvalNode {
      let node = parsePrimary();
      for (;;) {
        ws();
        if (peek() === '%') {
          i++;
          node = { k: 'un', op: '%', x: node };
        } else return node;
      }
    }
    function parsePrimary(): EvalNode {
      ws();
      const ch = peek();
      if (ch === '(') {
        i++;
        const x = parseExpr();
        ws();
        if (peek() !== ')') fail('Expected )');
        i++;
        return x;
      }
      if (ch === '"') {
        i++;
        let out = '';
        while (i < src.length) {
          if (src[i] === '"') {
            if (src[i + 1] === '"') {
              out += '"';
              i += 2;
              continue;
            }
            i++;
            break;
          }
          out += src[i++];
        }
        return { k: 'str', v: out };
      }
      if (/[0-9.]/.test(ch)) {
        const m = /^[0-9]*\.?[0-9]+(?:[eE][-+]?[0-9]+)?/.exec(src.slice(i));
        if (!m) return fail('Bad number');
        i += m[0].length;
        return { k: 'num', v: Number(m[0]) };
      }
      const refM = /^(\$?[A-Za-z]{1,3}\$?[0-9]+)/.exec(src.slice(i));
      if (refM) {
        const first = refM[1].replace(/\$/g, '').toUpperCase();
        i += refM[1].length;
        ws();
        if (peek() === ':') {
          i++;
          ws();
          const secondM = /^\$?([A-Za-z]{1,3})\$?([0-9]+)/.exec(src.slice(i));
          if (!secondM) return fail('Bad range end');
          i += secondM[0].length;
          return { k: 'range', a: first, b: `${secondM[1].toUpperCase()}${secondM[2]}` };
        }
        return { k: 'ref', ref: first };
      }
      const fnM = /^([A-Za-z_][A-Za-z0-9_.]*)/.exec(src.slice(i));
      if (!fnM) return fail('Unexpected token');
      const name = fnM[1].toUpperCase();
      i += fnM[1].length;
      ws();
      if (peek() !== '(') return fail(`Unknown name ${name}`);
      i++;
      const args: EvalNode[] = [];
      ws();
      if (peek() === ')') {
        i++;
        return { k: 'call', name, args };
      }
      for (;;) {
        args.push(parseExpr());
        ws();
        if (peek() === ',') {
          i++;
          continue;
        }
        if (peek() === ')') {
          i++;
          break;
        }
        fail('Expected , or )');
      }
      return { k: 'call', name, args };
    }

    const ast = parseExpr();
    ws();
    if (i < src.length) fail('Trailing input');
    return this.scalar(this.evalNode(ast));
  }

  private evalNode(node: EvalNode): EvalVal {
    switch (node.k) {
      case 'num':
        return node.v;
      case 'str':
        return node.v;
      case 'ref':
        return this.cell(node.ref);
      case 'range':
        return { __range: true, a: node.a, b: node.b };
      case 'un':
        if (node.op === '%') return evalToNum(this.evalNode(node.x)) / 100;
        return -evalToNum(this.evalNode(node.x));
      case 'bin': {
        const l = this.evalNode(node.l);
        const r = this.evalNode(node.r);
        if (node.op === '&') return evalToStr(l) + evalToStr(r);
        if (node.op === '=' || node.op === '<>') {
          const texty = typeof l === 'string' || typeof r === 'string';
          const eq = texty
            ? evalToStr(l).toLowerCase() === evalToStr(r).toLowerCase()
            : Math.abs(evalToNum(l) - evalToNum(r)) < 1e-9;
          return node.op === '=' ? eq : !eq;
        }
        const a = evalToNum(l);
        const b = evalToNum(r);
        switch (node.op) {
          case '+':
            return a + b;
          case '-':
            return a - b;
          case '*':
            return a * b;
          case '/':
            if (b === 0) throw new Error('#DIV/0!');
            return a / b;
          case '^':
            return Math.pow(a, b);
          case '<':
            return a < b;
          case '>':
            return a > b;
          case '<=':
            return a <= b;
          case '>=':
            return a >= b;
          default:
            throw new Error(`operator ${node.op}`);
        }
      }
      case 'call':
        return this.callFn(node.name, node.args);
    }
  }

  private callFn(name: string, args: EvalNode[]): Scalar {
    if (name === 'IF') {
      const cond = evalTruthy(this.evalNode(args[0]));
      if (cond) return this.scalar(this.evalNode(args[1]));
      return args.length > 2 ? this.scalar(this.evalNode(args[2])) : false;
    }
    if (name === 'IFERROR') {
      try {
        return this.scalar(this.evalNode(args[0]));
      } catch {
        return this.scalar(this.evalNode(args[1]));
      }
    }
    if (name === 'AND') return args.every((a) => evalTruthy(this.evalNode(a)));
    if (name === 'OR') return args.some((a) => evalTruthy(this.evalNode(a)));
    if (name === 'ISNUMBER') {
      const v = this.evalNode(args[0]);
      return !isRange(v) && typeof v === 'number' && Number.isFinite(v);
    }
    if (name === 'ROUND') {
      const x = evalToNum(this.evalNode(args[0]));
      const d = args.length > 1 ? Math.trunc(evalToNum(this.evalNode(args[1]))) : 0;
      return roundExcel(x, d);
    }
    const nums: number[] = [];
    for (const a of args) {
      const v = this.evalNode(a);
      if (isRange(v)) {
        for (const rv of this.rangeValues(v)) {
          if (typeof rv === 'number' && Number.isFinite(rv)) nums.push(rv);
        }
      } else if (typeof v === 'number' && Number.isFinite(v)) {
        nums.push(v);
      }
    }
    if (name === 'SUM') return nums.reduce((s, x) => s + x, 0);
    if (name === 'COUNT') return nums.length;
    if (name === 'MAX') return nums.length ? Math.max(...nums) : 0;
    throw new Error(`unsupported function ${name}`);
  }
}

// ---------------------------------------------------------------------------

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

  it('sets fullCalcOnLoad and forceFullCalc in workbook.xml', async () => {
    const bytes = await buildDetectiveXlsx(makeFixture());
    const workbook = await readPart(bytes, 'xl/workbook.xml');
    expect(workbook).toContain('<calcPr calcMode="auto" fullCalcOnLoad="1" forceFullCalc="1"/>');
    expect(workbook.indexOf('<calcPr')).toBeGreaterThan(workbook.indexOf('</sheets>'));
  });

  it('produces well-formed XML for workbook and both sheets', async () => {
    const bytes = await buildDetectiveXlsx(makeFixture());
    const dom = new JSDOM('');
    const parser = new dom.window.DOMParser();
    for (const part of ['xl/workbook.xml', 'xl/worksheets/sheet1.xml', 'xl/worksheets/sheet2.xml']) {
      const xml = await readPart(bytes, part);
      const doc = parser.parseFromString(xml, 'application/xml');
      expect(doc.getElementsByTagName('parsererror').length).toBe(0);
    }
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

  it('sheet2 documents the stop-reason pricing rule and claim rule constants', async () => {
    const bytes = await buildDetectiveXlsx(makeFixture());
    const sheet2 = await readPart(bytes, 'xl/worksheets/sheet2.xml');
    expect(sheet2).toContain('Stop-reason pricing rule');
    expect(sheet2).toContain('power_cut, planned');
    expect(sheet2).toContain('NEVER priced');
    expect(sheet2).toContain('unclassified minutes are unpriced and block supervisor approval');
    expect(sheet2).toContain(`n = ${CLAIM_RULE.minBaselines}`);
    expect(sheet2).toContain(`NPR ${CLAIM_RULE.materialityNpr}`);
    expect(sheet2).toContain(`${CLAIM_RULE.materialityPct}% of baseline cost`);
  });

  it('writes numeric input cells for known values and leaves null inputs blank with status text', async () => {
    const bytes = await buildDetectiveXlsx(makeFixture());
    const sheet1 = await readPart(bytes, 'xl/worksheets/sheet1.xml');
    expect(sheet1).toContain('<v>428</v>');
    expect(sheet1).toContain('<v>4320</v>');
    expect(sheet1).toContain('<v>480</v>');
    expect(sheet1).toContain('<v>12</v>');
    expect(sheet1).toContain('<v>1500</v>');
    expect(sheet1).not.toContain('<v>NaN</v>');
    expect(sheet1).not.toContain('<v>null</v>');
    // Total loss is a live formula now — no baked 2740 cached value.
    expect(sheet1).not.toContain('<v>2740</v>');
    expect(sheet1).not.toContain('<v>0</v>');
    // Null unit margin input cell is blank (no cell, no 0, no "unknown" string in the numeric cell).
    expect(sheet1).not.toMatch(/<c r="B14"/);
    expect(sheet1).toContain('unknown — missing: Unit margin (NPR/unit)');
    expect(sheet1).toContain('unknown — Unit margin (NPR/unit) is unknown');
    // Null energy input cell for Filling Line 2 is blank too.
    expect(sheet1).not.toMatch(/<c r="E21"/);
    // No-stop rows leave the stop-minute inputs blank so the fallback formula runs.
    expect(sheet1).not.toMatch(/<c r="[FGH]20"/);
    expect(sheet1).not.toMatch(/<c r="[FGH]21"/);
  });

  it('escapes & < > " in machine names and text', async () => {
    const bytes = await buildDetectiveXlsx(makeFixture());
    const sheet1 = await readPart(bytes, 'xl/worksheets/sheet1.xml');
    expect(sheet1).toContain('Press &amp; &lt;Line&gt; &gt; &quot;A&quot;');
    expect(sheet1).not.toContain('Press & <Line>');
    expect(sheet1).not.toContain('<Line>');
  });

  it('writes live formula cells for every cost column, anomaly delta and totals', async () => {
    const bytes = await buildDetectiveXlsx(makeFixture());
    const sheet1 = await readPart(bytes, 'xl/worksheets/sheet1.xml');
    const cells = parseSheetCells(sheet1);
    const formulas = new Map(formulaCells(sheet1).map((c) => [c.ref, c.f]));

    // Machines table: row 20 = Press & <Line>, row 21 = Filling Line 2.
    expect(formulas.get('I20')).toContain('ROUND(D20/(C20+D20)*100,2)');
    expect(formulas.get('J20')).toContain('D20*$B$14');
    expect(formulas.get('K20')).toContain('$B$15');
    expect(formulas.get('K20')).toContain('$B$16');
    expect(formulas.get('L20')).toContain('E20*$B$13');
    expect(formulas.get('M20')).toContain('SUM(J20,K20,L20)');
    for (const col of ['I', 'J', 'K', 'L', 'M']) {
      expect(formulas.has(`${col}21`)).toBe(true);
      expect(formulas.has(`${col}27`)).toBe(true); // baseline machine row
    }

    // Shift total row and baseline total row use SUM/known-terms formulas.
    const totalRow = findRowByLabel(cells, 'Shift total (known terms)');
    expect(formulas.get(`J${totalRow}`)).toContain('SUM(J20:J21)');
    expect(formulas.get(`K${totalRow}`)).toContain('SUM(K20:K21)');
    expect(formulas.get(`L${totalRow}`)).toContain('SUM(L20:L21)');
    expect(formulas.get(`M${totalRow}`)).toContain('SUM(M20:M21)');
    const baseTotalRow = findRowByLabel(cells, 'Baseline total (known terms)');
    expect(formulas.get(`M${baseTotalRow}`)).toContain('SUM(M27:M27)');

    // Anomaly vs baseline block has a formula cell for each delta.
    const extraRow = findRowByLabel(cells, 'Extra cost vs baseline NPR');
    expect(formulas.get(`B${extraRow}`)).toContain('M20-M27');
    const rejectDeltaRow = findRowByLabel(cells, 'Reject-rate delta (pp)');
    expect(formulas.get(`B${rejectDeltaRow}`)).toContain('I20-I27');
    const downtimeDeltaRow = findRowByLabel(cells, 'Downtime delta (min)');
    expect(formulas.get(`B${downtimeDeltaRow}`)).toContain('ROUND((');
    const outputDeltaRow = findRowByLabel(cells, 'Output delta (units)');
    expect(formulas.get(`B${outputDeltaRow}`)).toContain('C20-C27');
    const outputPctRow = findRowByLabel(cells, 'Output delta (%)');
    expect(formulas.get(`B${outputPctRow}`)).toContain('C27>0');
  });

  it('never writes a cached <v> or inline string on a formula cell', async () => {
    const bytes = await buildDetectiveXlsx(makeFixture());
    const sheet1 = await readPart(bytes, 'xl/worksheets/sheet1.xml');
    const fcells = formulaCells(sheet1);
    expect(fcells.length).toBeGreaterThan(10);
    for (const fc of fcells) {
      expect(fc.inner).not.toMatch(/<v\b/);
      expect(fc.attrs).not.toContain('t="inlineStr"');
      expect(fc.attrs).not.toContain('t="str"');
      expect(fc.f).not.toContain('=');
    }
  });

  it('uses only Excel-2007-safe functions in every formula (no _xlfn/OFFSET/INDIRECT/volatile)', async () => {
    const bytes = await buildDetectiveXlsx(makeFixture());
    const all = [
      ...formulaCells(await readPart(bytes, 'xl/worksheets/sheet1.xml')),
      ...formulaCells(await readPart(bytes, 'xl/worksheets/sheet2.xml')),
    ];
    const forbidden = /(_xlfn|OFFSET\s*\(|INDIRECT\s*\(|NOW\s*\(|TODAY\s*\(|RAND\s*\(|XLOOKUP\s*\(|LET\s*\(|LAMBDA\s*\()/i;
    const allowed = new Set(['IF', 'AND', 'OR', 'ISNUMBER', 'ROUND', 'SUM', 'MAX', 'COUNT', 'IFERROR']);
    expect(all.length).toBeGreaterThan(10);
    for (const fc of all) {
      expect(fc.f).not.toMatch(forbidden);
      for (const m of fc.f.matchAll(/([A-Za-z_][A-Za-z0-9_.]*)\s*\(/g)) {
        expect(allowed.has(m[1].toUpperCase())).toBe(true);
      }
    }
  });

  it('shows external/unclassified stop columns and never prices external or unclassified minutes', async () => {
    const fx = makeStopsFixture();
    const bytes = await buildDetectiveXlsx(fx);
    const sheet1 = await readPart(bytes, 'xl/worksheets/sheet1.xml');
    const cells = parseSheetCells(sheet1);
    const formulas = new Map(formulaCells(sheet1).map((c) => [c.ref, c.f]));

    expect(sheet1).toContain('Controllable stop min');
    expect(sheet1).toContain('External stop min (not priced)');
    expect(sheet1).toContain('Unclassified stop min (not priced)');
    // breakdown 25 + material_wait 5 = 30 controllable; power_cut 40 + planned 10 = 50 external; 5 unclassified.
    expect(cells.get('F20')?.v).toBe('30');
    expect(cells.get('G20')?.v).toBe('50');
    expect(cells.get('H20')?.v).toBe('5');
    const downtimeFormula = formulas.get('K20') ?? '';
    expect(downtimeFormula).toContain('F20');
    expect(downtimeFormula).not.toMatch(/\bG20\b/);
    expect(downtimeFormula).not.toMatch(/\bH20\b/);
    // Every formula that applies the downtime rate must ignore external/unclassified cells.
    for (const fc of formulaCells(sheet1)) {
      if (fc.f.includes('$B$15')) {
        expect(fc.f).not.toMatch(/\b[GH]20\b/);
      }
    }
    // Status carries the unclassified-minutes note (blocks approval).
    expect(cells.get('N20')?.inline).toContain('Unclassified stop minutes — classify to price');

    const ev = new MiniEvaluator(cells);
    expect(Number(ev.cell('K20'))).toBeCloseTo((30 / 60) * 600, 6);
    expect(Number(ev.cell('J20'))).toBeCloseTo(372 * 5, 6);
    expect(Number(ev.cell('L20'))).toBeCloseTo(100 * 10, 6);
    expect(Number(ev.cell('M20'))).toBeCloseTo(300 + 1860 + 1000, 6);
    // Editing external/unclassified minutes must not change priced downtime loss.
    const evEdited = new MiniEvaluator(cells, { G20: 999, H20: 999 });
    expect(Number(evEdited.cell('K20'))).toBeCloseTo((30 / 60) * 600, 6);
  });

  it('evaluates its live formulas to the same values computeCosts produces (Blow Moulder 1)', async () => {
    const fx = makeEngineFixture();
    const bytes = await buildDetectiveXlsx(fx);
    const sheet1 = await readPart(bytes, 'xl/worksheets/sheet1.xml');
    const cells = parseSheetCells(sheet1);
    const rows = rowsWithLabel(cells, 'Blow Moulder 1');
    expect(rows.length).toBe(2);
    const [curRow, baseRow] = rows;

    const cur = fx.breakdown.machines[0];
    const base = fx.baselineBreakdown!.machines[0];
    const ev = new MiniEvaluator(cells);

    expect(cur.rejectRatePct).toBe(7.93);
    expect(cur.rejectedLossNpr).toBe(4464);
    expect(cur.downtimeLossNpr).toBe(780);
    expect(cur.energyLossNpr).toBe(3830.4);
    expect(cur.totalLossNpr).toBe(9074.4);
    expect(Number(ev.cell(`I${curRow}`))).toBeCloseTo(cur.rejectRatePct!, 6);
    expect(Number(ev.cell(`J${curRow}`))).toBeCloseTo(cur.rejectedLossNpr!, 6);
    expect(Number(ev.cell(`K${curRow}`))).toBeCloseTo(cur.downtimeLossNpr!, 6);
    expect(Number(ev.cell(`L${curRow}`))).toBeCloseTo(cur.energyLossNpr!, 6);
    expect(Number(ev.cell(`M${curRow}`))).toBeCloseTo(cur.totalLossNpr!, 6);
    expect(Number(ev.cell(`I${baseRow}`))).toBeCloseTo(base.rejectRatePct!, 6);
    expect(Number(ev.cell(`J${baseRow}`))).toBeCloseTo(base.rejectedLossNpr!, 6);
    expect(Number(ev.cell(`K${baseRow}`))).toBeCloseTo(base.downtimeLossNpr!, 6);
    expect(Number(ev.cell(`L${baseRow}`))).toBeCloseTo(base.energyLossNpr!, 6);
    expect(Number(ev.cell(`M${baseRow}`))).toBeCloseTo(base.totalLossNpr!, 6);

    // Totals and anomaly deltas match the engine.
    const totalRow = findRowByLabel(cells, 'Shift total (known terms)');
    expect(Number(ev.cell(`M${totalRow}`))).toBeCloseTo(fx.breakdown.totalLossNpr!, 6);
    const extraRow = findRowByLabel(cells, 'Extra cost vs baseline NPR');
    expect(fx.anomaly.costDeltaNpr).not.toBeNull();
    expect(Number(ev.cell(`B${extraRow}`))).toBeCloseTo(fx.anomaly.costDeltaNpr!, 6);
    const rejectDeltaRow = findRowByLabel(cells, 'Reject-rate delta (pp)');
    expect(Number(ev.cell(`B${rejectDeltaRow}`))).toBeCloseTo(7.93 - 1.96, 6);
    const downtimeDeltaRow = findRowByLabel(cells, 'Downtime delta (min)');
    expect(Number(ev.cell(`B${downtimeDeltaRow}`))).toBeCloseTo(52 - 10, 6);
    const outputDeltaRow = findRowByLabel(cells, 'Output delta (units)');
    expect(Number(ev.cell(`B${outputDeltaRow}`))).toBeCloseTo(4320 - 4800, 6);
    const outputPctRow = findRowByLabel(cells, 'Output delta (%)');
    expect(Number(ev.cell(`B${outputPctRow}`))).toBeCloseTo(-10, 6);
  });

  it('recalculates dependent formulas when the tariff input cell is edited', async () => {
    const fx = makeEngineFixture();
    const bytes = await buildDetectiveXlsx(fx);
    const sheet1 = await readPart(bytes, 'xl/worksheets/sheet1.xml');
    const cells = parseSheetCells(sheet1);
    const [curRow, baseRow] = rowsWithLabel(cells, 'Blow Moulder 1');
    const baseEv = new MiniEvaluator(cells);
    const baseEnergy = Number(baseEv.cell(`L${curRow}`));
    const baseTotal = Number(baseEv.cell(`M${curRow}`));

    // Edit tariff $B$13 from 8.55 to 15.
    const ev = new MiniEvaluator(cells, { B13: 15 });
    const expected = computeCosts(fx.draft.machines, { ...fx.inputs, tariffNprKwh: 15 });
    const expectedBase = computeCosts(fx.baseline!.machines, { ...fx.inputs, tariffNprKwh: 15 });
    expect(Number(ev.cell(`L${curRow}`))).toBeCloseTo(448 * 15, 6);
    expect(Number(ev.cell(`L${curRow}`))).toBeCloseTo(expected.machines[0].energyLossNpr!, 6);
    expect(Number(ev.cell(`L${curRow}`))).not.toBeCloseTo(baseEnergy, 2);
    expect(Number(ev.cell(`M${curRow}`))).toBeCloseTo(expected.machines[0].totalLossNpr!, 6);
    expect(Number(ev.cell(`M${curRow}`))).not.toBeCloseTo(baseTotal, 2);
    expect(Number(ev.cell(`L${baseRow}`))).toBeCloseTo(expectedBase.machines[0].energyLossNpr!, 6);
    const extraRow = findRowByLabel(cells, 'Extra cost vs baseline NPR');
    const expectedDelta = expected.machines[0].totalLossNpr! - expectedBase.machines[0].totalLossNpr!;
    expect(Number(ev.cell(`B${extraRow}`))).toBeCloseTo(expectedDelta, 6);
  });

  it('returns empty text (never 0) for formulas whose inputs are unknown', async () => {
    const bytes = await buildDetectiveXlsx(makeFixture());
    const sheet1 = await readPart(bytes, 'xl/worksheets/sheet1.xml');
    const cells = parseSheetCells(sheet1);
    const ev = new MiniEvaluator(cells);
    // Machine row 20: unit margin unknown -> rejected loss is blank text; total sums known terms.
    expect(ev.cell('J20')).toBe('');
    expect(Number(ev.cell('K20'))).toBeCloseTo(1300, 6);
    expect(Number(ev.cell('L20'))).toBeCloseTo(1440, 6);
    expect(Number(ev.cell('M20'))).toBeCloseTo(2740, 6);
    // Machine row 21: energy and unit margin unknown -> both terms blank, downtime loss 0 (known term).
    expect(ev.cell('L21')).toBe('');
    expect(ev.cell('J21')).toBe('');
    expect(Number(ev.cell('K21'))).toBeCloseTo(0, 6);
    expect(Number(ev.cell('M21'))).toBeCloseTo(0, 6);
    // Extra cost vs baseline is unknown (incomplete) -> empty text, not 0.
    const extraRow = findRowByLabel(cells, 'Extra cost vs baseline NPR');
    expect(ev.cell(`B${extraRow}`)).toBe('');
  });

  it('writes claim-rule narrative fields when the anomaly carries a claim assessment', async () => {
    const fx = makeFixture();
    fx.anomaly = {
      ...fx.anomaly,
      kind: 'below-materiality',
      claim: { n: 3, crossing: true, material: false },
    };
    const bytes = await buildDetectiveXlsx(fx);
    const sheet1 = await readPart(bytes, 'xl/worksheets/sheet1.xml');
    expect(sheet1).toContain('below-materiality');
    expect(sheet1).toContain('Claim rule n (matching priors)');
    expect(sheet1).toContain('Claim rule crossing');
    expect(sheet1).toContain('Claim rule material');
  });

  it('keeps anomaly delta formulas blank with a status when no baseline is supplied', async () => {
    const bytes = await buildDetectiveXlsx(makeStopsFixture());
    const sheet1 = await readPart(bytes, 'xl/worksheets/sheet1.xml');
    const cells = parseSheetCells(sheet1);
    const extraRow = findRowByLabel(cells, 'Extra cost vs baseline NPR');
    expect(cells.get(`B${extraRow}`)?.f).toBeUndefined();
    expect(cells.get(`C${extraRow}`)?.inline).toContain('unknown — no baseline supplied');
    expect(sheet1).toContain('unknown — no baseline supplied');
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

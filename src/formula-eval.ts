// Recalc Proof — evaluate the workbook's OWN Excel formulas in the browser.
// No cached values are trusted: every formula cell is re-evaluated from its
// raw inputs, with optional cell overrides (e.g. Data!T7 = 15), so a judge can
// watch the real Excel formula chain recompute without opening Excel.
//
// Supported: + - * / ^ & = <> < > <= >=, parentheses, percent, numbers,
// strings, cell refs, sheet-qualified refs, ranges, and the Excel-2007
// functions the golden template uses: IF (lazy), ROUND, MIN, MAX, SUM,
// COUNTIF, SUMIF, INDEX, MATCH, AND, OR, MOD, TEXT, DEGREES, ROW, ABS.

import JSZip from 'jszip';

export interface RecalcOverride {
  [sheetRef: string]: number;
}

export interface RecalcResult {
  ok: boolean;
  error?: string;
  /** 'Sheet!Ref' -> evaluated value (numbers and strings). */
  values: Map<string, number | string>;
  cellsEvaluated: number;
  errors: string[];
}

interface CellDef {
  f?: string;
  v?: string;
  t?: string;
  is?: string;
}

interface SheetData {
  name: string;
  cells: Map<string, CellDef>;
}

// ---------------------------------------------------------------------------
// XML helpers (small, tolerant)
// ---------------------------------------------------------------------------

function decodeXml(raw: string): string {
  return String(raw ?? '')
    .replace(/&#x([0-9a-fA-F]+);/g, (_, h: string) => String.fromCodePoint(parseInt(h, 16)))
    .replace(/&#(\d+);/g, (_, d: string) => String.fromCodePoint(Number(d)))
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&apos;/g, "'")
    .replace(/&amp;/g, '&');
}

function textRuns(xml: string): string {
  let out = '';
  for (const m of xml.matchAll(/<t\b[^>]*>([\s\S]*?)<\/t>/g)) out += decodeXml(m[1]);
  return out;
}

async function readSharedStrings(zip: JSZip): Promise<string[]> {
  const file = zip.file('xl/sharedStrings.xml');
  if (!file) return [];
  const xml = await file.async('string');
  const out: string[] = [];
  for (const m of xml.matchAll(/<si\b[^>]*>([\s\S]*?)<\/si>/g)) out.push(textRuns(m[1]));
  return out;
}

function parseCells(sheetXml: string, shared: string[]): Map<string, CellDef> {
  const cells = new Map<string, CellDef>();
  const cellRe = /<c\b([^>]*?)(?:\/>|>([\s\S]*?)<\/c>)/g;
  let m: RegExpExecArray | null;
  while ((m = cellRe.exec(sheetXml))) {
    const attrs = m[1] ?? '';
    const ref = attrs.match(/\br="([A-Z]+\d+)"/)?.[1];
    if (!ref) continue;
    const t = attrs.match(/\bt="([^"]+)"/)?.[1] ?? 'n';
    const inner = m[2] ?? '';
    const def: CellDef = { t };
    const f = inner.match(/<f\b[^>]*>([\s\S]*?)<\/f>/);
    if (f) def.f = decodeXml(f[1]).trim();
    const v = inner.match(/<v\b[^>]*>([\s\S]*?)<\/v>/);
    if (v) def.v = decodeXml(v[1]);
    if (t === 'inlineStr') {
      def.is = textRuns(inner);
    } else if (t === 's' && def.v !== undefined) {
      const idx = Number(def.v);
      def.is = Number.isInteger(idx) && idx >= 0 && idx < shared.length ? shared[idx] : '';
    }
    cells.set(ref, def);
  }
  return cells;
}

function colToNum(col: string): number {
  let n = 0;
  for (const ch of col) n = n * 26 + (ch.charCodeAt(0) - 64);
  return n;
}

function numToCol(n: number): string {
  let s = '';
  let x = n;
  while (x > 0) {
    const r = (x - 1) % 26;
    s = String.fromCharCode(65 + r) + s;
    x = Math.floor((x - 1) / 26);
  }
  return s;
}

function splitRef(ref: string): { col: string; row: number } {
  const m = /^([A-Z]+)(\d+)$/.exec(ref.replace(/\$/g, ''));
  if (!m) return { col: 'A', row: 1 };
  return { col: m[1], row: Number(m[2]) };
}

// ---------------------------------------------------------------------------
// AST + parser
// ---------------------------------------------------------------------------

type Node =
  | { k: 'num'; v: number }
  | { k: 'str'; v: string }
  | { k: 'bool'; v: boolean }
  | { k: 'ref'; sheet?: string; ref: string }
  | { k: 'range'; sheet?: string; a: string; b: string }
  | { k: 'un'; op: string; x: Node }
  | { k: 'bin'; op: string; l: Node; r: Node }
  | { k: 'pct'; x: Node }
  | { k: 'call'; name: string; args: Node[] };

class FormulaError extends Error {}

const SHEET_RE = /^'([^']+)'!|^([A-Za-z_][A-Za-z0-9_ ]*)!/;

function parseFormula(src: string): Node {
  let i = 0;
  const s = src;
  const peek = (): string => s[i] ?? '';
  const ws = (): void => {
    while (i < s.length && /\s/.test(s[i])) i++;
  };
  const fail = (msg: string): never => {
    throw new FormulaError(`${msg} at ${i} in "${src.slice(0, 60)}"`);
  };

  function parseExpr(): Node {
    return parseCmp();
  }
  function parseCmp(): Node {
    let left = parseConcat();
    for (;;) {
      ws();
      const two = s.slice(i, i + 2);
      const ch = peek();
      let op = '';
      if (two === '<>' || two === '<=' || two === '>=') op = two;
      else if (ch === '=' || ch === '<' || ch === '>') op = ch;
      if (!op) return left;
      i += op.length;
      left = { k: 'bin', op, l: left, r: parseConcat() };
    }
  }
  function parseConcat(): Node {
    let left = parseAdd();
    for (;;) {
      ws();
      if (peek() === '&') {
        i++;
        left = { k: 'bin', op: '&', l: left, r: parseAdd() };
      } else return left;
    }
  }
  function parseAdd(): Node {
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
  function parseMul(): Node {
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
  function parsePow(): Node {
    let left = parseUnary();
    for (;;) {
      ws();
      if (peek() === '^') {
        i++;
        left = { k: 'bin', op: '^', l: left, r: parseUnary() };
      } else return left;
    }
  }
  function parseUnary(): Node {
    ws();
    const ch = peek();
    if (ch === '-' || ch === '+') {
      i++;
      const x = parseUnary();
      return ch === '-' ? { k: 'un', op: '-', x } : x;
    }
    return parsePostfix();
  }
  function parsePostfix(): Node {
    let node = parsePrimary();
    for (;;) {
      ws();
      if (peek() === '%') {
        i++;
        node = { k: 'pct', x: node };
      } else return node;
    }
  }
  function parsePrimary(): Node {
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
      while (i < s.length) {
        if (s[i] === '"') {
          if (s[i + 1] === '"') {
            out += '"';
            i += 2;
            continue;
          }
          i++;
          break;
        }
        out += s[i++];
      }
      return { k: 'str', v: out };
    }
    if (/[0-9.]/.test(ch)) {
      const m = /^[0-9]*\.?[0-9]+(?:[eE][-+]?[0-9]+)?/.exec(s.slice(i));
      if (!m) fail('Bad number');
      i += m![0].length;
      return { k: 'num', v: Number(m![0]) };
    }
    // Sheet prefix?
    let sheet: string | undefined;
    const rest = s.slice(i);
    const sm = SHEET_RE.exec(rest);
    if (sm) {
      sheet = sm[1] ?? sm[2];
      i += sm[0].length;
    }
    const idm = /^(\$?[A-Za-z]{1,3}\$?[0-9]+|[A-Za-z_][A-Za-z0-9_.]*)(\s*\()?/.exec(s.slice(i));
    if (!idm) fail('Unexpected token');
    const word = idm![1];
    i += word.length;
    if (idm![2] && /^[A-Za-z_]/.test(word)) {
      // function call
      i += idm![2].length; // consume '('
      const args: Node[] = [];
      ws();
      if (peek() === ')') {
        i++;
        return { k: 'call', name: word.toUpperCase(), args };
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
      return { k: 'call', name: word.toUpperCase(), args };
    }
    if (sheet === undefined) {
      const up = word.toUpperCase();
      if (up === 'TRUE') return { k: 'bool', v: true };
      if (up === 'FALSE') return { k: 'bool', v: false };
    }
    if (!/^\$?[A-Za-z]{1,3}\$?[0-9]+$/.test(word)) fail(`Unknown name ${word}`);
    const clean = word.replace(/\$/g, '').toUpperCase();
    ws();
    if (peek() === ':') {
      i++;
      ws();
      const m2 = /^\$?([A-Za-z]{1,3})\$?([0-9]+)/.exec(s.slice(i));
      if (!m2) fail('Bad range end');
      i += m2![0].length;
      return { k: 'range', sheet, a: clean, b: `${m2![1].toUpperCase()}${m2![2]}` };
    }
    return { k: 'ref', sheet, ref: clean };
  }

  const node = parseExpr();
  ws();
  if (i < s.length) fail('Trailing input');
  return node;
}

// ---------------------------------------------------------------------------
// Evaluator
// ---------------------------------------------------------------------------

type Scalar = number | string | boolean;

interface RangeVal {
  __range: true;
  sheet: string;
  a: string;
  b: string;
}

type Val = Scalar | RangeVal;

const isRange = (v: Val): v is RangeVal => typeof v === 'object' && v !== null && (v as RangeVal).__range === true;

function toNum(v: Val): number {
  if (isRange(v)) throw new FormulaError('Range used as scalar');
  if (typeof v === 'number') return v;
  if (typeof v === 'boolean') return v ? 1 : 0;
  const t = String(v).trim().replace(/,/g, '');
  if (t === '') return 0;
  const n = Number(t);
  if (Number.isFinite(n)) return n;
  throw new FormulaError(`#VALUE! "${String(v).slice(0, 24)}"`);
}

function toStr(v: Val): string {
  if (isRange(v)) throw new FormulaError('Range used as text');
  if (typeof v === 'string') return v;
  if (typeof v === 'boolean') return v ? 'TRUE' : 'FALSE';
  return String(v);
}

function roundExcel(x: number, digits: number): number {
  const f = Math.pow(10, digits);
  const y = Math.abs(x) * f;
  const r = Math.floor(y + 0.5 + 1e-9) / f;
  return x < 0 ? -r : r;
}

function formatText(v: Scalar, fmt: string): string {
  const n = typeof v === 'number' ? v : Number(v);
  if (!Number.isFinite(n)) return String(v);
  const pct = fmt.includes('%');
  const decimals = /\.(0+)/.exec(fmt)?.[1].length ?? 0;
  const thousands = fmt.includes(',');
  let x = pct ? n * 100 : n;
  let out = Math.abs(x).toFixed(decimals);
  if (thousands) {
    const [int, frac] = out.split('.');
    out = int.replace(/\B(?=(\d{3})+(?!\d))/g, ',') + (frac ? `.${frac}` : '');
  }
  if (x < 0) out = `-${out}`;
  return pct ? `${out}%` : out;
}

export async function evaluateWorkbook(bytes: Uint8Array, overrides: RecalcOverride = {}): Promise<RecalcResult> {
  const values = new Map<string, number | string>();
  const errors: string[] = [];
  let cellsEvaluated = 0;
  try {
    const zip = await JSZip.loadAsync(bytes);
    const workbook = await zip.file('xl/workbook.xml')?.async('string');
    const rels = await zip.file('xl/_rels/workbook.xml.rels')?.async('string');
    if (!workbook || !rels) throw new Error('workbook parts missing');
    const relMap = new Map<string, string>();
    for (const m of rels.matchAll(/<Relationship\b[^>]*>/g)) {
      const id = m[0].match(/\bId="([^"]+)"/)?.[1];
      const target = m[0].match(/\bTarget="([^"]+)"/)?.[1];
      if (id && target) relMap.set(id, target.replace(/^\/+/, '').replace(/^xl\//, ''));
    }
    const shared = await readSharedStrings(zip);
    const sheets = new Map<string, SheetData>();
    for (const m of workbook.matchAll(/<sheet\b[^>]*?\/?>/g)) {
      const tag = m[0];
      const name = decodeXml(tag.match(/\bname="([^"]+)"/)?.[1] ?? '');
      const rid = tag.match(/\br:id="([^"]+)"/)?.[1] ?? tag.match(/\bid="([^"]+)"/)?.[1];
      if (!name || !rid) continue;
      let target = relMap.get(rid);
      if (!target) continue;
      if (!target.startsWith('xl/')) target = `xl/${target}`;
      const file = zip.file(target);
      if (!file) continue;
      sheets.set(name, { name, cells: parseCells(await file.async('string'), shared) });
    }
    if (!sheets.has('Data')) throw new Error('Data sheet not found');

    const memo = new Map<string, Val>();
    const visiting = new Set<string>();
    const overridesNorm = new Map<string, number>();
    for (const [k, v] of Object.entries(overrides)) overridesNorm.set(k.replace(/\s+/g, ''), v);

    function cellValue(sheet: string, ref: string): Val {
      const key = `${sheet}!${ref}`;
      if (memo.has(key)) return memo.get(key)!;
      if (overridesNorm.has(key)) {
        const v = overridesNorm.get(key)!;
        memo.set(key, v);
        return v;
      }
      if (visiting.has(key)) throw new FormulaError(`circular reference ${key}`);
      const sh = sheets.get(sheet);
      const cell = sh?.cells.get(ref);
      if (!cell) return 0;
      visiting.add(key);
      let out: Val;
      try {
        if (cell.f) {
          cellsEvaluated++;
          const ast = parseFormula(cell.f);
          out = evalNode(ast, sheet, splitRef(ref).row);
          if (isRange(out)) throw new FormulaError('formula returned a range');
        } else if (cell.is !== undefined) {
          out = cell.is;
        } else if (cell.v !== undefined && cell.v !== '') {
          const n = Number(cell.v);
          out = Number.isFinite(n) ? n : cell.v;
        } else {
          out = 0;
        }
      } catch (err) {
        const msg = err instanceof Error ? err.message : String(err);
        errors.push(`${key}: ${msg}`);
        out = NaN;
      } finally {
        visiting.delete(key);
      }
      memo.set(key, out);
      values.set(key, typeof out === 'number' ? out : String(out));
      return out;
    }

    function rangeVals(r: RangeVal): Scalar[] {
      const a = splitRef(r.a);
      const b = splitRef(r.b);
      const c1 = Math.min(colToNum(a.col), colToNum(b.col));
      const c2 = Math.max(colToNum(a.col), colToNum(b.col));
      const r1 = Math.min(a.row, b.row);
      const r2 = Math.max(a.row, b.row);
      const out: Scalar[] = [];
      for (let row = r1; row <= r2; row++) {
        for (let col = c1; col <= c2; col++) {
          const v = cellValue(r.sheet, `${numToCol(col)}${row}`);
          if (isRange(v)) continue;
          out.push(v);
        }
      }
      return out;
    }

    function evalNode(node: Node, sheet: string, row: number): Val {
      switch (node.k) {
        case 'num':
          return node.v;
        case 'str':
          return node.v;
        case 'bool':
          return node.v;
        case 'ref':
          return cellValue(node.sheet ?? sheet, node.ref);
        case 'range':
          return { __range: true, sheet: node.sheet ?? sheet, a: node.a, b: node.b };
        case 'pct':
          return toNum(evalNode(node.x, sheet, row)) / 100;
        case 'un':
          return -toNum(evalNode(node.x, sheet, row));
        case 'bin': {
          const l = evalNode(node.l, sheet, row);
          const r = evalNode(node.r, sheet, row);
          if (node.op === '&') return toStr(l) + toStr(r);
          if (node.op === '=' || node.op === '<>') {
            const texty = typeof l === 'string' || typeof r === 'string';
            const eq = texty ? toStr(l).toLowerCase() === toStr(r).toLowerCase() : Math.abs(toNum(l) - toNum(r)) < 1e-9;
            return node.op === '=' ? eq : !eq;
          }
          const a = toNum(l);
          const b = toNum(r);
          switch (node.op) {
            case '+':
              return a + b;
            case '-':
              return a - b;
            case '*':
              return a * b;
            case '/':
              if (b === 0) throw new FormulaError('#DIV/0!');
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
              throw new FormulaError(`operator ${node.op}`);
          }
        }
        case 'call':
          return callFn(node.name, node.args, sheet, row);
      }
    }

    function truthy(v: Val): boolean {
      if (isRange(v)) throw new FormulaError('Range used as condition');
      if (typeof v === 'boolean') return v;
      if (typeof v === 'number') return v !== 0;
      return v !== '' && v.toUpperCase() !== 'FALSE';
    }

    function numsOf(args: Val[]): number[] {
      const out: number[] = [];
      for (const a of args) {
        if (isRange(a)) {
          for (const v of rangeVals(a)) if (typeof v === 'number' || (typeof v === 'string' && v.trim() !== '' && Number.isFinite(Number(v)))) out.push(typeof v === 'number' ? v : Number(v));
        } else if (typeof a === 'number') out.push(a);
        else if (typeof a === 'boolean') out.push(a ? 1 : 0);
        else if (typeof a === 'string' && a.trim() !== '' && Number.isFinite(Number(a))) out.push(Number(a));
      }
      return out;
    }

    function callFn(name: string, args: Node[], sheet: string, row: number): Val {
      // IF is lazy: only the taken branch is evaluated.
      if (name === 'IF') {
        if (args.length < 2) throw new FormulaError('IF needs 2+ args');
        const cond = truthy(evalNode(args[0], sheet, row));
        if (cond) return evalNode(args[1], sheet, row);
        return args.length > 2 ? evalNode(args[2], sheet, row) : false;
      }
      if (name === 'ROW') {
        if (!args.length) return row;
        const a = evalNode(args[0], sheet, row);
        if (isRange(a)) return splitRef(a.a).row;
        return splitRef((args[0] as { ref?: string }).ref ?? 'A1').row;
      }
      const vals = args.map((a) => evalNode(a, sheet, row));
      switch (name) {
        case 'ROUND': {
          const x = toNum(vals[0]);
          const d = vals.length > 1 ? Math.trunc(toNum(vals[1])) : 0;
          return roundExcel(x, d);
        }
        case 'MIN':
          return Math.min(...numsOf(vals));
        case 'MAX':
          return Math.max(...numsOf(vals));
        case 'SUM':
          return numsOf(vals).reduce((s, x) => s + x, 0);
        case 'ABS':
          return Math.abs(toNum(vals[0]));
        case 'MOD': {
          const n = toNum(vals[0]);
          const d = toNum(vals[1]);
          if (d === 0) throw new FormulaError('#DIV/0!');
          return n - d * Math.floor(n / d);
        }
        case 'DEGREES':
          return (toNum(vals[0]) * 180) / Math.PI;
        case 'AND':
          return vals.every((v) => (isRange(v) ? rangeVals(v).every((x) => truthy(x)) : truthy(v)));
        case 'OR':
          return vals.some((v) => (isRange(v) ? rangeVals(v).some((x) => truthy(x)) : truthy(v)));
        case 'TEXT':
          return formatText(typeof vals[0] === 'string' ? vals[0] : toNum(vals[0]), toStr(vals[1] ?? ''));
        case 'COUNTIF': {
          const r = vals[0];
          if (!isRange(r)) throw new FormulaError('COUNTIF needs a range');
          const crit = vals[1];
          const list = rangeVals(r);
          if (typeof crit === 'string' && /^[<>]=?/.test(crit)) {
            const op = crit.match(/^([<>]=?)/)![1];
            const t = Number(crit.replace(/^[<>]=?/, ''));
            return list.filter((v) => {
              const n = Number(v);
              return op === '>' ? n > t : op === '>=' ? n >= t : op === '<' ? n < t : n <= t;
            }).length;
          }
          return list.filter((v) => (typeof crit === 'number' ? Number(v) === crit : String(v).toLowerCase() === String(crit).toLowerCase())).length;
        }
        case 'SUMIF': {
          const r = vals[0];
          if (!isRange(r)) throw new FormulaError('SUMIF needs a range');
          const crit = vals[1];
          const sumRange = isRange(vals[2]) ? vals[2] : r;
          const list = rangeVals(r);
          const sums = rangeVals(sumRange);
          let total = 0;
          for (let k = 0; k < list.length; k++) {
            const v = list[k];
            const hit = typeof crit === 'number' ? Number(v) === crit : String(v).toLowerCase() === String(crit).toLowerCase();
            if (hit) total += Number(sums[k]) || 0;
          }
          return total;
        }
        case 'INDEX': {
          const r = vals[0];
          if (!isRange(r)) throw new FormulaError('INDEX needs a range');
          const idx = Math.trunc(toNum(vals[1]));
          const list = rangeVals(r);
          if (idx < 1 || idx > list.length) throw new FormulaError('#REF! INDEX out of range');
          return list[idx - 1];
        }
        case 'MATCH': {
          const lookup = vals[0];
          const r = vals[1];
          if (!isRange(r)) throw new FormulaError('MATCH needs a range');
          const list = rangeVals(r);
          const mode = vals.length > 2 ? toNum(vals[2]) : 1;
          if (mode === 0) {
            const target = isRange(lookup) ? NaN : lookup;
            for (let k = 0; k < list.length; k++) {
              const v = list[k];
              if (typeof target === 'number' ? Math.abs(Number(v) - target) < 1e-9 : String(v).toLowerCase() === String(target).toLowerCase()) return k + 1;
            }
            throw new FormulaError('#N/A MATCH');
          }
          // approximate match (mode 1): largest value <= lookup
          const target = toNum(lookup);
          let best = -1;
          for (let k = 0; k < list.length; k++) {
            const n = Number(list[k]);
            if (Number.isFinite(n) && n <= target + 1e-9) best = k;
          }
          if (best < 0) throw new FormulaError('#N/A MATCH');
          return best + 1;
        }
        default:
          throw new FormulaError(`unsupported function ${name}()`);
      }
    }

    // Evaluate every formula cell in every sheet (deterministic order).
    for (const [name, sh] of sheets) {
      for (const [ref, cell] of sh.cells) {
        if (cell.f) cellValue(name, ref);
      }
    }
    return { ok: errors.length === 0, error: errors[0], values, cellsEvaluated, errors };
  } catch (err) {
    return { ok: false, error: err instanceof Error ? err.message : String(err), values, cellsEvaluated, errors };
  }
}

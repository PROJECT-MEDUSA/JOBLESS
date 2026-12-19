import JSZip from 'jszip';

/**
 * Clipboard / workbook import helpers (pure, Node-safe, no DOM APIs).
 * Owners live in Excel: accept a pasted TSV/CSV table or a real .xlsx and
 * normalise it to CSV for the existing messy-log parser.
 */

function csvCell(value: string): string {
  return /[",\n\r]/.test(value) ? `"${value.replace(/"/g, '""')}"` : value;
}

/** Parse delimiter-separated text with spreadsheet-style quoting ("" escapes a quote). */
function parseClipboardTable(text: string, delimiter: string): string[][] {
  const rows: string[][] = [];
  let row: string[] = [];
  let cell = '';
  let inQuotes = false;
  let i = 0;
  while (i < text.length) {
    const ch = text[i];
    if (inQuotes) {
      if (ch === '"') {
        if (text[i + 1] === '"') {
          cell += '"';
          i += 2;
          continue;
        }
        inQuotes = false;
        i++;
        continue;
      }
      cell += ch;
      i++;
      continue;
    }
    if (ch === '"' && cell === '') {
      inQuotes = true;
      i++;
      continue;
    }
    if (ch === delimiter) {
      row.push(cell);
      cell = '';
      i++;
      continue;
    }
    if (ch === '\n') {
      row.push(cell);
      rows.push(row);
      row = [];
      cell = '';
      i++;
      continue;
    }
    cell += ch;
    i++;
  }
  if (cell !== '' || row.length > 0) {
    row.push(cell);
    rows.push(row);
  }
  return rows;
}

/**
 * Convert clipboard TSV/CSV into clean CSV text: CRLF/CR normalised, trailing
 * empty columns stripped per row, trailing blank lines removed, and cells
 * quoted when they contain a comma, quote or newline.
 */
export function pastedTableToCsv(text: string): string {
  const normalized = String(text ?? '').replace(/\r\n?/g, '\n');
  const firstLine = normalized.split('\n')[0] ?? '';
  const tabs = (firstLine.match(/\t/g) ?? []).length;
  const commas = (firstLine.match(/,/g) ?? []).length;
  const delimiter = tabs > commas ? '\t' : ',';
  const rows = parseClipboardTable(normalized, delimiter);
  for (const row of rows) {
    while (row.length > 0 && row[row.length - 1] === '') row.pop();
  }
  while (rows.length > 0 && rows[rows.length - 1].every((c) => c === '')) rows.pop();
  return rows.map((row) => row.map(csvCell).join(',')).join('\n');
}

/** True for Excel workbook file names (.xlsx / .xlsm). */
export function looksLikeXlsx(name: string): boolean {
  return /\.(xlsx|xlsm)$/i.test(String(name ?? '').trim().replace(/[?#].*$/, ''));
}

function normalizePartPath(target: string): string {
  let t = target.replace(/\\/g, '/').replace(/^\/+/, '');
  if (!t.startsWith('xl/')) t = `xl/${t}`;
  const parts: string[] = [];
  for (const seg of t.split('/')) {
    if (!seg || seg === '.') continue;
    if (seg === '..') parts.pop();
    else parts.push(seg);
  }
  return parts.join('/');
}

function decodeXmlEntities(raw: string): string {
  return String(raw ?? '')
    .replace(/&#x([0-9a-fA-F]+);/g, (_, h: string) => String.fromCodePoint(parseInt(h, 16)))
    .replace(/&#(\d+);/g, (_, d: string) => String.fromCodePoint(Number(d)))
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&apos;/g, "'")
    .replace(/&amp;/g, '&');
}

function extractTextRuns(xml: string): string {
  let out = '';
  for (const m of xml.matchAll(/<t\b[^>]*>([\s\S]*?)<\/t>/g)) out += decodeXmlEntities(m[1]);
  return out;
}

async function readSharedStrings(zip: JSZip): Promise<string[]> {
  const file = zip.file('xl/sharedStrings.xml');
  if (!file) return [];
  const xml = await file.async('string');
  const out: string[] = [];
  for (const m of xml.matchAll(/<si\b[^>]*>([\s\S]*?)<\/si>|<si\b[^>]*\/>/g)) {
    out.push(extractTextRuns(m[1] ?? ''));
  }
  return out;
}

async function resolveFirstSheetPath(zip: JSZip): Promise<string | null> {
  const workbook = await zip.file('xl/workbook.xml')?.async('string');
  const rels = await zip.file('xl/_rels/workbook.xml.rels')?.async('string');
  if (workbook && rels) {
    const relMap = new Map<string, string>();
    for (const m of rels.matchAll(/<Relationship\b[^>]*>/g)) {
      const tag = m[0];
      const id = tag.match(/\bId="([^"]+)"/)?.[1];
      const target = tag.match(/\bTarget="([^"]+)"/)?.[1];
      if (id && target) relMap.set(id, normalizePartPath(target));
    }
    const sheet = workbook.match(/<sheet\b[^>]*?\/?>/);
    if (sheet) {
      const tag = sheet[0];
      const rid = tag.match(/\br:id="([^"]+)"/)?.[1] ?? tag.match(/\bid="([^"]+)"/)?.[1];
      if (rid && relMap.has(rid)) return relMap.get(rid)!;
    }
  }
  const candidates = Object.keys(zip.files)
    .filter((p) => /^xl\/worksheets\/sheet\d+\.xml$/i.test(p))
    .sort((a, b) => Number(a.match(/(\d+)\.xml$/)![1]) - Number(b.match(/(\d+)\.xml$/)![1]));
  return candidates[0] ?? null;
}

function colIndex(letters: string): number {
  let n = 0;
  for (const ch of letters) n = n * 26 + (ch.charCodeAt(0) - 64);
  return n - 1;
}

/**
 * Convert the first worksheet of an .xlsx (workbook tab order) to CSV.
 * Resolves shared strings, inline strings and numeric values; emits rows from
 * row 1 through the last non-empty row, trimming trailing empty columns.
 */
export async function xlsxToCsv(bytes: Uint8Array): Promise<string> {
  const zip = await JSZip.loadAsync(bytes);
  const sheetPath = await resolveFirstSheetPath(zip);
  if (!sheetPath) throw new Error('Workbook has no worksheet');
  const sheetFile = zip.file(sheetPath);
  if (!sheetFile) throw new Error(`Missing worksheet part ${sheetPath}`);
  const sheetXml = await sheetFile.async('string');
  const shared = await readSharedStrings(zip);

  const grid = new Map<number, Map<number, string>>();
  let maxRow = 0;
  const cellRe = /<c\b([^>]*?)(?:\/>|>([\s\S]*?)<\/c>)/g;
  let m: RegExpExecArray | null;
  while ((m = cellRe.exec(sheetXml))) {
    const attrs = m[1] ?? '';
    const refMatch = attrs.match(/\br="([A-Z]+)(\d+)"/);
    if (!refMatch) continue;
    const col = colIndex(refMatch[1]);
    const row = Number(refMatch[2]);
    const t = attrs.match(/\bt="([^"]+)"/)?.[1] ?? 'n';
    const inner = m[2] ?? '';
    const vMatch = inner.match(/<v\b[^>]*>([\s\S]*?)<\/v>/);
    let text = '';
    if (t === 'inlineStr') {
      text = extractTextRuns(inner);
    } else if (t === 's') {
      const idx = Number(vMatch?.[1] ?? '');
      text = Number.isInteger(idx) && idx >= 0 && idx < shared.length ? shared[idx] : '';
    } else if (t === 'str') {
      text = decodeXmlEntities(vMatch?.[1] ?? '');
    } else if (t === 'b') {
      text = (vMatch?.[1] ?? '') === '1' ? 'TRUE' : 'FALSE';
    } else if (t === 'e') {
      text = decodeXmlEntities(vMatch?.[1] ?? '');
    } else {
      text = vMatch ? decodeXmlEntities(vMatch[1]).trim() : '';
    }
    if (text === '') continue;
    let rowMap = grid.get(row);
    if (!rowMap) {
      rowMap = new Map<number, string>();
      grid.set(row, rowMap);
    }
    rowMap.set(col, text);
    if (row > maxRow) maxRow = row;
  }

  const lines: string[] = [];
  for (let r = 1; r <= maxRow; r++) {
    const rowMap = grid.get(r);
    if (!rowMap || rowMap.size === 0) {
      lines.push('');
      continue;
    }
    let lastCol = 0;
    for (const c of rowMap.keys()) if (c > lastCol) lastCol = c;
    const cells: string[] = [];
    for (let c = 0; c <= lastCol; c++) cells.push(csvCell(rowMap.get(c) ?? ''));
    lines.push(cells.join(','));
  }
  while (lines.length > 0 && lines[lines.length - 1] === '') lines.pop();
  return lines.join('\n');
}

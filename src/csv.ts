import {
  GRID,
  clamp,
  playbookFor,
  sanitizeText,
  type Asset,
} from './types';

export type CsvField = 'id' | 'name' | 'zone' | 'load' | 'temp' | 'scrap' | 'kw' | 'amp' | 'active';

export interface CsvRow {
  line: number;
  id?: number;
  name?: string;
  zone?: string;
  load?: number;
  temp?: number;
  scrap?: number;
  kw?: number;
  active?: 0 | 1;
  raw: string[];
}

export interface CsvParseResult {
  rows: CsvRow[];
  delimiter: string;
  headerFound: boolean;
  headerLabels: string[];
  mapping: Partial<Record<CsvField, number>>;
  warnings: string[];
}

export interface CsvMergeResult {
  assets: Asset[];
  matched: number;
  unmatchedRows: number;
  warnings: string[];
}

const NEPALI_DIGITS = '०१२३४५६७८९';

/** Convert Devanagari digits to ASCII and strip BOM / non-breaking spaces. */
export function normalizeDigits(input: string): string {
  return String(input ?? '')
    .replace(/^\ufeff/, '')
    .replace(/[\u0966-\u096f]/g, (c) => String(NEPALI_DIGITS.indexOf(c)))
    .replace(/\u00a0/g, ' ');
}

export function detectDelimiter(text: string): string {
  const lines = normalizeDigits(text)
    .split(/\r?\n/)
    .filter((l) => l.trim().length > 0)
    .slice(0, 8);
  const candidates = [',', ';', '\t'];
  let best = ',';
  let bestScore = -1;
  for (const d of candidates) {
    let score = 0;
    for (const line of lines) {
      let count = 0;
      let quoted = false;
      for (let i = 0; i < line.length; i++) {
        const ch = line[i];
        if (ch === '"') quoted = !quoted;
        else if (!quoted && ch === d) count++;
      }
      if (count > 0) score += count;
    }
    if (score > bestScore) {
      bestScore = score;
      best = d;
    }
  }
  return best;
}

/** RFC4180-ish parser: supports quoted fields, escaped quotes, embedded newlines. */
export function parseDelimited(text: string, delimiter: string): string[][] {
  const src = normalizeDigits(text);
  const rows: string[][] = [];
  let row: string[] = [];
  let field = '';
  let quoted = false;
  for (let i = 0; i < src.length; i++) {
    const ch = src[i];
    if (quoted) {
      if (ch === '"') {
        if (src[i + 1] === '"') {
          field += '"';
          i++;
        } else quoted = false;
      } else field += ch;
    } else if (ch === '"') {
      quoted = true;
    } else if (ch === delimiter) {
      row.push(field.trim());
      field = '';
    } else if (ch === '\n' || ch === '\r') {
      if (ch === '\r' && src[i + 1] === '\n') i++;
      row.push(field.trim());
      field = '';
      if (row.some((c) => c.length > 0)) rows.push(row);
      row = [];
    } else field += ch;
  }
  row.push(field.trim());
  if (row.some((c) => c.length > 0)) rows.push(row);
  return rows;
}

/** Strip NPR / Rs. / %, °C, kW etc and return the first number, or null. */
export function parseNumber(input: string | undefined | null): number | null {
  if (input === undefined || input === null) return null;
  const s = normalizeDigits(String(input))
    .replace(/(?:npr|rs\.?|रु\.?|रुपैयाँ|₹)/gi, ' ')
    .replace(/(?:kw|kwh|kva|°c|℃|%|amp|amps|ampere|units?|pcs)/gi, ' ')
    .replace(/[, ]/g, '');
  if (!s || /^(na|n\/a|null|nil|none|-|--)$/i.test(s)) return null;
  const m = s.match(/[-+]?\d*\.?\d+/);
  if (!m) return null;
  const n = Number(m[0]);
  return Number.isFinite(n) ? n : null;
}

const BUCKETS: Array<[CsvField, RegExp]> = [
  ['active', /(active|status|running|run\b|online|चालु|अवस्था|सक्रिय)/i],
  ['temp', /(temp|heat|तापक्रम|ताप|°c|deg)/i],
  ['scrap', /(scrap|reject|waste|rejection|स्क्र्याप|फोहोर|नोक्सान)/i],
  ['amp', /(amp|current|एम्पियर|करेन्ट)/i],
  // Power before load: "Load kW" / "Power kW" is power, not a load percentage.
  ['kw', /(kw|power|kva|पावर|शक्ति|विद्युत)/i],
  ['load', /(load|oee|util|भार|लोड|उपयोग|क्षमता)/i],
  ['zone', /(zone|line|section|area|block|जोन|क्षेत्र|सेक्सन|लाइन)/i],
  ['name', /(name|machine|naam|मेसिन|नाम|equipment|device|asset)/i],
  ['id', /^(id|s\.?n\.?|#|code|क्रम|आईडी|संख्या)$/i],
];

export function classifyHeader(cell: string): CsvField | undefined {
  const s = String(cell ?? '').trim();
  if (!s) return undefined;
  for (const [field, re] of BUCKETS) {
    if (re.test(s)) return field;
  }
  return undefined;
}

function looksLikeHeader(row: string[]): Partial<Record<CsvField, number>> {
  const map: Partial<Record<CsvField, number>> = {};
  row.forEach((cell, idx) => {
    const field = classifyHeader(cell);
    if (field && map[field] === undefined) map[field] = idx;
  });
  const hits = Object.keys(map).length;
  // A header needs at least two recognised buckets and a meaningful identity or metric column.
  if (hits >= 2 && (map.name !== undefined || map.load !== undefined || map.temp !== undefined)) return map;
  return {};
}

function parseActive(raw: string | undefined): 0 | 1 | undefined {
  if (raw === undefined || raw === null) return undefined;
  const s = normalizeDigits(String(raw)).trim().toLowerCase();
  if (!s) return undefined;
  if (/^(1|yes|y|true|online|run|running|active|on|चालु|सक्रिय)$/.test(s)) return 1;
  if (/^(0|no|n|false|offline|off|down|stopped|inactive|बन्द|अवस्था बन्द)$/.test(s)) return 0;
  const n = parseNumber(s);
  if (n === null) return undefined;
  return n > 0 ? 1 : 0;
}

function median(values: number[]): number | undefined {
  if (!values.length) return undefined;
  const s = [...values].sort((a, b) => a - b);
  const mid = Math.floor(s.length / 2);
  return s.length % 2 ? s[mid] : (s[mid - 1] + s[mid]) / 2;
}

/** Offline heuristic CSV parser: tolerates mixed headers, blank rows, units, Nepali numerals. */
export function parseCsv(text: string): CsvParseResult {
  const warnings: string[] = [];
  const delimiter = detectDelimiter(text);
  const table = parseDelimited(text, delimiter);
  if (!table.length) {
    return { rows: [], delimiter, headerFound: false, headerLabels: [], mapping: {}, warnings: ['CSV is empty.'] };
  }

  let headerIdx = -1;
  let mapping: Partial<Record<CsvField, number>> = {};
  const scan = Math.min(table.length, 6);
  for (let i = 0; i < scan; i++) {
    const m = looksLikeHeader(table[i]);
    if (Object.keys(m).length) {
      headerIdx = i;
      mapping = m;
      break;
    }
  }
  let headerFound = headerIdx >= 0;
  let headerLabels: string[] = [];
  if (headerFound) {
    headerLabels = table[headerIdx].map((h) => normalizeDigits(h).trim());
  } else {
    // Positional fallback: name, zone, load, temp, scrap, kw, active.
    mapping = { name: 0, zone: 1, load: 2, temp: 3, scrap: 4, kw: 5, active: 6 };
    warnings.push('No recognisable header row — assumed columns: name, zone, load, temp, scrap, kw, active.');
  }

  const rows: CsvRow[] = [];
  const start = headerFound ? headerIdx + 1 : 0;
  for (let r = start; r < table.length; r++) {
    const raw = table[r];
    if (!raw.some((c) => c.trim().length > 0)) continue;
    // Comment / note lines (start with #) and single-cell notes are not machine rows.
    if (raw.length < 2) continue;
    if (/^\s*[#*]/.test(raw[0] ?? '')) continue;
    // Skip a repeated header line pasted into the middle of the log (header rows carry no numbers).
    if (headerFound && Object.keys(looksLikeHeader(raw)).length >= 2 && !raw.some((c) => parseNumber(c) !== null)) continue;
    // Stop at trailing notes / totals lines.
    if (/^\s*(#|total\b|note\b|footer\b|generated\b|prepared\b|end of\b)/i.test(raw[0] ?? '')) continue;
    // Skip separator-only rows.
    if (raw.every((c) => /^[-=_*#.\s]+$/.test(c))) continue;

    const get = (f: CsvField): string | undefined => {
      const idx = mapping[f];
      return idx === undefined ? undefined : raw[idx];
    };
    const num = (f: CsvField): number | undefined => {
      const n = parseNumber(get(f));
      if (n === null || n === undefined) return undefined;
      return n;
    };
    const row: CsvRow = { line: r + 1, raw };
    const id = num('id');
    if (id !== undefined) row.id = Math.round(id);
    const name = get('name');
    if (name) row.name = normalizeDigits(name).trim();
    const zone = get('zone');
    if (zone) row.zone = normalizeDigits(zone).trim();
    const load = num('load');
    if (load !== undefined) row.load = clamp(load, 0, 100);
    const temp = num('temp');
    if (temp !== undefined) row.temp = clamp(temp, -25, 140);
    const scrap = num('scrap');
    if (scrap !== undefined) row.scrap = clamp(scrap, 0, 100);
    if (mapping.kw !== undefined) {
      const kw = num('kw');
      if (kw !== undefined) row.kw = clamp(kw, 0, 500);
    } else if (mapping.amp !== undefined) {
      // 415V 3-phase, PF 0.85 approximation: kW = A * 0.415 * 1.732 * 0.85
      const amps = num('amp');
      if (amps !== undefined) {
        row.kw = clamp(amps * 0.611, 0, 500);
        warnings.push(`Line ${r + 1}: current converted to kW (A x 0.611, 415V 3-phase, PF 0.85).`);
      }
    }
    const active = parseActive(get('active'));
    if (active !== undefined) row.active = active;
    rows.push(row);
  }

  if (!rows.length) warnings.push('No data rows found after the header.');
  return { rows, delimiter, headerFound, headerLabels, mapping, warnings };
}

function normName(s: string): string {
  return normalizeDigits(s)
    .toLowerCase()
    .replace(/[^a-z0-9\u0900-\u097f]+/g, ' ')
    .replace(/\b(ltd|pvt|plant|unit|line|machine)\b/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

function namesMatch(a: string, b: string): boolean {
  const na = normName(a);
  const nb = normName(b);
  if (!na || !nb) return false;
  return na === nb || na.includes(nb) || nb.includes(na);
}

/** Fill missing numeric cells with column medians before merging. */
function imputeMissing(rows: CsvRow[], warnings: string[]): void {
  const fields: Array<'load' | 'temp' | 'scrap' | 'kw'> = ['load', 'temp', 'scrap', 'kw'];
  const defaults: Record<string, number> = { load: 65, temp: 50, scrap: 4, kw: 30 };
  for (const f of fields) {
    const present = rows.map((r) => r[f]).filter((v): v is number => typeof v === 'number');
    const med = median(present) ?? defaults[f];
    let filled = 0;
    for (const r of rows) {
      if (r[f] === undefined) {
        r[f] = med;
        filled++;
      }
    }
    if (filled) warnings.push(`Filled ${filled} blank ${f} value(s) with median ${Math.round(med * 10) / 10}.`);
  }
}

/**
 * Merge parsed CSV rows onto the existing cartridge assets.
 * Match order: explicit id -> fuzzy name -> next unmatched asset by row order.
 */
export function mergeCsv(result: CsvParseResult, inputAssets: Asset[]): CsvMergeResult {
  const warnings = [...result.warnings];
  const rows = result.rows.map((r) => ({ ...r }));
  if (!rows.length) {
    return { assets: inputAssets, matched: 0, unmatchedRows: 0, warnings: [...warnings, 'Nothing to merge.'] };
  }
  imputeMissing(rows, warnings);
  const assets = inputAssets.map((a) => ({ ...a }));
  const byId = new Map(assets.map((a) => [a.id, a]));
  const taken = new Set<number>();
  const rowMatch = new Map<number, Asset>();
  // "id"/"fuzzy" matches keep the name that is on the map; "order" matches take the CSV name.
  const rowMode = new Map<number, 'id' | 'fuzzy' | 'order'>();

  // Pass 1: explicit IDs.
  rows.forEach((row, ri) => {
    if (row.id !== undefined && byId.has(row.id) && !taken.has(row.id)) {
      const a = byId.get(row.id)!;
      rowMatch.set(ri, a);
      rowMode.set(ri, 'id');
      taken.add(a.id);
    }
  });
  // Pass 2: fuzzy names.
  rows.forEach((row, ri) => {
    if (rowMatch.has(ri) || !row.name) return;
    const found = assets.find((a) => !taken.has(a.id) && namesMatch(a.name, row.name!));
    if (found) {
      rowMatch.set(ri, found);
      rowMode.set(ri, 'fuzzy');
      taken.add(found.id);
    }
  });
  // Pass 3: assign remaining rows to remaining assets in order.
  const remainingAssets = assets.filter((a) => !taken.has(a.id)).sort((a, b) => a.id - b.id);
  let cursor = 0;
  rows.forEach((_row, ri) => {
    if (rowMatch.has(ri)) return;
    while (cursor < remainingAssets.length && taken.has(remainingAssets[cursor].id)) cursor++;
    if (cursor < remainingAssets.length) {
      const a = remainingAssets[cursor++];
      rowMatch.set(ri, a);
      rowMode.set(ri, 'order');
      taken.add(a.id);
    }
  });

  let matched = 0;
  let unmatchedRows = 0;
  rows.forEach((row, ri) => {
    const a = rowMatch.get(ri);
    if (!a) {
      unmatchedRows++;
      return;
    }
    matched++;
    const keepMapName = rowMode.get(ri) === 'id' || rowMode.get(ri) === 'fuzzy';
    if (row.name && !keepMapName) a.name = sanitizeText(row.name, 24) || a.name;
    if (row.zone && (!keepMapName || a.zone === '' || a.zone === '—')) a.zone = sanitizeText(row.zone, 16) || a.zone;
    if (row.load !== undefined) a.load = clamp(row.load, 0, 100);
    if (row.temp !== undefined) a.temp = clamp(row.temp, -25, 140);
    if (row.scrap !== undefined) a.scrap = clamp(row.scrap, 0, 100);
    if (row.kw !== undefined) a.kw = clamp(row.kw, 0, 500);
    if (row.active !== undefined) a.active = row.active;
    a.playbook = playbookFor(a.zone || 'Plant', a);
    a.name = sanitizeText(a.name, 24);
    a.zone = sanitizeText(a.zone, 16);
  });
  if (unmatchedRows) warnings.push(`${unmatchedRows} CSV row(s) had no machine on the map and were ignored.`);
  return { assets, matched, unmatchedRows, warnings };
}

/** True when a grid has no assets but has floor; used by UI hints. */
export function gridHasFloor(grid: Uint8Array): boolean {
  if (grid.length !== GRID * GRID) return false;
  for (let i = 0; i < grid.length; i++) if (grid[i] === 0) return true;
  return false;
}

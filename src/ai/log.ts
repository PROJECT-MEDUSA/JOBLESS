// Optional AI layer for the shift-log header row.
//
// The deterministic CSV pipeline stays the source of truth: this module only
// ever produces a *candidate* header rewrite plus a map for the UI to show.
// It never calls mergeCsv and never mutates app state — ui-integration decides
// whether to adopt `normalizedCsv`. Never throws.

import {
  parseCsv,
  classifyHeader,
  detectDelimiter,
  normalizeDigits,
  type CsvParseResult,
} from '../csv';
import { aiRequest } from './client';
import { guardEnum, type AiEnvelope } from './types';

export type CsvFieldKey = 'id'|'name'|'zone'|'load'|'temp'|'scrap'|'kw'|'amp'|'active';

export interface AiLogMapResult {
  mapping: Record<string, CsvFieldKey>;
  normalizedCsv: string | null;
  aiUsed: boolean;
  notes: string[];
  error?: string;
}

/** All nine canonical fields sent to the AI task (matches csv.ts CsvField). */
const CSV_FIELDS: readonly CsvFieldKey[] = [
  'id', 'name', 'zone', 'load', 'temp', 'scrap', 'kw', 'amp', 'active',
];

/** The eight core fields counted by the "sufficient" threshold ('active' is optional). */
const CORE_FIELDS: readonly CsvFieldKey[] = [
  'id', 'name', 'zone', 'load', 'temp', 'scrap', 'kw', 'amp',
];

const MIN_RECOGNIZED = 5;
const MIN_AI_ENTRIES = 3;
const MAX_AI_ENTRIES = 12;
const MAX_CSV_LENGTH = 200000;

interface LineSpan {
  text: string;
  start: number;
  end: number;
}

/** Build a header-string -> field map from already-normalised header labels. */
function mappingFromLabels(labels: string[]): Record<string, CsvFieldKey> {
  const out: Record<string, CsvFieldKey> = {};
  for (const label of labels) {
    const key = normalizeDigits(label).trim();
    if (!key || out[key] !== undefined) continue;
    const field = classifyHeader(key);
    if (field !== undefined) out[key] = field;
  }
  return out;
}

/** Split a single line into raw cells, preserving quote characters verbatim. */
function splitRawCells(line: string, delimiter: string): string[] {
  const cells: string[] = [];
  let cur = '';
  let quoted = false;
  for (let i = 0; i < line.length; i++) {
    const ch = line[i];
    if (quoted) {
      cur += ch;
      if (ch === '"') {
        if (line[i + 1] === '"') {
          cur += '"';
          i++;
        } else quoted = false;
      }
    } else if (ch === '"') {
      quoted = true;
      cur += ch;
    } else if (ch === delimiter) {
      cells.push(cur);
      cur = '';
    } else {
      cur += ch;
    }
  }
  cells.push(cur);
  return cells;
}

/** Logical (unquoted, digit-normalised, trimmed) value of a raw header cell. */
function cellKey(raw: string): string {
  let s = raw.trim();
  if (s.length >= 2 && s.startsWith('"') && s.endsWith('"')) {
    s = s.slice(1, -1).replace(/""/g, '"');
  }
  return normalizeDigits(s).trim();
}

/** RFC4180-style encoding for a canonical value (identifiers never need quotes). */
function encodeCell(value: string, delimiter: string): string {
  if (value.includes(delimiter) || value.includes('"') || value.includes('\n') || value.includes('\r')) {
    return `"${value.replace(/"/g, '""')}"`;
  }
  return value;
}

/** Original-text line spans; a span excludes the trailing line-break but keeps a trailing CR. */
function lineSpans(text: string): LineSpan[] {
  const spans: LineSpan[] = [];
  let start = 0;
  for (let i = 0; i < text.length; i++) {
    if (text[i] === '\n') {
      spans.push({ text: text.slice(start, i), start, end: i });
      start = i + 1;
    }
  }
  if (start < text.length) spans.push({ text: text.slice(start), start, end: text.length });
  return spans;
}

/** Locate the header line (mirrors csv.ts looksLikeHeader). */
function findHeaderSpan(spans: LineSpan[], delimiter: string): LineSpan | null {
  const scan = Math.min(spans.length, 6);
  for (let i = 0; i < scan; i++) {
    const raw = spans[i].text.replace(/\r$/, '');
    if (!raw.trim()) continue;
    const keys = splitRawCells(raw, delimiter).map(cellKey);
    const fields = keys.map(classifyHeader).filter((f): f is CsvFieldKey => f !== undefined);
    const unique = new Set<CsvFieldKey>(fields);
    if (unique.size >= 2 && (unique.has('name') || unique.has('load') || unique.has('temp'))) {
      return spans[i];
    }
  }
  return null;
}

/** Replace only the header line; every other byte of the original is preserved. */
function rewriteHeaderLine(
  csvText: string,
  delimiter: string,
  map: Record<string, CsvFieldKey>,
): string | null {
  const span = findHeaderSpan(lineSpans(csvText), delimiter);
  if (!span) return null;
  const raw = span.text.replace(/\r$/, '');
  const cells = splitRawCells(raw, delimiter);
  const out = cells.map((cell) => {
    const key = cellKey(cell);
    const field = key ? map[key] : undefined;
    // Mapped columns become canonical field names; unmapped cells stay byte-identical.
    return field !== undefined ? encodeCell(field, delimiter) : cell;
  });
  const eol = span.text.endsWith('\r') ? '\r' : '';
  const newHeader = out.join(delimiter) + eol;
  return csvText.slice(0, span.start) + newHeader + csvText.slice(span.end);
}

/** What the deterministic parser already understood from the header row. */
export function deterministicLogMapping(csvText: string): Record<string, CsvFieldKey> {
  try {
    const parsed = parseCsv(csvText);
    return mappingFromLabels(parsed.headerLabels);
  } catch {
    return {};
  }
}

/**
 * Map shift-log headers to canonical fields.
 *
 * When at least five of the eight core fields are already recognised by the
 * deterministic parser, no AI call is made. Otherwise (and only for small
 * inputs) the optional AI task proposes a map, which is guarded and used to
 * rewrite the header line only. Never throws.
 */
export async function aiMapLogHeaders(csvText: string): Promise<AiLogMapResult> {
  let det: Record<string, CsvFieldKey> = {};
  try {
    det = deterministicLogMapping(csvText);
  } catch {
    det = {};
  }

  const fallback = (reason: string, error?: string): AiLogMapResult => {
    const notes = [reason];
    if (Object.keys(det).length > 0) notes.push('Kept deterministic header mapping.');
    return {
      mapping: { ...det },
      normalizedCsv: null,
      aiUsed: false,
      notes: notes.slice(0, 4),
      ...(error ? { error } : {}),
    };
  };

  try {
    const parsed: CsvParseResult = parseCsv(csvText);
    const detValues = Object.values(det);
    const recognizedCore = CORE_FIELDS.filter((f) => detValues.includes(f)).length;

    // Fast path: deterministic headers are already good enough — no AI.
    if (recognizedCore >= MIN_RECOGNIZED) {
      return {
        mapping: { ...det },
        normalizedCsv: null,
        aiUsed: false,
        notes: ['deterministic header mapping sufficient'],
      };
    }

    if (typeof csvText !== 'string' || csvText.length >= MAX_CSV_LENGTH) {
      return fallback('AI header mapping skipped: CSV too large.');
    }

    const delimiter = detectDelimiter(csvText);
    const first3Lines = csvText.split(/\r?\n/).slice(0, 3).join('\n');

    // Keys proposed by the AI must be real (trimmed) header strings from the CSV.
    const headerSet = new Set<string>();
    for (const label of parsed.headerLabels) {
      const key = normalizeDigits(label).trim();
      if (key) headerSet.add(key);
    }
    for (const span of lineSpans(csvText)) {
      if (!span.text.trim()) continue;
      for (const raw of splitRawCells(span.text.replace(/\r$/, ''), delimiter)) {
        const key = cellKey(raw);
        if (key) headerSet.add(key);
      }
      break; // header candidates live in the first non-empty line
    }

    const facts = [
      { label: 'delimiter', value: delimiter === '\t' ? 'tab' : delimiter },
      { label: 'header labels', value: parsed.headerLabels.join(' | ').slice(0, 200) },
      { label: 'deterministic fields', value: detValues.join(',') || 'none' },
      { label: 'data rows', value: parsed.rows.length },
    ];

    let envelope: AiEnvelope<{ mapping?: Record<string, string> }>;
    try {
      envelope = await aiRequest<{ mapping?: Record<string, string> }>('log', {
        header: first3Lines,
        fields: [...CSV_FIELDS],
        facts,
      });
    } catch (err) {
      return fallback('AI header mapping request failed.', err instanceof Error ? err.message : String(err));
    }

    if (!envelope || envelope.ok !== true) {
      return fallback('AI header mapping unavailable.', envelope?.error || 'AI request did not return ok');
    }

    const rawMap = envelope.data?.mapping;
    if (!rawMap || typeof rawMap !== 'object' || Array.isArray(rawMap)) {
      return fallback('AI header map rejected: no mapping returned.');
    }

    const accepted: Record<string, CsvFieldKey> = {};
    const used = new Set<CsvFieldKey>();
    for (const rawKey of Object.keys(rawMap)) {
      if (Object.keys(accepted).length >= MAX_AI_ENTRIES) break;
      const key = normalizeDigits(rawKey).trim();
      if (!key || !headerSet.has(key)) continue;
      const field = guardEnum(rawMap[rawKey], CSV_FIELDS);
      if (field === null) continue;
      // Reject duplicate values; duplicates of 'active' are simply ignored/allowed.
      if (field !== 'active' && used.has(field)) continue;
      used.add(field);
      accepted[key] = field;
    }

    if (Object.keys(accepted).length < MIN_AI_ENTRIES) {
      return fallback('AI header map rejected: fewer than 3 valid columns.');
    }

    const normalizedCsv = rewriteHeaderLine(csvText, delimiter, accepted);
    if (normalizedCsv === null) {
      return fallback('AI header map rejected: header line not found.');
    }

    return {
      mapping: accepted,
      normalizedCsv,
      aiUsed: true,
      notes: ['AI header map applied to header line only.', 'Review before merging.'],
    };
  } catch (err) {
    return fallback(
      'AI header mapping failed; used deterministic mapping.',
      err instanceof Error ? err.message : String(err),
    );
  }
}

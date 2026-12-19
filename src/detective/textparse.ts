/**
 * Typed shift-log intake (P3.5) — deterministic, offline, pure parser.
 *
 * Turns plain typed / pasted shift figures into the same `DetectiveSlipWire` shape the
 * photo reader produces, so the existing pipeline (guard -> draftFromSlip -> review ->
 * approve -> engine -> anomaly -> brief -> card -> xlsx) is reused unchanged.
 *
 * Honesty rules (this parser never hallucinates):
 *  - a field that is not in the text stays `null` = unknown; nothing is invented or filled in;
 *  - unlabelled numbers are mapped ONLY when a row carries exactly four of them, all in range
 *    (runtime, output, rejected, energy) — partial or extra columns are never guessed;
 *  - a label that matches more than one field is treated as ambiguous and its value is dropped;
 *  - a row with fewer than two readable numbers is dropped with a warning;
 *  - known machine names only split a line when they start cleanly (line start, after a
 *    delimiter, or after another accepted name) and stand on word boundaries, so a name that
 *    is a substring of another word or number can never hijack a row;
 *  - `parseTypedSlip` returns `null` when nothing usable was parsed;
 *  - every row keeps the verbatim typed phrase as its quote;
 *  - confidence is capped at 0.9 (a parser is not a supervisor);
 *  - the draft is never auto-approved (the UI decides that).
 */
import type { DetectiveSlipMachineWire, DetectiveSlipWire } from './types';
import type { VisionField } from '../state/types';

export interface TypedSlipMachine {
  machine: string;
  runtimeMin: number | null;
  outputUnits: number | null;
  rejectedUnits: number | null;
  energyKwh: number | null;
  /** Verbatim typed phrase this row was parsed from. */
  quote: string;
  /** 0..1 parser confidence for the row (labelled > positional). */
  confidence: number;
}

export interface TypedSlip {
  machines: TypedSlipMachine[];
  shiftLengthMin: number | null;
  shiftName: string | null;
  date: string | null;
  supervisor: string | null;
  warnings: string[];
  language: 'en' | 'ne' | 'mixed';
  overallConfidence: number;
}

type FieldKey = 'runtimeMin' | 'outputUnits' | 'rejectedUnits' | 'energyKwh';

const FIELD_ORDER: FieldKey[] = ['runtimeMin', 'outputUnits', 'rejectedUnits', 'energyKwh'];
const FIELD_TEXT: Record<FieldKey, string> = {
  runtimeMin: 'runtime',
  outputUnits: 'output',
  rejectedUnits: 'rejected',
  energyKwh: 'energy',
};
const FIELD_RANGE: Record<FieldKey, readonly [number, number]> = {
  runtimeMin: [0, 1440],
  outputUnits: [0, 10_000_000],
  rejectedUnits: [0, 10_000_000],
  energyKwh: [0, 1_000_000],
};

const DEVANAGARI_DIGITS = '०१२३४५६७८९';
const MAX_ROWS = 12;
const MAX_QUOTE_CHARS = 200;
const MAX_NAME_CHARS = 60;
const MAX_WARNINGS = 12;
/**
 * Thousands separators only when followed by exactly three digits; otherwise plain numbers.
 * The lookahead refuses scientific notation ("1e9") so "1" is never read as the value.
 */
const NUM = '(?:-?\\d{1,3}(?:,\\d{3})+(?:\\.\\d+)?|-?\\d+(?:\\.\\d+)?)(?![eE][+-]?\\d)';
/** Only real unit words are consumed after a number (longest first), so a label is never eaten. */
const UNIT = '(?:minutes|minute|mins|min|kwh|units|unit|pcs|मिनेट|घण्टा)';
const PAIR_RE = new RegExp(`([\\p{L}][\\p{L} \\/_-]{0,24}?)\\s*[:=]?\\s*(${NUM})\\s*(${UNIT})?`, 'giu');
/** Positional scan: a number glued to a letter ("e9", "428min") is not a standalone value. */
const NUM_RE = new RegExp(`(?<![\\p{L}])(?:${NUM})`, 'gu');

const LABEL_PATTERNS: Array<[FieldKey, RegExp]> = [
  ['runtimeMin', /run|uptime|चालु|चलेको|सञ्चालन/],
  ['outputUnits', /output|produced|production|good|उत्पादन|उत्पाद/],
  ['rejectedUnits', /reject|rej\b|scrap|अस्वीकार|रिजेक्ट|खेर/],
  ['energyKwh', /energy|kwh|power|बिजुली|विद्युत|इनर्जी/],
];

/** Map Devanagari digits (०-९) to ASCII so `४३२०` reads as `4320`. */
export function normalizeDigits(text: string): string {
  let out = '';
  for (const ch of text) {
    const i = DEVANAGARI_DIGITS.indexOf(ch);
    out += i >= 0 ? String(i) : ch;
  }
  return out;
}

function escapeRe(s: string): string {
  return s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

function toNumber(raw: string): number | null {
  const n = Number(raw.replace(/,/g, ''));
  return Number.isFinite(n) ? n : null;
}

function inRange(key: FieldKey, value: number): boolean {
  const [lo, hi] = FIELD_RANGE[key];
  return value >= lo && value <= hi;
}

/** Every field a label could mean. One match = usable; two or more = ambiguous. */
function classifyLabels(label: string): FieldKey[] {
  const l = label.toLowerCase();
  return LABEL_PATTERNS.filter(([, re]) => re.test(l)).map(([k]) => k);
}

/** Exact field-label words — a typed name made only of these (or of digits) is not a machine. */
const LABEL_WORDS = new Set([
  'run', 'running', 'runtime', 'uptime', 'output', 'produced', 'production', 'good',
  'reject', 'rejected', 'rejects', 'scrap', 'energy', 'kwh', 'power',
  'चालु', 'चलेको', 'सञ्चालन', 'उत्पादन', 'उत्पाद', 'अस्वीकार', 'रिजेक्ट', 'खेर', 'बिजुली', 'विद्युत', 'इनर्जी',
]);

/** A machine name needs a letter or digit, no control characters, and at least one real word. */
function isNameLike(text: string): boolean {
  const t = text.trim();
  if (!t) return false;
  if (/[\u0000-\u001F\u007F]/.test(t)) return false;
  if (!/[\p{L}\p{N}]/u.test(t)) return false;
  const words = t.toLowerCase().split(/[\s._/-]+/).filter(Boolean);
  return words.some((w) => !LABEL_WORDS.has(w) && !/^\d+$/.test(w));
}

function detectLanguage(text: string): 'en' | 'ne' | 'mixed' {
  const dev = (text.match(/[\u0900-\u097F]/g) ?? []).length;
  const lat = (text.match(/[A-Za-z]/g) ?? []).length;
  if (!dev) return 'en';
  return lat ? 'mixed' : 'ne';
}

interface Header {
  rest: string;
  shiftLengthMin: number | null;
  shiftName: string | null;
  date: string | null;
  supervisor: string | null;
}

/** Pull optional labelled header fields (shift length / date / supervisor / shift name) out of the text. */
function extractHeader(text: string): Header {
  let rest = text;
  let shiftLengthMin: number | null = null;

  const len =
    /\b(?:shift\s*(?:length|duration|len)|अवधि)\s*[:=-]?\s*(\d+(?:\.\d+)?)\s*(hours|hour|hrs|hr|h|घण्टा|minutes|minute|mins|min|मिनेट)?/iu.exec(rest);
  if (len) {
    const v = Number(len[1]);
    if (Number.isFinite(v) && v > 0) {
      const unit = (len[2] ?? '').toLowerCase();
      const hours = unit === 'h' || unit.startsWith('hr') || unit.startsWith('hour') || unit === 'घण्टा';
      const mins = Math.round(hours ? v * 60 : v);
      if (mins > 0 && mins <= 1440) shiftLengthMin = mins;
    }
    rest = rest.replace(len[0], ' ');
  }

  const date = /\b(?:date|मिति)\s*[:=-]\s*(\d{4}-\d{1,2}-\d{1,2}|\d{1,2}[/.-]\d{1,2}[/.-]\d{2,4})/iu.exec(rest);
  const dateValue = date ? date[1] : null;
  if (date) rest = rest.replace(date[0], ' ');

  // Supervisor / shift name are only read from their own line, so a machine row is never eaten.
  const sup = /\b(?:supervisor|in-?charge|सुपरभाइजर)\s*[:=-]\s*([^\n,;|]{2,40})[ \t]*(?:\n|$)/iu.exec(rest);
  const supervisor = sup ? sup[1].trim() : null;
  if (sup) rest = rest.replace(sup[0], '\n');

  const name = /\bshift\s*[:=-]\s*([^\n,;|]{2,24})[ \t]*(?:\n|$)/iu.exec(rest);
  const shiftName = name ? name[1].trim() : null;
  if (name) rest = rest.replace(name[0], '\n');

  return { rest, shiftLengthMin, shiftName, date: dateValue, supervisor };
}

interface Segment {
  canonical: string | null;
  text: string;
  /** Length of the leading known name (canonical rows only) — removed by position, never by regex. */
  nameLen: number;
}

/**
 * Split the text into one segment per machine row: line by line, and inside a line by known
 * machine names when they start cleanly (line start, after a delimiter, or after another
 * accepted name) and stand on word boundaries. Rows whose name is not in the twin still
 * become their own row from their own line — nothing is merged into a neighbour.
 */
function segmentsFor(text: string, machineNames: readonly string[]): Segment[] {
  const names = [...new Set(machineNames.map((n) => n.trim()).filter(Boolean))].sort((a, b) => b.length - a.length);
  const lines = text
    .split(/\r?\n/)
    .map((l) => l.trim())
    .filter(Boolean);
  if (!names.length) return lines.map((l) => ({ canonical: null, text: l, nameLen: 0 }));

  const re = new RegExp(names.map((n) => `(?<![\\p{L}\\p{N}])${escapeRe(n)}(?![\\p{L}\\p{N}])`).join('|'), 'giu');
  const out: Segment[] = [];
  for (const line of lines) {
    re.lastIndex = 0;
    const hits: Array<{ index: number; matched: string }> = [];
    let m: RegExpExecArray | null;
    while ((m = re.exec(line)) !== null) {
      if (m[0].length === 0) {
        re.lastIndex++;
        continue;
      }
      hits.push({ index: m.index, matched: m[0] });
    }
    const accepted: Array<{ index: number; matched: string }> = [];
    let cursor = 0;
    for (const hit of hits) {
      if (hit.index < cursor) continue; // overlaps a longer accepted name
      const prefix = line.slice(cursor, hit.index).trim();
      if (prefix && !/[,;:|=.]$/.test(prefix)) continue; // not a clean row start — never hijack
      accepted.push(hit);
      cursor = hit.index + hit.matched.length;
    }
    if (!accepted.length) {
      out.push({ canonical: null, text: line, nameLen: 0 });
      continue;
    }
    for (let i = 0; i < accepted.length; i++) {
      const end = i + 1 < accepted.length ? accepted[i + 1].index : line.length;
      const canonical = names.find((n) => n.toLowerCase() === accepted[i].matched.toLowerCase()) ?? accepted[i].matched;
      out.push({ canonical, text: line.slice(accepted[i].index, end), nameLen: accepted[i].matched.length });
    }
  }
  return out;
}

/** Leading machine name of a row without a colon: words plus an optional trailing index ("Blow Moulder 1"). */
function leadingName(segment: string): { name: string; rest: string } | null {
  const m = /^([\p{L}][\p{L} .]*)(\d{1,3})?(?=\s*[,;:|=]|\s|$)/u.exec(segment);
  if (!m) return null;
  const name = `${m[1].trim()}${m[2] ? ` ${m[2]}` : ''}`.trim();
  if (!name) return null;
  return { name, rest: segment.slice(m[0].length) };
}

/** Parse one machine segment. Returns null when the row has fewer than two readable numbers. */
function parseRow(
  raw: string,
  canonical: string | null,
  nameLen: number,
  index: number,
  warnings: string[],
): TypedSlipMachine | null {
  const segment = raw.trim().replace(/^[\s,;:|=-]+/, '');
  if (!segment) return null;

  let name = canonical;
  let rest: string;
  if (canonical) {
    rest = segment.slice(nameLen);
  } else {
    const colon = segment.indexOf(':');
    const lead = leadingName(segment);
    const typed = (colon > 0 ? segment.slice(0, colon) : lead?.name ?? '').trim();
    if (!isNameLike(typed)) {
      warnings.push(`Line ${index + 1}: no machine name found — skipped.`);
      return null;
    }
    name = typed.slice(0, MAX_NAME_CHARS);
    rest = colon > 0 ? segment.slice(colon + 1) : lead?.rest ?? '';
  }
  rest = rest.replace(/^[\s,;:|=-]+/, '');

  if (/\d[eE][+-]?\d/.test(rest)) {
    warnings.push(`${name}: scientific notation (e.g. 1e9) is not read — write the full number.`);
  }

  const fields: Record<FieldKey, number | null> = {
    runtimeMin: null,
    outputUnits: null,
    rejectedUnits: null,
    energyKwh: null,
  };
  let labelled = 0;
  PAIR_RE.lastIndex = 0;
  let m: RegExpExecArray | null;
  while ((m = PAIR_RE.exec(rest)) !== null) {
    const label = (m[1] ?? '').trim();
    const value = toNumber(m[2]);
    if (value === null) continue;
    const keys = classifyLabels(label);
    if (keys.length === 0) continue; // unknown label — the number is dropped, never guessed
    if (keys.length > 1) {
      warnings.push(`${name}: label "${label}" could mean more than one field — value left unknown.`);
      continue;
    }
    const key = keys[0];
    if (fields[key] !== null) {
      warnings.push(
        `${name}: more than one ${FIELD_TEXT[key]} value on this line — kept the first; put each machine on its own line.`,
      );
      continue;
    }
    if (!inRange(key, value)) {
      warnings.push(`${name}: ${FIELD_TEXT[key]} ${value} is out of range — left unknown.`);
      continue;
    }
    fields[key] = value;
    labelled++;
  }

  let confidence = labelled >= 3 ? 0.9 : 0.8;
  if (labelled === 0) {
    // Positional (CSV-ish) row — mapped ONLY when exactly four in-range numbers are present.
    const nums: number[] = [];
    NUM_RE.lastIndex = 0;
    let n: RegExpExecArray | null;
    while ((n = NUM_RE.exec(rest)) !== null) {
      const v = toNumber(n[0]);
      if (v !== null) nums.push(v);
    }
    const usable = nums.length === 4 && FIELD_ORDER.every((key, i) => inRange(key, nums[i]));
    if (!usable) {
      warnings.push(
        nums.length
          ? `${name}: ${nums.length} unlabelled number(s) — label them (runtime, output, rejected, energy).`
          : `${name}: no numbers found — skipped.`,
      );
      return null;
    }
    FIELD_ORDER.forEach((key, i) => {
      fields[key] = nums[i];
    });
    warnings.push(`${name}: assumed column order runtime, output, rejected, energy.`);
    confidence = 0.7;
  }

  const known = FIELD_ORDER.filter((k) => fields[k] !== null);
  if (known.length < 2) {
    warnings.push(`${name}: only ${known.length} readable value(s) — skipped.`);
    return null;
  }
  for (const key of FIELD_ORDER) {
    if (fields[key] === null) warnings.push(`${name}: ${FIELD_TEXT[key]} not found — left unknown.`);
  }

  return {
    machine: (name ?? '').slice(0, MAX_NAME_CHARS),
    runtimeMin: fields.runtimeMin,
    outputUnits: fields.outputUnits,
    rejectedUnits: fields.rejectedUnits,
    energyKwh: fields.energyKwh,
    quote: segment.slice(0, MAX_QUOTE_CHARS),
    confidence,
  };
}

/**
 * Parse typed / pasted shift figures. Returns `null` when nothing usable was parsed —
 * the caller must then say so plainly instead of inventing a draft.
 */
export function parseTypedSlip(input: string, machineNames: readonly string[] = []): TypedSlip | null {
  const raw = typeof input === 'string' ? input : '';
  if (!raw.trim()) return null;
  const text = normalizeDigits(raw).replace(/\u00a0/g, ' ');
  const header = extractHeader(text);
  const warnings: string[] = [];
  const machines: TypedSlipMachine[] = [];
  let capWarned = false;
  segmentsFor(header.rest, machineNames).forEach((row, i) => {
    if (machines.length >= MAX_ROWS) {
      if (!capWarned) {
        warnings.push(`Only the first ${MAX_ROWS} machine rows are read.`);
        capWarned = true;
      }
      return;
    }
    const parsed = parseRow(row.text, row.canonical, row.nameLen, i, warnings);
    if (parsed) machines.push(parsed);
  });
  if (!machines.length) return null;
  const mean = machines.reduce((s, mm) => s + mm.confidence, 0) / machines.length;
  return {
    machines,
    shiftLengthMin: header.shiftLengthMin,
    shiftName: header.shiftName,
    date: header.date,
    supervisor: header.supervisor,
    warnings: warnings.slice(0, MAX_WARNINGS),
    language: detectLanguage(raw),
    overallConfidence: Math.min(0.9, Math.round(mean * 100) / 100),
  };
}

/** Build the reader wire for the parsed slip (same shape the photo reader returns). */
export function typedSlipToWire(slip: TypedSlip): DetectiveSlipWire {
  const field = (value: number | string | null, confidence: number, quote: string): VisionField => ({
    value,
    confidence,
    quote,
  });
  const machines: DetectiveSlipMachineWire[] = slip.machines.map((m) => ({
    machine: field(m.machine, m.confidence, m.quote),
    runtime_min: field(m.runtimeMin, m.runtimeMin === null ? 0 : m.confidence, m.runtimeMin === null ? '' : m.quote),
    output_units: field(m.outputUnits, m.outputUnits === null ? 0 : m.confidence, m.outputUnits === null ? '' : m.quote),
    rejected_units: field(m.rejectedUnits, m.rejectedUnits === null ? 0 : m.confidence, m.rejectedUnits === null ? '' : m.quote),
    energy_kwh: field(m.energyKwh, m.energyKwh === null ? 0 : m.confidence, m.energyKwh === null ? '' : m.quote),
  }));
  return {
    doc_type: 'shift_log',
    language: slip.language,
    shift: {
      date: field(slip.date, slip.date ? 0.9 : 0, slip.date ?? ''),
      shift_name: field(slip.shiftName, slip.shiftName ? 0.9 : 0, slip.shiftName ?? ''),
      supervisor: field(slip.supervisor, slip.supervisor ? 0.9 : 0, slip.supervisor ?? ''),
      // No verbatim phrase is kept for the header line, so the quote stays empty rather than invented.
      shift_length_min: field(slip.shiftLengthMin, slip.shiftLengthMin === null ? 0 : 0.9, ''),
    },
    machines,
    notes: [],
    overall_confidence: slip.overallConfidence,
    warnings: slip.warnings,
  };
}

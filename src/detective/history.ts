/**
 * Shift Loss Detective — return-loop ledger (local, append-only).
 *
 * Confirmed shifts are stored on this device only (localStorage) so the next
 * shift can be compared against a rolling median of the SAME provenance:
 *   - 'synthetic-demo' shifts are always eligible baselines (labelled demo).
 *   - 'plant-a' shifts become baselines only with explicit consent.
 *   - 'user-upload' shifts are permanently read-through: they are NEVER stored
 *     as baselines and never compared against another dataset.
 *
 * Pure helpers (medianOfEntries, entryMatchesKey) do the maths so tests and
 * the follow-up logic can run without any storage.
 */
import type { ShiftSnapshot, SnapshotMachine } from './types';

export const HISTORY_KEY = 'pt.detective.history.v1';
export const HISTORY_MAX_ENTRIES = 200;
export const ROLLING_WINDOW = 7;

export type HistoryDataset = 'synthetic-demo' | 'plant-a' | 'user-upload';

export interface HistoryMeta {
  sku: string;
  line: string;
  dataset: HistoryDataset;
  shiftName: string;
  date: string;
  approvedAt: string;
  /** Required true for 'plant-a' before the shift may become a baseline. */
  consent?: boolean;
}

export interface HistoryEntry {
  id: string;
  meta: HistoryMeta;
  snapshot: ShiftSnapshot;
  savedAt: string;
}

/** Identity of a comparison group — a shift only compares to its own group. */
export interface HistoryKey {
  sku: string;
  line: string;
  dataset: HistoryDataset;
  shiftName: string;
}

export interface SaveResult {
  ok: boolean;
  stored: boolean;
  reason?: string;
  error?: string;
}

export interface ImportResult {
  ok: boolean;
  error?: string;
  imported?: number;
}

const DATASETS: readonly HistoryDataset[] = ['synthetic-demo', 'plant-a', 'user-upload'];

function storage(): Storage | null {
  try {
    if (typeof window === 'undefined') return null;
    if (typeof localStorage === 'undefined') return null;
    return localStorage;
  } catch {
    return null;
  }
}

function isRecord(v: unknown): v is Record<string, unknown> {
  return !!v && typeof v === 'object' && !Array.isArray(v);
}

function numOrNull(v: unknown): number | null {
  return typeof v === 'number' && Number.isFinite(v) ? v : null;
}

function normName(s: string): string {
  return s
    .toLowerCase()
    .replace(/[^\p{L}\p{N}]+/gu, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

function guardMachine(v: unknown): SnapshotMachine | null {
  if (!isRecord(v) || typeof v.machine !== 'string' || !v.machine.trim()) return null;
  return {
    machine: v.machine.trim().slice(0, 80),
    runtimeMin: numOrNull(v.runtimeMin),
    outputUnits: numOrNull(v.outputUnits),
    rejectedUnits: numOrNull(v.rejectedUnits),
    energyKwh: numOrNull(v.energyKwh),
  };
}

function guardSnapshot(v: unknown): ShiftSnapshot | null {
  if (!isRecord(v) || !Array.isArray(v.machines)) return null;
  const machines = v.machines.map(guardMachine).filter((m): m is SnapshotMachine => m !== null);
  if (!machines.length) return null;
  const origin =
    v.origin === 'synthetic-sample' || v.origin === 'manual' ? v.origin : 'saved-confirmed';
  return {
    label: typeof v.label === 'string' ? v.label.slice(0, 160) : 'Confirmed shift',
    origin,
    shiftLengthMin: numOrNull(v.shiftLengthMin),
    machines,
  };
}

function guardMeta(v: unknown): HistoryMeta | null {
  if (!isRecord(v)) return null;
  const dataset = v.dataset;
  if (typeof dataset !== 'string' || !(DATASETS as readonly string[]).includes(dataset)) return null;
  const str = (x: unknown): string => (typeof x === 'string' ? x.trim().slice(0, 120) : '');
  const meta: HistoryMeta = {
    sku: str(v.sku),
    line: str(v.line),
    dataset: dataset as HistoryDataset,
    shiftName: str(v.shiftName),
    date: str(v.date),
    approvedAt: str(v.approvedAt),
  };
  if (v.consent === true) meta.consent = true;
  return meta;
}

function guardEntry(v: unknown): HistoryEntry | null {
  if (!isRecord(v)) return null;
  const meta = guardMeta(v.meta);
  const snapshot = guardSnapshot(v.snapshot);
  if (!meta || !snapshot) return null;
  if (typeof v.id !== 'string' || !v.id) return null;
  return {
    id: v.id.slice(0, 80),
    meta,
    snapshot,
    savedAt: typeof v.savedAt === 'string' ? v.savedAt : '',
  };
}

/** Only these datasets may ever serve as baselines. */
export function isBaselineEligible(meta: HistoryMeta): boolean {
  if (meta.dataset === 'synthetic-demo') return true;
  if (meta.dataset === 'plant-a') return meta.consent === true;
  return false; // 'user-upload' is permanently read-through
}

export function entryMatchesKey(entry: HistoryEntry, key: HistoryKey): boolean {
  const m = entry.meta;
  // Text tags compare normalised (case/space-insensitive), matching
  // engine.matchesBaselineKey; the dataset lock stays exact.
  return (
    normName(m.sku) === normName(key.sku) &&
    normName(m.line) === normName(key.line) &&
    m.dataset === key.dataset &&
    normName(m.shiftName) === normName(key.shiftName)
  );
}

function readEntries(): HistoryEntry[] {
  const store = storage();
  if (!store) return [];
  try {
    const raw = store.getItem(HISTORY_KEY);
    if (!raw) return [];
    const parsed: unknown = JSON.parse(raw);
    const list = Array.isArray(parsed)
      ? parsed
      : isRecord(parsed) && Array.isArray(parsed.entries)
        ? parsed.entries
        : [];
    return list
      .map(guardEntry)
      .filter((e): e is HistoryEntry => e !== null && e.meta.dataset !== 'user-upload')
      .slice(-HISTORY_MAX_ENTRIES);
  } catch {
    return [];
  }
}

function writeEntries(entries: HistoryEntry[]): boolean {
  const store = storage();
  if (!store) return false;
  try {
    store.setItem(HISTORY_KEY, JSON.stringify(entries.slice(-HISTORY_MAX_ENTRIES)));
    return true;
  } catch {
    return false;
  }
}

/** Oldest → newest confirmed shifts stored on this device (never throws). */
export function loadHistory(): HistoryEntry[] {
  return readEntries();
}

function newId(): string {
  return `h-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 8)}`;
}

/**
 * Append a supervisor-confirmed shift. 'user-upload' is read-through (never
 * stored); 'plant-a' needs explicit consent. Returns whether it was stored.
 */
export function saveConfirmedShift(snapshot: ShiftSnapshot, meta: HistoryMeta): SaveResult {
  const cleanSnap = guardSnapshot(snapshot);
  const cleanMeta = guardMeta(meta);
  if (!cleanSnap || !cleanMeta) {
    return { ok: false, stored: false, error: 'Invalid snapshot or metadata' };
  }
  if (cleanMeta.dataset === 'user-upload') {
    return {
      ok: true,
      stored: false,
      reason: 'user-upload shifts are read-through and never stored as baselines',
    };
  }
  if (!isBaselineEligible(cleanMeta)) {
    return {
      ok: true,
      stored: false,
      reason: 'plant-a shifts need explicit consent before becoming baselines',
    };
  }
  const entry: HistoryEntry = {
    id: newId(),
    meta: cleanMeta,
    snapshot: { ...cleanSnap, origin: 'saved-confirmed' },
    savedAt: new Date().toISOString(),
  };
  const entries = readEntries();
  entries.push(entry);
  if (!writeEntries(entries)) {
    return { ok: false, stored: false, error: 'Storage unavailable or full' };
  }
  return { ok: true, stored: true };
}

const r2 = (v: number): number => Math.round(v * 100) / 100;

function median(values: number[]): number | null {
  if (!values.length) return null;
  const sorted = [...values].sort((a, b) => a - b);
  const mid = Math.floor(sorted.length / 2);
  const v = sorted.length % 2 ? sorted[mid] : (sorted[mid - 1] + sorted[mid]) / 2;
  return r2(v);
}

/**
 * Pure per-machine-field median across entries (oldest → newest). The machine
 * list of the MOST RECENT entry is canonical; each field takes the median of
 * its known (non-null) values across the entries. Unknown stays unknown.
 */
export function medianOfEntries(entries: HistoryEntry[]): ShiftSnapshot | null {
  if (!entries.length) return null;
  const last = entries[entries.length - 1];
  const machines: SnapshotMachine[] = last.snapshot.machines.map((cm) => {
    const target = normName(cm.machine);
    const vals = { runtimeMin: [] as number[], outputUnits: [] as number[], rejectedUnits: [] as number[], energyKwh: [] as number[] };
    for (const e of entries) {
      const row = e.snapshot.machines.find((m) => normName(m.machine) === target);
      if (!row) continue;
      if (row.runtimeMin !== null) vals.runtimeMin.push(row.runtimeMin);
      if (row.outputUnits !== null) vals.outputUnits.push(row.outputUnits);
      if (row.rejectedUnits !== null) vals.rejectedUnits.push(row.rejectedUnits);
      if (row.energyKwh !== null) vals.energyKwh.push(row.energyKwh);
    }
    return {
      machine: cm.machine,
      runtimeMin: median(vals.runtimeMin),
      outputUnits: median(vals.outputUnits),
      rejectedUnits: median(vals.rejectedUnits),
      energyKwh: median(vals.energyKwh),
    };
  });
  const shiftLens = entries
    .map((e) => e.snapshot.shiftLengthMin)
    .filter((v): v is number => v !== null);
  return {
    label: `Rolling median of last ${entries.length} confirmed shift${entries.length === 1 ? '' : 's'}`,
    origin: 'saved-confirmed',
    shiftLengthMin: median(shiftLens),
    machines,
  };
}

/**
 * Median of the last <= n confirmed shifts matching the key (same sku, line,
 * dataset AND shift name). 'user-upload' never yields a baseline. Returns null
 * when nothing matches.
 */
export function rollingMedian(key: HistoryKey, n: number = ROLLING_WINDOW): ShiftSnapshot | null {
  if (key.dataset === 'user-upload') return null;
  const window = Number.isFinite(n) && n > 0 ? Math.floor(n) : ROLLING_WINDOW;
  const matched = readEntries().filter(
    (e) => entryMatchesKey(e, key) && isBaselineEligible(e.meta),
  );
  if (!matched.length) return null;
  return medianOfEntries(matched.slice(-window));
}

/** JSON export of the stored ledger (versioned wrapper). */
export function exportHistory(): string {
  return JSON.stringify({ version: 1, key: HISTORY_KEY, entries: readEntries() });
}

/**
 * Import a previously exported ledger. Invalid JSON or entries reject the whole
 * import; non-eligible entries ('user-upload', unconsented 'plant-a') are
 * dropped. Entries already present (same id) are not duplicated.
 */
export function importHistory(json: string): ImportResult {
  let parsed: unknown;
  try {
    parsed = JSON.parse(json);
  } catch {
    return { ok: false, error: 'Not valid JSON' };
  }
  const list = Array.isArray(parsed)
    ? parsed
    : isRecord(parsed) && Array.isArray(parsed.entries)
      ? parsed.entries
      : null;
  if (!list) return { ok: false, error: 'Expected an entries array' };
  const incoming: HistoryEntry[] = [];
  for (const raw of list) {
    const entry = guardEntry(raw);
    if (!entry) return { ok: false, error: 'Invalid history entry in import' };
    if (!isBaselineEligible(entry.meta)) continue; // read-through / unconsented never become baselines
    incoming.push(entry);
  }
  const existing = readEntries();
  const ids = new Set(existing.map((e) => e.id));
  let added = 0;
  for (const e of incoming) {
    if (ids.has(e.id)) continue;
    existing.push(e);
    ids.add(e.id);
    added++;
  }
  if (added && !writeEntries(existing)) {
    return { ok: false, error: 'Storage unavailable or full' };
  }
  return { ok: true, imported: added };
}
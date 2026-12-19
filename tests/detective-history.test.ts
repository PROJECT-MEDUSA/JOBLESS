// @vitest-environment jsdom
// Shift Loss Detective — return-loop ledger (history.ts) tests.
// localStorage is provided by jsdom and cleared before every test.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  HISTORY_KEY,
  HISTORY_MAX_ENTRIES,
  ROLLING_WINDOW,
  entryMatchesKey,
  exportHistory,
  importHistory,
  isBaselineEligible,
  loadHistory,
  medianOfEntries,
  rollingMedian,
  saveConfirmedShift,
} from '../src/detective/history';
import type {
  HistoryDataset,
  HistoryEntry,
  HistoryKey,
  HistoryMeta,
} from '../src/detective/history';
import type { ShiftSnapshot, SnapshotMachine } from '../src/detective/types';

const META: HistoryMeta = {
  sku: 'SKU-1',
  line: 'Line A',
  dataset: 'synthetic-demo',
  shiftName: 'Night',
  date: '2026-12-01',
  approvedAt: '2026-12-01T22:00:00.000Z',
};

function makeMeta(overrides: Partial<HistoryMeta> = {}): HistoryMeta {
  return { ...META, ...overrides };
}

function snap(
  rejectedUnits: number | null = 10,
  runtimeMin: number | null = 470,
  label = 'Confirmed shift',
): ShiftSnapshot {
  return {
    label,
    origin: 'saved-confirmed',
    shiftLengthMin: 480,
    machines: [
      { machine: 'Blow Moulder 1', runtimeMin, outputUnits: 990, rejectedUnits, energyKwh: 100 },
    ],
  };
}

function entry(
  id: string,
  opts: {
    meta?: Partial<HistoryMeta>;
    machine?: Partial<SnapshotMachine>;
    machines?: SnapshotMachine[];
    shiftLengthMin?: number | null;
    savedAt?: string;
  } = {},
): HistoryEntry {
  return {
    id,
    meta: { ...META, ...opts.meta },
    snapshot: {
      label: `Shift ${id}`,
      origin: 'saved-confirmed',
      shiftLengthMin: opts.shiftLengthMin !== undefined ? opts.shiftLengthMin : 480,
      machines: opts.machines ?? [
        {
          machine: 'Blow Moulder 1',
          runtimeMin: 470,
          outputUnits: 990,
          rejectedUnits: 10,
          energyKwh: 100,
          ...opts.machine,
        },
      ],
    },
    savedAt: opts.savedAt ?? '2026-12-01T22:05:00.000Z',
  };
}

function writeRaw(value: unknown): void {
  localStorage.setItem(HISTORY_KEY, typeof value === 'string' ? value : JSON.stringify(value));
}

beforeEach(() => {
  localStorage.clear();
});

afterEach(() => {
  vi.restoreAllMocks();
  localStorage.clear();
});

describe('saveConfirmedShift', () => {
  it('stores synthetic-demo shifts in the local ledger', () => {
    const res = saveConfirmedShift(snap(10), makeMeta());
    expect(res).toEqual({ ok: true, stored: true });

    const entries = loadHistory();
    expect(entries).toHaveLength(1);
    expect(entries[0].id).toBeTruthy();
    expect(entries[0].savedAt).toBeTruthy();
    expect(entries[0].meta).toEqual(makeMeta());
    expect(entries[0].snapshot.origin).toBe('saved-confirmed');
    expect(entries[0].snapshot.machines[0].rejectedUnits).toBe(10);
  });

  it('stores plant-a only with explicit consent', () => {
    const meta = makeMeta({ dataset: 'plant-a' });

    const refused = saveConfirmedShift(snap(10), meta);
    expect(refused.ok).toBe(true);
    expect(refused.stored).toBe(false);
    expect(refused.reason ?? '').toMatch(/consent/i);
    expect(loadHistory()).toEqual([]);
    expect(localStorage.getItem(HISTORY_KEY)).toBeNull();

    const accepted = saveConfirmedShift(snap(10), { ...meta, consent: true });
    expect(accepted).toEqual({ ok: true, stored: true });
    const entries = loadHistory();
    expect(entries).toHaveLength(1);
    expect(entries[0].meta.dataset).toBe('plant-a');
    expect(entries[0].meta.consent).toBe(true);
  });

  it('never stores user-upload shifts (read-through)', () => {
    const res = saveConfirmedShift(snap(10), makeMeta({ dataset: 'user-upload', consent: true }));
    expect(res.ok).toBe(true);
    expect(res.stored).toBe(false);
    expect(res.reason ?? '').toMatch(/read-through/i);
    expect(loadHistory()).toEqual([]);
    expect(localStorage.getItem(HISTORY_KEY)).toBeNull();
  });

  it('rejects an invalid snapshot or metadata with ok:false', () => {
    const badDataset = saveConfirmedShift(snap(10), { ...META, dataset: 'bogus' as HistoryDataset });
    expect(badDataset.ok).toBe(false);
    expect(badDataset.stored).toBe(false);
    expect(badDataset.error ?? '').toBeTruthy();

    const nullMeta = saveConfirmedShift(snap(10), null as unknown as HistoryMeta);
    expect(nullMeta.ok).toBe(false);
    expect(nullMeta.stored).toBe(false);

    const nullSnap = saveConfirmedShift(null as unknown as ShiftSnapshot, makeMeta());
    expect(nullSnap.ok).toBe(false);
    expect(nullSnap.stored).toBe(false);

    const noMachines = saveConfirmedShift({ ...snap(10), machines: [] }, makeMeta());
    expect(noMachines.ok).toBe(false);
    expect(noMachines.stored).toBe(false);

    const nameless = saveConfirmedShift(
      {
        ...snap(10),
        machines: [{ machine: '   ', runtimeMin: 470, outputUnits: 990, rejectedUnits: 10, energyKwh: 100 }],
      },
      makeMeta(),
    );
    expect(nameless.ok).toBe(false);
    expect(nameless.stored).toBe(false);

    expect(loadHistory()).toEqual([]);
  });

  it('returns ok:false, stored:false when storage write fails (quota / unavailable)', () => {
    vi.spyOn(Storage.prototype, 'setItem').mockImplementation(() => {
      throw new Error('QuotaExceededError');
    });
    const res = saveConfirmedShift(snap(10), makeMeta());
    expect(res.ok).toBe(false);
    expect(res.stored).toBe(false);
    expect(res.error ?? '').toMatch(/storage/i);
  });
});

describe('loadHistory', () => {
  it('returns stored entries oldest -> newest', () => {
    saveConfirmedShift(snap(10, 470, 'first'), makeMeta({ date: '2026-12-01' }));
    saveConfirmedShift(snap(20, 460, 'second'), makeMeta({ date: '2026-12-02' }));
    saveConfirmedShift(snap(30, 450, 'third'), makeMeta({ date: '2026-12-03' }));

    const entries = loadHistory();
    expect(entries.map((e) => e.snapshot.label)).toEqual(['first', 'second', 'third']);
    expect(entries.map((e) => e.meta.date)).toEqual(['2026-12-01', '2026-12-02', '2026-12-03']);
    expect(entries.map((e) => e.snapshot.machines[0].rejectedUnits)).toEqual([10, 20, 30]);
  });

  it('survives corrupted JSON and non-array garbage (returns [])', () => {
    for (const raw of ['{not json', '42', '"hello"', '{"foo":1}', '{"entries":"nope"}', 'null', 'true']) {
      localStorage.setItem(HISTORY_KEY, raw);
      expect(loadHistory()).toEqual([]);
    }
  });

  it('accepts the versioned wrapper form in storage', () => {
    writeRaw({ version: 1, key: HISTORY_KEY, entries: [entry('h-1'), entry('h-2')] });
    expect(loadHistory().map((e) => e.id)).toEqual(['h-1', 'h-2']);
  });

  it('caps the ledger at HISTORY_MAX_ENTRIES, keeping the newest entries', () => {
    const many = Array.from({ length: HISTORY_MAX_ENTRIES + 5 }, (_, i) => entry(`h-${i + 1}`));
    writeRaw(many);

    const loaded = loadHistory();
    expect(loaded).toHaveLength(HISTORY_MAX_ENTRIES);
    expect(loaded[0].id).toBe('h-6');
    expect(loaded[loaded.length - 1].id).toBe(`h-${HISTORY_MAX_ENTRIES + 5}`);
  });

  it('drops malformed entries and keeps the valid ones', () => {
    writeRaw([
      entry('good-1'),
      null,
      {},
      { id: 'no-meta', snapshot: snap(10), savedAt: '' },
      { id: 'no-snapshot', meta: META, savedAt: '' },
      { ...entry('bad-dataset'), meta: { ...META, dataset: 'unknown-dataset' } },
      { ...entry('bad-machines'), snapshot: { ...snap(10), machines: [] } },
      { ...entry('no-id'), id: '' },
      entry('good-2'),
    ]);

    expect(loadHistory().map((e) => e.id)).toEqual(['good-1', 'good-2']);
  });

  it('drops persisted user-upload entries even when hand-written into storage', () => {
    writeRaw([
      entry('demo-1'),
      entry('upload-1', { meta: { dataset: 'user-upload', consent: true } }),
      entry('plant-1', { meta: { dataset: 'plant-a', consent: true } }),
    ]);

    const loaded = loadHistory();
    expect(loaded.map((e) => e.id)).toEqual(['demo-1', 'plant-1']);
    expect(loaded.every((e) => e.meta.dataset !== 'user-upload')).toBe(true);
  });
});

describe('isBaselineEligible', () => {
  it('allows synthetic-demo always and plant-a only with consent', () => {
    expect(isBaselineEligible(makeMeta({ dataset: 'synthetic-demo' }))).toBe(true);
    expect(isBaselineEligible(makeMeta({ dataset: 'synthetic-demo', consent: false }))).toBe(true);
    expect(isBaselineEligible(makeMeta({ dataset: 'plant-a' }))).toBe(false);
    expect(isBaselineEligible(makeMeta({ dataset: 'plant-a', consent: false }))).toBe(false);
    expect(isBaselineEligible(makeMeta({ dataset: 'plant-a', consent: true }))).toBe(true);
  });

  it('never allows user-upload, even with consent', () => {
    expect(isBaselineEligible(makeMeta({ dataset: 'user-upload' }))).toBe(false);
    expect(isBaselineEligible(makeMeta({ dataset: 'user-upload', consent: true }))).toBe(false);
  });
});

describe('entryMatchesKey', () => {
  const key: HistoryKey = { sku: 'SKU-1', line: 'Line A', dataset: 'synthetic-demo', shiftName: 'Night' };
  const e = entry('h-1');

  it('matches on normalised sku, line and shiftName; dataset must be exact', () => {
    expect(entryMatchesKey(e, key)).toBe(true);
    expect(entryMatchesKey(e, { ...key, sku: 'sku-1' })).toBe(true);
    expect(entryMatchesKey(e, { ...key, line: 'line a' })).toBe(true);
    expect(entryMatchesKey(e, { ...key, shiftName: 'night' })).toBe(true);
    expect(entryMatchesKey(e, { ...key, sku: 'SKU-2' })).toBe(false);
    expect(entryMatchesKey(e, { ...key, line: 'Line B' })).toBe(false);
    expect(entryMatchesKey(e, { ...key, dataset: 'plant-a' })).toBe(false);
    expect(entryMatchesKey(e, { ...key, shiftName: 'Day' })).toBe(false);
  });
});

describe('medianOfEntries', () => {
  it('returns null for an empty list', () => {
    expect(medianOfEntries([])).toBeNull();
  });

  it('computes per-field medians for odd counts and labels the window', () => {
    const med = medianOfEntries([
      entry('a', { machine: { runtimeMin: 470, outputUnits: 100, rejectedUnits: 10, energyKwh: 5 } }),
      entry('b', { machine: { runtimeMin: 480, outputUnits: 200, rejectedUnits: 20, energyKwh: 15 } }),
      entry('c', { machine: { runtimeMin: 490, outputUnits: 300, rejectedUnits: 30, energyKwh: 25 } }),
    ]);

    expect(med).not.toBeNull();
    expect(med!.label).toBe('Rolling median of last 3 confirmed shifts');
    expect(med!.origin).toBe('saved-confirmed');
    expect(med!.shiftLengthMin).toBe(480);
    expect(med!.machines).toEqual([
      { machine: 'Blow Moulder 1', runtimeMin: 480, outputUnits: 200, rejectedUnits: 20, energyKwh: 15 },
    ]);
  });

  it('averages the two middle values for even counts and ignores nulls', () => {
    const med = medianOfEntries([
      entry('a', {
        shiftLengthMin: 480,
        machine: { runtimeMin: 470, outputUnits: null, rejectedUnits: 10, energyKwh: null },
      }),
      entry('b', {
        shiftLengthMin: null,
        machine: { runtimeMin: null, outputUnits: 100, rejectedUnits: 20, energyKwh: 5 },
      }),
      entry('c', {
        shiftLengthMin: 500,
        machine: { runtimeMin: 490, outputUnits: null, rejectedUnits: null, energyKwh: null },
      }),
      entry('d', {
        shiftLengthMin: null,
        machine: { runtimeMin: 500, outputUnits: 300, rejectedUnits: 40, energyKwh: 25 },
      }),
    ])!;

    expect(med.shiftLengthMin).toBe(490); // [480, 500]
    expect(med.machines[0]).toEqual({
      machine: 'Blow Moulder 1',
      runtimeMin: 490, // [470, 490, 500]
      outputUnits: 200, // [100, 300]
      rejectedUnits: 20, // [10, 20, 40]
      energyKwh: 15, // [5, 25]
    });
  });

  it('keeps fields unknown (null) when every value is null', () => {
    const med = medianOfEntries([
      entry('a', {
        shiftLengthMin: null,
        machine: { runtimeMin: null, outputUnits: null, rejectedUnits: null, energyKwh: null },
      }),
      entry('b', {
        shiftLengthMin: null,
        machine: { runtimeMin: null, outputUnits: null, rejectedUnits: null, energyKwh: null },
      }),
    ])!;

    expect(med.shiftLengthMin).toBeNull();
    expect(med.machines[0]).toEqual({
      machine: 'Blow Moulder 1',
      runtimeMin: null,
      outputUnits: null,
      rejectedUnits: null,
      energyKwh: null,
    });
  });

  it('uses the machine list of the most recent entry as canonical', () => {
    const oldSnap: SnapshotMachine[] = [
      { machine: 'Old Machine', runtimeMin: 400, outputUnits: 500, rejectedUnits: 50, energyKwh: 60 },
      { machine: 'Blow Moulder 1', runtimeMin: 470, outputUnits: 990, rejectedUnits: 10, energyKwh: 100 },
    ];
    const midSnap: SnapshotMachine[] = [
      { machine: 'blow moulder 1', runtimeMin: 490, outputUnits: 1010, rejectedUnits: 30, energyKwh: 120 },
    ];
    const recentSnap: SnapshotMachine[] = [
      { machine: 'Blow Moulder 1', runtimeMin: 480, outputUnits: 1000, rejectedUnits: 20, energyKwh: 110 },
      { machine: 'New Machine', runtimeMin: 420, outputUnits: 700, rejectedUnits: 7, energyKwh: 80 },
    ];

    const med = medianOfEntries([
      entry('old', { machines: oldSnap }),
      entry('mid', { machines: midSnap }),
      entry('recent', { machines: recentSnap }),
    ])!;

    expect(med.machines.map((m) => m.machine)).toEqual(['Blow Moulder 1', 'New Machine']);
    expect(med.machines[0]).toEqual({
      machine: 'Blow Moulder 1',
      runtimeMin: 480, // [470, 490, 480]
      outputUnits: 1000, // [990, 1010, 1000]
      rejectedUnits: 20, // [10, 30, 20]
      energyKwh: 110, // [100, 120, 110]
    });
    expect(med.machines[1]).toEqual({
      machine: 'New Machine',
      runtimeMin: 420,
      outputUnits: 700,
      rejectedUnits: 7,
      energyKwh: 80,
    });
  });

  it('uses the singular label for a single entry', () => {
    expect(medianOfEntries([entry('one')])!.label).toBe('Rolling median of last 1 confirmed shift');
  });
});

describe('rollingMedian', () => {
  const key: HistoryKey = { sku: 'SKU-1', line: 'Line A', dataset: 'synthetic-demo', shiftName: 'Night' };

  it('returns null for user-upload keys', () => {
    writeRaw([entry('u-1', { meta: { dataset: 'user-upload' } })]);
    expect(rollingMedian({ ...key, dataset: 'user-upload' })).toBeNull();
  });

  it('returns null when nothing matches', () => {
    expect(rollingMedian(key)).toBeNull();
    writeRaw([entry('other', { meta: { sku: 'SKU-2' } })]);
    expect(rollingMedian(key)).toBeNull();
  });

  it('filters by key and baseline eligibility', () => {
    writeRaw([
      entry('match-1', { machine: { rejectedUnits: 10 } }),
      entry('match-2', { machine: { rejectedUnits: 20 } }),
      entry('match-3', { machine: { rejectedUnits: 30 } }),
      entry('wrong-sku', { meta: { sku: 'SKU-2' }, machine: { rejectedUnits: 999 } }),
      entry('wrong-line', { meta: { line: 'Line B' }, machine: { rejectedUnits: 999 } }),
      entry('wrong-shift', { meta: { shiftName: 'Day' }, machine: { rejectedUnits: 999 } }),
      entry('wrong-dataset', {
        meta: { dataset: 'plant-a', consent: true },
        machine: { rejectedUnits: 999 },
      }),
      entry('unconsented', { meta: { dataset: 'plant-a' }, machine: { rejectedUnits: 999 } }),
      entry('upload', { meta: { dataset: 'user-upload' }, machine: { rejectedUnits: 999 } }),
    ]);

    const med = rollingMedian(key)!;
    expect(med.machines[0].rejectedUnits).toBe(20);
    expect(med.label).toBe('Rolling median of last 3 confirmed shifts');
  });

  it('ignores unconsented plant-a entries but uses consented ones', () => {
    const plantKey: HistoryKey = { ...key, dataset: 'plant-a' };
    writeRaw([
      entry('p-1', { meta: { dataset: 'plant-a' }, machine: { rejectedUnits: 100 } }),
      entry('p-2', { meta: { dataset: 'plant-a' }, machine: { rejectedUnits: 200 } }),
      entry('p-ok', { meta: { dataset: 'plant-a', consent: true }, machine: { rejectedUnits: 30 } }),
    ]);

    const med = rollingMedian(plantKey)!;
    expect(med.label).toBe('Rolling median of last 1 confirmed shift');
    expect(med.machines[0].rejectedUnits).toBe(30);
  });

  it('uses only the last n matching entries when n is supplied', () => {
    writeRaw([
      entry('r-1', { machine: { rejectedUnits: 100 } }),
      entry('r-2', { machine: { rejectedUnits: 100 } }),
      entry('r-3', { machine: { rejectedUnits: 100 } }),
      entry('r-4', { machine: { rejectedUnits: 10 } }),
      entry('r-5', { machine: { rejectedUnits: 10 } }),
    ]);

    expect(rollingMedian(key, 2)!.machines[0].rejectedUnits).toBe(10);
    expect(rollingMedian(key, 5)!.machines[0].rejectedUnits).toBe(100);
    expect(rollingMedian(key, 50)!.machines[0].rejectedUnits).toBe(100);
  });

  it('defaults to the last ROLLING_WINDOW (7) matching entries', () => {
    expect(ROLLING_WINDOW).toBe(7);
    const old = Array.from({ length: 8 }, (_, i) => entry(`old-${i}`, { machine: { runtimeMin: 400 } }));
    const recent = Array.from({ length: 7 }, (_, i) => entry(`new-${i}`, { machine: { runtimeMin: 470 } }));
    writeRaw([...old, ...recent]);

    const def = rollingMedian(key)!;
    expect(def.machines[0].runtimeMin).toBe(470);
    expect(def.label).toBe('Rolling median of last 7 confirmed shifts');

    const wide = rollingMedian(key, 20)!;
    expect(wide.machines[0].runtimeMin).toBe(400);
    expect(wide.label).toBe('Rolling median of last 15 confirmed shifts');
  });
});

describe('exportHistory / importHistory', () => {
  it('exports a versioned wrapper', () => {
    const parsed = JSON.parse(exportHistory()) as { version: number; key: string; entries: unknown[] };
    expect(parsed).toEqual({ version: 1, key: HISTORY_KEY, entries: [] });
  });

  it('round-trips the stored ledger into an empty store', () => {
    saveConfirmedShift(snap(10, 470, 'first'), makeMeta({ date: '2026-12-01' }));
    saveConfirmedShift(snap(20, 460, 'second'), makeMeta({ date: '2026-12-02' }));
    const before = loadHistory();
    expect(before).toHaveLength(2);

    const json = exportHistory();
    const wrapper = JSON.parse(json) as { version: number; key: string; entries: HistoryEntry[] };
    expect(wrapper.version).toBe(1);
    expect(wrapper.key).toBe(HISTORY_KEY);
    expect(wrapper.entries).toHaveLength(2);

    localStorage.clear();
    expect(importHistory(json)).toEqual({ ok: true, imported: 2 });
    expect(loadHistory()).toEqual(before);
  });

  it('dedupes by id and does not duplicate on re-import', () => {
    saveConfirmedShift(snap(10), makeMeta());
    const json = exportHistory();
    expect(importHistory(json)).toEqual({ ok: true, imported: 0 });
    expect(loadHistory()).toHaveLength(1);

    localStorage.clear();
    const e1 = entry('dup-1');
    const e2 = entry('dup-2');
    expect(importHistory(JSON.stringify([e1, e2, e1]))).toEqual({ ok: true, imported: 2 });
    expect(loadHistory().map((e) => e.id)).toEqual(['dup-1', 'dup-2']);

    expect(importHistory(JSON.stringify([e1, e2]))).toEqual({ ok: true, imported: 0 });
    expect(loadHistory()).toHaveLength(2);
  });

  it('rejects invalid JSON', () => {
    const res = importHistory('{not valid json');
    expect(res.ok).toBe(false);
    expect(res.error ?? '').toMatch(/json/i);
    expect(loadHistory()).toEqual([]);
  });

  it('rejects a payload without an entries array', () => {
    for (const raw of ['42', '"x"', 'null', '{}', '{"version":1,"key":"k"}', '{"entries":42}']) {
      const res = importHistory(raw);
      expect(res.ok).toBe(false);
      expect(res.error ?? '').toMatch(/entries array/i);
    }
    expect(loadHistory()).toEqual([]);
  });

  it('rejects the whole import when any entry is invalid', () => {
    const good = entry('good-1');

    const missingFields = importHistory(JSON.stringify([good, { id: 'bad' }]));
    expect(missingFields.ok).toBe(false);
    expect(missingFields.error ?? '').toMatch(/invalid history entry/i);
    expect(loadHistory()).toEqual([]);

    const badDataset = importHistory(
      JSON.stringify([good, { ...entry('bad-ds'), meta: { ...META, dataset: 'nope' } }]),
    );
    expect(badDataset.ok).toBe(false);
    expect(loadHistory()).toEqual([]);
  });

  it('drops non-eligible entries (user-upload, unconsented plant-a) on import', () => {
    const payload = [
      entry('demo-1'),
      entry('upload-1', { meta: { dataset: 'user-upload' } }),
      entry('plant-unconsented', { meta: { dataset: 'plant-a' } }),
      entry('plant-consented', { meta: { dataset: 'plant-a', consent: true } }),
    ];

    const res = importHistory(JSON.stringify(payload));
    expect(res).toEqual({ ok: true, imported: 2 });
    expect(loadHistory().map((e) => e.id)).toEqual(['demo-1', 'plant-consented']);
  });

  it('accepts both the versioned wrapper and a bare array', () => {
    expect(importHistory(JSON.stringify([entry('bare-1')]))).toEqual({ ok: true, imported: 1 });
    expect(
      importHistory(JSON.stringify({ version: 1, key: HISTORY_KEY, entries: [entry('wrapped-1')] })),
    ).toEqual({ ok: true, imported: 1 });
    expect(loadHistory().map((e) => e.id)).toEqual(['bare-1', 'wrapped-1']);
  });

  it('returns ok:false when the store cannot be written on import', () => {
    vi.spyOn(Storage.prototype, 'setItem').mockImplementation(() => {
      throw new Error('QuotaExceededError');
    });
    const res = importHistory(JSON.stringify([entry('h-1')]));
    expect(res.ok).toBe(false);
    expect(res.error ?? '').toMatch(/storage/i);
  });
});

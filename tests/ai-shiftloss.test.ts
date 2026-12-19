// Tests for the Shift Loss Detective vision reader (task: "shiftloss"). Gateway calls are mocked.

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { DetectiveSlipWire } from '../src/detective/types';
import { draftFromSlip } from '../src/detective/engine';
import {
  SHIFTLOSS_TIMEOUT_MS,
  aiReadShiftSlip,
  aiReadShiftSlipWithSecondLook,
  aiSecondLookShiftSlip,
  assignQuoteTiers,
  guardDetectiveSlip,
  needsSecondLook,
  quoteTierFor,
  reconcileSecondLook,
  wholeTokenMatch,
} from '../src/ai/shiftloss';

const IMAGE = 'data:image/jpeg;base64,AAAA';

function validSlip(): DetectiveSlipWire {
  return {
    doc_type: 'shift_log',
    language: 'mixed',
    shift: {
      date: { value: '2026-12-19', confidence: 0.9, quote: '19/12/2026' },
      shift_name: { value: 'Morning', confidence: 0.9, quote: 'Morning shift' },
      supervisor: { value: 'S. Tamang', confidence: 0.85, quote: 'Sup: S. Tamang' },
      shift_length_min: { value: 480, confidence: 0.8, quote: '8 hrs' },
    },
    machines: [
      {
        machine: { value: 'Blow Moulder 1', confidence: 0.95, quote: 'Blow Moulder 1' },
        runtime_min: { value: 432, confidence: 0.9, quote: '432 min' },
        output_units: { value: 4320, confidence: 0.9, quote: '4320' },
        rejected_units: { value: 372, confidence: 0.88, quote: '372 reject' },
        energy_kwh: { value: null, confidence: 0, quote: '' },
      },
    ],
    notes: ['Night shift handover noted'],
    overall_confidence: 0.88,
    warnings: ['Energy meter reading not visible'],
  };
}

function stubBrowser(extra: Record<string, unknown> = {}): void {
  vi.stubGlobal('window', { ...extra });
}

function mockFetch(handler: (url: string, init?: RequestInit) => unknown): ReturnType<typeof vi.fn> {
  const fn = vi.fn((url: string, init?: RequestInit) => Promise.resolve(handler(url, init)));
  vi.stubGlobal('fetch', fn);
  return fn;
}

function gatewayOk(data: unknown, extra: Record<string, unknown> = {}): unknown {
  return {
    ok: true,
    status: 200,
    json: () => Promise.resolve({ ok: true, data, model: 'test-vision', elapsedMs: 7, ...extra }),
  };
}

afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe('guardDetectiveSlip', () => {
  it('accepts a well-formed slip and preserves fields', () => {
    const g = guardDetectiveSlip(validSlip());
    expect(g).not.toBeNull();
    expect(g!.doc_type).toBe('shift_log');
    expect(g!.language).toBe('mixed');
    expect(g!.shift.supervisor).toEqual({
      value: 'S. Tamang',
      confidence: 0.85,
      quote: 'Sup: S. Tamang',
    });
    expect(g!.shift.shift_length_min.value).toBe(480);
    expect(g!.machines).toHaveLength(1);
    expect(g!.machines[0].runtime_min.value).toBe(432);
    expect(g!.machines[0].energy_kwh).toEqual({ value: null, confidence: 0, quote: '' });
    expect(g!.notes).toEqual(['Night shift handover noted']);
    expect(g!.overall_confidence).toBeCloseTo(0.88, 5);
    expect(g!.warnings).toEqual(['Energy meter reading not visible']);
  });

  it('returns null only for non-objects or a missing machines array', () => {
    expect(guardDetectiveSlip(null)).toBeNull();
    expect(guardDetectiveSlip(undefined)).toBeNull();
    expect(guardDetectiveSlip('nope')).toBeNull();
    expect(guardDetectiveSlip(42)).toBeNull();
    expect(guardDetectiveSlip([])).toBeNull();
    expect(guardDetectiveSlip({})).toBeNull();
    expect(guardDetectiveSlip({ machines: 'nope' })).toBeNull();
    expect(guardDetectiveSlip({ machines: {} })).toBeNull();

    // Everything else degrades instead of rejecting.
    const minimal = guardDetectiveSlip({ machines: [] });
    expect(minimal).not.toBeNull();
    expect(minimal!.doc_type).toBe('unknown');
    expect(minimal!.language).toBe('');
    expect(minimal!.machines).toEqual([]);
    expect(minimal!.notes).toEqual([]);
    expect(minimal!.overall_confidence).toBe(0);
  });

  it('maps unknown doc_type to "unknown" and clamps strings, confidence and quotes', () => {
    const raw = {
      doc_type: 'receipt',
      language: 'L'.repeat(40),
      shift: {
        date: { value: 'x'.repeat(300), confidence: 1.7, quote: 'q'.repeat(300) },
        shift_name: { value: true, confidence: -2, quote: 12 },
        supervisor: {},
      },
      machines: [
        {
          machine: { value: '\u0001  Machine A  ', confidence: '0.5', quote: 'm' },
          runtime_min: { value: 100, confidence: 5, quote: '' },
        },
      ],
      notes: [],
      overall_confidence: 3,
    };
    const g = guardDetectiveSlip(raw);
    expect(g).not.toBeNull();
    expect(g!.doc_type).toBe('unknown');
    expect(g!.language).toHaveLength(16);
    expect(g!.shift.date.value).toHaveLength(120);
    expect(g!.shift.date.confidence).toBe(1);
    expect(g!.shift.date.quote).toHaveLength(200);
    expect(g!.shift.shift_name.value).toBeNull();
    expect(g!.shift.shift_name.confidence).toBe(0);
    expect(g!.shift.shift_name.quote).toBe('12');
    expect(g!.shift.supervisor).toEqual({ value: null, confidence: 0, quote: '' });
    expect(g!.shift.shift_length_min).toEqual({ value: null, confidence: 0, quote: '' });
    expect(g!.machines[0].machine.value).toBe('Machine A');
    expect(g!.machines[0].machine.confidence).toBe(0.5);
    expect(g!.machines[0].runtime_min.confidence).toBe(1);
    expect(g!.overall_confidence).toBe(1);
    expect(g!.warnings).toBeUndefined();
  });

  it('nulls numeric values outside sane bounds or non-finite', () => {
    const raw = {
      machines: [
        {
          machine: { value: 'M1', confidence: 0.9, quote: 'M1' },
          runtime_min: { value: 1441, confidence: 0.9, quote: '1441' },
          output_units: { value: 1e7 + 1, confidence: 0.9, quote: '' },
          rejected_units: { value: -1, confidence: 0.9, quote: '' },
          energy_kwh: { value: 1e6 + 0.1, confidence: 0.9, quote: '' },
        },
        {
          runtime_min: { value: Number.NaN, confidence: 0.9, quote: '' },
          output_units: { value: Number.POSITIVE_INFINITY, confidence: 0.9, quote: '' },
          rejected_units: { value: 'abc', confidence: 0.9, quote: '' },
          energy_kwh: { value: '12.5', confidence: 0.9, quote: '12.5 kWh' },
        },
        {
          runtime_min: { value: 0, confidence: 0.9, quote: '0' },
          output_units: { value: 1e7, confidence: 0.9, quote: '' },
          rejected_units: { value: '42', confidence: 0.9, quote: '' },
          energy_kwh: { value: 1e6, confidence: 0.9, quote: '' },
        },
      ],
    };
    const g = guardDetectiveSlip(raw);
    expect(g).not.toBeNull();
    expect(g!.machines[0].runtime_min.value).toBeNull();
    expect(g!.machines[0].output_units.value).toBeNull();
    expect(g!.machines[0].rejected_units.value).toBeNull();
    expect(g!.machines[0].energy_kwh.value).toBeNull();
    expect(g!.machines[1].runtime_min.value).toBeNull();
    expect(g!.machines[1].output_units.value).toBeNull();
    expect(g!.machines[1].rejected_units.value).toBeNull();
    expect(g!.machines[1].energy_kwh.value).toBe(12.5);
    expect(g!.machines[2].runtime_min.value).toBe(0);
    expect(g!.machines[2].output_units.value).toBe(1e7);
    expect(g!.machines[2].rejected_units.value).toBe(42);
    expect(g!.machines[2].energy_kwh.value).toBe(1e6);
  });

  it('copies only valid crop rects (finite 0..100) and drops invalid ones', () => {
    const raw = {
      machines: [
        {
          machine: { value: 'M1', confidence: 0.9, quote: 'M1' },
          crops: {
            machine: { x: 10, y: 20, w: 30, h: 40 },
            runtimeMin: { x: -1, y: 0, w: 10, h: 10 },
            outputUnits: { x: 0, y: 0, w: 101, h: 10 },
            rejectedUnits: { x: '5', y: 0, w: 10, h: 10 },
            energyKwh: { x: 0, y: 0, w: 10 },
          },
        },
        {
          machine: { value: 'M2', confidence: 0.9, quote: 'M2' },
          crops: { machine: { x: Number.NaN, y: 0, w: 10, h: 10 } },
        },
      ],
    };
    const g = guardDetectiveSlip(raw);
    expect(g).not.toBeNull();
    expect(g!.machines[0].crops).toEqual({ machine: { x: 10, y: 20, w: 30, h: 40 } });
    expect(g!.machines[1].crops).toBeUndefined();
  });

  it('caps machines at 12, notes at 10, warnings at 8 and list strings at 200 chars', () => {
    const machine = {
      machine: { value: 'M', confidence: 0.9, quote: 'M' },
      runtime_min: { value: 10, confidence: 0.9, quote: '10' },
    };
    const g = guardDetectiveSlip({
      machines: Array.from({ length: 20 }, () => machine),
      notes: Array.from({ length: 15 }, (_, i) => `n${i}`),
      warnings: Array.from({ length: 12 }, (_, i) => `w${i}`.padEnd(250, 'x')),
      overall_confidence: 0.5,
    });
    expect(g).not.toBeNull();
    expect(g!.machines).toHaveLength(12);
    expect(g!.notes).toHaveLength(10);
    expect(g!.warnings).toHaveLength(8);
    expect(g!.warnings![0]).toHaveLength(200);
  });

  it('never throws on hostile input', () => {
    expect(() => guardDetectiveSlip(Object.create(null))).not.toThrow();
    expect(guardDetectiveSlip(Object.create(null))).toBeNull();
    expect(() => guardDetectiveSlip({ machines: [null, 1, 'x', []] })).not.toThrow();
    expect(guardDetectiveSlip({ machines: [null, 1, 'x', []] })!.machines).toEqual([]);
  });
});

describe('aiReadShiftSlip', () => {
  beforeEach(() => stubBrowser());

  it('posts {task:"shiftloss", input:{image, asset_names}} and returns the guarded response', async () => {
    const fetchMock = mockFetch(() => gatewayOk(validSlip()));
    const result = await aiReadShiftSlip(IMAGE, { assetNames: ['Blow Moulder 1'] });

    expect(fetchMock).toHaveBeenCalledTimes(1);
    const [url, init] = fetchMock.mock.calls[0];
    expect(url).toBe('http://127.0.0.1:8787/ai');
    expect(init?.method).toBe('POST');
    expect(JSON.parse(String(init?.body))).toEqual({
      task: 'shiftloss',
      input: { image: IMAGE, asset_names: ['Blow Moulder 1'] },
    });
    expect(result.ok).toBe(true);
    expect(result.error).toBeUndefined();
    expect(result.response?.machines).toHaveLength(1);
    expect(result.response?.shift.supervisor.value).toBe('S. Tamang');
    expect(result.elapsedMs).toBeGreaterThanOrEqual(0);
  });

  it('defaults asset_names to [] when not supplied', async () => {
    const fetchMock = mockFetch(() => gatewayOk(validSlip()));
    const result = await aiReadShiftSlip(IMAGE);
    expect(result.ok).toBe(true);
    const body = JSON.parse(String(fetchMock.mock.calls[0][1]?.body)) as {
      task: string;
      input: Record<string, unknown>;
    };
    expect(body).toEqual({ task: 'shiftloss', input: { image: IMAGE, asset_names: [] } });
  });

  it('returns ok:false without throwing when the gateway is offline or returns non-ok', async () => {
    vi.stubGlobal('fetch', vi.fn(() => Promise.reject(new Error('ECONNREFUSED'))));
    const offline = await aiReadShiftSlip(IMAGE);
    expect(offline.ok).toBe(false);
    expect(offline.response).toBeNull();
    expect(offline.error).toContain('ECONNREFUSED');

    vi.unstubAllGlobals();
    stubBrowser();
    mockFetch(() => ({
      ok: false,
      status: 503,
      json: () => Promise.resolve({ ok: false, error: 'no key' }),
    }));
    const httpFail = await aiReadShiftSlip(IMAGE);
    expect(httpFail.ok).toBe(false);
    expect(httpFail.response).toBeNull();
    expect(httpFail.error).toContain('HTTP 503');

    vi.unstubAllGlobals();
    stubBrowser();
    mockFetch(() => ({
      ok: true,
      status: 200,
      json: () => Promise.resolve({ ok: false, error: 'provider down', elapsedMs: 3 }),
    }));
    const envelopeFail = await aiReadShiftSlip(IMAGE);
    expect(envelopeFail.ok).toBe(false);
    expect(envelopeFail.response).toBeNull();
    expect(envelopeFail.error).toContain('provider down');
    expect(envelopeFail.elapsedMs).toBeGreaterThanOrEqual(0);
  });

  it('returns ok:false when the guarded payload fails (no machines array)', async () => {
    mockFetch(() => gatewayOk({ doc_type: 'shift_log' }));
    const rejected = await aiReadShiftSlip(IMAGE);
    expect(rejected.ok).toBe(false);
    expect(rejected.response).toBeNull();
    expect(rejected.error).toMatch(/rejected/);
  });

  it('uses an 18 s default client timeout', async () => {
    expect(SHIFTLOSS_TIMEOUT_MS).toBe(18000);
    vi.useFakeTimers();
    const fetchMock = vi.fn(
      (_url: string, init?: RequestInit) =>
        new Promise<never>((_resolve, reject) => {
          init?.signal?.addEventListener('abort', () => reject(new Error('aborted')));
        }),
    );
    vi.stubGlobal('fetch', fetchMock);
    const pending = aiReadShiftSlip(IMAGE);
    await vi.advanceTimersByTimeAsync(17999);
    await vi.advanceTimersByTimeAsync(1);
    const result = await pending;
    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(result.ok).toBe(false);
    expect(result.response).toBeNull();
    expect(result.error).toMatch(/timed out after 18000 ms/);
  });

  it('propagates a custom timeoutMs and an external AbortSignal', async () => {
    vi.useFakeTimers();
    const hangingFetch = vi.fn(
      (_url: string, init?: RequestInit) =>
        new Promise<never>((_resolve, reject) => {
          init?.signal?.addEventListener('abort', () => reject(new Error('aborted')));
        }),
    );
    vi.stubGlobal('fetch', hangingFetch);

    const custom = aiReadShiftSlip(IMAGE, { timeoutMs: 2500 });
    await vi.advanceTimersByTimeAsync(2500);
    const timed = await custom;
    expect(timed.ok).toBe(false);
    expect(timed.error).toMatch(/timed out after 2500 ms/);

    vi.useRealTimers();
    const controller = new AbortController();
    const aborted = aiReadShiftSlip(IMAGE, { signal: controller.signal });
    controller.abort();
    const result = await aborted;
    expect(result.ok).toBe(false);
    expect(result.response).toBeNull();
    expect(result.error).toContain('aborted');
  });

  it('does not call fetch when AI is disabled or there is no window', async () => {
    stubBrowser({ __PT_AI_DISABLED__: true });
    const fetchMock = mockFetch(() => gatewayOk(validSlip()));
    const disabled = await aiReadShiftSlip(IMAGE);
    expect(disabled.ok).toBe(false);
    expect(fetchMock).not.toHaveBeenCalled();

    vi.stubGlobal('window', undefined);
    const ssr = await aiReadShiftSlip(IMAGE);
    expect(ssr.ok).toBe(false);
    expect(fetchMock).not.toHaveBeenCalled();
  });
});

// ---------------------------------------------------------------------------
// OCR second look
// ---------------------------------------------------------------------------

function cloneSlip(s: DetectiveSlipWire): DetectiveSlipWire {
  return JSON.parse(JSON.stringify(s)) as DetectiveSlipWire;
}

/** A clean printed English slip with every numeric confidence >= 0.85. */
function cleanEnglishSlip(): DetectiveSlipWire {
  const s = validSlip();
  s.language = 'en';
  s.machines[0].runtime_min.confidence = 0.9;
  s.machines[0].output_units.confidence = 0.9;
  s.machines[0].rejected_units.confidence = 0.88;
  return s;
}

describe('guardDetectiveSlip: slip_meta + stops', () => {
  it('preserves boolean slip_meta flags and guards machine stops', () => {
    const raw = {
      ...validSlip(),
      slip_meta: { handwritten: true, degraded: 'yes' },
      machines: [
        {
          ...validSlip().machines[0],
          stops: [
            { reason: 'r'.repeat(60), minutes: 15 },
            { reason: 'power_cut', minutes: 1440 },
            { reason: 'breakdown', minutes: 1441 },
            { reason: 7, minutes: 5 },
            { minutes: Number.NaN },
          ],
        },
      ],
    };
    const g = guardDetectiveSlip(raw);
    expect(g).not.toBeNull();
    expect(g!.slip_meta).toEqual({ handwritten: true });
    expect(g!.machines[0].stops).toEqual([
      { reason: 'r'.repeat(40), minutes: 15 },
      { reason: 'power_cut', minutes: 1440 },
      { reason: 'breakdown' },
      { minutes: 5 },
    ]);
  });

  it('drops non-boolean slip_meta, caps stops at 24 and ignores malformed stops', () => {
    const g = guardDetectiveSlip({
      ...validSlip(),
      slip_meta: { handwritten: 'true', degraded: 1 },
      machines: [
        {
          ...validSlip().machines[0],
          stops: [
            ...Array.from({ length: 30 }, () => ({ reason: 'breakdown', minutes: 5 })),
            'nope',
            null,
          ],
        },
      ],
    });
    expect(g).not.toBeNull();
    expect(g!.slip_meta).toBeUndefined();
    expect(g!.machines[0].stops).toHaveLength(24);

    const noStops = guardDetectiveSlip(validSlip());
    expect(noStops!.machines[0].stops).toBeUndefined();
    expect(noStops!.slip_meta).toBeUndefined();
  });
});

describe('needsSecondLook', () => {
  it('returns false for a clean printed English slip with all confidences >= 0.85', () => {
    expect(needsSecondLook(cleanEnglishSlip())).toBe(false);
    const unknownLang = cleanEnglishSlip();
    unknownLang.language = 'unknown';
    expect(needsSecondLook(unknownLang)).toBe(false);
    // Null numeric fields never trigger, even with confidence 0.
    expect(cleanEnglishSlip().machines[0].energy_kwh.value).toBeNull();
    expect(needsSecondLook(cleanEnglishSlip())).toBe(false);
  });

  it('triggers on handwritten or degraded slip_meta', () => {
    const hw = cleanEnglishSlip();
    hw.slip_meta = { handwritten: true };
    expect(needsSecondLook(hw)).toBe(true);
    const dg = cleanEnglishSlip();
    dg.slip_meta = { degraded: true };
    expect(needsSecondLook(dg)).toBe(true);
    const cleanMeta = cleanEnglishSlip();
    cleanMeta.slip_meta = { handwritten: false, degraded: false };
    expect(needsSecondLook(cleanMeta)).toBe(false);
  });

  it('triggers on non-latin / mixed language (ne, ne-roman, mixed)', () => {
    for (const lang of ['ne', 'ne-roman', 'mixed']) {
      const s = cleanEnglishSlip();
      s.language = lang;
      expect(needsSecondLook(s)).toBe(true);
    }
  });

  it('triggers on any non-null numeric machine field below the confidence threshold', () => {
    const low = cleanEnglishSlip();
    low.machines[0].output_units.confidence = 0.5;
    expect(needsSecondLook(low)).toBe(true);
    expect(needsSecondLook(low, { confidenceThreshold: 0.5 })).toBe(false);
    expect(needsSecondLook(low, { confidenceThreshold: 0.6 })).toBe(true);

    const justBelow = cleanEnglishSlip();
    justBelow.machines[0].rejected_units.confidence = 0.849;
    expect(needsSecondLook(justBelow)).toBe(true);
  });

  it('never throws on hostile input', () => {
    expect(needsSecondLook(null as unknown as DetectiveSlipWire)).toBe(false);
    expect(() => needsSecondLook({} as DetectiveSlipWire)).not.toThrow();
  });
});

describe('quote tiers', () => {
  it('matches whole tokens only and normalises commas, whitespace and Devanagari digits', () => {
    expect(wholeTokenMatch('12', '120')).toBe(false);
    expect(wholeTokenMatch('12', '312')).toBe(false);
    expect(wholeTokenMatch('12', '12')).toBe(true);
    // Punctuation separates tokens, so "372" is a whole token inside "372?".
    expect(wholeTokenMatch('372', '372?')).toBe(true);
    // Decimals stay one token: "12" must not match inside "12.5".
    expect(wholeTokenMatch('12', '12.5')).toBe(false);
    expect(wholeTokenMatch('4,320', 'Output: 4,320 units')).toBe(true);
    expect(wholeTokenMatch('4320', 'Output: 4 320 units')).toBe(false);
    expect(wholeTokenMatch('4320', '४,३२०')).toBe(true);
    expect(wholeTokenMatch('Blow Moulder 1', 'row 1: Blow  Moulder 1 ok')).toBe(true);
    expect(wholeTokenMatch('', 'anything')).toBe(false);
  });

  it('implements the four tiers', () => {
    // 1. verified: whole-token quote match inside the crop transcript.
    expect(
      quoteTierFor({
        quote: '372',
        transcript: 'Rejected: 372?',
        pass1Value: 372,
        pass2Value: 372,
        kind: 'number',
      }),
    ).toBe('verified');
    // 2. two-pass agreed: agreeing passes without a transcript match.
    expect(
      quoteTierFor({
        quote: '372',
        transcript: 'Rejected: 120',
        pass1Value: 372,
        pass2Value: 372,
        kind: 'number',
      }),
    ).toBe('two-pass agreed');
    // 3. pass-1 only: pass 2 null/absent.
    expect(quoteTierFor({ quote: '432', pass1Value: 432, pass2Value: null, kind: 'number' })).toBe(
      'pass-1 only',
    );
    // 4. unverified: disagreement, pass-2-only, or nothing read.
    expect(quoteTierFor({ quote: '432', pass1Value: 432, pass2Value: 430, kind: 'number' })).toBe(
      'unverified',
    );
    expect(quoteTierFor({ quote: '432', pass1Value: null, pass2Value: 430, kind: 'number' })).toBe(
      'unverified',
    );
    expect(quoteTierFor({ quote: '', pass1Value: null, pass2Value: null })).toBe('unverified');
  });

  it('assignQuoteTiers marks transcript matches verified and aligned agrees two-pass agreed', () => {
    const p1 = cleanEnglishSlip();
    const p2 = cleanEnglishSlip();
    const tiers = assignQuoteTiers(p1, p2, [{ runtimeMin: 'Runtime 432 min', rejectedUnits: '372 reject' }]);
    expect(tiers).toHaveLength(1);
    expect(tiers[0].runtimeMin).toBe('verified');
    expect(tiers[0].rejectedUnits).toBe('verified');
    expect(tiers[0].outputUnits).toBe('two-pass agreed');
    expect(tiers[0].energyKwh).toBe('unverified');
  });
});

describe('reconcileSecondLook', () => {
  it('keeps agreeing numeric and text values and marks them two-pass agreed', () => {
    const p1 = cleanEnglishSlip();
    const p2 = cleanEnglishSlip();
    p2.machines[0].machine.value = 'blow moulder 1';
    p2.shift.date.value = ' 2026-12-19 ';
    const r = reconcileSecondLook(p1, p2);
    expect(r.needsSupervisor).toBe(false);
    expect(r.question).toBeNull();
    expect(r.disputes).toEqual([]);
    expect(r.wire.machines[0].runtime_min.value).toBe(432);
    expect(r.wire.machines[0].machine.value).toBe('Blow Moulder 1');
    expect(r.wire.machines[0].quote_tiers).toMatchObject({
      machine: 'two-pass agreed',
      runtimeMin: 'two-pass agreed',
      outputUnits: 'two-pass agreed',
      rejectedUnits: 'two-pass agreed',
    });
    expect(r.wire.shift.date.value).toBe('2026-12-19');
    expect(r.wire.needs_supervisor).toBeUndefined();
  });

  it('nulls a disagreed numeric field, records a dispute and asks ONE Devanagari question', () => {
    const p1 = cleanEnglishSlip();
    const p2 = cleanEnglishSlip();
    p2.machines[0].runtime_min = { value: 430, confidence: 0.9, quote: '430 min' };
    const r = reconcileSecondLook(p1, p2);
    expect(r.needsSupervisor).toBe(true);
    expect(r.disputes).toEqual([
      { machine: 'Blow Moulder 1', field: 'runtime_min', pass1: 432, pass2: 430 },
    ]);
    expect(r.wire.machines[0].runtime_min).toEqual({ value: null, confidence: 0, quote: '432 min' });
    expect(r.wire.machines[0].quote_tiers?.runtimeMin).toBe('unverified');
    expect(r.wire.machines[0].runtime_min.value).toBeNull();
    expect(r.wire.machines[0].output_units.value).toBe(4320);
    expect(r.wire.needs_supervisor).toBe(true);
    expect(r.question).not.toBeNull();
    expect(r.question!).toMatch(/[\u0900-\u097F]/);
    expect(r.question!).toContain('Blow Moulder 1');
    expect(r.question!).toContain('runtime_min');
    expect(r.question!).toContain('432');
    expect(r.question!).toContain('430');
  });

  it('records text-field disagreements too', () => {
    const p1 = cleanEnglishSlip();
    const p2 = cleanEnglishSlip();
    p2.machines[0].machine.value = 'Blow Moulder 2';
    const r = reconcileSecondLook(p1, p2);
    expect(r.needsSupervisor).toBe(true);
    expect(r.disputes).toEqual([
      { machine: 'Blow Moulder 1', field: 'machine', pass1: 'Blow Moulder 1', pass2: 'Blow Moulder 2' },
    ]);
    expect(r.wire.machines[0].machine.value).toBeNull();
    expect(r.wire.machines[0].machine.confidence).toBe(0);
    expect(r.wire.machines[0].quote_tiers?.machine).toBe('unverified');
  });

  it('keeps pass-1-only values and adopts pass-2-only values without a dispute', () => {
    const p1 = cleanEnglishSlip();
    const p2 = cleanEnglishSlip();
    p1.machines[0].energy_kwh = { value: 448, confidence: 0.8, quote: '448' };
    p2.machines[0].energy_kwh = { value: null, confidence: 0, quote: '' };
    const r1 = reconcileSecondLook(p1, p2);
    expect(r1.needsSupervisor).toBe(false);
    expect(r1.wire.machines[0].energy_kwh).toEqual({ value: 448, confidence: 0.8, quote: '448' });
    expect(r1.wire.machines[0].quote_tiers?.energyKwh).toBe('pass-1 only');

    const q1 = cleanEnglishSlip();
    const q2 = cleanEnglishSlip();
    q1.machines[0].energy_kwh = { value: null, confidence: 0, quote: '' };
    q2.machines[0].energy_kwh = { value: 450, confidence: 0.7, quote: '450' };
    const r2 = reconcileSecondLook(q1, q2);
    expect(r2.needsSupervisor).toBe(false);
    expect(r2.disputes).toEqual([]);
    expect(r2.wire.machines[0].energy_kwh).toEqual({ value: 450, confidence: 0.7, quote: '450' });
    expect(r2.wire.machines[0].quote_tiers?.energyKwh).toBe('unverified');
  });

  it('handles machine-count mismatch: fewer pass-2 rows kept as pass-1 only, extra rows ignored', () => {
    const p1 = cleanEnglishSlip();
    const p1Two = cleanEnglishSlip();
    const extra = cloneSlip(p1);
    extra.machines[0].machine = { value: 'Capsule Press', confidence: 0.9, quote: 'Capsule Press' };
    p1Two.machines.push(extra.machines[0]);

    const p2One = cleanEnglishSlip();
    const fewer = reconcileSecondLook(p1Two, p2One);
    expect(fewer.wire.machines).toHaveLength(2);
    expect(fewer.wire.machines[1].machine.value).toBe('Capsule Press');
    expect(fewer.wire.machines[1].quote_tiers?.machine).toBe('pass-1 only');
    expect(fewer.wire.machines[1].quote_tiers?.runtimeMin).toBe('pass-1 only');
    expect(fewer.needsSupervisor).toBe(false);

    const p2Two = cleanEnglishSlip();
    const extraRow = cloneSlip(p1Two);
    extraRow.machines[0].machine = { value: 'Extra Row', confidence: 0.9, quote: 'Extra Row' };
    p2Two.machines.push(extraRow.machines[0]);
    const more = reconcileSecondLook(cleanEnglishSlip(), p2Two);
    expect(more.wire.machines).toHaveLength(1);
    expect(more.wire.machines[0].machine.value).toBe('Blow Moulder 1');
  });

  it('merges slip_meta.handwritten / degraded with OR semantics', () => {
    const p1 = cleanEnglishSlip();
    const p2 = cleanEnglishSlip();
    p1.slip_meta = { handwritten: true };
    p2.slip_meta = { degraded: true };
    const r = reconcileSecondLook(p1, p2);
    expect(r.wire.slip_meta).toEqual({ handwritten: true, degraded: true });

    const p3 = cleanEnglishSlip();
    const p4 = cleanEnglishSlip();
    p4.slip_meta = { degraded: true };
    expect(reconcileSecondLook(p3, p4).wire.slip_meta).toEqual({ degraded: true });
  });

  it('never throws on hostile input', () => {
    expect(() =>
      reconcileSecondLook(null as unknown as DetectiveSlipWire, null as unknown as DetectiveSlipWire),
    ).not.toThrow();
  });
});

describe('aiSecondLookShiftSlip', () => {
  beforeEach(() => stubBrowser());

  it('sends mode:"secondlook" and returns the guarded response', async () => {
    const fetchMock = mockFetch(() => gatewayOk(validSlip()));
    const result = await aiSecondLookShiftSlip(IMAGE, { assetNames: ['Blow Moulder 1'] });
    expect(fetchMock).toHaveBeenCalledTimes(1);
    const [url, init] = fetchMock.mock.calls[0];
    expect(url).toBe('http://127.0.0.1:8787/ai');
    expect(JSON.parse(String(init?.body))).toEqual({
      task: 'shiftloss',
      input: { image: IMAGE, asset_names: ['Blow Moulder 1'], mode: 'secondlook' },
    });
    expect(result.ok).toBe(true);
    expect(result.response?.machines).toHaveLength(1);
  });

  it('never throws on network failure', async () => {
    vi.stubGlobal('fetch', vi.fn(() => Promise.reject(new Error('ECONNREFUSED'))));
    const result = await aiSecondLookShiftSlip(IMAGE);
    expect(result.ok).toBe(false);
    expect(result.response).toBeNull();
    expect(result.error).toContain('ECONNREFUSED');
  });
});

describe('aiReadShiftSlipWithSecondLook', () => {
  beforeEach(() => stubBrowser());

  it('does not call the second look when the first pass is clean', async () => {
    const fetchMock = mockFetch(() => gatewayOk(cleanEnglishSlip()));
    const result = await aiReadShiftSlipWithSecondLook(IMAGE);
    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(result.ok).toBe(true);
    expect(result.secondLookUsed).toBe(false);
    expect(result.reconciliation).toBeNull();
    expect(result.response?.machines[0].runtime_min.value).toBe(432);
  });

  it('runs the second look when triggered and returns the reconciled wire', async () => {
    let call = 0;
    const fetchMock = mockFetch(() => {
      call += 1;
      if (call === 1) return gatewayOk(validSlip()); // language: 'mixed' triggers
      const second = cloneSlip(validSlip());
      second.machines[0].runtime_min = { value: 430, confidence: 0.9, quote: '430 min' };
      return gatewayOk(second);
    });
    const result = await aiReadShiftSlipWithSecondLook(IMAGE, { assetNames: ['Blow Moulder 1'] });
    expect(fetchMock).toHaveBeenCalledTimes(2);
    const secondBody = JSON.parse(String(fetchMock.mock.calls[1][1]?.body)) as {
      task: string;
      input: Record<string, unknown>;
    };
    expect(secondBody.input.mode).toBe('secondlook');
    expect(result.ok).toBe(true);
    expect(result.secondLookUsed).toBe(true);
    expect(result.reconciliation).not.toBeNull();
    expect(result.reconciliation!.needsSupervisor).toBe(true);
    expect(result.response?.machines[0].runtime_min.value).toBeNull();
    expect(result.response?.needs_supervisor).toBe(true);
    expect(result.response?.machines[0].quote_tiers?.runtimeMin).toBe('unverified');
    expect(result.error).toBeUndefined();
  });

  it('falls back to pass 1 when the second look fails', async () => {
    let call = 0;
    const fetchMock = mockFetch(() => {
      call += 1;
      if (call === 1) return gatewayOk(validSlip());
      throw new Error('second look boom');
    });
    const result = await aiReadShiftSlipWithSecondLook(IMAGE);
    expect(fetchMock).toHaveBeenCalledTimes(2);
    expect(result.ok).toBe(true);
    expect(result.secondLookUsed).toBe(false);
    expect(result.reconciliation).toBeNull();
    expect(result.response?.machines[0].runtime_min.value).toBe(432);
    expect(result.error).toContain('Second look');
    expect(result.secondLookError).toContain('second look boom');
  });
});

describe('draftFromSlip second-look fields', () => {
  it('carries quoteTiers and needs_supervisor, and stays additive when absent', () => {
    const wire = cleanEnglishSlip();
    const plain = draftFromSlip(wire, { source: 'live-ai', sourceLabel: 'test', imageUrl: null });
    expect('quoteTiers' in plain.machines[0]).toBe(false);
    expect('needs_supervisor' in plain).toBe(false);

    wire.machines[0].quote_tiers = { runtimeMin: 'two-pass agreed', rejectedUnits: 'verified' };
    wire.needs_supervisor = true;
    const d = draftFromSlip(wire, { source: 'live-ai', sourceLabel: 'test', imageUrl: null });
    expect(d.machines[0].quoteTiers).toEqual({
      runtimeMin: 'two-pass agreed',
      rejectedUnits: 'verified',
    });
    expect(d.needs_supervisor).toBe(true);
  });
});

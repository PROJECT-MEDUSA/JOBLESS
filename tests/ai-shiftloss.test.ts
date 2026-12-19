// Tests for the Shift Loss Detective vision reader (task: "shiftloss"). Gateway calls are mocked.

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { DetectiveSlipWire } from '../src/detective/types';
import {
  SHIFTLOSS_TIMEOUT_MS,
  aiReadShiftSlip,
  guardDetectiveSlip,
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

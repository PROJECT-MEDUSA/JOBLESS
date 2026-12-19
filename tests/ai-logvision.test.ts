// Tests for the paper-slip vision reader (task: "logvision"). Gateway calls are mocked.

import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { SlipSampleFile } from '../src/state/types';
import { LOGVISION_TIMEOUT_MS, aiReadLogImage, guardLogVision } from '../src/ai/logvision';

function loadSample(file: string): SlipSampleFile {
  const text = readFileSync(resolve(process.cwd(), 'public', 'samples', 'slips', file), 'utf8');
  return JSON.parse(text) as SlipSampleFile;
}

const MORNING = loadSample('morning_normal.json');
const NIGHT = loadSample('night_valve_diesel.json');
const IMAGE = 'data:image/jpeg;base64,AAAA';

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

describe('offline sample fixtures', () => {
  it('are SlipSampleFile shaped with offline-sample provenance', () => {
    for (const file of [MORNING, NIGHT]) {
      expect(file.source).toBe('offline-sample');
      expect(typeof file.id).toBe('string');
      expect(typeof file.label).toBe('string');
      expect(file.response).toBeTruthy();
    }
    expect(MORNING.response.doc_type).toBe('shift_log');
    expect(MORNING.response.entries).toHaveLength(4);
    expect(MORNING.response.entries.map((e) => e.asset_name.value)).toEqual([
      'Blow Moulder 1',
      'Capsule Press',
      'Preform QC',
      'Label Line',
    ]);
    expect(MORNING.response.overall_confidence).toBeGreaterThanOrEqual(0.85);
    expect(NIGHT.response.doc_type).toBe('maintenance_slip');
    expect(NIGHT.response.entries[0].temp_c.value).toBe(104);
    expect(NIGHT.response.entries[0].downtime_min.value).toBe(42);
    expect(NIGHT.response.events.map((e) => e.kind)).toContain('diesel_fallback');
    expect(NIGHT.response.events.map((e) => e.kind)).toContain('valve_leak');
  });
});

describe('guardLogVision', () => {
  it('accepts both offline sample responses', () => {
    const morning = guardLogVision(MORNING.response);
    expect(morning).not.toBeNull();
    expect(morning!.doc_type).toBe('shift_log');
    expect(morning!.language).toBe('mixed');
    expect(morning!.entries).toHaveLength(4);
    expect(morning!.events).toEqual([]);
    expect(morning!.overall_confidence).toBeCloseTo(0.9, 5);
    expect(morning!.entries[0].load_pct).toEqual({ value: 94, confidence: 0.92, quote: '94% load' });
    expect(morning!.shift.supervisor.value).toBe('S. Tamang');

    const night = guardLogVision(NIGHT.response);
    expect(night).not.toBeNull();
    expect(night!.entries[0].temp_c.value).toBe(104);
    expect(night!.events).toHaveLength(2);
    const diesel = night!.events.find((e) => e.kind === 'diesel_fallback')!;
    expect(diesel.magnitude.value).toBe(18);
    expect(diesel.unit.value).toBe('L/hr');
    expect(night!.warnings?.length).toBe(1);
  });

  it('canonicalises asset_name to a known machine name when assetNames are supplied', () => {
    const raw = {
      ...MORNING.response,
      entries: [
        {
          ...MORNING.response.entries[0],
          asset_name: { value: 'blow moulder 1', confidence: 0.9, quote: 'blow moulder 1' },
        },
      ],
    };
    const g = guardLogVision(raw, ['Blow Moulder 1', 'Capsule Press']);
    expect(g).not.toBeNull();
    expect(g!.entries[0].asset_name.value).toBe('Blow Moulder 1');
  });

  it('rejects malformed / overall-invalid responses', () => {
    expect(guardLogVision(null)).toBeNull();
    expect(guardLogVision(undefined)).toBeNull();
    expect(guardLogVision('nope')).toBeNull();
    expect(guardLogVision([])).toBeNull();
    expect(guardLogVision({})).toBeNull();
    expect(guardLogVision({ ...MORNING.response, doc_type: 'receipt' })).toBeNull();
    expect(guardLogVision({ ...MORNING.response, language: 'fr' })).toBeNull();
    expect(guardLogVision({ ...MORNING.response, shift: null })).toBeNull();
    expect(guardLogVision({ ...MORNING.response, entries: 'nope' })).toBeNull();
    expect(guardLogVision({ ...MORNING.response, events: null })).toBeNull();
    expect(guardLogVision({ ...MORNING.response, entries: [null] })).toBeNull();
    expect(guardLogVision({ ...MORNING.response, overall_confidence: undefined })).toBeNull();
    expect(guardLogVision({ ...MORNING.response, overall_confidence: 'high' })).toBeNull();
  });

  it('clamps confidence, quotes and values without throwing', () => {
    const raw = {
      doc_type: 'shift_log',
      language: 'en',
      shift: {
        date: { value: '2026-01-01', confidence: 1.7, quote: 'q'.repeat(300) },
        shift_name: { value: true, confidence: -2, quote: 12 },
        supervisor: {},
      },
      entries: [
        {
          asset_name: { value: { bad: 1 }, confidence: '0.5', quote: 'x' },
          load_pct: { value: '94', confidence: 0.9, quote: '94% load' },
        },
      ],
      events: [],
      overall_confidence: 3,
    };
    const g = guardLogVision(raw);
    expect(g).not.toBeNull();
    expect(g!.overall_confidence).toBe(1);
    expect(g!.shift.date.confidence).toBe(1);
    expect(g!.shift.date.quote).toHaveLength(200);
    expect(g!.shift.shift_name.value).toBeNull();
    expect(g!.shift.shift_name.confidence).toBe(0);
    expect(g!.shift.shift_name.quote).toBe('12');
    expect(g!.shift.supervisor).toEqual({ value: null, confidence: 0, quote: '' });
    expect(g!.entries[0].asset_name.value).toBeNull();
    expect(g!.entries[0].asset_name.confidence).toBe(0.5);
    expect(g!.entries[0].load_pct.value).toBe('94');
    expect(g!.entries[0].temp_c).toEqual({ value: null, confidence: 0, quote: '' });
  });

  it('caps entries at 20 and events at 10', () => {
    const entry = MORNING.response.entries[0];
    const event = NIGHT.response.events[0];
    const raw = {
      ...MORNING.response,
      entries: Array.from({ length: 25 }, () => entry),
      events: Array.from({ length: 12 }, () => event),
    };
    const g = guardLogVision(raw);
    expect(g).not.toBeNull();
    expect(g!.entries).toHaveLength(20);
    expect(g!.events).toHaveLength(10);
  });

  it('never throws on hostile input', () => {
    expect(() => guardLogVision(Object.create(null))).not.toThrow();
    expect(guardLogVision(Object.create(null))).toBeNull();
  });
});

describe('aiReadLogImage', () => {
  beforeEach(() => stubBrowser());

  it('posts {task:"logvision", input:{image, assetNames, hint}} and returns the guarded response', async () => {
    const fetchMock = mockFetch(() => gatewayOk(MORNING.response));
    const result = await aiReadLogImage(IMAGE, {
      assetNames: ['Blow Moulder 1', 'Capsule Press'],
      hint: 'night shift',
    });

    expect(fetchMock).toHaveBeenCalledTimes(1);
    const [url, init] = fetchMock.mock.calls[0];
    expect(url).toBe('http://127.0.0.1:8787/ai');
    expect(init?.method).toBe('POST');
    expect(JSON.parse(String(init?.body))).toEqual({
      task: 'logvision',
      input: {
        image: IMAGE,
        assetNames: ['Blow Moulder 1', 'Capsule Press'],
        hint: 'night shift',
      },
    });
    expect(result.ok).toBe(true);
    expect(result.error).toBeUndefined();
    expect(result.response?.entries).toHaveLength(4);
    expect(result.elapsedMs).toBeGreaterThanOrEqual(0);
  });

  it('omits assetNames/hint when not supplied', async () => {
    const fetchMock = mockFetch(() => gatewayOk(NIGHT.response));
    const result = await aiReadLogImage(IMAGE);
    expect(result.ok).toBe(true);
    const body = JSON.parse(String(fetchMock.mock.calls[0][1]?.body)) as {
      task: string;
      input: Record<string, unknown>;
    };
    expect(body).toEqual({ task: 'logvision', input: { image: IMAGE } });
  });

  it('uses an 18 s default client timeout', async () => {
    expect(LOGVISION_TIMEOUT_MS).toBe(18000);
    vi.useFakeTimers();
    const fetchMock = vi.fn(
      (_url: string, init?: RequestInit) =>
        new Promise<never>((_resolve, reject) => {
          init?.signal?.addEventListener('abort', () => reject(new Error('aborted')));
        }),
    );
    vi.stubGlobal('fetch', fetchMock);
    const pending = aiReadLogImage(IMAGE);
    await vi.advanceTimersByTimeAsync(17999);
    await vi.advanceTimersByTimeAsync(1);
    const result = await pending;
    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(result.ok).toBe(false);
    expect(result.response).toBeNull();
    expect(result.error).toMatch(/timed out after 18000 ms/);
  });

  it('returns ok:false without throwing when the gateway is offline', async () => {
    vi.stubGlobal('fetch', vi.fn(() => Promise.reject(new Error('ECONNREFUSED'))));
    const result = await aiReadLogImage(IMAGE);
    expect(result.ok).toBe(false);
    expect(result.response).toBeNull();
    expect(result.error).toContain('ECONNREFUSED');
  });

  it('returns ok:false on a gateway error envelope and on guard rejection', async () => {
    mockFetch(() => ({
      ok: false,
      status: 503,
      json: () => Promise.resolve({ ok: false, error: 'no key' }),
    }));
    const offline = await aiReadLogImage(IMAGE);
    expect(offline.ok).toBe(false);
    expect(offline.response).toBeNull();
    expect(offline.error).toContain('HTTP 503');

    vi.unstubAllGlobals();
    stubBrowser();
    mockFetch(() => gatewayOk({ doc_type: 'nonsense' }));
    const rejected = await aiReadLogImage(IMAGE);
    expect(rejected.ok).toBe(false);
    expect(rejected.response).toBeNull();
    expect(rejected.error).toMatch(/rejected/);
  });

  it('rejects an invalid image data URL without calling fetch', async () => {
    const fetchMock = mockFetch(() => gatewayOk(MORNING.response));
    const result = await aiReadLogImage('not-a-data-url');
    expect(result.ok).toBe(false);
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it('does not call fetch when AI is disabled or there is no window', async () => {
    stubBrowser({ __PT_AI_DISABLED__: true });
    const fetchMock = mockFetch(() => gatewayOk(MORNING.response));
    const disabled = await aiReadLogImage(IMAGE);
    expect(disabled.ok).toBe(false);
    expect(fetchMock).not.toHaveBeenCalled();

    vi.stubGlobal('window', undefined);
    const ssr = await aiReadLogImage(IMAGE);
    expect(ssr.ok).toBe(false);
    expect(fetchMock).not.toHaveBeenCalled();
  });
});

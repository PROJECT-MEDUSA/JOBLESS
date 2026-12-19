// Tests for the OPTIONAL AI layer. Every gateway call is mocked — no keys, no network.
// If a src/ai module is still landing, these tests intentionally describe its contract.

import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createRaster } from '../src/capture';
import { getPreset } from '../src/presets';
import { COOL_MARK, RED_MARK, WALL, type Cartridge } from '../src/types';
import { aiHealth, aiRequest } from '../src/ai/client';
import { aiExplainCost, buildCostFacts, deterministicExplain } from '../src/ai/explain';
import { aiMapLogHeaders } from '../src/ai/log';
import { aiPlaybook, deterministicPlaybook } from '../src/ai/playbook';
import { aiPlantBrief, deterministicBrief } from '../src/ai/report';
import { aiReadSketch } from '../src/ai/sketch';
import ungrounded from './ai-fixtures/ungrounded-answer.json';
import validSketchCells from './ai-fixtures/valid-sketch-cells.json';

const CART: Cartridge = getPreset('pet-plant');
const ASSET_ID = CART.assets[0].id;

/** Minimal browser-ish globals so the client's SSR guards take the "browser" path. */
function stubBrowser(extra: Record<string, unknown> = {}): void {
  vi.stubGlobal('window', { ...extra });
}

/** Minimal canvas/document stubs so rasterToCanvas + toDataURL work in a node test env. */
function stubSketchDom(): void {
  class FakeImageData {
    constructor(
      public data: Uint8ClampedArray,
      public width: number,
      public height: number,
    ) {}
  }
  vi.stubGlobal('ImageData', FakeImageData);
  const canvas = {
    width: 0,
    height: 0,
    getContext: () => ({ putImageData: () => undefined }),
    toDataURL: () => 'data:image/png;base64,AAAA',
  };
  vi.stubGlobal('document', { createElement: () => canvas });
}

/** Mock fetch returning a well-formed gateway success envelope. */
function mockFetch(handler: (url: string, init?: RequestInit) => unknown): ReturnType<typeof vi.fn> {
  const fn = vi.fn((url: string, init?: RequestInit) => Promise.resolve(handler(url, init)));
  vi.stubGlobal('fetch', fn);
  return fn;
}

function gatewayOk(data: unknown, extra: Record<string, unknown> = {}): unknown {
  return {
    ok: true,
    status: 200,
    json: () => Promise.resolve({ ok: true, data, model: 'test', elapsedMs: 1, ...extra }),
  };
}

afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe('aiRequest / aiHealth (client)', () => {
  beforeEach(() => stubBrowser());

  it('posts {task,input} and returns a non-fallback success envelope', async () => {
    const fetchMock = mockFetch(() => gatewayOk({ answer: 'ok' }));
    const env = await aiRequest<{ answer: string }>('explain', { question: 'why' });

    expect(env.ok).toBe(true);
    expect(env.fallback).toBe(false);
    expect(env.data).toEqual({ answer: 'ok' });
    expect(env.model).toBe('test');
    expect(env.elapsedMs).toBeGreaterThanOrEqual(0);
    expect(fetchMock).toHaveBeenCalledTimes(1);

    const [url, init] = fetchMock.mock.calls[0];
    expect(url).toBe('http://127.0.0.1:8787/ai');
    expect(init?.method).toBe('POST');
    expect(JSON.parse(String(init?.body))).toEqual({ task: 'explain', input: { question: 'why' } });
  });

  it('returns a fallback envelope (no throw) when fetch rejects', async () => {
    const fetchMock = vi.fn(() => Promise.reject(new Error('ECONNREFUSED')));
    vi.stubGlobal('fetch', fetchMock);
    const env = await aiRequest('sketch', { image: 'x' });

    expect(env.ok).toBe(false);
    expect(env.fallback).toBe(true);
    expect(env.data).toBeUndefined();
    expect(env.error).toContain('ECONNREFUSED');
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it('returns a fallback envelope on HTTP 500', async () => {
    const fetchMock = mockFetch(() => ({
      ok: false,
      status: 500,
      json: () => Promise.resolve({ ok: false, error: 'boom' }),
    }));
    const env = await aiRequest('report', {});

    expect(env.ok).toBe(false);
    expect(env.fallback).toBe(true);
    expect(env.error).toContain('HTTP 500');
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it('returns a fallback envelope on a non-object JSON body', async () => {
    const fetchMock = mockFetch(() => ({
      ok: true,
      status: 200,
      json: () => Promise.resolve('not-an-object'),
    }));
    const env = await aiRequest('explain', {});

    expect(env.ok).toBe(false);
    expect(env.fallback).toBe(true);
    expect(env.error).toContain('Invalid AI response');
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it('returns a fallback envelope when res.json() throws', async () => {
    const fetchMock = mockFetch(() => ({
      ok: true,
      status: 200,
      json: () => Promise.reject(new Error('bad json')),
    }));
    const env = await aiRequest('explain', {});

    expect(env.ok).toBe(false);
    expect(env.fallback).toBe(true);
    expect(env.error).toContain('bad json');
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it('does not call fetch when window.__PT_AI_DISABLED__ is true', async () => {
    stubBrowser({ __PT_AI_DISABLED__: true });
    const fetchMock = mockFetch(() => gatewayOk({}));
    const env = await aiRequest('explain', {});

    expect(env.ok).toBe(false);
    expect(env.fallback).toBe(true);
    expect(env.error).toBe('AI unavailable');
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it('falls back on a timeout without throwing', async () => {
    const fetchMock = vi.fn((_url: string, init?: RequestInit) =>
      new Promise<never>((_resolve, reject) => {
        init?.signal?.addEventListener('abort', () => reject(new Error('aborted')));
      }),
    );
    vi.stubGlobal('fetch', fetchMock);
    const env = await aiRequest('explain', {}, { timeoutMs: 10 });

    expect(env.ok).toBe(false);
    expect(env.fallback).toBe(true);
    expect(env.error).toMatch(/timed out/);
  }, 5000);

  it('does not call fetch in an SSR (no window) context', async () => {
    vi.stubGlobal('window', undefined);
    const fetchMock = mockFetch(() => gatewayOk({}));
    const env = await aiRequest('explain', {});

    expect(env.ok).toBe(false);
    expect(env.fallback).toBe(true);
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it('aiHealth reports hasKey:true with models and calls /ai/health via GET', async () => {
    const fetchMock = mockFetch(() => ({
      ok: true,
      json: () =>
        Promise.resolve({
          ok: true,
          hasKey: true,
          models: { text: 'gpt-4o-mini', vision: 'gpt-4o' },
        }),
    }));
    const health = await aiHealth();

    expect(health.ok).toBe(true);
    expect(health.hasKey).toBe(true);
    expect(health.models).toEqual({ text: 'gpt-4o-mini', vision: 'gpt-4o' });
    expect(fetchMock).toHaveBeenCalledTimes(1);
    const [url, init] = fetchMock.mock.calls[0];
    expect(url).toBe('http://127.0.0.1:8787/ai/health');
    expect(init?.method).toBe('GET');
  });

  it('aiHealth reports hasKey:false without leaking a key', async () => {
    const fetchMock = mockFetch(() => ({
      ok: true,
      json: () => Promise.resolve({ ok: true, hasKey: false }),
    }));
    const health = await aiHealth();

    expect(health.ok).toBe(false);
    expect(health.hasKey).toBe(false);
    expect(health.models).toBeUndefined();
    expect(JSON.stringify(health)).not.toMatch(/sk-/);
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it('aiHealth degrades gracefully on network failure and without window', async () => {
    vi.stubGlobal('fetch', vi.fn(() => Promise.reject(new Error('offline'))));
    const failed = await aiHealth();
    expect(failed.ok).toBe(false);
    expect(failed.hasKey).toBe(false);
    expect(failed.error).toContain('offline');

    vi.stubGlobal('window', undefined);
    const fetchMock = mockFetch(() => gatewayOk({}));
    const ssr = await aiHealth();
    expect(ssr.ok).toBe(false);
    expect(ssr.hasKey).toBe(false);
    expect(fetchMock).not.toHaveBeenCalled();
  });
});

describe('aiReadSketch', () => {
  beforeEach(() => {
    stubBrowser();
    stubSketchDom();
  });

  it('accepts a valid 16x16 cell proposal and returns a candidate grid', async () => {
    const fetchMock = mockFetch(() =>
      gatewayOk({ cells: validSketchCells, confidence: 0.9 }),
    );
    const result = await aiReadSketch(createRaster(16, 16));

    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(result.aiUsed).toBe(true);
    expect(result.grid).not.toBeNull();
    expect(result.grid).toHaveLength(256);
    expect(result.cells).toHaveLength(16);
    expect(result.confidence).toBeGreaterThan(0.7);
    expect(result.grid![0]).toBe(RED_MARK); // (0,0) machine
    expect(result.grid![17]).toBe(WALL); // (1,1) wall
    expect(result.grid![34]).toBe(COOL_MARK); // (2,2) cold
    expect(result.grid![51]).toBe(0); // (3,3) floor

    const [, init] = fetchMock.mock.calls[0];
    const body = JSON.parse(String(init?.body)) as {
      input: { image: string; size: number };
    };
    expect(body.input.image).toMatch(/^data:image\/png/);
    expect(body.input.size).toBe(16);
  });

  it('rejects an invalid payload (row 99, bad kind, 1 usable cell)', async () => {
    const fetchMock = mockFetch(() =>
      gatewayOk({
        cells: [
          { row: 99, col: 0, kind: 'machine', confidence: 0.9 },
          { row: 0, col: 1, kind: 'bogus', confidence: 0.9 },
          { row: 1, col: 1, kind: 'floor', confidence: 0.9 },
        ],
      }),
    );
    const result = await aiReadSketch(createRaster(16, 16));

    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(result.grid).toBeNull();
    expect(result.aiUsed).toBe(false);
    expect(result.cells).toEqual([]);
    expect(result.notes[0]).toMatch(/rejected/i);
  });

  it('rejects without calling the gateway when no document is present', async () => {
    vi.stubGlobal('document', undefined);
    const fetchMock = mockFetch(() => gatewayOk({ cells: validSketchCells }));
    const result = await aiReadSketch(createRaster(16, 16));

    expect(result.aiUsed).toBe(false);
    expect(result.grid).toBeNull();
    expect(fetchMock).not.toHaveBeenCalled();
  });
});

describe('aiExplainCost (grounded explanation)', () => {
  beforeEach(() => stubBrowser());

  it('builds guarded cost facts that carry real workbook refs', () => {
    const facts = buildCostFacts(CART);
    expect(facts.length).toBeGreaterThan(0);
    expect(facts.length).toBeLessThanOrEqual(40);
    expect(facts.some((f) => f.ref === 'Data!T17')).toBe(true);
    expect(facts.every((f) => f.label.length <= 80)).toBe(true);
  });

  it('rejects an ungrounded number and returns the deterministic answer', async () => {
    const fetchMock = mockFetch(() => gatewayOk(ungrounded.explain));
    const result = await aiExplainCost(CART, 'Why is this line the bottleneck?');

    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(result.aiUsed).toBe(false);
    expect(result.error).toMatch(/ungrounded/);
    expect(result.answer).not.toContain('99,999');
    expect(result.answer).toContain('NPR');
    expect(result.answer).toBe(deterministicExplain(buildCostFacts(CART)));
    expect(result.refs.length).toBeGreaterThan(0);
    for (const ref of result.refs) expect(ref).toMatch(/^(Data|Dashboard)!/);
  });

  it('accepts a grounded answer and whitelists refs', async () => {
    const facts = buildCostFacts(CART);
    const answer = deterministicExplain(facts);
    const fetchMock = mockFetch(() =>
      gatewayOk({
        answer,
        refs: ['Data!T17', 'Data!ZZ999', 'evil-ref', 'Data!T17'],
      }),
    );
    const result = await aiExplainCost(CART, 'Why this rupee?');

    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(result.aiUsed).toBe(true);
    expect(result.answer).toBe(answer);
    expect(result.refs).toEqual(['Data!T17']);
  });
});

describe('aiPlaybook (whitelist)', () => {
  beforeEach(() => stubBrowser());

  it('deterministicPlaybook is engine-only and never calls the gateway', () => {
    const fetchMock = mockFetch(() => gatewayOk({}));
    const det = deterministicPlaybook(CART, ASSET_ID);

    expect(det.aiUsed).toBe(false);
    expect(det.actions.length).toBeGreaterThan(0);
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it('drops invented actions and out-of-range expected numbers', async () => {
    const known = deterministicPlaybook(CART, ASSET_ID).actions[0];
    const fetchMock = mockFetch(() =>
      gatewayOk({
        actions: ['totally invented action', known],
        rationale: '',
        expected: { loadPct: 999, tempC: 9999, scrapPct: 500 },
      }),
    );
    const result = await aiPlaybook(CART, ASSET_ID, 100);

    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(result.actions).toContain(known);
    expect(result.actions).not.toContain('totally invented action');
    expect(result.aiUsed).toBe(true);
    expect(result.expected).not.toHaveProperty('loadPct');
    expect(result.expected).not.toHaveProperty('tempC');
    expect(result.expected).not.toHaveProperty('scrapPct');
  });

  it('rejects an ungrounded rationale and keeps the deterministic one', async () => {
    const fetchMock = mockFetch(() =>
      gatewayOk({
        actions: [],
        rationale:
          'This machine is burning NPR 99,999/hr according to our own estimate, far beyond the figures the model provides, so ignore the workbook.',
        expected: {},
      }),
    );
    const result = await aiPlaybook(CART, ASSET_ID, 100);

    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(result.rationale).toBe(deterministicPlaybook(CART, ASSET_ID).rationale);
    expect(result.rationale).not.toContain('99,999');
  });
});

describe('aiMapLogHeaders (deterministic-first)', () => {
  beforeEach(() => stubBrowser());

  it('skips the gateway when five or more headers are recognizable', async () => {
    const csv =
      'id,machine,zone,load,temp,scrap,kw,active\n' +
      '1,Moulder,Zone A,85,58,7,55,1\n' +
      '2,Cold Room,Zone B,62,-4,3,28,1';
    const fetchMock = mockFetch(() => gatewayOk({}));
    const result = await aiMapLogHeaders(csv);

    expect(fetchMock).not.toHaveBeenCalled();
    expect(result.aiUsed).toBe(false);
    expect(result.normalizedCsv).toBeNull();
    expect(Object.values(result.mapping)).toEqual(
      expect.arrayContaining(['id', 'name', 'zone', 'load', 'temp', 'scrap', 'kw']),
    );
  });

  it('uses a mocked AI map and rewrites only the header line', async () => {
    // Normalise checkout line endings (Windows clones may convert LF -> CRLF) so
    // the expected header and data rows are compared on the same footing.
    const csv = readFileSync(
      resolve(process.cwd(), 'tests', 'ai-fixtures', 'ambiguous-log.csv'),
      'utf8',
    ).replace(/\r\n/g, '\n');
    const dataRows = csv.trim().split('\n').slice(1);
    const fetchMock = mockFetch(() =>
      gatewayOk({
        mapping: {
          id: 'id',
          load: 'load',
          alpha: 'name',
          beta: 'temp',
          gamma: 'scrap',
          delta: 'zone',
        },
      }),
    );
    const result = await aiMapLogHeaders(csv);

    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(result.aiUsed).toBe(true);
    expect(result.normalizedCsv).not.toBeNull();
    const lines = result.normalizedCsv!.trim().split('\n');
    expect(lines[0]).toBe('id,load,name,temp,scrap,zone');
    expect(lines.slice(1)).toEqual(dataRows);
  });

  it('rejects an AI map with invented header keys', async () => {
    const csv = readFileSync(
      resolve(process.cwd(), 'tests', 'ai-fixtures', 'ambiguous-log.csv'),
      'utf8',
    );
    const fetchMock = mockFetch(() =>
      gatewayOk({ mapping: { invented: 'name', nope: 'temp', zzz: 'scrap' } }),
    );
    const result = await aiMapLogHeaders(csv);

    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(result.aiUsed).toBe(false);
    expect(result.normalizedCsv).toBeNull();
    expect(result.mapping).toEqual({ id: 'id', load: 'load' });
  });
});

describe('aiPlantBrief (grounded report)', () => {
  beforeEach(() => stubBrowser());

  it('deterministic brief leads with plant burn and Data! refs', () => {
    const det = deterministicBrief(CART);
    expect(det.aiUsed).toBe(false);
    expect(det.markdown).toContain('Plant burn');
    expect(det.markdown).toMatch(/NPR [\d,]+/);
    expect(det.markdown).toContain('Data!');
  });

  it('rejects an ungrounded narrative and returns the deterministic brief', async () => {
    const fetchMock = mockFetch(() => gatewayOk(ungrounded.report));
    const result = await aiPlantBrief(CART);

    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(result.aiUsed).toBe(false);
    expect(result.error).toMatch(/grounding guard/);
    expect(result.markdown).not.toContain('99,999');
    expect(result.markdown).toContain('Plant burn');
    expect(result.markdown).toContain('Data!');
  });

  it('accepts a narrative built only from model facts', async () => {
    const bullets = deterministicBrief(CART)
      .markdown.split('\n')
      .filter((line) => line.startsWith('- '))
      .map((line) => line.slice(2))
      .join(' ');
    expect(bullets.length).toBeGreaterThan(80);
    const fetchMock = mockFetch(() => gatewayOk({ narrative: bullets }));
    const result = await aiPlantBrief(CART);

    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(result.aiUsed).toBe(true);
    expect(result.markdown).toContain('AI commentary');
    expect(result.markdown).toContain(bullets);
  });

  it('falls back to the deterministic brief when the gateway is down', async () => {
    vi.stubGlobal('fetch', vi.fn(() => Promise.reject(new Error('gateway down'))));
    const result = await aiPlantBrief(CART);

    expect(result.aiUsed).toBe(false);
    expect(result.markdown).toContain('Plant burn');
    expect(result.error).toContain('gateway down');
  });
});


describe('AI hard guards (lead hardening)', () => {
  beforeEach(() => stubBrowser());

  it('rejects an answer that cites only formula constants, no machine figure', async () => {
    mockFetch(() => gatewayOk({ answer: 'The line is inefficient because 2496 hours and 100 percent matter here, so 48 weeks of operation amplify the issue substantially.', refs: [] }));
    const result = await aiExplainCost(CART, 'why?');
    expect(result.aiUsed).toBe(false);
    expect(result.error).toMatch(/machine-specific/);
  });

  it('strips fabricated cell refs from the displayed answer', async () => {
    const facts = buildCostFacts(CART);
    const burn = facts.find((f) => f.ref === 'Data!T17')?.value;
    const answer = `Plant burn is NPR ${burn}/hr [Data!T17] and see Data!ZZ999 for the invented source.`;
    mockFetch(() => gatewayOk({ answer, refs: ['Data!T17'] }));
    const result = await aiExplainCost(CART, 'why?');
    expect(result.aiUsed).toBe(true);
    expect(result.answer).not.toContain('Data!ZZ999');
    expect(result.answer).toContain('Data!T17');
  });
});

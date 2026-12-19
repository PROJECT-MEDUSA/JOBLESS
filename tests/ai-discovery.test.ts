// Tests for AI endpoint discovery (hosted Pages Function vs local gateway).
// Every probe is mocked — no keys, no network.

import { afterEach, describe, expect, it, vi } from 'vitest';
import { discoverAiEndpoint } from '../src/ai/discovery';

function stubBrowser(extra: Record<string, unknown> = {}): void {
  vi.stubGlobal('window', { ...extra });
}

function mockFetch(handler: (url: string, init?: RequestInit) => unknown): ReturnType<typeof vi.fn> {
  const fn = vi.fn((url: string, init?: RequestInit) => Promise.resolve(handler(url, init)));
  vi.stubGlobal('fetch', fn);
  return fn;
}

function healthOk(hasKey = true): unknown {
  return {
    ok: true,
    status: 200,
    json: () =>
      Promise.resolve({
        ok: true,
        hasKey,
        provider: 'gemini',
        models: { text: 'gemini-3.5-flash-lite', vision: 'gemini-3.5-flash-lite' },
      }),
  };
}

afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe('discoverAiEndpoint — hosted', () => {
  it('returns endpoint "/api" (so POST goes to /api/ai) when the hosted health is ok with a key', async () => {
    stubBrowser();
    const fetchMock = mockFetch(() => healthOk());
    const result = await discoverAiEndpoint();

    expect(result).toEqual({ endpoint: '/api', mode: 'hosted' });
    expect(fetchMock).toHaveBeenCalledTimes(1);
    const [url, init] = fetchMock.mock.calls[0];
    expect(url).toBe('/api/ai/health');
    expect(init?.method).toBe('GET');
    // Endpoint convention: aiRequestTask POSTs `${endpoint}/ai` -> '/api/ai'.
    expect(`${result.endpoint}/ai`).toBe('/api/ai');
  });

  it('is offline when the hosted gateway has no key', async () => {
    stubBrowser();
    mockFetch(() => healthOk(false));
    expect(await discoverAiEndpoint()).toEqual({ endpoint: null, mode: 'offline' });
  });

  it('is offline when the hosted health reports ok:false', async () => {
    stubBrowser();
    mockFetch(() => ({
      ok: true,
      status: 200,
      json: () => Promise.resolve({ ok: false, hasKey: true }),
    }));
    expect(await discoverAiEndpoint()).toEqual({ endpoint: null, mode: 'offline' });
  });

  it('is offline (never throws) when the hosted probe rejects', async () => {
    stubBrowser();
    vi.stubGlobal('fetch', vi.fn(() => Promise.reject(new Error('ECONNREFUSED'))));
    expect(await discoverAiEndpoint()).toEqual({ endpoint: null, mode: 'offline' });
  });

  it('is offline on a non-ok HTTP status or malformed health JSON', async () => {
    stubBrowser();
    mockFetch(() => ({ ok: false, status: 503, json: () => Promise.resolve({}) }));
    expect(await discoverAiEndpoint()).toEqual({ endpoint: null, mode: 'offline' });

    vi.unstubAllGlobals();
    stubBrowser();
    mockFetch(() => ({ ok: true, status: 200, json: () => Promise.resolve('not-an-object') }));
    expect(await discoverAiEndpoint()).toEqual({ endpoint: null, mode: 'offline' });

    vi.unstubAllGlobals();
    stubBrowser();
    mockFetch(() => ({ ok: true, status: 200, json: () => Promise.reject(new Error('bad json')) }));
    expect(await discoverAiEndpoint()).toEqual({ endpoint: null, mode: 'offline' });
  });
});

describe('discoverAiEndpoint — local', () => {
  it('prefers the explicit local endpoint when its health is ok', async () => {
    stubBrowser({ __PT_AI_ENDPOINT__: 'http://127.0.0.1:8787' });
    const fetchMock = mockFetch(() => healthOk());
    const result = await discoverAiEndpoint();

    expect(result).toEqual({ endpoint: 'http://127.0.0.1:8787', mode: 'local' });
    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(fetchMock.mock.calls[0][0]).toBe('http://127.0.0.1:8787/ai/health');
  });

  it('trims whitespace and trailing slashes from the configured endpoint', async () => {
    stubBrowser({ __PT_AI_ENDPOINT__: '  http://localhost:8787/  ' });
    const fetchMock = mockFetch(() => healthOk());
    const result = await discoverAiEndpoint();

    expect(result).toEqual({ endpoint: 'http://localhost:8787', mode: 'local' });
    expect(fetchMock.mock.calls[0][0]).toBe('http://localhost:8787/ai/health');
  });

  it('falls through to hosted when the local gateway is unhealthy', async () => {
    stubBrowser({ __PT_AI_ENDPOINT__: 'http://127.0.0.1:8787' });
    const fetchMock = mockFetch((url) => {
      if (url === 'http://127.0.0.1:8787/ai/health') throw new Error('ECONNREFUSED');
      return healthOk();
    });
    const result = await discoverAiEndpoint();

    expect(result).toEqual({ endpoint: '/api', mode: 'hosted' });
    expect(fetchMock).toHaveBeenCalledTimes(2);
    expect(fetchMock.mock.calls[0][0]).toBe('http://127.0.0.1:8787/ai/health');
    expect(fetchMock.mock.calls[1][0]).toBe('/api/ai/health');
  });

  it('is offline when both local and hosted probes fail', async () => {
    stubBrowser({ __PT_AI_ENDPOINT__: 'http://127.0.0.1:8787' });
    vi.stubGlobal('fetch', vi.fn(() => Promise.reject(new Error('offline'))));
    expect(await discoverAiEndpoint()).toEqual({ endpoint: null, mode: 'offline' });
  });

  it('retries a timed-out local probe once and reports local when the retry answers', async () => {
    stubBrowser({ __PT_AI_ENDPOINT__: 'http://127.0.0.1:8787' });
    vi.useFakeTimers();
    let call = 0;
    const fetchMock = vi.fn((_url: string, init?: RequestInit) => {
      call++;
      if (call === 1) {
        return new Promise<never>((_resolve, reject) => {
          init?.signal?.addEventListener('abort', () => reject(new Error('aborted')));
        });
      }
      return Promise.resolve(healthOk());
    });
    vi.stubGlobal('fetch', fetchMock);
    const pending = discoverAiEndpoint();
    await vi.advanceTimersByTimeAsync(1500); // first probe aborts while the main thread is blocked
    await vi.advanceTimersByTimeAsync(250); // retry delay
    expect(await pending).toEqual({ endpoint: 'http://127.0.0.1:8787', mode: 'local' });
    expect(fetchMock).toHaveBeenCalledTimes(2);
    expect(fetchMock.mock.calls.map(([u]) => u)).toEqual([
      'http://127.0.0.1:8787/ai/health',
      'http://127.0.0.1:8787/ai/health',
    ]);
  });

  it('does not retry a refused local connection, and falls through to hosted', async () => {
    stubBrowser({ __PT_AI_ENDPOINT__: 'http://127.0.0.1:8787' });
    const fetchMock = mockFetch((url) => {
      if (url === 'http://127.0.0.1:8787/ai/health') throw new Error('ECONNREFUSED');
      return healthOk();
    });
    const result = await discoverAiEndpoint();
    expect(result).toEqual({ endpoint: '/api', mode: 'hosted' });
    expect(fetchMock).toHaveBeenCalledTimes(2);
  });

  it('gives up after a second local timeout and falls through to the hosted probe', async () => {
    stubBrowser({ __PT_AI_ENDPOINT__: 'http://127.0.0.1:8787' });
    vi.useFakeTimers();
    const fetchMock = vi.fn((url: string, init?: RequestInit) => {
      if (url.startsWith('http://127.0.0.1:8787')) {
        return new Promise<never>((_resolve, reject) => {
          init?.signal?.addEventListener('abort', () => reject(new Error('aborted')));
        });
      }
      return Promise.resolve(healthOk());
    });
    vi.stubGlobal('fetch', fetchMock);
    const pending = discoverAiEndpoint();
    await vi.advanceTimersByTimeAsync(1500); // first local probe aborts
    await vi.advanceTimersByTimeAsync(250); // retry delay
    await vi.advanceTimersByTimeAsync(1500); // retry aborts too
    expect(await pending).toEqual({ endpoint: '/api', mode: 'hosted' });
    expect(fetchMock.mock.calls.map(([u]) => u)).toEqual([
      'http://127.0.0.1:8787/ai/health',
      'http://127.0.0.1:8787/ai/health',
      '/api/ai/health',
    ]);
  });
});

describe('discoverAiEndpoint — guards', () => {
  it('is offline without fetching in an SSR (no window) context', async () => {
    vi.stubGlobal('window', undefined);
    const fetchMock = mockFetch(() => healthOk());
    expect(await discoverAiEndpoint()).toEqual({ endpoint: null, mode: 'offline' });
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it('is offline without fetching when AI is disabled', async () => {
    stubBrowser({ __PT_AI_DISABLED__: true, __PT_AI_ENDPOINT__: 'http://127.0.0.1:8787' });
    const fetchMock = mockFetch(() => healthOk());
    expect(await discoverAiEndpoint()).toEqual({ endpoint: null, mode: 'offline' });
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it('aborts a hanging hosted probe after the short timeout, retries once, and stays offline', async () => {
    stubBrowser();
    vi.useFakeTimers();
    const fetchMock = vi.fn(
      (_url: string, init?: RequestInit) =>
        new Promise<never>((_resolve, reject) => {
          init?.signal?.addEventListener('abort', () => reject(new Error('aborted')));
        }),
    );
    vi.stubGlobal('fetch', fetchMock);
    const pending = discoverAiEndpoint();
    await vi.advanceTimersByTimeAsync(1500);
    await vi.advanceTimersByTimeAsync(250);
    await vi.advanceTimersByTimeAsync(1500);
    expect(await pending).toEqual({ endpoint: null, mode: 'offline' });
    expect(fetchMock).toHaveBeenCalledTimes(2);
    expect(fetchMock.mock.calls.every(([u]) => u === '/api/ai/health')).toBe(true);
  });

  it('retries a timed-out hosted probe once and reports hosted when the retry answers', async () => {
    stubBrowser();
    vi.useFakeTimers();
    let call = 0;
    const fetchMock = vi.fn((_url: string, init?: RequestInit) => {
      call++;
      if (call === 1) {
        return new Promise<never>((_resolve, reject) => {
          init?.signal?.addEventListener('abort', () => reject(new Error('aborted')));
        });
      }
      return Promise.resolve(healthOk());
    });
    vi.stubGlobal('fetch', fetchMock);
    const pending = discoverAiEndpoint();
    await vi.advanceTimersByTimeAsync(1500);
    await vi.advanceTimersByTimeAsync(250);
    expect(await pending).toEqual({ endpoint: '/api', mode: 'hosted' });
    expect(fetchMock).toHaveBeenCalledTimes(2);
  });
});
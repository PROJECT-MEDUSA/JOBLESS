// Tests for the hosted AI proxy (Cloudflare Pages Function) in functions/api/ai.ts
// and its /api/ai/health sibling route. Pure vitest (node env), NO real network:
// globalThis.fetch is always stubbed. The module keeps a per-IP rate-limit Map in
// module state, so every test loads a fresh copy via vi.resetModules() + dynamic
// import (otherwise buckets leak between tests).

import { afterEach, describe, expect, it, vi } from 'vitest';

const BASE_URL = 'https://paper-twin.pages.dev/api/ai';
const ORIGIN = 'https://paper-twin.pages.dev';
const CHAT_URL = 'https://generativelanguage.googleapis.com/v1beta/openai/chat/completions';
const MODEL = 'gemini-3.5-flash-lite';
const KEY = 'test-gemini-key-DO-NOT-LEAK-9f8e7d6c5b4a';
const IMAGE = 'data:image/png;base64,AAAA';
const IP = '203.0.113.10';

type AiModule = typeof import('../functions/api/ai');

async function loadAi(): Promise<AiModule> {
  vi.resetModules();
  return import('../functions/api/ai');
}

function envWithKey(): { GEMINI_API_KEY: string } {
  return { GEMINI_API_KEY: KEY };
}

interface RequestOptions {
  headers?: Record<string, string>;
  origin?: string;
  /** null removes the CF-Connecting-IP header entirely */
  ip?: string | null;
  rawBody?: string;
}

function postRequest(body: unknown, opts: RequestOptions = {}): Request {
  const headers: Record<string, string> = {
    'Content-Type': 'application/json',
    'CF-Connecting-IP': opts.ip ?? IP,
    ...opts.headers,
  };
  if (opts.ip === null) delete headers['CF-Connecting-IP'];
  if (opts.origin) headers.Origin = opts.origin;
  return new Request(BASE_URL, {
    method: 'POST',
    headers,
    body: opts.rawBody ?? JSON.stringify(body),
  });
}

function getRequest(opts: { origin?: string; url?: string } = {}): Request {
  const headers: Record<string, string> = {};
  if (opts.origin) headers.Origin = opts.origin;
  return new Request(opts.url ?? BASE_URL, { method: 'GET', headers });
}

function optionsRequest(origin?: string): Request {
  const headers: Record<string, string> = {};
  if (origin) headers.Origin = origin;
  return new Request(BASE_URL, { method: 'OPTIONS', headers });
}

interface HealthBody {
  ok: boolean;
  hasKey: boolean;
  provider: string;
  models: { text: string; vision: string };
}

interface ErrorBody {
  ok: boolean;
  error: string;
  elapsedMs?: number;
}

interface SuccessBody {
  ok: boolean;
  data: unknown;
  model: string;
  elapsedMs: number;
}

interface UpstreamMessage {
  role: string;
  content: string | Array<Record<string, unknown>>;
}

interface UpstreamPayload {
  model: string;
  temperature: number;
  max_tokens: number;
  messages: UpstreamMessage[];
}

interface UpstreamCall {
  url: string;
  init: RequestInit;
  headers: Record<string, string>;
  payload: UpstreamPayload;
}

type FetchHandler = (url: string, init: RequestInit) => Response | Promise<Response>;

function mockFetch(handler: FetchHandler) {
  const fn = vi.fn(async (input: string | URL | Request, init?: RequestInit) =>
    handler(String(input), init ?? {}),
  );
  vi.stubGlobal('fetch', fn);
  return fn;
}

function upstreamCall(fn: ReturnType<typeof mockFetch>, index = 0): UpstreamCall {
  const call = fn.mock.calls[index];
  expect(call).toBeDefined();
  const url = String(call[0]);
  const init = (call[1] ?? {}) as RequestInit;
  const headers = (init.headers ?? {}) as unknown as Record<string, string>;
  const payload = JSON.parse(String(init.body)) as UpstreamPayload;
  return { url, init, headers, payload };
}

function completion(content: string): Response {
  return new Response(JSON.stringify({ choices: [{ message: { content } }] }), {
    status: 200,
    headers: { 'Content-Type': 'application/json' },
  });
}

function httpError(status: number, body = ''): Response {
  return new Response(body, { status, headers: { 'Content-Type': 'text/plain' } });
}

const SLIP = {
  doc_type: 'shift_log',
  language: 'en',
  shift: {
    date: { value: '2026-12-19', confidence: 0.9, quote: '19/12/2026' },
    shift_name: { value: 'Morning', confidence: 0.9, quote: 'Morning' },
    supervisor: { value: 'S. Tamang', confidence: 0.8, quote: 'S. Tamang' },
    shift_length_min: { value: 480, confidence: 0.8, quote: '480' },
  },
  machines: [],
  notes: [],
  overall_confidence: 0.85,
  warnings: [],
};

const AGENT_BODY = {
  task: 'agent',
  input: { messages: [{ role: 'user', content: 'hi' }] },
};

afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

// ---------------------------------------------------------------------------
// GET /api/ai + /api/ai/health
// ---------------------------------------------------------------------------

describe('onRequestGet (/api/ai and /api/ai/health)', () => {
  it('returns the health payload with hasKey:false and no-store when the key is absent', async () => {
    const ai = await loadAi();
    const res = ai.onRequestGet({ request: getRequest(), env: {} });
    expect(res.status).toBe(200);
    expect(res.headers.get('Content-Type')).toContain('application/json');
    expect(res.headers.get('Cache-Control')).toBe('no-store');
    const body = (await res.json()) as HealthBody;
    expect(body).toEqual({
      ok: true,
      hasKey: false,
      provider: 'gemini',
      models: { text: MODEL, vision: MODEL },
    });
  });

  it('returns hasKey:true when the key is set and never includes the key in the body', async () => {
    const ai = await loadAi();
    const res = ai.onRequestGet({ request: getRequest(), env: envWithKey() });
    expect(res.status).toBe(200);
    expect(res.headers.get('Cache-Control')).toBe('no-store');
    const text = await res.text();
    expect(text).not.toContain(KEY);
    const body = JSON.parse(text) as HealthBody;
    expect(body.ok).toBe(true);
    expect(body.hasKey).toBe(true);
    expect(body.provider).toBe('gemini');
    expect(body.models).toEqual({ text: MODEL, vision: MODEL });
  });

  it('health.ts re-exports the shared onRequestGet handler and returns the same payload', async () => {
    vi.resetModules();
    const ai = await import('../functions/api/ai');
    const health = await import('../functions/api/ai/health');
    expect(health.onRequestGet).toBe(ai.onRequestGet);

    const noKey = health.onRequestGet({ request: getRequest(), env: {} });
    expect(noKey.status).toBe(200);
    expect(noKey.headers.get('Cache-Control')).toBe('no-store');
    expect(await noKey.json()).toEqual({
      ok: true,
      hasKey: false,
      provider: 'gemini',
      models: { text: MODEL, vision: MODEL },
    });

    const withKey = health.onRequestGet({ request: getRequest(), env: envWithKey() });
    expect(withKey.status).toBe(200);
    const text = await withKey.text();
    expect(text).not.toContain(KEY);
    expect(JSON.parse(text)).toMatchObject({ ok: true, hasKey: true });
  });
});

// ---------------------------------------------------------------------------
// Origin allowlist + CORS
// ---------------------------------------------------------------------------

describe('origin allowlist and CORS', () => {
  it('rejects a disallowed Origin on GET with 403 and no CORS header', async () => {
    const ai = await loadAi();
    const res = ai.onRequestGet({ request: getRequest({ origin: 'https://evil.example' }), env: {} });
    expect(res.status).toBe(403);
    expect(res.headers.get('Access-Control-Allow-Origin')).toBeNull();
    expect(res.headers.get('Vary')).toBeNull();
    expect(res.headers.get('Cache-Control')).toBe('no-store');
    expect(await res.json()).toEqual({ ok: false, error: 'Origin not allowed' });
  });

  it('rejects a disallowed Origin on POST with 403 before calling fetch or checking the key', async () => {
    const ai = await loadAi();
    const fetchMock = mockFetch(() => completion(JSON.stringify(SLIP)));
    const res = await ai.onRequestPost({
      request: postRequest(
        { task: 'shiftloss', input: { image: IMAGE } },
        { origin: 'https://evil.example' },
      ),
      env: envWithKey(),
    });
    expect(res.status).toBe(403);
    expect(res.headers.get('Access-Control-Allow-Origin')).toBeNull();
    expect(await res.json()).toEqual({ ok: false, error: 'Origin not allowed' });
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it('allows same-origin and local preview origins, echoing Origin and Vary: Origin', async () => {
    const ai = await loadAi();
    for (const origin of [new URL(BASE_URL).origin, 'http://127.0.0.1:4173', 'http://localhost:4173']) {
      const res = ai.onRequestGet({ request: getRequest({ origin }), env: {} });
      expect(res.status, origin).toBe(200);
      expect(res.headers.get('Access-Control-Allow-Origin'), origin).toBe(origin);
      expect(res.headers.get('Vary'), origin).toBe('Origin');
    }
  });

  it('allows requests with no Origin header and emits no CORS headers', async () => {
    const ai = await loadAi();
    const res = ai.onRequestGet({ request: getRequest(), env: {} });
    expect(res.status).toBe(200);
    expect(res.headers.get('Access-Control-Allow-Origin')).toBeNull();
    expect(res.headers.get('Vary')).toBeNull();
  });

  it('onRequestOptions returns 204 with CORS headers for an allowed origin', async () => {
    const ai = await loadAi();
    const res = ai.onRequestOptions({ request: optionsRequest('http://127.0.0.1:4173'), env: {} });
    expect(res.status).toBe(204);
    expect(res.headers.get('Access-Control-Allow-Origin')).toBe('http://127.0.0.1:4173');
    expect(res.headers.get('Vary')).toBe('Origin');
    expect(res.headers.get('Access-Control-Allow-Methods')).toBe('GET, POST, OPTIONS');
    expect(res.headers.get('Access-Control-Allow-Headers')).toBe('Content-Type');
    expect(res.headers.get('Access-Control-Max-Age')).toBe('600');
    expect(await res.text()).toBe('');
  });

  it('onRequestOptions returns 403 with no CORS headers for a disallowed origin', async () => {
    const ai = await loadAi();
    const res = ai.onRequestOptions({ request: optionsRequest('https://evil.example'), env: {} });
    expect(res.status).toBe(403);
    expect(res.headers.get('Access-Control-Allow-Origin')).toBeNull();
    expect(res.headers.get('Vary')).toBeNull();
    expect(await res.json()).toEqual({ ok: false, error: 'Origin not allowed' });
  });

  it('onRequestOptions with no Origin returns 204 and no CORS headers', async () => {
    const ai = await loadAi();
    const res = ai.onRequestOptions({ request: optionsRequest(), env: {} });
    expect(res.status).toBe(204);
    expect(res.headers.get('Access-Control-Allow-Origin')).toBeNull();
    expect(res.headers.get('Vary')).toBeNull();
  });
});

// ---------------------------------------------------------------------------
// POST input guards
// ---------------------------------------------------------------------------

describe('onRequestPost input guards', () => {
  it('rejects a non-JSON Content-Type with 415', async () => {
    const ai = await loadAi();
    const fetchMock = mockFetch(() => completion(JSON.stringify(SLIP)));

    const plain = await ai.onRequestPost({
      request: postRequest(AGENT_BODY, { headers: { 'Content-Type': 'text/plain' } }),
      env: envWithKey(),
    });
    expect(plain.status).toBe(415);
    expect(((await plain.json()) as ErrorBody).error).toBe('Content-Type must be application/json');

    const missing = await ai.onRequestPost({
      request: new Request(BASE_URL, {
        method: 'POST',
        headers: { 'CF-Connecting-IP': IP },
        body: '{}',
      }),
      env: envWithKey(),
    });
    expect(missing.status).toBe(415);

    expect(fetchMock).not.toHaveBeenCalled();
  });

  it('rejects an invalid JSON body with 400 and echoes CORS for an allowed origin', async () => {
    const ai = await loadAi();
    const res = await ai.onRequestPost({
      request: postRequest(null, { rawBody: '{not json', origin: ORIGIN }),
      env: envWithKey(),
    });
    expect(res.status).toBe(400);
    expect(res.headers.get('Access-Control-Allow-Origin')).toBe(ORIGIN);
    expect(res.headers.get('Vary')).toBe('Origin');
    expect(res.headers.get('Cache-Control')).toBe('no-store');
    const body = (await res.json()) as ErrorBody;
    expect(body.ok).toBe(false);
    expect(body.error).toBe('Body is not valid JSON');
    expect(typeof body.elapsedMs).toBe('number');
  });

  it('rejects a non-object JSON body with 400', async () => {
    const ai = await loadAi();
    for (const raw of ['[1,2]', '"hello"', 'null', '42']) {
      const res = await ai.onRequestPost({
        request: postRequest(null, { rawBody: raw }),
        env: envWithKey(),
      });
      expect(res.status, raw).toBe(400);
      expect(((await res.json()) as ErrorBody).error, raw).toBe('Body must be a JSON object');
    }
  });

  it('rejects an unknown or missing task with 400 mentioning shiftloss and agent', async () => {
    const ai = await loadAi();
    const fetchMock = mockFetch(() => completion('{}'));
    for (const body of [{}, { task: 'sketch', input: {} }, { task: 42, input: {} }]) {
      const res = await ai.onRequestPost({
        request: postRequest(body),
        env: envWithKey(),
      });
      expect(res.status, JSON.stringify(body)).toBe(400);
      const err = (await res.json()) as ErrorBody;
      expect(err.error, JSON.stringify(body)).toContain('shiftloss, agent');
    }
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it('rejects a missing or malformed input.image for shiftloss with 400', async () => {
    const ai = await loadAi();
    const fetchMock = mockFetch(() => completion(JSON.stringify(SLIP)));

    const missing = await ai.onRequestPost({
      request: postRequest({ task: 'shiftloss', input: {} }),
      env: envWithKey(),
    });
    expect(missing.status).toBe(400);
    expect(((await missing.json()) as ErrorBody).error).toBe(
      'input.image (base64 image data URL) is required for task shiftloss',
    );

    const noInput = await ai.onRequestPost({
      request: postRequest({ task: 'shiftloss' }),
      env: envWithKey(),
    });
    expect(noInput.status).toBe(400);

    // Non-string image values take the same "required" branch.
    for (const image of [123, null]) {
      const res = await ai.onRequestPost({
        request: postRequest({ task: 'shiftloss', input: { image } }),
        env: envWithKey(),
      });
      expect(res.status, String(image)).toBe(400);
      expect(((await res.json()) as ErrorBody).error, String(image)).toBe(
        'input.image (base64 image data URL) is required for task shiftloss',
      );
    }

    const badImages: unknown[] = [
      'https://example.com/slip.png',
      'data:text/plain;base64,AAAA',
      'data:image/png,not-base64',
      'data:image/png;base64,',
      'data:image/png;base64,****',
    ];
    for (const image of badImages) {
      const res = await ai.onRequestPost({
        request: postRequest({ task: 'shiftloss', input: { image } }),
        env: envWithKey(),
      });
      expect(res.status, String(image)).toBe(400);
      expect(((await res.json()) as ErrorBody).error, String(image)).toBe(
        'input.image must be a base64 image/... data URL',
      );
    }

    expect(fetchMock).not.toHaveBeenCalled();
  });

  it('rejects missing, empty or malformed input.messages for agent with 400', async () => {
    const ai = await loadAi();
    const fetchMock = mockFetch(() => completion('{}'));
    const cases: Array<{ input: unknown; error: string }> = [
      {
        input: undefined,
        error: 'input.messages (array of {role, content}) is required for task agent',
      },
      {
        input: { messages: 'hi' },
        error: 'input.messages (array of {role, content}) is required for task agent',
      },
      { input: { messages: [] }, error: 'input.messages must not be empty' },
      { input: { messages: ['hi'] }, error: 'each message must be an object' },
      {
        input: { messages: [{ role: 'tool', content: 'x' }] },
        error: 'message.role must be system, user or assistant',
      },
      {
        input: { messages: [{ role: 'user', content: '   ' }] },
        error: 'message.content must be a non-empty string',
      },
      {
        input: { messages: [{ role: 'user', content: 42 }] },
        error: 'message.content must be a non-empty string',
      },
    ];
    for (const c of cases) {
      const res = await ai.onRequestPost({
        request: postRequest({ task: 'agent', input: c.input }),
        env: envWithKey(),
      });
      expect(res.status, c.error).toBe(400);
      expect(((await res.json()) as ErrorBody).error, c.error).toBe(c.error);
    }
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it('returns 503 when GEMINI_API_KEY is not configured and never calls upstream', async () => {
    const ai = await loadAi();
    const fetchMock = mockFetch(() => completion('{}'));
    const res = await ai.onRequestPost({ request: postRequest(AGENT_BODY), env: {} });
    expect(res.status).toBe(503);
    expect(res.headers.get('Cache-Control')).toBe('no-store');
    const body = (await res.json()) as ErrorBody;
    expect(body.ok).toBe(false);
    expect(body.error).toBe('AI gateway: GEMINI_API_KEY not set');
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it('returns 413 when the request body exceeds 6 MB', async () => {
    const ai = await loadAi();
    const fetchMock = mockFetch(() => completion('{}'));
    const huge = `{"task":"agent","input":{"messages":[{"role":"user","content":"${'a'.repeat(
      6 * 1024 * 1024 + 4096,
    )}"}]}}`;
    expect(huge.length).toBeGreaterThan(6 * 1024 * 1024);
    const res = await ai.onRequestPost({
      request: postRequest(null, { rawBody: huge }),
      env: envWithKey(),
    });
    expect(res.status).toBe(413);
    const body = (await res.json()) as ErrorBody;
    expect(body.ok).toBe(false);
    expect(body.error).toContain('6 MB');
    expect(fetchMock).not.toHaveBeenCalled();
  });
});

// ---------------------------------------------------------------------------
// Happy paths
// ---------------------------------------------------------------------------

describe('onRequestPost happy paths', () => {
  it('runs shiftloss with asset_names hints and forwards the vision request upstream', async () => {
    const ai = await loadAi();
    const fetchMock = mockFetch(() => completion(JSON.stringify(SLIP)));
    const res = await ai.onRequestPost({
      request: postRequest(
        {
          task: 'shiftloss',
          input: { image: IMAGE, asset_names: ['Blow Moulder 1', '  Capsule Press  ', ''] },
        },
        { origin: ORIGIN },
      ),
      env: envWithKey(),
    });
    expect(res.status).toBe(200);
    expect(res.headers.get('Access-Control-Allow-Origin')).toBe(ORIGIN);
    expect(res.headers.get('Vary')).toBe('Origin');
    expect(res.headers.get('Cache-Control')).toBe('no-store');

    const text = await res.text();
    expect(text).not.toContain(KEY);
    const body = JSON.parse(text) as SuccessBody;
    expect(body.ok).toBe(true);
    expect(body.data).toEqual(SLIP);
    expect(body.model).toBe(MODEL);
    expect(typeof body.elapsedMs).toBe('number');
    expect(body.elapsedMs).toBeGreaterThanOrEqual(0);

    expect(fetchMock).toHaveBeenCalledTimes(1);
    const call = upstreamCall(fetchMock);
    expect(call.url).toBe(CHAT_URL);
    expect(call.init.method).toBe('POST');
    expect(call.headers.Authorization).toBe(`Bearer ${KEY}`);
    expect(call.headers['Content-Type']).toBe('application/json');
    expect(call.payload.model).toBe(MODEL);
    expect(call.payload.temperature).toBe(0.2);
    expect(call.payload.max_tokens).toBe(4096);
    expect(call.payload.messages).toHaveLength(2);

    const [system, user] = call.payload.messages;
    expect(system.role).toBe('system');
    expect(system.content as string).toContain('You read ONE photographed');
    expect(user.role).toBe('user');
    expect(Array.isArray(user.content)).toBe(true);
    const parts = user.content as Array<Record<string, unknown>>;
    expect(parts).toHaveLength(2);
    expect(parts[0].type).toBe('text');
    const promptText = String(parts[0].text);
    expect(promptText).toContain('Known machine names');
    expect(promptText).toContain('- Blow Moulder 1');
    expect(promptText).toContain('- Capsule Press');
    expect(promptText).not.toContain('- \n');
    expect(parts[1]).toEqual({ type: 'image_url', image_url: { url: IMAGE, detail: 'auto' } });
  });

  it('omits the Known machine names hint when asset_names is absent', async () => {
    const ai = await loadAi();
    const fetchMock = mockFetch(() => completion(JSON.stringify(SLIP)));
    const res = await ai.onRequestPost({
      request: postRequest({ task: 'shiftloss', input: { image: IMAGE } }),
      env: envWithKey(),
    });
    expect(res.status).toBe(200);
    const call = upstreamCall(fetchMock);
    expect(call.payload.temperature).toBe(0.2);
    const parts = call.payload.messages[1].content as Array<Record<string, unknown>>;
    expect(String(parts[0].text)).not.toContain('Known machine names');
    expect(parts[1]).toEqual({ type: 'image_url', image_url: { url: IMAGE, detail: 'auto' } });
  });

  it('runs shiftloss secondlook with temperature 0 and parses a ```json fenced reply', async () => {
    const ai = await loadAi();
    const fenced = '```json\n' + JSON.stringify(SLIP, null, 2) + '\n```';
    const fetchMock = mockFetch(() => completion(fenced));
    const res = await ai.onRequestPost({
      request: postRequest({ task: 'shiftloss', input: { image: IMAGE, mode: 'secondlook' } }),
      env: envWithKey(),
    });
    expect(res.status).toBe(200);
    const body = (await res.json()) as SuccessBody;
    expect(body.ok).toBe(true);
    expect(body.data).toEqual(SLIP);
    expect(body.model).toBe(MODEL);

    const call = upstreamCall(fetchMock);
    expect(call.payload.temperature).toBe(0);
    expect(call.payload.messages[0].role).toBe('system');
    expect(call.payload.messages[0].content as string).toContain('SECOND, independent reader');
    expect(call.payload.messages[0].content as string).not.toContain('You read ONE photographed');
  });

  it('runs the agent task with temperature 0.2 and the exact messages', async () => {
    const ai = await loadAi();
    const reply = { tool_calls: [{ name: 'compare_baseline', arguments: {} }] };
    const fetchMock = mockFetch(() => completion(JSON.stringify(reply)));
    const messages = [
      { role: 'system', content: 'You are the investigation planner.' },
      { role: 'user', content: 'Deterministic facts (JSON): {"a":1}' },
      { role: 'assistant', content: '{"tool_calls":[]}' },
      { role: 'user', content: 'Evidence (JSON): {}' },
    ];
    const res = await ai.onRequestPost({
      request: postRequest({ task: 'agent', input: { messages } }),
      env: envWithKey(),
    });
    expect(res.status).toBe(200);
    const body = (await res.json()) as SuccessBody;
    expect(body.ok).toBe(true);
    expect(body.data).toEqual(reply);
    expect(body.model).toBe(MODEL);
    expect(typeof body.elapsedMs).toBe('number');

    expect(fetchMock).toHaveBeenCalledTimes(1);
    const call = upstreamCall(fetchMock);
    expect(call.url).toBe(CHAT_URL);
    expect(call.headers.Authorization).toBe(`Bearer ${KEY}`);
    expect(call.payload.model).toBe(MODEL);
    expect(call.payload.temperature).toBe(0.2);
    expect(call.payload.max_tokens).toBe(4096);
    expect(call.payload.messages).toEqual(messages);
  });

  it('truncates agent message content to 20 000 chars and caps messages at 40', async () => {
    const ai = await loadAi();
    const fetchMock = mockFetch(() => completion('{"ok":true}'));
    const long = 'x'.repeat(25_000);
    const many: Array<{ role: string; content: string }> = Array.from({ length: 45 }, (_, i) => ({
      role: i % 2 === 0 ? 'user' : 'assistant',
      content: `m${i}`,
    }));
    many[0] = { role: 'user', content: long };
    const res = await ai.onRequestPost({
      request: postRequest({ task: 'agent', input: { messages: many } }),
      env: envWithKey(),
    });
    expect(res.status).toBe(200);
    const body = (await res.json()) as SuccessBody;
    expect(body.data).toEqual({ ok: true });

    const call = upstreamCall(fetchMock);
    expect(call.payload.messages).toHaveLength(40);
    expect(call.payload.messages[0].content).toBe('x'.repeat(20_000));
    expect(call.payload.messages[39].content).toBe('m39');
  });
});

// ---------------------------------------------------------------------------
// Upstream retry + error mapping
// ---------------------------------------------------------------------------

describe('upstream retry and error mapping', () => {
  it('retries once on 429 and succeeds when the second attempt is 200', async () => {
    const ai = await loadAi();
    let n = 0;
    const fetchMock = mockFetch(() => {
      n += 1;
      if (n === 1) return httpError(429, 'rate limited upstream');
      return completion('{"ok":true}');
    });
    const res = await ai.onRequestPost({ request: postRequest(AGENT_BODY), env: envWithKey() });
    expect(res.status).toBe(200);
    expect(((await res.json()) as SuccessBody).data).toEqual({ ok: true });
    expect(fetchMock).toHaveBeenCalledTimes(2);
  });

  it('does not retry a 500 and returns 502 with the upstream status', async () => {
    const ai = await loadAi();
    const fetchMock = mockFetch(() => httpError(500, 'internal boom'));
    const res = await ai.onRequestPost({ request: postRequest(AGENT_BODY), env: envWithKey() });
    expect(res.status).toBe(502);
    const body = (await res.json()) as ErrorBody;
    expect(body.ok).toBe(false);
    expect(body.error).toBe('Gemini chat error 500: internal boom');
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it('retries a 429 once, then returns 502 with the redacted upstream detail', async () => {
    const ai = await loadAi();
    const fetchMock = mockFetch(() => httpError(429, `quota exceeded for key ${KEY}`));
    const res = await ai.onRequestPost({ request: postRequest(AGENT_BODY), env: envWithKey() });
    expect(res.status).toBe(502);
    const raw = await res.text();
    expect(raw).not.toContain(KEY);
    const body = JSON.parse(raw) as ErrorBody;
    expect(body.error).toBe('Gemini chat error 429: quota exceeded for key [REDACTED]');
    expect(fetchMock).toHaveBeenCalledTimes(2);
  });

  it('returns 502 when the upstream 200 body is not JSON', async () => {
    const ai = await loadAi();
    const fetchMock = mockFetch(() => new Response('<html>gateway</html>', { status: 200 }));
    const res = await ai.onRequestPost({ request: postRequest(AGENT_BODY), env: envWithKey() });
    expect(res.status).toBe(502);
    expect(((await res.json()) as ErrorBody).error).toBe('Gemini returned non-JSON chat response');
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it('returns 502 when the upstream completion is empty', async () => {
    const ai = await loadAi();
    mockFetch(() => new Response(JSON.stringify({ choices: [] }), { status: 200 }));
    const emptyChoices = await ai.onRequestPost({ request: postRequest(AGENT_BODY), env: envWithKey() });
    expect(emptyChoices.status).toBe(502);
    expect(((await emptyChoices.json()) as ErrorBody).error).toBe('Gemini returned an empty completion');

    mockFetch(() => completion(''));
    const emptyContent = await ai.onRequestPost({ request: postRequest(AGENT_BODY), env: envWithKey() });
    expect(emptyContent.status).toBe(502);
    expect(((await emptyContent.json()) as ErrorBody).error).toBe('Gemini returned an empty completion');
  });
});

// ---------------------------------------------------------------------------
// Malformed model JSON
// ---------------------------------------------------------------------------

describe('malformed model JSON retry', () => {
  it('retries once with a JSON-only follow-up and returns the second parsed object', async () => {
    const ai = await loadAi();
    let n = 0;
    const fetchMock = mockFetch(() => {
      n += 1;
      if (n === 1) return completion('Sure! Here is the result: not json');
      return completion('{"answer":42}');
    });
    const res = await ai.onRequestPost({ request: postRequest(AGENT_BODY), env: envWithKey() });
    expect(res.status).toBe(200);
    expect(((await res.json()) as SuccessBody).data).toEqual({ answer: 42 });
    expect(fetchMock).toHaveBeenCalledTimes(2);

    const second = upstreamCall(fetchMock, 1);
    const msgs = second.payload.messages;
    expect(msgs).toHaveLength(3);
    expect(msgs[0]).toEqual({ role: 'user', content: 'hi' });
    expect(msgs[1]).toEqual({ role: 'assistant', content: 'Sure! Here is the result: not json' });
    expect(msgs[2].role).toBe('user');
    expect(msgs[2].content as string).toContain('Return ONLY a single valid JSON object');
    expect(second.payload.temperature).toBe(0.2);
  });

  it('returns 502 after a second malformed reply', async () => {
    const ai = await loadAi();
    const fetchMock = mockFetch(() => completion('still not json {'));
    const res = await ai.onRequestPost({ request: postRequest(AGENT_BODY), env: envWithKey() });
    expect(res.status).toBe(502);
    expect(((await res.json()) as ErrorBody).error).toBe(
      'Model did not return valid JSON after one retry',
    );
    expect(fetchMock).toHaveBeenCalledTimes(2);
  });
});

// ---------------------------------------------------------------------------
// Key redaction
// ---------------------------------------------------------------------------

describe('key redaction', () => {
  it('redacts the key from upstream error bodies before returning them', async () => {
    const ai = await loadAi();
    const fetchMock = mockFetch(() =>
      httpError(400, `API key not valid: ${KEY}. Please pass a valid key.`),
    );
    const res = await ai.onRequestPost({ request: postRequest(AGENT_BODY), env: envWithKey() });
    expect(res.status).toBe(502);
    const raw = await res.text();
    expect(raw).not.toContain(KEY);
    expect(raw).toContain('[REDACTED]');
    const body = JSON.parse(raw) as ErrorBody;
    expect(body.error).toBe('Gemini chat error 400: API key not valid: [REDACTED]. Please pass a valid key.');
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it('redacts the key from a network error message', async () => {
    const ai = await loadAi();
    const fetchMock = vi.fn(async () => {
      throw new Error(`connect failed while using ${KEY}`);
    });
    vi.stubGlobal('fetch', fetchMock);
    const res = await ai.onRequestPost({ request: postRequest(AGENT_BODY), env: envWithKey() });
    expect(res.status).toBe(502);
    const raw = await res.text();
    expect(raw).not.toContain(KEY);
    const body = JSON.parse(raw) as ErrorBody;
    expect(body.error).toBe('Gemini chat request failed: connect failed while using [REDACTED]');
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });
});

// ---------------------------------------------------------------------------
// Per-IP rate limit
// ---------------------------------------------------------------------------

describe('per-IP rate limit', () => {
  it('allows 30 POSTs per IP per minute and returns 429 on the 31st; other IPs are unaffected', async () => {
    const ai = await loadAi();
    const fetchMock = mockFetch(() => completion('{"ok":true}'));

    // Missing key short-circuits right after the rate-limit check (503, no fetch),
    // so 30 cheap requests still count against the bucket.
    for (let i = 1; i <= 30; i += 1) {
      const res = await ai.onRequestPost({
        request: postRequest(AGENT_BODY, { ip: '198.51.100.7' }),
        env: {},
      });
      expect(res.status, `request ${i}`).toBe(503);
    }

    const limited = await ai.onRequestPost({
      request: postRequest(AGENT_BODY, { ip: '198.51.100.7' }),
      env: {},
    });
    expect(limited.status).toBe(429);
    const limitedBody = (await limited.json()) as ErrorBody;
    expect(limitedBody.ok).toBe(false);
    expect(limitedBody.error).toBe('Rate limit exceeded; try again in a minute');

    // Still limited even when the key is configured.
    const limitedWithKey = await ai.onRequestPost({
      request: postRequest(AGENT_BODY, { ip: '198.51.100.7' }),
      env: envWithKey(),
    });
    expect(limitedWithKey.status).toBe(429);

    // A different IP has its own bucket.
    const otherIp = await ai.onRequestPost({
      request: postRequest(AGENT_BODY, { ip: '198.51.100.8' }),
      env: {},
    });
    expect(otherIp.status).toBe(503);

    // Requests without CF-Connecting-IP share the 'unknown' bucket, not this IP's.
    const noIp = await ai.onRequestPost({
      request: postRequest(AGENT_BODY, { ip: null }),
      env: {},
    });
    expect(noIp.status).toBe(503);

    expect(fetchMock).not.toHaveBeenCalled();
  });
});

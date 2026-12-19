// Optional AI layer — thin, defensive HTTP client. Never throws; never logs keys.

import { getAiConfig, type AiEnvelope, type AiTask } from './types';

/** True only when a browser page has not opted out via window.__PT_AI_DISABLED__. */
export function isAiEnabled(): boolean {
  return getAiConfig().enabled;
}

function now(): number {
  return typeof performance !== 'undefined' ? performance.now() : Date.now();
}

/** Build a canonical failure envelope. `elapsedMs` is filled in by callers. */
export function aiFallback<T>(value: T, error = 'AI unavailable'): AiEnvelope<T> {
  return { ok: false, data: value, error, elapsedMs: 0, fallback: true };
}

/**
 * POST `{ task, input }` to `${endpoint}/ai` for any task name (including the
 * gateway-only `logvision` / `triage` tasks that are intentionally outside the
 * six-task `AiTask` whitelist). Any network/CORS/HTTP/JSON failure (or a
 * disabled/SSR context) resolves to a fallback envelope.
 */
export async function aiRequestTask<T = unknown>(
  task: string,
  input: unknown,
  opts: { timeoutMs?: number; signal?: AbortSignal } = {},
): Promise<AiEnvelope<T>> {
  const started = now();
  const elapsed = (): number => Math.round(now() - started);
  const fail = (message: string): AiEnvelope<T> => {
    const fb = aiFallback<T>(undefined as T, message);
    fb.elapsedMs = elapsed();
    return fb;
  };

  if (typeof window === 'undefined' || !isAiEnabled()) {
    return fail('AI unavailable');
  }

  const cfg = getAiConfig();
  const timeoutMs =
    typeof opts.timeoutMs === 'number' && Number.isFinite(opts.timeoutMs) && opts.timeoutMs > 0
      ? opts.timeoutMs
      : cfg.timeoutMs;

  const controller = new AbortController();
  let timedOut = false;
  const timer = setTimeout(() => {
    timedOut = true;
    controller.abort();
  }, timeoutMs);

  const external = opts.signal;
  const onExternalAbort = (): void => controller.abort();
  if (external) {
    if (external.aborted) controller.abort();
    else external.addEventListener('abort', onExternalAbort, { once: true });
  }

  try {
    const res = await fetch(`${cfg.endpoint}/ai`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ task, input }),
      signal: controller.signal,
    });
    if (!res.ok) throw new Error(`HTTP ${res.status}`);

    const json: unknown = await res.json();
    if (!json || typeof json !== 'object' || Array.isArray(json)) {
      throw new Error('Invalid AI response');
    }
    const r = json as Record<string, unknown>;
    const ok = r.ok === true;
    const envelope: AiEnvelope<T> = {
      ok,
      data: r.data as T | undefined,
      error: typeof r.error === 'string' && r.error ? r.error : ok ? undefined : 'AI request failed',
      model: typeof r.model === 'string' && r.model ? r.model : undefined,
      elapsedMs: elapsed(),
      fallback: false,
    };
    return envelope;
  } catch (err) {
    const detail = err instanceof Error && err.message ? err.message : String(err) || 'unknown error';
    const message = timedOut
      ? `AI request timed out after ${timeoutMs} ms`
      : external?.aborted
        ? 'AI request aborted'
        : detail;
    return fail(message);
  } finally {
    clearTimeout(timer);
    if (external) external.removeEventListener('abort', onExternalAbort);
  }
}

/**
 * POST `{ task, input }` to `${endpoint}/ai` for the six whitelisted tasks.
 * Any network/CORS/HTTP/JSON failure (or a disabled/SSR context) resolves to
 * a fallback envelope.
 */
export async function aiRequest<T = unknown>(
  task: AiTask,
  input: unknown,
  opts: { timeoutMs?: number; signal?: AbortSignal } = {},
): Promise<AiEnvelope<T>> {
  return aiRequestTask<T>(task, input, opts);
}

/** GET `${endpoint}/ai/health` with a short timeout. No-throw, key-safe. */
export function aiHealth(
  timeoutMs = 1200,
): Promise<{ ok: boolean; hasKey: boolean; models?: { text: string; vision: string }; error?: string }> {
  type Health = { ok: boolean; hasKey: boolean; models?: { text: string; vision: string }; error?: string };
  const unavailable = (error: string): Health => ({ ok: false, hasKey: false, error });

  if (typeof window === 'undefined') {
    return Promise.resolve(unavailable('AI unavailable'));
  }

  const cfg = getAiConfig();
  const budget = Number.isFinite(timeoutMs) && timeoutMs > 0 ? timeoutMs : 1200;
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), budget);

  return fetch(`${cfg.endpoint}/ai/health`, { method: 'GET', signal: controller.signal })
    .then(async (res): Promise<Health> => {
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      const json: unknown = await res.json();
      if (!json || typeof json !== 'object' || Array.isArray(json)) {
        throw new Error('Invalid health response');
      }
      const r = json as Record<string, unknown>;
      const hasKey = r.hasKey === true;
      const ok = hasKey && (r.ok === true || typeof r.ok !== 'boolean');
      const m = r.models;
      let models: { text: string; vision: string } | undefined;
      if (m && typeof m === 'object' && !Array.isArray(m)) {
        const rec = m as Record<string, unknown>;
        if (typeof rec.text === 'string' && typeof rec.vision === 'string') {
          models = { text: rec.text, vision: rec.vision };
        }
      }
      const error = typeof r.error === 'string' && r.error ? r.error : ok ? undefined : 'AI health check failed';
      return { ok, hasKey, ...(models ? { models } : {}), ...(error ? { error } : {}) };
    })
    .catch((err: unknown): Health => {
      const detail = err instanceof Error && err.message ? err.message : String(err) || 'unknown error';
      return unavailable(detail);
    })
    .finally(() => clearTimeout(timer));
}

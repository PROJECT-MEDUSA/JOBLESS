// Optional AI layer — endpoint discovery. Never throws; every probe has a
// short timeout so a plain page load is never blocked by a dead gateway.
//
// Resolution order:
//   1. local  — window.__PT_AI_ENDPOINT__ (set by ?ai=1 / ?ai=<url> opt-in).
//               Probed via GET `${endpoint}/ai/health`.
//   2. hosted — same-origin Cloudflare Pages Function, probed via
//               GET '/api/ai/health'. The returned endpoint is '/api' because
//               aiRequestTask POSTs to `${endpoint}/ai` -> '/api/ai'.
//   3. offline — no reachable gateway; the deterministic core carries on.
//
// If an explicit local endpoint is configured but unhealthy, discovery falls
// through to the hosted probe rather than stranding the user offline.

export interface AiDiscoveryResult {
  endpoint: string | null;
  mode: 'hosted' | 'local' | 'offline';
}

const PROBE_TIMEOUT_MS = 1500;
/** Delay before the single retry of a timed-out local probe (main-thread boot block). */
const LOCAL_RETRY_DELAY_MS = 250;

/**
 * Hosted endpoint convention: aiRequestTask POSTs `${endpoint}/ai`, so '/api'
 * yields POST /api/ai and aiHealth GETs /api/ai/health — exactly the routes
 * served by functions/api/ai.ts and functions/api/ai/health.ts.
 */
const HOSTED_ENDPOINT = '/api';

type ProbeResult = 'ok' | 'unhealthy' | 'timeout';

/** GET a health URL; 'ok' only when the gateway reports ok AND a configured key. */
async function probeHealth(url: string): Promise<ProbeResult> {
  const controller = new AbortController();
  let timedOut = false;
  const timer = setTimeout(() => {
    timedOut = true;
    controller.abort();
  }, PROBE_TIMEOUT_MS);
  try {
    const res = await fetch(url, { method: 'GET', signal: controller.signal });
    if (!res.ok) return 'unhealthy';
    const json: unknown = await res.json();
    if (!json || typeof json !== 'object' || Array.isArray(json)) return 'unhealthy';
    const r = json as Record<string, unknown>;
    return r.ok === true && r.hasKey === true ? 'ok' : 'unhealthy';
  } catch {
    // A timeout can fire late while the main thread is busy (e.g. the software
    // WebGL boot block) even though the local gateway answered — the caller
    // retries once after a short delay in that case.
    return timedOut ? 'timeout' : 'unhealthy';
  } finally {
    clearTimeout(timer);
  }
}

function delay(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

/**
 * Probe with one retry when the first attempt timed out. A cold boot can block
 * the main thread for seconds (software WebGL); the abort timer then wins the
 * race against an already-arrived response and would otherwise report
 * "offline" for a healthy local gateway OR hosted proxy. Non-timeout failures
 * (connection refused, bad JSON) are not retried.
 */
async function probeWithRetry(url: string): Promise<boolean> {
  const first = await probeHealth(url);
  if (first === 'ok') return true;
  if (first !== 'timeout') return false;
  await delay(LOCAL_RETRY_DELAY_MS);
  return (await probeHealth(url)) === 'ok';
}

/** Discover the best available AI endpoint. Never throws; never logs keys. */
export async function discoverAiEndpoint(): Promise<AiDiscoveryResult> {
  const offline: AiDiscoveryResult = { endpoint: null, mode: 'offline' };
  if (typeof window === 'undefined') return offline;
  try {
    if (window.__PT_AI_DISABLED__) return offline;

    const raw = window.__PT_AI_ENDPOINT__;
    const local = typeof raw === 'string' && raw.trim() ? raw.trim().replace(/\/+$/, '') : '';
    if (local && (await probeWithRetry(`${local}/ai/health`))) {
      return { endpoint: local, mode: 'local' };
    }

    if (await probeWithRetry('/api/ai/health')) {
      return { endpoint: HOSTED_ENDPOINT, mode: 'hosted' };
    }
    return offline;
  } catch {
    return offline;
  }
}
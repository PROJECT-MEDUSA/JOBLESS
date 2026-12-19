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

/**
 * Hosted endpoint convention: aiRequestTask POSTs `${endpoint}/ai`, so '/api'
 * yields POST /api/ai and aiHealth GETs /api/ai/health — exactly the routes
 * served by functions/api/ai.ts and functions/api/ai/health.ts.
 */
const HOSTED_ENDPOINT = '/api';

/** GET a health URL; true only when the gateway reports ok AND a configured key. */
async function probeHealth(url: string): Promise<boolean> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), PROBE_TIMEOUT_MS);
  try {
    const res = await fetch(url, { method: 'GET', signal: controller.signal });
    if (!res.ok) return false;
    const json: unknown = await res.json();
    if (!json || typeof json !== 'object' || Array.isArray(json)) return false;
    const r = json as Record<string, unknown>;
    return r.ok === true && r.hasKey === true;
  } catch {
    return false;
  } finally {
    clearTimeout(timer);
  }
}

/** Discover the best available AI endpoint. Never throws; never logs keys. */
export async function discoverAiEndpoint(): Promise<AiDiscoveryResult> {
  const offline: AiDiscoveryResult = { endpoint: null, mode: 'offline' };
  if (typeof window === 'undefined') return offline;
  try {
    if (window.__PT_AI_DISABLED__) return offline;

    const raw = window.__PT_AI_ENDPOINT__;
    const local = typeof raw === 'string' && raw.trim() ? raw.trim().replace(/\/+$/, '') : '';
    if (local && (await probeHealth(`${local}/ai/health`))) {
      return { endpoint: local, mode: 'local' };
    }

    if (await probeHealth('/api/ai/health')) {
      return { endpoint: HOSTED_ENDPOINT, mode: 'hosted' };
    }
    return offline;
  } catch {
    return offline;
  }
}
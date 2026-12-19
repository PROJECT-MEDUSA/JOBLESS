// Shared utilities for the Paper Twin LIVE evaluation runners.
// Pure Node ESM. This module never imports application TypeScript and never
// starts a server. Importing it performs no I/O and makes no network calls.
// Offline checks: node scripts/eval-live-shared.mjs --self-test
// No corpus, network calls, logs, or result files are created by self-test.
// Parent suite: npx --no-install vite-node scripts/eval-agent-live.mjs -- --self-test
import assert from 'node:assert/strict';
import { createHash, randomUUID } from 'node:crypto';
import { fileURLToPath } from 'node:url';
import fs from 'node:fs/promises';
import path from 'node:path';

export const GATEWAY_ORIGIN = 'http://127.0.0.1:8787';
export const GATEWAY_HEALTH_PATH = '/ai/health';
export const GATEWAY_TASK_PATH = '/ai';
export const OCR_CLIENT_TIMEOUT_MS = 18_000;
export const AGENT_CLIENT_TIMEOUT_MS = 30_000;
export const AGENT_FINAL_SECTIONS = Object.freeze([
  'claims',
  'hypothesis',
  'alternatives',
  'brief_en',
  'brief_ne',
  'checks',
]);

export class EvalFailure extends Error {
  constructor(code, message, hint = '', details = undefined) {
    super(message);
    this.name = 'EvalFailure';
    this.code = code;
    this.hint = hint;
    this.details = details;
  }
}

export function isRecord(value) {
  return Boolean(value) && typeof value === 'object' && !Array.isArray(value);
}

export function assertEval(condition, code, message, hint = '', details = undefined) {
  if (!condition) throw new EvalFailure(code, message, hint, details);
}

export function sha256(value) {
  return createHash('sha256').update(value).digest('hex');
}

export function median(values) {
  if (!Array.isArray(values) || values.length === 0) return null;
  for (const value of values) {
    assertEval(
      typeof value === 'number' && Number.isFinite(value) && value >= 0,
      'calculation-invalid-latency',
      `Latency values must be finite non-negative numbers; received ${String(value)}.`,
      'Keep every attempt latency, including failed attempts; do not silently filter failures.',
    );
  }
  const sorted = [...values].sort((a, b) => a - b);
  const middle = Math.floor(sorted.length / 2);
  return sorted.length % 2 ? sorted[middle] : (sorted[middle - 1] + sorted[middle]) / 2;
}

export function percent(matched, total) {
  assertEval(
    Number.isSafeInteger(matched) && Number.isSafeInteger(total) && matched >= 0 && total >= 0 && matched <= total,
    'calculation-invalid-count',
    `Cannot calculate a percentage for ${matched}/${total}.`,
    'Use non-negative integer counts with matched <= total.',
  );
  return total === 0 ? null : Math.round((matched / total) * 10_000) / 100;
}

export function parseCliArgs(argv, { booleans = [], strings = [] } = {}) {
  const boolSet = new Set(booleans);
  const stringSet = new Set(strings);
  const out = { _: [] };
  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i];
    if (!arg.startsWith('--')) {
      out._.push(arg);
      continue;
    }
    const eq = arg.indexOf('=');
    const name = arg.slice(2, eq < 0 ? undefined : eq);
    if (boolSet.has(name)) {
      assertEval(eq < 0, 'cli-invalid-option', `--${name} does not take a value.`);
      out[name] = true;
      continue;
    }
    if (stringSet.has(name)) {
      const value = eq >= 0 ? arg.slice(eq + 1) : argv[++i];
      assertEval(
        typeof value === 'string' && value.trim() && !value.startsWith('--'),
        'cli-invalid-option',
        `--${name} requires a non-empty value.`,
        `Use --${name} <value>.`,
      );
      out[name] = value;
      continue;
    }
    throw new EvalFailure('cli-unknown-option', `Unknown option: --${name}`, `Allowed options: ${[...booleans, ...strings].map((x) => `--${x}`).join(', ')}`);
  }
  return out;
}

export async function readJsonFile(filePath, label = 'JSON file') {
  let text;
  try {
    text = await fs.readFile(filePath, 'utf8');
  } catch (error) {
    throw new EvalFailure(
      'file-read-failed',
      `Cannot read ${label}: ${filePath} (${error?.message || String(error)})`,
      `Supply an existing readable path. ${label} was not created or modified by the harness.`,
    );
  }
  try {
    return JSON.parse(text.replace(/^\uFEFF/, ''));
  } catch (error) {
    throw new EvalFailure(
      'json-parse-failed',
      `${label} is not valid JSON: ${filePath} (${error?.message || String(error)})`,
      `Fix the JSON syntax in ${filePath}; the harness does not use JavaScript-object or JSON5 syntax.`,
    );
  }
}

const SECRET_KEY_RE = /(?:^|[-_])(api[-_]?key|authorization|secret|access[-_]?token|refresh[-_]?token)(?:$|[-_])/i;
const SECRET_TEXT_RES = [
  /Bearer\s+[A-Za-z0-9._~+\/-]+=*/gi,
  /\bAIza[0-9A-Za-z_-]{16,}\b/g,
  /\bsk-[A-Za-z0-9_-]{12,}\b/g,
];

/** Redact secrets and huge image payloads before JSON output or terminal errors. */
export function sanitizeForJson(value, seen = new WeakSet()) {
  if (value === undefined) return null;
  if (value === null || typeof value === 'boolean') return value;
  if (typeof value === 'number') return Number.isFinite(value) ? value : String(value);
  if (typeof value === 'bigint') return String(value);
  if (typeof value === 'string') {
    if (/^data:image\//i.test(value)) return '[image data omitted]';
    let out = value;
    for (const re of SECRET_TEXT_RES) out = out.replace(re, '[REDACTED]');
    return out;
  }
  if (typeof value === 'function' || typeof value === 'symbol') return String(value);
  if (value instanceof Error) return failureRecord(value);
  if (ArrayBuffer.isView(value)) return `[binary ${value.byteLength} bytes omitted]`;
  if (value instanceof ArrayBuffer) return `[binary ${value.byteLength} bytes omitted]`;
  if (Array.isArray(value)) return value.map((item) => sanitizeForJson(item, seen));
  if (typeof value === 'object') {
    if (seen.has(value)) return '[circular reference omitted]';
    seen.add(value);
    const out = {};
    for (const [key, item] of Object.entries(value)) {
      if (SECRET_KEY_RE.test(key)) out[key] = '[REDACTED]';
      else out[key] = sanitizeForJson(item, seen);
    }
    seen.delete(value);
    return out;
  }
  return String(value);
}

export function safeErrorMessage(error) {
  const raw = error instanceof Error ? error.message : String(error || 'unknown error');
  return sanitizeForJson(raw).replace(/[\u0000-\u001F\u007F]+/g, ' ').slice(0, 1200);
}

export function failureLabel(errorOrCode) {
  const code = typeof errorOrCode === 'string' ? errorOrCode : errorOrCode?.code || 'unexpected-error';
  if (/timeout/.test(code)) return 'gateway-timeout';
  if (/guard/.test(code)) return 'strict-guard-rejection';
  if (/evidence/.test(code)) return 'evidence-reference-failure';
  if (/model-mismatch/.test(code)) return 'model-mismatch';
  if (/ocr-doc-type|ocr-machines-empty|ocr-response-invalid|ocr-machine-count-mismatch/.test(code)) return 'slip-response-schema-failure';
  if (/gateway-http/.test(code)) return 'gateway-http-status';
  if (/json/.test(code)) return 'json-schema-or-parse-failure';
  if (/corpus|consent|image|ground-truth|slip-text/.test(code)) return 'corpus-contract-failure';
  if (/gateway|offline/.test(code)) return 'gateway-unavailable';
  if (/xlsx|workbook/.test(code)) return 'xlsx-export-failure';
  if (/workflow|fallback|anomaly|cautious|trace|model-call/.test(code)) return 'agent-workflow-failure';
  if (/file-read/.test(code)) return 'missing-or-unreadable-file';
  if (/calculation/.test(code)) return 'calculation-error';
  if (/output|write/.test(code)) return 'safe-output-failure';
  return 'harness-or-unexpected-failure';
}

export function failureRecord(error) {
  const code = typeof error?.code === 'string' ? error.code : 'unexpected-error';
  const out = {
    code,
    label: failureLabel(code),
    message: safeErrorMessage(error),
  };
  if (typeof error?.hint === 'string' && error.hint) out.hint = sanitizeForJson(error.hint);
  if (error?.details !== undefined) out.details = sanitizeForJson(error.details);
  return out;
}

/** Sanitized, nonzero CLI failure reporting. No throw, exit, file or provider access. */
export function reportFatal(error, {
  write = (line) => console.error(line),
  setExitCode = (code) => { process.exitCode = code; },
} = {}) {
  const failure = failureRecord(error);
  setExitCode(1);
  if (!error?.alreadyReported) write(`Evaluation failed: ${JSON.stringify(sanitizeForJson(failure))}`);
  return failure;
}

function gatewayUrl(route) {
  assertEval(
    route === GATEWAY_HEALTH_PATH || route === GATEWAY_TASK_PATH,
    'gateway-route-rejected',
    `Refusing non-gateway route: ${route}`,
    `Only ${GATEWAY_ORIGIN}/ai and /ai/health are allowed.`,
  );
  return new URL(route, GATEWAY_ORIGIN);
}

/**
 * Strict local-gateway HTTP helper: explicit timeout, non-2xx failure, bounded
 * error text and JSON-object parsing. Throws EvalFailure with raw response
 * details; callers decide whether that becomes a failed item or aborts setup.
 */
export async function requestGatewayJson({
  route,
  method = 'GET',
  body = undefined,
  timeoutMs,
  fetchImpl = globalThis.fetch,
}) {
  const url = gatewayUrl(route);
  assertEval(
    Number.isFinite(timeoutMs) && timeoutMs > 0 && timeoutMs <= 120_000,
    'gateway-invalid-timeout',
    `Invalid gateway timeout: ${String(timeoutMs)}.`,
    'Use a fixed timeout between 1 and 120000 ms.',
  );
  assertEval(typeof fetchImpl === 'function', 'gateway-fetch-missing', 'This Node runtime has no fetch implementation.', 'Use Node 22 or newer; do not call a provider directly.');

  const controller = new AbortController();
  let timedOut = false;
  const timer = setTimeout(() => {
    timedOut = true;
    controller.abort();
  }, timeoutMs);
  const started = performance.now();
  let response;
  let onAbort;
  let phase = 'request';
  // This promise also bounds nonstandard/mock responses whose text() ignores
  // the fetch signal. Native fetch additionally aborts its body connection.
  const aborted = new Promise((_resolve, reject) => {
    onAbort = () => reject(new EvalFailure('gateway-timeout', `${method} ${url.pathname} timed out after ${timeoutMs} ms during ${phase}.`, `Check the already-running local gateway at ${GATEWAY_ORIGIN}; this harness will not start it or call a provider directly.`));
    controller.signal.addEventListener('abort', onAbort, { once: true });
  });
  const wallMs = () => Math.max(0, Math.round(performance.now() - started));
  const take = (pending) => Promise.race([pending, aborted]);
  try {
    const init = { method, signal: controller.signal };
    if (body !== undefined) {
      init.headers = { 'Content-Type': 'application/json', Origin: 'http://127.0.0.1:4173' };
      init.body = JSON.stringify(body);
    }
    phase = 'fetch headers';
    response = await take(fetchImpl(url, init));
    phase = 'response body';
    const text = await take(response.text());
    const elapsedMs = wallMs();
    if (!response.ok) {
      throw new EvalFailure(
        'gateway-http-status',
        `${method} ${url.pathname} returned HTTP ${response.status}: ${sanitizeForJson(text).slice(0, 400)}`,
        response.status === 503
          ? 'The local gateway reports no configured provider key. Configure its own environment and restart it; never paste a key into this harness.'
          : 'Inspect the local gateway error and fix its configuration before rerunning; no provider retry is attempted by this client.',
        { http_status: response.status, wall_ms: elapsedMs, raw_body: text },
      );
    }

    let data;
    try {
      data = JSON.parse(text.replace(/^\uFEFF/, ''));
    } catch (error) {
      throw new EvalFailure(
        'gateway-json-parse-failed',
        `${method} ${url.pathname} returned HTTP ${response.status} but invalid JSON: ${safeErrorMessage(error)}`,
        'The gateway must return a JSON object on successful responses; inspect its raw response.',
        { http_status: response.status, wall_ms: elapsedMs, raw_body: text },
      );
    }
    if (!isRecord(data)) {
      throw new EvalFailure(
        'gateway-json-schema-failed',
        `${method} ${url.pathname} returned JSON ${Array.isArray(data) ? 'array' : typeof data}, expected an object.`,
        'Fix the gateway response envelope; the harness does not guess at non-object responses.',
        { http_status: response.status, wall_ms: elapsedMs, raw_body: text },
      );
    }
    return { httpStatus: response.status, wallMs: elapsedMs, envelope: data, rawText: text };
  } catch (error) {
    if (error instanceof EvalFailure) {
      error.details = {
        ...(isRecord(error.details) ? error.details : {}),
        http_status: error.details?.http_status ?? response?.status ?? null,
        wall_ms: typeof error.details?.wall_ms === 'number' ? error.details.wall_ms : wallMs(),
      };
      throw error;
    }
    const code = timedOut ? 'gateway-timeout' : phase === 'response body' ? 'gateway-body-read-failed' : 'gateway-unavailable';
    const message = timedOut
      ? `${method} ${url.pathname} timed out after ${timeoutMs} ms during ${phase}.`
      : `${method} ${url.pathname} failed during ${phase}: ${safeErrorMessage(error)}`;
    const failure = new EvalFailure(
      code,
      message,
      `Check the already-running local gateway at ${GATEWAY_ORIGIN}; this harness will not start it or call a provider directly.`,
      { http_status: response?.status ?? null, wall_ms: wallMs() },
    );
    throw failure;
  } finally {
    clearTimeout(timer);
    controller.signal.removeEventListener('abort', onAbort);
  }
}

export async function checkGatewayHealth(fetchImpl = globalThis.fetch) {
  let response;
  try {
    response = await requestGatewayJson({ route: GATEWAY_HEALTH_PATH, timeoutMs: 3000, fetchImpl });
  } catch (error) {
    if (error instanceof EvalFailure) {
      error.hint = `${error.hint || ''} Health endpoint: ${GATEWAY_ORIGIN}${GATEWAY_HEALTH_PATH}.`.trim();
    }
    throw error;
  }
  const health = response.envelope;
  assertEval(health.ok === true, 'gateway-health-not-ok', 'Local gateway health returned ok != true.', 'Fix the gateway health response before running live evaluations.', { health });
  assertEval(health.hasKey === true, 'gateway-key-missing', 'Local gateway health reports that no provider key is configured.', 'Set the key only in the local gateway process environment, restart that gateway yourself, then rerun. The harness never reads or prints the key.');
  assertEval(isRecord(health.models) && typeof health.models.text === 'string' && health.models.text.trim() && typeof health.models.vision === 'string' && health.models.vision.trim(), 'gateway-health-schema-failed', 'Gateway health is missing non-empty models.text/models.vision.', 'Use the repository local gateway so the fixed text and vision model IDs are explicit.', { health });
  return {
    provider: typeof health.provider === 'string' ? health.provider : 'unknown',
    models: { text: health.models.text.trim(), vision: health.models.vision.trim() },
    health_http_status: response.httpStatus,
    health_wall_ms: response.wallMs,
  };
}

export async function postGatewayTask(task, input, model, timeoutMs, fetchImpl = globalThis.fetch) {
  assertEval(task === 'shiftloss' || task === 'agent', 'gateway-task-rejected', `Unsupported evaluation task: ${task}`, 'Only shiftloss and agent tasks are used by this harness.');
  assertEval(typeof model === 'string' && model.trim(), 'model-not-fixed', 'A non-empty fixed model is required for every live request.', 'Use the model reported by gateway health or an explicit --model override.');
  const response = await requestGatewayJson({
    route: GATEWAY_TASK_PATH,
    method: 'POST',
    body: { task, input, model: model.trim() },
    timeoutMs,
    fetchImpl,
  });
  assertEval(response.envelope.ok === true, 'gateway-envelope-failed', `Gateway ${task} response has ok != true: ${safeErrorMessage(response.envelope.error || 'unknown gateway error')}`, 'Count this attempt as failed; do not drop it or retry it in the evaluation client.', { raw_envelope: response.envelope });
  assertEval(response.envelope.model === model.trim(), 'model-mismatch', `Gateway ${task} response model ${String(response.envelope.model)} does not match fixed model ${model.trim()}.`, 'Run one gateway configuration per benchmark; do not mix models within a run.', { expected_model: model.trim(), raw_envelope: response.envelope });
  return response;
}

export function resolveEvalPath(root, ...segments) {
  const base = path.resolve(root, 'out', 'eval');
  const candidate = path.resolve(base, ...segments);
  assertEval(candidate === base || candidate.startsWith(base + path.sep), 'output-path-rejected', `Refusing output outside ${base}: ${candidate}`, 'All raw results and workbooks must stay under out/eval/.');
  return candidate;
}

export function relativePosix(root, target) {
  return path.relative(root, target).split(path.sep).join('/');
}

export async function createEvalRunDirectory(root, suite, now = new Date()) {
  assertEval(suite === 'ocr' || suite === 'agent', 'output-invalid-suite', `Unknown evaluation output suite: ${suite}`);
  assertEval(now instanceof Date && Number.isFinite(now.getTime()), 'output-invalid-date', 'A valid run date is required.');
  const stamp = now.toISOString().replace(/\.\d{3}Z$/, 'Z').replace(/:/g, '-');
  await fs.mkdir(resolveEvalPath(root), { recursive: true });
  for (let suffix = 0; suffix < 100; suffix += 1) {
    const name = `${suite}-${stamp}${suffix ? `-${suffix}` : ''}`;
    const directory = resolveEvalPath(root, name);
    try {
      await fs.mkdir(directory, { recursive: false });
      return { directory, stamp: name, relative: relativePosix(root, directory) };
    } catch (error) {
      if (error?.code !== 'EEXIST') {
        throw new EvalFailure('output-create-failed', `Cannot create timestamped eval directory ${directory}: ${safeErrorMessage(error)}`, 'Check write permissions under out/eval/. No other output location is permitted.');
      }
    }
  }
  throw new EvalFailure('output-create-failed', 'Could not allocate a unique timestamped eval directory.', 'Remove or rename stale out/eval/ run directories and retry.');
}

export async function writeEvalJson(root, filePath, value) {
  const safePath = resolveEvalPath(root, path.relative(resolveEvalPath(root), filePath));
  assertEval(path.extname(safePath).toLowerCase() === '.json', 'output-path-rejected', `JSON output must end in .json: ${safePath}`);
  await fs.mkdir(path.dirname(safePath), { recursive: true });
  const temporary = `${safePath}.${process.pid}.${randomUUID()}.tmp`;
  try {
    await fs.writeFile(temporary, `${JSON.stringify(sanitizeForJson(value), null, 2)}\n`, { encoding: 'utf8', flag: 'wx' });
    await fs.rename(temporary, safePath);
  } catch (error) {
    await fs.rm(temporary, { force: true }).catch(() => {});
    throw new EvalFailure('output-write-failed', `Cannot write JSON result ${safePath}: ${safeErrorMessage(error)}`, 'Check free space and write permissions under out/eval/.');
  }
}

export async function writeEvalBytes(root, filePath, bytes, extension = '.xlsx') {
  const safePath = resolveEvalPath(root, path.relative(resolveEvalPath(root), filePath));
  assertEval(path.extname(safePath).toLowerCase() === extension, 'output-path-rejected', `Binary artifact must end in ${extension}: ${safePath}`);
  assertEval(ArrayBuffer.isView(bytes) && bytes.byteLength > 0, 'output-empty-artifact', `Refusing to write an empty artifact: ${safePath}`);
  await fs.mkdir(path.dirname(safePath), { recursive: true });
  try {
    await fs.writeFile(safePath, bytes, { flag: 'wx' });
  } catch (error) {
    throw new EvalFailure('output-write-failed', `Cannot write artifact ${safePath}: ${safeErrorMessage(error)}`, 'Check free space, write permissions and filename collisions under out/eval/.');
  }
}

export function parseEvidencePayloadFromMessage(content) {
  assertEval(typeof content === 'string', 'evidence-message-schema', 'Evidence message content must be a string.');
  const match = content.match(/^Evidence \(JSON\):\n([\s\S]*?)\n\nReturn ONLY/);
  assertEval(match, 'evidence-message-schema', 'Evidence JSON envelope was not found in the agent user message.', 'Expected the exact runInvestigation "Evidence (JSON): ... Return ONLY" envelope.');
  let payload;
  try {
    payload = JSON.parse(match[1]);
  } catch (error) {
    throw new EvalFailure('evidence-json-parse-failed', `Evidence JSON could not be parsed: ${safeErrorMessage(error)}`);
  }
  assertEval(isRecord(payload) && Array.isArray(payload.evidence_ids) && payload.evidence_ids.length > 0 && payload.evidence_ids.every((id) => typeof id === 'string' && id.trim()), 'evidence-message-schema', 'Evidence payload must contain non-empty string evidence_ids.', 'Do not invent a fallback evidence ID; inspect the deterministic evidence payload.');
  return payload;
}

function addGroundedNumber(out, value) {
  if (!Number.isFinite(value)) return;
  const rounded = Math.round(value * 100) / 100;
  out.add(String(Object.is(rounded, -0) ? 0 : rounded));
}

function collectNumbers(value, out) {
  if (typeof value === 'number') {
    addGroundedNumber(out, value);
  } else if (typeof value === 'string') {
    const normalized = value.replace(/[०-९]/g, (digit) => String('०१२३४५६७८९'.indexOf(digit)));
    for (const token of normalized.match(/\d[\d,]*(?:\.\d+)?/g) || []) {
      addGroundedNumber(out, Number(token.replace(/,/g, '')));
    }
  } else if (Array.isArray(value)) {
    for (const item of value) collectNumbers(item, out);
  } else if (isRecord(value)) {
    for (const item of Object.values(value)) collectNumbers(item, out);
  }
}

/** Test-side mirror of the agent's evidence-number collector, including Devanagari digits. */
export function numbersFromEvidence(evidence) {
  const out = new Set();
  if (Array.isArray(evidence)) {
    for (const item of evidence) {
      if (isRecord(item)) collectNumbers(item.data, out);
    }
  }
  return [...out];
}

export function allAgentItems(final) {
  if (!isRecord(final)) return [];
  return AGENT_FINAL_SECTIONS.flatMap((section) => (Array.isArray(final[section]) ? final[section] : []));
}

/** Structural evidence-reference check, separate from the application's strict final guard. */
export function evidenceReferenceFailures(result) {
  const failures = [];
  if (!isRecord(result) || !Array.isArray(result.evidence)) return ['result.evidence must be an array'];
  const ids = new Set();
  for (const item of result.evidence) {
    if (!isRecord(item) || typeof item.id !== 'string' || !item.id.trim()) failures.push('evidence contains an item without a non-empty string id');
    else if (ids.has(item.id)) failures.push(`duplicate evidence id: ${item.id}`);
    else ids.add(item.id);
  }
  if (!Array.isArray(result.trace)) failures.push('result.trace must be an array');
  else {
    for (const [traceIndex, trace] of result.trace.entries()) {
      if (!isRecord(trace) || !Array.isArray(trace.evidence_ids)) {
        failures.push(`trace[${traceIndex}].evidence_ids must be an array`);
        continue;
      }
      for (const id of trace.evidence_ids) {
        if (typeof id !== 'string' || !ids.has(id)) failures.push(`trace[${traceIndex}] cites unknown evidence id: ${String(id)}`);
      }
    }
  }
  for (const item of allAgentItems(result.final)) {
    if (!isRecord(item) || !Array.isArray(item.evidence_ids)) {
      failures.push('final contains an item without evidence_ids');
      continue;
    }
    for (const id of item.evidence_ids) {
      if (typeof id !== 'string' || !ids.has(id)) failures.push(`final cites unknown evidence id: ${String(id)}`);
    }
  }
  return failures;
}

export async function runSelfTests(suite, tests) {
  const failures = [];
  for (const test of tests) {
    try {
      await test.run();
      console.log(`PASS ${suite} self-test: ${test.name}`);
    } catch (error) {
      const failure = failureRecord(error);
      failures.push({ name: test.name, failure });
      console.error(`FAIL ${suite} self-test: ${test.name} [${failure.code}] ${failure.message}`);
    }
  }
  console.log(`${suite.toUpperCase()} SELF-TEST RESULT: ${tests.length - failures.length}/${tests.length} passed; no network calls; no result artifacts written.`);
  if (failures.length) {
    const error = new EvalFailure('self-test-failed', `${failures.length} ${suite} self-test(s) failed.`, 'Fix the harness self-test failure before running live evaluations.', failures);
    error.alreadyReported = true;
    throw error;
  }
}

export async function sharedSelfTests() {
  await runSelfTests('shared', [
    { name: 'median, percentages and safe quantities', run: () => {
      assert.equal(median([10, 20, 1000, 30]), 25);
      assert.equal(median([3, 1, 2]), 2);
      assert.equal(median([]), null);
      assert.equal(percent(2, 3), 66.67);
      assert.equal(percent(0, 0), null);
      assert.throws(() => percent(3, 2), (error) => error.code === 'calculation-invalid-count');
    } },
    { name: 'CLI parsing fails unknown options before gateway work', run: () => {
      assert.deepEqual(parseCliArgs(['--self-test'], { booleans: ['self-test'] }), { _: [], 'self-test': true });
      assert.equal(parseCliArgs(['--model', 'fixed'], { strings: ['model'] }).model, 'fixed');
      assert.throws(() => parseCliArgs(['--gemini-key', 'secret']), (error) => error.code === 'cli-unknown-option');
      assert.throws(() => parseCliArgs(['--model'], { strings: ['model'] }), (error) => error.code === 'cli-invalid-option');
    } },
    { name: 'secret and image redaction remains structured', run: () => {
      const clean = sanitizeForJson({ api_key: 'must-not-survive', image: 'data:image/png;base64,AAAA' });
      assert.equal(clean.api_key, '[REDACTED]');
      assert.equal(clean.image, '[image data omitted]');
      assert.equal(sanitizeForJson('Bearer a-token-value'), '[REDACTED]');
    } },
    { name: 'bounded body timing preserves timeout, ordinary error and HTTP status', run: async () => {
      let outerTimer;
      const outerGuard = new Promise((_resolve, reject) => {
        outerTimer = setTimeout(() => reject(new Error('outer guard: requestGatewayJson left the stalled stream unbounded')), 500);
      });
      try {
        let cleanup;
        const stalledBody = (_url, init) => new Response(new ReadableStream({
          start(streamController) {
            streamController.enqueue(new TextEncoder().encode('{"ok":'));
            const abort = () => streamController.error(new Error('mock stream aborted without network'));
            init.signal.addEventListener('abort', abort, { once: true });
            cleanup = () => init.signal.removeEventListener('abort', abort);
          },
          cancel() { cleanup(); },
        }), { status: 200 });
        const error = await Promise.race([
          requestGatewayJson({ route: '/ai/health', timeoutMs: 35, fetchImpl: stalledBody })
            .then(() => { throw new Error('stalled body unexpectedly resolved'); }, (cause) => cause),
          outerGuard,
        ]);
        assert.equal(error.code, 'gateway-timeout');
        assert.equal(error.details.http_status, 200);
        assert.ok(error.details.wall_ms >= 20, JSON.stringify(error.details));
        assert.ok(error.message.includes('response body'));
        const diagnostic = [];
        reportFatal(error, { write: (line) => diagnostic.push(line), setExitCode: () => {} });
        assert.ok(!diagnostic[0].includes('mock stream aborted'));

        const bodyFailure = () => ({ status: 200, ok: true, text: () => Promise.reject(new Error('deliberate body read failure')) });
        await assert.rejects(() => requestGatewayJson({ route: '/ai/health', timeoutMs: 150, fetchImpl: bodyFailure }), (cause) => cause.code === 'gateway-body-read-failed' && cause.details.http_status === 200);
        const delayed = await requestGatewayJson({
          route: '/ai/health', timeoutMs: 150,
          fetchImpl: () => ({ status: 200, ok: true, text: () => new Promise((resolve) => setTimeout(() => resolve('{"ok":true}'), 35)) }),
        });
        assert.ok(delayed.wallMs >= 25, `body time omitted from latency: ${delayed.wallMs}ms`);
        await assert.rejects(() => requestGatewayJson({
          route: '/ai/health', timeoutMs: 150,
          fetchImpl: () => new Response('key missing', { status: 503 }),
        }), (cause) => cause.code === 'gateway-http-status' && cause.details.http_status === 503);
      } finally {
        clearTimeout(outerTimer);
      }
    } },
    { name: 'fatal diagnostics are defined, actionable, nonzero and redacted', run: () => {
      const secret = 'sk-' + 'S'.repeat(40);
      const token = 'Bearer ' + 'T'.repeat(40);
      const messages = [];
      const exitCodes = [];
      const failure = new EvalFailure('mock-fatal-path', `Failure includes ${secret}`, `Configured ${token}; inspect the gateway.`, { api_key: secret });
      const record = reportFatal(failure, { write: (line) => messages.push(line), setExitCode: (code) => exitCodes.push(code) });
      assert.deepEqual(exitCodes, [1]);
      assert.deepEqual(record.details, { api_key: '[REDACTED]' });
      assert.ok(messages[0].includes('Evaluation failed:'));
      assert.ok(messages[0].includes('inspect the gateway'));
      assert.ok(!JSON.stringify({ messages, record }).includes(secret));
      assert.ok(!JSON.stringify({ messages, record }).includes(token));
      reportFatal(Object.assign(failure, { alreadyReported: true }), { write: (line) => messages.push(line), setExitCode: (code) => exitCodes.push(code) });
      assert.equal(messages.length, 1, 'duplicate reported failures should not print twice');
      assert.deepEqual(exitCodes, [1, 1], 'already-reported failures must still fail the command');
    } },
    { name: 'mocked timeout, status and JSON failures are actionable', run: async () => {
      const timeout = () => new Promise((_resolve, reject) => {
        setTimeout(() => reject(new Error('mock abort — no network')), 2);
      });
      await assert.rejects(() => requestGatewayJson({ route: '/ai/health', timeoutMs: 1, fetchImpl: timeout }), (error) => error.code === 'gateway-timeout');
      const http = async () => new Response('unavailable', { status: 503 });
      await assert.rejects(() => requestGatewayJson({ route: '/ai/health', timeoutMs: 100, fetchImpl: http }), (error) => error.code === 'gateway-http-status' && error.details.http_status === 503);
      const badJson = async () => new Response('{no', { status: 200 });
      await assert.rejects(() => requestGatewayJson({ route: '/ai/health', timeoutMs: 100, fetchImpl: badJson }), (error) => error.code === 'gateway-json-parse-failed');
    } },
    { name: 'fixed gateway model cannot silently switch', run: async () => {
      const fetchImpl = async (url, init) => {
        assert.equal(String(url), 'http://127.0.0.1:8787/ai');
        const body = JSON.parse(init.body);
        assert.equal(body.task, 'agent');
        assert.equal(body.model, 'fixed-model');
        return new Response(JSON.stringify({ ok: true, model: 'other-model', data: {} }), { status: 200 });
      };
      await assert.rejects(() => postGatewayTask('agent', { messages: [] }, 'fixed-model', 100, fetchImpl), (error) => error.code === 'model-mismatch');
      await assert.rejects(() => requestGatewayJson({ route: 'https://generativelanguage.googleapis.com', timeoutMs: 100 }), (error) => error.code === 'gateway-route-rejected');
      assert.throws(() => resolveEvalPath(path.parse(ROOT_FOR_TEST).root, '..', 'outside.json'), (error) => error.code === 'output-path-rejected');
    } },
    { name: 'evidence parser is exact and Devanagari numbers remain guarded', run: () => {
      const payload = parseEvidencePayloadFromMessage('Evidence (JSON):\n{"evidence_ids":["E-A"],"numbers":[]}\n\nReturn ONLY strict JSON');
      assert.deepEqual(payload, { evidence_ids: ['E-A'], numbers: [] });
      assert.throws(() => parseEvidencePayloadFromMessage('Evidence (JSON):\n{bad}\n\nReturn ONLY'), (error) => error.code === 'evidence-json-parse-failed');
      assert.throws(() => parseEvidencePayloadFromMessage('no evidence'), (error) => error.code === 'evidence-message-schema');
      assert.ok(numbersFromEvidence([{ data: { detail: '४,२४९.८' } }]).includes('4249.8'));
      assert.equal(evidenceReferenceFailures({ evidence: [], trace: [], final: {} }).length, 0);
      assert.equal(failureLabel('guard-slip-rejected'), 'strict-guard-rejection');
    } },
  ]);
}

const ROOT_FOR_TEST = './self-test-root';
const directCli = process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url);
if (directCli) {
  try {
    const args = parseCliArgs(process.argv.slice(2), { booleans: ['self-test', 'help'] });
    assertEval(args._.length === 0, 'cli-invalid-option', 'Unexpected positional arguments.');
    if (args['self-test']) {
      const originalFetch = globalThis.fetch;
      globalThis.fetch = async () => { throw new Error('OFFLINE SELF-TEST BLOCKED AN UNMOCKED NETWORK CALL'); };
      try {
        await sharedSelfTests();
      } finally {
        globalThis.fetch = originalFetch;
      }
    } else console.log('Use: node scripts/eval-live-shared.mjs --self-test (offline, no artifacts).');
  } catch (error) {
    reportFatal(error);
  }
}


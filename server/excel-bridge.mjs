// excel-bridge.mjs — optional, LOCAL-ONLY bridge between Paper Twin and a real
// desktop Microsoft Excel (Windows + Excel installed).
//
//   npm run excel      ->  http://127.0.0.1:8788
//
// The browser builds the .xlsx in memory and POSTs the bytes here; this bridge
// writes them under out/live/ and drives desktop Excel through COM via
// scripts/excel_bridge.ps1:
//
//   GET  /excel/health   -> { ok, available, excel, live }
//   POST /excel/open     -> opens the workbook VISIBLE in Excel, recalculates,
//                           reads headline cells back, leaves Excel open
//   POST /excel/verify   -> hidden read-only Excel, full recalc, reads the
//                           requested cells back (client compares with JS twin)
//   POST /excel/read     -> reads inputs (Data!T6:T10, rows D:H) from the open
//                           workbook — after the judge edits a cell in Excel
//   POST /excel/close    -> closes that workbook (quits Excel if it was the last)
//
// The deterministic offline core of Paper Twin does not depend on this file.
// Node built-ins only: node:http, node:fs, node:path, node:child_process, node:url.

import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const SERVER_DIR = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(SERVER_DIR, '..');
const PS1 = path.join(ROOT, 'scripts', 'excel_bridge.ps1');
const LIVE_DIR = path.join(ROOT, 'out', 'live');
const VERIFY_DIR = path.join(LIVE_DIR, 'verify');

const env = (key) => process.env[key];
const parsedPort = Number(env('EXCEL_BRIDGE_PORT'));
const PORT = Number.isInteger(parsedPort) && parsedPort > 0 && parsedPort < 65536 ? parsedPort : 8788;

const DEFAULT_ORIGINS = [
  'http://127.0.0.1:4173',
  'http://localhost:4173',
  'http://127.0.0.1:5173',
  'http://localhost:5173',
];
const ALLOWED_ORIGINS = env('EXCEL_ALLOWED_ORIGIN')
  ? String(env('EXCEL_ALLOWED_ORIGIN')).split(',').map((s) => s.trim()).filter(Boolean)
  : DEFAULT_ORIGINS;

const MAX_BODY_BYTES = 3 * 1024 * 1024; // ~3 MB — a workbook is ~40 KB
const MAX_REFS = 400;
const REF_RE = /^[A-Za-z0-9 ]{1,24}![A-Z]{1,3}[0-9]{1,4}(?::[A-Z]{1,3}[0-9]{1,4})?$/;
const FILE_RE = /^[A-Za-z0-9._ -]{1,80}\.xlsx$/i;

const HEADLINE_REFS = [
  'Data!T14',
  'Data!T16',
  'Data!T17',
  'Data!T18',
  'Data!T11',
  'Data!T7',
  'Dashboard!P10',
  'Dashboard!P11',
  'Dashboard!P12',
  'Dashboard!P13',
  'Dashboard!P14',
  'Dashboard!P15',
];

/** @type {{ name: string, file: string, openedAt: string } | null} */
let live = null;
/** @type {{ at: number, excel: string | null } | null} */
let versionCache = null;
let versionPromise = null;
const VERSION_CACHE_FILE = path.join(LIVE_DIR, '.excel-cache.json');
let queue = Promise.resolve();

function enqueue(fn) {
  const run = queue.then(fn, fn);
  queue = run.catch(() => {});
  return run;
}

function isAllowedOrigin(origin) {
  return typeof origin === 'string' && ALLOWED_ORIGINS.includes(origin);
}

function corsHeaders(origin) {
  if (!isAllowedOrigin(origin)) return {};
  return {
    'Access-Control-Allow-Origin': origin,
    Vary: 'Origin',
    'Access-Control-Allow-Methods': 'GET, POST, OPTIONS',
    'Access-Control-Allow-Headers': 'Content-Type',
    'Access-Control-Max-Age': '600',
  };
}

function sendJson(res, status, body, cors) {
  const payload = JSON.stringify(body);
  res.writeHead(status, {
    'Content-Type': 'application/json; charset=utf-8',
    'Cache-Control': 'no-store',
    'Content-Length': Buffer.byteLength(payload),
    ...cors,
  });
  res.end(payload);
}

function readBody(req) {
  return new Promise((resolve, reject) => {
    const chunks = [];
    let size = 0;
    req.on('data', (c) => {
      size += c.length;
      if (size > MAX_BODY_BYTES) {
        reject(Object.assign(new Error('request body too large'), { status: 413 }));
        req.destroy();
        return;
      }
      chunks.push(c);
    });
    req.on('end', () => resolve(Buffer.concat(chunks)));
    req.on('error', reject);
  });
}

async function readJson(req) {
  const raw = await readBody(req);
  if (!raw.length) return {};
  try {
    const v = JSON.parse(raw.toString('utf8'));
    if (!v || typeof v !== 'object' || Array.isArray(v)) throw new Error('not an object');
    return v;
  } catch {
    throw Object.assign(new Error('invalid JSON body'), { status: 400 });
  }
}

function safeFileName(raw) {
  const text = String(raw || '').trim();
  // Reject anything path-like outright — only a plain .xlsx basename is allowed.
  if (!text || text.includes('/') || text.includes('\\') || text.includes('..') || text.includes('\0')) return null;
  if (!FILE_RE.test(text)) return null;
  return text;
}

function validRefs(list) {
  if (!Array.isArray(list)) return null;
  const out = [];
  for (const r of list) {
    if (typeof r !== 'string' || !REF_RE.test(r.trim())) return null;
    out.push(r.trim());
    if (out.length > MAX_REFS) return null;
  }
  return out;
}

/** Run scripts/excel_bridge.ps1 and parse the JSON line it prints. */
function runPs(args, timeoutMs = 150_000) {
  return new Promise((resolve) => {
    if (process.platform !== 'win32') {
      resolve({ ok: false, error: 'The Excel bridge needs Windows with desktop Microsoft Excel installed.' });
      return;
    }
    let stdout = '';
    let stderr = '';
    let settled = false;
    const child = spawn('powershell.exe', ['-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-File', PS1, ...args], {
      cwd: ROOT,
      windowsHide: true,
      stdio: ['ignore', 'pipe', 'pipe'],
    });
    const timer = setTimeout(() => {
      if (settled) return;
      settled = true;
      try {
        child.kill();
      } catch {
        /* ignore */
      }
      resolve({ ok: false, error: `Excel did not respond within ${Math.round(timeoutMs / 1000)} s` });
    }, timeoutMs);
    child.stdout.setEncoding('utf8');
    child.stderr.setEncoding('utf8');
    child.stdout.on('data', (d) => (stdout += d));
    child.stderr.on('data', (d) => (stderr += d));
    child.on('error', (err) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      resolve({ ok: false, error: `could not start PowerShell: ${err.message}` });
    });
    child.on('close', (code) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      const lines = stdout.split(/\r?\n/).map((l) => l.trim()).filter(Boolean);
      for (let i = lines.length - 1; i >= 0; i--) {
        if (!lines[i].startsWith('{')) continue;
        try {
          resolve(JSON.parse(lines[i]));
          return;
        } catch {
          /* keep looking */
        }
      }
      const detail = (stderr || stdout || '').trim().split(/\r?\n/).slice(-3).join(' | ');
      resolve({ ok: false, error: detail || `PowerShell exited with code ${code}` });
    });
  });
}

async function excelVersion(force = false) {
  const now = Date.now();
  if (!force && versionCache && now - versionCache.at < 5 * 60_000) return versionCache.excel;
  if (!force && versionPromise) return versionPromise;
  if (!force && !versionCache) {
    // Persisted across bridge restarts (the registry probe is fast, but this
    // keeps the very first /excel/health instant too).
    try {
      const saved = JSON.parse(fs.readFileSync(VERSION_CACHE_FILE, 'utf8'));
      if (saved && typeof saved.excel === 'string' && now - Number(saved.at || 0) < 12 * 3600_000) {
        versionCache = { at: now, excel: saved.excel };
        return versionCache.excel;
      }
    } catch {
      /* no cache yet */
    }
  }
  versionPromise = (async () => {
    const res = await runPs(['-Action', 'version'], 30_000);
    const excel = res && res.ok && res.excel ? String(res.excel) : null;
    versionCache = { at: Date.now(), excel };
    if (excel) {
      try {
        fs.mkdirSync(LIVE_DIR, { recursive: true });
        fs.writeFileSync(VERSION_CACHE_FILE, JSON.stringify({ at: versionCache.at, excel }));
      } catch {
        /* best-effort cache */
      }
    }
    return excel;
  })();
  try {
    return await versionPromise;
  } finally {
    versionPromise = null;
  }
}

function decodeWorkbook(body) {
  if (typeof body.dataBase64 !== 'string' || !body.dataBase64) return null;
  const buf = Buffer.from(body.dataBase64, 'base64');
  if (buf.length < 1000 || buf.length > 2 * 1024 * 1024) return null;
  // ZIP local-file header "PK\x03\x04"
  if (!(buf[0] === 0x50 && buf[1] === 0x4b && buf[2] === 0x03 && buf[3] === 0x04)) return null;
  return buf;
}

function liveFileFor(name) {
  return path.join(LIVE_DIR, name);
}

const server = http.createServer(async (req, res) => {
  const cors = corsHeaders(req.headers.origin);
  let requestUrl;
  try {
    requestUrl = new URL(req.url || '/', `http://127.0.0.1:${PORT}`);
  } catch {
    sendJson(res, 400, { ok: false, error: 'bad request URL' }, cors);
    return;
  }
  if (req.method === 'OPTIONS') {
    res.writeHead(204, cors);
    res.end();
    return;
  }
  const p = requestUrl.pathname;

  try {
    if (req.method === 'GET' && p === '/excel/health') {
      const excel = await excelVersion();
      sendJson(
        res,
        200,
        {
          ok: true,
          service: 'paper-twin-excel',
          platform: process.platform,
          available: Boolean(excel),
          excel,
          live,
        },
        cors,
      );
      return;
    }

    if (req.method === 'POST' && p === '/excel/open') {
      const body = await readJson(req);
      const name = safeFileName(body.fileName);
      const bytes = decodeWorkbook(body);
      if (!name) {
        sendJson(res, 400, { ok: false, error: 'fileName must be a plain .xlsx name' }, cors);
        return;
      }
      if (!bytes) {
        sendJson(res, 400, { ok: false, error: 'dataBase64 is not a valid .xlsx payload' }, cors);
        return;
      }
      const refs = validRefs(body.refs) ?? HEADLINE_REFS;
      fs.mkdirSync(LIVE_DIR, { recursive: true });
      const file = liveFileFor(name);
      fs.writeFileSync(file, bytes);
      const result = await enqueue(() => runPs(['-Action', 'open', '-File', file, '-Refs', refs.join(',')]));
      if (result && result.ok) {
        live = { name, file, openedAt: new Date().toISOString() };
        console.log(`[excel-bridge] opened ${name} in Excel ${result.excel} (${bytes.length} bytes)`);
      } else {
        console.warn(`[excel-bridge] open failed: ${result && result.error}`);
      }
      sendJson(res, 200, { ...result, fileName: name }, cors);
      return;
    }

    if (req.method === 'POST' && p === '/excel/verify') {
      const body = await readJson(req);
      const name = safeFileName(body.fileName);
      const bytes = decodeWorkbook(body);
      const refs = validRefs(body.refs);
      if (!name) {
        sendJson(res, 400, { ok: false, error: 'fileName must be a plain .xlsx name' }, cors);
        return;
      }
      if (!bytes) {
        sendJson(res, 400, { ok: false, error: 'dataBase64 is not a valid .xlsx payload' }, cors);
        return;
      }
      if (!refs || !refs.length) {
        sendJson(res, 400, { ok: false, error: 'refs must be 1–400 valid Sheet!A1 references' }, cors);
        return;
      }
      // When this exact workbook is already open in desktop Excel (Open in Excel),
      // verify THAT workbook in place — no second Excel instance, nothing closed.
      if (live && live.name === name && body.useLive !== false) {
        const liveRes = await enqueue(() => runPs(['-Action', 'verify', '-File', live.file, '-Refs', refs.join(','), '-Attach']));
        if (liveRes && liveRes.ok) {
          console.log(`[excel-bridge] verify ${name}: ${refs.length} refs in the OPEN workbook (Excel ${liveRes.excel})`);
          sendJson(res, 200, { ...liveRes, fileName: name, live: true }, cors);
          return;
        }
        console.warn(`[excel-bridge] live verify unavailable (${liveRes && liveRes.error}); using a hidden Excel instance`);
      }
      fs.mkdirSync(VERIFY_DIR, { recursive: true });
      const file = path.join(VERIFY_DIR, name);
      fs.writeFileSync(file, bytes);
      const result = await enqueue(() => runPs(['-Action', 'verify', '-File', file, '-Refs', refs.join(',')]));
      console.log(`[excel-bridge] verify ${name}: ${result && result.ok ? `${refs.length} refs in Excel ${result.excel}` : `failed — ${result && result.error}`}`);
      sendJson(res, 200, { ...result, fileName: name, live: false }, cors);
      return;
    }

    if (req.method === 'POST' && p === '/excel/read') {
      const body = await readJson(req);
      let file = live ? live.file : '';
      if (body.fileName) {
        const name = safeFileName(body.fileName);
        if (!name) {
          sendJson(res, 400, { ok: false, error: 'fileName must be a plain .xlsx name' }, cors);
          return;
        }
        file = liveFileFor(name);
      }
      if (!file) {
        sendJson(res, 409, { ok: false, error: 'no workbook is open — press Open in Excel first' }, cors);
        return;
      }
      const result = await enqueue(() => runPs(['-Action', 'read', '-File', file]));
      sendJson(res, 200, result, cors);
      return;
    }

    if (req.method === 'POST' && p === '/excel/close') {
      const body = await readJson(req);
      const file = live ? live.file : body.fileName ? liveFileFor(safeFileName(body.fileName) || '') : '';
      if (!file) {
        sendJson(res, 200, { ok: true, closed: false, note: 'nothing to close' }, cors);
        return;
      }
      const result = await enqueue(() => runPs(['-Action', 'close', '-File', file]));
      if (result && result.ok) live = null;
      console.log(`[excel-bridge] close ${path.basename(file)}: ${result && result.ok ? 'ok' : result && result.error}`);
      sendJson(res, 200, result, cors);
      return;
    }

    sendJson(res, 404, { ok: false, error: 'not found' }, cors);
  } catch (err) {
    const status = err && err.status ? err.status : 500;
    const message = err instanceof Error ? err.message : String(err);
    console.warn(`[excel-bridge] ${req.method} ${p} failed: ${message}`);
    sendJson(res, status, { ok: false, error: message }, cors);
  }
});

server.listen(PORT, '127.0.0.1', () => {
  console.log(`[excel-bridge] listening on http://127.0.0.1:${PORT}`);
  console.log(`[excel-bridge] allowed origins: ${ALLOWED_ORIGINS.join(', ')}`);
  console.log(`[excel-bridge] workbook files: ${LIVE_DIR}`);
  if (process.platform !== 'win32') {
    console.warn('[excel-bridge] not Windows — /excel/health will report available:false');
  }
});

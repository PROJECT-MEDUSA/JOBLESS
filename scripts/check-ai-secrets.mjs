#!/usr/bin/env node
// check-ai-secrets.mjs — zero-dependency, deterministic local secret scan.
// Usage: node scripts/check-ai-secrets.mjs
// Exit 0 = clean, 1 = one or more findings. Never echoes a secret value.

import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const MAX_BYTES = 2 * 1024 * 1024; // per-file cap
const SELF = 'scripts/check-ai-secrets.mjs';

const SKIP_DIRS = new Set(['node_modules', 'dist', '.git', '.venv', 'out']);
const SKIP_EXT = new Set([
  '.png', '.jpg', '.jpeg', '.gif', '.bmp', '.ico', '.webp', '.avif', '.svgz',
  '.pdf', '.woff', '.woff2', '.ttf', '.otf', '.eot',
  '.mp3', '.wav', '.ogg', '.mp4', '.webm', '.mov',
  '.zip', '.gz', '.tgz', '.bz2', '.7z', '.rar', '.tar',
  '.xlsx', '.xls', '.xlsm', '.docx', '.doc', '.pptx', '.ppt',
  '.bin', '.exe', '.dll', '.so', '.dylib', '.node', '.wasm',
  '.class', '.jar', '.pyc', '.pyo', '.db', '.sqlite', '.sqlite3',
]);

// OpenAI key shape: sk-<16+ alnum>, optionally sk-proj- / sk-svcacct- prefixed.
const KEY_RE = /sk-(?:proj-|svcacct-)?[A-Za-z0-9]{16,}/g;
const BEARER_RE = /\bBearer\s+sk-[A-Za-z0-9-]{8,}/gi;
const ASSIGN_RE = /\bOPENAI_API_KEY\s*[:=]\s*["'`]?([^\s"'`\r\n,;}]+)/g;
const ALLOW_RE = /(?:\/\/|#)\s*ai-secret-scan:\s*allow/i;

function isPlaceholder(raw) {
  const v = String(raw || '').trim().replace(/^["'`]|["'`]$/g, '').toLowerCase();
  if (!v || v.length < 16) return true; // real keys are long
  return /replace[_-]?me|replaceme|your[_-]|<|\.\.\.|example|placeholder|change[_-]?me|changeme|dummy|fake|xxx|todo/.test(v);
}

function walk(dir, out) {
  let entries;
  try {
    entries = fs.readdirSync(dir, { withFileTypes: true });
  } catch {
    return; // unreadable directory: skip, stay deterministic
  }
  entries.sort((a, b) => (a.name < b.name ? -1 : a.name > b.name ? 1 : 0));
  for (const e of entries) {
    const abs = path.join(dir, e.name);
    const rel = path.relative(ROOT, abs).split(path.sep).join('/');
    if (e.isSymbolicLink()) continue; // avoid cycles / escapes
    if (e.isDirectory()) {
      if (!SKIP_DIRS.has(e.name)) walk(abs, out);
      continue;
    }
    if (!e.isFile() || rel === SELF) continue;
    if (SKIP_EXT.has(path.extname(e.name).toLowerCase())) continue;
    let stat;
    try {
      stat = fs.statSync(abs);
    } catch {
      continue;
    }
    if (!stat.isFile() || stat.size > MAX_BYTES) continue;
    out.push({ abs, rel });
  }
}

function main() {
  let rootStat;
  try {
    rootStat = fs.statSync(ROOT);
  } catch {
    console.log('AI SECRET SCAN: FAIL');
    process.exit(1);
  }
  if (!rootStat.isDirectory()) {
    console.log('AI SECRET SCAN: FAIL');
    process.exit(1);
  }

  const files = [];
  walk(ROOT, files);
  const findings = [];
  const add = (rel, line, rule, detail) => findings.push({ rel, line, rule, detail });

  for (const { abs, rel } of files) {
    const base = path.basename(rel);
    const isExample = base.endsWith('.example');
    const isEnvFile = base === '.env' || /^\.env\.[^/]+$/.test(base);
    const isDocMd = rel.startsWith('docs/') && /\.(md|mdx)$/i.test(base);

    // Rule 4: any .env file that is not a *.example template.
    if (isEnvFile && !isExample) {
      add(rel, 1, 'env-file', 'a .env file other than *.example is present; commit only *.example templates');
    }

    let buf;
    try {
      buf = fs.readFileSync(abs);
    } catch {
      continue;
    }
    if (buf.includes(0)) continue; // binary content, skip regardless of extension
    const lines = buf.toString('utf8').split(/\r?\n/);

    for (let i = 0; i < lines.length; i++) {
      const line = lines[i];
      if (ALLOW_RE.test(line)) continue; // explicit per-line allowlist
      const no = i + 1;

      // Rule 1: OpenAI key literal. Value is never printed.
      for (const _m of line.matchAll(KEY_RE)) {
        add(rel, no, 'sk-key', 'possible OpenAI key literal (sk-<16+ alnum>, value redacted)');
      }
      // Rule 3: hard-coded Bearer credential.
      for (const _m of line.matchAll(BEARER_RE)) {
        add(rel, no, 'bearer', 'hard-coded Bearer sk-... credential (value redacted)');
      }
      // Rule 2: real value assigned to OPENAI_API_KEY in source/config.
      // Examples and docs prose carry placeholders, not live credentials.
      if (!isExample && !isDocMd) {
        for (const m of line.matchAll(ASSIGN_RE)) {
          if (!isPlaceholder(m[1])) {
            add(rel, no, 'assignment', 'OPENAI_API_KEY assigned a literal value outside an example/template file');
          }
        }
      }
    }
  }

  // Stable order + dedupe (a line can trip more than one rule).
  const seen = new Set();
  const unique = [];
  for (const f of findings) {
    const key = `${f.rel}:${f.line}:${f.rule}`;
    if (seen.has(key)) continue;
    seen.add(key);
    unique.push(f);
  }
  unique.sort((a, b) =>
    a.rel.localeCompare(b.rel) || a.line - b.line || a.rule.localeCompare(b.rule),
  );

  if (!unique.length) {
    console.log('AI SECRET SCAN: PASS');
    return;
  }
  console.log('AI SECRET SCAN: FAIL');
  for (const f of unique) {
    console.log(`  ${f.rel}:${f.line}  ${f.rule}  ${f.detail}`);
  }
  process.exitCode = 1;
}

main();

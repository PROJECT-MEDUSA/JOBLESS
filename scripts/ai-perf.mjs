#!/usr/bin/env node
/**
 * Paper Twin — AI-layer performance budget gate.
 * Zero deps, Node ESM, Windows + POSIX. Reads a completed build; does NOT build.
 *
 *   node scripts/ai-perf.mjs
 *
 * Exits non-zero ONLY on bundle-size budget failures. A static src/ai import in
 * src/main.ts is reported as a WARNING (not a failure) so a small wrapper that
 * ui-integration may legitimately import eagerly does not break the gate.
 */
import { gzipSync } from 'node:zlib';
import { readdirSync, readFileSync } from 'node:fs';
import { join, resolve, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const assetsDir = join(root, 'dist', 'assets');
const indexPath = join(root, 'dist', 'index.html');
const mainTsPath = join(root, 'src', 'main.ts');

// Decimal kB (1000 bytes) — matches docs/PROOF.md (459399 B -> 459.40 kB).
const KB = 1000;

function envLimit(name, fallback) {
  const raw = process.env[name];
  if (raw == null || String(raw).trim() === '') return fallback;
  const n = Number(raw);
  if (!Number.isFinite(n) || n <= 0) {
    console.warn(`WARN: ${name}="${raw}" is not a positive number; using ${fallback} kB.`);
    return fallback;
  }
  return n;
}

const jsLimitKb = envLimit('AI_JS_LIMIT_KB', 180);
// 350 -> 360 kB (18 Dec 2026): the lazy Excel-bridge panel + its panel markup add
// ~0.8 kB gzip to the initial path (the bridge client itself is a lazy chunk).
const totalLimitKb = envLimit('AI_TOTAL_LIMIT_KB', 360);

const warnings = [];

// ---- 1. collect dist/assets/*.js|css and gzip them (level 9) --------------
let assetNames;
try {
  assetNames = readdirSync(assetsDir).filter((f) => /\.(js|css)$/i.test(f)).sort();
} catch (err) {
  console.error(`ERROR: cannot read ${assetsDir} (${err.code || err.message}).`);
  console.error('Run `npm run build` first — dist/ is produced by the build.');
  process.exit(1);
}
if (!assetNames.length) {
  console.error(`ERROR: no *.js / *.css in ${assetsDir}. Run \`npm run build\` first.`);
  process.exit(1);
}

const assets = new Map();
for (const name of assetNames) {
  const raw = readFileSync(join(assetsDir, name));
  assets.set(name, { raw: raw.length, gz: gzipSync(raw, { level: 9 }).length });
}

// ---- 2. work out which assets are on the INITIAL load path ---------------
// dist/index.html references the entry module, its modulepreload chunks and
// the stylesheet. Lazy AI chunks are absent from it and must NOT be counted.
const initialNames = new Set();
try {
  const html = readFileSync(indexPath, 'utf8');
  const refs = html.matchAll(/(?:src|href)\s*=\s*["']\.\/assets\/([^"']+\.(?:js|css))["']/g);
  for (const m of refs) if (assets.has(m[1])) initialNames.add(m[1]);
} catch {
  /* no index.html — fall back to counting every JS/CSS asset below */
}
if (!initialNames.size) {
  for (const name of assetNames) initialNames.add(name);
  warnings.push('dist/index.html had no ./assets/ JS/CSS refs; counted ALL JS+CSS as initial.');
}

const sumGz = (names) => [...names].reduce((n, f) => n + (assets.get(f)?.gz ?? 0), 0);
const isJs = (f) => /\.js$/i.test(f);
const isCss = (f) => /\.css$/i.test(f);

const entryJsNames = assetNames.filter((f) => /^index-.*\.js$/i.test(f));
const initialJsCssNames = [...initialNames].filter((f) => isJs(f) || isCss(f));
const entryGz = sumGz(entryJsNames);
const totalGz = sumGz(initialJsCssNames);

// ---- 3. src/ai static-import probe (WARNING only) ------------------------
const aiImports = [];
try {
  readFileSync(mainTsPath, 'utf8')
    .split(/\r?\n/)
    .forEach((line, i) => {
      // Type-only imports are erased; the tiny client is intentionally static.
      if (/^\s*import\s+type\b/.test(line) || /\.\/ai\/client['"]/.test(line)) return;
      if (/\bfrom\s*['"]\.\/ai\//.test(line) || /^\s*import\s*['"]\.\/ai\//.test(line)) {
        aiImports.push(i + 1);
      }
    });
} catch {
  warnings.push('Could not read src/main.ts; skipped the src/ai static-import probe.');
}
if (aiImports.length) {
  warnings.push(
    `src/ai/* is statically imported by src/main.ts at line(s) ${aiImports.join(', ')}. ` +
    'Heavy paths should use `await import("./ai/...")` so they load on demand and stay out of the initial bundle.',
  );
}

// ---- 4. PASS/FAIL report --------------------------------------------------
const kb = (bytes) => (bytes / KB).toFixed(2) + ' kB';
const pad = (s, n) => (String(s).length >= n ? String(s) : String(s) + ' '.repeat(n - String(s).length));

console.log('Paper Twin — AI performance budget (gzip level 9, decimal kB)');
console.log(`Build: ${join(root, 'dist')}\n`);
const col = Math.max(...assetNames.map((f) => f.length), 20) + 2;
console.log(pad('Asset', col) + pad('raw', 11) + pad('gzip', 11) + 'initial');
console.log('-'.repeat(col + 24));
for (const name of assetNames) {
  const { raw, gz } = assets.get(name);
  console.log(pad(name, col) + pad(kb(raw), 11) + pad(kb(gz), 11) + (initialNames.has(name) ? 'yes' : 'no'));
}
console.log('-'.repeat(col + 24));
console.log(pad('TOTAL initial JS+CSS', col) + pad('', 11) + pad(kb(totalGz), 11) + `limit ${totalLimitKb} kB`);
console.log(pad('  entry index-*.js', col) + pad('', 11) + pad(kb(entryGz), 11) + `limit ${jsLimitKb} kB`);

const checks = [
  { name: 'initial index-*.js gzip', ok: entryGz <= jsLimitKb * KB,
    detail: `${kb(entryGz)} <= ${jsLimitKb} kB` },
  { name: 'total initial JS+CSS gzip', ok: totalGz <= totalLimitKb * KB,
    detail: `${kb(totalGz)} <= ${totalLimitKb} kB` },
  { name: 'src/ai static import in main.ts', ok: true, warn: aiImports.length > 0,
    detail: aiImports.length ? 'found (warning only)' : 'none found' },
];

console.log('\n============ BUDGET CHECKS ============');
const labelW = Math.max(...checks.map((c) => c.name.length)) + 2;
for (const c of checks) {
  const status = c.warn ? 'WARN' : c.ok ? 'PASS' : 'FAIL';
  console.log(`${status}  ${pad(c.name, labelW)}${c.detail}`);
}
console.log('======================================');
for (const w of warnings) console.log(`WARN: ${w}`);

const failed = checks.filter((c) => !c.ok);
if (failed.length) {
  console.log(`RESULT: FAIL — over budget: ${failed.map((c) => c.name).join(', ')}.`);
  process.exit(1);
}
console.log('RESULT: PASS — initial bundle within budget.');
process.exit(0);

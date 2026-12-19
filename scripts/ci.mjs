#!/usr/bin/env node
/**
 * Paper Twin — one-command release gate (dependency-free, Windows + POSIX).
 *
 * Runs sequentially with inherited stdio:
 *   1. npx tsc --noEmit   (strict typecheck)
 *   2. npx vitest run     (unit / golden / parity tests)
 *   3. npm run build      (tsc + vite production build)
 *
 * Prints a PASS/FAIL summary table and exits non-zero if any step fails.
 * Every step runs even if an earlier one fails, so one invocation shows the full picture.
 */
import { spawnSync } from 'node:child_process';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const isWindows = process.platform === 'win32';
const npx = isWindows ? 'npx.cmd' : 'npx';
const npm = isWindows ? 'npm.cmd' : 'npm';

const steps = [
  { name: 'typecheck', label: 'tsc --noEmit', cmd: npx, args: ['tsc', '--noEmit'] },
  { name: 'tests', label: 'vitest run', cmd: npx, args: ['vitest', 'run'] },
  { name: 'build', label: 'npm run build', cmd: npm, args: ['run', 'build'] },
];

function runStep(step) {
  const started = Date.now();
  console.log(`\n=== ${step.label} ===`);
  const result = spawnSync(step.cmd, step.args, {
    cwd: root,
    stdio: 'inherit',
    // Windows needs a shell to resolve .cmd shims (npx.cmd / npm.cmd).
    shell: isWindows,
    env: process.env,
  });
  const seconds = (Date.now() - started) / 1000;
  if (result.error) {
    console.error(`spawn error: ${result.error.message}`);
    return { ...step, ok: false, seconds, detail: result.error.message };
  }
  if (result.signal) {
    return { ...step, ok: false, seconds, detail: `killed by ${result.signal}` };
  }
  const ok = result.status === 0;
  return { ...step, ok, seconds, detail: ok ? '' : `exit code ${result.status}` };
}

function pad(text, width) {
  const s = String(text);
  return s.length >= width ? s : s + ' '.repeat(width - s.length);
}

console.log('Paper Twin CI gate: typecheck -> tests -> build');
const results = [];
for (const step of steps) results.push(runStep(step));

const labelWidth = Math.max(...results.map((r) => r.label.length)) + 2;
console.log('\n================ CI SUMMARY ================');
for (const r of results) {
  const status = r.ok ? 'PASS' : 'FAIL';
  const time = `${r.seconds.toFixed(1)}s`;
  console.log(`${status}  ${pad(r.label, labelWidth)}${pad(time, 9)}${r.detail}`);
}
console.log('============================================');

const failed = results.filter((r) => !r.ok);
if (failed.length > 0) {
  console.log(`RESULT: FAIL — ${failed.length}/${results.length} step(s) failed: ${failed.map((f) => f.name).join(', ')}`);
  process.exit(1);
}
console.log(`RESULT: PASS — ${results.length}/${results.length} steps green`);
process.exit(0);

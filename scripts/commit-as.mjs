#!/usr/bin/env node
/**
 * commit-as.mjs — per-commit identity wrapper for the shared JOBLESS laptop.
 *
 * Rule: never use global `git config`, never plain `git commit`. Every commit
 * carries the rostered member's identity explicitly on the command line:
 *
 *   git -c user.name="<Full Name>" \
 *       -c user.email="<ID>+<handle>@users.noreply.github.com" commit -m "..."
 *
 * Usage:
 *   node scripts/commit-as.mjs --who              show roster + current member
 *   node scripts/commit-as.mjs --log              git shortlog -sne HEAD
 *   node scripts/commit-as.mjs <member> -m "msg"  commit as <member>
 *   node scripts/commit-as.mjs <member> -am "msg" (extra git commit args pass through)
 *
 * Roster (names, GitHub noreply emails, WakaTime keys) lives OUTSIDE the repo:
 *   %USERPROFILE%/.paper-twin-team.json
 * Only GitHub noreply emails (digits+handle@users.noreply.github.com) are accepted.
 */
import { readFileSync, existsSync } from 'node:fs';
import { homedir } from 'node:os';
import { join } from 'node:path';
import { spawnSync } from 'node:child_process';

const NOREPLY_RE = /^\d+\+[A-Za-z0-9-]+@users\.noreply\.github\.com$/;
const teamFile = join(homedir(), '.paper-twin-team.json');
const curFile = join(homedir(), '.paper-twin-current.json');

function fail(msg) {
  console.error(`commit-as: ${msg}`);
  process.exit(1);
}

function loadTeam() {
  if (!existsSync(teamFile)) fail(`roster not found: ${teamFile}`);
  try {
    return JSON.parse(readFileSync(teamFile, 'utf8'));
  } catch (e) {
    fail(`roster is not valid JSON: ${teamFile} (${e.message})`);
  }
}

function mask(k) {
  if (!k) return '(none)';
  return k.length <= 12 ? '****' : `${k.slice(0, 9)}...${k.slice(-4)}`;
}

function git(args, opts = {}) {
  return spawnSync('git', args, { encoding: 'utf8', ...opts });
}

const argv = process.argv.slice(2);
const first = argv[0];

if (!first || first === '-h' || first === '--help') {
  console.log('usage: node scripts/commit-as.mjs --who | --log | <member> -m "message" [extra git commit args]');
  process.exit(first ? 0 : 1);
}

if (first === '--who') {
  const team = loadTeam();
  console.log(`Team: ${team.team || '(unset)'}   Repo: ${team.repo || '(unset)'}`);
  for (const [id, m] of Object.entries(team.members || {})) {
    console.log(`  ${id.padEnd(4)} ${(m.name || '(name not set)').padEnd(22)} ${(m.email || '(email not set)').padEnd(52)} key=${mask(m.wakatimeKey)}`);
  }
  console.log(`Current: ${team.current || '(unset)'}`);
  if (existsSync(curFile)) {
    try {
      const cur = JSON.parse(readFileSync(curFile, 'utf8'));
      console.log(`Last switched: ${cur.member} (${cur.name || 'name not set'}) at ${cur.switchedAt}`);
    } catch { /* ignore */ }
  }
  process.exit(0);
}

if (first === '--log') {
  const r = git(['shortlog', '-sne', 'HEAD']);
  if (r.status !== 0) fail((r.stderr || 'git shortlog failed').trim());
  process.stdout.write(r.stdout);
  process.exit(0);
}

// --- commit path -----------------------------------------------------------
const member = first;
const rest = argv.slice(1);
const team = loadTeam();
const m = team.members?.[member];
if (!m) fail(`unknown member '${member}'. Known: ${Object.keys(team.members || {}).join(', ') || '(none)'}`);

const name = String(m.name || '').trim();
const email = String(m.email || '').trim();
if (!name) fail(`member '${member}' has no name in ${teamFile}`);
if (!NOREPLY_RE.test(email)) {
  fail(`member '${member}' email '${email || '(empty)'}' is not a GitHub noreply address (ID+handle@users.noreply.github.com)`);
}

const msgIdx = rest.findIndex((a) => a === '-m' || a === '--message' || a === '-am' || a === '--amend' || a === '-F' || a === '--file');
if (msgIdx < 0) fail('missing -m "message" (message is required; no bare commits)');

const inRepo = git(['rev-parse', '--is-inside-work-tree']);
if (inRepo.status !== 0) fail('not inside a git repository — clone the official organiser-created repo first');

// Explicit identity on this command only. Never touch global config.
const args = ['-c', `user.name=${name}`, '-c', `user.email=${email}`, 'commit', ...rest];
const r = spawnSync('git', args, { encoding: 'utf8', stdio: ['inherit', 'pipe', 'pipe'] });
if (r.stdout) process.stdout.write(r.stdout);
if (r.stderr) process.stderr.write(r.stderr);
if (r.status !== 0) process.exit(r.status || 1);

const last = git(['log', '-1', '--format=%h %an <%ae> %s']);
if (last.status === 0) {
  const line = last.stdout.trim();
  console.log(`committed: ${line}`);
  const got = /<([^>]+)>/.exec(line)?.[1] || '';
  if (got.toLowerCase() !== email.toLowerCase()) {
    fail(`author email mismatch: expected ${email}, got ${got}`);
  }
  console.log(`author ok: ${name} <${email}>`);
}

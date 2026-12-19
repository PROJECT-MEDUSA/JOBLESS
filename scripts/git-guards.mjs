#!/usr/bin/env node
/**
 * git-guards.mjs — installs a pre-commit hook in the official repo that blocks
 * any commit whose author email is not a rostered GitHub noreply address
 * (or whose name does not match that roster entry).
 *
 * Usage (after cloning the organiser-created repo):
 *   node scripts/git-guards.mjs --install
 *   node scripts/git-guards.mjs --check          (what the hook runs)
 *
 * Roster: %USERPROFILE%/.paper-twin-team.json (outside the repo).
 */
import { readFileSync, writeFileSync, mkdirSync, existsSync, chmodSync } from 'node:fs';
import { homedir } from 'node:os';
import { join } from 'node:path';
import { spawnSync } from 'node:child_process';

const teamFile = join(homedir(), '.paper-twin-team.json');
const args = process.argv.slice(2);

function gitOut(a) {
  const r = spawnSync('git', a, { encoding: 'utf8' });
  return r.status === 0 ? r.stdout.trim() : '';
}

function check() {
  if (!existsSync(teamFile)) {
    console.error('git-guards: roster missing at ' + teamFile + ' — commit blocked.');
    process.exit(1);
  }
  let team;
  try {
    team = JSON.parse(readFileSync(teamFile, 'utf8'));
  } catch {
    console.error('git-guards: roster is not valid JSON — commit blocked.');
    process.exit(1);
  }
  const ident = gitOut(['var', 'GIT_AUTHOR_IDENT']); // "Name <email> 1700000000 +0545"
  const m = /^(.*?)\s*<([^>]+)>/.exec(ident);
  if (!m) {
    console.error('git-guards: could not read GIT_AUTHOR_IDENT — commit blocked.');
    process.exit(1);
  }
  const gotName = m[1].trim();
  const gotEmail = m[2].trim().toLowerCase();
  const hit = Object.entries(team.members || {}).find(([, v]) => String(v.email || '').toLowerCase() === gotEmail);
  if (!hit) {
    console.error(`git-guards: BLOCKED — author <${gotEmail}> is not a rostered GitHub noreply email.`);
    console.error('Use: node scripts/commit-as.mjs <member> -m "message"');
    process.exit(1);
  }
  const [id, v] = hit;
  if (String(v.name || '').trim().toLowerCase() !== gotName.toLowerCase()) {
    console.error(`git-guards: BLOCKED — author name "${gotName}" does not match roster ${id} ("${v.name}").`);
    console.error('Use: node scripts/commit-as.mjs <member> -m "message"');
    process.exit(1);
  }
  console.log(`git-guards: author ok — ${gotName} <${gotEmail}> (${id})`);
}

if (args.includes('--check')) {
  check();
  process.exit(0);
}

if (args.includes('--install')) {
  const top = gitOut(['rev-parse', '--show-toplevel']);
  if (!top) {
    console.error('git-guards: not inside a git repository — clone the official repo first.');
    process.exit(1);
  }
  const hooksDir = join(top, '.git', 'hooks');
  mkdirSync(hooksDir, { recursive: true });
  const hook = join(hooksDir, 'pre-commit');
  const body = '#!/bin/sh\n# JOBLESS: every commit must use a rostered GitHub noreply identity (see scripts/commit-as.mjs)\nexec node "$(git rev-parse --show-toplevel)/scripts/git-guards.mjs" --check\n';
  writeFileSync(hook, body, { encoding: 'utf8' });
  try { chmodSync(hook, 0o755); } catch { /* Windows */ }
  console.log('installed pre-commit guard: ' + hook);
  process.exit(0);
}

console.log('usage: node scripts/git-guards.mjs --install | --check');

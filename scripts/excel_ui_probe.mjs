// UI integration probe for the Live Excel bridge (optional feature).
// Requires: preview on :4173, `npm run excel` on :8788, desktop Excel.
// Usage: node scripts/excel_ui_probe.mjs
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { chromium } from 'playwright-core';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const outDir = path.join(root, 'out', 'excel-bridge');
fs.mkdirSync(outDir, { recursive: true });
const base = process.argv[2] || 'http://127.0.0.1:4173/';
const chrome = process.env.CHROME_PATH || 'C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe';

let pass = 0;
let fail = 0;
const check = (name, ok, detail = '') => {
  if (ok) pass++;
  else fail++;
  console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}${detail ? ' — ' + detail : ''}`);
};

const browser = await chromium.launch({
  executablePath: chrome,
  headless: true,
  args: ['--enable-unsafe-swiftshader', '--use-angle=swiftshader', '--disable-gpu-sandbox', '--hide-scrollbars'],
});
const page = await browser.newPage({ viewport: { width: 1440, height: 900 } });
page.setDefaultTimeout(120000);
const consoleErrors = [];
page.on('console', (m) => {
  if (m.type() === 'error') consoleErrors.push(m.text());
});
page.on('pageerror', (e) => consoleErrors.push(String(e)));

try {
  await page.goto(base, { waitUntil: 'domcontentloaded' });
  await page.waitForSelector('.asset-row', { state: 'attached' });
  await page.waitForSelector('#hud-worst');
  await page.waitForTimeout(1200);

  // Workbook stage → lazy Excel panel mounts. Probing is opt-in (no console noise
  // when the bridge is off), so press "Check bridge" once like the presenter does.
  await page.click('#steps li[data-step="export"] button');
  await page.waitForSelector('#excel-panel', { state: 'visible' });
  await page.click('#btn-xl-retry');
  await page.waitForFunction(() => /BRIDGE READY/.test(document.querySelector('#xl-status')?.textContent || ''), null, { timeout: 20000 });
  check('panel probes the bridge and shows EXCEL 16.0 · BRIDGE READY', /EXCEL 16\.0/.test(await page.textContent('#xl-status')), await page.textContent('#xl-status'));
  check('Open in Excel button enabled', !(await page.isDisabled('#btn-xl-open')));

  const burnBefore = (await page.textContent('#hud-burn-val'))?.trim() || '';
  console.log('  burn before:', burnBefore);

  // Open in real Excel.
  await page.click('#btn-xl-open');
  await page.waitForFunction(() => /Opened in Excel/.test(document.querySelector('#excel-out .recalc-head')?.textContent || ''), null, { timeout: 120000 });
  const openText = await page.textContent('#excel-out .recalc-head');
  const stats = await page.$$eval('#excel-out .xl-stat', (els) => els.map((e) => e.textContent?.replace(/\s+/g, ' ').trim()));
  check('Open in Excel succeeds and reads headline cells back', /Opened in Excel 16\.0/.test(openText || '') && stats.some((s) => /Plant burn.*7,671/.test(s || '')), `${openText} | ${stats.join(' / ')}`);
  await page.screenshot({ path: path.join(outDir, 'ui-01-opened.png') });

  // Verify in Excel (hidden instance, all checked cells).
  await page.click('#btn-xl-verify');
  await page.waitForFunction(() => /JS twin|MISMATCH/.test(document.querySelector('#excel-out .recalc-head')?.textContent || ''), null, { timeout: 180000 });
  const verifyHead = await page.textContent('#excel-out .recalc-head');
  const m = (verifyHead || '').match(/(\d+)\/(\d+) cells agree/);
  check('Verify in Excel: all checked cells agree with the JS twin', /Excel 16\.0 = JS twin/.test(verifyHead || '') && m && m[1] === m[2], verifyHead?.replace(/\s+/g, ' ').trim());
  await page.screenshot({ path: path.join(outDir, 'ui-02-verified.png') });

  // Edit Data!T7 in the OPEN Excel window (as a judge would), then Pull edits.
  const edit = spawnSync(
    'powershell.exe',
    [
      '-NoProfile',
      '-Command',
      "try { $wb=[Runtime.InteropServices.Marshal]::BindToMoniker('" +
        path.join(root, 'out', 'live', 'paper-twin-sunsari-pet-packaging.xlsx') +
        "'); $app=$wb.Application; $wb.Worksheets.Item('Data').Range('T7').Value2=9.5; $app.CalculateFullRebuild(); 'edited' } catch { 'ERR ' + $_.Exception.Message }",
    ],
    { encoding: 'utf8' },
  );
  check('edited Data!T7 = 9.5 in the open Excel workbook', (edit.stdout || '').trim() === 'edited', (edit.stdout || edit.stderr || '').trim());

  await page.click('#btn-xl-pull');
  await page.waitForFunction(() => /Twin re-priced from Excel|No changes to pull|Could not pull/.test(document.querySelector('#excel-out .recalc-head')?.textContent || ''), null, { timeout: 120000 });
  const pullHead = await page.textContent('#excel-out .recalc-head');
  const tariff = await page.inputValue('#p-tariff');
  const burnAfter = (await page.textContent('#hud-burn-val'))?.trim() || '';
  check('Pull edits: twin re-priced from Excel (tariff 9.5, burn 7,671 → 7,230)', /Twin re-priced from Excel/.test(pullHead || '') && tariff === '9.5' && /7,230/.test(burnAfter), `${pullHead?.replace(/\s+/g, ' ').trim()} | tariff=${tariff} | burn=${burnAfter}`);
  await page.screenshot({ path: path.join(outDir, 'ui-03-pulled.png') });

  // Close the Excel file.
  await page.click('#btn-xl-close');
  await page.waitForFunction(
    () => {
      const t = document.querySelector('#xl-status')?.textContent || '';
      return /BRIDGE READY/.test(t) && !/FILE OPEN|WORKING/.test(t);
    },
    null,
    { timeout: 60000 },
  );
  check('Close Excel file: chip returns to BRIDGE READY', /BRIDGE READY/.test(await page.textContent('#xl-status')), await page.textContent('#xl-status'));

  check('no console/page errors', consoleErrors.length === 0, consoleErrors.slice(0, 3).join(' | '));
} catch (err) {
  fail++;
  console.log('FAIL  probe threw —', err instanceof Error ? err.message : String(err));
  try {
    await page.screenshot({ path: path.join(outDir, 'ui-error.png') });
  } catch {
    /* ignore */
  }
} finally {
  await browser.close();
}

console.log(`\n${pass}/${pass + fail} checks passed`);
process.exit(fail ? 1 : 0);

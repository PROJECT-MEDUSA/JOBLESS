import { chromium } from 'playwright-core';
import { mkdirSync } from 'node:fs';
const out = 'out/check';
mkdirSync(out, { recursive: true });
const browser = await chromium.launch({
  executablePath: 'C:/Program Files/Google/Chrome/Application/chrome.exe',
  headless: true,
  args: ['--enable-unsafe-swiftshader', '--use-angle=swiftshader', '--ignore-gpu-blocklist'],
});
const page = await browser.newPage({ viewport: { width: 1520, height: 940 }, deviceScaleFactor: 1 });
const errors = [];
page.on('console', (m) => { if (m.type() === 'error') errors.push('console: ' + m.text()); });
page.on('pageerror', (e) => errors.push('pageerror: ' + e.message));
await page.goto('http://127.0.0.1:4173/', { waitUntil: 'load', timeout: 60000 });
await page.waitForTimeout(6000);
await page.click('#rtabs .rtab[data-rtab="workbook"]');
await page.waitForTimeout(500);
await page.screenshot({ path: `${out}/v3-workbook2.png`, animations: 'disabled' });
const wb = await page.evaluate(() => ({
  formula: document.querySelector('#wb-formula')?.textContent,
  ref: document.querySelector('#wb-ref')?.textContent,
  rows: document.querySelectorAll('#wb-grid tbody tr').length,
  checks: document.querySelectorAll('#checks .check').length,
  checksBox: (() => { const e = document.querySelector('#checks'); return e ? { sh: e.scrollHeight, ch: e.clientHeight } : null; })(),
}));
// click the risk formula cell in row 6
await page.click('#wb-grid td[data-col="I"][data-row="6"]');
await page.waitForTimeout(300);
const formulaI = await page.evaluate(() => ({ ref: document.querySelector('#wb-ref')?.textContent, f: document.querySelector('#wb-formula')?.textContent }));

await page.click('#rtabs .rtab[data-rtab="model"]');
await page.click('#shock-chips .shock[data-shock="heat"]');
await page.waitForTimeout(500);
await page.screenshot({ path: `${out}/v3-model2.png`, animations: 'disabled' });
const shock = await page.evaluate(() => document.querySelector('#shock-readout')?.textContent);
console.log(JSON.stringify({ wb, formulaI, shock, errors }, null, 2));
await browser.close();

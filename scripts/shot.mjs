import { chromium } from 'playwright-core';
import { mkdirSync } from 'node:fs';

const url = process.env.SHOT_URL || 'http://127.0.0.1:4173/';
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
await page.goto(url, { waitUntil: 'load', timeout: 60000 });
await page.waitForTimeout(6500);
await page.screenshot({ path: `${out}/v3-boot.png`, animations: 'disabled' });

// Focus worst machine via list row click.
await page.click('#btn-show-worst').catch(() => {});
await page.waitForTimeout(2600);
await page.screenshot({ path: `${out}/v3-focus.png`, animations: 'disabled' });

// Walk view.
await page.click('#view-seg button[data-view="walk"]').catch(() => {});
await page.waitForTimeout(2200);
await page.screenshot({ path: `${out}/v3-walk.png`, animations: 'disabled' });

// Back to diorama, cold chain preset + workbook tab.
await page.click('#view-seg button[data-view="diorama"]').catch(() => {});
await page.click('#presets .preset[data-preset="cold-chain"]').catch(() => {});
await page.waitForTimeout(3000);
await page.screenshot({ path: `${out}/v3-cold.png`, animations: 'disabled' });

const state = await page.evaluate(() => ({
  title: document.querySelector('#hero-title')?.textContent,
  labels: document.querySelectorAll('.tw-label').length,
  labelsVisible: Array.from(document.querySelectorAll('.tw-label')).filter((e) => e.style.display !== 'none').length,
  heroRect: (() => { const r = document.querySelector('#stage')?.getBoundingClientRect(); return r ? { w: Math.round(r.width), h: Math.round(r.height) } : null; })(),
  scrollW: document.documentElement.scrollWidth,
  innerW: window.innerWidth,
}));
console.log(JSON.stringify({ state, errors }, null, 2));
await browser.close();

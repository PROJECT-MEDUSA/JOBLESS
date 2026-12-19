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
const shot = async (name, wait = 600) => {
  await page.waitForTimeout(wait);
  await page.screenshot({ path: `${out}/${name}.png`, animations: 'disabled' });
};
await shot('v3-boot', 200);
const labels = await page.evaluate(() =>
  Array.from(document.querySelectorAll('.tw-label')).map((e) => ({
    text: e.querySelector('.tl-name')?.textContent,
    show: e.style.display !== 'none',
    t: e.style.transform,
  })),
);

await page.click('#rtabs .rtab[data-rtab="workbook"]');
await shot('v3-workbook');

await page.click('#btn-capture');
await page.waitForTimeout(4200);
await shot('v3-capture', 200);
await page.keyboard.press('Escape');
await page.waitForTimeout(400);

await page.click('#rtabs .rtab[data-rtab="model"]');
await shot('v3-model');

await page.click('#rtabs .rtab[data-rtab="machines"]');
await page.click('#presets .preset[data-preset="civic-campus"]');
await shot('v3-campus', 3200);

await page.click('#presets .preset[data-preset="cold-chain"]');
await shot('v3-cold', 3200);

await page.click('#asset-list .asset-row');
await shot('v3-focus', 2400);

await page.click('#view-seg button[data-view="walk"]');
await shot('v3-walk', 2000);

const state = await page.evaluate(() => ({
  title: document.querySelector('#hero-title')?.textContent,
  scrollW: document.documentElement.scrollWidth,
  innerW: window.innerWidth,
}));
console.log(JSON.stringify({ labels, state, errors }, null, 2));
await browser.close();

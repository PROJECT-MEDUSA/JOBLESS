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
await page.waitForTimeout(6000);
const shot = async (name, wait = 600) => {
  await page.waitForTimeout(wait);
  await page.screenshot({ path: `${out}/${name}.png`, animations: 'disabled' });
};
const log = [];
await shot('v4-boot', 200);

// Click a 3D callout and check selection/focus
const beforeSel = await page.locator('#insp-who').textContent();
await page.locator('.tw-label').first().click({ force: true });
await page.waitForTimeout(1200);
const afterSel = await page.locator('#insp-who').textContent();
log.push({ beforeSel, afterSel });

// Story demo
await page.click('#btn-story');
await shot('v4-story-1', 1400);
for (let i = 2; i <= 5; i++) {
  await page.click('#story-next');
  await shot(`v4-story-${i}`, i === 2 ? 2400 : 1500);
}
const storyState = await page.evaluate(() => ({
  title: document.querySelector('#story-title')?.textContent,
  body: document.querySelector('#story-body')?.textContent,
  metrics: Array.from(document.querySelectorAll('#story-metric .sm')).map((n) => n.textContent),
  tab: document.querySelector('.rtab.active')?.textContent,
  wbWidth: document.querySelector('.col-right')?.getBoundingClientRect().width,
  card: document.querySelector('#story-card')?.getBoundingClientRect(),
}));
log.push(storyState);
await shot('v4-story-5', 400);
await page.click('#story-exit');
await page.waitForTimeout(600);

// Apply playbook on worst from machines tab
await page.click('#rtabs .rtab[data-rtab="machines"]');
await page.waitForTimeout(900);
const burnBefore = await page.locator('.worst .w-burn .val').textContent();
await page.click('#btn-fix-worst');
await page.waitForTimeout(900);
const burnAfter = await page.locator('.worst .w-burn .val').textContent();
log.push({ burnBefore, burnAfter });
await shot('v4-fixed', 1600);

// Cold chain with richer scene
await page.click('#presets .preset[data-preset="cold-chain"]');
await page.waitForTimeout(3200);
await shot('v4-cold', 400);
await page.click('#view-seg button[data-view="walk"]');
await shot('v4-walk', 1800);

console.log(JSON.stringify({ log, errors }, null, 2));
await browser.close();

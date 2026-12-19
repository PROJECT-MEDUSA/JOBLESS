// Render the Paper Twin app icon PNGs from public/icons/icon.svg with headless Chrome
// so the raster icons stay pixel-crisp and identical to the vector mark.
// Usage: node scripts/render_icons.mjs
import { chromium } from 'playwright-core';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const root = path.resolve(__dirname, '..');
const svgPath = path.join(root, 'public', 'icons', 'icon.svg');
const svg = fs.readFileSync(svgPath, 'utf8');
const chrome = process.env.CHROME_PATH || 'C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe';

const targets = [
  { file: 'icon-512.png', size: 512 },
  { file: 'icon-192.png', size: 192 },
  { file: 'apple-touch-icon.png', size: 180, dir: path.join(root, 'public', 'icons') },
];

const browser = await chromium.launch({ executablePath: chrome, headless: true });
const page = await browser.newPage();
for (const t of targets) {
  await page.setViewportSize({ width: t.size, height: t.size });
  const html = `<!doctype html><html><body style="margin:0;background:transparent">${svg.replace(
    /<svg /,
    `<svg width="${t.size}" height="${t.size}" `,
  )}</body></html>`;
  await page.setContent(html, { waitUntil: 'load' });
  const out = path.join(t.dir || path.join(root, 'public', 'icons'), t.file);
  await page.screenshot({ path: out, omitBackground: true, clip: { x: 0, y: 0, width: t.size, height: t.size } });
  console.log('wrote', path.relative(root, out), `${t.size}x${t.size}`);
}
await browser.close();

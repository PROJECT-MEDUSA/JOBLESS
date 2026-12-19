// Probe: export the workbook from the browser and confirm the 3D model stills
// are embedded on the Dashboard (media parts + drawing anchors).
// Requires: preview on :4173. Usage: node scripts/excel_3d_probe.mjs
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { chromium } from 'playwright-core';
import JSZip from 'jszip';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const outDir = path.join(root, 'out', 'twin-in-excel');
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
const page = await browser.newPage({ viewport: { width: 1440, height: 900 }, acceptDownloads: true });
page.setDefaultTimeout(180000);
const consoleErrors = [];
page.on('console', (m) => {
  if (m.type() === 'error') consoleErrors.push(m.text());
});
page.on('pageerror', (e) => consoleErrors.push(String(e)));

try {
  await page.goto(base, { waitUntil: 'domcontentloaded' });
  await page.waitForSelector('.asset-row', { state: 'attached' });
  await page.waitForSelector('#hud-worst');
  await page.waitForTimeout(1500);
  await page.click('#steps li[data-step="export"] button');
  await page.waitForSelector('#btn-export-2', { state: 'visible' });

  const t0 = Date.now();
  const [download] = await Promise.all([page.waitForEvent('download', { timeout: 120000 }), page.click('#btn-export-2')]);
  const file = path.join(outDir, 'paper-twin-export.xlsx');
  await download.saveAs(file);
  const ms = Date.now() - t0;
  const bytes = fs.readFileSync(file);
  check('browser export downloads an .xlsx with 3D stills', bytes.length > 60_000, `${download.suggestedFilename()} · ${(bytes.length / 1024).toFixed(1)} KB · ${ms} ms`);

  const zip = await JSZip.loadAsync(bytes);
  const media = Object.keys(zip.files)
    .filter((p) => /^xl\/media\/[^/]+$/.test(p) && !zip.files[p].dir)
    .sort();
  check('media parts embedded (hero + bottleneck + machine strip)', media.length >= 3, media.join(', '));
  for (const p of media) {
    const data = await zip.file(p).async('nodebuffer');
    const ext = p.split('.').pop();
    const saved = path.join(outDir, path.basename(p));
    fs.writeFileSync(saved, data);
    const jpegOk = ext === 'jpg' || ext === 'jpeg' ? data[0] === 0xff && data[1] === 0xd8 : data[0] === 0x89 && data[1] === 0x50;
    check(`media ${path.basename(p)} is a valid image`, jpegOk && data.length > 5_000, `${(data.length / 1024).toFixed(1)} KB`);
  }
  const drawing = await zip.file('xl/drawings/drawing1.xml').async('string');
  const pics = (drawing.match(/<pic>/g) || []).length;
  const anchors = (drawing.match(/<oneCellAnchor>/g) || []).length;
  check('Dashboard drawing keeps 3 charts and adds the 3D pictures', pics === media.length && anchors === 3 + pics, `pics=${pics} anchors=${anchors}`);
  const rels = await zip.file('xl/drawings/_rels/drawing1.xml.rels').async('string');
  check('drawing rels point at the media parts', media.every((p, i) => rels.includes(`../media/${path.basename(p)}`) && drawing.includes(`r:embed="rIdImg${i + 1}"`)));
  const types = await zip.file('[Content_Types].xml').async('string');
  check('content types declare the image format', /Extension="jpe?g"/.test(types) || /Extension="png"/.test(types));
  const dash = await zip.file('xl/worksheets/sheet2.xml').async('string');
  check('Dashboard carries the 3D TWIN caption', /3D TWIN/.test(dash));
  const readme = await zip.file('xl/worksheets/sheet1.xml').async('string');
  check('Read Me appendix still present', /Assumptions &amp; sources/.test(readme) || /Assumptions/.test(readme));

  // Formula count unchanged (956) — pictures add no formulas.
  let formulas = 0;
  for (const p of Object.keys(zip.files).filter((x) => /^xl\/worksheets\/sheet\d+\.xml$/.test(x))) {
    formulas += ((await zip.file(p).async('string')).match(/<f\b/g) || []).length;
  }
  check('formula count unchanged (956)', formulas === 956, `formulas=${formulas}`);
  check('no console/page errors', consoleErrors.length === 0, consoleErrors.slice(0, 3).join(' | '));
  await page.screenshot({ path: path.join(outDir, 'workbook-stage.png') });
} catch (err) {
  fail++;
  console.log('FAIL  probe threw —', err instanceof Error ? err.message : String(err));
  try {
    await page.screenshot({ path: path.join(outDir, 'error.png') });
  } catch {
    /* ignore */
  }
} finally {
  await browser.close();
}
console.log(`\n${pass}/${pass + fail} checks passed`);
process.exit(fail ? 1 : 0);

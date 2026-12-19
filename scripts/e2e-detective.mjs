// End-to-end verification for the Shift Loss Detective workflow.
// Usage: node scripts/e2e-detective.mjs [baseUrl]   (expects `npm run preview` on :4173)
import { chromium } from 'playwright-core';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const root = path.resolve(__dirname, '..');
const outDir = path.join(root, 'out', 'e2e');
fs.mkdirSync(outDir, { recursive: true });

const base = process.argv[2] || 'http://127.0.0.1:4173/';
const chrome = process.env.CHROME_PATH || 'C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe';

const results = [];
function check(name, ok, detail = '') {
  results.push({ name, ok: !!ok, detail });
  console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}${detail ? ' — ' + detail : ''}`);
}

const browser = await chromium.launch({
  executablePath: chrome,
  headless: true,
  args: ['--enable-unsafe-swiftshader', '--use-angle=swiftshader', '--disable-gpu-sandbox', '--hide-scrollbars'],
});

const consoleErrors = [];
const pageErrors = [];

async function openPage(context) {
  const page = await context.newPage();
  page.setDefaultTimeout(120000);
  page.on('console', (msg) => {
    if (msg.type() === 'error') consoleErrors.push(msg.text());
  });
  page.on('pageerror', (err) => pageErrors.push(String(err)));
  await page.goto(base, { waitUntil: 'domcontentloaded' });
  await page.waitForSelector('.asset-row', { state: 'attached', timeout: 90000 });
  await page.click('#steps li[data-step="capture"] button');
  await page.waitForSelector('#det-slip-sample', { timeout: 30000 });
  return page;
}

const context = await browser.newContext({ viewport: { width: 1440, height: 900 }, deviceScaleFactor: 1, acceptDownloads: true });

try {
  const page = await openPage(context);
  const txt = (sel) => page.evaluate((s) => document.querySelector(s)?.textContent ?? '', sel);
  const attr = (sel, a) => page.evaluate(([s, at]) => document.querySelector(s)?.getAttribute(at) ?? '', [sel, a]);

  // 1 — empty state
  const boot = await page.evaluate(() => ({
    panel: !!document.querySelector('.det-panel'),
    steps: document.querySelectorAll('.det-step').length,
    chip: document.querySelector('#det-honesty-chip')?.textContent ?? '',
    chipKind: document.querySelector('#det-honesty-chip')?.dataset.kind ?? '',
    empty: document.querySelector('.det-result-empty')?.textContent ?? '',
    approveDisabled: document.querySelector('#det-approve')?.disabled,
  }));
  check(
    'detective panel boots empty with 4 steps and synthetic honesty chip',
    boot.panel && boot.steps === 4 && /synthetic sample/i.test(boot.chip) && boot.chipKind === 'synthetic' && boot.approveDisabled === true && /Nothing to compare yet/.test(boot.empty),
    `chip="${boot.chip.slice(0, 44)}"`,
  );

  // 2 — synthetic sample loads into an editable draft
  await page.click('#det-slip-sample');
  await page.waitForSelector('#det-review-wrap table tbody tr', { timeout: 30000 });
  const loaded = await page.evaluate(() => {
    const rows = [...document.querySelectorAll('#det-review-wrap table tbody tr')];
    const first = rows[0];
    const inputs = [...first.querySelectorAll('input')].map((i) => i.value);
    return {
      rows: rows.length,
      firstInputs: inputs,
      status: document.querySelector('#det-status')?.textContent ?? '',
      statusState: document.querySelector('#det-status')?.dataset.state ?? '',
      chip: document.querySelector('#det-honesty-chip')?.textContent ?? '',
      chipKind: document.querySelector('#det-honesty-chip')?.dataset.kind ?? '',
      preview: !document.querySelector('#det-preview-wrap')?.hasAttribute('hidden'),
      badges: first.querySelectorAll('.conf-badge').length,
      quotes: [...first.querySelectorAll('.det-quote')].map((q) => q.textContent),
      anomalyKind: document.querySelector('#det-anomaly')?.dataset.kind ?? '',
      approveDisabled: document.querySelector('#det-approve')?.disabled,
    };
  });
  check(
    'synthetic sample slip loads 4 editable machine rows with confidence + quotes',
    loaded.rows === 4 && loaded.firstInputs[0] === 'Blow Moulder 1' && loaded.firstInputs[3] === '372' && loaded.badges >= 5 && loaded.quotes.some((q) => q.includes('372')),
    `row1=[${loaded.firstInputs.join(', ')}] badges=${loaded.badges}`,
  );
  check(
    'sample is clearly labelled synthetic and not yet approved',
    /synthetic/i.test(loaded.status) && loaded.statusState === 'offline' && loaded.chipKind === 'synthetic' && loaded.preview && loaded.approveDisabled === false,
    `chip="${loaded.chip}"`,
  );
  check(
    'before approval the result stays gated ("approve values" placeholder, no anomaly maths)',
    loaded.anomalyKind === 'needs-approval' && loaded.approveDisabled === false,
    `kind=${loaded.anomalyKind}`,
  );

  // 3 — approve -> deterministic anomaly with formulas
  await page.click('#det-approve');
  await page.waitForSelector('#det-anomaly', { timeout: 15000 });
  const decided = await page.evaluate(() => {
    const a = document.querySelector('#det-anomaly');
    return {
      kind: a?.dataset.kind ?? '',
      headline: document.querySelector('.det-anomaly-headline')?.textContent ?? '',
      metrics: [...document.querySelectorAll('.det-metric')].map((m) => m.textContent),
      formula: [...document.querySelectorAll('.det-formula-list li')].map((li) => li.textContent),
      cost: document.querySelector('.det-anomaly-metrics .det-metric:last-child .det-metric-val')?.textContent ?? '',
      costSub: document.querySelector('.det-anomaly-metrics .det-metric:last-child .det-metric-baseline')?.textContent ?? '',
      unknowns: [...document.querySelectorAll('#det-anomaly .det-unknowns li')].map((li) => li.textContent),
      conf: document.querySelector('.det-conf-text')?.textContent ?? '',
      confBand: document.querySelector('.det-conf')?.dataset.band ?? '',
      source: document.querySelector('.det-source-line')?.textContent ?? '',
      suggestion: document.querySelector('#det-suggestion p')?.textContent ?? '',
      safety: document.querySelector('.det-safety')?.textContent ?? '',
      chipKind: document.querySelector('#det-honesty-chip')?.dataset.kind ?? '',
      approvedHidden: document.querySelector('#det-approved-note')?.hasAttribute('hidden'),
    };
  });
  check(
    'approving runs the deterministic engine and surfaces ONE supported anomaly',
    decided.kind === 'reject_rate' && /Blow Moulder 1/.test(decided.headline) && /\+5\.97 pp/.test(decided.headline) && decided.metrics.length === 4,
    decided.headline,
  );
  check(
    'formula lines show the substitution (not a model guess)',
    decided.formula.some((l) => l.includes('372 ÷ (4,320 + 372) = 7.93%')) && decided.formula.some((l) => l.includes('1.96%')) && decided.formula.some((l) => l.includes('+5.97 percentage points')),
    `${decided.formula.length} lines`,
  );
  check(
    'cost change stays "unknown" until cost inputs are supplied',
    decided.cost.trim() === 'unknown' && /missing/i.test(decided.costSub) && decided.unknowns.some((u) => /Unit margin/.test(u)) && decided.unknowns.some((u) => /Tariff/.test(u)),
    decided.costSub.slice(0, 70),
  );
  check(
    'confidence is labelled as a heuristic with its basis',
    /not a statistical probability/i.test(decided.conf) && /62%/.test(decided.conf) && decided.confBand === 'medium',
    decided.conf.slice(0, 80),
  );
  check(
    'suggestion is cautious and carries the safety note',
    /Ask the shift supervisor/i.test(decided.suggestion) && /Do not change machine settings or perform maintenance/i.test(decided.safety),
    decided.suggestion.slice(0, 64),
  );
  check('source line names the synthetic slip and baseline', /Synthetic sample slip/.test(decided.source) && /Morning shift/.test(decided.source), decided.source.slice(0, 90));

  // 4 — map highlight
  const map = await page.evaluate(() => ({
    cells: document.querySelectorAll('.det-map-cell').length,
    affected: document.querySelectorAll('.det-map-cell.is-affected').length,
    caption: document.querySelector('#det-map-caption')?.textContent ?? '',
    showTwin: document.querySelector('#det-show-twin')?.disabled,
  }));
  check(
    'affected machine is highlighted on the 16×16 factory map',
    map.cells === 256 && map.affected > 0 && /Blow Moulder 1/.test(map.caption) && map.showTwin === false,
    `cells=${map.cells} affected=${map.affected}`,
  );

  // 5 — example cost inputs -> cost delta becomes a number
  await page.click('#det-example-inputs');
  await page.waitForTimeout(200);
  const withCosts = await page.evaluate(() => ({
    tariff: document.querySelector('#det-tariff')?.value,
    cost: document.querySelector('.det-anomaly-metrics .det-metric:last-child .det-metric-val')?.textContent ?? '',
    costSub: document.querySelector('.det-anomaly-metrics .det-metric:last-child .det-metric-baseline')?.textContent ?? '',
    conf: document.querySelector('.det-conf-text')?.textContent ?? '',
    unknowns: document.querySelectorAll('#det-anomaly .det-unknowns li').length,
  }));
  check(
    'example inputs (labelled) produce a fully shown cost change: NPR +4,249.8',
    withCosts.tariff === '8.55' && withCosts.cost.trim() === 'NPR +4,249.8' && /9,074\.4/.test(withCosts.costSub) && /4,824\.6/.test(withCosts.costSub) && withCosts.unknowns === 0,
    `${withCosts.cost} | ${withCosts.costSub.slice(0, 60)}`,
  );

  // 6 — editing a field un-approves and re-computes (nothing hard-coded)
  const rejectInput = '#det-review-wrap table tbody tr:nth-child(1) td:nth-child(4) input';
  await page.fill(rejectInput, '500');
  await page.waitForTimeout(150);
  const afterEdit = await page.evaluate(() => ({
    approvedHidden: document.querySelector('#det-approved-note')?.hasAttribute('hidden'),
    approveDisabled: document.querySelector('#det-approve')?.disabled,
    anomalyKind: document.querySelector('#det-anomaly')?.dataset.kind ?? '',
    headline: document.querySelector('.det-anomaly-headline')?.textContent ?? '',
    edited: document.querySelector('.det-corrected-flag')?.textContent ?? '',
    chipKind: document.querySelector('#det-honesty-chip')?.dataset.kind ?? '',
  }));
  check(
    'editing a value un-approves the draft and demands re-approval',
    afterEdit.approvedHidden === true && afterEdit.approveDisabled === false && afterEdit.anomalyKind === 'needs-approval' && afterEdit.chipKind === 'synthetic' && /edited/.test(afterEdit.edited),
    `kind=${afterEdit.anomalyKind} flag="${afterEdit.edited}"`,
  );
  await page.click('#det-approve');
  await page.waitForSelector('#det-anomaly[data-kind="reject_rate"]', { timeout: 10000 });
  const recomputed = await page.evaluate(() => ({
    headline: document.querySelector('.det-anomaly-headline')?.textContent ?? '',
    conf: document.querySelector('.det-conf-text')?.textContent ?? '',
    cost: document.querySelector('.det-anomaly-metrics .det-metric:last-child .det-metric-val')?.textContent ?? '',
  }));
  check(
    're-approving recomputes from the corrected value (10.37% reject rate)',
    /10\.37%/.test(recomputed.headline) && /Supervisor-corrected fields/.test(recomputed.conf),
    recomputed.headline,
  );

  // restore the original value for the remaining steps
  await page.fill(rejectInput, '372');
  await page.click('#det-approve');
  await page.waitForSelector('#det-anomaly[data-kind="reject_rate"]', { timeout: 10000 });

  // 7 — save confirmed shift as baseline
  await page.click('#det-save-baseline');
  await page.waitForTimeout(250);
  const saved = await page.evaluate(() => {
    const opt = document.querySelector('#det-baseline-src option[value="saved"]');
    return {
      mode: document.querySelector('#det-baseline-src')?.value,
      savedEnabled: opt ? !opt.disabled : false,
      savedLabel: opt?.textContent ?? '',
      anomalyStillShown: document.querySelector('#det-anomaly')?.dataset.kind ?? '',
      stored: (() => {
        try {
          return localStorage.getItem('pt.detective.savedShift.v1') ?? '';
        } catch {
          return '';
        }
      })(),
    };
  });
  check(
    'confirmed shift saves as the previous baseline (localStorage) without wiping the anomaly on screen',
    saved.mode === 'synthetic' && saved.savedEnabled && /Confirmed shift/.test(saved.savedLabel) && saved.stored.includes('Blow Moulder 1') && saved.anomalyStillShown === 'reject_rate',
    saved.savedLabel.slice(0, 80),
  );

  // 8 — manual baseline mode renders editable rows
  await page.selectOption('#det-baseline-src', 'manual');
  await page.waitForTimeout(150);
  const manual = await page.evaluate(() => ({
    visible: !document.querySelector('#det-manual-base')?.hasAttribute('hidden'),
    rows: document.querySelectorAll('#det-manual-base tbody tr').length,
    note: document.querySelector('#det-baseline-note')?.textContent ?? '',
  }));
  check('manual baseline entry exposes 4 editable baseline rows', manual.visible && manual.rows === 4 && /blank fields stay unknown/i.test(manual.note), `rows=${manual.rows}`);

  // 9 — export confirmed shift .xlsx
  const [download] = await Promise.all([page.waitForEvent('download', { timeout: 30000 }), page.click('#det-export')]);
  const suggested = download.suggestedFilename();
  const dlPath = await download.path();
  const size = dlPath ? fs.statSync(dlPath).size : 0;
  const head = dlPath ? fs.readFileSync(dlPath).subarray(0, 2).toString('latin1') : '';
  check(
    'downloads a basic confirmed-shift .xlsx',
    /^paper-twin-shift-loss-.*\.xlsx$/.test(suggested) && size > 2000 && head === 'PK',
    `${suggested} (${size} bytes)`,
  );

  // 10 — hand entry starts blank and honestly reports insufficient data
  await page.click('#det-manual');
  await page.waitForTimeout(200);
  await page.click('#det-approve');
  await page.waitForSelector('#det-anomaly', { timeout: 10000 });
  const manualResult = await page.evaluate(() => ({
    kind: document.querySelector('#det-anomaly')?.dataset.kind ?? '',
    headline: document.querySelector('.det-anomaly-headline')?.textContent ?? '',
    chipKind: document.querySelector('#det-honesty-chip')?.dataset.kind ?? '',
    chip: document.querySelector('#det-honesty-chip')?.textContent ?? '',
    rows: document.querySelectorAll('#det-review-wrap table tbody tr').length,
  }));
  check(
    'hand-entered blank shift reports "not enough confirmed values" instead of inventing an anomaly',
    manualResult.rows === 4 && manualResult.kind === 'insufficient-data' && /Not enough confirmed values/i.test(manualResult.headline) && manualResult.chipKind === 'confirmed',
    manualResult.headline.slice(0, 70),
  );

  // 11 — live upload without a gateway fails honestly (no silent sample swap)
  const png1x1 = Buffer.from(
    'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==',
    'base64',
  );
  await page.setInputFiles('#det-slip-file', { name: 'shift-slip.png', mimeType: 'image/png', buffer: png1x1 });
  await page.waitForFunction(() => document.querySelector('#det-status')?.dataset.state === 'error', null, { timeout: 30000 });
  const liveFail = await page.evaluate(() => ({
    status: document.querySelector('#det-status')?.textContent ?? '',
    rows: document.querySelectorAll('#det-review-wrap table tbody tr').length,
    empty: !!document.querySelector('#det-result .det-result-empty'),
  }));
  check(
    'uploading a photo with no AI gateway fails honestly — no invented read, no silent sample, no doomed request',
    /AI gateway is off/i.test(liveFail.status) && /Nothing was invented/i.test(liveFail.status) && liveFail.empty === true,
    liveFail.status.slice(0, 80),
  );

  await page.screenshot({ path: path.join(outDir, 'detective-desktop.png'), timeout: 120000 });

  // 12 — mobile layout: no overflow, tap targets
  const mobCtx = await browser.newContext({ viewport: { width: 390, height: 844 }, deviceScaleFactor: 1, isMobile: true, hasTouch: true });
  const mpage = await openPage(mobCtx);
  await mpage.click('#det-slip-sample');
  await mpage.waitForSelector('#det-review-wrap table tbody tr', { timeout: 30000 });
  await mpage.click('#det-approve');
  await mpage.waitForSelector('#det-anomaly', { timeout: 15000 });
  const mob = await mpage.evaluate(() => {
    const de = document.documentElement;
    const overflow = de.scrollWidth - de.clientWidth;
    const rect = (sel) => document.querySelector(sel)?.getBoundingClientRect();
    const tap = (sel) => {
      const r = rect(sel);
      return r ? Math.min(r.width, r.height) : 0;
    };
    const stage = document.querySelector('#stage-capture');
    return {
      overflow,
      stageOverflow: stage ? stage.scrollWidth - stage.clientWidth : -1,
      tapApprove: tap('#det-approve'),
      tapSample: tap('#det-slip-sample'),
      anomaly: document.querySelector('#det-anomaly')?.dataset.kind ?? '',
    };
  });
  check(
    'mobile 390px: detective has 0px overflow and >=44px tap targets',
    mob.overflow <= 0 && mob.stageOverflow <= 0 && mob.tapApprove >= 44 && mob.tapSample >= 44 && mob.anomaly === 'reject_rate',
    `overflow=${mob.overflow}px stage=${mob.stageOverflow}px tap=${Math.round(mob.tapApprove)}px`,
  );
  await mpage.screenshot({ path: path.join(outDir, 'detective-mobile.png'), timeout: 120000 });
  await mobCtx.close();

  check('no console errors', consoleErrors.length === 0, consoleErrors.slice(0, 2).join(' | '));
  check('no page errors', pageErrors.length === 0, pageErrors.slice(0, 2).join(' | '));
} catch (err) {
  check('detective e2e run completed', false, err instanceof Error ? err.message : String(err));
} finally {
  await browser.close();
}

const passed = results.filter((r) => r.ok).length;
console.log(`\n${passed}/${results.length} checks passed`);
process.exit(passed === results.length ? 0 : 1);

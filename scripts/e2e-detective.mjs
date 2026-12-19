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
  // Chrome 156 cancels Playwright downloads when its implicit temporary
  // directory is unavailable. Keep the download target inside this worktree.
  downloadsPath: outDir,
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

  // --- P2 cost-model truth checks (fresh sample reload resets draft state) ---
  const waitFreshSample = () =>
    page.waitForFunction(
      () => {
        const r1 = document.querySelector('#det-review-wrap table tbody tr:nth-child(1)');
        const rej = r1?.querySelector('td:nth-child(4) input');
        return (
          !!r1 &&
          rej?.value === '372' &&
          r1.querySelectorAll('.det-stop-row').length === 0 &&
          document.querySelector('#det-status')?.dataset.state === 'offline'
        );
      },
      null,
      { timeout: 30000 },
    );

  await page.click('#det-slip-sample');
  await waitFreshSample();
  await page.selectOption('#det-baseline-src', 'synthetic');
  await page.click('#det-example-inputs');
  await page.waitForTimeout(150);
  await page.click('#det-approve');
  await page.waitForSelector('#det-anomaly[data-kind="reject_rate"]', { timeout: 15000 });

  // 13 — stop segments: unclassified blocks approval, breakdown unblocks, external shown not priced
  const row1 = '#det-review-wrap table tbody tr:nth-child(1)';
  await page.click(`${row1} .det-stop-add`);
  await page.fill(`${row1} .det-stop-min`, '10');
  await page.waitForTimeout(120);
  const stopBlocked = await page.evaluate(() => {
    const t = document.querySelector('#det-review-wrap table tbody tr:nth-child(1) .det-stop-totals');
    return {
      disabled: document.querySelector('#det-approve')?.disabled,
      blockHidden: document.querySelector('#det-approve-block')?.hasAttribute('hidden'),
      blockText: document.querySelector('#det-approve-block')?.textContent ?? '',
      totals: t?.textContent ?? '',
      unclassified: t?.getAttribute('data-unclassified') ?? '',
    };
  });
  check(
    'unclassified stop minutes disable approval with a visible block',
    stopBlocked.disabled === true &&
      stopBlocked.blockHidden === false &&
      /Classify unclassified stop minutes before approving/.test(stopBlocked.blockText) &&
      stopBlocked.unclassified === '10' &&
      /unclassified 10 min \(blocked\)/.test(stopBlocked.totals),
    `disabled=${stopBlocked.disabled} unclassified=${stopBlocked.unclassified}`,
  );

  await page.selectOption(`${row1} .det-stop-reason`, 'breakdown');
  await page.waitForTimeout(120);
  const stopClassified = await page.evaluate(() => {
    const t = document.querySelector('#det-review-wrap table tbody tr:nth-child(1) .det-stop-totals');
    return {
      disabled: document.querySelector('#det-approve')?.disabled,
      blockHidden: document.querySelector('#det-approve-block')?.hasAttribute('hidden'),
      totals: t?.textContent ?? '',
      controllable: t?.getAttribute('data-controllable') ?? '',
    };
  });
  check(
    'classifying the unclassified stop to breakdown clears the approval block',
    stopClassified.disabled === false &&
      stopClassified.blockHidden === true &&
      stopClassified.controllable === '10' &&
      /controllable 10 min \(priced\)/.test(stopClassified.totals),
    `disabled=${stopClassified.disabled} controllable=${stopClassified.controllable}`,
  );

  await page.click(`${row1} .det-stop-add`);
  const stopRows = page.locator(`${row1} .det-stop-row`);
  await stopRows.nth(1).locator('.det-stop-reason').selectOption('power_cut');
  await stopRows.nth(1).locator('.det-stop-min').fill('15');
  await page.waitForTimeout(120);
  const stopExternal = await page.evaluate(() => {
    const t = document.querySelector('#det-review-wrap table tbody tr:nth-child(1) .det-stop-totals');
    return {
      text: t?.textContent ?? '',
      controllable: t?.getAttribute('data-controllable') ?? '',
      external: t?.getAttribute('data-external') ?? '',
      unclassified: t?.getAttribute('data-unclassified') ?? '',
      disabled: document.querySelector('#det-approve')?.disabled,
    };
  });
  check(
    'external power-cut stops are shown in totals but marked not priced',
    stopExternal.controllable === '10' &&
      stopExternal.external === '15' &&
      stopExternal.unclassified === '0' &&
      stopExternal.disabled === false &&
      /external 15 min \(not priced\)/.test(stopExternal.text),
    stopExternal.text,
  );

  await page.click('#det-approve');
  await page.waitForSelector('#det-anomaly[data-kind="reject_rate"]', { timeout: 15000 });
  const stopCost = await page.evaluate(() => ({
    cost: document.querySelector('.det-anomaly-metrics .det-metric:last-child .det-metric-val')?.textContent ?? '',
    costSub: document.querySelector('.det-anomaly-metrics .det-metric:last-child .det-metric-baseline')?.textContent ?? '',
  }));
  check(
    'downtime loss prices only controllable stop minutes (10 min), never external 15 min',
    stopCost.cost.trim() === 'NPR +3,619.8' &&
      /8,444\.4/.test(stopCost.costSub) &&
      /4,824\.6/.test(stopCost.costSub),
    `${stopCost.cost} | ${stopCost.costSub.slice(0, 80)}`,
  );

  // 14 — NEA bill helper -> average tariff inputs
  await page.click('.det-bill summary');
  await page.fill('#det-bill-total', '43000');
  await page.fill('#det-bill-demand', '1200');
  await page.fill('#det-bill-kwh', '4888');
  await page.click('#det-bill-apply');
  await page.waitForTimeout(150);
  const bill = await page.evaluate(() => ({
    tariff: document.querySelector('#det-tariff')?.value ?? '',
    note: document.querySelector('#det-bill-note')?.textContent ?? '',
    billLabelHidden: document.querySelector('#det-tariff-bill-label')?.hasAttribute('hidden'),
    billLabel: document.querySelector('#det-tariff-bill-label')?.textContent ?? '',
  }));
  check(
    'NEA bill helper computes average tariff 8.55 and labels it as not marginal',
    Math.abs(Number(bill.tariff) - 8.55) < 0.005 &&
      /average tariff from last NEA bill/.test(bill.note) &&
      /not marginal/.test(bill.note) &&
      bill.billLabelHidden === false &&
      /average tariff from last NEA bill/.test(bill.billLabel),
    `tariff=${bill.tariff} note="${bill.note.slice(0, 64)}"`,
  );

  // 15 — audit trail of OCR edits
  await page.fill(rejectInput, '500');
  await page.waitForTimeout(150);
  const auditInfo = await page.evaluate(() => {
    const log = document.querySelector('#det-audit-log');
    return {
      hidden: log?.hasAttribute('hidden'),
      text: log?.textContent ?? '',
      lines: log?.querySelectorAll('.det-audit-line').length ?? 0,
    };
  });
  check(
    'audit log records the OCR edit from → to with supervisor and time',
    auditInfo.hidden === false &&
      auditInfo.lines > 0 &&
      /rejectedUnits:\s*372\s*→\s*500/.test(auditInfo.text) &&
      /R\. Thapa/.test(auditInfo.text),
    auditInfo.text.slice(0, 100),
  );

  // 16 — rolling median of synthetic night baselines + claim rule
  await page.click('#det-slip-sample');
  await waitFreshSample();
  await page.click('#det-example-inputs');
  await page.waitForTimeout(150);
  const rollingAvail = await page.evaluate(() => ({
    disabled: document.querySelector('#det-baseline-src option[value="rolling"]')?.disabled,
    hintHidden: document.querySelector('#det-rolling-hint')?.hasAttribute('hidden'),
    hint: document.querySelector('#det-rolling-hint')?.textContent ?? '',
  }));
  check(
    '3 synthetic night baselines load as priors and enable the rolling-median option',
    rollingAvail.disabled === false &&
      rollingAvail.hintHidden === false &&
      /3 matching night baselines/.test(rollingAvail.hint),
    rollingAvail.hint,
  );

  await page.selectOption('#det-baseline-src', 'rolling');
  await page.waitForTimeout(150);
  await page.click('#det-approve');
  await page.waitForSelector('#det-anomaly[data-kind="reject_rate"]', { timeout: 15000 });
  const rolling = await page.evaluate(() => {
    const claim = document.querySelector('.det-claim');
    return {
      n: claim?.getAttribute('data-n') ?? '',
      crossing: claim?.getAttribute('data-crossing') ?? '',
      material: claim?.getAttribute('data-material') ?? '',
      claimText: claim?.textContent ?? '',
      headline: document.querySelector('.det-anomaly-headline')?.textContent ?? '',
      cost: document.querySelector('.det-anomaly-metrics .det-metric:last-child .det-metric-val')?.textContent ?? '',
      source: document.querySelector('#det-anomaly .det-source-line')?.textContent ?? '',
    };
  });
  check(
    'rolling median of 3 priors applies the claim rule: 7.93% vs 1.96%, NPR +4,249.8',
    rolling.n === '3' &&
      rolling.crossing === 'yes' &&
      rolling.material === 'yes' &&
      /7\.93%/.test(rolling.headline) &&
      /1\.96%/.test(rolling.headline) &&
      rolling.cost.trim() === 'NPR +4,249.8' &&
      /Rolling median of last 3/.test(rolling.source),
    `${rolling.headline} | ${rolling.cost}`,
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

  // The completed desktop context is no longer used. Close its active WebGL
  // scene before the fresh cold-boot context so software rendering cannot
  // starve the next page's sample/fixture loads.
  await context.close();

  // --- P1.5 + P3 checks in a fresh context (clean ledger, offline AI) ---
  const p2Ctx = await browser.newContext({ viewport: { width: 1440, height: 900 }, deviceScaleFactor: 1, acceptDownloads: true });
  const p2page = await openPage(p2Ctx);

  // 17 — AI pill offline + hosted banner hidden
  const aiPillInfo = await p2page.evaluate(() => ({
    exists: !!document.querySelector('#det-ai-mode'),
    mode: document.querySelector('#det-ai-mode')?.getAttribute('data-mode') ?? '',
    text: document.querySelector('#det-ai-mode')?.textContent ?? '',
    bannerHidden: document.querySelector('#det-hosted-banner')?.hasAttribute('hidden'),
  }));
  check(
    'AI mode pill reports offline deterministic mode and hosted banner is hidden',
    aiPillInfo.exists &&
      aiPillInfo.mode === 'offline' &&
      /AI offline · deterministic mode/.test(aiPillInfo.text) &&
      aiPillInfo.bannerHidden === true,
    `mode=${aiPillInfo.mode} "${aiPillInfo.text}"`,
  );

  await p2page.click('#det-slip-sample');
  await p2page.waitForSelector('#det-review-wrap table tbody tr', { timeout: 30000 });
  await p2page.click('#det-example-inputs');
  await p2page.waitForTimeout(150);
  await p2page.click('#det-approve');
  await p2page.waitForSelector('#det-anomaly[data-kind="reject_rate"]', { timeout: 15000 });

  // 18 — Investigate offline -> deterministic evidence-bound brief
  await p2page.click('#det-investigate');
  await p2page.waitForSelector('#det-investigate-out .det-claims', { timeout: 30000 });
  const invest = await p2page.evaluate(() => {
    const steps = [...document.querySelectorAll('#det-trace .det-trace-step')].map((s) => ({
      step: s.getAttribute('data-step') ?? '',
    }));
    const meta = document.querySelector('#det-investigate-meta');
    const claims = document.querySelector('#det-investigate-out .det-claims');
    const ne = document.querySelector('.det-brief-ne');
    return {
      steps,
      fallback: meta?.getAttribute('data-fallback') ?? '',
      metaText: meta?.textContent ?? '',
      claimCount: claims?.querySelectorAll('.det-item').length ?? 0,
      evChips: claims?.querySelectorAll('.ev-chip[data-evidence-id]').length ?? 0,
      neText: ne?.textContent ?? '',
      neLang: ne?.getAttribute('lang') ?? '',
      checks: !!document.querySelector('.det-checks'),
      hypothesis: !!document.querySelector('.det-hypothesis'),
      alternatives: !!document.querySelector('.det-alternatives'),
    };
  });
  check(
    'Investigate offline builds an evidence-bound deterministic brief with trace, chips and Devanagari',
    invest.steps.length >= 2 &&
      invest.steps.some((s) => s.step === 'check') &&
      invest.steps.some((s) => s.step === 'compare') &&
      invest.fallback === 'true' &&
      /deterministic brief/.test(invest.metaText) &&
      invest.claimCount > 0 &&
      invest.evChips > 0 &&
      /[\u0900-\u097F]/.test(invest.neText) &&
      invest.neLang === 'ne' &&
      invest.checks === true &&
      invest.hypothesis === true &&
      invest.alternatives === true,
    `steps=${invest.steps.map((s) => s.step).join(',')} chips=${invest.evChips} fallback=${invest.fallback}`,
  );

  // 19 — Return loop: ledger badge + next shift recurrence card
  await p2page.click('#det-save-baseline');
  await p2page.waitForTimeout(200);
  const ledgerInfo = await p2page.evaluate(() => ({
    badge: document.querySelector('#det-ledger-badge')?.textContent ?? '',
  }));
  check(
    'saving a confirmed shift adds it to the local ledger (3 seeded + 1 saved = 4)',
    /on this device only/.test(ledgerInfo.badge) && /\b4\b/.test(ledgerInfo.badge),
    ledgerInfo.badge,
  );

  await p2page.click('#det-next-shift');
  await p2page.waitForSelector('#det-recurrence-card[data-verdict="Recurred"]', { timeout: 30000 });
  const recInfo = await p2page.evaluate(() => {
    const card = document.querySelector('#det-recurrence-card');
    return {
      verdict: card?.getAttribute('data-verdict') ?? '',
      priorCount: card?.getAttribute('data-prior-count') ?? '',
      extraAttr: card?.getAttribute('data-extra-cost') ?? '',
      reasons: [...document.querySelectorAll('#det-recurrence-card .det-recurrence-reasons li')].map(
        (li) => li.textContent ?? '',
      ),
      extra: document.querySelector('#det-recurrence-card .det-recurrence-extra')?.textContent ?? '',
      en: document.querySelector('#det-recurrence-card .det-card-en')?.textContent ?? '',
      ne: document.querySelector('#det-recurrence-card .det-card-ne')?.textContent ?? '',
      copy: !!document.querySelector('#det-card-copy'),
      print: !!document.querySelector('#det-card-print'),
    };
  });
  check(
    'next shift recurrence card: Recurred, 4 priors, NPR +4,395.3, EN/NE card + copy',
    recInfo.verdict === 'Recurred' &&
      recInfo.priorCount === '4' &&
      recInfo.reasons.some((r) => /Blow Moulder 1/.test(r)) &&
      /Recurred/.test(recInfo.en) &&
      /दोहोरियो/.test(recInfo.ne) &&
      /4,?395\.3/.test(recInfo.extra) &&
      recInfo.copy === true &&
      recInfo.print === true,
    `verdict=${recInfo.verdict} priors=${recInfo.priorCount} extra="${recInfo.extra}"`,
  );

  // 20 — History export JSON
  const [histDl] = await Promise.all([
    p2page.waitForEvent('download', { timeout: 30000 }),
    p2page.click('#det-history-export'),
  ]);
  const histName = histDl.suggestedFilename();
  const histPath = await histDl.path();
  let histEntries = -1;
  try {
    const parsed = histPath ? JSON.parse(fs.readFileSync(histPath, 'utf8')) : null;
    histEntries = parsed && Array.isArray(parsed.entries) ? parsed.entries.length : -1;
  } catch {
    histEntries = -1;
  }
  check(
    'history export downloads paper-twin-history.json with the ledger entries',
    histName === 'paper-twin-history.json' && histEntries >= 4,
    `${histName} entries=${histEntries}`,
  );

  // 21 — Rolling ledger baseline on the next shift -> 8.12% vs 1.98% (n=4)
  await p2page.selectOption('#det-baseline-src', 'rolling');
  await p2page.waitForTimeout(150);
  await p2page.click('#det-approve');
  await p2page.waitForSelector('#det-anomaly[data-kind="reject_rate"]', { timeout: 15000 });
  const nextRoll = await p2page.evaluate(() => ({
    headline: document.querySelector('.det-anomaly-headline')?.textContent ?? '',
    claimN: document.querySelector('.det-claim')?.getAttribute('data-n') ?? '',
  }));
  check(
    'next shift with rolling ledger baseline shows 8.12% vs 1.98% (claim n=4)',
    /8\.12%/.test(nextRoll.headline) && /1\.98%/.test(nextRoll.headline) && nextRoll.claimN === '4',
    `${nextRoll.headline} | n=${nextRoll.claimN}`,
  );
  await p2Ctx.close();

  // 22 — P3.5 typed slip intake: unparseable text loads nothing, labelled lines become the
  // same unapproved draft, and approving runs the deterministic anomaly path. Isolated context.
  const p3Ctx = await browser.newContext({ viewport: { width: 1440, height: 900 }, deviceScaleFactor: 1 });
  const p3 = await openPage(p3Ctx);
  await p3.waitForSelector('#det-text-input', { timeout: 30000 });
  await p3.fill('#det-text-input', 'hello world, everything fine');
  await p3.click('#det-text-read');
  await p3.waitForTimeout(250);
  const typedJunk = await p3.evaluate(() => ({
    status: document.querySelector('#det-status')?.textContent ?? '',
    state: document.querySelector('#det-status')?.dataset.state ?? '',
    rows: document.querySelectorAll('#det-review-wrap table tbody tr').length,
    approveDisabled: document.querySelector('#det-approve')?.disabled,
  }));
  check(
    'typed slip: unparseable text loads nothing and says so',
    /Could not parse/i.test(typedJunk.status) && typedJunk.state === 'error' && typedJunk.rows === 0 && typedJunk.approveDisabled === true,
    `${typedJunk.state} rows=${typedJunk.rows} "${typedJunk.status.slice(0, 56)}"`,
  );
  await p3.fill(
    '#det-text-input',
    'Blow Moulder 1: runtime 428 min, output 4320, rejected 372, energy 310 kWh\nCapsule Press: runtime 440, output 5100, rejected 120, energy 280 kWh',
  );
  await p3.click('#det-text-read');
  await p3.waitForSelector('#det-review-wrap table tbody tr', { timeout: 30000 });
  await p3.waitForTimeout(200);
  const typedDraft = await p3.evaluate(() => ({
    status: document.querySelector('#det-status')?.textContent ?? '',
    rows: document.querySelectorAll('#det-review-wrap table tbody tr').length,
    first: Array.from(document.querySelectorAll('#det-review-wrap table tbody tr')[0]?.querySelectorAll('input') ?? []).map((i) => i.value),
    meta: document.querySelector('.det-review .det-meta')?.textContent ?? '',
    chip: document.querySelector('#det-honesty-chip')?.textContent ?? '',
    kind: document.querySelector('#det-anomaly')?.dataset.kind ?? '',
    approveDisabled: document.querySelector('#det-approve')?.disabled,
  }));
  check(
    'typed slip: labelled lines become an unapproved draft with the typed values',
    typedDraft.rows === 2 &&
      typedDraft.first[0] === 'Blow Moulder 1' && typedDraft.first[1] === '428' && typedDraft.first[2] === '4320' &&
      typedDraft.first[3] === '372' && typedDraft.first[4] === '310' &&
      /Typed text parsed/i.test(typedDraft.status) && /MANUAL ENTRY/.test(typedDraft.meta) &&
      /not yet approved/i.test(typedDraft.chip) && typedDraft.kind === 'needs-approval' && typedDraft.approveDisabled === false,
    `rows=${typedDraft.rows} first=[${typedDraft.first.join(', ')}] kind=${typedDraft.kind}`,
  );
  await p3.click('#det-approve');
  await p3.waitForSelector('#det-anomaly[data-kind="reject_rate"]', { timeout: 15000 });
  const typedApproved = await p3.evaluate(() => ({
    headline: document.querySelector('.det-anomaly-headline')?.textContent ?? '',
    chip: document.querySelector('#det-honesty-chip')?.textContent ?? '',
    showTwinDisabled: document.querySelector('#det-show-twin')?.disabled ?? null,
  }));
  check(
    'typed slip: approving runs the same deterministic anomaly path',
    /Blow Moulder 1/.test(typedApproved.headline) && /\+5\.97 pp/.test(typedApproved.headline) &&
      /Confirmed by supervisor/.test(typedApproved.chip) && typedApproved.showTwinDisabled === false,
    typedApproved.headline,
  );
  await p3Ctx.close();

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

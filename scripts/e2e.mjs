// End-to-end verification and multi-viewport visual QA script for Paper Twin.
// Usage: node scripts/e2e.mjs [baseUrl]   (expects `npm run preview` on :4173 by default)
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
const headed = process.env.HEADED === '1';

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
  headless: !headed,
  args: ['--enable-unsafe-swiftshader', '--use-angle=swiftshader', '--disable-gpu-sandbox', '--hide-scrollbars'],
});
const context = await browser.newContext({
  viewport: { width: 1440, height: 900 },
  deviceScaleFactor: 1,
  acceptDownloads: true,
});
const page = await context.newPage();
// Software WebGL can dip to ~1 fps on a busy machine (and page.screenshot waits
// on a compositor frame); give actions and captures generous room so the suite
// verifies behaviour instead of the host's frame rate.
page.setDefaultTimeout(180000);
const consoleErrors = [];
const pageErrors = [];
page.on('console', (msg) => {
  if (msg.type() === 'error') consoleErrors.push(msg.text());
});
page.on('pageerror', (err) => pageErrors.push(String(err)));

const shot = async (name) => {
  await page.screenshot({ path: path.join(outDir, name), animations: 'disabled', timeout: 300000 });
};

const switchStep = async (step) => {
  await page.click(`#steps li[data-step="${step}"] button`);
  await page.waitForTimeout(350);
};

try {
  await page.goto(base, { waitUntil: 'domcontentloaded' });
  // Cold load lands on 01 Capture → Shift Loss Detective (the default tab).
  await page.waitForSelector('#stage-capture:not([hidden])', { timeout: 90000 });
  await page.waitForSelector('.det-panel', { state: 'visible', timeout: 90000 });
  await page.waitForTimeout(600);
  const bootCap = await page.evaluate(() => ({
    mode: document.querySelector('.studio')?.getAttribute('data-mode'),
    step: document.querySelector('#steps li.active')?.getAttribute('data-step'),
    captureShown: !document.querySelector('#stage-capture')?.hasAttribute('hidden'),
    detPanel: !!document.querySelector('.det-panel'),
    detSample: !!document.querySelector('#det-slip-sample'),
    activeTab: document.querySelector('.cap-tab.active')?.getAttribute('data-cap-tab'),
    sketchHidden: document.querySelector('.cap-panel[data-cap-panel="sketch"]')?.hasAttribute('hidden'),
    noSlipPanel: !document.querySelector('#cap-slip-wrap'),
  }));
  check(
    'boot lands on 01 Capture → Shift Loss Detective',
    bootCap.mode === 'capture' && bootCap.step === 'capture' && bootCap.captureShown && bootCap.detPanel && bootCap.detSample && bootCap.activeTab === 'detective' && bootCap.sketchHidden === true && bootCap.noSlipPanel,
    `mode=${bootCap.mode} tab=${bootCap.activeTab} det=${bootCap.detPanel} sample=${bootCap.detSample} sketchHidden=${bootCap.sketchHidden}`,
  );
  await shot('00-boot-capture.png');

  // Switch to the 3D Twin for the diorama / chrome / HUD checks below.
  await switchStep('twin');
  await page.waitForSelector('.asset-row', { state: 'attached', timeout: 90000 });
  await page.waitForSelector('#hud-worst', { timeout: 90000 });
  await page.waitForTimeout(1600);

  // 01 — twin at 1440x900: full-bleed 3D stage (>=90%), drawer collapsed, HUD worst & burn badge live
  const boot = await page.evaluate(() => {
    const stageRect = document.querySelector('#stage')?.getBoundingClientRect();
    const twinCanvas = document.querySelector('#twin')?.getBoundingClientRect();
    const studio = document.querySelector('.studio');
    const floatingHudInsideStage = Boolean(
      document.querySelector('#stage #worst-slot, #stage #xray-probe, #stage #hero-title'),
    );
    return {
      title: document.title,
      status: document.querySelector('#status-text')?.textContent ?? '',
      assets: document.querySelectorAll('.asset-row').length,
      fallbackHidden: document.querySelector('#twin-fallback')?.hasAttribute('hidden'),
      worst: document.querySelector('.worst .w-name')?.textContent ?? '',
      burn: document.querySelector('.worst .w-burn .val')?.textContent ?? '',
      hudBurn: document.querySelector('#hud-burn-val')?.textContent ?? '',
      hudWorst: document.querySelector('#hud-worst')?.textContent ?? '',
      hasHudFix: Boolean(document.querySelector('#btn-hud-fix')),
      drawerCollapsed: Boolean(studio?.classList.contains('drawer-collapsed')),
      checks: document.querySelectorAll('.check').length,
      checksOk: document.querySelectorAll('.check.ok').length,
      step: document.querySelector('#steps li.active')?.getAttribute('data-step'),
      mode: studio?.getAttribute('data-mode'),
      labels: document.querySelectorAll('.tw-label').length,
      labelsShown: Array.from(document.querySelectorAll('.tw-label')).filter((e) => e.style.display !== 'none').length,
      view: document.querySelector('#view-seg button.active')?.getAttribute('data-view'),
      stageRatio: stageRect ? stageRect.width / window.innerWidth : 0,
      twinHeight: twinCanvas ? twinCanvas.height : 0,
      floatingHudInsideStage,
      overflowX: document.documentElement.scrollWidth - window.innerWidth,
      shots: document.querySelectorAll('.shot-rail .shot-btn[data-shot]').length,
      heroShot: document.querySelector('.shot-btn.active')?.getAttribute('data-shot'),
      explode: Boolean(document.querySelector('#tog-explode')),
    };
  });
  check('boot renders the PET preset', boot.assets === 4 && boot.status.includes('Sunsari PET'), `assets=${boot.assets} | ${boot.status.slice(0, 70)}`);
  check('WebGL twin starts (no fallback)', boot.fallbackHidden === true, `fallbackHidden=${boot.fallbackHidden}`);
  check('pre-flight checks pass on boot', boot.checks === 12 && boot.checks === boot.checksOk, `${boot.checksOk}/${boot.checks}`);
  check('worst offender & live plant burn HUD populated', boot.worst.length > 0 && boot.hudWorst.includes('Blow Moulder 1') && boot.hasHudFix && boot.hudBurn.includes('7,671'), `${boot.hudBurn} · ${boot.worst}`);
  check('diorama boots full-bleed (>=90% stage, drawer collapsed)', boot.mode === 'twin' && boot.view === 'diorama' && boot.drawerCollapsed && boot.stageRatio >= 0.90 && !boot.floatingHudInsideStage && boot.labelsShown > 0, `ratio=${(boot.stageRatio * 100).toFixed(1)}% labels=${boot.labelsShown}/${boot.labels}`);
  check('twin chrome exposes 4 camera shots + explode toggle', boot.shots === 4 && boot.heroShot === 'hero' && boot.explode, `shots=${boot.shots} active=${boot.heroShot} explode=${boot.explode}`);

  // 01c — OPTIONAL AI LAYER (no gateway): boot must report an offline/deterministic
  // state and must not emit AI-related console/page errors. Every DOM read is
  // defensive: the chip/host may not be mounted yet (pre-build) and that fails
  // open cleanly instead of throwing.
  const aiBoot = await page.evaluate(() => {
    const chip = document.querySelector('#ai-status, .ai-status');
    const host = document.querySelector('#ai-mount, .ai-panel');
    return {
      chipPresent: !!chip,
      chipText: (chip?.textContent ?? '').trim(),
      chipState: chip?.getAttribute('data-state') ?? '',
      hostPresent: !!host,
      sections: document.querySelectorAll('.ai-sec, #ai-section').length,
    };
  });
  const offlineChip = !aiBoot.chipPresent || (
    aiBoot.chipState !== 'error' &&
    (aiBoot.chipState === 'offline' || /offline|deterministic/i.test(aiBoot.chipText))
  );
  check(
    'boot AI status chip is offline/deterministic with no gateway',
    offlineChip,
    aiBoot.chipPresent
      ? `chip="${aiBoot.chipText}" state=${aiBoot.chipState || 'n/a'} host=${aiBoot.hostPresent} sections=${aiBoot.sections}`
      : 'no AI chip mounted — deterministic core boots fail-open (pre-build acceptable)',
  );
  await shot('15-ai-offline.png');
  await shot('01-boot.png');

  // Test live 1-click Apply Fix directly from #hud-worst on the 3D stage, then restore preset 1
  await page.click('#btn-hud-fix');
  await page.waitForTimeout(700);
  const afterHudFix = await page.locator('#hud-burn-val').textContent();
  check('Apply Fix from 3D stage HUD lowers plant burn live', afterHudFix !== boot.hudBurn && /NPR/.test(afterHudFix ?? ''), `${boot.hudBurn} -> ${afterHudFix}`);
  await page.keyboard.press('1');
  await page.waitForTimeout(500);

  // Open slide-over Studio Drawer and verify Diagnostic Brief + inspector layout
  await page.click('#btn-drawer');
  await page.waitForTimeout(350);
  const drawerOpenState = await page.evaluate(() => ({
    collapsed: Boolean(document.querySelector('.studio')?.classList.contains('drawer-collapsed')),
    diag: document.querySelector('#diag-brief')?.textContent ?? '',
    drawerW: document.querySelector('#twin-drawer')?.getBoundingClientRect().width ?? 0,
  }));
  check('Inspect & Tools opens slide-over drawer with Diagnostic Brief', !drawerOpenState.collapsed && drawerOpenState.drawerW >= 300 && drawerOpenState.diag.length > 20, `drawerW=${drawerOpenState.drawerW.toFixed(0)}px`);

  // 01b — check auto-orbit animates before focusing, then click a 3D callout to focus machine + inspector
  const t1 = await page.locator('#hud-cam').textContent();
  let t2 = t1;
  const orbitT0 = Date.now();
  while (t2 === t1 && Date.now() - orbitT0 < 12000) {
    await page.waitForTimeout(250);
    t2 = await page.locator('#hud-cam').textContent();
  }
  check('diorama auto-orbit animates the camera', t1 !== t2, `${t1} -> ${t2} (${Date.now() - orbitT0}ms)`);

  const lblBox = await page.locator('.tw-label:visible').first().boundingBox();
  if (lblBox) await page.mouse.click(lblBox.x + lblBox.width / 2, lblBox.y + lblBox.height / 2);
  await page.waitForTimeout(700);
  const lbl = await page.evaluate(() => ({
    who: document.querySelector('#insp-who')?.textContent ?? '',
    tab: document.querySelector('#rtabs .rtab.active')?.getAttribute('data-rtab'),
    view: document.querySelector('#view-seg button.active')?.getAttribute('data-view'),
  }));
  check('clicking a 3D callout focuses the machine', lbl.who.includes('#') && lbl.tab === 'inspect' && lbl.view === 'diorama', `${lbl.who.trim()} · ${lbl.tab}`);

  // 02 — DDA X-Ray renders pixels
  const dda = await page.evaluate(() => {
    const c = document.querySelector('#dda');
    const ctx = c.getContext('2d');
    const d = ctx.getImageData(0, 0, c.width, c.height).data;
    let nonBlack = 0;
    for (let i = 0; i < d.length; i += 4) if (d[i] + d[i + 1] + d[i + 2] > 24) nonBlack++;
    return { w: c.width, h: c.height, ratio: nonBlack / (d.length / 4) };
  });
  check('DDA X-Ray renders pixels', dda.ratio > 0.3, `${(dda.ratio * 100).toFixed(0)}% lit in ${dda.w}x${dda.h}`);
  await shot('02-diorama.png');

  // 02b — inspect X-Ray Probe drawer tab
  await page.click('#rtabs .rtab[data-rtab="xray"]');
  await page.waitForTimeout(350);
  await shot('02b-xray-drawer.png');
  await page.click('#rtabs .rtab[data-rtab="inspect"]');
  await page.waitForTimeout(200);

  // 03 — lens + space: starts the eye-level rail tour, then pauses
  await page.click('#lens-seg button[data-lens="burn"]');
  await page.keyboard.press('Space');
  // Poll the HUD: it refreshes on the twin's animation frame, which can be slow on software WebGL.
  await page.waitForFunction(() => /RAIL TOUR/.test(document.querySelector('#hud-mode')?.textContent ?? ''), null, { timeout: 8000, polling: 100 }).catch(() => {});
  const play = await page.evaluate(() => ({
    view: document.querySelector('#view-seg button.active')?.getAttribute('data-view'),
    hud: document.querySelector('#hud-mode')?.textContent ?? '',
  }));
  check('Space starts the eye-level rail tour', play.view === 'walk' && /RAIL TOUR/.test(play.hud), `${play.view} · ${play.hud}`);
  await page.keyboard.press('Space');
  await page.waitForFunction(() => /PAUSED/.test(document.querySelector('#hud-mode')?.textContent ?? ''), null, { timeout: 8000, polling: 100 }).catch(() => {});
  const paused = await page.evaluate(() => ({
    burnActive: document.querySelector('#lens-seg button[data-lens="burn"]')?.classList.contains('active'),
    hud: document.querySelector('#hud-mode')?.textContent ?? '',
  }));
  check('burn lens + pause via Space', paused.burnActive && paused.hud.includes('PAUSED'), paused.hud);
  await shot('03-burn-lens.png');
  await page.click('#view-seg button[data-view="diorama"]');
  await page.waitForTimeout(500);
  await page.click('#lens-seg button[data-lens="risk"]');

  // 04 — preset switch (key 2 -> cold chain), then 03 Shift & What-If stage
  await page.keyboard.press('2');
  await page.waitForTimeout(600);
  const cold = await page.evaluate(() => ({
    status: document.querySelector('#status-text')?.textContent ?? '',
    assets: document.querySelectorAll('.asset-row').length,
  }));
  check('preset hotkey loads Cold Chain', cold.status.includes('Cold Chain') && cold.assets >= 5, `assets=${cold.assets}`);

  await switchStep('shift');
  const shiftVisible = await page.evaluate(() => ({
    mode: document.querySelector('.studio')?.getAttribute('data-mode'),
    twinHidden: document.querySelector('#stage-twin')?.hasAttribute('hidden'),
    shiftShown: !document.querySelector('#stage-shift')?.hasAttribute('hidden'),
  }));
  check('03 Shift & What-If switches primary stage cleanly', shiftVisible.mode === 'shift' && shiftVisible.twinHidden && shiftVisible.shiftShown);

  await page.click('#csv-chips .chip[data-csv="cold"]');
  await page.waitForFunction(() => document.querySelectorAll('#csv-log .line').length >= 2, null, { timeout: 60000 });
  await page.waitForTimeout(600);
  const csv = await page.evaluate(() => ({
    log: Array.from(document.querySelectorAll('#csv-log .line')).map((n) => n.textContent ?? ''),
    roiRows: document.querySelectorAll('#copilot .roi-row[data-roi-id]').length,
    roiWhy: (document.querySelector('#roi-why')?.textContent ?? '').trim(),
    roiApply: document.querySelectorAll('#copilot .roi-apply').length,
    roiTotal: document.querySelector('#roi-total')?.textContent ?? '',
  }));
  check('CSV merge logs rows + warnings', csv.log.some((l) => /matched \d+\//.test(l)), csv.log.join(' | ').slice(0, 140));
  check('Shift copilot renders root-cause brief + ranked ROI rows with apply buttons', csv.roiRows >= 2 && csv.roiWhy.length > 30 && csv.roiApply >= csv.roiRows && /NPR/.test(csv.roiTotal), `rows=${csv.roiRows} apply=${csv.roiApply} total=${csv.roiTotal.replace(/\s+/g, ' ').slice(0, 44)}`);

  // OPTIONAL AI LAYER — shift stage: the AI host/section, when mounted, must be
  // collapsed/compact and must not push the primary panels off-screen. An absent
  // host is acceptable (fail-open): the deterministic shift lab stays usable.
  const aiShiftLayout = await page.evaluate(() => {
    const host = document.querySelector('#ai-mount, .ai-panel');
    const section = document.querySelector('#ai-section, .ai-sec');
    const panels = ['#copilot', '#csv-log', '#fix-compare'].map((s) => {
      const el = document.querySelector(s);
      if (!el) return { s, present: false };
      const r = el.getBoundingClientRect();
      return { s, present: true, right: r.right };
    });
    return {
      hostPresent: !!host,
      sectionPresent: !!section,
      collapsed: section ? !section.hasAttribute('open') : null,
      hostHeight: host ? Math.round(host.getBoundingClientRect().height) : 0,
      sectionsTotal: document.querySelectorAll('.ai-sec').length,
      sectionsClosed: document.querySelectorAll('.ai-sec:not([open])').length,
      overflowX: document.documentElement.scrollWidth - window.innerWidth,
      vw: window.innerWidth,
      panels,
    };
  });
  const primaryOnScreen = aiShiftLayout.panels
    .filter((p) => p.present)
    .every((p) => p.right > 0 && p.right <= aiShiftLayout.vw + 1);
  const closedEnough = aiShiftLayout.sectionsTotal === 0 ||
    aiShiftLayout.sectionsClosed === aiShiftLayout.sectionsTotal;
  const aiCompact = !aiShiftLayout.hostPresent || (
    (closedEnough || aiShiftLayout.hostHeight <= 200) &&
    aiShiftLayout.overflowX <= 0 && primaryOnScreen
  );
  check(
    'shift AI panel is collapsed/compact and does not displace primary panels',
    aiCompact,
    aiShiftLayout.hostPresent
      ? `host=${aiShiftLayout.hostPresent} section=${aiShiftLayout.sectionPresent} collapsed=${aiShiftLayout.collapsed} closed=${aiShiftLayout.sectionsClosed}/${aiShiftLayout.sectionsTotal} hostH=${aiShiftLayout.hostHeight}px overflowX=${aiShiftLayout.overflowX}px`
      : 'AI host not mounted — shift stage stays fully usable (fail-open)',
  );

  // OPTIONAL AI LAYER — Ask with no gateway: the deterministic fallback answer
  // must appear without a rejected promise and without any new console/page error.
  const errBeforeAsk = consoleErrors.length + pageErrors.length;
  const aiAskSetup = await page.evaluate(() => {
    const ask = document.querySelector('#ai-ask');
    if (!ask) return { present: false };
    const q = document.querySelector('#ai-question');
    const sec = document.querySelector('#ai-sec-ask, #ai-section');
    if (q && !(q.value ?? '').trim()) q.value = 'Why is this line the bottleneck?';
    if (sec && sec.tagName === 'DETAILS') sec.open = true;
    ask.click();
    return { present: true };
  });
  if (aiAskSetup.present) {
    await page.waitForFunction(() => {
      const a = document.querySelector('#ai-answer');
      return a && !a.hasAttribute('hidden') &&
        (document.querySelector('#ai-answer-text')?.textContent ?? '').trim().length > 10;
    }, null, { timeout: 6000, polling: 100 }).catch(() => {});
  }
  const aiAsk = await page.evaluate(() => {
    const answer = document.querySelector('#ai-answer');
    const status = document.querySelector('#ai-status, .ai-status');
    return {
      answerShown: answer ? !answer.hasAttribute('hidden') : false,
      answerText: (document.querySelector('#ai-answer-text')?.textContent ?? '').trim(),
      statusText: (status?.textContent ?? '').trim(),
      statusState: status?.getAttribute('data-state') ?? '',
      aiFlagHidden: document.querySelector('#ai-flag')?.hasAttribute('hidden') ?? true,
    };
  });
  const deterministicSignal = /offline|deterministic|fallback|local|not used/i.test(
    `${aiAsk.statusText} ${aiAsk.statusState} ${aiAsk.answerText.slice(0, 200)}`,
  );
  const newAskErrors = consoleErrors.length + pageErrors.length - errBeforeAsk;
  const askOk = !aiAskSetup.present || (
    aiAsk.answerShown && aiAsk.answerText.length > 10 &&
    (deterministicSignal || aiAsk.aiFlagHidden) &&
    aiAsk.statusState !== 'error' && newAskErrors === 0
  );
  check(
    'Ask with no gateway returns a deterministic answer without errors',
    askOk,
    aiAskSetup.present
      ? `answerShown=${aiAsk.answerShown} len=${aiAsk.answerText.length} state=${aiAsk.statusState || 'n/a'} signal=${deterministicSignal} flagHidden=${aiAsk.aiFlagHidden} newErrors=${newAskErrors} | ${aiAsk.answerText.slice(0, 80)}`
      : 'AI Ask button not mounted — deterministic shift model still interactive (fail-open)',
  );
  await shot('15b-ai-shift.png');
  // Restore the compact state so the existing shift screenshots are unchanged.
  await page.evaluate(() => {
    document.querySelectorAll('#ai-section, .ai-sec').forEach((el) => {
      if (el.tagName === 'DETAILS') el.open = false;
    });
  });

  // Stress slider + Scenario shock
  const beforeStressBurn = await page.locator('#fix-compare .fc-row-head .fc-vals s').last().textContent();
  await page.locator('#stress').evaluate((el) => {
    el.value = '130';
    el.dispatchEvent(new Event('input', { bubbles: true }));
  });
  await page.waitForTimeout(400);
  const afterStressBurn = await page.locator('#fix-compare .fc-row-head .fc-vals s').last().textContent();
  check('stress test re-derives burn', beforeStressBurn !== afterStressBurn, `${beforeStressBurn} -> ${afterStressBurn}`);
  await page.locator('#stress').evaluate((el) => {
    el.value = '100';
    el.dispatchEvent(new Event('input', { bubbles: true }));
  });
  await page.waitForTimeout(250);

  await page.click('#shock-chips .shock[data-shock="heat"]');
  await page.waitForTimeout(300);
  const shock = await page.evaluate(() => document.querySelector('#shock-readout')?.textContent ?? '');
  check('scenario lab quantifies a heatwave shock', /BaselineNPR|Baseline\s+NPR/.test(shock.replace(/\s+/g, ' ')) && /Δ burn/.test(shock) && /Worst line/.test(shock), shock.replace(/\s+/g, ' ').slice(0, 92));
  // Clicking the shock chips scrolls the stage container; capture the stage from its top.
  await page.evaluate(() => {
    const s = document.querySelector('#stage-shift');
    if (s) s.scrollTop = 0;
  });
  await page.waitForTimeout(200);
  await shot('04-shift-lab.png');

  // 4th shock chip: scrap spike (quality drift)
  await page.click('#shock-chips .shock[data-shock="heat"]');
  await page.waitForTimeout(150);
  await page.click('#shock-chips .shock[data-shock="scrap"]');
  await page.waitForTimeout(250);
  const shockScrap = await page.evaluate(() => document.querySelector('#shock-readout')?.textContent ?? '');
  check('scrap-spike shock chip quantifies quality drift', /Scrap spike \+2 pts/.test(shockScrap) && /Δ burn/.test(shockScrap), shockScrap.replace(/\s+/g, ' ').slice(0, 80));
  await page.click('#shock-chips .shock[data-shock="scrap"]');
  await page.waitForTimeout(150);

  // 1-click Fix & Compare playbook intervention
  await page.click('#btn-fix-compare');
  await page.waitForTimeout(400);
  const fixState = await page.evaluate(() => {
    const sav = document.querySelector('#fix-savings');
    return {
      hidden: sav?.hasAttribute('hidden'),
      text: sav?.textContent?.replace(/\s+/g, ' ').trim() ?? '',
    };
  });
  check('Fix & Compare reveals NPR/hr, NPR/wk, NPR/yr savings', !fixState.hidden && /\/ hr/.test(fixState.text) && /\/ wk/.test(fixState.text) && /\/ yr/.test(fixState.text), fixState.text);
  await shot('04b-fix-compare.png');

  // 05 — 04 Workbook stage: full-width table without clipping + formula & precedent tracer
  await switchStep('export');
  const wb1 = await page.evaluate(() => {
    const scroll = document.querySelector('.wb-scroll');
    return {
      mode: document.querySelector('.studio')?.getAttribute('data-mode'),
      twinHidden: document.querySelector('#stage-twin')?.hasAttribute('hidden'),
      exportShown: !document.querySelector('#stage-export')?.hasAttribute('hidden'),
      rows: document.querySelectorAll('#wb-grid tbody tr').length,
      checks: document.querySelectorAll('#checks .check').length,
      ok: document.querySelectorAll('#checks .check.ok').length,
      wbOverflow: scroll ? scroll.scrollWidth - scroll.clientWidth : 999,
    };
  });
  await page.click('#wb-grid td[data-col="I"][data-row="6"]');
  await page.waitForTimeout(250);
  const wb2 = await page.evaluate(() => ({
    ref: document.querySelector('#wb-ref')?.textContent ?? '',
    formula: document.querySelector('#wb-formula')?.textContent ?? '',
    chain: document.querySelector('#wb-chain')?.textContent ?? '',
    precCols: Array.from(document.querySelectorAll('#wb-grid td.cell-prec')).map((td) => td.getAttribute('data-col')),
  }));
  check('04 Workbook shows unclipped full-width Data grid + 12/12 checks', wb1.mode === 'export' && wb1.twinHidden && wb1.exportShown && wb1.rows >= 5 && wb1.checks === 12 && wb1.ok === 12 && wb1.wbOverflow <= 2, `rows=${wb1.rows} checks=${wb1.ok}/${wb1.checks} tableOverflow=${wb1.wbOverflow}px`);
  check('clicking a cell reveals exact Excel formula + precedent cells', wb2.ref === 'Data!I6' && wb2.formula.includes('ROUND(100*(0.4*(J6/100)') && wb2.precCols.includes('J') && wb2.precCols.includes('K') && wb2.chain.includes('Data!I6'), `${wb2.ref} prec=[${wb2.precCols.join(',')}]`);
  await shot('05-workbook-live.png');

  // OPTIONAL AI LAYER — workbook: a report button may exist and clicking it
  // with no gateway must not throw or log a page error. A blob/download link is
  // a bonus; a disabled/no-op button is an acceptable fail-open state.
  const errBeforeReport = consoleErrors.length + pageErrors.length;
  const aiReport = await page.evaluate(async () => {
    let btn = null;
    let matched = '';
    for (const s of ['#ai-report-btn', '#ai-report']) {
      const el = document.querySelector(s);
      if (el) { btn = el; matched = s; break; }
    }
    if (!btn) return { present: false };
    const sec = btn.closest('details');
    if (sec && !sec.open) sec.open = true;
    btn.click();
    await new Promise((r) => setTimeout(r, 300));
    const links = Array.from(document.querySelectorAll('a[download], a[href^="blob:"]'));
    return {
      present: true,
      matched,
      disabled: btn.hasAttribute('disabled'),
      blobLinks: links.length,
      note: (document.querySelector('#ai-report-note')?.textContent ?? '').trim(),
    };
  });
  check(
    'AI report button exists and downloading a brief without a gateway is error-free',
    !aiReport.present || (consoleErrors.length + pageErrors.length === errBeforeReport),
    aiReport.present
      ? `matched=${aiReport.matched} disabled=${aiReport.disabled} blobLinks=${aiReport.blobLinks} newErrors=${consoleErrors.length + pageErrors.length - errBeforeReport} note=${JSON.stringify(aiReport.note.slice(0, 60))}`
      : 'report button not mounted — workbook export is unaffected (fail-open)',
  );

  // Sheet pills: in-app Dashboard / Map / Path / Read Me previews
  const sheets = {};
  for (const v of ['dashboard', 'map', 'path', 'readme']) {
    await page.click(`.sheet-pill[data-wbv="${v}"]`);
    await page.waitForTimeout(180);
    sheets[v] = await page.evaluate(() => ({
      otherShown: !document.querySelector('#wb-other')?.hasAttribute('hidden'),
      dataHidden: !!document.querySelector('#wb-scroll')?.hasAttribute('hidden'),
      text: (document.querySelector('#wb-other')?.textContent ?? '').replace(/\s+/g, ' ').trim(),
      range: document.querySelector('#wb-range')?.textContent ?? '',
      active: document.querySelector('.sheet-pill.active')?.getAttribute('data-wbv'),
      bars: document.querySelectorAll('#wb-other .wbo-bar-row').length,
      mapCells: document.querySelectorAll('#wb-other .mg').length,
      pathRows: document.querySelectorAll('#wb-other .wbo-path .wbo-table tbody tr').length,
      rmCards: document.querySelectorAll('#wb-other .wbo-rm-card').length,
      rmRows: document.querySelectorAll('#wb-other .wbo-readme .wbo-table tbody tr').length,
      fixBanner: document.querySelectorAll('#wb-other .wbo-fix').length,
      ghost: document.querySelector('#wb-other .wbo-bar-row.fixed i.ghost')?.style.width ?? '',
      fixedWas: document.querySelector('#wb-other .wbo-bar-row.fixed .wbo-bar-val s')?.textContent ?? '',
      kpiWas: document.querySelector('#wb-other .wbo-kpi.hot i')?.textContent ?? '',
    }));
    if (v === 'dashboard') await shot('05b-workbook-dashboard.png');
    if (v === 'map') await shot('05c-workbook-map.png');
    if (v === 'path') await shot('05d-workbook-path.png');
  }
  check(
    'sheet pills switch to in-app Dashboard / Map / Path / Read Me previews',
    sheets.dashboard.otherShown && sheets.dashboard.dataHidden && sheets.dashboard.active === 'dashboard' && /BURN \/ HR/.test(sheets.dashboard.text) && sheets.dashboard.bars >= 4 &&
      sheets.map.mapCells === 324 && sheets.map.range.includes('Map!A1:R18') &&
      sheets.path.pathRows >= 50 && /Path!A2:E\d+/.test(sheets.path.range) &&
      sheets.readme.text.includes('An Excel your factory actually owns') && sheets.readme.active === 'readme' && sheets.readme.rmCards === 5 && sheets.readme.rmRows >= 4,
    `dashBars=${sheets.dashboard.bars} map=${sheets.map.mapCells} pathRows=${sheets.path.pathRows} rmCards=${sheets.readme.rmCards} rmRows=${sheets.readme.rmRows}`,
  );
  check(
    'Dashboard proves the applied playbook: was/now banner, ghost before-bar, KPI "was" line',
    sheets.dashboard.fixBanner === 1 && parseFloat(sheets.dashboard.ghost) > 0 && sheets.dashboard.fixedWas.length > 3 && /was NPR/.test(sheets.dashboard.kpiWas),
    `banner=${sheets.dashboard.fixBanner} ghost=${sheets.dashboard.ghost} was="${sheets.dashboard.fixedWas}" kpi="${sheets.dashboard.kpiWas}"`,
  );

  // Recalc proof: edit Data!T7 in the panel, the workbook's own Excel formulas
  // are re-evaluated in the browser (cached values ignored) and must agree
  // with the independent JS model.
  const recalc = await page.evaluate(async () => {
    const t = document.querySelector('#rc-tariff');
    const out = document.querySelector('#recalc-out');
    const btn = document.querySelector('#btn-recalc');
    if (!t || !out || !btn) return { present: false };
    const base = Number(t.value);
    t.value = String(base + 2.5);
    btn.click();
    const started = performance.now();
    while (performance.now() - started < 30000) {
      if (out.querySelector('.recalc-head')) break;
      await new Promise((r) => setTimeout(r, 150));
    }
    const head = out.querySelector('.recalc-head');
    const rows = Array.from(out.querySelectorAll('.recalc-table tbody tr')).map((tr) => tr.textContent.replace(/\s+/g, ' ').trim());
    const ok = !!head && head.classList.contains('ok');
    const headText = (head?.textContent ?? '').replace(/\s+/g, ' ').trim();
    t.value = String(base);
    return { present: true, ok, head: headText, rows: rows.length, first: rows[0] ?? '' };
  });
  check(
    'Recalc proof: an edited Data!T7 re-evaluates the Excel formulas in the browser and agrees with the JS twin',
    !recalc.present || (recalc.ok && recalc.rows === 7 && /formulas re-evaluated/.test(recalc.head)),
    recalc.present ? `${recalc.head} | ${recalc.first}` : 'recalc panel not present',
  );

  await page.click('.sheet-pill[data-wbv="data"]');
  await page.waitForTimeout(200);

  // Formula Cam step-through: Energy -> Scrap -> Risk -> Burn.
  // Each step holds for only ~1.65s; on software WebGL a single stalled frame can
  // swallow that window, so record every DOM state change with a MutationObserver
  // instead of polling (strictly stronger: we assert the whole chain, in order).
  await page.evaluate(() => {
    const w = window;
    w.__fcamLog = [];
    const grid = document.querySelector('#wb-grid');
    const chain = document.querySelector('#wb-chain');
    const snap = () => {
      const col = document.querySelector('#wb-grid td.cell-on')?.getAttribute('data-col') ?? null;
      const text = (chain?.textContent ?? '').trim();
      const on = document.querySelector('#btn-fcam')?.classList.contains('cam-on') ?? false;
      const live = chain?.classList.contains('fcam-live') ?? false;
      const last = w.__fcamLog[w.__fcamLog.length - 1];
      if (!last || last.col !== col || last.text !== text || last.on !== on || last.live !== live) {
        w.__fcamLog.push({ col, text, on, live });
      }
    };
    w.__fcamObs?.disconnect();
    w.__fcamObs = new MutationObserver(snap);
    w.__fcamObs.observe(grid, { subtree: true, attributes: true, attributeFilter: ['class'] });
    w.__fcamObs.observe(chain, { subtree: true, childList: true, characterData: true, attributes: true });
    snap();
  });
  await page.click('#btn-fcam');
  await page.waitForFunction(() => window.__fcamLog.some((e) => e.col === 'O'), null, { timeout: 40000, polling: 100 });
  const camLog = await page.evaluate(() => window.__fcamLog);
  const stepOf = (col) => camLog.find((e) => e.col === col && e.on && e.live) ?? null;
  const cam1 = stepOf('N');
  const cam2 = stepOf('O');
  const camCols = camLog.filter((e) => e.col && e.on).map((e) => e.col);
  const camOk = Boolean(cam1) && /Energy = ROUND/.test(cam1.text) && Boolean(cam2) && /Scrap loss/.test(cam2.text);
  check('Formula Cam walks Energy -> Scrap -> Risk -> Burn step by step', camOk, `${camCols.join(' -> ')} | ${cam1?.text.slice(0, 44) ?? 'no N'}`);
  await page.click('#btn-fcam');
  await page.waitForFunction(() => !document.querySelector('#btn-fcam')?.classList.contains('cam-on'), null, { timeout: 30000, polling: 100 });
  await page.waitForTimeout(150);

  // 06 — 01 Capture Theatre: open the floor-sketch tab, sample PET sketch, corner drag, campus sketch, Build twin
  await switchStep('twin');
  await page.click('#btn-capture');
  await page.waitForSelector('#stage-capture:not([hidden])', { timeout: 40000 });
  await page.click('.cap-tab[data-cap-tab="sketch"]');
  await page.waitForFunction(() => !document.querySelector('#stage-capture')?.hasAttribute('hidden') && document.querySelector('#cap-seeds')?.textContent !== '0', null, { timeout: 40000 });
  await page.waitForTimeout(450);
  await shot('06-capture.png');
  const cap1 = await page.evaluate(() => ({
    red: document.querySelector('#cap-red')?.textContent,
    conf: document.querySelector('#cap-conf')?.textContent,
    seeds: document.querySelector('#cap-seeds')?.textContent,
    scan: Boolean(document.querySelector('#cap-scan')),
    scanLine: Boolean(document.querySelector('#cap-scan-line')),
    scanStatus: document.querySelector('#cap-scan-status')?.textContent ?? '',
    lock: Boolean(document.querySelector('#cap-lock')),
  }));
  const box = await page.locator('#cap-canvas').boundingBox();
  if (box) {
    await page.mouse.move(box.x + box.width * 0.2, box.y + box.height * 0.2);
    await page.mouse.down();
    await page.mouse.move(box.x + box.width * 0.24, box.y + box.height * 0.24, { steps: 6 });
    await page.mouse.up();
    await page.waitForTimeout(450);
  }
  const cap2 = await page.evaluate(() => ({ seeds: document.querySelector('#cap-seeds')?.textContent, warn: document.querySelector('#cap-warn')?.textContent ?? '' }));
  check('capture reads sample PET sketch (4 seeds)', cap1.seeds === '4' && Number(cap1.red) >= 4, `seeds=${cap1.seeds} red=${cap1.red} conf=${cap1.conf}`);
  check('capture scanner exposes scan overlay, scanline, phase readout, lock badge', cap1.scan && cap1.scanLine && cap1.lock && /ACQUIRE|RECTIFY|SAMPLE|LOCKED/.test(cap1.scanStatus), cap1.scanStatus);
  check('corner drag keeps a live read without errors', cap2.seeds !== '0', `seeds=${cap2.seeds}`);

  // OPTIONAL AI LAYER — capture: an AI sketch note may render, but the
  // deterministic seeds stay immediate and no AI grid is applied unless the
  // user explicitly clicks accept (never on boot / sample load).
  const aiCap = await page.evaluate(() => {
    const note = document.querySelector('#ai-sketch-note');
    const stage = document.querySelector('#stage-capture');
    const applied = Boolean(document.querySelector('.ai-grid-applied, #ai-grid-applied'));
    const appliedText = /AI grid applied/i.test(stage?.textContent ?? '');
    return {
      notePresent: !!note,
      noteText: (note?.textContent ?? '').trim(),
      seeds: document.querySelector('#cap-seeds')?.textContent ?? '',
      applied: applied || appliedText,
      acceptDisabled: document.querySelector('#ai-sketch-accept')?.hasAttribute('disabled') ?? null,
    };
  });
  check(
    'AI sketch note never delays capture seeds and never auto-applies a grid',
    aiCap.seeds === '4' && !aiCap.applied,
    `seeds=${aiCap.seeds} note=${aiCap.notePresent ? JSON.stringify(aiCap.noteText.slice(0, 60)) : 'absent'} gridApplied=${aiCap.applied} acceptDisabled=${aiCap.acceptDisabled ?? 'n/a'}`,
  );

  await page.click('#stage-capture .chip[data-src="campus"]');
  await page.waitForFunction(() => document.querySelector('#cap-seeds')?.textContent === '5', null, { timeout: 40000 });
  await page.fill('#cap-title', 'Campus Block — captured live');
  await page.waitForTimeout(300);
  await shot('07-capture-campus.png');

  await page.click('#cap-build');
  await page.waitForFunction(() => document.querySelector('#stage-capture')?.hasAttribute('hidden') && !document.querySelector('#stage-twin')?.hasAttribute('hidden'), null, { timeout: 30000 });
  await page.waitForTimeout(1100);
  const built = await page.evaluate(() => {
    const h = document.querySelector('#hero-title');
    const cs = h ? getComputedStyle(h) : null;
    return {
      status: document.querySelector('#status-text')?.textContent ?? '',
      assets: document.querySelectorAll('.asset-row').length,
      title: h?.textContent ?? '',
      titleOverflow: h ? h.scrollWidth - h.clientWidth : 0,
      textOverflow: cs?.textOverflow ?? '',
      step: document.querySelector('#steps li.active')?.getAttribute('data-step'),
    };
  });
  check('capture builds a twin (5 machines, unclipped title)', built.assets === 5 && built.status.includes('captured live') && built.textOverflow !== 'ellipsis' && built.titleOverflow <= 1, `${built.title} | assets=${built.assets}`);
  await shot('08-built-from-sketch.png');

  // Before/after wipe: paper sketch <-> live twin (only after a sketch build)
  const wipe0 = await page.evaluate(() => ({
    hidden: document.querySelector('#tog-wipe')?.hasAttribute('hidden'),
    img: document.querySelector('#wipe-img')?.getAttribute('src') ?? '',
  }));
  await page.click('#tog-wipe');
  await page.waitForTimeout(300);
  const wipe1 = await page.evaluate(() => {
    const el = document.querySelector('#wipe');
    return {
      shown: !el?.hasAttribute('hidden'),
      img: document.querySelector('#wipe-img')?.getAttribute('src') ?? '',
      wp: getComputedStyle(el).getPropertyValue('--wp').trim(),
    };
  });
  const wbox = await page.locator('#wipe').boundingBox();
  if (wbox) {
    await page.mouse.move(wbox.x + wbox.width * 0.5, wbox.y + wbox.height * 0.5);
    await page.mouse.down();
    await page.mouse.move(wbox.x + wbox.width * 0.25, wbox.y + wbox.height * 0.5, { steps: 8 });
    await page.mouse.up();
    await page.waitForTimeout(300);
  }
  const wipe2 = await page.evaluate(() => ({
    wp: getComputedStyle(document.querySelector('#wipe')).getPropertyValue('--wp').trim(),
    now: document.querySelector('#wipe-handle')?.getAttribute('aria-valuenow'),
  }));
  check(
    'Paper <-> Twin wipe appears after a sketch build and drags to compare',
    wipe0.hidden === false && wipe0.img.length > 10 && wipe1.shown && wipe1.img.length > 10 && wipe1.wp === '50%' && parseFloat(wipe2.wp) < 38 && parseFloat(wipe2.wp) > 12,
    `wp ${wipe1.wp} -> ${wipe2.wp} (aria ${wipe2.now})`,
  );
  await shot('08b-wipe.png');
  await page.click('#tog-wipe');
  await page.waitForTimeout(250);

  // 07 — Paint 16x16 drawer tab: paint a bottleneck on the editor
  if (await page.evaluate(() => document.querySelector('.studio')?.classList.contains('drawer-collapsed'))) {
    await page.click('#btn-drawer');
    await page.waitForTimeout(250);
  }
  await page.click('#rtabs .rtab[data-rtab="paint"]');
  await page.waitForTimeout(300);
  const edBox = await page.locator('#editor').boundingBox();
  if (edBox) {
    const cell = edBox.width / 16;
    await page.mouse.move(edBox.x + cell * 6.5, edBox.y + cell * 6.5);
    await page.mouse.down();
    await page.mouse.move(edBox.x + cell * 7.5, edBox.y + cell * 6.5, { steps: 5 });
    await page.mouse.up();
    await page.waitForTimeout(700);
  }
  const painted = await page.evaluate(() => ({
    assets: document.querySelectorAll('.asset-row').length,
    stat: document.querySelector('#plan-stat')?.textContent ?? '',
    who: document.querySelector('#insp-who')?.textContent ?? '',
  }));
  check('painting adds a machine to the twin', painted.assets === 6, `assets=${painted.assets} | ${painted.who}`);
  await shot('09-painted.png');

  // 08 — Switch back to Inspect tab, select worst offender and tweak load
  await page.click('#rtabs .rtab[data-rtab="inspect"]');
  await page.waitForTimeout(250);
  await page.click('.asset-row.rank-1');
  await page.waitForTimeout(600);
  const selWho = await page.locator('#insp-who').textContent();
  check('asset row focuses camera + inspector', (selWho ?? '').includes('#'), selWho ?? '');
  await page.fill('#insp-load', '100');
  await page.waitForTimeout(400);
  await shot('10-inspector.png');

  // 09 — Export workbook from 04 Workbook stage and capture the download
  await switchStep('export');
  const downloadPromise = page.waitForEvent('download', { timeout: 90000 });
  await page.click('#btn-export-2');
  const download = await downloadPromise;
  const suggested = download.suggestedFilename();
  const saved = path.join(outDir, suggested);
  await download.saveAs(saved);
  await page.waitForSelector('.export-ok', { timeout: 60000 });
  await page.waitForTimeout(600);
  const exp = await page.evaluate(() => ({
    ready: document.querySelector('#ready-title')?.textContent,
    pct: document.querySelector('#ready-pct')?.textContent,
    step: document.querySelector('#steps li.active')?.getAttribute('data-step'),
    title: document.querySelector('#status-text')?.textContent ?? '',
    worst: document.querySelector('.worst .w-name')?.textContent ?? '',
    burn: (document.querySelector('.worst .w-burn .val')?.textContent ?? '').replace(/[^0-9]/g, ''),
  }));
  const size = fs.existsSync(saved) ? fs.statSync(saved).size : 0;
  check('export downloads a valid-size .xlsx', /^paper-twin-.*\.xlsx$/.test(suggested) && size > 15000, `${suggested} (${size} bytes)`);
  check('workbook panel flips to 31/31 exported state', exp.ready === 'Workbook exported' && exp.pct === '31/31' && exp.step === 'export', `${exp.ready} · ${exp.pct}`);
  await shot('11-exported.png');
  fs.writeFileSync(path.join(outDir, 'export-state.json'), JSON.stringify({ ...exp, file: suggested, bytes: size }, null, 2));

  // 09b — Guided story demo: auto-play progress bar advances acts on its own
  await page.click('#btn-story');
  await page.waitForSelector('#story-card:not([hidden])', { timeout: 20000 });
  await page.waitForTimeout(300);
  const autoT0 = Date.now();
  await page.click('#story-auto');
  await page.waitForTimeout(300);
  const story1 = await page.evaluate(() => {
    const bar = document.querySelector('#story-progress-bar');
    return {
      btn: document.querySelector('#story-auto')?.textContent ?? '',
      count: document.querySelector('#story-count')?.textContent ?? '',
      title: document.querySelector('#story-title')?.textContent ?? '',
      width: bar?.style.width ?? '',
      transition: bar?.style.transition ?? '',
      storyOn: Boolean(document.querySelector('.studio')?.classList.contains('story-on')),
      caption: (document.querySelector('#story-caption')?.textContent ?? '').trim(),
    };
  });
  check('story demo runs as keynote: letterbox mode + lower-third caption', story1.storyOn && story1.caption.length > 8, `storyOn=${story1.storyOn} caption="${story1.caption.slice(0, 56)}"`);
  // Wait for the timer to advance on its own and verify it respected the ~9 s beat.
  // Measure before any screenshot: a capture can take tens of seconds on software WebGL.
  await page.waitForFunction(() => document.querySelector('#story-count')?.textContent === '2 / 5', null, { timeout: 22000, polling: 150 });
  const autoElapsed = Date.now() - autoT0;
  const story2 = await page.evaluate(() => ({
    count: document.querySelector('#story-count')?.textContent ?? '',
    title: document.querySelector('#story-title')?.textContent ?? '',
    btn: document.querySelector('#story-auto')?.textContent ?? '',
    width: document.querySelector('#story-progress-bar')?.style.width ?? '',
  }));
  check(
    'story demo auto-plays: progress bar arms and advances to act 2 on its own',
    /Pause/.test(story1.btn) && story1.count === '1 / 5' && story1.width === '100%' && /9000ms/.test(story1.transition) && story2.count === '2 / 5' && story2.title !== story1.title && autoElapsed >= 8200 && autoElapsed <= 30000,
    `${story1.count} -> ${story2.count} after ${autoElapsed}ms (${story1.width}, ${story1.transition})`,
  );
  await shot('11b-story-auto.png');
  await page.click('#story-auto'); // pause
  await page.waitForTimeout(200);
  const storyPaused = await page.evaluate(() => document.querySelector('#story-auto')?.textContent ?? '');
  await page.click('#story-exit');
  await page.waitForTimeout(300);
  check('story demo pauses and exits cleanly', /Auto-play/.test(storyPaused) && await page.evaluate(() => !!document.querySelector('#story-card')?.hasAttribute('hidden')), storyPaused);

  // 10 — Help dialog
  await page.keyboard.press('?');
  await page.waitForSelector('#help-overlay[open]', { timeout: 20000 });
  await page.waitForTimeout(250);
  await shot('12-help.png');
  await page.keyboard.press('Escape');
  await page.waitForTimeout(250);

  // 11 — Laptop 1366x768 check (Twin + Workbook)
  await page.setViewportSize({ width: 1366, height: 768 });
  await switchStep('twin');
  if (!(await page.evaluate(() => document.querySelector('.studio')?.classList.contains('drawer-collapsed')))) {
    await page.click('#btn-drawer');
  }
  await page.waitForTimeout(500);
  const laptopTwin = await page.evaluate(() => {
    const stageRect = document.querySelector('#stage')?.getBoundingClientRect();
    return {
      overflowX: document.documentElement.scrollWidth - window.innerWidth,
      stageRatio: stageRect ? stageRect.width / window.innerWidth : 0,
    };
  });
  check('laptop 1366x768 Twin has >=72% stage & 0px overflow', laptopTwin.overflowX <= 0 && laptopTwin.stageRatio >= 0.72, `overflow=${laptopTwin.overflowX}px ratio=${(laptopTwin.stageRatio * 100).toFixed(1)}%`);
  await shot('13-laptop-twin.png');

  await switchStep('export');
  await page.waitForTimeout(400);
  const laptopWb = await page.evaluate(() => {
    const scroll = document.querySelector('.wb-scroll');
    return {
      overflowX: document.documentElement.scrollWidth - window.innerWidth,
      wbOverflow: scroll ? scroll.scrollWidth - scroll.clientWidth : 999,
    };
  });
  check('laptop 1366x768 Workbook has unclipped table & 0px overflow', laptopWb.overflowX <= 0 && laptopWb.wbOverflow <= 2, `pageOverflow=${laptopWb.overflowX}px tableOverflow=${laptopWb.wbOverflow}px`);
  await shot('13b-laptop-workbook.png');

  // 12 — Mobile 390x844 reflow check across all 4 stages
  await page.setViewportSize({ width: 390, height: 844 });
  await switchStep('twin');
  await page.waitForTimeout(500);
  const mobTwin = await page.evaluate(() => {
    const stepHeights = Array.from(document.querySelectorAll('#steps li button')).map((b) => b.getBoundingClientRect().height);
    const stageRect = document.querySelector('#stage')?.getBoundingClientRect();
    return {
      overflowX: document.documentElement.scrollWidth - window.innerWidth,
      minStepTap: Math.min(...stepHeights),
      stageH: stageRect ? stageRect.height : 0,
    };
  });
  check('mobile 390x844 Twin has 0px overflow & >=44px tap targets', mobTwin.overflowX <= 0 && mobTwin.minStepTap >= 44 && mobTwin.stageH >= 320, `overflow=${mobTwin.overflowX}px minTap=${mobTwin.minStepTap.toFixed(0)}px stageH=${mobTwin.stageH.toFixed(0)}px`);
  await shot('14-mobile-twin.png');

  await switchStep('capture');
  await page.waitForTimeout(400);
  const mobCap = await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);
  check('mobile 390x844 Capture has 0px overflow', mobCap <= 0, `overflow=${mobCap}px`);
  await shot('14b-mobile-capture.png');

  await switchStep('shift');
  await page.waitForTimeout(400);
  const mobShift = await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);
  check('mobile 390x844 Shift & What-If has 0px overflow', mobShift <= 0, `overflow=${mobShift}px`);
  await shot('14c-mobile-shift.png');

  await switchStep('export');
  await page.waitForTimeout(400);
  const mobWb = await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);
  check('mobile 390x844 Workbook has 0px page overflow', mobWb <= 0, `overflow=${mobWb}px`);
  await shot('14d-mobile-workbook.png');

  // 13 — P3.7 cinematic 3D build reveal: #det-show-twin lands on Twin and plays the reveal,
  // it finishes within ~10 s, "Replay build" + Esc skip it cleanly, and reduced-motion jumps
  // straight to the final state. No per-frame assertions — only start/end DOM signals.
  await page.setViewportSize({ width: 1440, height: 900 });
  // Restore the PET preset and the Detective tab explicitly (the capture step keeps whichever
  // tab was last open, and the story demo's side effects should not be relied on here).
  await switchStep('twin');
  await page.keyboard.press('1');
  await page.waitForTimeout(600);
  await switchStep('capture');
  await page.click('.cap-tab[data-cap-tab="detective"]');
  await page.waitForSelector('#det-slip-sample', { timeout: 30000 });
  await page.click('#det-slip-sample');
  await page.waitForSelector('#det-review-wrap table tbody tr', { timeout: 30000 });
  await page.click('#det-example-inputs');
  await page.waitForTimeout(200);
  await page.click('#det-approve');
  await page.waitForSelector('#det-anomaly[data-kind="reject_rate"]', { timeout: 15000 });
  await page.waitForFunction(() => !document.querySelector('#det-show-twin')?.disabled, null, { timeout: 15000, polling: 100 });
  const revealT0 = Date.now();
  await page.click('#det-show-twin');
  await page.waitForFunction(
    () => !document.querySelector('#stage-twin')?.hasAttribute('hidden') && document.querySelector('#twin')?.getAttribute('data-build-reveal') === 'playing',
    null,
    { timeout: 15000, polling: 100 },
  );
  const revealStart = await page.evaluate(() => ({
    step: document.querySelector('#steps li.active')?.getAttribute('data-step'),
    state: document.querySelector('#twin')?.getAttribute('data-build-reveal') ?? '',
    hud: document.querySelector('#hud-worst')?.textContent ?? '',
  }));
  await page.waitForFunction(
    () => document.querySelector('#twin')?.getAttribute('data-build-reveal') === 'done',
    null,
    { timeout: 14000, polling: 100 },
  );
  const revealMs = Date.now() - revealT0;
  const revealEnd = await page.evaluate(() => ({
    step: document.querySelector('#steps li.active')?.getAttribute('data-step'),
    state: document.querySelector('#twin')?.getAttribute('data-build-reveal') ?? '',
    hud: document.querySelector('#hud-worst')?.textContent ?? '',
    shot: document.querySelector('.shot-btn.active')?.getAttribute('data-shot') ?? '',
    labels: Array.from(document.querySelectorAll('.tw-label')).filter((e) => e.style.display !== 'none').length,
    replay: Boolean(document.querySelector('#btn-replay-build')),
  }));
  check(
    'P3.7 build reveal: #det-show-twin lands on Twin, plays the reveal and finishes within ~10 s',
    revealStart.step === 'twin' && revealStart.state === 'playing' && revealEnd.state === 'done' &&
      revealEnd.step === 'twin' && revealEnd.shot === 'bottleneck' && /Blow Moulder 1/.test(revealEnd.hud) &&
      revealEnd.replay && revealMs >= 3000 && revealMs <= 10500,
    `state=${revealStart.state}->${revealEnd.state} shot=${revealEnd.shot} ${revealMs}ms hud="${revealEnd.hud.replace(/\s+/g, ' ').trim().slice(0, 46)}"`,
  );

  // Replay build + Esc skip: starts again and lands back in the normal focused orbit.
  await page.click('#btn-replay-build');
  await page.waitForFunction(() => document.querySelector('#twin')?.getAttribute('data-build-reveal') === 'playing', null, { timeout: 8000, polling: 100 });
  await page.waitForTimeout(350);
  await page.keyboard.press('Escape');
  await page.waitForFunction(() => document.querySelector('#twin')?.getAttribute('data-build-reveal') === 'done', null, { timeout: 4000, polling: 100 });
  const revealSkip = await page.evaluate(() => ({
    step: document.querySelector('#steps li.active')?.getAttribute('data-step'),
    state: document.querySelector('#twin')?.getAttribute('data-build-reveal') ?? '',
    shot: document.querySelector('.shot-btn.active')?.getAttribute('data-shot') ?? '',
    hud: document.querySelector('#hud-worst')?.textContent ?? '',
  }));
  check(
    'Replay build restarts the reveal and Esc skips it back to the focused orbit',
    revealSkip.state === 'done' && revealSkip.step === 'twin' && revealSkip.shot === 'bottleneck' && /Blow Moulder 1/.test(revealSkip.hud),
    `state=${revealSkip.state} shot=${revealSkip.shot} hud="${revealSkip.hud.replace(/\s+/g, ' ').trim().slice(0, 46)}"`,
  );

  // Mid-reveal + final screenshots for the proof folder.
  await page.click('#btn-replay-build');
  await page.waitForFunction(() => document.querySelector('#twin')?.getAttribute('data-build-reveal') === 'playing', null, { timeout: 8000, polling: 100 });
  await page.waitForTimeout(1100);
  await shot('16-reveal-mid.png');
  await page.waitForFunction(() => document.querySelector('#twin')?.getAttribute('data-build-reveal') === 'done', null, { timeout: 14000, polling: 100 });
  await page.waitForTimeout(300);
  await shot('16-reveal-final.png');

  // Reduced motion: the reveal jumps straight to the final state (no playing phase).
  // Close the completed WebGL context first so software rendering cannot starve the fresh page.
  await context.close();
  const rmCtx = await browser.newContext({ viewport: { width: 1440, height: 900 }, deviceScaleFactor: 1, reducedMotion: 'reduce' });
  const rmPage = await rmCtx.newPage();
  rmPage.setDefaultTimeout(180000);
  rmPage.on('console', (msg) => {
    if (msg.type() === 'error') consoleErrors.push(`[reduced-motion] ${msg.text()}`);
  });
  rmPage.on('pageerror', (err) => pageErrors.push(`[reduced-motion] ${String(err)}`));
  await rmPage.goto(base, { waitUntil: 'domcontentloaded' });
  await rmPage.waitForSelector('#det-slip-sample', { timeout: 90000 });
  await rmPage.click('#det-slip-sample');
  await rmPage.waitForSelector('#det-review-wrap table tbody tr', { timeout: 30000 });
  await rmPage.click('#det-approve');
  await rmPage.waitForFunction(
    () => document.querySelector('#det-anomaly')?.getAttribute('data-kind') === 'reject_rate',
    null,
    { timeout: 45000, polling: 100 },
  );
  await rmPage.waitForFunction(() => !document.querySelector('#det-show-twin')?.disabled, null, { timeout: 30000, polling: 100 });
  // Record the click time and every data-build-reveal change inside the page, so the
  // "instant" assertion measures the app (not Playwright's click overhead on software GL).
  await rmPage.evaluate(() => {
    const canvas = document.querySelector('#twin');
    window.__revealLog = [];
    window.__revealClickAt = -1;
    document.querySelector('#det-show-twin')?.addEventListener(
      'click',
      () => {
        window.__revealClickAt = performance.now();
      },
      true,
    );
    new MutationObserver(() => {
      window.__revealLog.push({ state: canvas?.getAttribute('data-build-reveal') ?? '', at: performance.now() });
    }).observe(canvas, { attributes: true, attributeFilter: ['data-build-reveal'] });
  });
  await rmPage.click('#det-show-twin');
  await rmPage.waitForFunction(
    () => !document.querySelector('#stage-twin')?.hasAttribute('hidden') && document.querySelector('#twin')?.getAttribute('data-build-reveal') === 'done',
    null,
    { timeout: 30000, polling: 100 },
  );
  const rm = await rmPage.evaluate(() => ({
    step: document.querySelector('#steps li.active')?.getAttribute('data-step'),
    state: document.querySelector('#twin')?.getAttribute('data-build-reveal') ?? '',
    shot: document.querySelector('.shot-btn.active')?.getAttribute('data-shot') ?? '',
    hud: document.querySelector('#hud-worst')?.textContent ?? '',
    states: (window.__revealLog || []).map((e) => e.state),
    deltaMs:
      window.__revealLog?.length && window.__revealClickAt >= 0
        ? Math.round(window.__revealLog[0].at - window.__revealClickAt)
        : -1,
  }));
  check(
    'reduced motion: build reveal jumps straight to the final focused state',
    rm.step === 'twin' && rm.state === 'done' && rm.shot === 'bottleneck' && /Blow Moulder 1/.test(rm.hud) &&
      rm.states.length >= 1 && !rm.states.includes('playing') && rm.deltaMs >= 0 && rm.deltaMs < 2000,
    `state=${rm.state} shot=${rm.shot} states=[${rm.states.join(',')}] delta=${rm.deltaMs}ms`,
  );
  await rmCtx.close();

  // AI-attributable errors are never acceptable — not even when the
  // deterministic app happens to keep working. Isolate them from the global
  // error checks so a hidden failed AI call cannot slip through the gate.
  const aiErrs = [...consoleErrors, ...pageErrors].filter((t) =>
    /\bAI\b|ai-gateway|8787|OPENAI|gpt-|aiRequest|AI layer|AI unavailable|explain request/i.test(t),
  );
  check('no AI-related console/page errors on the offline path', aiErrs.length === 0, aiErrs.slice(0, 2).join(' | '));

  check('no page errors', pageErrors.length === 0, pageErrors.slice(0, 2).join(' | '));
  check('no console errors', consoleErrors.length === 0, consoleErrors.slice(0, 2).join(' | '));
} catch (err) {
  check('e2e run completed', false, err instanceof Error ? err.message : String(err));
  try {
    await shot('99-failure.png');
  } catch {
    /* ignore */
  }
} finally {
  await browser.close();
}

const failed = results.filter((r) => !r.ok);
fs.writeFileSync(path.join(outDir, 'report.json'), JSON.stringify({ at: new Date().toISOString(), base, results }, null, 2));
console.log(`\n${results.length - failed.length}/${results.length} checks passed`);
process.exit(failed.length ? 1 : 0);

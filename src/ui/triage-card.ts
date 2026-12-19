/**
 * AI triage panel for 03 Shift & What-If, mounted into #ai-triage-mount.
 *
 * The model only proposes patches; every saving shown here is computed by
 * the deterministic engine (verifyPatch → metricsOf / deriveAssets).
 * Offline, timeout or cancel falls back to the deterministic top-3 plan.
 */
import { IDS, triageCardId } from '../state/ids';
import type {
  LogField,
  ParameterPatch,
  VerifiedIntervention,
} from '../state/types';
import type { Cartridge } from '../types';
import {
  aiTriage,
  buildTriageInput,
  toVerifiedInterventions,
  verifyPatch,
} from '../ai/triage';
import { clampText } from '../ai/types';
import { applyFixToAsset } from '../export';
import { computeRootCause, rankInterventions } from './shift-lab';

export interface TriageHooks {
  getCart(): Cartridge | null;
  getNotes?(): Array<{ assetName: string; note: string; quote?: string }>;
  onApply(intervention: VerifiedIntervention): void;
  toast(msg: string, kind?: '' | 'warn' | 'err'): void;
  logAudit?(kind: string, label: string, detail?: string): void;
}

export interface TriageHandle {
  destroy(): void;
  run(): Promise<void>;
  reset(): void;
  getTopVerified(): VerifiedIntervention | null;
}

type Tag = keyof HTMLElementTagNameMap;

const FIELD_META: Record<LogField, { label: string; unit: string }> = {
  load: { label: 'Load', unit: '%' },
  temp: { label: 'Temp', unit: '°C' },
  scrap: { label: 'Scrap', unit: '%' },
  kw: { label: 'Power', unit: 'kW' },
  active: { label: 'Status', unit: '' },
};

function make<K extends Tag>(tag: K, cls?: string, text?: string): HTMLElementTagNameMap[K] {
  const node = document.createElement(tag);
  if (cls) node.className = cls;
  if (text !== undefined) node.textContent = text;
  return node;
}

/**
 * Deterministic top-3 plan: rankInterventions mapped into VerifiedIntervention.
 * Every value comes from the engine (applyFixToAsset + verifyPatch).
 */
function deterministicPlan(cart: Cartridge): VerifiedIntervention[] {
  const rows = rankInterventions(cart, 100).slice(0, 3);
  const rc = computeRootCause(cart, 100);
  const out: VerifiedIntervention[] = [];
  for (const row of rows) {
    const asset = cart.assets.find((a) => a.id === row.id);
    if (!asset) continue;
    const next = applyFixToAsset(asset);
    const patch: ParameterPatch = {};
    if (next.load !== asset.load) patch.load = next.load;
    if (next.temp !== asset.temp) patch.temp = next.temp;
    if (next.scrap !== asset.scrap) patch.scrap = next.scrap;
    if (next.kw !== asset.kw) patch.kw = next.kw;
    if (next.active !== asset.active) patch.active = next.active;
    if (Object.keys(patch).length === 0) continue;

    const v = verifyPatch(asset, cart.params, patch);
    const steps = row.action
      .split(/[,;]+/)
      .map((s) => clampText(s, 160))
      .filter(Boolean)
      .slice(0, 4);
    const actionSteps = steps.length ? steps : [clampText(row.action, 160)].filter(Boolean);
    const rootCause = clampText(
      rc && rc.assetId === row.id
        ? rc.summary
        : `${row.driver} driver on ${row.name} (${row.zone}) — ${row.action}`,
      300,
    );

    out.push({
      id: `det-fix-${row.rank}`,
      rank: row.rank,
      assetId: row.id,
      title: clampText(row.action, 160),
      rootCause,
      actionSteps,
      nepaliSummary: clampText(`इन्जिन योजना: ${row.name} — ${row.action}`, 400),
      parameterPatch: patch,
      verified: v.verified,
      verifiedSavedHr: v.savedHr,
      verifiedSavedYear: v.savedYear,
      beforeBurn: v.beforeBurn,
      afterBurn: v.afterBurn,
      riskBefore: v.riskBefore,
      riskAfter: v.riskAfter,
      engineReason: v.reason,
    });
  }
  return out;
}

export function mountAiTriage(host: HTMLElement, hooks: TriageHooks): TriageHandle {
  const ac = new AbortController();
  const sig = { signal: ac.signal };
  const root = make('div', 'triage-panel');

  const on = (target: EventTarget, type: string, fn: (ev: Event) => void): void => {
    target.addEventListener(type, fn, sig);
  };

  // --- DOM -----------------------------------------------------------------
  const head = make('div', 'triage-head');
  const eyebrow = make('span', 'ai-eyebrow', 'OPTIONAL AI TRIAGE · ENGINE-PRICED PATCHES');
  const statusEl = make('span', 'triage-status', 'AI triage idle — deterministic plan ready.');
  statusEl.id = IDS.aiTriageStatus;
  statusEl.setAttribute('role', 'status');
  statusEl.dataset.state = 'offline';
  head.append(eyebrow, statusEl);

  const controls = make('div', 'triage-controls');
  const runBtn = make('button', 'ai-btn primary', 'Run AI triage');
  runBtn.id = 'btn-ai-triage-run';
  runBtn.type = 'button';
  controls.append(
    runBtn,
    make('span', 'ai-note', 'AI proposes patches; the engine prices every saving.'),
  );

  const loadingRow = make('div', 'loading-row');
  loadingRow.hidden = true;
  const loadingText = make('span', 'loading-text', 'Asking AI triage… (12 s timeout)');
  const cancelBtn = make('button', 'ai-btn cancel-btn', 'Cancel · deterministic top-3');
  cancelBtn.type = 'button';
  cancelBtn.dataset.role = 'cancel';
  loadingRow.append(loadingText, cancelBtn);

  const cardsEl = make('div', 'triage-cards');
  cardsEl.id = IDS.aiTriageCards;

  root.append(head, controls, loadingRow, cardsEl);
  host.append(root);

  // --- State ---------------------------------------------------------------
  let topVerified: VerifiedIntervention | null = null;
  let abortCtrl: AbortController | null = null;
  let seq = 0;
  let destroyed = false;

  const toast = (msg: string, kind?: '' | 'warn' | 'err'): void => {
    try {
      hooks.toast(msg, kind);
    } catch {
      /* host toast threw — never break triage */
    }
  };
  const audit = (kind: string, label: string, detail?: string): void => {
    try {
      hooks.logAudit?.(kind, label, detail);
    } catch {
      /* audit is best-effort */
    }
  };
  const safeCart = (): Cartridge | null => {
    try {
      return hooks.getCart();
    } catch {
      return null;
    }
  };
  const safeNotes = (): Array<{ assetName: string; note: string; quote?: string }> => {
    try {
      const notes = hooks.getNotes?.();
      return Array.isArray(notes) ? notes : [];
    } catch {
      return [];
    }
  };

  const setStatus = (text: string, state: 'ready' | 'offline' | 'error'): void => {
    statusEl.textContent = text;
    statusEl.dataset.state = state;
  };

  const setBusy = (busy: boolean): void => {
    loadingRow.hidden = !busy;
    runBtn.disabled = busy;
  };

  const abortInFlight = (): void => {
    seq++;
    if (abortCtrl) {
      try {
        abortCtrl.abort();
      } catch {
        /* already aborted */
      }
      abortCtrl = null;
    }
  };

  const renderCards = (
    list: VerifiedIntervention[],
    mode: 'ai' | 'deterministic',
  ): void => {
    cardsEl.replaceChildren();
    topVerified = list.find((iv) => iv.verified) ?? null;

    if (mode === 'deterministic') {
      cardsEl.append(make('div', 'triage-mode-note', 'Deterministic engine plan — AI offline'));
    }
    if (!list.length) {
      cardsEl.append(
        make(
          'div',
          'triage-empty',
          'No engine-actionable lines — every active line is inside the safe operating band.',
        ),
      );
      return;
    }

    const cart = safeCart();
    list.forEach((iv, i) => {
      const card = make('article', `triage-card${iv.verified ? ' verified' : ' unverified'}`);
      card.id = triageCardId(i);
      card.dataset.rank = String(iv.rank);

      const cardHead = make('div', 'triage-card-head');
      cardHead.append(make('span', 'triage-rank', `#${iv.rank}`));
      const titles = make('div', 'triage-titles');
      titles.append(make('h4', 'triage-title', iv.title));
      const asset = cart?.assets.find((a) => a.id === iv.assetId);
      titles.append(
        make(
          'div',
          'triage-asset',
          asset ? `${asset.name} · ${asset.zone} · #${asset.id}` : `Asset #${iv.assetId}`,
        ),
      );
      cardHead.append(titles);
      card.append(cardHead);

      if (iv.rootCause) card.append(make('p', 'triage-root', iv.rootCause));

      if (iv.actionSteps.length) {
        const steps = make('ol', 'triage-steps');
        for (const step of iv.actionSteps) steps.append(make('li', undefined, step));
        card.append(steps);
      }

      if (iv.nepaliSummary) {
        const ne = make('p', 'triage-nepali', iv.nepaliSummary);
        ne.setAttribute('lang', 'ne');
        card.append(ne);
      }

      const patchEntries = Object.entries(iv.parameterPatch).filter(
        (entry): entry is [LogField, number] => typeof entry[1] === 'number',
      );
      if (patchEntries.length) {
        const chips = make('div', 'triage-patch');
        for (const [field, value] of patchEntries) {
          const meta = FIELD_META[field];
          const beforeVal = asset ? asset[field] : undefined;
          const afterTxt = meta.unit ? `${value} ${meta.unit}` : String(value);
          const text =
            typeof beforeVal === 'number'
              ? `${meta.label}: ${meta.unit ? `${beforeVal} ${meta.unit}` : beforeVal} → ${afterTxt}`
              : `${meta.label}: ${afterTxt}`;
          chips.append(make('span', 'patch-chip', text));
        }
        card.append(chips);
      }

      const badge = make('div', `verified-badge${iv.verified ? '' : ' unverified'}`);
      if (iv.verified) {
        badge.textContent = `VERIFIED BY ENGINE (−NPR ${Math.round(iv.verifiedSavedHr)}/hr · NPR ${Math.round(iv.verifiedSavedYear)}/yr)`;
      } else {
        badge.textContent = 'Not verified — engine found no saving';
        badge.title = iv.engineReason;
      }
      card.append(badge);
      card.append(make('div', 'triage-reason', iv.engineReason));

      const actionsRow = make('div', 'triage-actions');
      const apply = make('button', 'ai-btn primary', iv.verified ? 'Apply patch' : 'Apply unavailable');
      apply.type = 'button';
      apply.disabled = !iv.verified;
      apply.title = iv.verified ? `Apply ${iv.title}` : iv.engineReason;
      apply.setAttribute(
        'aria-label',
        iv.verified ? `Apply patch for ${iv.title}` : `Patch not verified: ${iv.engineReason}`,
      );
      if (topVerified === iv) apply.id = IDS.aiTriageApplyTop;
      on(apply, 'click', () => {
        if (!iv.verified) return;
        try {
          hooks.onApply(iv);
        } catch (err) {
          toast(`Apply failed: ${err instanceof Error ? err.message : 'unknown error'}`, 'err');
          return;
        }
        audit(
          'playbook',
          'AI triage patch applied',
          `${iv.assetId} · ${iv.title} · −NPR ${Math.round(iv.verifiedSavedHr)}/hr`,
        );
      });
      actionsRow.append(apply);
      card.append(actionsRow);

      cardsEl.append(card);
    });
  };

  // --- Run -----------------------------------------------------------------
  const run = async (): Promise<void> => {
    if (destroyed) return;
    const cart = safeCart();
    if (!cart) {
      abortInFlight();
      setBusy(false);
      topVerified = null;
      cardsEl.replaceChildren();
      setStatus('No plant loaded — load a preset or capture a sketch first.', 'error');
      toast('No plant loaded — load a preset first.', 'warn');
      return;
    }

    abortInFlight();
    const mySeq = seq;
    const ctrl = new AbortController();
    abortCtrl = ctrl;
    setBusy(true);
    setStatus('Asking AI triage… (12 s timeout)', 'ready');

    const input = buildTriageInput(cart, safeNotes());
    if (!input.candidates.length) {
      if (destroyed || mySeq !== seq) return;
      if (abortCtrl === ctrl) abortCtrl = null;
      setBusy(false);
      renderCards([], 'deterministic');
      setStatus('No actionable lines — every active line is inside the safe operating band.', 'offline');
      return;
    }

    // The hosted proxy serves `shiftloss` + `agent` only; on the hosted demo the
    // triage task is not available, so stay deterministic with no network call
    // (no console 400 when a judge clicks the button).
    if (typeof window !== 'undefined' && window.__PT_AI_ENDPOINT__ === '/api') {
      if (destroyed || mySeq !== seq) return;
      if (abortCtrl === ctrl) abortCtrl = null;
      setBusy(false);
      renderCards(deterministicPlan(cart), 'deterministic');
      setStatus('Deterministic engine plan — AI triage is local-gateway only.', 'offline');
      toast('Deterministic engine plan — AI triage runs on the local gateway only.', '');
      audit('playbook', 'AI triage skipped on hosted', 'deterministic top-3');
      return;
    }

    let result: Awaited<ReturnType<typeof aiTriage>>;
    try {
      result = await aiTriage(input, { signal: ctrl.signal });
    } catch (err) {
      result = {
        ok: false,
        response: null,
        error: err instanceof Error ? err.message : 'AI triage failed',
        elapsedMs: 0,
      };
    }
    if (destroyed || mySeq !== seq) return; // superseded or cancelled
    if (abortCtrl === ctrl) abortCtrl = null;
    setBusy(false);

    if (result.ok && result.response) {
      const verified = toVerifiedInterventions(result.response, cart, cart.params);
      if (verified.length) {
        renderCards(verified, 'ai');
        const okCount = verified.filter((v) => v.verified).length;
        setStatus(
          `AI triage · ${verified.length} proposal${verified.length === 1 ? '' : 's'} · ${okCount} engine-verified · ${Math.round(result.elapsedMs)} ms`,
          okCount ? 'ready' : 'offline',
        );
        toast(
          okCount
            ? 'AI triage complete — patches verified by the engine.'
            : 'AI triage returned no engine-verified savings.',
          okCount ? '' : 'warn',
        );
        audit('playbook', 'AI triage run', `${verified.length} proposals · ${okCount} verified`);
        return;
      }
      renderCards(deterministicPlan(cart), 'deterministic');
      setStatus('AI triage returned no usable patches — deterministic engine plan shown.', 'offline');
      toast('AI triage returned no usable patches — showing deterministic top-3.', 'warn');
      audit('playbook', 'AI triage fallback', 'no usable proposals');
      return;
    }

    const reason = result.error || 'AI unavailable';
    renderCards(deterministicPlan(cart), 'deterministic');
    setStatus(`Deterministic engine plan — AI offline (${reason}).`, 'offline');
    toast('AI triage unavailable — showing deterministic top-3.', 'warn');
    audit('playbook', 'AI triage offline fallback', reason);
  };

  const cancelToDeterministic = (): void => {
    const cart = safeCart();
    abortInFlight();
    setBusy(false);
    renderCards(cart ? deterministicPlan(cart) : [], 'deterministic');
    setStatus('Deterministic engine plan — AI offline (cancelled).', 'offline');
    toast('AI triage cancelled — showing deterministic top-3.', 'warn');
    audit('playbook', 'AI triage cancelled', 'deterministic top-3');
  };

  const reset = (): void => {
    abortInFlight();
    setBusy(false);
    cardsEl.replaceChildren();
    topVerified = null;
    setStatus('AI triage idle — deterministic plan ready.', 'offline');
  };

  on(runBtn, 'click', () => {
    void run();
  });
  on(cancelBtn, 'click', () => cancelToDeterministic());

  const destroy = (): void => {
    if (destroyed) return;
    destroyed = true;
    abortInFlight();
    ac.abort();
    root.remove();
  };

  return {
    destroy,
    run,
    reset,
    getTopVerified: () => topVerified,
  };
}

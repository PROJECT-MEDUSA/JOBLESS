/**
 * Local, append-only audit trail. Stored on this device only (localStorage);
 * every helper is best-effort and never throws into a user action.
 */

export interface AuditEvent {
  at: string;
  kind: 'capture' | 'correct' | 'param' | 'playbook' | 'import' | 'export' | 'reset';
  label: string;
  detail?: string;
}

const STORAGE_KEY = 'paper-twin-audit-v1';
const MAX_EVENTS = 100;
const KINDS: ReadonlyArray<AuditEvent['kind']> = ['capture', 'correct', 'param', 'playbook', 'import', 'export', 'reset'];

function storage(): Storage | null {
  try {
    if (typeof localStorage === 'undefined') return null;
    return localStorage;
  } catch {
    return null;
  }
}

function isEvent(v: unknown): v is AuditEvent {
  if (!v || typeof v !== 'object') return false;
  const rec = v as Record<string, unknown>;
  return (
    typeof rec.at === 'string' &&
    typeof rec.kind === 'string' &&
    (KINDS as string[]).includes(rec.kind) &&
    typeof rec.label === 'string' &&
    (rec.detail === undefined || typeof rec.detail === 'string')
  );
}

function readEvents(): AuditEvent[] {
  const store = storage();
  if (!store) return [];
  try {
    const raw = store.getItem(STORAGE_KEY);
    if (!raw) return [];
    const parsed: unknown = JSON.parse(raw);
    if (!Array.isArray(parsed)) return [];
    return parsed.filter(isEvent).slice(-MAX_EVENTS).map((e) => ({ ...e }));
  } catch {
    return [];
  }
}

function writeEvents(events: AuditEvent[]): void {
  const store = storage();
  if (!store) return;
  try {
    store.setItem(STORAGE_KEY, JSON.stringify(events.slice(-MAX_EVENTS)));
  } catch {
    /* quota / privacy mode — audit is best-effort */
  }
}

function notify(): void {
  try {
    if (typeof window !== 'undefined' && typeof window.dispatchEvent === 'function') {
      window.dispatchEvent(new CustomEvent('pt:audit'));
    }
  } catch {
    /* non-browser environment */
  }
}

/** Append one event (capped at the last 100) and notify listeners via `pt:audit`. */
export function auditAdd(kind: AuditEvent['kind'], label: string, detail?: string): AuditEvent {
  const ev: AuditEvent = {
    at: new Date().toISOString(),
    kind,
    label: String(label ?? '').slice(0, 160),
  };
  if (detail !== undefined && String(detail).length) ev.detail = String(detail).slice(0, 400);
  const list = readEvents();
  list.push(ev);
  writeEvents(list);
  notify();
  return { ...ev };
}

/** Oldest → newest snapshot of the stored events. */
export function auditList(): AuditEvent[] {
  return readEvents();
}

/** Remove the stored trail and notify listeners. */
export function auditClear(): void {
  const store = storage();
  if (store) {
    try {
      store.removeItem(STORAGE_KEY);
    } catch {
      /* ignore */
    }
  }
  notify();
}

/** Plain-text rendering of the trail, one event per line. */
export function auditText(): string {
  return readEvents()
    .map((e) => `${e.at} [${e.kind}] ${e.label}${e.detail ? ` — ${e.detail}` : ''}`)
    .join('\n');
}

export function auditCount(): number {
  return readEvents().length;
}

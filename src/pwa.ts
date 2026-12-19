/**
 * Paper Twin — PWA glue: standalone detection, install-prompt capture,
 * online/offline reporting, and service-worker registration (production only).
 *
 * Loaded directly from index.html (auto-boot) and safe to call again from the UI:
 * listeners and the service worker are registered at most once, and handlers are
 * merged so the latest consumer wins per callback.
 */

type InstallFn = () => Promise<void>;

interface BeforeInstallPromptEvent extends Event {
  readonly platforms?: string[];
  readonly userChoice: Promise<{ outcome: 'accepted' | 'dismissed'; platform: string }>;
  prompt(): Promise<void>;
}

export interface PwaHandlers {
  onInstallReady?: (install: InstallFn) => void;
  onOffline?: (offline: boolean) => void;
}

let deferredPrompt: BeforeInstallPromptEvent | null = null;
let installFn: InstallFn | null = null;
let activeHandlers: PwaHandlers = {};
let listenersBound = false;
let swRequested = false;

/** True when running as an installed PWA (display-mode standalone, or iOS navigator.standalone). */
export function isStandalone(): boolean {
  if (typeof window === 'undefined') return false;
  try {
    if (typeof window.matchMedia === 'function' && window.matchMedia('(display-mode: standalone)').matches) {
      return true;
    }
  } catch {
    /* matchMedia unavailable — fall through to navigator.standalone */
  }
  const nav = typeof navigator !== 'undefined' ? (navigator as Navigator & { standalone?: boolean }) : undefined;
  return nav?.standalone === true;
}

function clearPrompt(evt?: BeforeInstallPromptEvent): void {
  if (evt === undefined || deferredPrompt === evt) {
    deferredPrompt = null;
    installFn = null;
  }
}

function bindListeners(): void {
  if (listenersBound || typeof window === 'undefined') return;
  listenersBound = true;

  window.addEventListener('beforeinstallprompt', (event) => {
    event.preventDefault();
    const evt = event as BeforeInstallPromptEvent;
    deferredPrompt = evt;
    let used = false;
    const install: InstallFn = async () => {
      if (used || deferredPrompt !== evt) return;
      used = true;
      try {
        await evt.prompt();
        await evt.userChoice;
      } catch {
        /* prompt can only be shown once, or may be rejected — never throw at the UI */
      } finally {
        clearPrompt(evt);
      }
    };
    installFn = install;
    activeHandlers.onInstallReady?.(install);
  });

  window.addEventListener('appinstalled', () => {
    clearPrompt();
  });

  const report = (): void => {
    activeHandlers.onOffline?.(!navigator.onLine);
  };
  window.addEventListener('online', report);
  window.addEventListener('offline', report);
}

function registerServiceWorker(): void {
  if (swRequested || typeof navigator === 'undefined' || !('serviceWorker' in navigator)) return;
  swRequested = true;
  try {
    navigator.serviceWorker.register('/sw.js').catch(() => {
      /* private mode / insecure origin / blocked storage — the app still works online */
    });
  } catch {
    /* ignore */
  }
}

/**
 * Wire PWA behaviour. Safe to call in any environment (no-op without `window`).
 * - registers /sw.js in production builds
 * - forwards `beforeinstallprompt` as `onInstallReady(install)`
 * - reports connectivity now and on every `online` / `offline` event
 */
export function initPwa(handlers: PwaHandlers = {}): void {
  if (typeof window === 'undefined') return;
  activeHandlers = { ...activeHandlers, ...handlers };
  bindListeners();
  if (import.meta.env.PROD) registerServiceWorker();
  activeHandlers.onOffline?.(!navigator.onLine);
  if (installFn) activeHandlers.onInstallReady?.(installFn);
}

// Auto-boot when loaded as a module from index.html; the UI can still call initPwa() with handlers.
if (typeof window !== 'undefined') initPwa();

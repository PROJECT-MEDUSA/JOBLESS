/* Paper Twin service worker — dependency-free, offline-first app shell.
 *
 * Strategy
 *  - install : precache the shell (/, /index.html, /manifest.webmanifest, icons, samples),
 *              then discover the built hashed assets (JS/CSS/fonts/template xlsx) from the
 *              HTML/CSS/JS and cache them too, so the very first offline reload works.
 *  - activate: drop caches from older versions, claim open clients.
 *  - fetch   : same-origin GET only, never sw.js itself.
 *              navigations -> network-first, fall back to cached /index.html (or /)
 *              /samples/*  -> network-first, fall back to cache (fresh demo fixtures)
 *              /api/*      -> never intercepted (the hosted AI proxy + health probe must be live)
 *              everything else -> cache-first, populate on miss, fall back to cache on error.
 *
 * Bump VERSION whenever public/ (unhashed) files or the shell change.
 */
const VERSION = 'paper-twin-v6';
const CACHE_NAME = VERSION;
const SW_PATH = new URL(self.location.href).pathname;
const ORIGIN = self.location.origin;
const ROOT_URL = ORIGIN + '/';
const INDEX_URL = ORIGIN + '/index.html';

const CORE = ['/', '/index.html', '/manifest.webmanifest', '/icons/icon.svg', '/icons/icon-192.png', '/icons/icon-512.png', '/icons/apple-touch-icon.png'];
const PUBLIC_EXTRA = [
  '/samples/sketch_pet.png',
  '/samples/sketch_cold.png',
  '/samples/sketch_campus.png',
  '/samples/card_pet.png',
  '/samples/card_cold.png',
  '/samples/card_campus.png',
  '/samples/pet_shift_messy.csv',
  '/samples/coldchain_shift_messy.csv',
  '/samples/campus_power_messy.csv',
  '/samples/factory/works_shift_messy.csv',
  '/samples/factory/sources.json',
  '/samples/sketch_judge.png',
  '/samples/card_judge.png',
  '/samples/judge_shift_messy.csv',
  // Shift Loss Detective fixtures. Some demo datasets may not exist yet; the
  // precache loop below skips any non-ok response, so a 404 is non-fatal.
  '/samples/detective/night_shift_slip.svg',
  '/samples/detective/night_shift.json',
  '/samples/detective/morning_baseline.json',
  '/samples/detective/demo_baselines/night_1.json',
  '/samples/detective/demo_baselines/night_2.json',
  '/samples/detective/demo_baselines/night_3.json',
  '/samples/detective/next_night_shift.json',
  '/samples/detective/next_night_shift_slip.svg',
  '/knowledge/plant_sources.json',
];
const MAX_DISCOVERY = 160;

function resolveUrl(raw, base) {
  try {
    const abs = new URL(raw, base || ROOT_URL);
    if (abs.origin !== ORIGIN) return null;
    if (abs.pathname === SW_PATH || abs.pathname.endsWith('/sw.js')) return null;
    return abs.href;
  } catch (err) {
    return null;
  }
}

function offlineResponse() {
  return new Response('Offline — this resource has not been cached yet. Reconnect once and reload.', {
    status: 503,
    statusText: 'Offline',
    headers: { 'Content-Type': 'text/plain; charset=utf-8' },
  });
}

/**
 * Fetch and cache the core shell plus every same-origin asset referenced by the
 * HTML, CSS and JS bundles. Never throws; individual misses are skipped.
 */
async function precache(cache) {
  const seen = new Set();
  const queue = [];
  const enqueue = (raw, base) => {
    if (!raw) return;
    const href = resolveUrl(raw, base);
    if (!href || seen.has(href)) return;
    if (queue.length >= MAX_DISCOVERY) return;
    seen.add(href);
    queue.push(href);
  };

  for (const path of CORE) enqueue(path, ROOT_URL);
  for (const path of PUBLIC_EXTRA) enqueue(path, ROOT_URL);

  let processed = 0;
  while (processed < queue.length) {
    const url = queue[processed++];
    let res;
    try {
      res = await fetch(url, { cache: 'reload' });
    } catch (err) {
      continue;
    }
    if (!res || !res.ok) continue;

    const path = new URL(url).pathname;
    const type = (res.headers.get('content-type') || '').toLowerCase();
    const isHtml = type.includes('text/html') || path === '/' || path.endsWith('.html');
    const isCss = type.includes('text/css') || path.endsWith('.css');
    const isJs = type.includes('javascript') || path.endsWith('.js') || path.endsWith('.mjs');

    let text = null;
    if (isHtml || isCss || isJs) {
      try {
        text = await res.clone().text();
      } catch (err) {
        text = null;
      }
    }

    try {
      await cache.put(url, res.clone());
    } catch (err) {
      /* quota / opaque response — ignore */
    }

    if (!text) continue;
    let match;
    if (isHtml) {
      const re = /(?:src|href)\s*=\s*["']([^"']+)["']/gi;
      while ((match = re.exec(text))) enqueue(match[1], url);
    } else if (isCss) {
      const re = /url\(\s*["']?([^"')]+)["']?\s*\)/gi;
      while ((match = re.exec(text))) enqueue(match[1], url);
    } else if (isJs) {
      // Built bundles reference hashed siblings as "./chunk-xxxx.js", "assets/foo-xxxx.xlsx"
      // (via new URL(..., import.meta.url)) or "samples/sketch_pet.png".
      const re = /["']((?:\.\/|\/)?(?:assets\/|samples\/|icons\/)?[A-Za-z0-9_./-]+\.(?:js|mjs|css|woff2?|xlsx|png|svg|webmanifest))["']/g;
      while ((match = re.exec(text))) {
        const ref = match[1];
        if (/^(?:assets|samples|icons)\//.test(ref)) enqueue('/' + ref, ROOT_URL);
        else enqueue(ref, url);
      }
    }
  }
}

self.addEventListener('install', (event) => {
  event.waitUntil(
    (async () => {
      try {
        const cache = await caches.open(CACHE_NAME);
        await precache(cache);
      } catch (err) {
        /* caching is best-effort; never block installation */
      }
      try {
        await self.skipWaiting();
      } catch (err) {
        /* ignore */
      }
    })(),
  );
});

self.addEventListener('activate', (event) => {
  event.waitUntil(
    (async () => {
      try {
        const keys = await caches.keys();
        await Promise.all(keys.filter((key) => key !== CACHE_NAME).map((key) => caches.delete(key)));
      } catch (err) {
        /* ignore */
      }
      try {
        await self.clients.claim();
      } catch (err) {
        /* ignore */
      }
    })(),
  );
});

async function openCache() {
  try {
    return await caches.open(CACHE_NAME);
  } catch (err) {
    return null;
  }
}

async function networkFirst(request) {
  const cache = await openCache();
  try {
    const res = await fetch(request);
    if (cache && res && res.ok && res.status === 200) {
      try {
        await cache.put(INDEX_URL, res.clone());
      } catch (err) {
        /* ignore */
      }
    }
    return res;
  } catch (err) {
    if (cache) {
      try {
        const hit = (await cache.match(INDEX_URL)) || (await cache.match(ROOT_URL));
        if (hit) return hit;
      } catch (matchErr) {
        /* ignore */
      }
    }
    return offlineResponse();
  }
}

async function cacheFirst(request) {
  const cache = await openCache();
  if (cache) {
    try {
      const hit = await cache.match(request);
      if (hit) return hit;
    } catch (err) {
      /* ignore */
    }
  }
  try {
    const res = await fetch(request);
    if (cache && res && res.ok && res.status === 200) {
      try {
        await cache.put(request, res.clone());
      } catch (err) {
        /* ignore */
      }
    }
    return res;
  } catch (err) {
    if (cache) {
      try {
        const hit = await cache.match(request);
        if (hit) return hit;
      } catch (matchErr) {
        /* ignore */
      }
    }
    return offlineResponse();
  }
}

/**
 * Network-first for /samples/* so demo fixtures stay fresh when online; the
 * cached copy (populated at install or on a previous miss) is the offline
 * fallback. A failed fetch never throws out of the handler.
 */
async function samplesNetworkFirst(request) {
  const cache = await openCache();
  try {
    const res = await fetch(request);
    if (cache && res && res.ok && res.status === 200) {
      try {
        await cache.put(request, res.clone());
      } catch (err) {
        /* ignore */
      }
    }
    return res;
  } catch (err) {
    if (cache) {
      try {
        const hit = await cache.match(request);
        if (hit) return hit;
      } catch (matchErr) {
        /* ignore */
      }
    }
    return offlineResponse();
  }
}

self.addEventListener('fetch', (event) => {
  const request = event.request;
  if (request.method !== 'GET') return;

  let url;
  try {
    url = new URL(request.url);
  } catch (err) {
    return;
  }
  if (url.origin !== ORIGIN) return;
  if (url.pathname === SW_PATH || url.pathname.endsWith('/sw.js')) return;

  if (request.mode === 'navigate') {
    event.respondWith(networkFirst(request));
    return;
  }
  if (url.pathname.startsWith('/samples/')) {
    event.respondWith(samplesNetworkFirst(request));
    return;
  }
  // Never cache or intercept the hosted AI API (POST is skipped above; GET health must be live).
  if (url.pathname.startsWith('/api/')) return;
  event.respondWith(cacheFirst(request));
});

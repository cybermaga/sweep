// SWEEP receiver service worker: versioned, atomic precache; cache-first offline.
// Paths are relative to the worker's scope so the same receiver runs at https://<lan>:8445/receive
// and embedded in the console at http://127.0.0.1:8091/phone/receive.
const VERSION = 'sweep-receiver-v33';   // Refresh the complete EN/DE receiver and compact field workspace atomically.
const PRECACHE = [
  'receive', 'receiver.webmanifest', 'r/app.js', 'r/v4.js', 'r/v4.css', 'r/v5.css', 'r/worklet.js', 'r/receiver.css', 'r/icon.svg',
  'js/sweep-core.js', 'js/safe-dom.js', 'vendor/ggwave.js', 'vendor/jsQR.js', 'manifests/index.json', 'r/v10.js', 'r/floor.js', 'r/floor.css', 'r/rx-atlas.js', 'r/rx-atlas.css', 'r/fonts/barlow-condensed-bold.woff2', 'js/sweep-route.js', 'vendor/qrcode.js',
  'profiles/policy.json', 'profiles/delta-campus-12.json', 'profiles/campus-12.json', 'profiles/a320-mro-12.json', 'profiles/power-block-26.json', 'profiles/training-8.json', 'profiles/hotel-12.json', 'profiles/kalle-code-1og-16.json', 'profiles/kalle-code-1og-full.json', 'profiles/kalle-code-1og-groups-16.json', 'profiles/kalle-code-1og-rehearsal-16.json',
  'manifests/delta-campus-12.json', 'manifests/campus-12.json', 'manifests/a320-mro-12.json', 'manifests/power-block-26.json', 'manifests/training-8.json', 'manifests/hotel-12.json', 'manifests/kalle-code-1og-16.json', 'manifests/kalle-code-1og-full.json', 'manifests/kalle-code-1og-groups-16.json', 'manifests/kalle-code-1og-rehearsal-16.json',
];
const abs = (u) => new URL(u, self.registration.scope).href;

self.addEventListener('install', (e) => {
  // cache.addAll is atomic: if any request fails, nothing is cached and install fails
  e.waitUntil(caches.open(VERSION).then((c) => c.addAll(PRECACHE.map((u) => new Request(abs(u), { cache: 'reload' })))).then(() => self.skipWaiting()));
});

self.addEventListener('activate', (e) => {
  e.waitUntil(caches.keys().then((keys) => Promise.all(keys.filter((k) => /^sweep-receiver-v\d+$/.test(k) && k !== VERSION).map((k) => caches.delete(k)))).then(() => self.clients.claim()));
});

self.addEventListener('fetch', (e) => {
  if (e.request.method !== 'GET') return;
  const url = new URL(e.request.url);
  if (url.origin !== self.location.origin || !url.href.startsWith(self.registration.scope)) return;
  e.respondWith(caches.open(VERSION).then(async (c) => {
    const hit = await c.match(url.origin + url.pathname);
    if (hit) return hit;
    try {                                                       // network only for this origin (checked above); same method and headers
      return await fetch(url.href, { method: 'GET', headers: e.request.headers, credentials: 'same-origin', cache: e.request.cache === 'only-if-cached' ? 'default' : e.request.cache });
    } catch { return new Response('offline', { status: 503, headers: { 'Content-Type': 'text/plain' } }); }
  }));
});

self.addEventListener('message', async (e) => {
  if (!e.data || e.data.type !== 'precache-status') return;
  const c = await caches.open(VERSION);
  const missing = [];
  for (const u of PRECACHE) if (!(await c.match(abs(u)))) missing.push(u);
  e.source.postMessage({ type: 'precache-status', version: VERSION, total: PRECACHE.length, missing });
});

// ---------------- Round 11 · lock-screen building alarm (VAPID Web Push, RFC 8291/8292)
self.addEventListener('push', (e) => {
  let d = {}; try { d = e.data ? e.data.json() : {}; } catch { d = { body: e.data && e.data.text() }; }
  e.waitUntil(self.registration.showNotification(d.title || '🚨 DELTA CAMPUS ALARM', {
    body: d.body || 'Tap to open your offline escape route', tag: 'sweep-alarm', requireInteraction: true, renotify: true,
    icon: 'r/icon.svg', badge: 'r/icon.svg', data: { url: new URL('receive?alarm=1', self.registration.scope).href } }));
});
self.addEventListener('notificationclick', (e) => {
  e.notification.close();
  const url = (e.notification.data && e.notification.data.url) || new URL('receive', self.registration.scope).href;
  e.waitUntil(self.clients.matchAll({ type: 'window', includeUncontrolled: true }).then((list) => {
    for (const c of list) if (c.url.startsWith(self.registration.scope) && 'focus' in c) { c.postMessage({ type: 'sweep-alarm-open' }); return c.focus(); }
    return self.clients.openWindow(url);
  }));
});

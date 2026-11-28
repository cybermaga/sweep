const releaseId = '__RELEASE_ID__';
const files = /* RELEASE_FILES */ null;
const scope = self.registration.scope;
const prefix = 'sweep-optical:' + scope + ':';
const cacheName = prefix + releaseId;
const url = name => new URL(name, scope).href;
const hex = data => Array.from(new Uint8Array(data), n => n.toString(16).padStart(2, '0')).join('');

self.addEventListener('install', event => event.waitUntil((async () => {
  const cache = await caches.open(cacheName);
  try {
    await Promise.all(Object.entries(files).map(async ([name, sha]) => {
      if (!Object.prototype.hasOwnProperty.call(files, name) || /^[a-z]+:|^\/\/|\.\.|\\/i.test(name)) throw new Error('Not a release file');
      const target = new URL(url(name));                                   // release-manifest names only, inside this receiver scope
      if (target.origin !== new URL(scope).origin || !target.href.startsWith(scope)) throw new Error('Release file outside this receiver');
      const response = await fetch(target.href, {cache: 'reload', credentials: 'omit', redirect: 'error'});
      if (!response.ok || hex(await crypto.subtle.digest('SHA-256', await response.clone().arrayBuffer())) !== sha) {
        throw new Error('Incomplete or mismatched receiver release');
      }
      await cache.put(target.href, response);
    }));
    await self.skipWaiting();
  } catch (error) {
    await caches.delete(cacheName);
    throw error;
  }
})()));
self.addEventListener('activate', event => event.waitUntil((async () => {
  for (const key of await caches.keys()) if (key.startsWith(prefix) && key !== cacheName) await caches.delete(key);
  await self.clients.claim();
})()));
self.addEventListener('fetch', event => {
  const address = new URL(event.request.url);
  if (event.request.method !== 'GET' || !address.href.startsWith(scope)) return;
  const name = address.origin + address.pathname === scope ? 'index.html' : address.pathname.slice(new URL(scope).pathname.length);
  if (!Object.prototype.hasOwnProperty.call(files,name)) return;
  event.respondWith(caches.open(cacheName).then(cache => cache.match(url(name))).then(response =>
    response || new Response('Offline preparation incomplete', {status: 503})));
});
self.addEventListener('message', event => {
  if (event.data !== 'verify-cache' || !event.ports[0]) return;
  event.waitUntil((async () => {
    const cache = await caches.open(cacheName);
    const entries = await Promise.all(Object.keys(files).map(name => cache.match(url(name))));
    event.ports[0].postMessage({releaseId, complete: entries.every(Boolean)});
  })());
});

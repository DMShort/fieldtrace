// Fieldtrace service worker: keeps the app itself on the device so it opens with no signal.
// Data is handled by the app (src/lib/offline.ts), not here: API calls pass straight through.
const SHELL = 'ft-shell-v1';
const CORE = ['/', '/index.html', '/manifest.webmanifest', '/favicon.svg', '/icon-192.png'];

// On install, save the app shell plus the built JS/CSS that index.html points at.
self.addEventListener('install', (e) => {
  e.waitUntil((async () => {
    const c = await caches.open(SHELL);
    await c.addAll(CORE);
    const html = await (await c.match('/index.html')).text();
    const assets = [...html.matchAll(/(?:src|href)="(\/assets\/[^"]+)"/g)].map((m) => m[1]);
    await c.addAll(assets);
    await self.skipWaiting();
  })());
});
self.addEventListener('activate', (e) => {
  e.waitUntil(caches.keys().then((ks) => Promise.all(ks.filter((k) => k.startsWith('ft-shell-') && k !== SHELL).map((k) => caches.delete(k))))
    .then(() => self.clients.claim()));
});

const isApi = (u) => /^\/(rest|auth|storage|functions|realtime)\/v1\//.test(u.pathname);

self.addEventListener('fetch', (e) => {
  const req = e.request;
  if (req.method !== 'GET') return;
  const url = new URL(req.url);
  if (url.origin !== location.origin || isApi(url)) return;

  // Pages: network first (always the newest app), the saved copy when offline.
  if (req.mode === 'navigate') {
    e.respondWith(fetch(req).then((res) => {
      if (res.ok) { const c = res.clone(); caches.open(SHELL).then((s) => s.put('/index.html', c)); }
      return res;
    }).catch(() => caches.match('/index.html')));
    return;
  }
  // config.json: network first, saved copy offline.
  if (url.pathname === '/config.json') {
    e.respondWith(fetch(req).then((res) => {
      if (res.ok) { const c = res.clone(); caches.open(SHELL).then((s) => s.put(req, c)); }
      return res;
    }).catch(() => caches.match(req).then((r) => r || new Response('{}', { status: 404 }))));
    return;
  }
  // Built files have the content hash in their names, so a saved copy is always right.
  e.respondWith(caches.match(req).then((hit) => hit || fetch(req).then((res) => {
    if (res.ok && (url.pathname.startsWith('/assets/') || /\.(svg|png|webmanifest|woff2?)$/.test(url.pathname))) {
      const c = res.clone(); caches.open(SHELL).then((s) => s.put(req, c));
    }
    return res;
  })));
});

// MLS Attendance service worker.
// Network-first for app files, so every update reaches phones on the next open.
const CACHE = 'mls-shell-v3';
const SHELL = ['./', 'index.html', 'styles.css?v=3', 'app.js?v=3', 'config.js?v=3',
  'manifest.webmanifest', 'icons/icon-192.png', 'icons/icon-512.png', 'icons/logo-white.png'];

self.addEventListener('install', (e) => {
  e.waitUntil(caches.open(CACHE).then((c) => c.addAll(SHELL)).then(() => self.skipWaiting()));
});

self.addEventListener('activate', (e) => {
  e.waitUntil(caches.keys()
    .then((keys) => Promise.all(keys.filter((k) => k !== CACHE).map((k) => caches.delete(k))))
    .then(() => self.clients.claim()));
});

self.addEventListener('fetch', (e) => {
  const url = new URL(e.request.url);
  if (e.request.method !== 'GET' || url.origin !== self.location.origin) return; // never cache data/API
  e.respondWith(
    fetch(url.href, { cache: 'no-cache', credentials: 'same-origin' })
      .then((res) => {
        if (!res.ok) throw new Error('bad response');
        const copy = res.clone();
        caches.open(CACHE).then((c) => c.put(e.request, copy));
        return res;
      })
      .catch(() => caches.match(e.request).then((r) => r || caches.match('index.html')))
  );
});

self.addEventListener('push', (e) => {
  let data = {};
  try { data = e.data ? e.data.json() : {}; } catch (_) { data = { body: e.data && e.data.text() }; }
  // Shown by the phone even when the app is closed; uses the phone's default sound and vibration.
  e.waitUntil(self.registration.showNotification(data.title || 'Mr Lazy Studio', {
    body: data.body || '', icon: 'icons/icon-192.png', badge: 'icons/logo-white.png',
    tag: data.tag ? `mls-${data.tag}-${Date.now()}` : undefined, renotify: true, silent: false,
    vibrate: [180, 80, 180], timestamp: Date.now(), data: { url: data.url || './' }
  }));
});

self.addEventListener('notificationclick', (e) => {
  e.notification.close();
  e.waitUntil(self.clients.matchAll({ type: 'window', includeUncontrolled: true }).then((list) => {
    for (const c of list) { if ('focus' in c) return c.focus(); }
    return self.clients.openWindow(e.notification.data.url || './');
  }));
});

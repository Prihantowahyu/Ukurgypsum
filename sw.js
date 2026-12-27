const SIMPANAN = 'gypsum-v1';
const BERKAS = ['./', 'index.html', 'manifest.json', 'icon-192.png', 'icon-512.png'];
self.addEventListener('install', e => {
  e.waitUntil(caches.open(SIMPANAN).then(c => c.addAll(BERKAS)).then(() => self.skipWaiting()));
});
self.addEventListener('activate', e => e.waitUntil(self.clients.claim()));
// Ambil versi terbaru dulu; pakai simpanan kalau tidak ada internet.
self.addEventListener('fetch', e => {
  if (e.request.method !== 'GET' || !e.request.url.startsWith(self.registration.scope)) return;
  e.respondWith(
    fetch(e.request).then(res => {
      if (res.ok) { const salin = res.clone(); caches.open(SIMPANAN).then(c => c.put(e.request, salin)); }
      return res;
    }).catch(() => caches.match(e.request, { ignoreSearch: true }))
  );
});

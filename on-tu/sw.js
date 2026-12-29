// Giữ một bản của trang ôn từ để mở được khi mất mạng (v14.5.1). Có mạng thì luôn lấy bản mới. Không đụng tới dữ liệu Google.
const NAME = 'ontu-1';
const FILES = ['./', 'app.css', 'app.js', 'icon.png', 'app.webmanifest', 'privacy.html', '../notes.css', '../notes-review.js', '../lib/notes.js', '../lib/notesync.js', '../lib/noteui.js'];
self.addEventListener('install', (e) => { self.skipWaiting(); e.waitUntil(caches.open(NAME).then((c) => c.addAll(FILES))); });
self.addEventListener('activate', (e) => e.waitUntil(self.clients.claim()));
self.addEventListener('fetch', (e) => {
  const u = new URL(e.request.url);
  if (e.request.method !== 'GET' || u.origin !== location.origin) return;
  const key = u.origin + u.pathname; // bỏ ?c=… để không lưu Client ID vào bản nhớ
  e.respondWith((async () => {
    const c = await caches.open(NAME);
    try {
      const r = await fetch(e.request, { cache: 'no-cache' });
      if (r.ok) await c.put(key, r.clone());
      return r;
    } catch (err) {
      const old = await c.match(key);
      if (old) return old;
      throw err;
    }
  })());
});

// Service worker: rende l'app utilizzabile completamente offline.
// Strategia "cache prima": l'app si apre subito dalla memoria del telefono
// (anche senza rete o con segnale scarso) e si aggiorna in background quando c'è rete.
// Cambia VERSION ad ogni rilascio per forzare l'aggiornamento.
const VERSION = 'trainone-v10';
const IMG_CACHE = 'trainone-img';
const ASSETS = [
  './',
  'index.html',
  'style.css',
  'config.js',
  'app.js',
  'editor/',
  'editor/index.html',
  'editor/editor.css',
  'editor/editor.js',
  'editor/scheda-full-body.json',
  'esempio.json',
  'manifest.webmanifest',
  'icons/apple-touch-icon.png',
  'icons/icon-192.png',
  'icons/icon-512.png',
];

self.addEventListener('install', (e) => {
  e.waitUntil(
    caches.open(VERSION)
      .then((c) => c.addAll(ASSETS.map((u) => new Request(u, { cache: 'reload' }))))
      .then(() => self.skipWaiting())
  );
});

self.addEventListener('activate', (e) => {
  e.waitUntil(
    caches.keys()
      .then((keys) => Promise.all(keys.filter((k) => k !== VERSION && k !== IMG_CACHE).map((k) => caches.delete(k))))
      .then(() => self.clients.claim())
  );
});

self.addEventListener('fetch', (e) => {
  const req = e.request;
  if (req.method !== 'GET') return;
  const url = new URL(req.url);

  // Immagini degli esercizi (anche da altri siti): una volta viste restano disponibili offline
  if (req.destination === 'image' && url.origin !== location.origin) {
    e.respondWith(
      caches.open(IMG_CACHE).then((c) => c.match(req).then((hit) => hit || fetch(req).then((res) => {
        c.put(req, res.clone());
        return res;
      })))
    );
    return;
  }

  if (url.origin !== location.origin) return;

  // File dell'app: risposta immediata dalla cache + aggiornamento in background
  e.respondWith(
    caches.open(VERSION).then(async (cache) => {
      // le pagine (es. /trainone/ o /trainone/editor/) sono salvate come …/index.html
      let key = req;
      if (req.mode === 'navigate') {
        const u = new URL(req.url);
        u.search = '';
        u.hash = '';
        if (u.pathname.endsWith('/')) u.pathname += 'index.html';
        key = u.href;
      }
      const cached = await cache.match(key, { ignoreSearch: true });
      const network = fetch(req)
        .then((res) => {
          if (res.ok && res.type === 'basic') cache.put(key, res.clone());
          return res;
        })
        .catch(() => null);
      if (cached) {
        e.waitUntil(network);
        return cached;
      }
      return (await network) || new Response('Offline', { status: 503, statusText: 'Offline' });
    })
  );
});

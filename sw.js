/* Service worker : l'app s'ouvre même sans réseau.
   - Fichiers de l'app : en cache, rafraîchis en arrière-plan.
   - Données (data/*.json) : gérées par app.js (réseau d'abord, sinon dernière copie datée).
   - Tuiles de carte : gardées au fil de la navigation (300 max). */
const VERSION = 'v2';
const SHELL = `shell-${VERSION}`;
const TILES = 'tiles-v1';
const FILES = ['./', 'index.html', 'style.css', 'app.js', 'manifest.webmanifest', 'icons/icon-192.png', 'icons/apple-touch-icon.png',
  'https://unpkg.com/maplibre-gl@4.7.1/dist/maplibre-gl.js', 'https://unpkg.com/maplibre-gl@4.7.1/dist/maplibre-gl.css'];

self.addEventListener('install', (e) => {
  e.waitUntil(caches.open(SHELL).then((c) => c.addAll(FILES)).then(() => self.skipWaiting()));
});
self.addEventListener('activate', (e) => {
  e.waitUntil(caches.keys().then((ks) => Promise.all(ks.filter((k) => k.startsWith('shell-') && k !== SHELL).map((k) => caches.delete(k))))
    .then(() => self.clients.claim()));
});

async function trimTiles() {
  const c = await caches.open(TILES), ks = await c.keys();
  for (let i = 0; i < ks.length - 300; i++) await c.delete(ks[i]);
}

self.addEventListener('fetch', (e) => {
  const req = e.request;
  if (req.method !== 'GET') return;
  const url = new URL(req.url);
  if (url.pathname.includes('/data/')) return; // app.js s'en charge
  if (url.hostname.includes('api.open-meteo.com')) return;
  const isTile = /openfreemap|elevation-tiles-prod|gibs\.earthdata/.test(url.hostname);
  if (isTile) {
    e.respondWith(caches.open(TILES).then(async (c) => {
      try {
        const r = await fetch(req);
        if (r.ok) { c.put(req, r.clone()); trimTiles(); }
        return r;
      } catch (_) {
        return (await c.match(req)) || Response.error();
      }
    }));
    return;
  }
  // Fichiers de l'app : cache d'abord, mise à jour en arrière-plan
  e.respondWith(caches.open(SHELL).then(async (c) => {
    const hit = await c.match(req, { ignoreSearch: true });
    const net = fetch(req).then((r) => { if (r.ok && (url.origin === location.origin || url.hostname === 'unpkg.com')) c.put(req, r.clone()); return r; }).catch(() => null);
    return hit || (await net) || (req.mode === 'navigate' ? c.match('index.html') : Response.error());
  }));
});

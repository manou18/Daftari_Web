// Daftari service worker: lets the web version open and work without internet.
//
// Updates are AUTOMATIC: pages, scripts and styles are always requested from the
// server first (revalidated, so a changed file is downloaded at once) and the saved
// copy is used only when there is no connection. You never need to change a version
// number after editing those files.
const CACHE = 'daftari-cache';
const SHELL = [
  "./",
  "css/corporate-theme.css",
  "css/design-system.css",
  "css/liquid-glass.css",
  "css/social-login.css",
  "css/style.css",
  "fonts/cairo-600-arabic.woff2",
  "fonts/cairo-600-latin.woff2",
  "fonts/fonts.css",
  "fonts/ibm-plex-sans-arabic-400-arabic.woff2",
  "fonts/ibm-plex-sans-arabic-400-latin.woff2",
  "fonts/ibm-plex-sans-arabic-500-arabic.woff2",
  "fonts/ibm-plex-sans-arabic-500-latin.woff2",
  "fonts/ibm-plex-sans-arabic-600-arabic.woff2",
  "fonts/ibm-plex-sans-arabic-600-latin.woff2",
  "fonts/ibm-plex-sans-arabic-700-arabic.woff2",
  "fonts/ibm-plex-sans-arabic-700-latin.woff2",
  "icons/icon-1024.png",
  "icons/icon-180.png",
  "icons/icon-192.png",
  "icons/icon-512-maskable.png",
  "icons/icon-512.png",
  "index.html",
  "js/apk.js",
  "js/app.js",
  "js/db.js",
  "js/edition.js",
  "js/excel-fill.js",
  "js/grade-template.js",
  "js/i18n-fr-payment.js",
  "js/i18n-fr.js",
  "js/i18n.js",
  "js/icons.js",
  "js/license-client.js",
  "js/license.js",
  "js/otp.js",
  "js/payment.js",
  "js/persist.js",
  "js/registration.js",
  "js/social-login.js",
  "js/teacher-api.js",
  "js/teacher-i18n.js",
  "js/teacher-integration-ui.js",
  "js/teacher-sync.js",
  "js/voice.js",
  "js/workbook-bridge.js",
  "manifest.json",
  "vendor/exceljs.min.js",
  "vendor/grade-template.xlsx",
  "vendor/xlsx.full.min.js"
];

// Inside the Android app the files already ship in the APK: do nothing there.
const INSIDE_APP = self.location.hostname === 'appassets.androidplatform.net';

self.addEventListener('install', event => {
  self.skipWaiting();
  if (INSIDE_APP) return;
  event.waitUntil(caches.open(CACHE).then(cache =>
    Promise.all(SHELL.map(url => cache.add(url).catch(() => null)))));
});

self.addEventListener('activate', event => {
  event.waitUntil((async () => {
    const keys = await caches.keys();
    await Promise.all(keys.filter(k => k !== CACHE).map(k => caches.delete(k)));
    await self.clients.claim();
  })());
});

// Network first: fresh copy when online (revalidated with the server), saved copy when offline.
async function networkFirst(req, key) {
  const cache = await caches.open(CACHE);
  try {
    const fresh = await fetch(req.url, { cache: 'no-cache', credentials: 'same-origin' });
    if (fresh.ok) cache.put(key || req, fresh.clone()).catch(() => null);
    return fresh;
  } catch (e) {
    return (await cache.match(key || req)) || (await cache.match(req, { ignoreSearch: true })) || Response.error();
  }
}

self.addEventListener('fetch', event => {
  const req = event.request;
  if (INSIDE_APP || req.method !== 'GET') return;
  const url = new URL(req.url);
  if (url.origin !== self.location.origin) return;          // server API, Google, Telegram…

  // Pages: always the newest index.html; offline -> the saved app shell.
  if (req.mode === 'navigate') {
    event.respondWith(networkFirst(req, './'));
    return;
  }

  // Big files that never change in place (fonts, OCR engine, libraries): cache first.
  if (/\/(fonts|vendor)\//.test(url.pathname)) {
    event.respondWith((async () => {
      const hit = await caches.match(req);
      if (hit) return hit;
      const res = await fetch(req);
      if (res.ok) (await caches.open(CACHE)).put(req, res.clone()).catch(() => null);
      return res;
    })());
    return;
  }

  // Everything else (JS, CSS, icons, manifest): newest version first.
  event.respondWith(networkFirst(req));
});

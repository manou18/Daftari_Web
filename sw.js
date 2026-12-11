// Daftari service worker: lets the web version open and work without internet.
// Bump VERSION whenever you deploy changes to files that have no ?v= suffix.
const VERSION = 'daftari-v1';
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
  event.waitUntil(caches.open(VERSION).then(cache =>
    Promise.all(SHELL.map(url => cache.add(url).catch(() => null)))));
});

self.addEventListener('activate', event => {
  event.waitUntil((async () => {
    const keys = await caches.keys();
    await Promise.all(keys.filter(k => k !== VERSION).map(k => caches.delete(k)));
    await self.clients.claim();
  })());
});

self.addEventListener('fetch', event => {
  const req = event.request;
  if (INSIDE_APP || req.method !== 'GET') return;
  const url = new URL(req.url);
  if (url.origin !== self.location.origin) return;          // server API, Google, Telegram…

  // Pages: network first, fall back to the cached app shell when offline.
  if (req.mode === 'navigate') {
    event.respondWith((async () => {
      try {
        const fresh = await fetch(req);
        const cache = await caches.open(VERSION);
        cache.put('./', fresh.clone()).catch(() => null);
        return fresh;
      } catch (e) {
        return (await caches.match('./')) || (await caches.match('index.html')) || Response.error();
      }
    })());
    return;
  }

  // Heavy static files (fonts, OCR engine, libraries): cache first, fill on first use.
  if (/\/(fonts|vendor|icons)\//.test(url.pathname)) {
    event.respondWith((async () => {
      const hit = await caches.match(req);
      if (hit) return hit;
      const res = await fetch(req);
      if (res.ok) (await caches.open(VERSION)).put(req, res.clone()).catch(() => null);
      return res;
    })());
    return;
  }

  // Everything else (JS/CSS/manifest): show the cached copy at once, refresh it in the background.
  event.respondWith((async () => {
    const cache = await caches.open(VERSION);
    const hit = await cache.match(req);
    const refresh = fetch(req).then(res => { if (res.ok) cache.put(req, res.clone()); return res; })
                              .catch(() => null);
    return hit || (await refresh) || Response.error();
  })());
});

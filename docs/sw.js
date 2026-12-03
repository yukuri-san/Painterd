// Painterd Service Worker — generated at build time. Do not edit the built copy.
// appVersion: 0.1.0 / 2026120417u7fs5p
const CACHE_NAME = "painterd-v0.1.0-2026120417u7fs5p";
const PRECACHE = [
  "/",
  "/index.html",
  "/RELEASING.md",
  "/apple-touch-icon.png",
  "/assets/index-BbWSJJlw.css",
  "/assets/index-DTRx8Ma5.js",
  "/icon-192.png",
  "/icon-48.png",
  "/icon-512.png",
  "/icon-96.png",
  "/icon-maskable-512.png",
  "/icon-monochrome-512.png",
  "/manifest.webmanifest",
  "/screenshot-narrow.png",
  "/screenshot-wide.png",
  "/version.json"
];
const BASE = '/Painterd/';

self.addEventListener('install', (event) => {
  event.waitUntil((async () => {
    const cache = await caches.open(CACHE_NAME);
    // 1件でも失敗したら全体を諦めない（真っ白防止）。失敗分は実行時に拾う。
    await Promise.allSettled(PRECACHE.map((u) => cache.add(BASE.replace(/\/$/, '') + (u === '/' ? '/index.html' : u))));
    await self.skipWaiting();
  })());
});

self.addEventListener('activate', (event) => {
  event.waitUntil((async () => {
    const keys = await caches.keys();
    await Promise.all(keys.filter((k) => k.startsWith('painterd-') && k !== CACHE_NAME).map((k) => caches.delete(k)));
    await self.clients.claim();
  })());
});

self.addEventListener('message', (event) => {
  if (event.data && event.data.type === 'SKIP_WAITING') self.skipWaiting();
});

self.addEventListener('fetch', (event) => {
  const req = event.request;
  if (req.method !== 'GET') return;
  const url = new URL(req.url);
  if (url.origin !== self.location.origin) return;
  // share_target (GET) はアプリにそのまま渡す
  if (req.mode === 'navigate') {
    // ナビゲーションは network-first（新版を確実に拾い、オフライン時はキャッシュで起動）
    event.respondWith((async () => {
      try {
        const fresh = await fetch(req);
        const cache = await caches.open(CACHE_NAME);
        cache.put(BASE + 'index.html', fresh.clone());
        return fresh;
      } catch {
        const cache = await caches.open(CACHE_NAME);
        return (await cache.match(BASE + 'index.html')) || (await cache.match(req)) || Response.error();
      }
    })());
    return;
  }
  // 静的資産は cache-first + 裏で更新
  event.respondWith((async () => {
    const cache = await caches.open(CACHE_NAME);
    const hit = await cache.match(req);
    const network = fetch(req).then((res) => {
      if (res && res.status === 200) cache.put(req, res.clone());
      return res;
    }).catch(() => undefined);
    return hit || (await network) || Response.error();
  })());
});

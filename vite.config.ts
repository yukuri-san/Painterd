import { defineConfig, type Plugin } from 'vite'
import react from '@vitejs/plugin-react'
import { execSync } from 'node:child_process'
import { readdirSync, statSync, writeFileSync, existsSync, readFileSync, copyFileSync } from 'node:fs'
import { join, relative } from 'node:path'

// ---- バージョン / ビルド情報（WebX と同じ流儀：日時ベースの buildVersion） ----
const pkg = JSON.parse(readFileSync(new URL('./package.json', import.meta.url), 'utf8')) as { version: string }
export const APP_VERSION: string = pkg.version

/**
 * ビルドバージョン命名規則（ユーザー確定）: `yyyymmddxxxxxxxx`
 * - 前半8桁: ビルド日（JST の年月日）
 * - 後半8桁: ランダム文字列 [a-z0-9] ちょうど8文字
 * - 例: 20261204a3f9k2z7 ／ 表示時は "build " 接頭辞を付けてよいが値そのものは16文字
 * ビルドのたびに自動生成され、再ビルドで新しい値になるのが正しい挙動。
 */
function makeBuildVersion(): string {
  const jst = new Date(Date.now() + 9 * 60 * 60 * 1000) // UTC+9 (JST)
  const p = (n: number) => String(n).padStart(2, '0')
  const date = `${jst.getUTCFullYear()}${p(jst.getUTCMonth() + 1)}${p(jst.getUTCDate())}`
  const chars = 'abcdefghijklmnopqrstuvwxyz0123456789'
  const buf = new Uint8Array(8)
  globalThis.crypto.getRandomValues(buf)
  const rand = Array.from(buf, (b) => chars[b % 36]).join('')
  return `${date}${rand}`
}
export const BUILD_VERSION = makeBuildVersion()
export const BUILD_DATE = new Date().toISOString()

function gitHash(): string {
  try {
    return execSync('git rev-parse --short HEAD', { stdio: ['ignore', 'pipe', 'ignore'] }).toString().trim() || 'dev'
  } catch {
    return 'dev'
  }
}
export const GIT_HASH = gitHash()
export const SW_CACHE_NAME = `painterd-v${APP_VERSION}-${BUILD_VERSION}`

const buildInfo = {
  appVersion: APP_VERSION,
  buildVersion: BUILD_VERSION,
  buildDate: BUILD_DATE,
  gitHash: GIT_HASH,
  channel: 'standalone',
  swCacheName: SW_CACHE_NAME,
  swVersion: SW_CACHE_NAME,
}

/** ビルド成果物に version.json を出し、sw.js をバージョン付きで生成するプラグイン */
function painterdPwaPlugin(): Plugin {
  return {
    name: 'painterd-pwa',
    transformIndexHtml(html: string) {
      return html
        .replaceAll('%APP_VERSION%', APP_VERSION)
        .replaceAll('%BUILD_VERSION%', BUILD_VERSION)
        .replaceAll('%BUILD_DATE%', BUILD_DATE)
        .replaceAll('%SW_CACHE_NAME%', SW_CACHE_NAME)
    },
    closeBundle() {
      const outDir = join(process.cwd(), 'docs')
      if (!existsSync(outDir)) return
      // version.json
      writeFileSync(join(outDir, 'version.json'), JSON.stringify(buildInfo, null, 2) + '\n')
      // RELEASING.md は docs/ と同居していたため emptyOutDir で消える事故があった。
      // 正本を scripts/RELEASING.md に置き、毎ビルド docs/ へコピーして欠落を防ぐ。
      const releasingSrc = join(process.cwd(), 'scripts', 'RELEASING.md')
      if (existsSync(releasingSrc)) copyFileSync(releasingSrc, join(outDir, 'RELEASING.md'))
      // precache 対象を収集（sw.js / version.json 自身は除く）
      const files: string[] = []
      const walk = (dir: string) => {
        for (const name of readdirSync(dir)) {
          const full = join(dir, name)
          if (statSync(full).isDirectory()) walk(full)
          else {
            const rel = '/' + relative(outDir, full).split('\\').join('/')
            if (rel !== '/sw.js') files.push(rel)
          }
        }
      }
      walk(outDir)
      const precache = Array.from(new Set(['/', '/index.html', ...files]))
      const sw = `// Painterd Service Worker — generated at build time. Do not edit the built copy.
// appVersion: ${APP_VERSION} / ${BUILD_VERSION}
const CACHE_NAME = ${JSON.stringify(SW_CACHE_NAME)};
const PRECACHE = ${JSON.stringify(precache, null, 2)};
const BASE = '/Painterd/';

self.addEventListener('install', (event) => {
  event.waitUntil((async () => {
    const cache = await caches.open(CACHE_NAME);
    // 1件でも失敗したら全体を諦めない（真っ白防止）。失敗分は実行時に拾う。
    await Promise.allSettled(PRECACHE.map((u) => cache.add(BASE.replace(/\\/$/, '') + (u === '/' ? '/index.html' : u))));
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
`
      writeFileSync(join(outDir, 'sw.js'), sw)
      console.log(`[painterd] version.json + sw.js generated (cache: ${SW_CACHE_NAME}, precache: ${precache.length} files)`)
    },
  }
}

// GitHub Pages（プロジェクトページ /Painterd/）で配信し、成果物は docs/ に出力（WebX/WME と同じ運用）
export default defineConfig({
  plugins: [react(), painterdPwaPlugin()],
  base: '/Painterd/',
  build: { outDir: 'docs', emptyOutDir: true },
  define: {
    __APP_VERSION__: JSON.stringify(APP_VERSION),
    __BUILD_VERSION__: JSON.stringify(BUILD_VERSION),
    __BUILD_DATE__: JSON.stringify(BUILD_DATE),
    __GIT_HASH__: JSON.stringify(GIT_HASH),
    __SW_CACHE_NAME__: JSON.stringify(SW_CACHE_NAME),
  },
})

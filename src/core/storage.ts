// OPFS-first ストレージ層（追加指示4）
//
// 設計:
// - 第一選択は OPFS。ただし Safari 系では同期アクセスハンドルがメインスレッドで作れないため、
//   OPFS 操作はすべて専用 Worker 経由で行う。
// - Worker 呼び出しには必ずタイムアウト（3秒）を付ける。無応答・例外・非対応の場合は
//   その時点で OPFS を諦め、IndexedDB（idb-keyval）へ自動フォールバックする。
//   （WebX で Worker 無応答のまま保存全体が固まった事故の教訓）
// - OPFS 内構成: painterd/<docId>/doc.json（自動保存本体）, doc.prev.json（直前世代バックアップ）,
//   psd-cache.psd（最後に保存/読込した PSD バイト列）, thumbs/<pageId>.png（サムネイル）
// - どちらを使っているかは getStorageInfo() で返し、「について」画面に表示する。
import { get as idbGet, set as idbSet, del as idbDel } from 'idb-keyval'
import type { PainterdDoc } from './types'

export type StorageBackend = 'OPFS' | 'IndexedDB'

const WORKER_TIMEOUT_MS = 3000
const LS_DOC_ID = 'painterd-doc-id'

let backend: StorageBackend | null = null
let worker: Worker | null = null
let reqSeq = 0
const pending = new Map<number, { resolve: (v: unknown) => void; reject: (e: Error) => void; timer: ReturnType<typeof setTimeout> }>()

const WORKER_CODE = `
const rootPromise = (async () => {
  if (!navigator.storage || !navigator.storage.getDirectory) throw new Error('OPFS unsupported');
  return await navigator.storage.getDirectory();
})();

async function dirFor(path, create) {
  const parts = path.split('/').filter(Boolean);
  let dir = await rootPromise;
  for (let i = 0; i < parts.length - 1; i++) {
    dir = await dir.getDirectoryHandle(parts[i], { create: !!create });
  }
  return { dir, name: parts[parts.length - 1] };
}

async function writeFile(path, data) {
  const { dir, name } = await dirFor(path, true);
  const fh = await dir.getFileHandle(name, { create: true });
  const access = await fh.createSyncAccessHandle();
  try {
    access.truncate(0);
    const buf = new Uint8Array(data);
    access.write(buf, { at: 0 });
    access.flush();
  } finally { access.close(); }
}

async function readFile(path) {
  try {
    const { dir, name } = await dirFor(path, false);
    const fh = await dir.getFileHandle(name, { create: false });
    const file = await fh.getFile();
    return await file.arrayBuffer();
  } catch { return null; }
}

async function removeFile(path) {
  try {
    const { dir, name } = await dirFor(path, false);
    await dir.removeEntry(name);
  } catch {}
}

self.onmessage = async (e) => {
  const { id, op, path, data } = e.data;
  try {
    if (op === 'ping') {
      await rootPromise;
      self.postMessage({ id, ok: true });
    } else if (op === 'write') {
      await writeFile(path, data);
      self.postMessage({ id, ok: true });
    } else if (op === 'writeWithBackup') {
      const prev = await readFile(path);
      if (prev) await writeFile(path.replace(/\\.json$/, '.prev.json'), prev);
      await writeFile(path, data);
      self.postMessage({ id, ok: true });
    } else if (op === 'read') {
      const buf = await readFile(path);
      self.postMessage({ id, ok: true, data: buf }, buf ? [buf] : []);
    } else if (op === 'delete') {
      await removeFile(path);
      self.postMessage({ id, ok: true });
    } else {
      self.postMessage({ id, ok: false, error: 'unknown op' });
    }
  } catch (err) {
    self.postMessage({ id, ok: false, error: String(err && err.message || err) });
  }
};
`

function workerCall(op: string, path: string, data?: ArrayBuffer): Promise<unknown> {
  return new Promise((resolve, reject) => {
    if (!worker) return reject(new Error('no worker'))
    const id = ++reqSeq
    const timer = setTimeout(() => {
      pending.delete(id)
      reject(new Error(`OPFS worker timeout (${op})`))
    }, WORKER_TIMEOUT_MS)
    pending.set(id, { resolve, reject, timer })
    worker.postMessage(data ? { id, op, path, data } : { id, op, path }, data ? [data] : [])
  })
}

function idbKey(path: string): string {
  return `painterd:${path}`
}

async function put(path: string, data: ArrayBuffer, withBackup = false): Promise<void> {
  if (backend === 'OPFS') {
    try {
      await workerCall(withBackup ? 'writeWithBackup' : 'write', path, data)
      return
    } catch {
      backend = 'IndexedDB' // 以後の操作は IDB に切り替える
    }
  }
  if (withBackup) {
    const prev = (await idbGet(idbKey(path))) as ArrayBuffer | undefined
    if (prev) await idbSet(idbKey(path.replace(/\.json$/, '.prev.json')), prev)
  }
  await idbSet(idbKey(path), data)
}

async function getBuf(path: string): Promise<ArrayBuffer | null> {
  if (backend === 'OPFS') {
    try {
      const res = (await workerCall('read', path)) as ArrayBuffer | null
      if (res) return res
    } catch {
      backend = 'IndexedDB'
    }
  }
  const v = (await idbGet(idbKey(path))) as ArrayBuffer | Uint8Array | undefined
  if (!v) return null
  return v instanceof ArrayBuffer ? v : v.slice().buffer
}

async function remove(path: string): Promise<void> {
  if (backend === 'OPFS') {
    try { await workerCall('delete', path); return } catch { backend = 'IndexedDB' }
  }
  await idbDel(idbKey(path))
}

// ---- 初期化 ----
let initPromise: Promise<StorageBackend> | null = null
export function initStorage(): Promise<StorageBackend> {
  if (initPromise) return initPromise
  initPromise = (async () => {
    // 永続化を要求（失敗しても続行）
    try { await navigator.storage?.persist?.() } catch { /* ignore */ }
    const opfsSupported = typeof Worker !== 'undefined' && !!navigator.storage && 'getDirectory' in navigator.storage
    if (opfsSupported) {
      try {
        const blob = new Blob([WORKER_CODE], { type: 'text/javascript' })
        worker = new Worker(URL.createObjectURL(blob))
        worker.onmessage = (e: MessageEvent) => {
          const { id, ok, data, error } = e.data as { id: number; ok: boolean; data?: unknown; error?: string }
          const p = pending.get(id)
          if (!p) return
          pending.delete(id)
          clearTimeout(p.timer)
          if (ok) p.resolve(data ?? null)
          else p.reject(new Error(error || 'OPFS worker error'))
        }
        worker.onerror = () => { backend = 'IndexedDB' }
        await workerCall('ping', '')
        backend = 'OPFS'
        return backend
      } catch {
        backend = 'IndexedDB'
        return backend
      }
    }
    backend = 'IndexedDB'
    return backend
  })()
  return initPromise
}

export function currentBackend(): StorageBackend {
  return backend ?? 'IndexedDB'
}

export function docFolder(): string {
  let id = localStorage.getItem(LS_DOC_ID)
  if (!id) {
    id = `doc-${Date.now().toString(36)}`
    localStorage.setItem(LS_DOC_ID, id)
  }
  return `painterd/${id}`
}

export interface StorageInfo {
  backend: StorageBackend
  persisted: boolean
  usage: number
  quota: number
}

export async function getStorageInfo(): Promise<StorageInfo> {
  let persisted = false
  let usage = 0
  let quota = 0
  try { persisted = (await navigator.storage?.persisted?.()) ?? false } catch { /* ignore */ }
  try {
    const est = await navigator.storage?.estimate?.()
    usage = est?.usage ?? 0
    quota = est?.quota ?? 0
  } catch { /* ignore */ }
  return { backend: currentBackend(), persisted, usage, quota }
}

// ---- 文書の自動保存 / 復元 ----
export async function saveDocToStorage(doc: PainterdDoc): Promise<void> {
  await initStorage()
  const data = new TextEncoder().encode(JSON.stringify(doc)).buffer as ArrayBuffer
  await put(`${docFolder()}/doc.json`, data, true)
}

export async function loadDocFromStorage(): Promise<PainterdDoc | null> {
  await initStorage()
  const buf = await getBuf(`${docFolder()}/doc.json`)
  if (buf) {
    try {
      const doc = JSON.parse(new TextDecoder().decode(buf)) as PainterdDoc
      if (doc && doc.app === 'Painterd' && Array.isArray(doc.pages)) return doc
    } catch { /* 破損時はバックアップ世代を試す */ }
  }
  const prev = await getBuf(`${docFolder()}/doc.prev.json`)
  if (prev) {
    try {
      const doc = JSON.parse(new TextDecoder().decode(prev)) as PainterdDoc
      if (doc && doc.app === 'Painterd') return doc
    } catch { /* ignore */ }
  }
  return null
}

// ---- PSD キャッシュ ----
export async function savePsdCache(bytes: Uint8Array): Promise<void> {
  await initStorage()
  await put(`${docFolder()}/psd-cache.psd`, bytes.slice().buffer as ArrayBuffer)
}
export async function loadPsdCache(): Promise<Uint8Array | null> {
  await initStorage()
  const buf = await getBuf(`${docFolder()}/psd-cache.psd`)
  return buf ? new Uint8Array(buf) : null
}

// ---- サムネイル等のバイナリ ----
export async function saveBinary(name: string, data: ArrayBuffer): Promise<void> {
  await initStorage()
  await put(`${docFolder()}/${name}`, data)
}
export async function loadBinary(name: string): Promise<ArrayBuffer | null> {
  await initStorage()
  return getBuf(`${docFolder()}/${name}`)
}
export async function deleteBinary(name: string): Promise<void> {
  await initStorage()
  await remove(`${docFolder()}/${name}`)
}

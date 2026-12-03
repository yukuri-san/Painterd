import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import type { InputMode, Layer, Page, PainterdDoc, Stroke, StrokePoint } from './core/types'
import {
  MARGIN_PRESETS, PAGE_SIZES, newDocument, newLayer, newPage, uid,
  type PageSizeName,
} from './core/types'
import { PX_PER_MM, drawPaperBackground, drawLayer, makeCanvas, renderPage } from './core/render'
import { drawStroke, distanceToStroke, eraseStrokePart } from './core/stroke'
import { docToPsdBytes, psdBytesToDoc } from './core/psd'
import { docToPdfBytes } from './core/pdf'
import {
  currentBackend, getStorageInfo, initStorage, loadDocFromStorage, saveDocToStorage, savePsdCache,
  type StorageInfo,
} from './core/storage'
import { APP_VERSION, BUILD_DATE, BUILD_LABEL, CHANNEL, GIT_HASH, SW_CACHE_NAME } from './version'

type Tool = 'pen' | 'eraser' | 'partialEraser'
type MenuKind = 'file' | 'export' | 'pagesetup' | 'input' | null

const PALETTE = ['#1a1a1a', '#e53935', '#fb8c00', '#fdd835', '#43a047', '#1e88e5', '#5e35b1', '#ec407a', '#795548', '#ffffff']
const LS_INPUT_MODE = 'painterd-input-mode'
const LS_TOOL = 'painterd-tool-settings'

function cloneDoc(doc: PainterdDoc): PainterdDoc {
  return JSON.parse(JSON.stringify(doc)) as PainterdDoc
}

function download(blob: Blob, name: string): void {
  const url = URL.createObjectURL(blob)
  const a = document.createElement('a')
  a.href = url
  a.download = name
  a.click()
  setTimeout(() => URL.revokeObjectURL(url), 4000)
}

const isIOS = /iphone|ipad|ipod/i.test(navigator.userAgent)

export default function App() {
  const [doc, setDoc] = useState<PainterdDoc>(() => newDocument())
  const [loaded, setLoaded] = useState(false)
  const [tool, setTool] = useState<Tool>('pen')
  const [color, setColor] = useState('#1a1a1a')
  const [brushMm, setBrushMm] = useState(1.2)
  const [brushOpacity, setBrushOpacity] = useState(1)
  const [inputMode, setInputMode] = useState<InputMode>(() => {
    const v = localStorage.getItem(LS_INPUT_MODE)
    return v === 'fingerOnly' || v === 'stylusOnly' || v === 'both' ? v : 'both'
  })
  const [menu, setMenu] = useState<MenuKind>(null)
  const [showLayers, setShowLayers] = useState(false)
  const [showPages, setShowPages] = useState(false)
  const [showAbout, setShowAbout] = useState(false)
  const [saveStatus, setSaveStatus] = useState('起動中…')
  const [storageInfo, setStorageInfo] = useState<StorageInfo | null>(null)
  const [thumbs, setThumbs] = useState<Record<string, string>>({})
  const [updateReady, setUpdateReady] = useState(false)
  const [installPrompt, setInstallPrompt] = useState<BeforeInstallPromptEvent | null>(null)
  const [toast, setToast] = useState('')

  const canvasRef = useRef<HTMLCanvasElement>(null)
  const overlayRef = useRef<HTMLCanvasElement>(null)
  const viewportRef = useRef<HTMLDivElement>(null)
  const fileRef = useRef<HTMLInputElement>(null)

  const [zoom, setZoom] = useState(1)
  const [pan, setPan] = useState({ x: 40, y: 30 })
  const [fitScale, setFitScale] = useState(0.2)

  const undoRef = useRef<string[]>([])
  const redoRef = useRef<string[]>([])
  const [, forceHist] = useState(0)

  const page: Page = doc.pages[doc.activePageIndex]
  const layer: Layer | undefined = page?.layers.find((l) => l.id === page.activeLayerId) ?? page?.layers[page.layers.length - 1]
  const setup = doc.pageSetup
  const pagePxW = setup.widthMm * PX_PER_MM
  const pagePxH = setup.heightMm * PX_PER_MM

  // ---------- 履歴 ----------
  const pushHistory = useCallback((prev: PainterdDoc) => {
    undoRef.current.push(JSON.stringify(prev))
    if (undoRef.current.length > 80) undoRef.current.shift()
    redoRef.current = []
    forceHist((n) => n + 1)
  }, [])

  const commit = useCallback((next: PainterdDoc) => {
    setDoc((prev) => {
      pushHistory(prev)
      return next
    })
  }, [pushHistory])

  const undo = useCallback(() => {
    const prev = undoRef.current.pop()
    if (!prev) return
    setDoc((cur) => {
      redoRef.current.push(JSON.stringify(cur))
      return JSON.parse(prev) as PainterdDoc
    })
    forceHist((n) => n + 1)
  }, [])

  const redo = useCallback(() => {
    const next = redoRef.current.pop()
    if (!next) return
    setDoc((cur) => {
      undoRef.current.push(JSON.stringify(cur))
      return JSON.parse(next) as PainterdDoc
    })
    forceHist((n) => n + 1)
  }, [])

  // ---------- 起動時：自動保存から復元 / 共有・起動パラメータ ----------
  useEffect(() => {
    let cancelled = false
    ;(async () => {
      await initStorage()
      const params = new URLSearchParams(location.search)
      if (params.get('new') === '1') {
        if (!cancelled) { setLoaded(true); setSaveStatus('新規文書') }
        return
      }
      const restored = await loadDocFromStorage().catch(() => null)
      if (!cancelled) {
        if (restored) {
          setDoc(restored)
          setSaveStatus('自動保存から復元しました')
        } else {
          setSaveStatus('新規文書')
        }
        setLoaded(true)
      }
      const info = await getStorageInfo().catch(() => null)
      if (!cancelled && info) setStorageInfo(info)
    })()
    return () => { cancelled = true }
  }, [])

  // file_handlers（launchQueue）: .psd を Painterd で開く
  useEffect(() => {
    if (!loaded || !window.launchQueue) return
    window.launchQueue.setConsumer(async (params) => {
      for (const handle of params.files) {
        try {
          const file = await handle.getFile()
          if (/\.psd$/i.test(file.name)) await openPsdFile(file)
        } catch { /* ignore */ }
      }
    })
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [loaded])

  // インストールプロンプト
  useEffect(() => {
    const onBip = (e: Event) => {
      e.preventDefault()
      setInstallPrompt(e as BeforeInstallPromptEvent)
    }
    window.addEventListener('beforeinstallprompt', onBip)
    const onUpdate = () => setUpdateReady(true)
    window.addEventListener('painterd-update-available', onUpdate)
    return () => {
      window.removeEventListener('beforeinstallprompt', onBip)
      window.removeEventListener('painterd-update-available', onUpdate)
    }
  }, [])

  // ---------- 自動保存（デバウンス） ----------
  useEffect(() => {
    if (!loaded) return
    setSaveStatus('未保存の変更があります')
    const t = setTimeout(async () => {
      try {
        await saveDocToStorage(doc)
        setSaveStatus(`保存済み（${currentBackend()}）`)
        const info = await getStorageInfo().catch(() => null)
        if (info) setStorageInfo(info)
      } catch {
        setSaveStatus('保存に失敗しました')
      }
    }, 800)
    return () => clearTimeout(t)
  }, [doc, loaded])

  // ---------- キャンバス描画 ----------
  const redraw = useCallback(() => {
    const canvas = canvasRef.current
    if (!canvas || !page) return
    const ctx = canvas.getContext('2d')!
    ctx.clearRect(0, 0, canvas.width, canvas.height)
    drawPaperBackground(ctx, setup, PX_PER_MM, { marginGuide: true })
    for (const l of page.layers) drawLayer(ctx, l, PX_PER_MM, setup.widthMm, setup.heightMm)
  }, [page, setup])

  useEffect(() => { redraw() }, [redraw, doc])

  // サムネイル生成（デバウンス）
  useEffect(() => {
    if (!loaded) return
    const t = setTimeout(() => {
      const next: Record<string, string> = {}
      for (const p of doc.pages) {
        const c = renderPage(p, setup, 0.55, { whitePaper: true })
        next[p.id] = c.toDataURL('image/png')
      }
      setThumbs(next)
    }, 400)
    return () => clearTimeout(t)
  }, [doc, loaded, setup])

  // フィット倍率
  useEffect(() => {
    const el = viewportRef.current
    if (!el) return
    const compute = () => {
      const r = el.getBoundingClientRect()
      setFitScale(Math.min((r.width - 24) / pagePxW, (r.height - 24) / pagePxH))
    }
    compute()
    const ro = new ResizeObserver(compute)
    ro.observe(el)
    return () => ro.disconnect()
  }, [pagePxW, pagePxH])

  useEffect(() => { localStorage.setItem(LS_INPUT_MODE, inputMode) }, [inputMode])
  useEffect(() => {
    localStorage.setItem(LS_TOOL, JSON.stringify({ color, brushMm, brushOpacity }))
  }, [color, brushMm, brushOpacity])

  // ---------- ポインター処理 ----------
  const pointersRef = useRef(new Map<number, { x: number; y: number; type: string }>())
  const drawingRef = useRef<{
    pointerId: number
    type: string
    stroke: Stroke
    lastSmooth: { x: number; y: number }
    startDoc: PainterdDoc
    changed: boolean
    erasedIds: Set<string>
    draftStrokes: Stroke[] | null
  } | null>(null)
  const pinchRef = useRef<{ d0: number; cx: number; cy: number; zoom0: number; pan0: { x: number; y: number } } | null>(null)
  const tapRef = useRef<{ max: number; start: number; moved: boolean }>({ max: 0, start: 0, moved: false })
  const spaceRef = useRef(false)
  const panningRef = useRef<{ pointerId: number; sx: number; sy: number; pan0: { x: number; y: number } } | null>(null)

  const toMm = useCallback((clientX: number, clientY: number): { x: number; y: number } => {
    const rect = canvasRef.current!.getBoundingClientRect()
    return {
      x: ((clientX - rect.left) / rect.width) * setup.widthMm,
      y: ((clientY - rect.top) / rect.height) * setup.heightMm,
    }
  }, [setup.widthMm, setup.heightMm])

  const allowedToDraw = useCallback((pointerType: string): boolean => {
    if (inputMode === 'stylusOnly') return pointerType === 'pen'
    if (inputMode === 'fingerOnly') return pointerType === 'touch' || pointerType === 'mouse'
    return true
  }, [inputMode])

  const drawLiveStroke = useCallback((stroke: Stroke) => {
    const ov = overlayRef.current
    if (!ov) return
    const ctx = ov.getContext('2d')!
    ctx.clearRect(0, 0, ov.width, ov.height)
    drawStroke(ctx, stroke, PX_PER_MM)
  }, [])

  const onPointerDown = (e: React.PointerEvent) => {
    const vp = viewportRef.current!
    vp.setPointerCapture(e.pointerId)
    pointersRef.current.set(e.pointerId, { x: e.clientX, y: e.clientY, type: e.pointerType })
    const now = performance.now()
    if (pointersRef.current.size === 1) tapRef.current = { max: 1, start: now, moved: false }
    else tapRef.current.max = Math.max(tapRef.current.max, pointersRef.current.size)

    // 2本目以降はピンチ操作へ移行し、描画はキャンセル
    if (pointersRef.current.size === 2) {
      if (drawingRef.current) {
        drawingRef.current = null
        const ov = overlayRef.current
        ov?.getContext('2d')!.clearRect(0, 0, ov.width, ov.height)
      }
      const pts = [...pointersRef.current.values()]
      pinchRef.current = {
        d0: Math.hypot(pts[0].x - pts[1].x, pts[0].y - pts[1].y) || 1,
        cx: (pts[0].x + pts[1].x) / 2,
        cy: (pts[0].y + pts[1].y) / 2,
        zoom0: zoom,
        pan0: { ...pan },
      }
      return
    }
    if (pointersRef.current.size > 2) return

    // パン（スペース＋ドラッグ / 中ボタン）
    if (spaceRef.current || e.button === 1) {
      panningRef.current = { pointerId: e.pointerId, sx: e.clientX, sy: e.clientY, pan0: { ...pan } }
      return
    }
    if (e.pointerType === 'mouse' && e.button !== 0) return

    // ペンが描画中はタッチを無視（ペン優先）
    const penActive = [...pointersRef.current.values()].some((p) => p.type === 'pen') && drawingRef.current?.type === 'pen'
    if (penActive && e.pointerType === 'touch') return

    if (!allowedToDraw(e.pointerType)) return

    // 掌判定（指モード時）：接触面積が大きいタッチはパームとして弾く
    if (e.pointerType === 'touch' && (e.width > 28 || e.height > 28)) return

    if (!layer || layer.locked) return
    const pos = toMm(e.clientX, e.clientY)
    const startDoc = cloneDoc(doc)
    if (tool === 'pen') {
      const isPen = e.pointerType === 'pen'
      const p0 = isPen && e.pressure > 0 ? e.pressure : 0.7
      const stroke: Stroke = {
        id: uid('stroke'),
        tool: 'pen',
        color,
        baseWidth: brushMm,
        opacity: brushOpacity,
        points: [{ x: pos.x, y: pos.y, p: p0, t: 0 }],
      }
      drawingRef.current = {
        pointerId: e.pointerId, type: e.pointerType, stroke,
        lastSmooth: { ...pos }, startDoc, changed: false,
        erasedIds: new Set(), draftStrokes: null,
      }
      drawLiveStroke(stroke)
    } else {
      drawingRef.current = {
        pointerId: e.pointerId, type: e.pointerType,
        stroke: { id: '', tool: 'pen', color: '', baseWidth: brushMm, opacity: 1, points: [] },
        lastSmooth: { ...pos }, startDoc, changed: false,
        erasedIds: new Set(), draftStrokes: layer.strokes.map((s) => ({ ...s })),
      }
      applyErase(pos.x, pos.y)
    }
  }

  const applyErase = (x: number, y: number) => {
    const d = drawingRef.current
    if (!d || !layer) return
    const r = brushMm / 2
    if (tool === 'eraser') {
      const before = d.draftStrokes!.length
      d.draftStrokes = d.draftStrokes!.filter((s) => distanceToStroke(x, y, s) > r + s.baseWidth / 2)
      if (d.draftStrokes.length !== before) d.changed = true
    } else if (tool === 'partialEraser') {
      let changed = false
      d.draftStrokes = d.draftStrokes!.flatMap((s) => {
        const parts = eraseStrokePart(s, x, y, r)
        if (parts.length !== 1 || parts[0].points.length !== s.points.length) changed = true
        return parts
      })
      if (changed) d.changed = true
    }
    if (d.changed) {
      // 消しゴム中はプレビューとして即時反映（履歴はジェスチャ終了時に1回だけ積む）
      setDoc((cur) => {
        const next = cloneDoc(cur)
        const pg = next.pages[next.activePageIndex]
        const ly = pg.layers.find((l) => l.id === pg.activeLayerId)
        if (ly) ly.strokes = d.draftStrokes!
        return next
      })
    }
  }

  const onPointerMove = (e: React.PointerEvent) => {
    const rec = pointersRef.current.get(e.pointerId)
    if (rec) { rec.x = e.clientX; rec.y = e.clientY }
    if (Math.abs(e.movementX) + Math.abs(e.movementY) > 2) tapRef.current.moved = true

    if (pinchRef.current && pointersRef.current.size >= 2) {
      const pts = [...pointersRef.current.values()]
      const d = Math.hypot(pts[0].x - pts[1].x, pts[0].y - pts[1].y) || 1
      const cx = (pts[0].x + pts[1].x) / 2
      const cy = (pts[0].y + pts[1].y) / 2
      setZoom(Math.max(0.2, Math.min(8, pinchRef.current.zoom0 * (d / pinchRef.current.d0))))
      setPan({
        x: pinchRef.current.pan0.x + (cx - pinchRef.current.cx),
        y: pinchRef.current.pan0.y + (cy - pinchRef.current.cy),
      })
      return
    }
    if (panningRef.current && panningRef.current.pointerId === e.pointerId) {
      setPan({
        x: panningRef.current.pan0.x + (e.clientX - panningRef.current.sx),
        y: panningRef.current.pan0.y + (e.clientY - panningRef.current.sy),
      })
      return
    }

    const d = drawingRef.current
    if (!d || d.pointerId !== e.pointerId) return
    const events = (e.nativeEvent as PointerEvent).getCoalescedEvents?.() ?? [e.nativeEvent]
    for (const ev of events) {
      const raw = toMm(ev.clientX, ev.clientY)
      // 手ぶれ補正（ストリング方式の簡易版）：追従係数で平滑化
      const sx = d.lastSmooth.x + (raw.x - d.lastSmooth.x) * 0.45
      const sy = d.lastSmooth.y + (raw.y - d.lastSmooth.y) * 0.45
      d.lastSmooth = { x: sx, y: sy }
      if (tool === 'pen') {
        const last = d.stroke.points[d.stroke.points.length - 1]
        if (last && Math.hypot(sx - last.x, sy - last.y) < 0.12) continue
        const isPen = ev.pointerType === 'pen'
        let p: number
        if (isPen) p = ev.pressure > 0 ? ev.pressure : last?.p ?? 0.7
        else {
          // 指・マウスは速度で筆圧を擬似補正
          const speed = last ? Math.hypot(sx - last.x, sy - last.y) : 0
          p = Math.max(0.35, Math.min(0.95, 1.05 - speed * 0.05))
        }
        d.stroke.points.push({ x: sx, y: sy, p, t: ev.timeStamp })
      } else {
        applyErase(sx, sy)
      }
    }
    if (tool === 'pen') drawLiveStroke(d.stroke)
  }

  const endPointer = (e: React.PointerEvent) => {
    pointersRef.current.delete(e.pointerId)
    if (pointersRef.current.size < 2) pinchRef.current = null
    if (panningRef.current?.pointerId === e.pointerId) panningRef.current = null

    // タップジェスチャ（2本指=Undo / 3本指=Redo）
    if (pointersRef.current.size === 0) {
      const tap = tapRef.current
      if (!tap.moved && performance.now() - tap.start < 260) {
        if (tap.max === 2) { undo(); tapRef.current.max = 0; return }
        if (tap.max >= 3) { redo(); tapRef.current.max = 0; return }
      }
    }

    const d = drawingRef.current
    if (!d || d.pointerId !== e.pointerId) return
    drawingRef.current = null
    const ov = overlayRef.current
    ov?.getContext('2d')!.clearRect(0, 0, ov.width, ov.height)
    if (tool === 'pen') {
      if (d.stroke.points.length > 0 && layer) {
        const next = cloneDoc(d.startDoc)
        const pg = next.pages[next.activePageIndex]
        const ly = pg.layers.find((l) => l.id === pg.activeLayerId)
        if (ly) ly.strokes = [...ly.strokes, d.stroke]
        pushHistory(d.startDoc)
        setDoc(next)
      }
    } else if (d.changed) {
      pushHistory(d.startDoc)
      // setDoc は applyErase で反映済み
    }
  }

  const onWheel = (e: React.WheelEvent) => {
    const factor = e.deltaY < 0 ? 1.1 : 0.9
    setZoom((z) => Math.max(0.2, Math.min(8, z * factor)))
  }

  // ---------- ファイル操作 ----------
  const savePsd = async () => {
    try {
      setSaveStatus('PSD を生成中…')
      const bytes = docToPsdBytes(doc)
      await savePsdCache(bytes)
      download(new Blob([bytes.buffer as ArrayBuffer], { type: 'application/vnd.adobe.photoshop' }), `${doc.title || 'painterd'}.psd`)
      setSaveStatus('PSD を保存しました')
    } catch (err) {
      setSaveStatus(`PSD 保存に失敗: ${String(err)}`)
    }
    setMenu(null)
  }

  const openPsdFile = async (file: File) => {
    try {
      const buf = await file.arrayBuffer()
      const next = await psdBytesToDoc(buf, file.name)
      undoRef.current = []
      redoRef.current = []
      setDoc(next)
      await savePsdCache(new Uint8Array(buf))
      setSaveStatus(`「${file.name}」を開きました`)
      showToast('PSD を読み込みました')
    } catch (err) {
      setSaveStatus(`PSD 読み込みに失敗: ${String(err)}`)
    }
  }

  const exportImage = async (format: 'png' | 'jpeg' | 'webp') => {
    if (!page) return
    const canvas = renderPage(page, setup, PX_PER_MM, { whitePaper: true })
    const mime = format === 'png' ? 'image/png' : format === 'jpeg' ? 'image/jpeg' : 'image/webp'
    canvas.toBlob((blob) => {
      if (blob) download(blob, `${doc.title || 'painterd'}-p${doc.activePageIndex + 1}.${format === 'jpeg' ? 'jpg' : format}`)
    }, mime, 0.92)
    setMenu(null)
  }

  const exportPdf = async () => {
    try {
      const bytes = await docToPdfBytes(doc)
      download(new Blob([bytes.buffer as ArrayBuffer], { type: 'application/pdf' }), `${doc.title || 'painterd'}.pdf`)
    } catch (err) {
      setSaveStatus(`PDF 書き出しに失敗: ${String(err)}`)
    }
    setMenu(null)
  }

  const newDoc = () => {
    commit(newDocument())
    undoRef.current = []
    redoRef.current = []
    setMenu(null)
  }

  // ---------- レイヤー / ページ操作 ----------
  const mutateLayers = (fn: (layers: Layer[], pg: Page) => void) => {
    const next = cloneDoc(doc)
    const pg = next.pages[next.activePageIndex]
    fn(pg.layers, pg)
    commit(next)
  }
  const addLayer = () => mutateLayers((layers, pg) => {
    const l = newLayer(`レイヤー ${layers.length + 1}`)
    layers.push(l)
    pg.activeLayerId = l.id
  })
  const deleteLayer = (id: string) => mutateLayers((layers, pg) => {
    if (layers.length <= 1) return
    const i = layers.findIndex((l) => l.id === id)
    layers.splice(i, 1)
    if (pg.activeLayerId === id) pg.activeLayerId = layers[Math.max(0, i - 1)].id
  })
  const duplicateLayer = (id: string) => mutateLayers((layers, pg) => {
    const i = layers.findIndex((l) => l.id === id)
    const copy: Layer = JSON.parse(JSON.stringify(layers[i]))
    copy.id = uid('layer')
    copy.name = `${layers[i].name} コピー`
    copy.strokes = copy.strokes.map((s) => ({ ...s, id: uid('stroke') }))
    layers.splice(i + 1, 0, copy)
    pg.activeLayerId = copy.id
  })
  const moveLayer = (id: string, dir: 1 | -1) => mutateLayers((layers) => {
    const i = layers.findIndex((l) => l.id === id)
    const j = i + dir
    if (j < 0 || j >= layers.length) return
    ;[layers[i], layers[j]] = [layers[j], layers[i]]
  })
  const setLayerProp = (id: string, patch: Partial<Layer>) => mutateLayers((layers) => {
    const l = layers.find((x) => x.id === id)
    if (l) Object.assign(l, patch)
  })

  const mutatePages = (fn: (pages: Page[]) => void) => {
    const next = cloneDoc(doc)
    fn(next.pages)
    if (next.activePageIndex >= next.pages.length) next.activePageIndex = next.pages.length - 1
    commit(next)
  }
  const addPage = () => mutatePages((pages) => { pages.push(newPage()) })
  const deletePage = (i: number) => mutatePages((pages) => { if (pages.length > 1) pages.splice(i, 1) })
  const duplicatePage = (i: number) => mutatePages((pages) => {
    const copy: Page = JSON.parse(JSON.stringify(pages[i]))
    copy.id = uid('page')
    pages.splice(i + 1, 0, copy)
  })
  const movePage = (i: number, dir: 1 | -1) => mutatePages((pages) => {
    const j = i + dir
    if (j < 0 || j >= pages.length) return
    ;[pages[i], pages[j]] = [pages[j], pages[i]]
  })

  const applySetup = (patch: Partial<PainterdDoc['pageSetup']>) => {
    const next = cloneDoc(doc)
    Object.assign(next.pageSetup, patch)
    commit(next)
  }
  const changeSize = (name: PageSizeName) => {
    if (name === 'custom') { applySetup({ size: 'custom' }); return }
    const s = PAGE_SIZES[name]
    const landscape = setup.orientation === 'landscape'
    applySetup({ size: name, widthMm: landscape ? s.h : s.w, heightMm: landscape ? s.w : s.h })
  }
  const changeOrientation = (o: 'portrait' | 'landscape') => {
    applySetup({ orientation: o, widthMm: setup.heightMm, heightMm: setup.widthMm })
  }

  const showToast = (msg: string) => {
    setToast(msg)
    setTimeout(() => setToast(''), 2600)
  }

  // キーボード
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'z') { e.preventDefault(); if (e.shiftKey) redo(); else undo() }
      else if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'y') { e.preventDefault(); redo() }
      else if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 's') { e.preventDefault(); void savePsd() }
      else if (e.code === 'Space') spaceRef.current = true
    }
    const onUp = (e: KeyboardEvent) => { if (e.code === 'Space') spaceRef.current = false }
    window.addEventListener('keydown', onKey)
    window.addEventListener('keyup', onUp)
    return () => { window.removeEventListener('keydown', onKey); window.removeEventListener('keyup', onUp) }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [undo, redo, doc])

  const displayScale = fitScale * zoom
  const layerListTopFirst = useMemo(() => [...(page?.layers ?? [])].reverse(), [page])

  return (
    <div className="app">
      {/* 上部バー（最小限） */}
      <header className="topbar">
        <span className="logo">Painterd</span>
        <input className="title-input" value={doc.title} onChange={(e) => {
          const next = cloneDoc(doc); next.title = e.target.value; setDoc(next)
        }} aria-label="文書タイトル" />
        <button className="icon-btn" onClick={undo} disabled={undoRef.current.length === 0} title="元に戻す">↩</button>
        <button className="icon-btn" onClick={redo} disabled={redoRef.current.length === 0} title="やり直し">↪</button>
        <span className="save-status">{saveStatus}</span>
        <div className="topbar-right">
          {installPrompt && (
            <button className="text-btn accent" onClick={async () => { await installPrompt.prompt(); setInstallPrompt(null) }}>インストール</button>
          )}
          {isIOS && (
            <button className="text-btn" onClick={() => setShowAbout(true)}>インストール方法</button>
          )}
          <button className="text-btn" onClick={() => setMenu(menu === 'file' ? null : 'file')}>ファイル</button>
          <button className="text-btn" onClick={() => setMenu(menu === 'export' ? null : 'export')}>書き出し</button>
          <button className="text-btn" onClick={() => setMenu(menu === 'pagesetup' ? null : 'pagesetup')}>ページ設定</button>
          <button className="text-btn" onClick={() => setMenu(menu === 'input' ? null : 'input')}>入力</button>
          <button className="text-btn" onClick={() => setShowAbout(true)}>について</button>
        </div>
      </header>

      {/* ドロップダウンメニュー */}
      {menu && (
        <div className="menu-panel" onClick={() => setMenu(null)}>
          <div className="menu-card" onClick={(e) => e.stopPropagation()}>
            {menu === 'file' && (
              <>
                <button onClick={newDoc}>新規文書</button>
                <button onClick={() => { fileRef.current?.click(); setMenu(null) }}>PSD を開く…</button>
                <button onClick={savePsd}>PSD として保存（ダウンロード）</button>
                <p className="menu-note">自動保存は端末内（{storageInfo?.backend ?? '…'}）に保存されます。ファイルとして持ち出すには PSD 保存や書き出しを使ってください。</p>
              </>
            )}
            {menu === 'export' && (
              <>
                <button onClick={savePsd}>PSD（保存形式）</button>
                <button onClick={() => exportImage('png')}>PNG（現在のページ）</button>
                <button onClick={() => exportImage('jpeg')}>JPEG（現在のページ）</button>
                <button onClick={() => exportImage('webp')}>WebP（現在のページ）</button>
                <button onClick={exportPdf}>PDF（全ページ・用紙サイズそのまま）</button>
              </>
            )}
            {menu === 'pagesetup' && (
              <div className="setup-form">
                <label>用紙サイズ
                  <select value={setup.size} onChange={(e) => changeSize(e.target.value as PageSizeName)}>
                    {Object.entries(PAGE_SIZES).map(([k, v]) => <option key={k} value={k}>{v.label}</option>)}
                    <option value="custom">自由サイズ</option>
                  </select>
                </label>
                {setup.size === 'custom' && (
                  <>
                    <label>幅 (mm)<input type="number" value={setup.widthMm} min={30} max={1000} onChange={(e) => applySetup({ widthMm: Number(e.target.value) || 30 })} /></label>
                    <label>高さ (mm)<input type="number" value={setup.heightMm} min={30} max={1000} onChange={(e) => applySetup({ heightMm: Number(e.target.value) || 30 })} /></label>
                  </>
                )}
                <label>向き
                  <select value={setup.orientation} onChange={(e) => changeOrientation(e.target.value as 'portrait' | 'landscape')}>
                    <option value="portrait">縦</option>
                    <option value="landscape">横</option>
                  </select>
                </label>
                <label>余白
                  <select value={setup.marginPreset} onChange={(e) => {
                    const p = e.target.value as 'standard' | 'narrow' | 'wide' | 'custom'
                    if (p !== 'custom') applySetup({ marginPreset: p, marginMm: { ...MARGIN_PRESETS[p] } })
                    else applySetup({ marginPreset: 'custom' })
                  }}>
                    <option value="standard">標準 (20mm)</option>
                    <option value="narrow">狭い (10mm)</option>
                    <option value="wide">広い (30mm)</option>
                    <option value="custom">カスタム</option>
                  </select>
                </label>
                {setup.marginPreset === 'custom' && (
                  <div className="margin-grid">
                    {(['t', 'r', 'b', 'l'] as const).map((k) => (
                      <label key={k}>{k === 't' ? '上' : k === 'r' ? '右' : k === 'b' ? '下' : '左'}
                        <input type="number" value={setup.marginMm[k]} min={0} max={100} onChange={(e) => {
                          const m = { ...setup.marginMm, [k]: Number(e.target.value) || 0 }
                          applySetup({ marginMm: m })
                        }} />
                      </label>
                    ))}
                  </div>
                )}
                <label>背景
                  <select value={setup.background} onChange={(e) => applySetup({ background: e.target.value as PainterdDoc['pageSetup']['background'] })}>
                    <option value="blank">無地</option>
                    <option value="ruled">罫線</option>
                    <option value="grid">方眼</option>
                    <option value="dot">ドット方眼</option>
                    <option value="staff">五線譜</option>
                  </select>
                </label>
              </div>
            )}
            {menu === 'input' && (
              <div className="setup-form">
                <p className="menu-note">描画に使う入力を選んでください（パームリジェクションの強さが変わります）。</p>
                {([
                  ['fingerOnly', '指（マウス）のみ'],
                  ['both', '指（マウス）とスタイラス両用'],
                  ['stylusOnly', 'スタイラスのみ'],
                ] as [InputMode, string][]).map(([v, label]) => (
                  <label key={v} className="radio-row">
                    <input type="radio" name="inputmode" checked={inputMode === v} onChange={() => setInputMode(v)} /> {label}
                  </label>
                ))}
                <p className="menu-note">画面の移動・ズームは2本指（またはホイール／スペース＋ドラッグ）で行います。2本指タップ=元に戻す、3本指タップ=やり直し。</p>
              </div>
            )}
          </div>
        </div>
      )}

      {/* キャンバス */}
      <div
        className="viewport"
        ref={viewportRef}
        onPointerDown={onPointerDown}
        onPointerMove={onPointerMove}
        onPointerUp={endPointer}
        onPointerCancel={endPointer}
        onWheel={onWheel}
        style={{ touchAction: 'none' }}
      >
        <div
          className="page-wrap"
          style={{
            width: pagePxW, height: pagePxH,
            transform: `translate(${pan.x}px, ${pan.y}px) scale(${displayScale})`,
          }}
        >
          <canvas ref={canvasRef} width={pagePxW} height={pagePxH} className="page-canvas" />
          <canvas ref={overlayRef} width={pagePxW} height={pagePxH} className="page-canvas overlay" />
        </div>
        <div className="zoom-indicator">
          <button onClick={() => { setZoom(1); setPan({ x: 40, y: 30 }) }}>フィット</button>
          <span>{Math.round(zoom * 100)}%</span>
        </div>
      </div>

      {/* ページパネル（左・スライドイン） */}
      {showPages && (
        <aside className="side-panel left">
          <div className="panel-head"><span>ページ</span><button onClick={addPage}>＋追加</button></div>
          <div className="thumb-list">
            {doc.pages.map((p, i) => (
              <div key={p.id} className={`thumb-item ${i === doc.activePageIndex ? 'active' : ''}`}>
                <img src={thumbs[p.id]} alt={`ページ ${i + 1}`} onClick={() => {
                  const next = cloneDoc(doc); next.activePageIndex = i; setDoc(next)
                }} />
                <div className="thumb-meta">
                  <span>{i + 1}</span>
                  <button onClick={() => movePage(i, -1)}>↑</button>
                  <button onClick={() => movePage(i, 1)}>↓</button>
                  <button onClick={() => duplicatePage(i)}>複製</button>
                  <button onClick={() => deletePage(i)}>削除</button>
                </div>
              </div>
            ))}
          </div>
        </aside>
      )}

      {/* レイヤーパネル（右・スライドイン） */}
      {showLayers && (
        <aside className="side-panel right">
          <div className="panel-head"><span>レイヤー</span><button onClick={addLayer}>＋追加</button></div>
          <div className="layer-list">
            {layerListTopFirst.map((l) => (
              <div key={l.id} className={`layer-item ${page.activeLayerId === l.id ? 'active' : ''}`}>
                <button className="eye" onClick={() => setLayerProp(l.id, { visible: !l.visible })}>{l.visible ? '👁' : '—'}</button>
                <button className="layer-name" onClick={() => {
                  const next = cloneDoc(doc)
                  next.pages[next.activePageIndex].activeLayerId = l.id
                  setDoc(next)
                }}>{l.name}</button>
                <div className="layer-ops">
                  <button onClick={() => moveLayer(l.id, 1)}>↑</button>
                  <button onClick={() => moveLayer(l.id, -1)}>↓</button>
                  <button onClick={() => duplicateLayer(l.id)}>複製</button>
                  <button onClick={() => deleteLayer(l.id)}>削除</button>
                </div>
                <input type="range" min={0} max={1} step={0.05} value={l.opacity}
                  onChange={(e) => setLayerProp(l.id, { opacity: Number(e.target.value) })} aria-label="レイヤー不透明度" />
              </div>
            ))}
          </div>
          <p className="menu-note">レイヤー種別: ベクター（手書き）を使用中。他種別（ラスター/テキスト/図形/画像）は今後の版で追加予定。</p>
        </aside>
      )}

      {/* 下部ツールバー（ibisPaint 参考） */}
      <footer className="toolbar">
        <div className="tool-group">
          <button className={tool === 'pen' ? 'tool active' : 'tool'} onClick={() => setTool('pen')} title="ペン">🖊</button>
          <button className={tool === 'eraser' ? 'tool active' : 'tool'} onClick={() => setTool('eraser')} title="消しゴム（ストローク）">🧽</button>
          <button className={tool === 'partialEraser' ? 'tool active' : 'tool'} onClick={() => setTool('partialEraser')} title="部分消しゴム">⌫</button>
        </div>
        <div className="tool-group colors">
          {PALETTE.map((c) => (
            <button key={c} className={`swatch ${color === c ? 'active' : ''}`} style={{ background: c }} onClick={() => setColor(c)} aria-label={c} />
          ))}
          <input type="color" value={color} onChange={(e) => setColor(e.target.value)} aria-label="色を選択" />
        </div>
        <div className="tool-group sliders">
          <label>太さ
            <input type="range" min={0.3} max={8} step={0.1} value={brushMm} onChange={(e) => setBrushMm(Number(e.target.value))} />
            <span>{brushMm.toFixed(1)}mm</span>
          </label>
          <label>不透明度
            <input type="range" min={0.1} max={1} step={0.05} value={brushOpacity} onChange={(e) => setBrushOpacity(Number(e.target.value))} />
            <span>{Math.round(brushOpacity * 100)}%</span>
          </label>
        </div>
        <div className="tool-group">
          <button className="tool" onClick={() => { setShowPages(!showPages); setShowLayers(false) }} title="ページ">📄</button>
          <button className="tool" onClick={() => { setShowLayers(!showLayers); setShowPages(false) }} title="レイヤー">🗂</button>
        </div>
      </footer>

      {/* について */}
      {showAbout && (
        <div className="menu-panel" onClick={() => setShowAbout(false)}>
          <div className="menu-card about" onClick={(e) => e.stopPropagation()}>
            <h2>Painterd について</h2>
            <table>
              <tbody>
                <tr><th>アプリ版</th><td>{APP_VERSION}</td></tr>
                <tr><th>ビルド</th><td>{BUILD_LABEL}</td></tr>
                <tr><th>ビルド日時</th><td>{BUILD_DATE}</td></tr>
                <tr><th>コミット</th><td>{GIT_HASH}</td></tr>
                <tr><th>チャンネル</th><td>{CHANNEL}</td></tr>
                <tr><th>Service Worker</th><td>{SW_CACHE_NAME}</td></tr>
                <tr><th>保存方式</th><td>{storageInfo ? storageInfo.backend : '確認中…'}</td></tr>
                <tr><th>永続化</th><td>{storageInfo?.persisted ? '許可済み' : '未許可（ブラウザ判断）'}</td></tr>
                <tr><th>使用量</th><td>{storageInfo ? `${(storageInfo.usage / 1024 / 1024).toFixed(2)} MB / ${(storageInfo.quota / 1024 / 1024 / 1024).toFixed(2)} GB` : '—'}</td></tr>
              </tbody>
            </table>
            <p>自動保存はこの端末の中（OPFS 優先、非対応時は IndexedDB）にのみ保存され、外部へ送信されません。データを持ち出すときは「ファイル → PSD として保存」や書き出しを使ってください。</p>
            {isIOS && <p>iPhone / iPad へのインストール: Safari の共有ボタン →「ホーム画面に追加」でアプリとして使えます。</p>}
            <button onClick={() => setShowAbout(false)}>閉じる</button>
          </div>
        </div>
      )}

      {updateReady && (
        <div className="update-toast">
          新しいバージョンがあります
          <button onClick={() => location.reload()}>再読み込み</button>
        </div>
      )}
      {toast && <div className="toast">{toast}</div>}

      <input ref={fileRef} type="file" accept=".psd,application/vnd.adobe.photoshop" hidden
        onChange={(e) => { const f = e.target.files?.[0]; if (f) void openPsdFile(f); e.target.value = '' }} />
    </div>
  )
}

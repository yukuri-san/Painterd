// ページ描画（背景パターン・レイヤー合成）。画面表示・サムネイル・PSD書き出し・書き出し画像で共用する。
import type { Layer, Page, PageSetup } from './types'
import { drawStroke } from './stroke'

/** 作業解像度：150dpi 相当（px/mm）。DESIGN は 300dpi 基準だが v0.1 は性能と容量のバランスで 150dpi を採用 */
export const WORK_DPI = 150
export const PX_PER_MM = WORK_DPI / 25.4

export function makeCanvas(w: number, h: number): HTMLCanvasElement {
  const c = document.createElement('canvas')
  c.width = Math.max(1, Math.round(w))
  c.height = Math.max(1, Math.round(h))
  return c
}

/** 用紙背景（白地＋罫線/方眼/ドット/五線譜）を描く。margin はガイドとして薄く描く（書き出し時は drawMargin=false 推奨） */
export function drawPaperBackground(
  ctx: CanvasRenderingContext2D,
  setup: PageSetup,
  scale: number,
  opts: { marginGuide?: boolean } = {},
): void {
  const W = setup.widthMm * scale
  const H = setup.heightMm * scale
  ctx.save()
  ctx.fillStyle = '#ffffff'
  ctx.fillRect(0, 0, W, H)
  const m = setup.marginMm
  const innerX = m.l * scale, innerY = m.t * scale
  const innerW = (setup.widthMm - m.l - m.r) * scale
  const innerH = (setup.heightMm - m.t - m.b) * scale
  ctx.beginPath()
  ctx.rect(innerX, innerY, innerW, innerH)
  ctx.clip()
  if (setup.background === 'ruled') {
    ctx.strokeStyle = '#bcd3ee'
    ctx.lineWidth = Math.max(0.6, 0.18 * scale)
    ctx.beginPath()
    for (let y = innerY + 8 * scale; y < innerY + innerH; y += 8 * scale) {
      ctx.moveTo(innerX, y); ctx.lineTo(innerX + innerW, y)
    }
    ctx.stroke()
  } else if (setup.background === 'grid') {
    ctx.strokeStyle = '#d3e2f2'
    ctx.lineWidth = Math.max(0.5, 0.12 * scale)
    ctx.beginPath()
    for (let x = innerX; x <= innerX + innerW; x += 5 * scale) { ctx.moveTo(x, innerY); ctx.lineTo(x, innerY + innerH) }
    for (let y = innerY; y <= innerY + innerH; y += 5 * scale) { ctx.moveTo(innerX, y); ctx.lineTo(innerX + innerW, y) }
    ctx.stroke()
  } else if (setup.background === 'dot') {
    ctx.fillStyle = '#b9c9dd'
    const r = Math.max(0.8, 0.35 * scale)
    for (let x = innerX + 2.5 * scale; x < innerX + innerW; x += 5 * scale) {
      for (let y = innerY + 2.5 * scale; y < innerY + innerH; y += 5 * scale) {
        ctx.beginPath(); ctx.arc(x, y, r, 0, Math.PI * 2); ctx.fill()
      }
    }
  } else if (setup.background === 'staff') {
    ctx.strokeStyle = '#c4cfdd'
    ctx.lineWidth = Math.max(0.6, 0.15 * scale)
    let y = innerY + 6 * scale
    while (y + 4 * 2 * scale < innerY + innerH) {
      ctx.beginPath()
      for (let i = 0; i < 5; i++) { const yy = y + i * 2 * scale; ctx.moveTo(innerX, yy); ctx.lineTo(innerX + innerW, yy) }
      ctx.stroke()
      y += 16 * scale
    }
  }
  ctx.restore()
  if (opts.marginGuide) {
    ctx.save()
    ctx.strokeStyle = 'rgba(90,140,220,0.45)'
    ctx.setLineDash([4, 4])
    ctx.lineWidth = 1
    ctx.strokeRect(innerX, innerY, innerW, innerH)
    ctx.restore()
  }
}

const BLEND_MAP: Record<string, GlobalCompositeOperation> = {
  normal: 'source-over',
  multiply: 'multiply',
  screen: 'screen',
  overlay: 'overlay',
  darken: 'darken',
  lighten: 'lighten',
}

/** 1レイヤーをキャンバスに描く（レイヤーの不透明度・合成モードを適用） */
export function drawLayer(ctx: CanvasRenderingContext2D, layer: Layer, scale: number, pageW: number, pageH: number): void {
  if (!layer.visible) return
  // 合成モード／不透明度を正しく効かせるため、レイヤーは一旦オフスクリーンに描いてから合成する
  const off = makeCanvas(pageW * scale, pageH * scale)
  const octx = off.getContext('2d')!
  for (const img of layer.images) {
    const el = imageCache.get(img.dataUrl)
    if (el && el.complete) octx.drawImage(el, img.x * scale, img.y * scale, img.widthMm * scale, img.heightMm * scale)
  }
  if (layer.rasterDataUrl) {
    const el = imageCache.get(layer.rasterDataUrl)
    if (el && el.complete) octx.drawImage(el, 0, 0, pageW * scale, pageH * scale)
  }
  for (const s of layer.strokes) drawStroke(octx, s, scale)
  ctx.save()
  ctx.globalAlpha = Math.max(0, Math.min(1, layer.opacity))
  ctx.globalCompositeOperation = BLEND_MAP[layer.blend] ?? 'source-over'
  ctx.drawImage(off, 0, 0)
  ctx.restore()
}

const imageCache = new Map<string, HTMLImageElement>()
export function preloadImage(dataUrl: string): HTMLImageElement {
  let el = imageCache.get(dataUrl)
  if (!el) {
    el = new Image()
    el.src = dataUrl
    imageCache.set(dataUrl, el)
  }
  return el
}

/** ページ全体を描いたキャンバスを返す */
export function renderPage(page: Page, setup: PageSetup, scale: number, opts: { marginGuide?: boolean; whitePaper?: boolean } = {}): HTMLCanvasElement {
  const canvas = makeCanvas(setup.widthMm * scale, setup.heightMm * scale)
  const ctx = canvas.getContext('2d')!
  if (opts.whitePaper !== false) drawPaperBackground(ctx, setup, scale, opts)
  // layers 配列は「下→上」の順で保持する
  for (const layer of page.layers) drawLayer(ctx, layer, scale, setup.widthMm, setup.heightMm)
  return canvas
}

/** 1レイヤーだけを描いたキャンバス（PSD 書き出し用・透明背景） */
export function renderLayerCanvas(layer: Layer, setup: PageSetup, scale: number): HTMLCanvasElement {
  const canvas = makeCanvas(setup.widthMm * scale, setup.heightMm * scale)
  const ctx = canvas.getContext('2d')!
  for (const img of layer.images) {
    const el = preloadImage(img.dataUrl)
    if (el.complete) ctx.drawImage(el, img.x * scale, img.y * scale, img.widthMm * scale, img.heightMm * scale)
  }
  if (layer.rasterDataUrl) {
    const el = preloadImage(layer.rasterDataUrl)
    if (el.complete) ctx.drawImage(el, 0, 0, canvas.width, canvas.height)
  }
  for (const s of layer.strokes) drawStroke(ctx, s, scale)
  return canvas
}

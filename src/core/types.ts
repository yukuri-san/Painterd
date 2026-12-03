// Painterd コア型定義（DESIGN.md のハイブリッド構造：ページ > レイヤー > オブジェクト）
// WebX に依存しない独立モジュール。座標はすべてページ基準の mm で保持する。

export type BlendMode = 'normal' | 'multiply' | 'screen' | 'overlay' | 'darken' | 'lighten'

export type LayerKind = 'vector' | 'raster' | 'text' | 'shape' | 'image'

export interface StrokePoint {
  x: number // mm
  y: number // mm
  p: number // 筆圧 0..1
  t: number // ms（ストローク開始からの相対でよい）
}

export interface Stroke {
  id: string
  tool: 'pen' | 'marker' | 'pencil'
  color: string // #rrggbb
  baseWidth: number // mm（筆圧 1.0 のときの太さ）
  opacity: number // 0..1
  points: StrokePoint[]
}

/** 画像オブジェクト（他アプリ PSD の取り込み・将来の画像挿入用） */
export interface ImageItem {
  id: string
  dataUrl: string
  x: number // mm
  y: number // mm
  widthMm: number
  heightMm: number
}

// 以下は v0.1 では型のみ（UI 未実装）。ハイブリッド構造を崩さないためのスタブ。
export interface TextBox {
  id: string
  x: number
  y: number
  widthMm: number
  text: string
  fontSizePt: number
  color: string
}
export interface ShapeItem {
  id: string
  kind: 'rect' | 'ellipse' | 'line' | 'path'
  x: number
  y: number
  widthMm: number
  heightMm: number
  strokeColor: string
  fillColor?: string
}

export interface Layer {
  id: string
  name: string
  kind: LayerKind
  visible: boolean
  opacity: number // 0..1
  blend: BlendMode
  locked?: boolean
  strokes: Stroke[] // kind === 'vector'
  images: ImageItem[] // kind === 'image'
  texts: TextBox[] // kind === 'text'（型のみ）
  shapes: ShapeItem[] // kind === 'shape'（型のみ）
  rasterDataUrl?: string // kind === 'raster'（型のみ・将来タイル化）
}

export interface Page {
  id: string
  layers: Layer[]
  activeLayerId: string
}

export type PageSizeName = 'A3' | 'A4' | 'A5' | 'B4' | 'B5' | 'Letter' | 'Legal' | 'Hagaki' | 'custom'
export type PageBackground = 'blank' | 'ruled' | 'grid' | 'dot' | 'staff'

export interface Margins {
  t: number
  r: number
  b: number
  l: number
}

export interface PageSetup {
  size: PageSizeName
  widthMm: number
  heightMm: number
  orientation: 'portrait' | 'landscape'
  marginMm: Margins
  marginPreset: 'standard' | 'narrow' | 'wide' | 'custom'
  background: PageBackground
}

export interface PainterdDoc {
  version: 1
  app: 'Painterd'
  title: string
  pageSetup: PageSetup
  pages: Page[]
  activePageIndex: number
}

export type InputMode = 'fingerOnly' | 'both' | 'stylusOnly'

export const PAGE_SIZES: Record<Exclude<PageSizeName, 'custom'>, { w: number; h: number; label: string }> = {
  A3: { w: 297, h: 420, label: 'A3 (297×420mm)' },
  A4: { w: 210, h: 297, label: 'A4 (210×297mm)' },
  A5: { w: 148, h: 210, label: 'A5 (148×210mm)' },
  B4: { w: 257, h: 364, label: 'B4 (257×364mm)' },
  B5: { w: 182, h: 257, label: 'B5 (182×257mm)' },
  Letter: { w: 216, h: 279, label: 'レター (216×279mm)' },
  Legal: { w: 216, h: 356, label: 'リーガル (216×356mm)' },
  Hagaki: { w: 100, h: 148, label: 'はがき (100×148mm)' },
}

export const MARGIN_PRESETS: Record<'standard' | 'narrow' | 'wide', Margins> = {
  standard: { t: 20, r: 20, b: 20, l: 20 },
  narrow: { t: 10, r: 10, b: 10, l: 10 },
  wide: { t: 30, r: 30, b: 30, l: 30 },
}

let counter = 0
export function uid(prefix = 'id'): string {
  counter += 1
  return `${prefix}-${Date.now().toString(36)}-${counter.toString(36)}-${Math.floor(Math.random() * 1e6).toString(36)}`
}

export function newLayer(name: string, kind: LayerKind = 'vector'): Layer {
  return {
    id: uid('layer'),
    name,
    kind,
    visible: true,
    opacity: 1,
    blend: 'normal',
    strokes: [],
    images: [],
    texts: [],
    shapes: [],
  }
}

export function newPage(): Page {
  const layer = newLayer('レイヤー 1')
  return { id: uid('page'), layers: [layer], activeLayerId: layer.id }
}

export function defaultPageSetup(): PageSetup {
  return {
    size: 'A4',
    widthMm: 210,
    heightMm: 297,
    orientation: 'portrait',
    marginMm: { ...MARGIN_PRESETS.standard },
    marginPreset: 'standard',
    background: 'blank',
  }
}

export function newDocument(title = '無題'): PainterdDoc {
  return {
    version: 1,
    app: 'Painterd',
    title,
    pageSetup: defaultPageSetup(),
    pages: [newPage()],
    activePageIndex: 0,
  }
}

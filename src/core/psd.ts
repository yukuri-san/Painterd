// PSD 入出力（ag-psd 使用）
//
//
// ag-psd は PSD の Image Resources のうち XMP メタデータ（リソースID 1060）を
// `psd.imageResources.xmpMetadata`（文字列）として読み書きできる。
// Painterd はここに最小限の XMP パケットを作り、その中に独自要素
// <painterd:doc>Base64(UTF-8 JSON)</painterd:doc>
// として文書全体（ベクター点列・筆圧・用紙設定・ページ/レイヤー構造）を埋め込む。
// - Photoshop 等の他アプリは未知の XMP 要素を無視するので、通常レイヤーとして開ける
// - Painterd で開けば XMP から完全復元できる
// - 他アプリで再保存されて XMP が落ちた場合は、通常レイヤーを画像として取り込む（劣化するが壊れない）
import { initializeCanvas, readPsd, writePsdUint8Array, type Layer as PsdLayer, type Psd} from 'ag-psd'
import type { PainterdDoc, Layer} from './types'
import { newDocument, newLayer, uid} from './types'
import { PX_PER_MM, renderLayerCanvas, renderPage, preloadImage} from './render'

let canvasInitDone = false
function ensureCanvasInit(): void {
if (canvasInitDone) return
canvasInitDone = true
initializeCanvas((w, h) => {
const c = document.createElement('canvas')
c.width = w
c.height = h
return c
})
}

// ---- Base64（UTF-8 対応） ----
function utf8ToBase64(text: string): string {
const bytes = new TextEncoder().encode(text)
let bin = ''
const chunk = 0x8000
for (let i = 0; i < bytes.length; i += chunk) {
bin += String.fromCharCode(...bytes.subarray(i, i + chunk))
}
return btoa(bin)
}
function base64ToUtf8(b64: string): string {
const bin = atob(b64)
const bytes = new Uint8Array(bin.length)
for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i)
return new TextDecoder().decode(bytes)
}

const XMP_OPEN = '<painterd:doc>'
const XMP_CLOSE = '</painterd:doc>'

export function buildXmp(doc: PainterdDoc): string {
const payload = utf8ToBase64(JSON.stringify(doc))
return [
'<?xpacket begin="﻿" id="W5M0MpCehiHzreSzNTczkc9d"?>',
'<x:xmpmeta xmlns:x="adobe:ns:meta/">',
' <rdf:RDF xmlns:rdf="http://www.w3.org/1999/02/22-rdf-syntax-ns#">',
' <rdf:Description rdf:about="" xmlns:painterd="https://github.com/yukuri-san/Painterd/ns/1.0/">',
` ${XMP_OPEN}${payload}${XMP_CLOSE}`,
' </rdf:Description>',
' </rdf:RDF>',
'</x:xmpmeta>',
'<?xpacket end="w"?>',
].join('\n')
}

export function extractPainterdDoc(xmp: string | undefined): PainterdDoc | null {
if (!xmp) return null
const start = xmp.indexOf(XMP_OPEN)
const end = xmp.indexOf(XMP_CLOSE)
if (start < 0 || end < 0 || end <= start) return null
try {
const parsed = JSON.parse(base64ToUtf8(xmp.slice(start + XMP_OPEN.length, end).trim())) as PainterdDoc
if (parsed && parsed.app === 'Painterd' && Array.isArray(parsed.pages)) return parsed
} catch {
/* 壊れた拡張データは無視して通常取り込みにフォールバック */
}
return null
}

/** 文書を PSD バイト列に変換する。ページ=トップレベルグループ、レイヤー=標準PSDレイヤー（作業解像度でラスター化） */
export function docToPsdBytes(doc: PainterdDoc): Uint8Array {
ensureCanvasInit()
const setup = doc.pageSetup
const widthPx = Math.round(setup.widthMm * PX_PER_MM)
const heightPx = Math.round(setup.heightMm * PX_PER_MM)

// ag-psd の children は「ファイル順 = 下→上」。ページ/レイヤーとも配列順（下→上）で渡す。
// ページは上にあるページほど後に描く想定だが、PSD 上では各ページが独立グループなので順序は見た目に影響しない。
const pageGroups: PsdLayer[] = doc.pages.map((page, pi) => {
const children: PsdLayer[] = page.layers.map((layer) => {
const canvas = renderLayerCanvas(layer, setup, PX_PER_MM)
return {
name: layer.name,
canvas,
opacity: layer.opacity,
hidden:!layer.visible,
blendMode: (layer.blend === 'normal'? 'normal': layer.blend) as PsdLayer['blendMode'],
top: 0,
left: 0,
bottom: heightPx,
right: widthPx,
}
})
return { name: `Page ${pi + 1}`, children, opened: false}
})

// 合成プレビュー用に全ページを重ねたキャンバス（先頭ページを代表にする）
const composite = renderPage(doc.pages[0], setup, PX_PER_MM, { whitePaper: true})

const psd: Psd = {
width: widthPx,
height: heightPx,
children: pageGroups,
canvas: composite,
imageResources: {
xmpMetadata: buildXmp(doc),
resolutionInfo: {
horizontalResolution: PX_PER_MM * 25.4,
horizontalResolutionUnit: 'PPI',
widthUnit: 'Centimeters',
verticalResolution: PX_PER_MM * 25.4,
verticalResolutionUnit: 'PPI',
heightUnit: 'Centimeters',
},
},
}
return writePsdUint8Array(psd)
}

/** PSD バイト列を読み込む。Painterd 拡張データがあれば完全復元、無ければ通常レイヤーを画像として取り込む */
export async function psdBytesToDoc(bytes: ArrayBuffer, fileName: string): Promise<PainterdDoc> {
ensureCanvasInit()
const psd = readPsd(bytes, { skipThumbnail: true})
const restored = extractPainterdDoc(psd.imageResources?.xmpMetadata)
if (restored) return restored

// ---- 外部 PSD のベストエフォート取り込み ----
const doc = newDocument(fileName.replace(/\.psd$/i, '') || '取り込んだPSD')
// キャンバスサイズから用紙サイズを逆算（作業解像度 px/mm で割る）
doc.pageSetup.widthMm = Math.max(10, Math.round(psd.width / PX_PER_MM))
doc.pageSetup.heightMm = Math.max(10, Math.round(psd.height / PX_PER_MM))
doc.pageSetup.size = 'custom'
doc.pageSetup.orientation = doc.pageSetup.widthMm > doc.pageSetup.heightMm? 'landscape': 'portrait'

const flat: PsdLayer[] = []
const walk = (layers: PsdLayer[] | undefined) => {
if (!layers) return
for (const l of layers) {
if (l.children && l.children.length) walk(l.children)
else if (l.canvas) flat.push(l)
}
}
walk(psd.children)

const page = doc.pages[0]
page.layers = []
for (const l of flat) {
if (!l.canvas) continue
const layer: Layer = newLayer(l.name || 'レイヤー', 'image')
layer.visible =!l.hidden
layer.opacity = typeof l.opacity === 'number'? l.opacity: 1
const dataUrl = l.canvas.toDataURL('image/png')
preloadImage(dataUrl)
layer.images = [{
id: uid('img'),
dataUrl,
x: (l.left?? 0) / PX_PER_MM,
y: (l.top?? 0) / PX_PER_MM,
widthMm: l.canvas.width / PX_PER_MM,
heightMm: l.canvas.height / PX_PER_MM,
}]
page.layers.push(layer)
}
if (page.layers.length === 0) {
// レイヤーが取れない場合は合成画像を1枚で取り込む
const layer: Layer = newLayer('合成画像', 'image')
if (psd.canvas) {
const dataUrl = psd.canvas.toDataURL('image/png')
preloadImage(dataUrl)
layer.images = [{ id: uid('img'), dataUrl, x: 0, y: 0, widthMm: doc.pageSetup.widthMm, heightMm: doc.pageSetup.heightMm}]
}
page.layers = [layer]
}
page.activeLayerId = page.layers[page.layers.length - 1].id
return doc
}

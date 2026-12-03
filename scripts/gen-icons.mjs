// アイコン＆スクリーンショット生成スクリプト（依存なし・Node 標準のみ）
// 実行: npm run icons  → public/ に PNG 一式を生成する
// iPad/iPhone は SVG の apple-touch-icon を読まないため、アイコンは全て PNG で用意する。
import { deflateSync } from 'node:zlib'
import { writeFileSync, mkdirSync } from 'node:fs'
import { dirname } from 'node:path'

// ---------- 最小 PNG エンコーダ ----------
const crcTable = (() => {
  const t = new Int32Array(256)
  for (let n = 0; n < 256; n++) {
    let c = n
    for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1
    t[n] = c
  }
  return t
})()
function crc32(buf) {
  let c = 0xffffffff
  for (let i = 0; i < buf.length; i++) c = crcTable[(c ^ buf[i]) & 0xff] ^ (c >>> 8)
  return (c ^ 0xffffffff) >>> 0
}
function chunk(type, data) {
  const len = Buffer.alloc(4)
  len.writeUInt32BE(data.length)
  const td = Buffer.concat([Buffer.from(type, 'ascii'), data])
  const crc = Buffer.alloc(4)
  crc.writeUInt32BE(crc32(td))
  return Buffer.concat([len, td, crc])
}
function encodePng(rgba, w, h) {
  const raw = Buffer.alloc((w * 4 + 1) * h)
  for (let y = 0; y < h; y++) {
    raw[y * (w * 4 + 1)] = 0
    rgba.copy(raw, y * (w * 4 + 1) + 1, y * w * 4, (y + 1) * w * 4)
  }
  const ihdr = Buffer.alloc(13)
  ihdr.writeUInt32BE(w, 0)
  ihdr.writeUInt32BE(h, 4)
  ihdr[8] = 8; ihdr[9] = 6 // 8bit RGBA
  return Buffer.concat([
    Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
    chunk('IHDR', ihdr),
    chunk('IDAT', deflateSync(raw, { level: 9 })),
    chunk('IEND', Buffer.alloc(0)),
  ])
}

// ---------- 小さなラスタ描画 ----------
function makeRaster(w, h) {
  const buf = Buffer.alloc(w * h * 4)
  const set = (x, y, [r, g, b, a]) => {
    x = Math.round(x); y = Math.round(y)
    if (x < 0 || y < 0 || x >= w || y >= h) return
    const i = (y * w + x) * 4
    const alpha = a / 255
    buf[i] = Math.round(buf[i] * (1 - alpha) + r * alpha)
    buf[i + 1] = Math.round(buf[i + 1] * (1 - alpha) + g * alpha)
    buf[i + 2] = Math.round(buf[i + 2] * (1 - alpha) + b * alpha)
    buf[i + 3] = Math.min(255, buf[i + 3] + a)
  }
  const rect = (x0, y0, x1, y1, col) => { for (let y = y0; y < y1; y++) for (let x = x0; x < x1; x++) set(x, y, col) }
  const circle = (cx, cy, r, col) => {
    for (let y = Math.floor(cy - r); y <= cy + r; y++)
      for (let x = Math.floor(cx - r); x <= cx + r; x++)
        if ((x - cx) ** 2 + (y - cy) ** 2 <= r * r) set(x, y, col)
  }
  const thickLine = (x0, y0, x1, y1, width, col) => {
    const steps = Math.max(Math.abs(x1 - x0), Math.abs(y1 - y0), 1)
    for (let i = 0; i <= steps; i++) {
      const t = i / steps
      circle(x0 + (x1 - x0) * t, y0 + (y1 - y0) * t, width / 2, col)
    }
  }
  return { buf, set, rect, circle, thickLine, w, h }
}

const BG = [27, 30, 36, 255]
const ACCENT = [77, 163, 255, 255]
const PAPER = [255, 255, 255, 255]
const INK = [26, 26, 26, 255]
const GRAYLINE = [180, 195, 215, 255]

/** ペンと紙のグリフを (cx,cy) 中心・size 幅で描く */
function drawGlyph(R, cx, cy, size, mono = false) {
  const s = size / 100
  const paper = mono ? [255, 255, 255, 255] : PAPER
  const ink = mono ? [0, 0, 0, 255] : INK
  const line = mono ? [0, 0, 0, 255] : GRAYLINE
  const pen = mono ? [255, 255, 255, 255] : ACCENT
  // 紙
  R.rect(cx - 30 * s, cy - 38 * s, cx + 22 * s, cy + 38 * s, paper)
  // 罫線
  for (let i = -2; i <= 2; i++) R.thickLine(cx - 22 * s, cy + i * 13 * s, cx + 14 * s, cy + i * 13 * s, 3.2 * s, line)
  // 手書き風の線
  R.thickLine(cx - 22 * s, cy - 26 * s, cx - 2 * s, cy - 26 * s, 4 * s, ink)
  R.thickLine(cx - 22 * s, cy, cx + 6 * s, cy, 4 * s, ink)
  // ペン（斜め）
  R.thickLine(cx + 2 * s, cy + 34 * s, cx + 34 * s, cy - 20 * s, 11 * s, pen)
  R.thickLine(cx + 2 * s, cy + 34 * s, cx - 4 * s, cy + 40 * s, 6 * s, mono ? [255, 255, 255, 255] : [255, 180, 60, 255])
}

function save(path, R) {
  mkdirSync(dirname(path), { recursive: true })
  writeFileSync(path, encodePng(R.buf, R.w, R.h))
  console.log('wrote', path)
}

// 通常アイコン（角丸風：背景は全面、OS 側でマスクされる前提でグリフを内側に）
for (const size of [192, 512]) {
  const R = makeRaster(size, size)
  R.rect(0, 0, size, size, BG)
  drawGlyph(R, size / 2, size / 2, size * 0.92)
  save(`public/icon-${size}.png`, R)
}
// apple-touch-icon 180
{
  const R = makeRaster(180, 180)
  R.rect(0, 0, 180, 180, BG)
  drawGlyph(R, 90, 90, 180 * 0.92)
  save('public/apple-touch-icon.png', R)
}
// maskable 512（全面背景＋安全圏 80% 内にグリフ）
{
  const R = makeRaster(512, 512)
  R.rect(0, 0, 512, 512, BG)
  drawGlyph(R, 256, 256, 512 * 0.72)
  save('public/icon-maskable-512.png', R)
}
// monochrome 512（単色シルエット：透明地に白）
{
  const R = makeRaster(512, 512)
  drawGlyph(R, 256, 256, 512 * 0.8, true)
  save('public/icon-monochrome-512.png', R)
}
// favicon 48 / shortcut 用 96
for (const size of [48, 96]) {
  const R = makeRaster(size, size)
  R.rect(0, 0, size, size, BG)
  drawGlyph(R, size / 2, size / 2, size * 0.95)
  save(`public/icon-${size}.png`, R)
}

// ---------- スクリーンショット（ダミー画面） ----------
function dummyScreen(w, h, wide) {
  const R = makeRaster(w, h)
  R.rect(0, 0, w, h, BG)
  const barH = Math.round(h * 0.07)
  R.rect(0, 0, w, barH, [38, 43, 51, 255]) // 上部バー
  R.thickLine(w * 0.03, barH / 2, w * 0.12, barH / 2, barH * 0.16, ACCENT)
  // ページ（A4縦のつもり）
  const pw = wide ? h * 0.52 : w * 0.82
  const ph = pw * 1.414
  const px = (w - pw) / 2, py = barH + (h - barH - ph) / 2 - h * 0.03
  R.rect(px, py, px + pw, py + ph, PAPER)
  // 罫線と手書き
  for (let i = 1; i < 9; i++) R.thickLine(px + pw * 0.08, py + ph * 0.1 * i, px + pw * 0.92, py + ph * 0.1 * i, 2, GRAYLINE)
  for (let t = 0; t <= 60; t++) {
    const x = px + pw * (0.12 + 0.5 * (t / 60))
    const y = py + ph * 0.22 + Math.sin(t / 7) * ph * 0.02
    R.circle(x, y, pw * 0.008, INK)
  }
  R.thickLine(px + pw * 0.12, py + ph * 0.45, px + pw * 0.7, py + ph * 0.45, pw * 0.012, [229, 57, 53, 255])
  R.thickLine(px + pw * 0.12, py + ph * 0.65, px + pw * 0.55, py + ph * 0.65, pw * 0.012, [30, 136, 229, 255])
  // 下部ツールバー
  const tbY = h - barH * 1.2
  R.rect(0, tbY, w, h, [38, 43, 51, 255])
  for (let i = 0; i < 6; i++) R.circle(w * (0.1 + 0.16 * i), tbY + barH * 0.6, barH * 0.26, i === 0 ? ACCENT : [90, 100, 115, 255])
  return R
}
save('public/screenshot-wide.png', dummyScreen(1280, 720, true))
save('public/screenshot-narrow.png', dummyScreen(720, 1280, false))

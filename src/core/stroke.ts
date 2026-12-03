// 可変幅ストロークのアウトラインレンダラ（perfect-freehand 方式の自前実装）
// 点列（mm, 筆圧）から左右のアウトラインを生成し、塗りつぶしパスとして描く。
import type { Stroke, StrokePoint } from './types'

/** 入り抜き：ストローク両端で半径を細くする係数（端からの距離と筆圧で決める） */
function taperFactor(index: number, total: number): number {
  const edge = Math.min(6, Math.floor(total / 2))
  if (edge <= 0) return 1
  const fromStart = index / edge
  const fromEnd = (total - 1 - index) / edge
  const f = Math.min(1, fromStart, fromEnd)
  return 0.25 + 0.75 * f
}

/** 筆圧を半径に変換する。指・マウス（筆圧が一定 0.5 で来る場合）は速度で補正済みの p を使う */
export function strokeOutline(points: StrokePoint[], baseWidthMm: number): { left: [number, number][]; right: [number, number][] } {
  const n = points.length
  const left: [number, number][] = []
  const right: [number, number][] = []
  if (n === 0) return { left, right }
  for (let i = 0; i < n; i++) {
    const p = points[i]
    const prev = points[Math.max(0, i - 1)]
    const next = points[Math.min(n - 1, i + 1)]
    let dx = next.x - prev.x
    let dy = next.y - prev.y
    const len = Math.hypot(dx, dy) || 1
    dx /= len
    dy /= len
    // 進行方向の法線
    const nx = -dy
    const ny = dx
    const pressure = Math.max(0.05, Math.min(1, p.p))
    const r = (baseWidthMm / 2) * (0.15 + 0.85 * pressure) * taperFactor(i, n)
    left.push([p.x + nx * r, p.y + ny * r])
    right.push([p.x - nx * r, p.y - ny * r])
  }
  return { left, right }
}

/** ストロークを ctx に描く。scale = px/mm。座標はページ左上原点。 */
export function drawStroke(ctx: CanvasRenderingContext2D, stroke: Stroke, scale: number): void {
  const pts = stroke.points
  if (pts.length === 0) return
  ctx.save()
  ctx.globalAlpha = Math.max(0, Math.min(1, stroke.opacity))
  ctx.fillStyle = stroke.color
  if (pts.length === 1) {
    const r = (stroke.baseWidth / 2) * (0.15 + 0.85 * Math.max(0.05, pts[0].p)) * scale
    ctx.beginPath()
    ctx.arc(pts[0].x * scale, pts[0].y * scale, Math.max(0.5, r), 0, Math.PI * 2)
    ctx.fill()
    ctx.restore()
    return
  }
  const { left, right } = strokeOutline(pts, stroke.baseWidth)
  ctx.beginPath()
  ctx.moveTo(left[0][0] * scale, left[0][1] * scale)
  // 2次ベジェで滑らかに結ぶ
  for (let i = 1; i < left.length - 1; i++) {
    const xc = (left[i][0] + left[i + 1][0]) / 2
    const yc = (left[i][1] + left[i + 1][1]) / 2
    ctx.quadraticCurveTo(left[i][0] * scale, left[i][1] * scale, xc * scale, yc * scale)
  }
  ctx.lineTo(left[left.length - 1][0] * scale, left[left.length - 1][1] * scale)
  for (let i = right.length - 1; i > 0; i--) {
    const xc = (right[i][0] + right[i - 1][0]) / 2
    const yc = (right[i][1] + right[i - 1][1]) / 2
    ctx.quadraticCurveTo(right[i][0] * scale, right[i][1] * scale, xc * scale, yc * scale)
  }
  ctx.lineTo(right[0][0] * scale, right[0][1] * scale)
  ctx.closePath()
  ctx.fill()
  ctx.restore()
}

/** ストロークのバウンディングボックス（mm） */
export function strokeBounds(stroke: Stroke): { x: number; y: number; w: number; h: number } {
  let minX = Infinity, minY = Infinity, maxX = -Infinity, maxY = -Infinity
  for (const p of stroke.points) {
    minX = Math.min(minX, p.x); minY = Math.min(minY, p.y)
    maxX = Math.max(maxX, p.x); maxY = Math.max(maxY, p.y)
  }
  const pad = stroke.baseWidth
  return { x: minX - pad, y: minY - pad, w: maxX - minX + pad * 2, h: maxY - minY + pad * 2 }
}

/** 点とストローク中心線の最小距離（mm）— ストローク消しゴムのヒット判定用 */
export function distanceToStroke(x: number, y: number, stroke: Stroke): number {
  let best = Infinity
  const pts = stroke.points
  for (let i = 0; i < pts.length; i++) {
    if (i > 0) {
      const a = pts[i - 1], b = pts[i]
      const abx = b.x - a.x, aby = b.y - a.y
      const l2 = abx * abx + aby * aby
      let t = l2 === 0 ? 0 : ((x - a.x) * abx + (y - a.y) * aby) / l2
      t = Math.max(0, Math.min(1, t))
      const d = Math.hypot(x - (a.x + abx * t), y - (a.y + aby * t))
      if (d < best) best = d
    } else {
      const d = Math.hypot(x - pts[0].x, y - pts[0].y)
      if (d < best) best = d
    }
  }
  return best
}

/**
 * 部分消しゴム：中心 (x,y) 半径 r（mm）に入った点を除去し、
 * 残った連続ランを新しいストローク列として返す。
 */
export function eraseStrokePart(stroke: Stroke, x: number, y: number, r: number): Stroke[] {
  const runs: StrokePoint[][] = []
  let current: StrokePoint[] = []
  for (const p of stroke.points) {
    if (Math.hypot(p.x - x, p.y - y) <= r) {
      if (current.length >= 2) runs.push(current)
      current = []
    } else {
      current.push(p)
    }
  }
  if (current.length >= 2) runs.push(current)
  // 1点だけ残ったランはドットとして残す
  return runs.map((points, i) => ({ ...stroke, id: i === 0 ? stroke.id : `${stroke.id}-p${i}`, points }))
}

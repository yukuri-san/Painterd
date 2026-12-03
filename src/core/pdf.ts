// 最小構成の複数ページ PDF 生成（外部依存なし）
// 各ページを JPEG 化して PDF の画像 XObject として埋め込む。用紙サイズは mm → pt で正確に設定する。
import type { PainterdDoc } from './types'
import { PX_PER_MM, renderPage } from './render'

function canvasToJpegBytes(canvas: HTMLCanvasElement, quality = 0.92): Promise<Uint8Array> {
  return new Promise((resolve, reject) => {
    canvas.toBlob((blob) => {
      if (!blob) return reject(new Error('JPEG化に失敗'))
      blob.arrayBuffer().then((ab) => resolve(new Uint8Array(ab)), reject)
    }, 'image/jpeg', quality)
  })
}

const te = new TextEncoder()

export async function docToPdfBytes(doc: PainterdDoc): Promise<Uint8Array> {
  const setup = doc.pageSetup
  const pageWpt = (setup.widthMm / 25.4) * 72
  const pageHpt = (setup.heightMm / 25.4) * 72

  const images: Uint8Array[] = []
  for (const page of doc.pages) {
    const canvas = renderPage(page, setup, PX_PER_MM, { whitePaper: true })
    images.push(await canvasToJpegBytes(canvas))
  }

  // オブジェクト構成: 1=Catalog, 2=Pages, 以降ページごとに Page/Content/Image の3つ
  const objects: Uint8Array[] = []
  const pushObj = (data: string | Uint8Array) => {
    objects.push(typeof data === 'string' ? te.encode(data) : data)
    return objects.length // 1-based object number
  }

  pushObj('') // 1: Catalog（後で埋める）
  pushObj('') // 2: Pages（後で埋める）
  const pageObjNums: number[] = []

  images.forEach((img, i) => {
    const canvasW = Math.round(setup.widthMm * PX_PER_MM)
    const canvasH = Math.round(setup.heightMm * PX_PER_MM)
    const imgObj = objects.length + 3 // この後の順序: content, page, image のため先に番号だけ確定
    const content = `q\n${pageWpt.toFixed(2)} 0 0 ${pageHpt.toFixed(2)} 0 0 cm\n/Im${i} Do\nQ\n`
    const contentObj = pushObj(`<< /Length ${content.length} >>\nstream\n${content}endstream`)
    const pageObj = pushObj(
      `<< /Type /Page /Parent 2 0 R /MediaBox [0 0 ${pageWpt.toFixed(2)} ${pageHpt.toFixed(2)}] ` +
      `/Resources << /XObject << /Im${i} ${imgObj} 0 R >> >> /Contents ${contentObj} 0 R >>`,
    )
    pageObjNums.push(pageObj)
    const header = te.encode(
      `<< /Type /XObject /Subtype /Image /Width ${canvasW} /Height ${canvasH} ` +
      `/ColorSpace /DeviceRGB /BitsPerComponent 8 /Filter /DCTDecode /Length ${img.length} >>\nstream\n`,
    )
    const footer = te.encode('\nendstream')
    const merged = new Uint8Array(header.length + img.length + footer.length)
    merged.set(header, 0)
    merged.set(img, header.length)
    merged.set(footer, header.length + img.length)
    pushObj(merged)
  })

  objects[0] = te.encode('<< /Type /Catalog /Pages 2 0 R >>')
  objects[1] = te.encode(`<< /Type /Pages /Kids [${pageObjNums.map((n) => `${n} 0 R`).join(' ')}] /Count ${pageObjNums.length} >>`)

  // 書き出し（xref テーブル付き）
  const chunks: Uint8Array[] = []
  let offset = 0
  const push = (u: Uint8Array) => { chunks.push(u); offset += u.length }
  push(te.encode('%PDF-1.4\n%\xE2\xE3\xCF\xD3\n'))
  const offsets: number[] = []
  objects.forEach((obj, i) => {
    offsets.push(offset)
    push(te.encode(`${i + 1} 0 obj\n`))
    push(obj)
    push(te.encode('\nendobj\n'))
  })
  const xrefStart = offset
  let xref = `xref\n0 ${objects.length + 1}\n0000000000 65535 f \n`
  for (const off of offsets) xref += `${String(off).padStart(10, '0')} 00000 n \n`
  xref += `trailer\n<< /Size ${objects.length + 1} /Root 1 0 R >>\nstartxref\n${xrefStart}\n%%EOF\n`
  push(te.encode(xref))

  const total = chunks.reduce((a, c) => a + c.length, 0)
  const out = new Uint8Array(total)
  let pos = 0
  for (const c of chunks) { out.set(c, pos); pos += c.length }
  return out
}

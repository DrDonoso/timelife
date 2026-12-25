import {
  LineCapStyle, PDFDocument, PageSizes, StandardFonts, popGraphicsState, pushGraphicsState, rgb, scale, translate,
  type PDFPage,
} from 'pdf-lib'
import { BookImageError, type createBookQueue } from './yearbook'
import styles from './Album.module.css'

// About 170 dpi across the photo area of an A4 page. Never enlarge the source bitmap.
const PHOTO_EDGE = 1200
const JPEG_QUALITY = 0.78

async function bitmap(width: number, height: number, type: 'image/jpeg' | 'image/png', paint: (ctx: CanvasRenderingContext2D) => void) {
  const canvas = document.createElement('canvas')
  canvas.width = Math.max(1, Math.round(width))
  canvas.height = Math.max(1, Math.round(height))
  try {
    const ctx = canvas.getContext('2d')
    if (!ctx) throw new Error('Canvas unavailable')
    ctx.fillStyle = '#fff'
    ctx.fillRect(0, 0, canvas.width, canvas.height)
    paint(ctx)
    const blob = await new Promise<Blob | null>((resolve) => canvas.toBlob(resolve, type, JPEG_QUALITY))
    if (!blob || blob.type !== type) throw new Error('Could not encode yearbook image')
    return await blob.arrayBuffer()
  } finally {
    canvas.width = canvas.height = 0
  }
}

async function photo(frame: HTMLElement, signal: AbortSignal) {
  const { src, event } = frame.dataset
  if (!src || !event) throw new Error('Incomplete yearbook image')
  const image = new Image()
  const release = () => image.removeAttribute('src')
  signal.addEventListener('abort', release, { once: true })
  try {
    image.src = src
    try {
      await image.decode()
    } catch {
      signal.throwIfAborted()
      throw new BookImageError(Number(event))
    }
    signal.throwIfAborted()
    const { naturalWidth: width, naturalHeight: height } = image
    if (!width || !height) throw new BookImageError(Number(event))
    const factor = Math.min(1, PHOTO_EDGE / Math.max(width, height))
    return await bitmap(width * factor, height * factor, 'image/jpeg', (ctx) => {
      ctx.imageSmoothingQuality = 'high'
      ctx.drawImage(image, 0, 0, ctx.canvas.width, ctx.canvas.height)
    })
  } finally {
    signal.removeEventListener('abort', release)
    release()
  }
}

function bookFonts(pdf: PDFDocument) {
  const regular = pdf.embedStandardFont(StandardFonts.Helvetica)
  return {
    regular,
    bold: pdf.embedStandardFont(StandardFonts.HelveticaBold),
    title: pdf.embedStandardFont(StandardFonts.TimesRomanBold),
    characters: new Set(regular.getCharacterSet().map((code) => String.fromCodePoint(code))),
  }
}

/** Use the browser's actual line breaks, including balanced headings and pre-wrapped notes. */
function lines(node: Text) {
  const range = document.createRange()
  range.selectNodeContents(node)
  const result: { text: string; rect: DOMRect }[] = []
  let start = 0
  function finish(end: number) {
    const text = node.data.slice(start, end).replace(/[\r\n]/g, '').normalize('NFC')
    if (text.trim()) {
      range.setStart(node, start)
      range.setEnd(node, end)
      result.push({ text, rect: range.getBoundingClientRect() })
    }
    start = end
  }
  if (range.getClientRects().length > 1) {
    let offset = 0
    let bottom = -Infinity
    for (const char of node.data) {
      range.setStart(node, offset)
      range.setEnd(node, offset + char.length)
      const rect = range.getBoundingClientRect()
      if (rect.top + rect.height / 2 > bottom) {
        finish(offset)
        bottom = rect.bottom
      }
      offset += char.length
    }
  }
  finish(node.length)
  return result
}

function ink(color: string) {
  const channels = color.match(/\d+/g)
  if (channels?.length !== 3) throw new Error('Expected an opaque yearbook colour')
  const [red, green, blue] = channels.map((channel) => Number(channel) / 255)
  return rgb(red, green, blue)
}

async function drawSheet(page: PDFPage, sheet: HTMLElement, fonts: ReturnType<typeof bookFonts>, signal: AbortSignal) {
  const paper = sheet.getBoundingClientRect()
  if (!paper.width || !paper.height) throw new Error('Missing yearbook page layout')
  const points = page.getWidth() / paper.width
  const box = (rect: DOMRect) => ({
    x: (rect.left - paper.left) * points,
    y: (paper.bottom - rect.bottom) * points,
    width: rect.width * points,
    height: rect.height * points,
  })

  const frame = sheet.querySelector<HTMLElement>(`.${styles.photo}`)
  if (frame) {
    const image = await page.doc.embedJpg(await photo(frame, signal))
    signal.throwIfAborted()
    const area = box(frame.getBoundingClientRect())
    const { width, height } = image.scaleToFit(area.width, area.height)
    page.drawImage(image, { x: area.x + (area.width - width) / 2, y: area.y, width, height })
  }

  for (const svg of sheet.querySelectorAll('svg')) {
    const bounds = box(svg.getBoundingClientRect())
    const style = getComputedStyle(svg)
    for (const path of svg.querySelectorAll('path[d]')) {
      page.drawSvgPath(path.getAttribute('d')!, {
        x: bounds.x, y: bounds.y + bounds.height, scale: bounds.width / svg.viewBox.baseVal.width,
        borderColor: ink(style.stroke), borderWidth: parseFloat(style.strokeWidth), borderLineCap: LineCapStyle.Round,
        color: style.fill === 'none' ? undefined : ink(style.fill),
      })
    }
  }
  const flourish = sheet.querySelector(`.${styles.flourish}`)
  if (flourish) page.drawRectangle({ ...box(flourish.getBoundingClientRect()), color: ink(getComputedStyle(flourish).borderTopColor) })

  const walker = document.createTreeWalker(sheet, NodeFilter.SHOW_TEXT)
  for (let node = walker.nextNode(); node; node = walker.nextNode()) {
    if (!(node instanceof Text) || !node.parentElement || !node.data.trim()) continue
    const style = getComputedStyle(node.parentElement)
    const font = node.parentElement.closest('h2') ? fonts.title : Number(style.fontWeight) >= 600 ? fonts.bold : fonts.regular
    const size = parseFloat(style.fontSize) * points
    for (const line of lines(node)) {
      const text = style.textTransform === 'uppercase' ? line.text.toUpperCase() : line.text
      const bounds = box(line.rect)
      const characters = Array.from(text)
      if (characters.every((char) => fonts.characters.has(char))) {
        // PDF's built-in fonts need no font files. Fit their advances to the measured line.
        const width = characters.reduce((sum, char) => sum + font.widthOfTextAtSize(char, size), 0)
        const baseline = bounds.y + (bounds.height - font.heightAtSize(size, { descender: false })) / 2
        page.pushOperators(pushGraphicsState(), translate(bounds.x, baseline), scale(bounds.width / width, 1))
        page.drawText(text, { font, size, color: ink(style.color) })
        page.pushOperators(popGraphicsState())
      } else {
        // Keep emoji and other scripts intact without rasterising the rest of the page.
        const bytes = await bitmap(line.rect.width * 2, line.rect.height * 2, 'image/png', (ctx) => {
          ctx.font = `${style.fontWeight} ${parseFloat(style.fontSize) * 2}px ${style.fontFamily}`
          ctx.fillStyle = style.color
          ctx.textBaseline = 'middle'
          ctx.fillText(text, 0, ctx.canvas.height / 2, ctx.canvas.width)
        })
        signal.throwIfAborted()
        page.drawImage(await page.doc.embedPng(bytes), bounds)
      }
    }
  }
}

export async function createBookPdf(
  root: HTMLDivElement, signal: AbortSignal, run: ReturnType<typeof createBookQueue>, progress: (done: number) => void,
) {
  const pdf = await PDFDocument.create({ updateMetadata: false })
  const fonts = bookFonts(pdf)
  // Allocate in reading order; the bounded pool can finish the photos in any order.
  const pages = Array.from(root.querySelectorAll('article'), (sheet) => ({ sheet, page: pdf.addPage(PageSizes.A4) }))
  let done = 0
  await Promise.all(pages.map(({ sheet, page }) => run(signal, async () => {
    await drawSheet(page, sheet, fonts, signal)
    signal.throwIfAborted()
    progress(++done)
  })))
  signal.throwIfAborted()
  const bytes = await pdf.save()
  const data = bytes.buffer instanceof ArrayBuffer && bytes.buffer.byteLength === bytes.byteLength ? bytes.buffer : bytes.slice()
  return new Blob([data], { type: 'application/pdf' })
}

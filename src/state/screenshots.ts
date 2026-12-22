import type { RowText, Shot } from '../lib/match/resolve'
import { daysBetween, parseDate } from '../lib/dates'
import { accessToken } from './sync'

/** Vercel accepts 4.5 MB per request, and base64 adds a third. */
const MAX_BYTES = 3_100_000

const blobOf = (canvas: HTMLCanvasElement, type: string, quality?: number) =>
  new Promise<Blob>((resolve, reject) => canvas.toBlob((blob) => (blob ? resolve(blob) : reject(new Error('This picture could not be opened.'))), type, quality))

/** Sends the picture untouched when it fits, since every resize blurs small text. */
async function prepare(file: Blob): Promise<Blob> {
  if (file.size <= MAX_BYTES && ['image/png', 'image/jpeg', 'image/webp'].includes(file.type)) return file
  const picture = await createImageBitmap(file).catch(() => { throw new Error('This file is not a picture the app can open.') })
  let scale = Math.min(1, 6000 / Math.max(picture.width, picture.height))
  for (let attempt = 0; attempt < 6; attempt++, scale *= 0.85) {
    const canvas = document.createElement('canvas')
    canvas.width = Math.round(picture.width * scale)
    canvas.height = Math.round(picture.height * scale)
    const context = canvas.getContext('2d')!
    context.imageSmoothingQuality = 'high'
    context.drawImage(picture, 0, 0, canvas.width, canvas.height)
    for (const quality of [0.95, 0.88]) {
      const blob = await blobOf(canvas, 'image/jpeg', quality)
      if (blob.size <= MAX_BYTES) return blob
    }
  }
  throw new Error('This picture is too large. Crop it to the list and try again.')
}

const toBase64 = (blob: Blob) =>
  new Promise<string>((resolve, reject) => {
    const reader = new FileReader()
    reader.onload = () => resolve(String(reader.result).split(',')[1])
    reader.onerror = () => reject(new Error('This picture could not be opened.'))
    reader.readAsDataURL(blob)
  })

/** The lists are sorted by date, so a date that breaks the order was misread. */
export function flagOddDates(rows: RowText[]): RowText[] {
  const dates = rows.map((row) => parseDate(row.date))
  return rows.map((row, i) => {
    const [before, date, after] = [dates[i - 1], dates[i], dates[i + 1]]
    if (!before || !date || !after || row.unclear.includes('date')) return row
    const [low, high] = before < after ? [before, after] : [after, before]
    const off = date < low ? daysBetween(date, low) : date > high ? daysBetween(high, date) : 0
    return off > 0 ? { ...row, unclear: [...row.unclear, 'date'] } : row
  })
}

class TryAgain extends Error {}
const pause = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms))

/** A long batch meets the odd busy moment or dropped signal, so those are tried again before asking the person. */
export async function readScreenshot(id: string, name: string, file: Blob, signal?: AbortSignal) {
  for (let attempt = 0; ; attempt++) {
    try { return await readOnce(id, name, file, signal) } catch (error) {
      if (!(error instanceof TryAgain) || attempt === 3) throw error
      await pause(1500 * 2 ** attempt + Math.random() * 800)
    }
  }
}

async function readOnce(id: string, name: string, file: Blob, signal?: AbortSignal): Promise<Shot & { model: string }> {
  const image = await prepare(file)
  const response = await fetch('/api/extract-salesforce-cases', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${await accessToken()}` },
    body: JSON.stringify({ imageBase64: await toBase64(image), mimeType: image.type }),
    signal,
  }).catch((error) => { throw error?.name === 'AbortError' ? error : new TryAgain('No connection. Try again when you are online.') })
  const body = await response.json().catch(() => null)
  if (!response.ok || !body) throw new ([429, 500, 502, 503, 504].includes(response.status) ? TryAgain : Error)(body?.error ?? 'The screenshot could not be read. Try again.')
  return { id, name, kind: body.kind, accountName: body.accountName, scheduledColumnVisible: body.scheduledColumnVisible, visibleRowCount: body.visibleRowCount, rows: flagOddDates(body.rows), model: body.model }
}

import { formatLong } from './dates'
import { byTime } from './time'
import type { Case } from './types'

const WIDTH = 900
const PAD = 44

/** Draws a day's fast-tracked cases as a picture that reads well in a text message. */
export async function drawDay(date: string, cases: Case[]): Promise<Blob> {
  await document.fonts.ready
  const family = '"Atkinson Hyperlegible Next Variable", system-ui, sans-serif'
  const groups = Object.entries(Object.groupBy(cases, (c) => c.facility)).sort(([a], [b]) => a.localeCompare(b)) as [string, Case[]][]
  const height = PAD * 2 + 84 + groups.reduce((sum, [, list]) => sum + 62 + list.length * 78 + 14, 0)
  const canvas = document.createElement('canvas')
  canvas.width = WIDTH * 2
  canvas.height = height * 2
  const g = canvas.getContext('2d')!
  g.scale(2, 2)
  g.fillStyle = '#ffffff'
  g.fillRect(0, 0, WIDTH, height)
  g.textBaseline = 'alphabetic'
  const text = (value: string, x: number, y: number, size: number, weight: number, color: string, room = WIDTH - PAD - x) => {
    g.font = `${weight} ${size}px ${family}`
    g.fillStyle = color
    let shown = value
    while (g.measureText(shown).width > room && shown.length > 1) shown = `${shown.replace(/…$/, '').slice(0, -1)}…`
    g.fillText(shown, x, y)
  }
  let y = PAD + 34
  text(formatLong(date), PAD, y, 38, 700, '#10262d')
  text(`${cases.length} fast-tracked ${cases.length === 1 ? 'case' : 'cases'}`, PAD, y + 34, 22, 400, '#52676f')
  y += 70
  for (const [facility, list] of groups) {
    y += 38
    text(facility, PAD, y, 25, 700, '#0b5a66')
    y += 14
    g.fillStyle = '#0b5a66'
    g.fillRect(PAD, y, WIDTH - PAD * 2, 2)
    y += 10
    for (const c of list.sort(byTime)) {
      text(c.time || 'No time', PAD, y + 34, 24, 700, '#10262d', 150)
      text(c.surgeon || 'No surgeon', PAD + 170, y + 34, 24, 700, '#10262d')
      text(c.procedure, PAD + 170, y + 62, 21, 400, '#52676f')
      y += 78
    }
    y += 14
  }
  return new Promise((resolve, reject) => canvas.toBlob((blob) => (blob ? resolve(blob) : reject(new Error('The picture could not be made.'))), 'image/png'))
}

export function download(name: string, content: Blob) {
  const link = document.createElement('a')
  link.href = URL.createObjectURL(content)
  link.download = name
  link.click()
  setTimeout(() => URL.revokeObjectURL(link.href), 10_000)
}

/** Opens the share sheet on a phone. On a computer, copies the pictures or downloads them. */
export async function shareDays(days: { date: string; cases: Case[] }[]): Promise<string> {
  const files = await Promise.all(days.map(async (d) => new File([await drawDay(d.date, d.cases)], `fast-tracked-${d.date}.png`, { type: 'image/png' })))
  if (matchMedia('(pointer: coarse)').matches && navigator.canShare?.({ files })) {
    try { await navigator.share({ files }) } catch (error) { if ((error as Error).name !== 'AbortError') throw error }
    return ''
  }
  if (files.length === 1 && navigator.clipboard && 'ClipboardItem' in window) {
    try {
      await navigator.clipboard.write([new ClipboardItem({ 'image/png': files[0] })])
      return 'Picture copied. Paste it into a message.'
    } catch { /* not allowed here, so download it */ }
  }
  files.forEach((file) => download(file.name, file))
  return files.length === 1 ? 'Picture downloaded' : `${files.length} pictures downloaded`
}

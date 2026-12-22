import { addDays, formatDay, formatShort, fromKey, todayKey, weekOf, weekdayName } from '../lib/dates'
import { isAddOn } from '../lib/stats'
import { byTime, fromMinutes, toMinutes } from '../lib/time'
import type { Case } from '../lib/types'

// Where every case sits for each zoom. Only arithmetic here, so it can be tested without a screen.

export interface Place { x: number; y: number; w: number; h: number; a?: number; delay: number }
export type Ink = 'ink' | 'mute' | 'fast' | 'add' | 'edge'
export type Mark =
  | { kind: 'text'; text: string; x: number; y: number; size: number; weight: number; color: Ink; align: CanvasTextAlign; display?: boolean; turned?: boolean; room?: number }
  | { kind: 'line'; x: number; y: number; h: number }
  | { kind: 'now'; x: number; y: number; h: number }
  | { kind: 'hole'; x: number; y: number; w: number; h: number }
  | { kind: 'ghost'; x: number; y: number; w: number }
export type Target = { day: string } | { week: string } | { gap: [string, string] } | { group: string }
export interface Region { x: number; y: number; w: number; h: number; target: Target }
export interface Scene {
  places: Map<string, Place>
  marks: Mark[]
  regions: Region[]
  /** How far down the content reaches, before the space the bar needs. */
  bottom: number
  lamp: [number, number]
  /** Which edge a case outside this zoom leaves by. */
  side: (c: Case) => -1 | 0 | 1
}
export interface Frame { width: number; height: number; top: number; foot: number; wide: boolean }

const text = (value: string | number, x: number, y: number, o: Partial<Extract<Mark, { kind: 'text' }>> = {}): Mark =>
  ({ kind: 'text', text: String(value), x, y, size: 15, weight: 500, color: 'mute', align: 'left', ...o })
const edges = (f: Frame) => {
  const pad = f.wide ? Math.min(52, Math.max(18, f.width * .034)) : 18
  return { L: pad, R: f.width - pad, B: f.height - f.foot }
}
const compare = (a: Case, b: Case) => a.date.localeCompare(b.date) || byTime(a, b)

/** The working days of a week, plus a weekend day only when something is on it. */
export const daysShown = (cases: Case[], date: string, weekStartDay: string) =>
  weekOf(date, weekStartDay).filter((d) => ![0, 6].includes(fromKey(d).getDay()) || cases.some((c) => c.date === d))

export function weekScene(cases: Case[], date: string, weekStartDay: string, f: Frame, today = todayKey()): Scene {
  const { L, R, B } = edges(f)
  const week = weekOf(date, weekStartDay)
  const days = daysShown(cases, date, weekStartDay)
  const lists = days.map((d) => cases.filter((c) => c.date === d).sort(compare))
  const scene: Scene = { places: new Map(), marks: [], regions: [], bottom: f.top, lamp: [.5, .5], side: (c) => (c.date < week[0] ? -1 : c.date > week[6] ? 1 : 0) }
  if (f.wide) {
    const gap = 18
    const cw = (R - L - gap * (days.length - 1)) / days.length
    const most = Math.max(8, ...lists.map((l) => l.length))
    const room = B - f.top - 46
    const per = room / most < 27 ? 2 : 1
    const row = Math.max(30, Math.min(44, room / Math.ceil(most / per)))
    days.forEach((day, k) => {
      const x = L + k * (cw + gap)
      const isToday = day === today
      scene.marks.push(text(cw < 150 ? weekdayName(day).slice(0, 3) : weekdayName(day), x, f.top + 8, { size: 19, weight: isToday ? 700 : 500, color: day < today ? 'mute' : 'ink', display: true }))
      scene.marks.push(text(isToday ? 'Today' : fromKey(day).getDate(), x + cw, f.top + 9, { align: 'right', weight: isToday ? 700 : 500, color: isToday ? 'ink' : 'mute' }))
      if (!lists[k].length) scene.marks.push(text('Nothing planned', x, f.top + 52))
      lists[k].forEach((c, i) => scene.places.set(c.id, { x: x + (i % per) * (cw / per + 2), y: f.top + 34 + Math.floor(i / per) * row, w: cw / per - (per > 1 ? 2 : 0), h: row - 5, delay: k * 1.4 + i * .35 }))
      scene.regions.push({ x, y: f.top - 14, w: cw, h: 44, target: { day } })
      scene.bottom = Math.max(scene.bottom, f.top + 34 + Math.ceil(lists[k].length / per) * row)
    })
    const at = days.indexOf(date === today ? today : date)
    scene.lamp = [days.includes(today) && at >= 0 ? (at + .5) / days.length : .5, .5]
  } else {
    const label = 58
    const cw = (R - L - label) / 3
    let y = f.top
    days.forEach((day, k) => {
      const isToday = day === today
      scene.marks.push(text(weekdayName(day).slice(0, 3), L, y + 11, { size: 17, weight: isToday ? 700 : 600, color: 'ink', display: true }))
      scene.marks.push(text(isToday ? 'Today' : fromKey(day).getDate(), L, y + 31, { size: 14 }))
      if (!lists[k].length) scene.marks.push(text('Nothing planned', L + label, y + 14))
      lists[k].forEach((c, i) => scene.places.set(c.id, { x: L + label + (i % 3) * cw, y: y + Math.floor(i / 3) * 38, w: cw - 5, h: 33, delay: k * 1.4 + i * .3 }))
      const h = Math.max(44, Math.ceil(lists[k].length / 3) * 38)
      scene.regions.push({ x: 0, y: y - 6, w: lists[k].length ? label + L - 4 : f.width, h: h + 8, target: { day } })
      y += h + 18
    })
    scene.bottom = y
  }
  return scene
}

export function dayScene(cases: Case[], date: string, f: Frame, now: number | null = null, first: string[] = []): Scene {
  const { L, R, B } = edges(f)
  const list = cases.filter((c) => c.date === date).sort((a, b) => Number(first.includes(b.id)) - Number(first.includes(a.id)) || compare(a, b))
  const scene: Scene = { places: new Map(), marks: [], regions: [], bottom: f.top, lamp: [.5, .55], side: (c) => (c.date < date ? -1 : c.date > date ? 1 : 0) }
  if (!list.length) {
    scene.marks.push(text('Nothing planned', L, f.top + 20))
    return scene
  }
  if (!f.wide) {
    let y = f.top
    list.forEach((c, i) => {
      const m = toMinutes(c.time)
      scene.marks.push(text(m === null ? 'No time' : fromMinutes(m).replace(/ [AP]M/, ''), L, y + 25, { size: m === null ? 13 : 15, weight: 600, color: m === null ? 'mute' : 'ink' }))
      scene.places.set(c.id, { x: L + 54, y, w: R - L - 54, h: 50, delay: i * .8 })
      y += 56
    })
    scene.bottom = y
    return scene
  }

  const label = 224
  const minutes = list.map((c) => toMinutes(c.time))
  const known = minutes.filter((m): m is number => m !== null)
  const loose = minutes.some((m) => m === null)
  const from = Math.min(7, ...known.map((m) => Math.floor(m / 60)))
  const to = Math.max(17, ...known.map((m) => Math.ceil(m / 60) + 2))
  // Cases with no time wait in their own column in front of the clock.
  const x0 = L + label + (loose ? 168 : 0)
  const hour = (R - x0) / (to - from)
  const w = Math.max(138, Math.min(190, hour * 1.7))
  let y = f.top + 34
  if (loose) scene.marks.push(text('No time', L + label, f.top + 4, { size: 14 }))
  for (let t = from; t < to; t++) scene.marks.push(text(t === 12 ? 'Noon' : ((t + 11) % 12) + 1, x0 + (t - from) * hour, f.top + 4, { size: 14, align: 'center' }))
  const places = [...new Set(list.map((c) => c.facility))].sort()
  const lanes = places.map((name) => {
    const ends: number[] = []
    let untimed = 0
    const rows = list.filter((c) => c.facility === name).map((c) => {
      const m = toMinutes(c.time)
      if (m === null) return { c, x: L + label, w: 156, row: untimed++ }
      const x = Math.min(R - w, x0 + (m / 60 - from) * hour)
      let row = ends.findIndex((end) => end <= x)
      if (row < 0) row = ends.length
      ends[row] = x + w + 2
      return { c, x, w: w - 5, row }
    })
    return { name, rows, lines: Math.max(ends.length, untimed, 1) }
  })
  const lines = lanes.reduce((n, lane) => n + lane.lines, 0)
  const bar = Math.max(42, Math.min(58, (B - y - lanes.length * 16) / lines))
  lanes.forEach(({ name, rows, lines: tall }, i) => {
    scene.marks.push(text(name, L, y + bar / 2 - 3, { size: 16, weight: 600, color: 'ink', display: true, room: label - 16 }))
    rows.forEach(({ c, x, w: wide, row }, k) => scene.places.set(c.id, { x, y: y + row * bar, w: wide, h: bar - 6, delay: k + i * 2 }))
    y += tall * bar + 16
  })
  for (let t = from; t < to; t++) scene.marks.unshift({ kind: 'line', x: x0 + (t - from) * hour, y: f.top + 20, h: y - f.top - 28 })
  if (now !== null && now >= from * 60 && now <= to * 60) scene.marks.push({ kind: 'now', x: x0 + (now / 60 - from) * hour, y: f.top + 20, h: y - f.top - 28 })
  scene.bottom = y
  return scene
}

/** Case kinds stack in one order: fast tracks at the bottom, add ons on top. */
const layer = (c: Case) => (c.fastTracking ? (c.reconciled ? 0 : 1) : isAddOn(c) ? 3 : 2)

export type Slot = { week: string; cases: Case[]; empty: boolean } | { gap: [string, string] }
/** One slot a week. A long stretch with nothing saved folds into one gap. */
export function weekSlots(cases: Case[], weekStartDay: string, today = todayKey()): Slot[] {
  const byWeek = new Map<string, Case[]>()
  for (const c of cases) {
    const start = weekOf(c.date, weekStartDay)[0]
    const list = byWeek.get(start)
    if (list) list.push(c)
    else byWeek.set(start, [c])
  }
  const current = weekOf(today, weekStartDay)[0]
  const starts = [...byWeek.keys()].sort()
  const slots: Slot[] = []
  let hole: string[] = []
  const close = () => {
    if (hole.length > 2) slots.push({ gap: [hole[0], addDays(hole.at(-1)!, 6)] })
    else slots.push(...hole.map((week) => ({ week, cases: [], empty: true })))
    hole = []
  }
  const last = [starts.at(-1) ?? current, addDays(current, 14)].sort().at(-1)!
  for (let week = [starts[0] ?? current, current].sort()[0]; week <= last; week = addDays(week, 7)) {
    const list = byWeek.get(week) ?? []
    if (!list.length && week < current) hole.push(week)
    else {
      close()
      slots.push({ week, cases: list.sort((a, b) => layer(a) - layer(b) || compare(a, b)), empty: false })
    }
  }
  return slots
}

const GAP = 2.4
export interface MonthsView { scene: Scene; from: string; to: string; earlier: boolean; later: boolean; shown: Case[] }
export function monthsScene(cases: Case[], weekStartDay: string, f: Frame, o: { back?: number; only?: Set<string> | null; expect?: { week: string; total: number }[]; today?: string } = {}): MonthsView {
  const today = o.today ?? todayKey()
  const { L, R, B } = edges(f)
  const slots = weekSlots(cases, weekStartDay, today)
  const size = (s: Slot) => ('gap' in s ? GAP : 1)
  const capacity = f.wide ? Math.floor((R - L) / 58) : 14
  const end = Math.max(1, slots.length - (o.back ?? 0))
  let start = end
  for (let used = 0; start > 0 && used + size(slots[start - 1]) <= capacity; start--) used += size(slots[start - 1])
  if (start === end) start = end - 1
  const shown = slots.slice(start, end)
  const units = Math.max(f.wide ? 12 : 8, shown.reduce((n, s) => n + size(s), 0))
  const cw = (R - L) / units
  const current = weekOf(today, weekStartDay)[0]
  const wanted = new Map((o.expect ?? []).map((e) => [e.week, e.total]))
  const most = Math.max(12, ...shown.map((s) => ('gap' in s ? 0 : Math.max(s.cases.length, wanted.get(s.week) ?? 0))))
  const base = B - (f.wide ? 72 : 34)
  const room = Math.max(120, base - f.top - 40)
  // The widest tile that still lets the tallest week fit.
  const [s, n] = [2, 3, 4, 5, 6, 7].map((n) => [Math.min((cw - (f.wide ? 14 : 3)) / n, room / Math.ceil(most / n), 22), n] as const).sort((a, b) => b[0] - a[0])[0]
  const gutter = s > 9 ? 2.5 : 1.6
  const firstDay = 'gap' in shown[0] ? shown[0].gap[0] : shown[0].week
  const tail = shown.at(-1)!
  const lastDay = 'gap' in tail ? tail.gap[1] : addDays(tail.week, 6)
  const scene: Scene = { places: new Map(), marks: [], regions: [], bottom: B, lamp: [.72, .62], side: (c) => (c.date < firstDay ? -1 : c.date > lastDay ? 1 : 0) }
  let x = L
  let month = ''
  let free = -99
  shown.forEach((slot, k) => {
    if ('gap' in slot) {
      const w = GAP * cw - (f.wide ? 14 : 4)
      const [from, to] = slot.gap
      const label = `Nothing saved, ${formatShort(from)} to ${formatShort(to)}`
      scene.marks.push({ kind: 'hole', x, y: base - room * .86, w, h: room * .86 }, text(label, x + w / 2, base - room * .43, { align: 'center', turned: true, size: f.wide ? 16 : 14, weight: 600, room: room * .8 }))
      scene.regions.push({ x, y: base - room * .86, w, h: room * .86 + 34, target: { gap: slot.gap } })
      x += GAP * cw
      month = ''
      return
    }
    const name = fromKey(addDays(slot.week, 3)).toLocaleDateString('en-US', { month: f.wide ? 'long' : 'short' })
    if (name !== month && x > free) {
      scene.marks.push(text(name, x, base + 22, { size: f.wide ? 16 : 13, weight: 600, color: 'ink' }))
      free = x + name.length * (f.wide ? 9 : 8) + 10
      month = name
    }
    if (slot.empty) scene.marks.push({ kind: 'hole', x, y: base - room * .5, w: n * s - 2, h: room * .5 })
    slot.cases.forEach((c, i) => scene.places.set(c.id, { x: x + (i % n) * s, y: base - (Math.floor(i / n) + 1) * s, w: s - gutter, h: s - gutter, a: o.only && !o.only.has(c.id) ? .16 : 1, delay: k * .9 + i * .06 }))
    const total = wanted.get(slot.week)
    const height = Math.ceil(slot.cases.length / n) * s
    if (total !== undefined) {
      for (let i = slot.cases.length; i < total; i++) scene.marks.push({ kind: 'ghost', x: x + (i % n) * s, y: base - (Math.floor(i / n) + 1) * s, w: s - gutter })
      scene.marks.push(text(`about ${total}`, Math.min(R - 30, x + (n * s) / 2), base - Math.ceil(Math.max(total, slot.cases.length) / n) * s - 16, { align: 'center', size: f.wide ? 17 : 14, weight: 700, color: 'ink' }))
    } else if (f.wide && slot.cases.length) {
      const matching = o.only ? slot.cases.filter((c) => o.only!.has(c.id)).length : slot.cases.length
      if (matching) scene.marks.push(text(matching, x + (n * s) / 2, base - height - 14, { align: 'center', weight: slot.week === current ? 700 : 500, color: slot.week === current ? 'ink' : 'mute' }))
    }
    if (slot.week === current && !slot.cases.length) scene.marks.push({ kind: 'line', x: x + (n * s) / 2, y: base - 60, h: 60 }, text(f.wide ? 'This week' : 'Now', Math.min(R - 34, x + (n * s) / 2), base - 74, { align: 'center', size: 14, color: 'ink', weight: 600 }))
    scene.regions.push({ x: x - 3, y: f.top, w: cw, h: base - f.top + 34, target: { week: slot.week } })
    x += cw
  })
  return { scene, from: firstDay, to: lastDay, earlier: start > 0, later: end < slots.length, shown: shown.flatMap((slot) => ('gap' in slot ? [] : slot.cases)) }
}

export interface Pile { name: string; cases: Case[] }
/** The cases sorted into rows, one tile a case. The tiles are the bar chart. */
export function pilesScene(piles: Pile[], f: Frame): Scene {
  const { L, R, B } = edges(f)
  const rows = piles.slice(0, 40)
  const names = f.wide ? 230 : 0
  const width = R - L - names - 54
  const most = Math.max(1, ...rows.map((r) => r.cases.length))
  let s: number = f.wide ? 21 : 15
  while (s > 6 && Math.ceil(most / Math.floor(width / s)) > (f.wide ? 2 : 3)) s -= 1
  const across = Math.floor(width / s)
  const heights = rows.map((r) => Math.ceil(r.cases.length / across) * s + (f.wide ? 20 : 40))
  const total = heights.reduce((a, b) => a + b, 0)
  // Few rows get more air instead of leaving the screen empty.
  const air = Math.max(0, Math.min(18, (B - f.top - total) / rows.length))
  const scene: Scene = { places: new Map(), marks: [], regions: [], bottom: f.top, lamp: [.42, .5], side: () => 0 }
  let y = f.top
  rows.forEach((r, i) => {
    const h = heights[i] + air
    const tiles = Math.ceil(r.cases.length / across) * s
    const ty = f.wide ? y + (h - tiles) / 2 : y + 26
    const tx = L + names
    scene.marks.push(text(r.name, L, f.wide ? y + h / 2 : y + 10, { size: f.wide ? 18 : 16, weight: i ? 500 : 700, color: 'ink', room: f.wide ? names - 16 : width }))
    r.cases.slice().sort((a, b) => layer(a) - layer(b) || compare(a, b)).forEach((c, k) => scene.places.set(c.id, { x: tx + (k % across) * s, y: ty + Math.floor(k / across) * s, w: s - 2.5, h: s - 2.5, delay: k * .12 + i * 1.6 }))
    if (f.wide) scene.marks.push(text(r.cases.length, tx + Math.min(across, r.cases.length) * s + 12, y + h / 2, { size: 22, weight: 600, color: 'ink' }))
    else scene.marks.push(text(r.cases.length, R, y + 10, { size: 17, weight: 600, color: 'ink', align: 'right' }))
    scene.regions.push({ x: L - 6, y, w: R - L + 12, h, target: { group: r.name } })
    y += h
  })
  scene.bottom = y
  return scene
}

const SUFFIX = /^(jr|sr|ii|iii|iv|md|do|dpm|facs|phd)\.?$/i
/** What fits on a piece: the last name, with an initial when two people share it. */
export function shortNames(names: string[]): Map<string, string> {
  const split = (name: string) => {
    const comma = name.indexOf(',')
    if (comma > 0 && !SUFFIX.test(name.slice(comma + 1).trim())) return { last: name.slice(0, comma).trim(), first: name.slice(comma + 1).trim() }
    const parts = name.replace(/,/g, ' ').trim().split(/\s+/).filter((p) => !SUFFIX.test(p) && !/^dr\.?$/i.test(p))
    return { last: parts.at(-1) ?? name, first: parts.length > 1 ? parts[0] : '' }
  }
  const all = [...new Set(names)].map((name) => ({ name, ...split(name) }))
  return new Map(all.map((a) => [a.name, !a.name ? 'No surgeon' : a.first && all.some((b) => b.name !== a.name && b.last.toLowerCase() === a.last.toLowerCase()) ? `${a.first[0]}. ${a.last}` : a.last]))
}
export const whenText = (c: Case) => `${formatDay(c.date)}${c.time ? ` at ${c.time}` : ''}`

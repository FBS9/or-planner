import { todayKey } from '../lib/dates'
import { isAddOn } from '../lib/stats'
import type { Case } from '../lib/types'
import { shortNames, type Mark, type Region, type Scene } from './layout'

interface Box { x: number; y: number; w: number; h: number }
interface Piece extends Box {
  c: Case
  kind: 'fast' | 'add' | 'other'
  done: boolean
  late: boolean
  name: string
  /** Speeds, and how visible and how full it is. */
  vx: number; vy: number; vw: number; vh: number; a: number; f: number
  to: Box & { a: number }
  wait: number
  glow: number
  /** On its way in from a screenshot or the bar. Holds its old look until it leaves. */
  launch: { in: number; from: Box; isNew: boolean } | null
  leaving: boolean
}
type Colors = Record<'ink' | 'mute' | 'fast' | 'add' | 'other' | 'onfast' | 'onadd' | 'onother' | 'edge', string>

const font = (weight: number, size: number, display = false) => `${weight} ${size}px "Funnel ${display ? 'Display' : 'Sans'} Variable", system-ui, sans-serif`
const still = matchMedia('(prefers-reduced-motion: reduce)')

/** Draws every case as one piece and moves the pieces when the layout changes. */
export class Field {
  private g: CanvasRenderingContext2D
  private pieces = new Map<string, Piece>()
  private order: Piece[] = []
  private scene: Scene | null = null
  private colors = {} as Colors
  private width = 0
  private height = 0
  private frame = 0
  private last = 0
  private ink = 1
  private lamp = [.5, .5]
  private wide = true
  private fadeFrom = 0
  private wave = 0
  private hovered: string | null = null
  private picked: string | null = null
  private thinking = false

  constructor(private canvas: HTMLCanvasElement, private scroller: HTMLElement, private light: HTMLElement) {
    this.g = canvas.getContext('2d')!
  }

  destroy() { cancelAnimationFrame(this.frame); this.frame = -1 }

  resize(width: number, height: number, wide: boolean) {
    const ratio = Math.min(3, devicePixelRatio || 1)
    if (width !== this.width || height !== this.height) {
      Object.assign(this.canvas, { width: Math.round(width * ratio), height: Math.round(height * ratio) })
      Object.assign(this, { width, height })
    }
    this.wide = wide
    this.g.setTransform(ratio, 0, 0, ratio, 0, 0)
    this.wake()
  }

  recolor() {
    const css = getComputedStyle(document.documentElement)
    for (const key of ['ink', 'mute', 'fast', 'add', 'other', 'onfast', 'onadd', 'onother', 'edge'] as const) this.colors[key] = css.getPropertyValue(`--${key}`).trim()
    this.wake()
  }

  /** Takes the planner as it is now. Anything new or newly confirmed flies in from `from`. */
  setCases(cases: Case[], from: Box | null) {
    const today = todayKey()
    const names = shortNames(cases.map((c) => c.surgeon))
    const seen = new Set<string>()
    const arrivals: Piece[] = []
    const first = this.pieces.size === 0
    for (const c of cases) {
      seen.add(c.id)
      const kind = c.fastTracking ? 'fast' : isAddOn(c) ? 'add' : 'other'
      const look = { c, kind, done: c.reconciled, late: c.fastTracking && !c.reconciled && c.date < today, name: names.get(c.surgeon) ?? c.surgeon } as const
      const old = this.pieces.get(c.id)
      if (!old || old.leaving) {
        const p: Piece = { ...look, x: this.width / 2, y: this.height + 40, w: 40, h: 24, vx: 0, vy: 0, vw: 0, vh: 0, a: 0, f: c.reconciled ? 1 : 0, to: { x: 0, y: 0, w: 0, h: 0, a: 0 }, wait: 0, glow: 0, launch: null, leaving: false }
        this.pieces.set(c.id, p)
        if (!first) arrivals.push(p)
      } else {
        const confirmed = !old.done && look.done
        if (confirmed && from) arrivals.push(old)
        else if (confirmed || (old.kind !== 'fast' && kind === 'fast')) old.glow = 1.1
        Object.assign(old, look)
      }
    }
    for (const [id, p] of this.pieces) if (!seen.has(id)) p.leaving = true
    const pace = Math.min(7, 170 / Math.max(1, arrivals.length))
    arrivals.sort((a, b) => a.c.date.localeCompare(b.c.date)).forEach((p, i) => {
      const isNew = p.a === 0
      p.launch = from ? { in: 6 + i * pace, from: { ...from, y: from.y + (from.h - 30) * ((i % 9) / 9), h: 30, w: Math.min(from.w, 200) }, isNew } : { in: i * pace, from: { x: this.width / 2 - 90, y: this.height - 130, w: 180, h: 40 }, isNew }
    })
    this.order = [...this.pieces.values()]
    this.wake()
  }

  setScene(scene: Scene, only: Set<string> | null) {
    const fresh = this.scene && JSON.stringify(this.scene.marks) !== JSON.stringify(scene.marks)
    if (fresh) this.ink = 0
    this.scene = scene
    this.fadeFrom = 0
    for (const p of this.pieces.values()) {
      const place = p.leaving ? undefined : scene.places.get(p.c.id)
      const to = place ? { x: place.x, y: place.y, w: place.w, h: place.h, a: (place.a ?? 1) * (only && scene.places.size && !only.has(p.c.id) && place.a === undefined ? .26 : 1) } : this.exit(p, scene)
      const moved = Math.abs(to.x - p.to.x) + Math.abs(to.y - p.to.y) + Math.abs(to.w - p.to.w) > 1 || to.a !== p.to.a
      if (moved && place && p.wait <= 0) p.wait = place.delay
      p.to = to
    }
    this.wake()
  }

  private exit(p: Piece, scene: Scene) {
    const side = p.leaving ? 0 : scene.side(p.c)
    if (!side) return { x: p.x + p.w / 2, y: p.y + p.h / 2, w: 0, h: 0, a: 0 }
    return { x: side < 0 ? -p.w - 60 : this.width + 60, y: p.y, w: p.w || 40, h: p.h || 20, a: 0 }
  }

  setFade(top: number) { this.fadeFrom = top; this.wake() }
  pick(id: string | null) { this.picked = id; this.wake() }
  hover(id: string | null) { if (id !== this.hovered) { this.hovered = id; this.wake() } }
  think(on: boolean) { if (on !== this.thinking) { this.thinking = on; this.wake() } }
  boxOf(id: string): Box | null {
    const p = this.pieces.get(id)
    return p ? { ...p.to, y: p.to.y - this.scroller.scrollTop } : null
  }

  hit(x: number, clientY: number): { id: string | null; region: Region | null } {
    const y = clientY + this.scroller.scrollTop
    // A thumb that lands in the gap between two cases means the nearer one.
    const reach = this.wide ? 1 : 8
    let id: string | null = null
    let best = reach
    for (const [key, p] of this.pieces) {
      if (p.to.a < .2 || p.leaving) continue
      const gap = Math.hypot(Math.max(p.to.x - x, 0, x - p.to.x - p.to.w), Math.max(p.to.y - y, 0, y - p.to.y - p.to.h))
      if (gap < best) { best = gap; id = key }
    }
    const region = this.scene?.regions.find((r) => x >= r.x && x <= r.x + r.w && y >= r.y && y <= r.y + r.h) ?? null
    return { id, region }
  }

  wake() { if (!this.frame) this.frame = requestAnimationFrame(this.draw) }

  private box(x: number, y: number, w: number, h: number, r: number) {
    this.g.beginPath()
    this.g.roundRect(x, y, Math.max(0, w), Math.max(0, h), Math.max(0, Math.min(r, w / 2, h / 2)))
  }
  private fit(value: string, room: number) {
    const { g } = this
    if (g.measureText(value).width <= room) return value
    let cut = value
    while (cut.length > 1 && g.measureText(`${cut}…`).width > room) cut = cut.slice(0, -1)
    return `${cut.trimEnd()}…`
  }

  private draw = (now: number) => {
    this.frame = 0
    const { g, scene } = this
    if (!scene) return
    const dt = this.last ? Math.min(2.2, (now - this.last) / 16.7) : 1
    this.last = now
    const snap = still.matches
    const scroll = this.scroller.scrollTop
    let moving = this.thinking && !snap
    if (this.thinking) this.wave += dt * .07

    g.clearRect(0, 0, this.width, this.height)
    g.textBaseline = 'middle'
    for (const i of [0, 1]) {
      const gap = scene.lamp[i] - this.lamp[i]
      if (snap || Math.abs(gap) < .001) this.lamp[i] = scene.lamp[i]
      else { this.lamp[i] += gap * .07 * dt; moving = true }
    }
    this.light.style.setProperty('--lx', `${this.lamp[0] * 100}%`)
    this.light.style.setProperty('--ly', `${this.lamp[1] * 100}%`)

    if (this.ink < 1) { this.ink = snap ? 1 : Math.min(1, this.ink + .06 * dt); moving = true }
    const shown = Math.max(0, this.ink * 1.6 - .6)
    g.globalAlpha = shown
    for (const m of scene.marks) this.mark(m, scroll)

    const list = this.order.some((p) => p.glow > 0 || p.launch) ? [...this.order].sort((a, b) => Number(a.glow > 0) - Number(b.glow > 0)) : this.order
    let gone = false
    for (const p of list) {
      if (p.launch) {
        p.launch.in -= dt
        moving = true
        if (snap || p.launch.in <= 0) {
          if (!snap) Object.assign(p, { ...p.launch.from, y: p.launch.from.y + scroll, a: 1, f: p.done ? 1 : 0, vx: 0, vy: 0, glow: 1.15 })
          p.launch = null
          p.wait = 0
        } else if (p.launch.isNew) continue
      }
      if (snap) { Object.assign(p, { x: p.to.x, y: p.to.y, w: p.to.w, h: p.to.h, a: p.to.a, f: p.done ? 1 : 0, wait: 0, glow: 0 }) }
      else if (p.wait > 0) { p.wait -= dt; moving = true }
      else if (this.step(p, dt)) moving = true
      if (p.leaving && p.a < .02) { this.pieces.delete(p.c.id); gone = true; continue }
      this.piece(p, scroll)
    }
    if (gone) this.order = [...this.pieces.values()]
    g.globalAlpha = shown
    // What scrolls under the heading fades out instead of running through it.
    if (this.fadeFrom && scroll > 1) {
      const fade = g.createLinearGradient(0, this.fadeFrom - 26, 0, this.fadeFrom - 2)
      fade.addColorStop(0, '#000')
      fade.addColorStop(1, 'transparent')
      g.globalAlpha = 1
      g.globalCompositeOperation = 'destination-out'
      g.fillStyle = fade
      g.fillRect(0, 0, this.width, this.fadeFrom - 2)
      g.globalCompositeOperation = 'source-over'
    }
    g.globalAlpha = 1
    if (moving) this.wake()
    else this.last = 0
  }

  private step(p: Piece, dt: number) {
    let busy = false
    for (const [at, speed] of [['x', 'vx'], ['y', 'vy'], ['w', 'vw'], ['h', 'vh']] as const) {
      const gap = p.to[at] - p[at]
      p[speed] += (gap * .1 - p[speed] * .5) * dt
      p[at] += p[speed] * dt
      if (Math.abs(p.to[at] - p[at]) > .15 || Math.abs(p[speed]) > .1) busy = true
      else { p[at] = p.to[at]; p[speed] = 0 }
    }
    const fade = p.to.a - p.a
    if (Math.abs(fade) > .01) { p.a += fade * .16 * dt; busy = true } else p.a = p.to.a
    const full = p.done ? 1 : 0
    if (Math.abs(full - p.f) > .01) { p.f += (full - p.f) * .12 * dt; busy = true } else p.f = full
    if (p.glow > 0) { p.glow -= .022 * dt; busy = true }
    return busy
  }

  private piece(p: Piece, scroll: number) {
    const { g, colors } = this
    const y = p.y - scroll
    if (p.a < .02 || p.w < 1 || p.x > this.width || p.x + p.w < 0 || y > this.height || y + p.h < 0) return
    const color = colors[p.kind]
    const large = p.h > 24
    const r = large ? 9 : p.h * .3
    const a = p.a * (this.thinking ? .62 + .38 * Math.sin(this.wave * 2 - (p.x + p.y) * .008) : 1)
    if (p.glow > 0) {
      const e = (1.1 - p.glow) * 20
      g.globalAlpha = Math.max(0, a * p.glow * .5)
      g.strokeStyle = color
      g.lineWidth = 3
      this.box(p.x - e, y - e, p.w + e * 2, p.h + e * 2, r + e)
      g.stroke()
    }
    if (p.f < 1 && large) {
      // The clock lines stop behind a case instead of crossing its text.
      g.globalAlpha = a * (1 - p.f)
      g.globalCompositeOperation = 'destination-out'
      this.box(p.x, y, p.w, p.h, r)
      g.fill()
      g.globalCompositeOperation = 'source-over'
    }
    g.fillStyle = color
    g.globalAlpha = a * (.1 + .9 * p.f)
    this.box(p.x, y, p.w, p.h, r)
    g.fill()
    if (p.f < 1) {
      const line = large ? 1.6 : 1.3
      g.globalAlpha = a * (1 - p.f)
      g.strokeStyle = color
      g.lineWidth = line
      if (p.late && large) g.setLineDash([5, 4])
      this.box(p.x + line / 2, y + line / 2, p.w - line, p.h - line, r)
      g.stroke()
      g.setLineDash([])
    }
    if (p.c.id === this.hovered || p.c.id === this.picked) {
      g.globalAlpha = p.a
      g.strokeStyle = colors.ink
      g.lineWidth = 2.5
      this.box(p.x - 2, y - 2, p.w + 4, p.h + 4, r + 2)
      g.stroke()
    }
    const readable = Math.max(0, Math.min(1, (p.w - 46) / 24)) * Math.max(0, Math.min(1, (p.h - 15) / 6))
    if (!readable) return
    const x = p.x + (p.w > 110 ? 13 : 9)
    const room = p.x + p.w - 8 - x
    g.textAlign = 'left'
    g.fillStyle = p.f > .5 ? colors[`on${p.kind}`] : colors.ink
    g.globalAlpha = a * readable
    const what = p.c.procedure || 'No procedure'
    if (p.h > 38 && p.w > 100) {
      g.font = font(650, 16)
      g.fillText(this.fit(p.name, room), x, y + p.h * .34)
      g.font = font(400, 14)
      g.globalAlpha *= .86
      g.fillText(this.fit(this.wide ? what : `${what}, ${p.c.facility}`, room), x, y + p.h * .69)
      return
    }
    g.font = font(600, p.w > 110 ? 15 : 13)
    const name = this.fit(p.name, room)
    g.fillText(name, x, y + p.h / 2 + .5)
    const after = g.measureText(name).width + 9
    if (p.w < 170 || room - after < 44) return
    g.font = font(400, 14)
    g.globalAlpha *= .86
    g.fillText(this.fit(what, room - after), x + after, y + p.h / 2 + .5)
  }

  private mark(m: Mark, scroll: number) {
    const { g, colors } = this
    const y = m.y - scroll
    if (m.kind === 'text') {
      g.font = font(m.weight, m.size, m.display)
      g.fillStyle = colors[m.color]
      g.textAlign = m.align
      const value = m.room ? this.fit(m.text, m.room) : m.text
      if (!m.turned) return void g.fillText(value, m.x, y)
      g.save()
      g.translate(m.x, y)
      g.rotate(-Math.PI / 2)
      g.fillText(value, 0, 0)
      g.restore()
    } else if (m.kind === 'line') {
      g.fillStyle = colors.edge
      g.fillRect(m.x, y, 1, m.h)
    } else if (m.kind === 'now') {
      g.fillStyle = colors.ink
      g.fillRect(m.x, y, 2, m.h)
      g.beginPath()
      g.arc(m.x + 1, y, 5, 0, 7)
      g.fill()
    } else if (m.kind === 'hole') {
      g.setLineDash([4, 5])
      g.strokeStyle = colors.mute
      g.lineWidth = 1.2
      this.box(m.x, y, m.w, m.h, 8)
      g.stroke()
      g.setLineDash([])
    } else {
      g.strokeStyle = colors.add
      g.lineWidth = 1.3
      this.box(m.x + .7, y + .7, m.w - 1.4, m.w - 1.4, m.w * .3)
      g.stroke()
    }
  }
}

import { describe, expect, it } from 'vitest'
import { dayScene, daysShown, monthsScene, pilesScene, shortNames, weekScene, weekSlots, type Frame, type Scene } from '../src/field/layout'
import { addDays } from '../src/lib/dates'
import type { Case } from '../src/lib/types'
import { kase } from './helpers'

const DESK: Frame = { width: 1440, height: 900, top: 230, foot: 110, wide: true }
const PHONE: Frame = { width: 390, height: 844, top: 210, foot: 150, wide: false }
const TODAY = '2026-12-22'
const many = (date: string, n: number, over: Partial<Case> = {}) => Array.from({ length: n }, (_, i) => kase({ id: `${date}-${i}`, date, time: ['7:30 AM', '9:15 AM', '7:30 AM', ''][i % 4], ...over }))

/** Everything drawn, inside the sides, and nothing on top of anything else. */
function tidy(scene: Scene, cases: Case[], f: Frame) {
  const places = cases.map((c) => scene.places.get(c.id)!)
  expect(places.every(Boolean)).toBe(true)
  expect(scene.places.size).toBe(cases.length)
  for (const p of places) {
    expect([p.x, p.y, p.w, p.h].every(Number.isFinite) && p.w > 0 && p.h > 0).toBe(true)
    expect(p.x).toBeGreaterThanOrEqual(0)
    expect(p.x + p.w).toBeLessThanOrEqual(f.width)
  }
  const clash = places.filter((a, i) => places.some((b, k) => k > i && a.x < b.x + b.w - .5 && b.x < a.x + a.w - .5 && a.y < b.y + b.h - .5 && b.y < a.y + a.h - .5))
  expect(clash).toEqual([])
}

describe.each([['computer', DESK], ['phone', PHONE]])('where cases sit on a %s', (_name, f) => {
  const week = [...many('2026-12-21', 3), ...many(TODAY, 19), ...many('2026-12-24', 25)]
  it('shows every case of a busy week once', () => tidy(weekScene(week, TODAY, 'Sunday', f, TODAY), week, f))
  it('shows every case of a busy day once, with or without a time', () => { const day = many(TODAY, 19); tidy(dayScene(day, TODAY, f, 700), day, f) })
  it('shows every case of the months it covers, however full', () => {
    const cases = Array.from({ length: 26 }, (_, i) => many(addDays('2026-07-01', i * 7), 95, { reconciled: true })).flat()
    const view = monthsScene(cases, 'Sunday', f, { today: TODAY })
    tidy(view.scene, view.shown, f)
    expect(view.shown.length).toBeGreaterThan(600)
    expect(view.earlier || view.shown.length === cases.length).toBe(true)
  })
  it('sorts a big answer into piles without dropping any', () => {
    const cases = many(TODAY, 640)
    const piles = [{ name: 'A', cases: cases.slice(0, 500) }, { name: 'B', cases: cases.slice(500, 639) }, { name: 'C', cases: cases.slice(639) }]
    tidy(pilesScene(piles, f), cases, f)
  })
  it('stands an empty planner', () => {
    expect(weekScene([], TODAY, 'Sunday', f, TODAY).places.size + dayScene([], TODAY, f).places.size + monthsScene([], 'Sunday', f, { today: TODAY }).scene.places.size).toBe(0)
  })
})

describe('weeks', () => {
  it('folds a long stretch with nothing saved into one gap instead of drawing zeros', () => {
    const slots = weekSlots([...many('2026-07-15', 4), ...many('2026-12-23', 2)], 'Sunday', TODAY)
    expect(slots.filter((s) => 'gap' in s)).toEqual([{ gap: ['2026-07-19', '2026-12-19'] }])
  })
  it('leaves weekends out unless a case is on one', () => {
    expect(daysShown([], TODAY, 'Sunday')).toHaveLength(5)
    expect(daysShown(many('2026-12-26', 1), TODAY, 'Sunday')).toHaveLength(6)
  })
  it('uses last names, with an initial when two surgeons share one', () => {
    const names = shortNames(['Marguerite Boone', 'Carl Boone', 'Vu Tran'])
    expect([...names.values()]).toEqual(['M. Boone', 'C. Boone', 'Tran'])
  })
})

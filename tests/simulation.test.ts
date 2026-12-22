import { expect, it } from 'vitest'
import { addDays } from '../src/lib/dates'
import { applyImport, planImport, type RowText } from '../src/lib/match/resolve'
import type { Case } from '../src/lib/types'
import { history, kase, planner, row } from './helpers'

// Hundreds of made-up weeks, with the messiness of real ones: names written
// differently, umbilical turned ventral, cancellations, cases moved a day,
// surgeons doing the same operation twice. Since the truth is known, every
// decision the app makes without asking can be checked.

const random = (seed: number) => () => {
  seed = (seed + 0x6d2b79f5) | 0
  let t = Math.imul(seed ^ (seed >>> 15), 1 | seed)
  t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t
  return ((t ^ (t >>> 14)) >>> 0) / 4294967296
}
const SURGEONS = ['Dana Whitfield', 'Omar Castellano', 'Priya Raman']
const PROCEDURES: Record<string, string[]> = {
  'Inguinal Hernia': ['Hernia Repair - Inguinal', 'Inguinal Hernia Repair'],
  Cholecystectomy: ['Cholecystectomy', 'Lap Cholecystectomy'],
  'Umbilical Hernia': ['Umbilical Hernia Repair', 'Hernia Repair - Ventral'],
  'Ventral Hernia': ['Hernia Repair - Ventral', 'Ventral Hernia Repair', 'Incisional Hernia Repair'],
  'Hiatal Hernia': ['Hernia Repair - Hiatal', 'Paraesophageal Hernia Repair'],
  'Colon Resection': ['Colectomy', 'Low Anterior Resection'],
}
const spell = (name: string, next: () => number) => {
  const [first, last] = name.split(' ')
  return [name, `${last}, ${first}`, `${first} M ${last}`, `${last.toUpperCase()}, ${first.toUpperCase()}`, `Dr. ${name}`][Math.floor(next() * 5)]
}

/**
 * With surprises, some rows cannot be told apart by anyone: a planned case is
 * cancelled and one just like it, unplanned or moved from another day, is done.
 */
function simulate(weeks: number, surprises: boolean) {
  const wrong: string[] = []
  let completed = 0
  let automatic = 0
  for (let seed = 1; seed <= weeks; seed++) {
    const next = random(seed)
    const pick = <T,>(list: T[]) => list[Math.floor(next() * list.length)]
    const cases: Case[] = []
    const rows: { text: RowText; truth: string | null }[] = []
    const done = new Set<string>()
    for (let d = 0; d < 5; d++) {
      const date = addDays('2026-03-09', d)
      for (const surgeon of SURGEONS) {
        const count = Math.floor(next() * 4)
        for (let i = 0; i < count; i++) {
          const procedure = pick(Object.keys(PROCEDURES))
          const c = kase({ id: `${seed}-${d}-${surgeon}-${i}`, date, surgeon, procedure, time: next() < 0.2 ? '' : `${7 + 2 * i}:30 ${i < 3 ? 'AM' : 'PM'}`, fastTracking: next() < 0.85, reconciled: false })
          if (!surprises || next() < 0.93) cases.push(c)
          if (next() < 0.1) continue // cancelled
          const day = surprises && next() < 0.04 ? addDays(date, 1) : date
          const performed = surprises && next() < 0.04 ? pick(Object.keys(PROCEDURES)) : procedure
          rows.push({
            truth: cases.includes(c) ? c.id : null,
            text: row({ date: day, surgeon: spell(surgeon, next), procedure: pick(PROCEDURES[performed]), scheduled: c.fastTracking ? day : '', status: 'Completed' }),
          })
          if (cases.includes(c)) done.add(c.id)
        }
      }
    }
    const p = planner(...cases)
    const shot = history(rows.map((r) => r.text))
    const { items } = planImport(p, [shot], {}, '2026-03-20')
    completed += rows.filter((r) => r.truth).length
    items.forEach((item, i) => {
      if (item.state === 'ready' && item.action === 'reconcile') {
        automatic += 1
        const id = item.match!.case.id
        if (!done.has(id)) wrong.push(`${seed}: closed ${item.match!.case.date} ${item.match!.case.surgeon} ${item.match!.case.procedure} ${item.match!.case.time}, but the row was ${JSON.stringify([rows[i].text.date, rows[i].text.surgeon, rows[i].text.procedure])} ${rows[i].truth}`)
      }
      if (item.state === 'ready' && item.action === 'add' && rows[i].truth && !items.some((o) => o !== item && o.match?.case.id === rows[i].truth)) wrong.push(`${seed}: added a copy of ${rows[i].truth} for ${JSON.stringify([rows[i].text.date, rows[i].text.surgeon, rows[i].text.procedure])}`)
    })
    const applied = applyImport(p, items).planner
    expect(Object.keys(applied.cases).length).toBeGreaterThanOrEqual(cases.length)
  }
  return { completed, automatic, wrong }
}

it('never closes the wrong case without asking', () => {
  const { completed, automatic, wrong } = simulate(150, false)
  expect(wrong).toEqual([])
  expect(automatic / completed).toBeGreaterThan(0.85)
}, 20_000)

it('is right more than 99% of the time even with surprises', () => {
  const { completed, automatic, wrong } = simulate(150, true)
  expect(wrong.length / automatic).toBeLessThan(0.01)
  expect(automatic / completed).toBeGreaterThan(0.8)
}, 20_000)

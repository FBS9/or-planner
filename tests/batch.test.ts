import { expect, it } from 'vitest'
import { addDays, weekdayName } from '../src/lib/dates'
import { applyImport, planImport, type RowText, type Shot } from '../src/lib/match/resolve'
import { coverage, outlook, tally } from '../src/lib/query'
import { LAKE, NORTH, history, kase, planner, row } from './helpers'

// Catching up after months away: every list since then, in one go.

const TODAY = '2026-12-22'
const slash = (key: string) => { const [y, m, d] = key.split('-').map(Number); return `${m}/${d}/${y}` }
const rosters: Record<string, string[]> = { [NORTH]: ['Dana Whitfield', 'Omar Castellano', 'Priya Raman'], [LAKE]: ['Priya Raman', 'Theo Lindqvist'] }
const procedures = ['Inguinal Hernia Repair', 'Cholecystectomy', 'Hysterectomy - Benign', 'Prostatectomy - Radical', 'Sigmoid Colectomy']

function months() {
  let seed = 11
  const next = (max: number) => (seed = (seed * 1103515245 + 12345) % 2147483648) % max
  const truth = { cases: 0, fast: 0 }
  const shots: Shot[] = []
  for (const [hospital, surgeons] of Object.entries(rosters)) {
    const rows: RowText[] = []
    for (let day = '2026-07-20'; day < TODAY; day = addDays(day, 1)) {
      if (['Saturday', 'Sunday'].includes(weekdayName(day))) continue
      for (let i = 0; i < 1 + next(4); i++) {
        const fast = next(10) < 6
        truth.cases++
        if (fast) truth.fast++
        rows.push(row({ date: slash(day), surgeon: surgeons[next(surgeons.length)], procedure: procedures[next(procedures.length)], scheduled: fast ? slash(day) : '' }))
      }
    }
    // 25 rows fit on a screen. Scrolling leaves three rows on two pictures.
    for (let i = 0; i < rows.length; i += 22) shots.push(history(rows.slice(i, i + 25), { accountName: hospital }))
  }
  return { truth, shots: shots.sort((a, b) => a.id.localeCompare(b.id)) }
}

it('catches up on five months of screenshots at once', () => {
  const { truth, shots } = months()
  const before = planner(...Array.from({ length: 600 }, (_, i) => kase({ date: addDays('2026-05-18', i % 40), reconciled: true, salesforceImportedAt: '2026-06-30', salesforceStatus: 'Completed' })))
  expect(shots.length).toBeGreaterThan(10)
  const started = performance.now()
  const { items } = planImport(before, shots, {}, TODAY)
  const took = performance.now() - started
  const after = applyImport(before, items).planner
  const fresh = Object.values(after.cases).filter((c) => c.date > '2026-07-18')
  const asked = items.filter((i) => i.state === 'check').length
  expect(fresh.length + asked).toBe(truth.cases)
  expect(asked).toBeLessThan(truth.cases * 0.05)
  expect(took).toBeLessThan(1500)
  expect(outlook(after, {}, 8, TODAY).weeks).toHaveLength(8)
  expect(coverage(after, TODAY).at(-1)!.status).not.toBe('none')
  // The same pictures again change nothing.
  expect(planImport(after, shots, {}, TODAY).items.filter((i) => i.state === 'ready' && i.action === 'add')).toEqual([])
}, 20_000)

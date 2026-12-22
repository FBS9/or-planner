import { emptyPlanner, putCases, putSurgeon } from '../src/lib/planner'
import type { Case, Planner } from '../src/lib/types'
import type { RowText, Shot } from '../src/lib/match/resolve'

export const TODAY = '2026-03-20'
export const NORTH = 'Northside Medical Center'
export const LAKE = 'Lakeview Hospital'

let n = 0
export const kase = (over: Partial<Case> = {}): Case => ({
  id: over.id ?? `c${++n}`, date: '2026-03-16', facility: NORTH, time: '7:30 AM', surgeon: 'Dana Whitfield', procedure: 'Inguinal Hernia',
  fastTracking: true, reconciled: false, growth: true, notes: '', ...over,
})

export function planner(...cases: Case[]): Planner {
  let p = emptyPlanner()
  for (const [facility, name, subspecialty] of [
    [NORTH, 'Dana Whitfield', 'General Surgery'], [NORTH, 'Omar Castellano', 'General Surgery'], [NORTH, 'Priya Raman', 'Gynecology'],
    [LAKE, 'Priya Raman', 'Gynecology'], [LAKE, 'Theo Lindqvist', 'Urology'],
  ]) p = putSurgeon(p, { facility, name, subspecialty })
  return putCases(p, cases)
}

export const row = (over: Partial<RowText> = {}): RowText => ({
  number: '', date: '3/16/2026', time: '', hospital: '', category: 'General Surgery', procedure: 'Inguinal Hernia Repair', surgeon: 'Dana Whitfield',
  scheduled: '3/16/2026', status: 'Completed', unclear: [], ...over,
})

export const history = (rows: RowText[], over: Partial<Shot> = {}): Shot => ({
  id: `h${++n}`, name: 'history.png', kind: 'history', accountName: NORTH, scheduledColumnVisible: true, visibleRowCount: rows.length, rows, ...over,
})

export const auto = (rows: RowText[], over: Partial<Shot> = {}): Shot => ({
  ...history(rows.map((r) => ({ ...r, scheduled: '', status: '', hospital: r.hospital || NORTH }))), id: `a${++n}`, kind: 'auto', accountName: '', scheduledColumnVisible: false, ...over,
})

export const schedule = (rows: RowText[], over: Partial<Shot> = {}): Shot => ({
  ...history(rows.map((r) => ({ ...r, scheduled: '', status: '', hospital: r.hospital || NORTH, time: r.time || '7:30 AM' }))), id: `s${++n}`, kind: 'scheduled', accountName: '', ...over,
})

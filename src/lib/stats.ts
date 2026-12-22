import { overdue } from './planner'
import type { Case, Planner } from './types'
import { todayKey } from './dates'

export type CaseState = 'planned' | 'fast' | 'overdue' | 'done'

export const stateOf = (c: Case, today = todayKey()): CaseState =>
  c.reconciled ? 'done' : c.fastTracking ? (c.date < today ? 'overdue' : 'fast') : 'planned'

/**
 * Came in from Salesforce with no fast track behind it. Worked out from the
 * case each time, so marking it fast tracked later clears it.
 */
export const isAddOn = (c: Case) => !c.fastTracking && Boolean(c.salesforceImportedAt) && (c.reconciled || Boolean(c.salesforceStatus))

export const STATE_NAMES: Record<CaseState, string> = {
  planned: 'Planned', fast: 'Fast tracked', overdue: 'Fast tracked, not reconciled', done: 'Reconciled',
}

export const describeDay = (cases: Case[], today = todayKey()) => {
  if (!cases.length) return 'no cases'
  const counts = new Map<CaseState, number>()
  for (const c of cases) counts.set(stateOf(c, today), (counts.get(stateOf(c, today)) ?? 0) + 1)
  return [...counts].map(([state, n]) => `${n} ${STATE_NAMES[state].toLowerCase()}`).join(', ')
}

export const casesBetween = (planner: Planner, from: string, to: string, facility = '') =>
  Object.values(planner.cases).filter((c) => c.date >= from && c.date <= to && (!facility || c.facility === facility))

export const overdueAt = (planner: Planner, facility = '') => overdue(planner).filter((c) => !facility || c.facility === facility)

export function countBy(cases: Case[], key: (c: Case) => string): { name: string; cases: Case[] }[] {
  const groups = new Map<string, Case[]>()
  for (const c of cases) {
    const name = key(c) || 'Not set'
    groups.set(name, [...(groups.get(name) ?? []), c])
  }
  return [...groups].map(([name, list]) => ({ name, cases: list })).sort((a, b) => b.cases.length - a.cases.length || a.name.localeCompare(b.name))
}

const cell = (value: unknown) => {
  let text = String(value ?? '')
  // Spreadsheets run text that starts like a formula.
  if (/^[=+\-@\t]/.test(text)) text = `'${text}`
  return /[",\n]/.test(text) ? `"${text.replace(/"/g, '""')}"` : text
}

export function toCsv(planner: Planner): string {
  const rows = Object.values(planner.cases).sort((a, b) => a.date.localeCompare(b.date) || a.facility.localeCompare(b.facility))
  const yes = (value: boolean) => (value ? 'Yes' : 'No')
  return [
    ['Date', 'Hospital', 'Time', 'Surgeon', 'Procedure', 'Fast tracked', 'Add on', 'Reconciled', 'Growth', 'Notes', 'Salesforce number'],
    ...rows.map((c) => [c.date, c.facility, c.time, c.surgeon, c.procedure, yes(c.fastTracking), yes(isAddOn(c)), yes(c.reconciled), yes(c.growth), c.notes, c.salesforceNumber]),
  ].map((row) => row.map(cell).join(',')).join('\r\n')
}

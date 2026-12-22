import { DAYS, addDays, formatShort, isKey, todayKey, weekOf, weekdayName } from './dates'
import { isAddOn } from './stats'
import { byTime } from './time'
import type { Case, Planner } from './types'

// Every number the app or the AI shows comes from here, so the two never disagree.

export interface Tally {
  cases: number
  fastTracked: number
  addOns: number
  /** Neither fast tracked nor an add on: planned, or checked off by hand. */
  other: number
  reconciled: number
  /** Fast tracked, the day has passed, and Salesforce has not confirmed it. */
  waiting: number
  growth: number
}

export const isWaiting = (c: Case, today = todayKey()) => c.fastTracking && !c.reconciled && c.date < today

export function tally(cases: Case[], today = todayKey()): Tally {
  const t: Tally = { cases: cases.length, fastTracked: 0, addOns: 0, other: 0, reconciled: 0, waiting: 0, growth: 0 }
  for (const c of cases) {
    if (c.fastTracking) t.fastTracked++
    else if (isAddOn(c)) t.addOns++
    else t.other++
    if (c.reconciled) t.reconciled++
    if (isWaiting(c, today)) t.waiting++
    if (c.growth) t.growth++
  }
  return t
}

export const STATUSES = ['any', 'fast_tracked', 'add_on', 'reconciled', 'waiting', 'planned'] as const
export const GROUPS = ['month', 'week', 'day', 'weekday', 'surgeon', 'hospital', 'procedure'] as const
export type Status = (typeof STATUSES)[number]
export type Group = (typeof GROUPS)[number]

export interface Query {
  source?: 'cases' | 'cancelled_follow_up'
  from?: string | null
  to?: string | null
  hospitals?: string[]
  surgeons?: string[]
  procedures?: string[]
  weekdays?: string[]
  status?: Status
  growth?: 'any' | 'yes' | 'no'
  group_by?: Group[]
  list_cases?: boolean
}

const plain = (s: string) => s.toLowerCase().replace(/[^a-z0-9]+/g, ' ').replace(/^dr /, '').trim()
const has = (name: string, wanted: string) => ` ${plain(name)}`.includes(` ${plain(wanted)}`)
const strings = (value: unknown) => (Array.isArray(value) ? value.filter((v): v is string => typeof v === 'string' && plain(v) !== '') : [])

const keyOf = (c: Case, group: Group, weekStartDay: string) =>
  group === 'month' ? c.date.slice(0, 7) : group === 'week' ? weekOf(c.date, weekStartDay)[0] : group === 'day' ? c.date
  : group === 'weekday' ? weekdayName(c.date) : (group === 'hospital' ? c.facility : c[group]) || 'Not set'

const STATUS_WORDS: Record<Status, string> = { any: 'All cases', fast_tracked: 'Fast tracked', add_on: 'Add ons', reconciled: 'Reconciled', waiting: 'Fast tracked, not reconciled', planned: 'Planned only' }

export function describeQuery(q: Query): string {
  const from = q.from && isKey(q.from) ? q.from : ''
  const to = q.to && isKey(q.to) ? q.to : ''
  const year = (key: string) => `${formatShort(key)}, ${key.slice(0, 4)}`
  return [
    q.source === 'cancelled_follow_up' ? 'Cancelled F/U' : STATUS_WORDS[q.status ?? 'any'],
    q.growth === 'yes' ? 'growth' : q.growth === 'no' ? 'not growth' : '',
    ...strings(q.surgeons), ...strings(q.procedures), ...strings(q.hospitals), ...strings(q.weekdays),
    from && to ? `${year(from)} to ${year(to)}` : from ? `from ${year(from)}` : to ? `up to ${year(to)}` : '',
  ].filter(Boolean).join(', ')
}

const LIST_LIMIT = 60
const GROUP_LIMIT = 80

export function runQuery(planner: Planner, q: Query, today = todayKey()): { cases: Case[]; result: Record<string, unknown> } {
  const problems: string[] = []
  for (const key of ['from', 'to'] as const) if (q[key] && !isKey(q[key])) problems.push(`"${q[key]}" is not a YYYY-MM-DD date.`)
  const everything: Case[] = q.source === 'cancelled_follow_up'
    ? Object.values(planner.cancelled).map((c) => ({ ...c, date: c.originalDateKey || c.date })) : Object.values(planner.cases)
  const filters: [string, string[], (c: Case) => string][] = [
    ['hospital', strings(q.hospitals), (c) => c.facility], ['surgeon', strings(q.surgeons), (c) => c.surgeon], ['procedure', strings(q.procedures), (c) => c.procedure],
  ]
  // An unknown name must not look like a real zero.
  for (const [what, wanted, read] of filters) for (const name of wanted) if (!everything.some((c) => has(read(c), name))) problems.push(`No ${what} in these cases matches "${name}".`)
  const weekdays = strings(q.weekdays).map((d) => DAYS.find((day) => day.toLowerCase().startsWith(d.toLowerCase().slice(0, 3)))).filter(Boolean)
  if (problems.length) return { cases: [], result: { error: problems.join(' ') } }

  const status = q.status ?? 'any'
  const cases = everything.filter((c) =>
    (!q.from || c.date >= q.from) && (!q.to || c.date <= q.to) &&
    filters.every(([, wanted, read]) => !wanted.length || wanted.some((name) => has(read(c), name))) &&
    (!weekdays.length || weekdays.includes(weekdayName(c.date))) &&
    (!q.growth || q.growth === 'any' || c.growth === (q.growth === 'yes')) &&
    (status === 'any' || (status === 'fast_tracked' ? c.fastTracking : status === 'add_on' ? isAddOn(c) : status === 'reconciled' ? c.reconciled : status === 'waiting' ? isWaiting(c, today) : !c.fastTracking && !c.reconciled && !isAddOn(c))),
  ).sort((a, b) => a.date.localeCompare(b.date) || byTime(a, b))

  const totals = tally(cases, today)
  const weeks = new Set(cases.map((c) => weekOf(c.date, planner.weekStartDay)[0])).size
  const percent = (part: number) => (cases.length ? Math.round((1000 * part) / cases.length) / 10 : 0)
  const result: Record<string, unknown> = {
    totals,
    percent_fast_tracked: percent(totals.fastTracked), percent_add_ons: percent(totals.addOns),
    first_case: cases[0]?.date ?? null, last_case: cases.at(-1)?.date ?? null,
    weeks_with_cases: weeks, average_cases_per_week_with_cases: weeks ? Math.round((10 * cases.length) / weeks) / 10 : 0,
  }
  // The AI must never read a gap as a quiet stretch.
  const gaps = coverage(planner, today).filter((s) => s.status !== 'good' && s.to >= (q.from || '') && s.from <= (q.to || today))
  if (gaps.length) result.weeks_without_full_data = gaps.map((s) => ({ from: s.from, to: s.to, why: COVERAGE_WORDS[s.status as Exclude<Coverage, 'good'>] }))
  const groups = (q.group_by ?? []).filter((g) => GROUPS.includes(g)).slice(0, 2)
  if (groups.length) {
    const map = new Map<string, Case[]>()
    for (const c of cases) {
      const key = JSON.stringify(groups.map((g) => keyOf(c, g, planner.weekStartDay)))
      map.set(key, [...(map.get(key) ?? []), c])
    }
    const inOrder = groups.some((g) => g === 'month' || g === 'week' || g === 'day')
    const rows = [...map].map(([key, list]) => ({ ...Object.fromEntries(groups.map((g, i) => [g === 'week' ? 'week_starting' : g, JSON.parse(key)[i]])), ...tally(list, today) }))
    if (inOrder) rows.sort((a, b) => JSON.stringify(a).localeCompare(JSON.stringify(b)))
    else rows.sort((a, b) => b.cases - a.cases)
    result.groups = rows.slice(0, GROUP_LIMIT)
    if (rows.length > GROUP_LIMIT) result.groups_left_out = rows.length - GROUP_LIMIT
  }
  if (q.list_cases) {
    result.cases = cases.slice(0, LIST_LIMIT).map((c) => ({ date: c.date, weekday: weekdayName(c.date), time: c.time, hospital: c.facility, surgeon: c.surgeon, procedure: c.procedure, fast_tracked: c.fastTracking, add_on: isAddOn(c), reconciled: c.reconciled, growth: c.growth }))
    if (cases.length > LIST_LIMIT) result.cases_left_out = cases.length - LIST_LIMIT
  }
  return { cases, result }
}

// ---------------------------------------------------------------------------
// Which weeks can be trusted. A week that was never imported is missing data,
// not a week with no cases.
// ---------------------------------------------------------------------------

export type Coverage = 'good' | 'none' | 'open' | 'partial' | 'by_hand' | 'no_fast_tracks'
export const COVERAGE_WORDS: Record<Exclude<Coverage, 'good'>, string> = {
  none: 'no cases saved',
  open: 'planned, but not reconciled',
  partial: 'only part of the week was imported',
  by_hand: 'mostly checked off by hand, so add ons were not recorded',
  no_fast_tracks: 'no fast tracks recorded',
}
export interface Span { from: string; to: string; status: Coverage; cases: number }

/** Every finished week since the first case, with neighbors in the same state joined. */
export function coverage(planner: Planner, today = todayKey()): Span[] {
  const weeks = weekly(Object.values(planner.cases), planner.weekStartDay)
  const thisWeek = weekOf(today, planner.weekStartDay)[0]
  const first = [...weeks.keys()].sort()[0]
  const spans: Span[] = []
  if (!first) return spans
  const imported = Object.values(planner.cases).filter((c) => c.reconciled && c.salesforceImportedAt).map((c) => c.salesforceImportedAt!.slice(0, 10)).sort().at(-1) ?? ''
  for (let start = first; start < thisWeek; start = addDays(start, 7)) {
    const cases = weeks.get(start) ?? []
    const status = coverageOf(cases, start, imported)
    const last = spans.at(-1)
    if (last?.status === status) { last.to = addDays(start, 6); last.cases += cases.length }
    else spans.push({ from: start, to: addDays(start, 6), status, cases: cases.length })
  }
  return spans
}

function weekly(cases: Case[], weekStartDay: string) {
  const weeks = new Map<string, Case[]>()
  for (const c of cases) {
    const start = weekOf(c.date, weekStartDay)[0]
    weeks.set(start, [...(weeks.get(start) ?? []), c])
  }
  return weeks
}

function coverageOf(cases: Case[], start: string, imported: string): Coverage {
  if (!cases.length) return 'none'
  const done = cases.filter((c) => c.reconciled)
  if (done.length * 2 < cases.length) return 'open'
  if (done.filter((c) => c.salesforceImportedAt).length * 2 < done.length) return 'by_hand'
  const friday = Array.from({ length: 7 }, (_, i) => addDays(start, i)).find((d) => weekdayName(d) === 'Friday')!
  if (imported < friday) return 'partial'
  return cases.some((c) => c.fastTracking) ? 'good' : 'no_fast_tracks'
}

// ---------------------------------------------------------------------------
// Looking ahead
// ---------------------------------------------------------------------------

export interface WeekAhead { start: string; end: string; fastTracked: number; addOns: number; expectedTotal: number | null }
export interface Outlook {
  /** The finished weeks the averages come from, oldest first. */
  weeks: { start: string; end: string; fastTracked: number; addOns: number }[]
  /** Finished weeks that could not be used, and why. */
  leftOut: Span[]
  averageFastTracked: number
  averageAddOns: number
  lowAddOns: number
  highAddOns: number
  /** For every 10 fast tracks, how many add ons came in as well. */
  addOnsPerTenFastTracks: number | null
  /** Of the fast tracks in those weeks, the share Salesforce shows as done. */
  percentFastTracksDone: number | null
  /** The averages are more than a month old. */
  outOfDate: boolean
  ahead: WeekAhead[]
}

export function outlook(planner: Planner, where: { hospital?: string | null; surgeon?: string | null } = {}, count = 8, today = todayKey()): Outlook {
  const at = <T extends Case>(list: T[]) => list.filter((c) => !where.hospital || has(c.facility, where.hospital))
  const by = <T extends Case>(list: T[]) => list.filter((c) => !where.surgeon || has(c.surgeon, where.surgeon))
  const thisWeek = weekOf(today, planner.weekStartDay)[0]
  const spans = coverage(planner, today)
  const mine = weekly(at(Object.values(planner.cases)), planner.weekStartDay)
  const starts: string[] = []
  for (const span of spans) {
    if (span.status !== 'good') continue
    for (let start = span.from; start < span.to; start = addDays(start, 7)) {
      const cases = mine.get(start) ?? []
      // Nothing at all is a quiet week for this hospital. Cases that nobody
      // reconciled mean its list was never imported.
      if (!cases.length || cases.some((c) => c.reconciled)) starts.push(start)
    }
  }
  const used = starts.slice(-count)
  const weeks = used.map((start) => {
    const t = tally(by(mine.get(start) ?? []), today)
    return { start, end: addDays(start, 6), fastTracked: t.fastTracked, addOns: t.addOns }
  })
  const sum = (key: 'fastTracked' | 'addOns') => weeks.reduce((n, w) => n + w[key], 0)
  const average = (n: number) => (weeks.length ? Math.round((10 * n) / weeks.length) / 10 : 0)
  const fast = used.flatMap((start) => by(mine.get(start) ?? [])).filter((c) => c.fastTracking)
  const cancelled = weekly(by(at(Object.values(planner.cancelled))).filter((c) => c.fastTracking).map((c) => ({ ...c, date: c.originalDateKey || c.date })).filter((c) => isKey(c.date)), planner.weekStartDay)
  const entered = fast.length + used.reduce((n, start) => n + (cancelled.get(start)?.length ?? 0), 0)
  const rate = entered ? fast.filter((c) => c.reconciled).length / entered : null
  const averageAddOns = average(sum('addOns'))
  return {
    weeks,
    leftOut: spans.filter((s) => s.status !== 'good'),
    averageFastTracked: average(sum('fastTracked')),
    averageAddOns,
    lowAddOns: weeks.length ? Math.min(...weeks.map((w) => w.addOns)) : 0,
    highAddOns: weeks.length ? Math.max(...weeks.map((w) => w.addOns)) : 0,
    addOnsPerTenFastTracks: sum('fastTracked') ? Math.round((100 * sum('addOns')) / sum('fastTracked')) / 10 : null,
    percentFastTracksDone: rate === null ? null : Math.round(100 * rate),
    outOfDate: weeks.length > 0 && weeks.at(-1)!.end < addDays(today, -31),
    ahead: [0, 7, 14].map((shift) => {
      const start = addDays(thisWeek, shift)
      const cases = by(mine.get(start) ?? [])
      const t = tally(cases, today)
      const done = cases.filter((c) => c.fastTracking && c.reconciled).length
      // With nothing entered yet there is nothing to forecast from.
      const expectedTotal = !weeks.length || !t.fastTracked ? null
        : Math.round(done + (t.fastTracked - done) * (rate ?? 1) + Math.max(t.addOns, averageAddOns))
      return { start, end: addDays(start, 6), fastTracked: t.fastTracked, addOns: t.addOns, expectedTotal }
    }),
  }
}

const withYear = (key: string, today: string) => (key.slice(0, 4) === today.slice(0, 4) ? formatShort(key) : `${formatShort(key)}, ${key.slice(0, 4)}`)
export const spanName = (from: string, to: string, today = todayKey()) => `${withYear(from, today)} to ${withYear(to, today)}`

/** What the AI is told before the question, so it knows names and gaps. */
export function describePlanner(planner: Planner, today = todayKey()) {
  const cases = Object.values(planner.cases)
  const dates = cases.map((c) => c.date).sort()
  const names = (read: (c: Case) => string) => [...new Set(cases.map(read).filter(Boolean))].sort()
  return {
    today, weekday: weekdayName(today), week_starts_on: planner.weekStartDay,
    first_case: dates[0] ?? null, last_case: dates.at(-1) ?? null, cases: cases.length, cancelled_follow_up: Object.keys(planner.cancelled).length,
    past_weeks: coverage(planner, today).map((s) => ({ from: s.from, to: s.to, data: s.status === 'good' ? 'complete' : COVERAGE_WORDS[s.status] })),
    hospitals: names((c) => c.facility), surgeons: names((c) => c.surgeon), procedures: names((c) => c.procedure),
  }
}

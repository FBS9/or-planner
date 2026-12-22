import { daysBetween, formatDay, parseDate, todayKey } from '../dates'
import { SEP, blankCase, cancelCases, isGrowthSurgeon, procedureRoster, putCases, putSurgeon, specialtyOf, surgeonKey } from '../planner'
import { byTime, tidyTime, toMinutes } from '../time'
import type { Case, Planner } from '../types'
import { assign } from './assign'
import { aliasKey, editDistance, facilityScore, matchFacility, matchSurgeon, surgeonScore, words, type NameMatch } from './names'
import { isAbdominalWallHernia, matchProcedure, procedureScore, type ProcedureMatch } from './procedures'

// ---------------------------------------------------------------------------
// What the AI returns. It only copies what is on the screen. Every decision
// about what a row means is made below, by rules that can be tested.
// ---------------------------------------------------------------------------

/**
 * scheduled: Scheduled Procedures, what has been fast tracked.
 * auto: Auto Reconciled Cases, finished cases from the robot, with real start times.
 * history: the Procedures list of one hospital.
 */
export type ShotKind = 'scheduled' | 'auto' | 'history' | 'unknown'
export type Field = 'number' | 'date' | 'time' | 'hospital' | 'surgeon' | 'procedure' | 'status' | 'scheduled'

export interface RowText {
  /** Procedure number. Only the auto reconciled list shows it. */
  number: string
  date: string
  time: string
  hospital: string
  category: string
  procedure: string
  surgeon: string
  scheduled: string
  status: string
  /** Fields the AI could not read with confidence. */
  unclear: Field[]
}

export interface Shot {
  id: string
  name: string
  kind: ShotKind
  accountName: string
  scheduledColumnVisible: boolean
  visibleRowCount: number
  /** Hospital the person picked for the whole screenshot. */
  facility?: string
  rows: RowText[]
}

/** What the person changed or decided about one row. */
export interface Fix {
  date?: string
  time?: string
  facility?: string
  surgeon?: string
  procedure?: string
  action?: Action
  caseId?: string
  fastTracking?: boolean
  reconciled?: boolean
}

export type Action = 'add' | 'reconcile' | 'fastTrack' | 'cancel' | 'skip'

export interface Reading {
  number: string
  date: string
  time: string
  facility: NameMatch
  surgeon: NameMatch
  procedure: ProcedureMatch
  specialty: string
  status: 'completed' | 'onsite' | 'cancelled' | 'other' | ''
  scheduled: boolean
}

export interface Evidence {
  case: Case
  score: number
  /** Everything that identifies the case agrees. */
  sure: boolean
  dayShift: number
  minutesApart: number | null
  differences: ('date' | 'time' | 'hospital' | 'surgeon' | 'procedure')[]
}

export interface Item {
  id: string
  shot: Shot
  row: RowText
  reading: Reading
  state: 'ready' | 'check' | 'skip'
  action: Action
  match: Evidence | null
  options: Evidence[]
  fastTracking: boolean
  reconciled: boolean
  fix: Fix
  /** One sentence on why this row ended up here. */
  reason: string
  decided: boolean
}

export const rowId = (shot: Shot, index: number) => `${shot.id}:${index}`

const statusOf = (text: string): Reading['status'] => {
  const value = text.toLowerCase().replace(/[^a-z]/g, '')
  if (!value) return ''
  if (value.startsWith('complete') || value.endsWith('reconciled')) return 'completed'
  if (value.startsWith('onsite')) return 'onsite'
  if (value.startsWith('cancel')) return 'cancelled'
  return 'other'
}

function read(planner: Planner, shot: Shot, row: RowText, fix: Fix, today: string, roster: ReturnType<typeof procedureRoster>): Reading {
  const pick = (name: string): NameMatch => ({ name, how: 'same', options: [] })
  let facility = fix.facility ? pick(fix.facility)
    : shot.facility ? pick(shot.facility)
    : matchFacility(planner, row.hospital || (shot.kind === 'history' ? shot.accountName : ''))
  if (facility.how === 'missing') {
    // No hospital on screen: use the surgeon's, when there is only one.
    const at = [...new Set(Object.values(planner.surgeons).filter((s) => surgeonScore(s.name, fix.surgeon ?? row.surgeon) >= 0.9).map((s) => s.facility))]
    if (at.length === 1) facility = { name: at[0], how: 'matched', options: [] }
    else facility = { ...facility, options: at }
  }
  const surgeon = fix.surgeon ? pick(fix.surgeon) : matchSurgeon(planner, facility.name in planner.facilities ? facility.name : '', row.surgeon)
  const specialty = specialtyOf(planner, facility.name, surgeon.name) || row.category.trim()
  const number = row.number.toUpperCase().replace(/\s/g, '')
  return {
    // A misread number is worse than none.
    number: /^C\d{7,9}$/.test(number) && !row.unclear.includes('number') ? number : '',
    date: fix.date ?? parseDate(row.date, today),
    time: tidyTime(fix.time ?? row.time),
    facility,
    surgeon,
    procedure: fix.procedure !== undefined ? { name: fix.procedure, how: fix.procedure ? 'same' : 'missing' } : matchProcedure(planner, row.procedure, specialty, roster),
    specialty,
    status: shot.kind === 'auto' ? 'completed' : statusOf(row.status),
    scheduled: Boolean(row.scheduled.trim()),
  }
}

/** Fills in the hospital for rows that lack one, from the rest of the same list. */
function shareFacility(shot: Shot, readings: Reading[]) {
  if (shot.kind !== 'history') return
  const known = [...new Set(readings.filter((r) => r.facility.name).map((r) => r.facility.name))]
  if (known.length !== 1) return
  for (const reading of readings) {
    if (!reading.facility.name && (!reading.facility.options.length || reading.facility.options.includes(known[0]))) {
      reading.facility = { name: known[0], how: 'matched', options: [] }
    }
  }
}

const MAX_DAY_SHIFT = 3
/** Entered in Salesforce when the real time is not known yet. */
const PLACEHOLDER_TIME = 6 * 60

function compare(planner: Planner, { kind, scheduledColumnVisible }: Shot, row: RowText, reading: Reading, item: Case, covered: Set<string>): Evidence | null {
  if (!reading.date || !item.date) return null
  const dayShift = daysBetween(item.date, reading.date)
  if (Math.abs(dayShift) > MAX_DAY_SHIFT) return null
  if (reading.number && item.salesforceNumber && reading.number !== item.salesforceNumber) {
    // Two numbers are two cases, unless one digit was misread.
    if (editDistance(reading.number, item.salesforceNumber) > 1 || reading.time !== item.salesforceTime) return null
  }

  let surgeon: number
  if (item.surgeon === reading.surgeon.name) surgeon = 1
  else if (reading.surgeon.how === 'unsure') surgeon = Math.min(0.85, surgeonScore(row.surgeon, item.surgeon))
  else if (reading.surgeon.how !== 'new' && planner.surgeons[surgeonKey(item.facility, item.surgeon)]) surgeon = 0
  else surgeon = Math.max(surgeonScore(reading.surgeon.name, item.surgeon), surgeonScore(row.surgeon, item.surgeon))
  if (surgeon < 0.6) return null

  const facility = !reading.facility.name || !item.facility ? 'unknown'
    : reading.facility.name === item.facility || (reading.facility.how === 'new' && facilityScore(reading.facility.name, item.facility) >= 0.9) ? 'same'
    : 'different'
  const procedure = reading.procedure.name && item.procedure
    ? Math.max(procedureScore(reading.procedure.name, item.procedure), procedureScore(row.procedure || reading.procedure.name, item.procedure)) : 0
  const [a, b] = [toMinutes(reading.time), toMinutes(item.time)]
  const guess = kind === 'scheduled' && a !== b && (a === PLACEHOLDER_TIME || b === PLACEHOLDER_TIME)
  const minutesApart = a === null || b === null || guess ? null : Math.abs(a - b)
  // A finished case often started late, so only the schedule can contradict a time.
  const timeAgrees = kind !== 'scheduled' || minutesApart === null || minutesApart <= 5

  const identity = surgeon >= 0.9 && facility === 'same' && procedure >= 0.85
  const sure = identity && dayShift === 0 && timeAgrees
  if (!sure) {
    let possible: boolean
    if (dayShift !== 0) {
      // Moved to another day. Only believable when the screenshots cover the
      // planned day and the case is not on it.
      possible = identity && !item.reconciled && covered.has(`${item.facility}|${item.date}`)
    } else if (facility === 'different') {
      possible = surgeon >= 0.9 && procedure >= 0.85 && timeAgrees && !item.reconciled
    } else if (kind === 'scheduled') {
      possible = procedure >= 0.5 || (minutesApart !== null && minutesApart <= 5) || (!reading.procedure.name && minutesApart === null)
    } else {
      possible = procedure >= 0.5 || !item.reconciled
    }
    if (!possible) return null
  }

  const differences: Evidence['differences'] = []
  if (dayShift) differences.push('date')
  if (kind === 'scheduled' && minutesApart !== null && minutesApart > 5) differences.push('time')
  if (facility === 'different') differences.push('hospital')
  if (surgeon < 0.9) differences.push('surgeon')
  if (procedure < 0.85) differences.push('procedure')

  const closeness = minutesApart === null ? 4 : minutesApart <= 5 ? 15 : minutesApart <= 30 ? 10 : minutesApart <= 120 ? 5 : 0
  // The Scheduled column says whether the case was fast tracked. When it is not in
  // the picture, a finished case is most likely the one that was.
  const likelyFastTracked = reading.scheduled || kind !== 'history' || !scheduledColumnVisible
  const sameNumber = Boolean(reading.number) && reading.number === item.salesforceNumber
  const score = (sameNumber ? 100 : 0) + 40 - 9 * Math.abs(dayShift) + 25 * surgeon + 20 * procedure + (facility === 'same' ? 10 : 0) + closeness +
    (item.fastTracking === likelyFastTracked ? 3 : 0) +
    // Between two identical cases, claim the one already reconciled first, so
    // importing the same screenshot twice changes nothing.
    (item.reconciled ? 1 : 0)
  return { case: item, score, sure, dayShift, minutesApart, differences }
}

const unclearOf = (row: RowText) => row.unclear.filter((f) => f === 'surgeon' || f === 'procedure')
const text = (value: unknown) => (typeof value === 'string' ? value : '')
const joinWords = (list: string[]) => (list.length < 2 ? list.join('') : `${list.slice(0, -1).join(', ')} and ${list[list.length - 1]}`)

export interface Plan {
  items: Item[]
  /** Fast-tracked, not reconciled, on days the history screenshots cover, but in none of them. */
  notInSalesforce: Case[]
}

export function planImport(planner: Planner, shots: Shot[], fixes: Record<string, Fix> = {}, today = todayKey()): Plan {
  // The same case can be on more than one list, so each kind of list is matched
  // on its own, and sees what the lists before it are about to change.
  const items: Item[] = []
  let ahead = planner
  for (const kind of ['scheduled', 'auto', 'history', 'unknown'] as const) {
    const list = shots.filter((s) => s.kind === kind)
    if (!list.length) continue
    const planned = planShots(ahead, list, fixes, today)
    items.push(...planned)
    ahead = applyImport(ahead, planned).planner
  }
  return { items, notInSalesforce: findMissing(planner, items, today) }
}

interface Entry {
  id: string
  shot: Shot
  row: RowText
  fix: Fix
  reading: Reading
  /** As it was before the person corrected anything. */
  original: Reading
}

/**
 * Overlapping screenshots repeat rows. Within one screenshot, identical rows are
 * separate cases. So for each group of identical rows, keep the ones from the
 * screenshot that shows the most, and leave out the rest.
 */
function findRepeats(entries: Entry[]): Map<string, 'same' | 'unsure'> {
  const keys = new Map<string, string>()
  const groups = new Map<string, Map<Shot, Entry[]>>()
  for (const entry of entries) {
    const { original: r, row, shot } = entry
    if (!r.date || !r.surgeon.name) continue
    const key = [shot.kind, r.date, r.time, r.facility.name, words(r.surgeon.name).join(' '), words(row.procedure || r.procedure.name).join(' ')].join('|')
    keys.set(entry.id, key)
    const group = groups.get(key) ?? new Map<Shot, Entry[]>()
    group.set(shot, [...(group.get(shot) ?? []), entry])
    groups.set(key, group)
  }
  const repeats = new Map<string, 'same' | 'unsure'>()
  const place = (entry: Entry) => Number(entry.id.slice(entry.shot.id.length + 1))
  const keyAt = (shot: Shot, index: number) => keys.get(rowId(shot, index))
  // Where two screenshots of one list overlap, the rows around it repeat too, or
  // it is the last row of one and the first of the other.
  const overlaps = (a: Entry, b: Entry) => {
    const [i, j] = [place(a), place(b)]
    const [endA, endB] = [a.shot.rows.length - 1, b.shot.rows.length - 1]
    return [-1, 1].some((step) => keyAt(a.shot, i + step) !== undefined && keyAt(a.shot, i + step) === keyAt(b.shot, j + step)) ||
      (i === 0 && j === endB) || (i === endA && j === 0) || (i === 0 && j === 0) || (i === endA && j === endB)
  }
  const finished = (list: Entry[]) => list.filter((e) => e.original.status === 'completed').length
  for (const group of groups.values()) {
    const [kept, ...others] = [...group.values()].sort((a, b) => b.length - a.length || finished(b) - finished(a))
    for (const entry of others.flat()) if (!Object.keys(entry.fix).length) repeats.set(entry.id, kept.some((k) => overlaps(k, entry)) ? 'same' : 'unsure')
  }
  return repeats
}

function planShots(planner: Planner, shots: Shot[], fixes: Record<string, Fix>, today: string): Item[] {
  const roster = procedureRoster(planner)
  const entries: Entry[] = shots.flatMap((shot) => {
    const fixFor = (index: number) => fixes[rowId(shot, index)] ?? {}
    const originals = shot.rows.map((row) => read(planner, shot, row, {}, today, roster))
    const readings = shot.rows.map((row, index) => (Object.keys(fixFor(index)).length ? read(planner, shot, row, fixFor(index), today, roster) : { ...originals[index] }))
    shareFacility(shot, originals)
    shareFacility(shot, readings)
    return shot.rows.map((row, index) => ({ id: rowId(shot, index), shot, row, fix: fixFor(index), reading: readings[index], original: originals[index] }))
  })

  const repeats = findRepeats(entries)

  const covered = new Set(entries.filter((e) => e.reading.date).map((e) => `${e.reading.facility.name}|${e.reading.date}`))
  // Days between the first and last row of a list are covered too.
  for (const shot of shots) {
    const mine = entries.filter((e) => e.shot === shot && e.reading.date)
    const dates = mine.map((e) => e.reading.date).sort()
    if (!dates.length) continue
    const facilities = new Set(mine.map((e) => e.reading.facility.name))
    for (const item of Object.values(planner.cases)) {
      if (item.date >= dates[0] && item.date <= dates[dates.length - 1] && facilities.has(item.facility)) covered.add(`${item.facility}|${item.date}`)
    }
  }

  // Cases the person already chose are taken. Everything else is matched as one
  // puzzle, so no case is used twice and the best overall fit wins.
  const taken = new Set(entries.map((e) => (e.fix.action ? e.fix.caseId : undefined)).filter(Boolean) as string[])
  const open = entries.filter((e) => !e.fix.action && !repeats.has(e.id))
  const pool = Object.values(planner.cases).filter((c) => !taken.has(c.id) && open.some((e) => e.reading.date && Math.abs(daysBetween(c.date, e.reading.date)) <= MAX_DAY_SHIFT))
  const evidence = open.map((e) => pool.map((c) => compare(planner, e.shot, e.row, e.reading, c, covered)))
  const picks = assign(evidence.map((line) => line.map((e) => (e ? (e.sure ? 1000 : 0) + Math.max(1, e.score) : 0))))
  const claimed = new Set([...taken, ...picks.filter((p) => p >= 0).map((p) => pool[p].id)])
  const position = new Map(open.map((e, i) => [e.id, i]))

  return entries.map((entry): Item => {
    const { id, shot, row, reading, fix } = entry
    const index = position.get(id)
    const options = (index === undefined
      ? Object.values(planner.cases).map((c) => compare(planner, shot, row, reading, c, covered))
      : evidence[index]).filter((e): e is Evidence => e !== null).sort((a, b) => b.score - a.score)
    const base = { id, shot, row, reading, options, fix, fastTracking: false, reconciled: false, decided: false }

    if (repeats.get(id) === 'same') return { ...base, state: 'skip', action: 'skip', match: null, reason: 'Same row as in another screenshot.' }
    if (repeats.has(id)) return { ...base, state: 'check', action: 'skip', match: null, reason: 'Another screenshot has a row just like this. Is this a second case?' }

    const fastTracked = shot.kind === 'scheduled' || reading.scheduled
    const completed = (shot.kind === 'history' || shot.kind === 'auto') && reading.status === 'completed'
    const flags = { fastTracking: fix.fastTracking ?? fastTracked, reconciled: fix.reconciled ?? completed }

    if (fix.action) {
      const chosen = fix.caseId ? planner.cases[fix.caseId] : undefined
      const match = chosen ? options.find((e) => e.case.id === chosen.id) ??
        { case: chosen, score: 0, sure: false, dayShift: reading.date ? daysBetween(chosen.date, reading.date) : 0, minutesApart: null, differences: [] } : null
      const incomplete = fix.action === 'add' && (!reading.date || !reading.facility.name)
      const lost = fix.action !== 'add' && fix.action !== 'skip' && !match
      if (!incomplete && !lost) return { ...base, ...flags, decided: true, state: fix.action === 'skip' ? 'skip' : 'ready', action: fix.action, match, reason: 'Your choice.' }
    }

    const pick = index === undefined ? -1 : picks[index]
    const match = pick >= 0 ? evidence[index!][pick] : null
    const settle = (state: Item['state'], action: Action, reason: string): Item => ({ ...base, ...flags, match, state, action, reason })

    // A robot in use whose case is not filled in yet.
    if (shot.kind === 'history' && !reading.surgeon.name && !reading.procedure.name && !unclearOf(row).length && !fix.action) {
      return settle('skip', 'skip', `${row.status || 'Listed'} in Salesforce, with no surgeon or procedure yet.`)
    }

    // --- Things that make any row uncertain ---------------------------------
    const doubts: string[] = []
    if (!reading.date) doubts.push('The date could not be read.')
    if (!reading.facility.name) doubts.push('No hospital is shown.')
    else if (reading.facility.how === 'unsure') doubts.push(`Is “${row.hospital || shot.accountName}” one of your hospitals?`)
    if (!reading.surgeon.name) doubts.push('No surgeon is shown.')
    else if (reading.surgeon.how === 'unsure') doubts.push(`Is “${row.surgeon}” ${joinWords(reading.surgeon.options.slice(0, 2)).replace(' and ', ' or ')}?`)
    const unclear = row.unclear.filter((f) => !(f in fix) && !(f === 'hospital' && fix.facility) && f !== 'number' && (f !== 'time' || shot.kind === 'scheduled') && (f !== 'scheduled' || shot.scheduledColumnVisible))
    if (unclear.length) doubts.push(`Hard to read: ${joinWords(unclear)}.`)
    if (shot.kind === 'unknown') doubts.push('This does not look like a list the app knows.')

    const intent: Action = reading.status === 'cancelled' ? 'cancel' : completed ? 'reconcile' : fastTracked ? 'fastTrack' : 'skip'

    if (match) {
      const { case: item, sure, differences } = match
      const nothingToDo =
        (intent === 'reconcile' && item.reconciled) ||
        (intent === 'fastTrack' && item.fastTracking && !differences.includes('time') && !differences.includes('date')) ||
        intent === 'skip'

      if (sure) {
        // Same day, same surgeon, same procedure, one done and one not, and only
        // one row to go on. Guessing here is how the wrong case gets closed.
        const margin = shot.kind === 'history' && !shot.scheduledColumnVisible || shot.kind === 'auto' ? 5 : 2
        const twin = !nothingToDo || intent === 'reconcile'
          ? options.find((e) => e.sure && !e.case.reconciled && !claimed.has(e.case.id) && e.score >= match.score - margin) : undefined
        if (twin && !item.reconciled) return settle('check', intent, 'You have more than one case like this on that day. Which one is this?')
        // A case Salesforce already confirmed is this same row again, seen in an
        // earlier import. One ticked off by hand might be the other case.
        if (twin && statusOf(text(item.salesforceStatus)) !== 'completed') {
          return { ...settle('check', intent, 'You have two cases like this on that day and one is already reconciled. Is this the other one?'), match: twin }
        }
        if (doubts.length && !nothingToDo) return settle('check', intent, doubts[0])
        if (completed && reading.scheduled && item.reconciled && !item.fastTracking) return settle('ready', 'fastTrack', 'Already reconciled. Salesforce shows it was also fast tracked.')
        if (nothingToDo) {
          return settle('skip', 'skip', intent === 'reconcile' ? 'Already reconciled.' : item.fastTracking ? 'Already in your planner as fast tracked.' : 'Already in your planner.')
        }
        if (completed && reading.date > today) return settle('check', intent, 'Marked completed, but the date is in the future.')
        if (reading.status === 'other') return settle('check', intent, `Salesforce status is “${row.status}”.`)
        const reasons = { reconcile: item.fastTracking ? 'Matches your fast-tracked case.' : reading.scheduled ? 'Matches a case you planned. Salesforce shows it was fast tracked.' : 'Matches a case you planned but did not fast track, so it is an add on.', fastTrack: 'Matches a case you already planned.', cancel: 'Cancelled in Salesforce.', add: '', skip: '' }
        return settle(intent === 'cancel' ? 'check' : 'ready', intent, reasons[intent])
      }

      if (doubts.length && differences.length === 1 && differences[0] === 'surgeon') return settle('check', intent, doubts[0])
      const what = differences.includes('date') ? `Looks like a case planned for ${formatDay(item.date)}. Was it moved?`
        : differences.includes('time') && !differences.includes('procedure') ? `Same case at a different time? You have it at ${item.time}.`
        : differences.includes('hospital') ? `You have this case at ${item.facility}.`
        : differences.includes('procedure') ? (reading.procedure.name ? 'Same surgeon and day, but a different procedure.' : 'Salesforce shows no procedure for this row.')
        : 'Close to a case in your planner.'
      return settle('check', intent, what)
    }

    // --- Not in the planner --------------------------------------------------
    if (doubts.length) return settle('check', 'add', doubts[0])
    if (!reading.procedure.name) return settle('check', 'add', 'Salesforce shows no procedure for this row.')
    if (shot.kind === 'scheduled') {
      return reading.time ? settle('ready', 'add', 'New case, already fast tracked in Salesforce.') : settle('check', 'add', 'No time is shown.')
    }
    if (reading.status === 'cancelled') return settle('skip', 'skip', 'Cancelled in Salesforce and not in your planner.')
    if (reading.status === '' || reading.status === 'other') return settle('check', 'add', row.status ? `Salesforce status is “${row.status}”.` : 'No status is shown.')
    if (completed && reading.date > today) return settle('check', 'add', 'Marked completed, but the date is in the future.')

    // Before adding anything, look once more for a case it could be a copy of.
    const near = Object.values(planner.cases).map((c): Evidence | null => {
      if (claimed.has(c.id) || surgeonScore(reading.surgeon.name, c.surgeon) < 0.9) return null
      if (reading.number && text(c.salesforceNumber) && reading.number !== c.salesforceNumber) return null
      const dayShift = daysBetween(c.date, reading.date)
      if (Math.abs(dayShift) > MAX_DAY_SHIFT) return null
      const procedure = procedureScore(reading.procedure.name, c.procedure)
      const here = c.facility === reading.facility.name
      // Salesforce already confirmed that one. It is only in doubt when a list
      // that should show it does not. Auto reconciled lists only show new cases.
      const settled = c.reconciled && statusOf(text(c.salesforceStatus)) === 'completed' && (shot.kind !== 'history' || !covered.has(`${c.facility}|${c.date}`))
      const possible = (reading.scheduled && here && c.fastTracking && !c.reconciled) || (!settled && ((dayShift === 0 && here) || (procedure >= 0.85 && (dayShift === 0 || (here && covered.has(`${c.facility}|${c.date}`))))))
      if (!possible) return null
      return { case: c, score: 20 * procedure + (here ? 10 : 0) - 9 * Math.abs(dayShift), sure: false, dayShift, minutesApart: null,
        differences: [...(dayShift ? ['date' as const] : []), ...(here ? [] : ['hospital' as const]), ...(procedure < 0.85 ? ['procedure' as const] : [])] }
    }).filter((e): e is Evidence => e !== null).sort((a, b) => b.score - a.score)
    if (near.length) return { ...settle('check', 'add', near.length > 1 ? 'You already have cases close to this. Is it one of them?' : 'You already have a case close to this. Is it the same one?'), options: near }
    return settle('ready', 'add', reading.scheduled ? 'Fast tracked in Salesforce, but not in your planner.' : 'No matching fast track.')
  })

}

function findMissing(planner: Planner, items: Item[], today: string): Case[] {
  const history = items.filter((i) => i.shot.kind === 'history' && i.reading.date)
  const reach = new Map<string, [string, string]>()
  for (const { reading: { facility, date } } of history) {
    const [from, to] = reach.get(facility.name) ?? [date, date]
    reach.set(facility.name, [date < from ? date : from, date > to ? date : to])
  }
  const used = new Set(items.map((i) => i.match?.case.id).filter(Boolean))
  return Object.values(planner.cases).filter((c) => {
    const range = reach.get(c.facility)
    return range && c.fastTracking && !c.reconciled && c.date >= range[0] && c.date <= range[1] && c.date <= today && !used.has(c.id)
  }).sort((a, b) => a.date.localeCompare(b.date) || byTime(a, b))
}

/** Remembers names the person corrected, so the same question is not asked twice. */
function learn(planner: Planner, { row, fix, reading, match }: Item, surgeon: string): Planner {
  const next = { ...planner }
  const facility = reading.facility.name
  if (surgeon && row.surgeon && facility && (fix.surgeon || match?.differences.includes('surgeon'))) {
    next.surgeonAliases = { ...next.surgeonAliases, [`${aliasKey(facility)}${SEP}${aliasKey(row.surgeon)}`]: surgeon }
  }
  if (fix.facility && row.hospital) next.facilityAliases = { ...next.facilityAliases, [aliasKey(row.hospital)]: fix.facility }
  if (fix.procedure && row.procedure) next.procedureAliases = { ...next.procedureAliases, [aliasKey(row.procedure)]: fix.procedure }
  return next
}

export interface Applied { planner: Planner; added: number; reconciled: number; fastTracked: number; cancelled: number }

/** Carries out every row that is ready. Rows still waiting for an answer are left alone. */
export function applyImport(planner: Planner, items: Item[], now = new Date().toISOString()): Applied {
  let next = planner
  const done = { added: 0, reconciled: 0, fastTracked: 0, cancelled: 0 }
  for (const item of items) {
    const { reading, row, action, match } = item
    if (item.state === 'skip' && reading.number && match && next.cases[match.case.id] && !next.cases[match.case.id].salesforceNumber) {
      // Nothing to change, but the number makes this case certain from now on.
      next = putCases(next, [{ ...next.cases[match.case.id], salesforceNumber: reading.number, salesforceTime: reading.time }])
    }
    if (item.state !== 'ready') continue
    const number = reading.number ? { salesforceNumber: reading.number, salesforceTime: reading.time } : {}
    const trace = { ...number, salesforceImportedAt: now, salesforceStatus: item.shot.kind === 'auto' ? 'Auto reconciled' : row.status, salesforceScheduledDate: row.scheduled }

    if (action === 'add') {
      const facility = reading.facility.name
      const surgeon = reading.surgeon.name
      if (facility && !next.facilities[facility]) next = { ...next, facilities: { ...next.facilities, [facility]: true } }
      if (facility && surgeon && !next.surgeons[surgeonKey(facility, surgeon)]) {
        next = putSurgeon(next, { facility, name: surgeon, subspecialty: specialtyOf(next, facility, surgeon) || row.category.trim() })
      }
      next = putCases(next, [{
        ...blankCase(reading.date), id: `sf-${item.id}`, facility, surgeon, time: reading.time, procedure: reading.procedure.name,
        fastTracking: item.fastTracking, reconciled: item.reconciled, growth: isGrowthSurgeon(next, surgeon), ...trace,
      }])
      next = learn(next, item, surgeon)
      done.added += 1
      continue
    }

    const current = match && next.cases[match.case.id]
    if (!current) continue
    if (action === 'cancel') {
      next = cancelCases(next, [current.id], now)
      done.cancelled += 1
      continue
    }
    const updated: Case = { ...current, ...trace, date: reading.date || current.date }
    // The person confirmed these are the same case, so Salesforce's details win.
    if (match.differences.includes('hospital') && reading.facility.name) updated.facility = reading.facility.name
    if (match.differences.includes('procedure') && reading.procedure.name) updated.procedure = reading.procedure.name
    if (action === 'fastTrack') {
      updated.fastTracking = true
      if (reading.time && (!current.time || toMinutes(reading.time) !== PLACEHOLDER_TIME) && item.shot.kind === 'scheduled') updated.time = reading.time
      done.fastTracked += 1
    } else if (action === 'reconcile') {
      updated.reconciled = true
      if (reading.scheduled) updated.fastTracking = true
      if (!current.time) updated.time = reading.time
      // Planned as umbilical, done as ventral: record what was done.
      if (reading.procedure.name && isAbdominalWallHernia(reading.procedure.name) && isAbdominalWallHernia(current.procedure)) updated.procedure = reading.procedure.name
      done.reconciled += 1
    } else continue
    next = learn(putCases(next, [updated]), item, current.surgeon)
  }
  return { planner: next, ...done }
}

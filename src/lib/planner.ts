import { DAYS, addDays, isKey, todayKey, weekOf } from './dates'
import { byTime } from './time'
import type { CancelledCase, Case, ManualProcedure, Planner, Surgeon } from './types'

export const SEP = '\u0001'
const norm = (value: string) => value.trim().toLowerCase().replace(/\s+/g, ' ')
export const surgeonKey = (facility: string, name: string) => `${facility}${SEP}${name}`
export const procedureKey = (procedure: string, specialty: string) => `${norm(specialty)}${SEP}${norm(procedure)}`
export const hiddenKey = (procedure: string) => norm(procedure)
export const newId = () => crypto.randomUUID()

export const emptyPlanner = (): Planner => ({
  title: 'OR Planner',
  weekStartDay: 'Sunday',
  cases: {},
  cancelled: {},
  facilities: {},
  surgeons: {},
  growthSurgeons: {},
  hiddenProcedures: {},
  manualProcedures: {},
  surgeonAliases: {},
  procedureAliases: {},
  facilityAliases: {},
  extra: {},
})

export const blankCase = (date: string): Case => ({
  id: newId(),
  date,
  facility: '',
  time: '',
  surgeon: '',
  procedure: '',
  fastTracking: false,
  reconciled: false,
  growth: false,
  notes: '',
})

// ---------------------------------------------------------------------------
// The saved format. It is the same one the first version of OR Planner used,
// in this browser, in backup files and in the cloud, so both can read it.
// ---------------------------------------------------------------------------

type Json = Record<string, any>
const isObject = (value: unknown): value is Json => Boolean(value) && typeof value === 'object' && !Array.isArray(value)
const text = (value: unknown) => (typeof value === 'string' ? value : value == null ? '' : String(value))
const list = (value: unknown): any[] => (Array.isArray(value) ? value : [])

const KNOWN = new Set([
  'plannerTitle', 'weekTitle', 'weekStartDay', 'selectedDate', 'casesByDate', 'cancelledFuCases', 'facilities',
  'surgeonRosters', 'growthSurgeons', 'procedureExclusions', 'manualProcedureRosterItems', 'sfSurgeonAliases',
  'sfProcedureAliases', 'sfFacilityAliases', 'data',
])

const readCase = (raw: Json, date: string, id: string): Case => ({
  ...raw,
  id,
  date,
  facility: text(raw.facility),
  time: text(raw.time),
  surgeon: text(raw.surgeon),
  procedure: text(raw.procedure),
  fastTracking: Boolean(raw.fastTracking),
  reconciled: Boolean(raw.reconciled),
  growth: Boolean(raw.growth),
  notes: text(raw.notes),
})

export function fromSnapshot(input: unknown): Planner {
  const raw = isObject(input) ? input : {}
  const planner = emptyPlanner()
  planner.title = text(raw.plannerTitle || raw.weekTitle) || planner.title
  if (DAYS.includes(raw.weekStartDay)) planner.weekStartDay = raw.weekStartDay

  let casesByDate: Json = isObject(raw.casesByDate) ? raw.casesByDate : {}
  // The very first version saved one week, keyed by weekday name.
  if (!raw.casesByDate && isObject(raw.data)) {
    casesByDate = {}
    const week = weekOf(todayKey(), planner.weekStartDay)
    const first = DAYS.indexOf(planner.weekStartDay)
    week.forEach((key, i) => (casesByDate[key] = list(raw.data[DAYS[(first + i) % 7]])))
  }

  for (const [date, cases] of Object.entries(casesByDate).sort(([a], [b]) => a.localeCompare(b))) {
    if (!isKey(date)) continue
    list(cases).forEach((item, index) => {
      if (!isObject(item)) return
      // Same input must always give the same ids, or devices would disagree.
      let id = text(item.id) || `${date}-${index}`
      while (planner.cases[id]) id += '~'
      planner.cases[id] = readCase(item, date, id)
    })
  }

  list(raw.cancelledFuCases).forEach((item, index) => {
    if (!isObject(item)) return
    const key = text(item.cancelledFuId) || `cancelled-${text(item.id) || index}`
    const date = text(item.originalDateKey || item.date)
    planner.cancelled[key] = {
      ...readCase(item, date, text(item.id) || key),
      cancelledFuId: key,
      originalDateKey: date,
      movedAt: text(item.movedAt),
    } as CancelledCase
  })

  const rosters: Json = isObject(raw.surgeonRosters) ? raw.surgeonRosters : {}
  for (const name of [...list(raw.facilities), ...Object.keys(rosters)]) if (text(name)) planner.facilities[text(name)] = true
  for (const [facility, roster] of Object.entries(rosters)) {
    for (const entry of list(roster)) {
      const surgeon: Surgeon = typeof entry === 'string'
        ? { facility, name: entry, subspecialty: '' }
        : { facility, name: text(entry?.name), subspecialty: text(entry?.subspecialty) }
      if (surgeon.name) planner.surgeons[surgeonKey(facility, surgeon.name)] = surgeon
    }
  }

  for (const name of list(raw.growthSurgeons)) if (text(name)) planner.growthSurgeons[text(name)] = true
  for (const item of list(raw.procedureExclusions)) {
    const name = text(isObject(item) ? item.procedure : item)
    if (name) planner.hiddenProcedures[hiddenKey(name)] = true
  }
  for (const item of list(raw.manualProcedureRosterItems)) {
    const entry: ManualProcedure = { procedure: text(item?.procedure).trim(), specialty: text(item?.specialty) || 'Unassigned' }
    if (entry.procedure) planner.manualProcedures[procedureKey(entry.procedure, entry.specialty)] = entry
  }
  if (isObject(raw.sfSurgeonAliases)) {
    for (const [facility, names] of Object.entries(raw.sfSurgeonAliases)) {
      if (!isObject(names)) continue
      for (const [source, name] of Object.entries(names)) if (text(name)) planner.surgeonAliases[`${facility}${SEP}${source}`] = text(name)
    }
  }
  for (const [field, target] of [['sfProcedureAliases', planner.procedureAliases], ['sfFacilityAliases', planner.facilityAliases]] as const) {
    if (isObject(raw[field])) for (const [source, name] of Object.entries(raw[field])) if (text(name)) target[source] = text(name)
  }
  for (const [key, value] of Object.entries(raw)) if (!KNOWN.has(key)) planner.extra[key] = value
  return planner
}

const sorted = (record: Record<string, unknown>) => Object.keys(record).sort((a, b) => a.localeCompare(b))

export function toSnapshot(planner: Planner): Json {
  const casesByDate: Record<string, Case[]> = {}
  for (const item of Object.values(planner.cases)) (casesByDate[item.date] ??= []).push(item)
  for (const cases of Object.values(casesByDate)) cases.sort(byTime)

  const surgeonRosters: Record<string, { name: string; subspecialty: string }[]> = {}
  for (const facility of sorted(planner.facilities)) surgeonRosters[facility] = []
  for (const key of sorted(planner.surgeons)) {
    const { facility, name, subspecialty } = planner.surgeons[key]
    ;(surgeonRosters[facility] ??= []).push({ name, subspecialty })
  }
  const sfSurgeonAliases: Record<string, Record<string, string>> = {}
  for (const key of sorted(planner.surgeonAliases)) {
    const [facility, source] = key.split(SEP)
    ;(sfSurgeonAliases[facility] ??= {})[source] = planner.surgeonAliases[key]
  }

  return {
    ...planner.extra,
    plannerTitle: planner.title,
    weekStartDay: planner.weekStartDay,
    casesByDate,
    cancelledFuCases: Object.values(planner.cancelled).sort((a, b) => b.movedAt.localeCompare(a.movedAt) || a.cancelledFuId.localeCompare(b.cancelledFuId)),
    facilities: sorted(planner.facilities),
    surgeonRosters,
    growthSurgeons: sorted(planner.growthSurgeons),
    procedureExclusions: sorted(planner.hiddenProcedures),
    manualProcedureRosterItems: sorted(planner.manualProcedures).map((key) => planner.manualProcedures[key]),
    sfSurgeonAliases,
    sfProcedureAliases: planner.procedureAliases,
    sfFacilityAliases: planner.facilityAliases,
  }
}

/** JSON with keys in a fixed order, so equal data always gives equal text. */
export const stable = (value: unknown): string => {
  if (Array.isArray(value)) return `[${value.map((item) => (item === undefined ? 'null' : stable(item))).join(',')}]`
  if (isObject(value)) {
    return `{${Object.keys(value).filter((key) => value[key] !== undefined).sort().map((key) => `${JSON.stringify(key)}:${stable(value[key])}`).join(',')}}`
  }
  return JSON.stringify(value) ?? 'null'
}

export const samePlanner = (a: Planner, b: Planner) => a === b || stable(a) === stable(b)

/** True when a file looks like an OR Planner backup. */
export const isSnapshot = (value: unknown) =>
  isObject(value) && (isObject(value.casesByDate) || isObject(value.data) || isObject(value.surgeonRosters))

// ---------------------------------------------------------------------------
// Reading
// ---------------------------------------------------------------------------

export const facilityNames = (planner: Planner) => sorted(planner.facilities)

export const casesOn = (planner: Planner, date: string, facility = '') =>
  Object.values(planner.cases).filter((c) => c.date === date && (!facility || c.facility === facility)).sort(byTime)

export const surgeonsAt = (planner: Planner, facility: string) =>
  Object.values(planner.surgeons).filter((s) => !facility || s.facility === facility).sort((a, b) => a.name.localeCompare(b.name))

export const specialtyOf = (planner: Planner, facility: string, name: string) =>
  planner.surgeons[surgeonKey(facility, name)]?.subspecialty ||
  Object.values(planner.surgeons).find((s) => s.name === name && s.subspecialty)?.subspecialty || ''

const isGeneralSurgery = (specialty: string) => /^general surg(eon|ery)$/i.test(specialty.trim())

/** New cases for these surgeons start out marked as growth. */
export const isGrowthSurgeon = (planner: Planner, name: string) =>
  Boolean(name) && (Boolean(planner.growthSurgeons[name]) ||
    Object.values(planner.surgeons).some((s) => s.name === name && isGeneralSurgery(s.subspecialty)))

export interface ProcedureEntry { procedure: string; specialty: string; count: number; lastUsed: string }

export function procedureRoster(planner: Planner): ProcedureEntry[] {
  const entries = new Map<string, ProcedureEntry>()
  const add = (procedure: string, specialty: string, used: string) => {
    const name = procedure.trim()
    if (name.length < 2 || planner.hiddenProcedures[hiddenKey(name)]) return
    const key = procedureKey(name, specialty)
    const entry = entries.get(key) ?? { procedure: name, specialty, count: 0, lastUsed: '' }
    if (used) {
      entry.count += 1
      if (used > entry.lastUsed) entry.lastUsed = used
    }
    entries.set(key, entry)
  }
  const specialties = new Map<string, string>()
  for (const c of Object.values(planner.cases)) {
    const key = surgeonKey(c.facility, c.surgeon)
    if (!specialties.has(key)) specialties.set(key, specialtyOf(planner, c.facility, c.surgeon) || 'Unassigned')
    add(c.procedure, specialties.get(key)!, c.date)
  }
  for (const item of Object.values(planner.manualProcedures)) add(item.procedure, item.specialty, '')
  return [...entries.values()].sort((a, b) => b.count - a.count || a.procedure.localeCompare(b.procedure))
}

/** Best guesses for a surgeon: what they do most, then what their specialty does. */
export function procedureSuggestions(planner: Planner, facility: string, surgeon: string): string[] {
  const own = new Map<string, number>()
  for (const c of Object.values(planner.cases)) {
    if (c.surgeon === surgeon && c.procedure && !planner.hiddenProcedures[hiddenKey(c.procedure)]) own.set(c.procedure, (own.get(c.procedure) ?? 0) + 1)
  }
  const specialty = specialtyOf(planner, facility, surgeon)
  const roster = procedureRoster(planner)
  return [...new Set([
    ...[...own].sort((a, b) => b[1] - a[1]).map(([name]) => name),
    ...roster.filter((p) => specialty && norm(p.specialty) === norm(specialty)).map((p) => p.procedure),
    ...roster.map((p) => p.procedure),
  ])]
}

// ---------------------------------------------------------------------------
// Changing. Each function returns a new planner.
// ---------------------------------------------------------------------------

export const without = <T>(record: Record<string, T>, ...keys: string[]) => {
  const next = { ...record }
  for (const key of keys) delete next[key]
  return next
}

export const putCases = (planner: Planner, cases: Case[]): Planner => ({
  ...planner,
  cases: { ...planner.cases, ...Object.fromEntries(cases.map((c) => [c.id, c])) },
})

export const patchCase = (planner: Planner, id: string, patch: Partial<Case>): Planner =>
  planner.cases[id] ? putCases(planner, [{ ...planner.cases[id], ...patch } as Case]) : planner

export const deleteCases = (planner: Planner, ids: string[]): Planner => ({ ...planner, cases: without(planner.cases, ...ids) })

export function cancelCases(planner: Planner, ids: string[], now = new Date().toISOString()): Planner {
  const cancelled = { ...planner.cancelled }
  for (const id of ids) {
    const item = planner.cases[id]
    if (!item) continue
    const key = `cancelled-fu-${id}`
    cancelled[key] = { ...item, cancelledFuId: key, originalDateKey: item.date, movedAt: now }
  }
  return { ...planner, cancelled, cases: without(planner.cases, ...ids) }
}

export function restoreCancelled(planner: Planner, key: string): Planner {
  const item = planner.cancelled[key]
  if (!item) return planner
  const { cancelledFuId: _id, originalDateKey, movedAt: _moved, cancelledFuSource: _source, ...rest } = item
  const restored = { ...rest, date: originalDateKey || item.date } as Case
  if (planner.cases[restored.id]) restored.id = newId()
  return { ...putCases(planner, [restored]), cancelled: without(planner.cancelled, key) }
}

export const addFacility = (planner: Planner, name: string): Planner => ({ ...planner, facilities: { ...planner.facilities, [name]: true } })

export const removeFacility = (planner: Planner, name: string): Planner => ({
  ...planner,
  facilities: without(planner.facilities, name),
  surgeons: Object.fromEntries(Object.entries(planner.surgeons).filter(([, s]) => s.facility !== name)),
})

const mapCases = (planner: Planner, change: (c: Case) => Case) =>
  Object.fromEntries(Object.entries(planner.cases).map(([id, c]) => [id, change(c)]))

export function renameFacility(planner: Planner, from: string, to: string): Planner {
  const surgeons = Object.fromEntries(Object.values(planner.surgeons).map((s) => {
    const next = s.facility === from ? { ...s, facility: to } : s
    return [surgeonKey(next.facility, next.name), next]
  }))
  const aliases = Object.fromEntries(Object.entries(planner.facilityAliases).map(([k, v]) => [k, v === from ? to : v]))
  return {
    ...planner,
    facilities: { ...without(planner.facilities, from), [to]: true },
    surgeons,
    facilityAliases: aliases,
    cases: mapCases(planner, (c) => (c.facility === from ? { ...c, facility: to } : c)),
  }
}

export const putSurgeon = (planner: Planner, surgeon: Surgeon): Planner => ({
  ...planner,
  facilities: { ...planner.facilities, [surgeon.facility]: true },
  surgeons: { ...planner.surgeons, [surgeonKey(surgeon.facility, surgeon.name)]: surgeon },
})

export function editSurgeon(planner: Planner, before: Surgeon, after: Surgeon): Planner {
  const next = putSurgeon({ ...planner, surgeons: without(planner.surgeons, surgeonKey(before.facility, before.name)) }, after)
  if (before.name === after.name) return next
  const stillUsed = Object.values(next.surgeons).some((s) => s.name === before.name)
  if (planner.growthSurgeons[before.name]) {
    next.growthSurgeons = { ...(stillUsed ? planner.growthSurgeons : without(planner.growthSurgeons, before.name)), [after.name]: true }
  }
  next.surgeonAliases = Object.fromEntries(Object.entries(planner.surgeonAliases).map(([k, v]) => [k, v === before.name ? after.name : v]))
  next.cases = mapCases(planner, (c) => (c.facility === before.facility && c.surgeon === before.name ? { ...c, surgeon: after.name } : c))
  return next
}

export const removeSurgeon = (planner: Planner, surgeon: Surgeon): Planner => ({
  ...planner,
  surgeons: without(planner.surgeons, surgeonKey(surgeon.facility, surgeon.name)),
})

export const setGrowthSurgeon = (planner: Planner, name: string, on: boolean): Planner => ({
  ...planner,
  growthSurgeons: on ? { ...planner.growthSurgeons, [name]: true } : without(planner.growthSurgeons, name),
})

export function renameProcedure(planner: Planner, entry: { procedure: string; specialty: string }, to: string): Planner {
  const matches = (c: Case) => norm(c.procedure) === norm(entry.procedure) &&
    norm(specialtyOf(planner, c.facility, c.surgeon) || 'Unassigned') === norm(entry.specialty)
  const manual = { ...planner.manualProcedures }
  const oldKey = procedureKey(entry.procedure, entry.specialty)
  if (manual[oldKey]) {
    delete manual[oldKey]
    manual[procedureKey(to, entry.specialty)] = { procedure: to, specialty: entry.specialty }
  }
  return {
    ...planner,
    manualProcedures: manual,
    hiddenProcedures: without(planner.hiddenProcedures, hiddenKey(to)),
    procedureAliases: Object.fromEntries(Object.entries(planner.procedureAliases).map(([k, v]) => [k, norm(v) === norm(entry.procedure) ? to : v])),
    cases: mapCases(planner, (c) => (matches(c) ? { ...c, procedure: to } : c)),
  }
}

export const hideProcedure = (planner: Planner, procedure: string): Planner => ({
  ...planner,
  hiddenProcedures: { ...planner.hiddenProcedures, [hiddenKey(procedure)]: true },
})

export const addProcedure = (planner: Planner, entry: ManualProcedure): Planner => ({
  ...planner,
  manualProcedures: { ...planner.manualProcedures, [procedureKey(entry.procedure, entry.specialty)]: entry },
  hiddenProcedures: without(planner.hiddenProcedures, hiddenKey(entry.procedure)),
})

/** Fast-tracked cases from before today that Salesforce has not confirmed. */
export const overdue = (planner: Planner, today = todayKey()) =>
  Object.values(planner.cases).filter((c) => c.fastTracking && !c.reconciled && c.date < today)
    .sort((a, b) => b.date.localeCompare(a.date) || byTime(a, b))

export const copyToNextWeek = (c: Case): Case => ({ ...blankCase(addDays(c.date, 7)), facility: c.facility, surgeon: c.surgeon, procedure: c.procedure, time: c.time, growth: c.growth })

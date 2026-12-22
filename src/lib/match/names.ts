import { SEP, surgeonsAt } from '../planner'
import type { Planner } from '../types'

/** Lookup key for remembered names. Matches the one the first version of the app saved. */
export const aliasKey = (value: string) =>
  value.toLowerCase().replace(/[_-]+/g, ' ').replace(/[^a-z0-9\s/]/g, '').replace(/\s+/g, ' ').trim()

export const words = (value: string) =>
  value.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().replace(/['’.]/g, '').replace(/[^a-z0-9]+/g, ' ').trim().split(' ').filter(Boolean)

export const editDistance = (a: string, b: string) => {
  let row = Array.from({ length: b.length + 1 }, (_, i) => i)
  for (let i = 1; i <= a.length; i++) {
    const next = [i]
    for (let j = 1; j <= b.length; j++) next[j] = Math.min(next[j - 1] + 1, row[j] + 1, row[j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1))
    row = next
  }
  return row[b.length]
}

// ---------------------------------------------------------------------------
// Surgeons
// ---------------------------------------------------------------------------

const TITLES = new Set(['dr', 'doctor', 'md', 'do', 'facs', 'phd', 'mbbs', 'jr', 'sr', 'ii', 'iii'])
const NICKNAMES: Record<string, string> = {
  mike: 'michael', bill: 'william', will: 'william', bob: 'robert', rob: 'robert', jim: 'james', tony: 'anthony',
  dick: 'richard', rick: 'richard', jack: 'john', ted: 'edward', peggy: 'margaret', liz: 'elizabeth', beth: 'elizabeth',
  kate: 'katherine', kathy: 'katherine', jenny: 'jennifer', steve: 'steven', andy: 'andrew', drew: 'andrew', alex: 'alexander',
}

const nameParts = (value: string) => {
  // "Smith, John A." is the same person as "John A. Smith".
  const comma = value.replace(/,\s*(m\.?d\.?|d\.?o\.?|jr\.?|sr\.?|ii|iii|facs|phd)\b.*$/i, '').split(',')
  const ordered = comma.length === 2 ? `${comma[1]} ${comma[0]}` : value
  const clean = words(ordered)
  const kept = clean.filter((word) => !TITLES.has(word))
  return kept.length ? kept : clean
}

/**
 * How surely two spellings are one surgeon.
 * 0.9 and up: the same person. 0.6 to 0.89: maybe, worth asking. Below: different.
 */
export function surgeonScore(left: string, right: string): number {
  const a = nameParts(left)
  const b = nameParts(right)
  if (!a.length || !b.length) return 0
  if (a.join(' ') === b.join(' ')) return 1

  const [lastA, lastB] = [a[a.length - 1], b[b.length - 1]]
  const [firstA, firstB] = [a.length > 1 ? a[0] : '', b.length > 1 ? b[0] : '']
  const full = (first: string) => NICKNAMES[first] ?? first
  const sameFirst = Boolean(firstA && firstB) && full(firstA) === full(firstB)
  const longer = Math.max(firstA.length, firstB.length)
  const shorter = Math.min(firstA.length, firstB.length)

  if (lastA === lastB) {
    if (sameFirst) return 0.97
    if (!firstA || !firstB) return 0.92
    // Goes by a middle name: "Lloyd Kemp" and "William Lloyd Kemp".
    const [few, many] = a.length < b.length ? [a, b] : [b, a]
    if (few.length < many.length && few.every((word) => word.length > 1 && many.includes(word))) return 0.9
    if (firstA[0] !== firstB[0]) return 0.2
    if (shorter === 1) return 0.93
    // "Chris" and "Christopher"
    if (shorter >= 3 && (firstA.startsWith(firstB) || firstB.startsWith(firstA))) return 0.9
    if (longer >= 4 && editDistance(firstA, firstB) === 1) return 0.75
    // "John Smith" and "James Smith" are two people.
    return 0.3
  }
  if (sameFirst) {
    if (Math.min(lastA.length, lastB.length) >= 4 && editDistance(lastA, lastB) <= 1) return 0.8
    // "Maria Garcia Lopez" and "Maria Garcia"
    if (a.slice(1).some((word) => word.length > 2 && b.slice(1).includes(word))) return 0.8
  }
  if (lastA.length >= 5 && lastB.length >= 5 && editDistance(lastA, lastB) === 1 && (!firstA || !firstB || firstA[0] === firstB[0])) return 0.65
  return 0
}

export interface NameMatch {
  /** The planner's spelling, or the text as given when nothing matched. */
  name: string
  how: 'same' | 'remembered' | 'matched' | 'unsure' | 'new' | 'missing'
  /** Planner names it could be, when unsure. */
  options: string[]
}

export function matchSurgeon(planner: Planner, facility: string, source: string): NameMatch {
  const text = source.trim()
  if (!text) return { name: '', how: 'missing', options: [] }
  const roster = surgeonsAt(planner, facility)
  const names = [...new Set(roster.map((s) => s.name))]

  const remembered = facility
    ? planner.surgeonAliases[`${aliasKey(facility)}${SEP}${aliasKey(text)}`]
    : Object.entries(planner.surgeonAliases).find(([key]) => key.split(SEP)[1] === aliasKey(text))?.[1]
  if (remembered && names.includes(remembered)) return { name: remembered, how: 'remembered', options: [] }

  const ranked = names.map((name) => ({ name, score: surgeonScore(name, text) })).filter((c) => c.score >= 0.6).sort((a, b) => b.score - a.score)
  const sure = ranked.filter((c) => c.score >= 0.9)
  if (sure.length) {
    const top = sure.filter((c) => c.score === sure[0].score)
    // Two Smiths on the roster and Salesforce only says "Smith".
    if (top.length > 1 || (sure[0].score < 0.97 && sure.length > 1)) return { name: text, how: 'unsure', options: sure.map((c) => c.name) }
    return { name: sure[0].name, how: sure[0].name === text ? 'same' : 'matched', options: [] }
  }
  if (ranked.length) return { name: text, how: 'unsure', options: ranked.map((c) => c.name) }
  if (facility) {
    // First case at this hospital, but known from another one.
    const known = [...new Set(surgeonsAt(planner, '').map((s) => s.name))].filter((name) => surgeonScore(name, text) >= 0.9)
    if (known.length === 1) return { name: known[0], how: known[0] === text ? 'same' : 'matched', options: [] }
  }
  return { name: text, how: 'new', options: [] }
}

// ---------------------------------------------------------------------------
// Hospitals
// ---------------------------------------------------------------------------

const FACILITY_WORDS: Record<string, string> = { st: 'saint', mt: 'mount', ctr: 'center', centre: 'center', med: 'medical', hosp: 'hospital', reg: 'regional', univ: 'university' }
const FACILITY_FILLER = new Set(['hospital', 'medical', 'center', 'regional', 'the', 'of', 'and', 'at', 'inc', 'llc', 'health', 'healthcare', 'system', 'campus'])

const facilityWords = (value: string) => words(value).map((word) => FACILITY_WORDS[word] ?? word)

export function facilityScore(left: string, right: string): number {
  const a = facilityWords(left)
  const b = facilityWords(right)
  if (!a.length || !b.length) return 0
  if (a.join('') === b.join('')) return 1
  const coreA = a.filter((word) => !FACILITY_FILLER.has(word))
  const coreB = b.filter((word) => !FACILITY_FILLER.has(word))
  // "UCSD" for "University of California San Diego"
  const initials = (list: string[]) => list.map((word) => word[0]).join('')
  if ((a.length === 1 && a[0].length > 2 && (a[0] === initials(coreB) || a[0] === initials(b))) ||
      (b.length === 1 && b[0].length > 2 && (b[0] === initials(coreA) || b[0] === initials(a)))) return 0.9
  if (!coreA.length || !coreB.length) return 0
  if (coreA.join(' ') === coreB.join(' ')) return 0.98
  const shared = coreA.filter((word) => coreB.includes(word)).length
  const smaller = Math.min(coreA.length, coreB.length)
  if (shared === smaller) return 0.92
  return (shared / new Set([...coreA, ...coreB]).size) * 0.85
}

export function matchFacility(planner: Planner, source: string): NameMatch {
  const text = source.trim()
  if (!text) return { name: '', how: 'missing', options: [] }
  const names = Object.keys(planner.facilities)
  if (names.includes(text)) return { name: text, how: 'same', options: [] }
  const remembered = planner.facilityAliases[aliasKey(text)]
  if (remembered && names.includes(remembered)) return { name: remembered, how: 'remembered', options: [] }
  const ranked = names.map((name) => ({ name, score: facilityScore(name, text) })).filter((c) => c.score >= 0.5).sort((a, b) => b.score - a.score)
  if (ranked[0]?.score >= 0.9 && !(ranked[1]?.score >= ranked[0].score)) return { name: ranked[0].name, how: 'matched', options: [] }
  if (ranked.length) return { name: text, how: 'unsure', options: ranked.map((c) => c.name) }
  return { name: text, how: 'new', options: [] }
}

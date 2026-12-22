import { DAYS, addDays, daysBetween, fromKey, parseDate, todayKey } from './dates'
import { shortNames } from '../field/layout'
import { procedureScore } from './match/procedures'
import { blankCase, isGrowthSurgeon, procedureSuggestions } from './planner'
import { outlook, runQuery, spanName, tally, type Group } from './query'
import { tidyTime, toMinutes } from './time'
import type { Case, Planner } from './types'

const plain = (s: string) => ` ${s.toLowerCase().replace(/[^a-z0-9:/ ]+/g, ' ').replace(/\s+/g, ' ').trim()} `

/** "Whitfield cholecystectomy Thursday 9:15" as a case. Null when it reads like a question. */
export function readTypedCase(planner: Planner, input: string, shownDay: string, today = todayKey()): { item: Case; complete: boolean } | null {
  if (/\?|^\s*(how|who|what|which|when|where|why|did|do|does|is|are|was|were|show|list|compare|tell|can|should|will)\b/i.test(input)) return null
  let rest = plain(input)
  const take = (pattern: RegExp) => {
    const found = rest.match(pattern)
    if (found) rest = rest.replace(found[0], ' ')
    return found
  }
  // Cases can name a surgeon the setup list never got.
  const surgeons = [...new Map([...Object.values(planner.cases).map((c) => ({ name: c.surgeon, facility: c.facility })), ...Object.values(planner.surgeons)]
    .filter((s) => s.name).map((s) => [`${s.facility}|${s.name}`, s])).values()]
  const last = shortNames(surgeons.map((s) => s.name))
  const named = surgeons.filter((s) => rest.includes(plain(s.name)) || rest.includes(plain((last.get(s.name) ?? s.name).replace(/^.\. /, ''))))
  const full = named.filter((s) => rest.includes(plain(s.name)))
  const people = [...new Set((full.length ? full : named).map((s) => s.name))]
  if (!people.length) return null
  const surgeon = people.length === 1 ? people[0] : ''
  for (const s of named) for (const part of plain(s.name).trim().split(' ')) take(new RegExp(` ${part} `))

  const fast = Boolean(take(/ (fast ?track(ed)?|ft) /))
  let date = ''
  if (take(/ today /)) date = today
  else if (take(/ (tomorrow|tmrw|tmr) /)) date = addDays(today, 1)
  else {
    const written = take(/ (\d{1,2}\/\d{1,2}(?:\/\d{2,4})?) /) ?? take(/ ((?:jan|feb|mar|apr|may|jun|jul|aug|sep|oct|nov|dec)[a-z]* \d{1,2}) /)
    if (written) date = parseDate(written[1], today)
    else {
      const day = take(/ (?:next )?(sun|mon|tues?|wed(?:nes)?|thu(?:rs?)?|fri|sat(?:ur)?)(?:day)? /)
      if (day) {
        const wanted = DAYS.findIndex((d) => d.toLowerCase().startsWith(day[1].slice(0, 3)))
        const now = fromKey(today).getDay()
        // "Next Thursday" is the one in the week that starts on the coming Monday.
        date = addDays(today, /next/.test(day[0]) ? 7 - ((now + 6) % 7) + ((wanted + 6) % 7) : (wanted - now + 7) % 7)
      }
    }
  }
  const clock = take(/ (?:at )?(\d{1,2}:\d{2} ?(?:am?|pm?)?|\d{1,2} ?(?:am|pm)|\d{3,4}) /)
  const time = clock && toMinutes(clock[1]) !== null ? tidyTime(clock[1]) : ''

  const hospitals = Object.keys(planner.facilities).filter((name) => plain(name).trim().split(' ').some((word) => word.length > 3 && !/^(hospital|medical|center|regional|health|general|memorial|saint)$/.test(word) && rest.includes(` ${word} `)))
  const works = [...new Set(surgeons.filter((s) => s.name === surgeon).map((s) => s.facility))]
  const facility = hospitals.length === 1 ? hospitals[0] : works.length === 1 ? works[0] : ''
  if (hospitals.length === 1) for (const word of plain(hospitals[0]).trim().split(' ')) take(new RegExp(` ${word} `))

  const asked = rest.replace(/ (at|on|for|with|dr|a|an|the|add|case|next) (?=.*)/g, ' ').replace(/\s+/g, ' ').trim()
  const options = procedureSuggestions(planner, facility, surgeon)
  const scored = asked ? options.map((name) => ({ name, score: plain(name).includes(` ${asked}`) ? 1.5 : procedureScore(name, asked) })).sort((a, b) => b.score - a.score) : []
  const known = scored[0]?.score >= .6 ? scored[0].name : ''
  const procedure = known || (asked ? asked[0].toUpperCase() + asked.slice(1) : '')
  if (!date && !time && !known) return null
  return {
    item: { ...blankCase(date || (shownDay >= today ? shownDay : today)), surgeon, facility, procedure, time, fastTracking: fast, growth: surgeon ? isGrowthSurgeon(planner, surgeon) : false },
    // Anything guessed goes to the form instead of straight into the planner.
    complete: Boolean(surgeon && facility && date && known && daysBetween(today, date) >= 0),
  }
}

export interface QuickAnswer { headline: string; detail: string; label: string; cases: Case[]; by?: Group; ahead?: boolean }
export interface QuickQuestion { id: string; question: string; run: (planner: Planner, today?: string) => QuickAnswer }

const people = (n: number) => (n === 1 ? '1 case' : `${n} cases`)
/** Answered from the counts in the app: no wait, no signal needed, and nothing sent to the AI. */
export const QUICK: QuickQuestion[] = [
  {
    id: 'adds', question: 'Who adds on the most?',
    run: (planner, today = todayKey()) => {
      const { cases, result } = runQuery(planner, { status: 'add_on', group_by: ['surgeon'] }, today)
      const [a, b] = (result.groups ?? []) as { surgeon: string; cases: number }[]
      if (!a) return { headline: 'No add ons yet.', detail: 'They show up when a Salesforce list has a case with no fast track behind it.', label: 'Add ons', cases: [] }
      const tied = b?.cases === a.cases
      return { headline: tied ? `${a.surgeon} and ${b.surgeon} are tied.` : `${a.surgeon} adds on the most.`, detail: `${a.cases} of the ${cases.length} add ons in your planner.${b && !tied ? ` ${b.surgeon} is next with ${b.cases}.` : ''}`, label: 'Add ons', cases, by: 'surgeon' }
    },
  },
  {
    id: 'ahead', question: 'What should I expect next week?',
    run: (planner, today = todayKey()) => {
      const o = outlook(planner, {}, 8, today)
      const next = o.ahead[1]
      const cases = Object.values(planner.cases).filter((c) => c.date >= next.start && c.date <= next.end)
      const span = o.weeks.length ? spanName(o.weeks[0].start, o.weeks.at(-1)!.end, today) : ''
      const basis = !o.weeks.length ? 'There are no full weeks to compare with yet. Read the Procedures lists to build them up.'
        : `A usual week adds about ${Math.round(o.averageAddOns)}, going by ${o.weeks.length === 1 ? 'the 1 full week' : `the ${o.weeks.length} full weeks`} from ${span}.${o.outOfDate ? ' That is a while ago, so read newer lists for a better number.' : ''}`
      return {
        headline: next.expectedTotal !== null ? `About ${next.expectedTotal} cases next week.` : next.fastTracked ? `${people(next.fastTracked)} fast tracked for next week.` : 'Nothing is fast tracked for next week yet.',
        detail: `${next.expectedTotal !== null ? `${next.fastTracked} fast tracked so far. ` : ''}${basis}`, label: 'Next week', cases, ahead: true,
      }
    },
  },
  {
    id: 'days', question: 'Which days are busiest?',
    run: (planner, today = todayKey()) => {
      const { cases, result } = runQuery(planner, { status: 'reconciled', group_by: ['weekday'] }, today)
      const [a, b] = (result.groups ?? []) as { weekday: string; cases: number }[]
      if (!a) return { headline: 'No finished cases yet.', detail: 'Read a Salesforce list first.', label: 'Reconciled', cases: [] }
      return { headline: b?.cases === a.cases ? `${a.weekday} and ${b.weekday} are tied.` : `${a.weekday} is your busiest day.`, detail: `${a.cases} of ${cases.length} finished cases landed on a ${a.weekday}.`, label: 'Reconciled', cases, by: 'weekday' }
    },
  },
  {
    id: 'growth', question: 'How much of it is growth?',
    run: (planner, today = todayKey()) => {
      const all = tally(Object.values(planner.cases), today)
      const { cases } = runQuery(planner, { growth: 'yes' }, today)
      return { headline: all.cases ? `${Math.round((100 * cases.length) / all.cases)}% is growth.` : 'No cases yet.', detail: `${cases.length} of ${people(all.cases)} are general surgery or surgeons you marked as growth.`, label: 'Growth', cases, by: 'surgeon' }
    },
  },
]

import { GROUPS, STATUSES, describePlanner, describeQuery, outlook, runQuery, spanName, type Group, type Query, type Status } from './query'
import { todayKey } from './dates'
import type { Case, Planner } from './types'

/** One count behind an answer, so the person can open it and check. */
export interface Lookup { label: string; cases: Case[]; by?: Group; ahead?: boolean }
export interface Call { call_id: string; name: string; arguments: string }
export type Item = Record<string, unknown>
export interface Reply { text: string; calls: Call[]; items: Item[] }
export interface Answer { text: string; lookups: Lookup[] }

const list = (value: unknown) => (Array.isArray(value) ? value.filter((v): v is string => typeof v === 'string').slice(0, 20) : [])

/** Runs what the AI asked for. The AI's request is checked like any other input. */
export function runCall(planner: Planner, call: Call, today = todayKey()): { output: string; lookup: Lookup | null } {
  let args: any
  try { args = JSON.parse(call.arguments) } catch { return { output: '{"error":"The request was not valid JSON."}', lookup: null } }
  if (call.name === 'look_ahead') {
    const where = { hospital: typeof args?.hospital === 'string' ? args.hospital : null, surgeon: typeof args?.surgeon === 'string' ? args.surgeon : null }
    // An unknown name would look like a surgeon with nothing coming.
    const check = runQuery(planner, { hospitals: list([where.hospital]), surgeons: list([where.surgeon]) }, today)
    if (check.result.error) return { output: JSON.stringify(check.result), lookup: null }
    const o = outlook(planner, where, 8, today)
    const used = o.weeks.length ? check.cases.filter((c) => o.weeks.some((w) => c.date >= w.start && c.date <= w.end)) : []
    return {
      output: JSON.stringify({
        based_on_weeks: o.weeks.map((w) => ({ from: w.start, to: w.end, fast_tracked: w.fastTracked, add_ons: w.addOns })), out_of_date: o.outOfDate,
        usual_week: { fast_tracked: o.averageFastTracked, add_ons: o.averageAddOns, total: Math.round(10 * (o.averageFastTracked + o.averageAddOns)) / 10, fewest_add_ons: o.lowAddOns, most_add_ons: o.highAddOns },
        add_ons_per_10_fast_tracks: o.addOnsPerTenFastTracks, percent_of_fast_tracks_that_happen: o.percentFastTracksDone,
        coming_weeks: o.ahead.map((w) => ({ from: w.start, to: w.end, fast_tracked_so_far: w.fastTracked, add_ons_so_far: w.addOns, expected_total: w.expectedTotal ?? 'unknown until cases are fast tracked' })),
      }),
      lookup: { label: ['Usual week', where.surgeon, where.hospital, o.weeks.length ? spanName(o.weeks[0].start, o.weeks.at(-1)!.end, today) : 'no full weeks yet'].filter(Boolean).join(', '), cases: used, ahead: true },
    }
  }
  if (call.name !== 'count_cases') return { output: '{"error":"There is no such tool."}', lookup: null }
  const query: Query = {
    source: args?.source === 'cancelled_follow_up' ? 'cancelled_follow_up' : 'cases',
    from: typeof args?.from === 'string' ? args.from : null, to: typeof args?.to === 'string' ? args.to : null,
    hospitals: list(args?.hospitals), surgeons: list(args?.surgeons), procedures: list(args?.procedures), weekdays: list(args?.weekdays),
    status: STATUSES.includes(args?.status) ? args.status as Status : 'any', growth: ['yes', 'no'].includes(args?.growth) ? args.growth : 'any',
    group_by: list(args?.group_by).filter((g): g is Group => GROUPS.includes(g as Group)), list_cases: args?.list_cases === true,
  }
  const { cases, result } = runQuery(planner, query, today)
  return { output: JSON.stringify(result), lookup: result.error ? null : { label: describeQuery(query), cases, by: query.group_by?.[0] } }
}

const ROUNDS = 6

/** Asks, runs the counts the AI wants, and hands them back until it answers. */
export async function askPlanner(planner: Planner, before: { question: string; answer: string }[], question: string, send: (body: { items: Item[]; about: unknown; last: boolean }) => Promise<Reply>, today = todayKey()): Promise<Answer> {
  const about = describePlanner(planner, today)
  // Earlier answers keep "and in June?" working. Their counts are not resent.
  const items: Item[] = [...before.slice(-6).flatMap((t) => [{ role: 'user', content: t.question }, { role: 'assistant', content: t.answer }]), { role: 'user', content: question }]
  const lookups: Lookup[] = []
  for (let round = 1; round <= ROUNDS; round++) {
    const reply = await send({ items, about, last: round === ROUNDS })
    if (!reply.calls.length) return { text: reply.text, lookups }
    items.push(...reply.items)
    for (const call of reply.calls) {
      const { output, lookup } = runCall(planner, call, today)
      items.push({ type: 'function_call_output', call_id: call.call_id, output })
      if (lookup && !lookups.some((l) => l.label === lookup.label)) lookups.push(lookup)
    }
  }
  throw new Error('That took too many steps. Ask about a smaller part.')
}

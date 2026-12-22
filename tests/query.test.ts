import { describe, expect, it } from 'vitest'
import { coverage, describePlanner, describeQuery, outlook, runQuery, tally } from '../src/lib/query'
import type { Case } from '../src/lib/types'
import { LAKE, NORTH, kase, planner } from './helpers'

const addOn = (over: Partial<Case> = {}) => kase({ fastTracking: false, reconciled: true, growth: false, salesforceImportedAt: 'x', salesforceStatus: 'Completed', ...over })
const done = (over: Partial<Case> = {}) => kase({ reconciled: true, salesforceImportedAt: 'x', salesforceStatus: 'Completed', ...over })
const TODAY = '2026-03-20' // a Friday
const p = planner(
  done({ date: '2026-02-03' }), done({ date: '2026-02-04', procedure: 'Cholecystectomy' }), addOn({ date: '2026-02-04' }),
  addOn({ date: '2026-02-10', surgeon: 'Omar Castellano' }), addOn({ date: '2026-02-11', surgeon: 'Omar Castellano' }), addOn({ date: '2026-02-12', facility: LAKE, surgeon: 'Theo Lindqvist', procedure: 'Prostatectomy' }),
  kase({ date: '2026-03-10' }), kase({ date: '2026-03-24' }), kase({ date: '2026-03-25', fastTracking: false }),
)
const ask = (q: Parameters<typeof runQuery>[1]) => runQuery(p, q, TODAY).result as any

describe('counting', () => {
  it('splits every case into fast tracked, add on or neither', () => {
    const t = tally(Object.values(p.cases), TODAY)
    expect(t).toEqual({ cases: 9, fastTracked: 4, addOns: 4, other: 1, reconciled: 6, waiting: 1, growth: 5 })
    expect(t.fastTracked + t.addOns + t.other).toBe(t.cases)
  })
  it('filters by date, name, part of a procedure, weekday and status', () => {
    expect(ask({ from: '2026-02-01', to: '2026-02-28' }).totals.cases).toBe(6)
    expect(ask({ surgeons: ['castellano'] }).totals).toMatchObject({ cases: 2, addOns: 2 })
    expect(ask({ procedures: ['hernia'], status: 'fast_tracked' }).totals.cases).toBe(3)
    expect(ask({ weekdays: ['Wednesday'] }).totals.cases).toBe(4)
    expect(ask({ status: 'waiting' }).totals.cases).toBe(1)
    expect(ask({ status: 'planned' }).totals.cases).toBe(1)
    expect(ask({ growth: 'yes', from: '2026-03-01' }).totals.cases).toBe(3)
  })
  it('groups in date order, or biggest first', () => {
    expect(ask({ group_by: ['month'] }).groups).toMatchObject([{ month: '2026-02', cases: 6, fastTracked: 2, addOns: 4 }, { month: '2026-03', cases: 3 }])
    expect(ask({ group_by: ['surgeon'] }).groups[0]).toMatchObject({ surgeon: 'Dana Whitfield', cases: 6 })
    expect(ask({ group_by: ['hospital', 'week'], status: 'add_on' }).groups).toHaveLength(3)
  })
  it('says a name is unknown instead of answering zero', () => {
    expect(ask({ surgeons: ['Nobody'] })).toEqual({ error: 'No surgeon in these cases matches "Nobody".' })
    expect(ask({ from: 'June' }).error).toContain('June')
  })
  it('matches names from their start, so Lee is not found in Ashlee', () => {
    const q = planner(kase({ surgeon: 'Ashlee Ford' }), kase({ surgeon: 'Dr. Amy Lee' }))
    expect((runQuery(q, { surgeons: ['Lee'] }, TODAY).result as any).totals.cases).toBe(1)
  })
  it('never hands over notes', () => {
    const q = planner(kase({ notes: 'private' }))
    expect(JSON.stringify(runQuery(q, { list_cases: true }, TODAY).result)).not.toContain('private')
  })
  it('describes what was counted', () => {
    expect(describeQuery({ status: 'add_on', hospitals: [NORTH], from: '2026-02-01', to: '2026-02-28' })).toBe(`Add ons, ${NORTH}, Feb 1, 2026 to Feb 28, 2026`)
  })
})

describe('looking ahead', () => {
  // Good weeks in February, then a stretch nobody imported.
  const week = (start: string, fast: number, added: number, over: Partial<Case> = {}) => [
    ...Array.from({ length: fast }, () => done({ date: start, salesforceImportedAt: '2026-03-02T10:00:00Z', ...over })),
    ...Array.from({ length: added }, () => addOn({ date: start, salesforceImportedAt: '2026-03-02T10:00:00Z', ...over })),
  ]
  const cases = [
    kase({ date: '2026-01-20', reconciled: true }), kase({ date: '2026-01-21', reconciled: true, fastTracking: false }), // by hand
    ...week('2026-01-26', 4, 2), ...week('2026-02-02', 6, 4), ...week('2026-02-09', 0, 5),
    kase({ date: '2026-02-03' }), kase({ date: '2026-02-03' }), // never happened
    ...week('2026-03-02', 2, 1), // imported on the Monday, so the week is cut short
    kase({ date: '2026-03-24' }), kase({ date: '2026-03-25' }), kase({ date: '2026-03-26' }), kase({ date: '2026-03-27' }), kase({ date: '2026-03-27' }), kase({ date: '2026-03-27' }),
  ]
  const o = outlook(planner(...cases), {}, 8, TODAY)

  it('knows which weeks it can trust, and why not the others', () => {
    expect(coverage(planner(...cases), TODAY).map((s) => [s.from, s.to, s.status])).toEqual([
      ['2026-01-18', '2026-01-24', 'by_hand'], ['2026-01-25', '2026-02-07', 'good'], ['2026-02-08', '2026-02-14', 'no_fast_tracks'],
      ['2026-02-15', '2026-02-28', 'none'], ['2026-03-01', '2026-03-07', 'partial'], ['2026-03-08', '2026-03-14', 'none'],
    ])
    expect(coverage(planner(kase({ date: '2026-03-03' })), TODAY)[0].status).toBe('open')
    expect(coverage(planner(), TODAY)).toEqual([])
  })
  it('averages only those weeks', () => {
    expect(o.weeks).toMatchObject([{ start: '2026-01-25', fastTracked: 4, addOns: 2 }, { start: '2026-02-01', fastTracked: 8, addOns: 4 }])
    expect(o).toMatchObject({ averageFastTracked: 6, averageAddOns: 3, lowAddOns: 2, highAddOns: 4, addOnsPerTenFastTracks: 5, percentFastTracksDone: 83, outOfDate: true })
  })
  it('expects the usual share of fast tracks, plus the usual add ons', () => {
    expect(o.ahead).toMatchObject([{ start: '2026-03-15', fastTracked: 0, expectedTotal: null }, { start: '2026-03-22', fastTracked: 6, expectedTotal: 8 }, { expectedTotal: null }])
  })
  it('counts cancelled fast tracks as not done', () => {
    const withCancelled = planner(...cases)
    withCancelled.cancelled.x = { ...kase({ date: '2026-02-04' }), cancelledFuId: 'x', originalDateKey: '2026-02-04', movedAt: '' }
    expect(outlook(withCancelled, {}, 8, TODAY).percentFastTracksDone).toBe(77)
  })
  it('counts a quiet week for one hospital or surgeon as zero, not as missing', () => {
    const p2 = planner(...cases, ...week('2026-01-26', 0, 2, { facility: LAKE, surgeon: 'Theo Lindqvist' }))
    expect(outlook(p2, { surgeon: 'Lindqvist' }, 8, TODAY)).toMatchObject({ averageAddOns: 1, lowAddOns: 0, highAddOns: 2 })
    expect(outlook(p2, { hospital: LAKE }, 8, TODAY).weeks).toHaveLength(2)
  })
  it('leaves a week out for a hospital whose list was not imported', () => {
    const p2 = planner(...cases, kase({ date: '2026-02-02', facility: LAKE }))
    expect(outlook(p2, { hospital: LAKE }, 8, TODAY).weeks.map((w) => w.start)).toEqual(['2026-01-25'])
  })
  it('has nothing to say with no history', () => {
    expect(outlook(planner(kase()), {}, 8, TODAY)).toMatchObject({ weeks: [], averageAddOns: 0, addOnsPerTenFastTracks: null })
  })
  it('tells the AI about gaps in the dates it asked for', () => {
    const { result } = runQuery(planner(...cases), { from: '2026-02-01', to: '2026-02-28' }, TODAY) as any
    expect(result.weeks_without_full_data).toEqual([{ from: '2026-02-08', to: '2026-02-14', why: 'no fast tracks recorded' }, { from: '2026-02-15', to: '2026-02-28', why: 'no cases saved' }])
    expect(describePlanner(planner(...cases), TODAY).past_weeks[1]).toEqual({ from: '2026-01-25', to: '2026-02-07', data: 'complete' })
  })
})

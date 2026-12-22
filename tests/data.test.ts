import { describe, expect, it } from 'vitest'
import { parseDate, weekOf } from '../src/lib/dates'
import { merge3 } from '../src/lib/merge'
import { cancelCases, deleteCases, emptyPlanner, fromSnapshot, patchCase, putCases, restoreCancelled, samePlanner, toSnapshot } from '../src/lib/planner'
import { tidyTime } from '../src/lib/time'
import { kase, planner } from './helpers'

describe('dates and times', () => {
  it.each([['6/3/2026', '2026-06-03'], ['06/03/26', '2026-06-03'], ['Jun 3, 2026', '2026-06-03'], ['Wed, Jun 3', '2026-06-03'], ['2/30/2026', ''], ['soon', '']])('%s', (a, b) => expect(parseDate(a, '2026-06-10')).toBe(b))
  it('picks the nearest year when none is shown', () => {
    expect(parseDate('12/30', '2027-01-03')).toBe('2026-12-30')
    expect(parseDate('1/4', '2026-12-29')).toBe('2027-01-04')
  })
  it.each([['06:00 AM', '6:00 AM'], ['730', '7:30 AM'], ['1:15', '1:15 PM'], ['12:33 PM', '12:33 PM'], ['14:05', '2:05 PM'], ['TF', 'TF']])('%s', (a, b) => expect(tidyTime(a)).toBe(b))
  it('starts the week where asked, across daylight saving', () => {
    expect(weekOf('2026-03-11', 'Sunday')[0]).toBe('2026-03-08')
    expect(new Set(weekOf('2026-11-04', 'Monday')).size).toBe(7)
  })
})

describe('the saved format', () => {
  const old = {
    plannerTitle: 'Mine', weekStartDay: 'Monday', selectedDate: '2026-06-01', somethingNew: { keep: 1 },
    casesByDate: { '2026-06-03': [{ id: 'a', facility: 'North', time: '7:30 AM', surgeon: 'Dana Whitfield', procedure: 'Cholecystectomy', fastTracking: true, reconciled: false, growth: true, notes: 'x', salesforceStatus: 'OnSite' }, { facility: 'North', surgeon: 'No Id' }] },
    cancelledFuCases: [{ id: 'b', cancelledFuId: 'cancelled-fu-b', originalDateKey: '2026-05-01', surgeon: 'Dana Whitfield', movedAt: '2026-05-02T00:00:00Z' }],
    facilities: ['North'], surgeonRosters: { North: [{ name: 'Dana Whitfield', subspecialty: 'General Surgery' }], South: ['Plain Name'] },
    growthSurgeons: ['Dana Whitfield'], procedureExclusions: ['old thing'], manualProcedureRosterItems: [{ procedure: 'Sleeve', specialty: 'General Surgery' }],
    sfSurgeonAliases: { north: { 'whitfield d': 'Dana Whitfield' } }, sfProcedureAliases: { chole: 'Cholecystectomy' }, sfFacilityAliases: { n: 'North' },
  }
  it('opens what the first version saved and writes it back without losing anything', () => {
    const p = fromSnapshot(old)
    expect(Object.keys(p.cases)).toEqual(['a', '2026-06-03-1'])
    const saved = toSnapshot(p)
    expect(saved).toMatchObject({ plannerTitle: 'Mine', somethingNew: { keep: 1 }, growthSurgeons: ['Dana Whitfield'], sfSurgeonAliases: old.sfSurgeonAliases, procedureExclusions: ['old thing'] })
    expect(saved.casesByDate['2026-06-03'].find((c: any) => c.id === 'a')).toMatchObject(old.casesByDate['2026-06-03'][0])
    expect(saved.cancelledFuCases).toMatchObject(old.cancelledFuCases)
    expect(samePlanner(fromSnapshot(JSON.parse(JSON.stringify(saved))), p)).toBe(true)
  })
  it('survives junk', () => {
    for (const junk of [null, 'x', [], { casesByDate: { nope: [1], '2026-06-03': 'x' } }]) expect(Object.keys(fromSnapshot(junk).cases)).toHaveLength(0)
  })
})

describe('two devices', () => {
  const base = planner(kase({ id: 'a' }), kase({ id: 'b' }), kase({ id: 'c' }))
  it('keeps both sides’ changes, even on one case', () => {
    const phone = patchCase(putCases(base, [kase({ id: 'new' })]), 'a', { reconciled: true })
    const laptop = deleteCases(patchCase(base, 'a', { notes: 'Moved rooms' }), ['b'])
    const merged = merge3(base, phone, laptop)
    expect(Object.keys(merged.cases).sort()).toEqual(['a', 'c', 'new'])
    expect(merged.cases.a).toMatchObject({ reconciled: true, notes: 'Moved rooms' })
    expect(samePlanner(merged, merge3(base, laptop, phone))).toBe(true)
  })
  it('keeps a case that was deleted here but edited there', () => {
    expect(merge3(base, deleteCases(base, ['b']), patchCase(base, 'b', { time: '9:00 AM' })).cases.b.time).toBe('9:00 AM')
  })
  it('does not bring a cancelled case back', () => {
    const merged = merge3(base, cancelCases(base, ['a'], 'now'), patchCase(base, 'a', { notes: 'x' }))
    expect(merged.cases.a).toBeUndefined()
    expect(Object.values(merged.cancelled)).toHaveLength(1)
    expect(samePlanner(restoreCancelled(cancelCases(base, ['a'], 'now'), 'cancelled-fu-a'), base)).toBe(true)
  })
  it('joins two planners that never met', () => {
    expect(Object.keys(merge3(null, planner(kase({ id: 'x' })), planner(kase({ id: 'y' }))).cases).sort()).toEqual(['x', 'y'])
    expect(samePlanner(merge3(null, emptyPlanner(), base), { ...base })).toBe(true)
  })
  it('undoes one change without undoing later ones', () => {
    const after = deleteCases(base, ['b'])
    const later = patchCase(after, 'a', { notes: 'later' })
    const undone = merge3(after, later, base)
    expect(undone.cases.b).toBeDefined()
    expect(undone.cases.a.notes).toBe('later')
  })
})

import { describe, expect, it } from 'vitest'
import { applyImport, planImport, rowId, type Fix, type Shot } from '../src/lib/match/resolve'
import { assign } from '../src/lib/match/assign'
import { facilityScore, matchFacility, matchSurgeon, surgeonScore } from '../src/lib/match/names'
import { procedureScore } from '../src/lib/match/procedures'
import { isAddOn } from '../src/lib/stats'
import type { Planner } from '../src/lib/types'
import { LAKE, NORTH, TODAY, auto, history, kase, planner, row, schedule } from './helpers'

const plan = (p: Planner, shots: Shot[], fixes: Record<string, Fix> = {}) => planImport(p, shots, fixes, TODAY)
const one = (p: Planner, shot: Shot, fixes: Record<string, Fix> = {}) => plan(p, [shot], fixes).items[0]
const run = (p: Planner, shots: Shot[], fixes: Record<string, Fix> = {}) => applyImport(p, plan(p, shots, fixes).items, 'now').planner

describe('surgeon names', () => {
  it.each([
    ['Dana Whitfield', 'Whitfield, Dana'], ['Dana Whitfield', 'Dr. Dana M. Whitfield, MD'], ['Dana Whitfield', 'WHITFIELD, DANA M'],
    ['Dana Whitfield', 'D. Whitfield'], ['Mike O’Brien', "Michael O'Brien"], ['José Núñez', 'Jose Nunez'], ['Whitfield', 'Dana Whitfield'], ['Lloyd Kemp', 'William Lloyd Kemp'],
  ])('%s is %s', (a, b) => expect(surgeonScore(a, b)).toBeGreaterThanOrEqual(0.9))
  it.each([['John Smith', 'James Smith'], ['John Smith', 'Jane Smith'], ['Dana Whitfield', 'Omar Castellano'], ['Amy Lee', 'Amy Lin']])(
    '%s is not surely %s', (a, b) => expect(surgeonScore(a, b)).toBeLessThan(0.9))
  it('asks when a last name fits two surgeons', () => {
    let p = planner()
    p = { ...p, surgeons: { ...p.surgeons, x: { facility: NORTH, name: 'Erin Whitfield', subspecialty: '' } } }
    expect(matchSurgeon(p, NORTH, 'Whitfield')).toMatchObject({ how: 'unsure', options: ['Dana Whitfield', 'Erin Whitfield'] })
    expect(matchSurgeon(p, NORTH, 'E Whitfield')).toMatchObject({ how: 'matched', name: 'Erin Whitfield' })
  })
})

describe('hospital names', () => {
  it('matches spellings', () => {
    expect(facilityScore('Northside Medical Center', 'NORTHSIDE MED CTR')).toBeGreaterThanOrEqual(0.9)
    expect(facilityScore('St. Mary Hospital', 'Saint Mary Medical Center')).toBeGreaterThanOrEqual(0.9)
    expect(facilityScore('Northside Medical Center', 'Lakeview Medical Center')).toBeLessThan(0.5)
  })
  it('asks when a short name fits two hospitals', () => {
    const p = { ...planner(), facilities: { 'Mercy North': true, 'Mercy South': true } as Record<string, true> }
    expect(matchFacility(p, 'Mercy').how).toBe('unsure')
  })
})

describe('procedures', () => {
  it.each([
    ['Lap Chole', 'Cholecystectomy'], ['Umbilical Hernia', 'Ventral Hernia Repair'], ['Incisional hernia', 'Hernia - Ventral'], ['RIH', 'Inguinal Hernia Repair'],
    ['Hysterectomy', 'Hysterectomy - Benign'], ['Hiatal hernia', 'Paraesophageal Hernia Repair'], ['RALP', 'Radical Prostatectomy'], ['Sleeve', 'Sleeve Gastrectomy'],
    ['Ventral Hernia IPOM', 'Ventral Hernia TAPP'], ['Hiatal Hernia', 'Hiatal Hernia - Paraesophageal'], ['LAR', 'Low Anterior Resection (LAR)'],
    ['Nissen', 'Nissen Fundoplication - Isolated'], ['Inguinal Hernia', 'Inguinal Hernia - Bilateral'], ['Prostatectomy', 'Prostatectomy - Radical w/ Lymphadenectomy'],
  ])('%s is %s', (a, b) => expect(procedureScore(a, b)).toBeGreaterThanOrEqual(0.85))
  it.each([
    ['Inguinal Hernia', 'Ventral Hernia'], ['Hysterectomy - Benign', 'Hysterectomy - Malignant'], ['Partial Nephrectomy', 'Radical Nephrectomy'],
    ['Cholecystectomy', 'Colectomy'], ['Left inguinal hernia', 'Right inguinal hernia'], ['Hiatal hernia', 'Inguinal hernia'], ['Low anterior resection', 'Cholecystectomy'],
    ['Inguinal Hernia - Unilateral', 'Inguinal Hernia - Bilateral'], ['Other General Surgery', 'Cholecystectomy'], ['Colostomy Closure', 'Sigmoid Colectomy'],
  ])('%s is not %s', (a, b) => expect(procedureScore(a, b)).toBeLessThan(0.85))
})

describe('assign', () => {
  it('finds the best total, not the first best pair', () => expect(assign([[10, 9], [9, 1]])).toEqual([1, 0]))
  it('leaves rows without a possible pair alone', () => expect(assign([[0, 0], [0, 5], [0, 4]])).toEqual([-1, 1, -1]))
})

describe('completed cases', () => {
  it('reconciles the fast-tracked case and keeps what was typed', () => {
    const c = kase({ notes: 'Two trays' })
    const p = planner(c)
    const shot = history([row({ surgeon: 'WHITFIELD, DANA M.', procedure: 'Hernia Repair - Inguinal' })])
    expect(one(p, shot)).toMatchObject({ state: 'ready', action: 'reconcile', match: { case: { id: c.id } } })
    expect(run(p, [shot]).cases[c.id]).toMatchObject({ reconciled: true, fastTracking: true, notes: 'Two trays', time: '7:30 AM', procedure: 'Inguinal Hernia' })
  })
  it('changes nothing the second time', () => {
    const p = planner(kase(), kase({ time: '9:00 AM' }), kase({ surgeon: 'Omar Castellano', procedure: 'Cholecystectomy' }))
    const shot = history([row(), row(), row({ surgeon: 'Omar Castellano', procedure: 'Cholecystectomy' }), row({ surgeon: 'New Person', scheduled: '' })])
    const after = run(p, [shot])
    expect(Object.values(after.cases).filter((c) => c.reconciled)).toHaveLength(4)
    const again = plan(after, [{ ...shot, id: 'again' }])
    expect(again.items.map((i) => i.state)).toEqual(['skip', 'skip', 'skip', 'skip'])
  })
  it('treats umbilical, ventral and incisional as the same case and records what was done', () => {
    const c = kase({ procedure: 'Umbilical Hernia' })
    expect(run(planner(c), [history([row({ procedure: 'Ventral Hernia Repair' })])]).cases[c.id]).toMatchObject({ reconciled: true, procedure: 'Ventral Hernia Repair' })
  })
  it('asks when the procedure is different', () => {
    const c = kase({ procedure: 'Cholecystectomy' })
    const item = one(planner(c), history([row()]))
    expect(item).toMatchObject({ state: 'check', match: { case: { id: c.id } } })
    expect(item.reason).toContain('different procedure')
  })
  it('asks which one when two identical cases are planned and one was done', () => {
    const p = planner(kase(), kase({ time: '1:00 PM' }))
    const item = one(p, history([row()]))
    expect(item).toMatchObject({ state: 'check', action: 'reconcile' })
    expect(item.options).toHaveLength(2)
  })
  it('asks when one of two identical cases was ticked off by hand', () => {
    const p = planner(kase({ reconciled: true }), kase({ id: 'other', time: '1:00 PM' }))
    expect(one(p, history([row()]))).toMatchObject({ state: 'check', match: { case: { id: 'other' } } })
  })
  it('keeps two surgeons doing the same procedure apart', () => {
    const [a, b] = [kase(), kase({ surgeon: 'Omar Castellano' })]
    const after = run(planner(a, b), [history([row({ surgeon: 'Omar Castellano' })])])
    expect(after.cases[a.id].reconciled).toBe(false)
    expect(after.cases[b.id].reconciled).toBe(true)
  })
  it('asks about a case that moved to another day', () => {
    const c = kase({ date: '2026-03-17' })
    const shot = history([row({ date: '3/18/2026' }), row({ date: '3/17/2026', surgeon: 'Omar Castellano' })])
    const item = one(planner(c), shot)
    expect(item).toMatchObject({ state: 'check', match: { dayShift: 1 } })
    const after = run(planner(c), [shot], { [rowId(shot, 0)]: { action: 'reconcile', caseId: c.id } })
    expect(after.cases[c.id]).toMatchObject({ date: '2026-03-18', reconciled: true })
  })
  it('does not guess a move when the planned day is not in the screenshot', () => {
    expect(one(planner(kase({ date: '2026-03-17' })), history([row({ date: '3/18/2026' })])).match).toBeNull()
  })
  it('adds a case that was never fast tracked', () => {
    const after = run(planner(), [history([row({ scheduled: '' })])])
    expect(Object.values(after.cases)).toMatchObject([{ fastTracking: false, reconciled: true, growth: true, facility: NORTH, date: '2026-03-16' }])
  })
  describe('a case that is already in the planner', () => {
    const before = (over = {}) => kase({ procedure: 'Appendectomy', time: '', fastTracking: false, reconciled: true, salesforceImportedAt: 'x', salesforceStatus: 'Completed', ...over })
    const appy = (over = {}) => history([row({ procedure: 'Appendectomy', ...over })])
    it('is marked fast tracked instead of added again', () => {
      for (const c of [before(), before({ salesforceImportedAt: undefined, salesforceStatus: undefined }), before({ reconciled: false })]) {
        for (const shot of [appy(), schedule([row({ procedure: 'Appendectomy' })])]) {
          const cases = Object.values(run(planner(c), [shot]).cases)
          expect(cases).toHaveLength(1)
          expect(cases[0]).toMatchObject({ id: c.id, fastTracking: true })
          expect(isAddOn(cases[0])).toBe(false)
        }
      }
    })
    it('is never copied by an auto reconciled row', () => {
      expect(Object.keys(run(planner(before()), [auto([row({ procedure: 'Appendectomy' })])]).cases)).toHaveLength(1)
    })
    it.each([['procedure', { procedure: 'Cholecystectomy' }], ['hospital', { facility: LAKE }]])('is asked about when only the %s differs', (_name, over) => {
      const c = before(over)
      for (const scheduled of ['3/16/2026', '']) {
        const shot = history([row({ procedure: 'Appendectomy', scheduled })])
        if ('facility' in over) shot.rows.push(row({ surgeon: 'Theo Lindqvist', hospital: LAKE, scheduled: '' }))
        expect(one(planner(c), shot)).toMatchObject({ state: 'check', options: [{ case: { id: c.id } }] })
      }
    })
    it('does not stop a second, separate case', () => {
      const cases = Object.values(run(planner(before()), [history([row({ procedure: 'Appendectomy' }), row({ procedure: 'Appendectomy' })])]).cases)
      expect(cases).toHaveLength(2)
    })
    it('does not ask about a different finished case when the robot sends a new one', () => {
      expect(one(planner(before({ procedure: 'Cholecystectomy' })), auto([row({ procedure: 'Appendectomy' })]))).toMatchObject({ state: 'ready', action: 'add' })
    })
  })
  describe('add ons', () => {
    const marks = (p: Planner) => Object.values(p.cases).map(isAddOn)
    it('marks finished cases with no matching fast track', () => {
      expect(marks(run(planner(), [history([row({ scheduled: '' })])]))).toEqual([true])
      expect(marks(run(planner(), [auto([row()])]))).toEqual([true])
      expect(marks(run(planner(kase({ fastTracking: false })), [history([row({ scheduled: '' })])]))).toEqual([true])
    })
    it('does not mark matched fast tracks, or cases scheduled in Salesforce', () => {
      expect(marks(run(planner(kase()), [history([row()])]))).toEqual([false])
      expect(marks(run(planner(kase()), [auto([row()])]))).toEqual([false])
      expect(marks(run(planner(), [schedule([row()])]))).toEqual([false])
    })
    it('does not mark cases typed in by hand, and clears once fast tracked', () => {
      expect(isAddOn(kase({ fastTracking: false, reconciled: true }))).toBe(false)
      const [added] = Object.values(run(planner(), [history([row({ scheduled: '' })])]).cases)
      expect(isAddOn({ ...added, fastTracking: true })).toBe(false)
    })
  })
  it('adds a finished case Salesforce shows as fast tracked, and marks it so', () => {
    expect(one(planner(), history([row()]))).toMatchObject({ state: 'ready', action: 'add', fastTracking: true, reconciled: true })
  })
  it('asks when a fast track by the same surgeon is still waiting nearby', () => {
    const c = kase({ date: '2026-03-18', procedure: 'Colostomy Closure' })
    const item = one(planner(c), history([row()]))
    expect(item).toMatchObject({ state: 'check', action: 'add', options: [{ case: { id: c.id }, dayShift: -2, differences: ['date', 'procedure'] }] })
  })
  it('asks when a completed case is in the future', () => {
    expect(one(planner(kase({ date: '2026-03-25' })), history([row({ date: '3/25/2026' })])).state).toBe('check')
  })
  it('asks when the AI could not read the surgeon or date well', () => {
    expect(one(planner(kase()), history([row({ unclear: ['surgeon'] })])).state).toBe('check')
    expect(one(planner(kase()), history([row({ date: '' })])).state).toBe('check')
  })
  it('leaves OnSite cases open', () => {
    const c = kase()
    expect(one(planner(c), history([row({ status: 'OnSite' })]))).toMatchObject({ state: 'skip' })
    expect(one(planner(), history([row({ status: 'OnSite', scheduled: '' })]))).toMatchObject({ state: 'ready', action: 'add', reconciled: false, fastTracking: false })
  })
  it('offers to move a cancelled case instead of doing it', () => {
    const c = kase()
    const shot = history([row({ status: 'Cancelled' })])
    expect(one(planner(c), shot)).toMatchObject({ state: 'check', action: 'cancel' })
    const after = run(planner(c), [shot], { [rowId(shot, 0)]: { action: 'cancel', caseId: c.id } })
    expect(after.cases[c.id]).toBeUndefined()
    expect(Object.values(after.cancelled)).toHaveLength(1)
  })
  it('works out the hospital from the surgeon in a cropped screenshot', () => {
    const c = kase()
    expect(one(planner(c), history([row()], { accountName: '' }))).toMatchObject({ state: 'ready', action: 'reconcile', reading: { facility: { name: NORTH } } })
    const priya = one(planner(), history([row({ surgeon: 'Priya Raman' })], { accountName: '' }))
    expect(priya).toMatchObject({ state: 'check', reading: { facility: { options: [NORTH, LAKE] } } })
  })
  it('lists fast-tracked cases Salesforce does not show', () => {
    const missing = kase({ id: 'gone', surgeon: 'Omar Castellano', date: '2026-03-17' })
    const outside = kase({ date: '2026-03-10' })
    const elsewhere = kase({ facility: LAKE, surgeon: 'Theo Lindqvist', date: '2026-03-17' })
    const p = planner(kase(), missing, outside, elsewhere)
    const result = plan(p, [history([row(), row({ date: '3/18/2026', surgeon: 'New Person', scheduled: '' })])])
    expect(result.notInSalesforce.map((c) => c.id)).toEqual(['gone'])
  })
})

describe('scheduled procedures', () => {
  it('adds new rows as fast tracked', () => {
    const after = run(planner(), [schedule([row({ date: '3/24/2026', time: '9:15 AM' })])])
    expect(Object.values(after.cases)).toMatchObject([{ fastTracking: true, reconciled: false, time: '9:15 AM', date: '2026-03-24' }])
  })
  it('fast tracks a planned case and fills in its time', () => {
    const c = kase({ fastTracking: false, time: '', date: '2026-03-24' })
    const shot = schedule([row({ date: '3/24/2026', time: '9:15 AM' })])
    expect(one(planner(c), shot)).toMatchObject({ state: 'ready', action: 'fastTrack' })
    expect(run(planner(c), [shot]).cases[c.id]).toMatchObject({ fastTracking: true, time: '9:15 AM' })
  })
  it('skips what is already fast tracked and adds the second case of the day', () => {
    const p = planner(kase({ date: '2026-03-24' }))
    const items = plan(p, [schedule([row({ date: '3/24/2026', time: '7:30 AM' }), row({ date: '3/24/2026', time: '10:00 AM' })])]).items
    expect(items.map((i) => [i.state, i.action])).toEqual([['skip', 'skip'], ['ready', 'add']])
  })
  it('asks when only the time changed', () => {
    const c = kase({ date: '2026-03-24' })
    const shot = schedule([row({ date: '3/24/2026', time: '11:00 AM' })])
    expect(one(planner(c), shot)).toMatchObject({ state: 'check', match: { differences: ['time'] } })
    expect(run(planner(c), [shot], { [rowId(shot, 0)]: { action: 'fastTrack', caseId: c.id } }).cases[c.id].time).toBe('11:00 AM')
  })
})

describe('several screenshots', () => {
  it('counts a repeated row once, but keeps two identical cases in one list', () => {
    const p = planner(kase(), kase({ time: '1:00 PM' }))
    const items = plan(p, [history([row(), row()]), history([row()])]).items
    expect(items.map((i) => i.state)).toEqual(['ready', 'ready', 'skip'])
  })
  it('keeps a repeated row quiet after the first copy is corrected', () => {
    const [a, b] = [history([row({ surgeon: 'Danna Whitfeld' })]), history([row({ surgeon: 'Danna Whitfeld' })])]
    const items = plan(planner(kase()), [a, b], { [rowId(a, 0)]: { surgeon: 'Dana Whitfield' } }).items
    expect(items.map((i) => i.state)).toEqual(['ready', 'skip'])
  })
  it('adds a case once when it is on the schedule and in the history', () => {
    const after = run(planner(), [history([row()]), schedule([row()])])
    expect(Object.values(after.cases)).toMatchObject([{ fastTracking: true, reconciled: true, time: '7:30 AM' }])
  })
  it('never uses one planner case for two rows', () => {
    const p = planner(kase())
    const items = plan(p, [history([row(), row()])]).items
    expect(items.filter((i) => i.match)).toHaveLength(1)
  })
})

describe('what the real screens look like', () => {
  it('ignores OnSite rows with no surgeon or procedure', () => {
    expect(one(planner(kase()), history([row({ status: 'OnSite', surgeon: '', procedure: '', category: '', scheduled: '' })]))).toMatchObject({ state: 'skip', match: null })
  })
  it('keeps two identical rows in one schedule, even at the same time', () => {
    const items = plan(planner(), [schedule([row({ date: '3/24/2026' }), row({ date: '3/24/2026' })])]).items
    expect(items.map((i) => [i.state, i.action])).toEqual([['ready', 'add'], ['ready', 'add']])
  })
  it('separates one-sided and bilateral hernias on one day', () => {
    const [uni, bi] = [kase({ procedure: 'Inguinal Hernia - Unilateral' }), kase({ procedure: 'Inguinal Hernia - Bilateral' })]
    const after = run(planner(uni, bi), [history([row({ procedure: 'Inguinal Hernia - Bilateral' })])])
    expect([after.cases[uni.id].reconciled, after.cases[bi.id].reconciled]).toEqual([false, true])
  })
  it('asks about a look-alike row that is not where the lists overlap', () => {
    const other = (procedure: string) => row({ procedure, surgeon: 'Omar Castellano' })
    const a = history([other('Cholecystectomy'), row(), other('Appendectomy')])
    const b = history([other('Colectomy'), row(), other('Sleeve Gastrectomy')])
    expect(plan(planner(kase()), [a, b]).items[4]).toMatchObject({ state: 'check', action: 'skip' })
  })
  it('knows a surgeon from another hospital', () => {
    expect(one(planner(), schedule([row({ surgeon: 'Theo J Lindqvist', date: '3/24/2026' })])).reading.surgeon).toMatchObject({ name: 'Theo Lindqvist', how: 'matched' })
  })
})

describe('auto reconciled cases', () => {
  const [first, second] = [{ number: 'C32270001', time: '7:52 AM' }, { number: 'C32270002', time: '11:23 AM' }]
  it('closes the fast-tracked case, keeps the planned time and remembers the number', () => {
    const c = kase()
    expect(run(planner(c), [auto([row(first)])]).cases[c.id]).toMatchObject({ reconciled: true, time: '7:30 AM', salesforceNumber: 'C32270001', salesforceTime: '7:52 AM' })
  })
  it('uses the start time to tell two identical cases apart', () => {
    const [a, b] = [kase(), kase({ time: '11:00 AM' })]
    const after = run(planner(a, b), [auto([row(second)])])
    expect([after.cases[a.id].reconciled, after.cases[b.id].reconciled]).toEqual([false, true])
  })
  it('adds what was never fast tracked as reconciled only', () => {
    expect(Object.values(run(planner(), [auto([row(first)])]).cases)).toMatchObject([{ reconciled: true, fastTracking: false }])
  })
  it('never imports one procedure number twice, and never merges two', () => {
    const p = run(planner(), [auto([row(first)])])
    expect(plan(p, [auto([row(first)])]).items[0].state).toBe('skip')
    expect(plan(p, [auto([row({ ...first, number: 'C32270007' })])]).items[0].state).toBe('skip')
    expect(plan(p, [auto([row(second)])]).items[0]).toMatchObject({ state: 'ready', action: 'add' })
  })
  it('counts a case once when it is also in the hospital list, and learns it was fast tracked', () => {
    const after = run(planner(), [history([row()]), auto([row(first)])])
    expect(Object.values(after.cases)).toMatchObject([{ reconciled: true, fastTracking: true, salesforceNumber: 'C32270001' }])
  })
  it('adds the number to a case the hospital list already closed', () => {
    const c = kase()
    const after = run(run(planner(c), [history([row()])]), [auto([row(first)])])
    expect(Object.values(after.cases)).toMatchObject([{ id: c.id, salesforceNumber: 'C32270001' }])
  })
  it('does not call a case missing because it is not on this list', () => {
    expect(plan(planner(kase({ surgeon: 'Omar Castellano' })), [auto([row(first)])]).notInSalesforce).toEqual([])
  })
})

describe('the 6:00 AM placeholder', () => {
  it('matches a case with a real time and keeps that time', () => {
    const c = kase({ fastTracking: false, time: '9:15 AM', date: '2026-03-24' })
    const after = run(planner(c), [schedule([row({ date: '3/24/2026', time: '06:00 AM' })])])
    expect(Object.values(after.cases)).toMatchObject([{ id: c.id, fastTracking: true, time: '9:15 AM' }])
  })
  it('is replaced once Salesforce has a real time', () => {
    const c = kase({ fastTracking: false, time: '6:00 AM', date: '2026-03-24' })
    expect(run(planner(c), [schedule([row({ date: '3/24/2026', time: '09:15 AM' })])]).cases[c.id].time).toBe('9:15 AM')
  })
})

describe('corrections', () => {
  it('remembers a corrected surgeon', () => {
    const p = planner(kase())
    const shot = history([row({ surgeon: 'D Whitfeld' })])
    expect(one(p, shot).state).toBe('check')
    const after = run(p, [shot], { [rowId(shot, 0)]: { surgeon: 'Dana Whitfield' } })
    const next = history([row({ surgeon: 'D Whitfeld', date: '3/18/2026', scheduled: '' })])
    expect(one(after, next)).toMatchObject({ state: 'ready', reading: { surgeon: { name: 'Dana Whitfield', how: 'remembered' } } })
  })
})

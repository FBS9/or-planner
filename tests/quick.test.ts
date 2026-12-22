import { describe, expect, it } from 'vitest'
import { QUICK, readTypedCase } from '../src/lib/quick'
import { LAKE, NORTH, kase, planner } from './helpers'

const TODAY = '2026-12-22' // a Tuesday
const add = { fastTracking: false, reconciled: true, salesforceImportedAt: 'x', salesforceStatus: 'Completed' }
const p = planner(
  kase({ date: '2026-12-01', facility: NORTH, surgeon: 'Dana Whitfield', procedure: 'Cholecystectomy' }),
  kase({ date: '2026-12-02', facility: LAKE, surgeon: 'Theo Lindqvist', procedure: 'Prostatectomy', ...add }),
  kase({ date: '2026-12-03', facility: LAKE, surgeon: 'Theo Lindqvist', procedure: 'Prostatectomy', ...add }),
)
const typed = (input: string) => readTypedCase(p, input, TODAY, TODAY)

describe('typing a case', () => {
  it('reads surgeon, procedure, day and time', () => {
    const { item, complete } = typed('Whitfield cholecystectomy Thursday 9:15')!
    expect(item).toMatchObject({ surgeon: 'Dana Whitfield', facility: NORTH, procedure: 'Cholecystectomy', date: '2026-12-24', time: '9:15 AM', fastTracking: false, reconciled: false })
    expect(complete).toBe(true)
  })
  it('marks it fast tracked only when told to', () => {
    expect(typed('ft whitfield cholecystectomy tomorrow')!.item).toMatchObject({ date: '2026-12-23', fastTracking: true, time: '' })
    expect(typed('lindqvist prostatectomy 12/30 fast tracked')!.item).toMatchObject({ date: '2026-12-30', fastTracking: true, surgeon: 'Theo Lindqvist' })
  })
  it('reads afternoon times and "next" days', () => {
    expect(typed('whitfield cholecystectomy friday at 2pm')!.item.time).toBe('2:00 PM')
    expect(typed('whitfield cholecystectomy next monday')!.item.date).toBe('2026-12-28')
    expect(typed('whitfield cholecystectomy next thursday')!.item.date).toBe('2026-12-31')
  })
  it('opens the form instead of saving when something is missing', () => {
    expect(typed('whitfield thursday')!.complete).toBe(false)
    expect(typed('whitfield cholecystectomy')!.complete).toBe(false)
    expect(typed('whitfield somethingnew thursday')!.complete).toBe(false)
  })
  it('leaves questions and unknown people to the AI', () => {
    expect(typed('how many did whitfield do in december')).toBeNull()
    expect(typed('whitfield cholecystectomy thursday?')).toBeNull()
    expect(typed('nobody cholecystectomy thursday')).toBeNull()
    expect(typed('whitfield add ons')).toBeNull()
  })
})

describe('quick answers', () => {
  const run = (id: string, planned = p) => QUICK.find((q) => q.id === id)!.run(planned, TODAY)
  it('names who adds on the most from the real counts', () => {
    expect(run('adds')).toMatchObject({ headline: 'Theo Lindqvist adds on the most.', detail: '2 of the 2 add ons in your planner.' })
    expect(run('adds').cases).toHaveLength(2)
  })
  it('never predicts without full weeks behind it', () => expect(run('ahead').headline).not.toMatch(/About/))
  it('has something to say for an empty planner', () => {
    for (const q of QUICK) { const a = q.run(planner(), TODAY); expect(a.headline).toMatch(/\.$/); expect(a.headline + a.detail).not.toMatch(/NaN|undefined/) }
  })
})

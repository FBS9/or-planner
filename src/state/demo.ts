import { addDays, todayKey, weekOf } from '../lib/dates'
import { emptyPlanner, isGrowthSurgeon, putCases, putSurgeon } from '../lib/planner'
import type { Case, Planner } from '../lib/types'

/** Invented hospitals, surgeons and cases, for trying the app out. */
export function demoPlanner(): Planner {
  let planner = emptyPlanner()
  const roster: [string, string, string, string[]][] = [
    ['Harbor General Hospital', 'Dana Whitfield', 'General Surgery', ['Cholecystectomy', 'Inguinal Hernia - Unilateral', 'Ventral Hernia IPOM']],
    ['Harbor General Hospital', 'Omar Castellano', 'General Surgery', ['Sigmoid Colectomy', 'Low Anterior Resection (LAR)', 'Hiatal Hernia - Paraesophageal']],
    ['Harbor General Hospital', 'Priya Raman', 'Gynecology', ['Hysterectomy - Benign', 'Salpingectomy']],
    ['Cedar Ridge Medical Center', 'Theo Lindqvist', 'Urology', ['Prostatectomy - Radical', 'Partial Nephrectomy']],
    ['Cedar Ridge Medical Center', 'Marguerite Boone', 'General Surgery', ['Inguinal Hernia - Bilateral', 'Cholecystectomy', 'Umbilical Hernia IPOM']],
    ['St. Brendan Hospital', 'Isaac Feld', 'Thoracic', ['Pulmonary Lobectomy']],
    ['St. Brendan Hospital', 'Lena Okafor', 'Gynecology', ['Hysterectomy - Benign', 'Myomectomy']],
  ]
  for (const [facility, name, subspecialty] of roster) planner = putSurgeon(planner, { facility, name, subspecialty })

  const today = todayKey()
  const monday = addDays(weekOf(today, 'Sunday')[0], 1)
  const times = ['7:30 AM', '9:15 AM', '11:00 AM', '1:15 PM']
  const cases: Case[] = []
  let seed = 7
  const next = (max: number) => (seed = (seed * 1103515245 + 12345) % 2147483648) % max
  for (let week = -10; week <= 1; week++) {
    for (let day = 0; day < 5; day++) {
      const date = addDays(monday, week * 7 + day)
      const used: Record<string, number> = {}
      for (let i = 0; i < 3 + next(4); i++) {
        const [facility, surgeon, , procedures] = roster[next(roster.length)]
        const slot = (used[surgeon] = (used[surgeon] ?? -1) + 1)
        const past = date < today
        const fastTracking = past ? next(10) < 8 : next(10) < 6
        const reconciled = past && !(week >= -1 && next(5) === 0)
        cases.push({
          id: `demo-${date}-${i}`, date, facility, surgeon, procedure: procedures[next(procedures.length)], time: next(12) ? times[slot % 4] : '',
          fastTracking, reconciled, growth: isGrowthSurgeon(planner, surgeon), notes: next(9) ? '' : 'Bring the long instruments',
          ...(reconciled && !fastTracking ? { salesforceImportedAt: date, salesforceStatus: 'Completed' } : {}),
        })
      }
    }
  }
  return putCases(planner, cases)
}

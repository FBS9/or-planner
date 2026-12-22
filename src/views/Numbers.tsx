import { ChevronLeft, ChevronRight, Download } from 'lucide-react'
import { useState } from 'react'
import { addDays, formatDay, formatShort, fromKey, toKey, todayKey, weekOf } from '../lib/dates'
import { download } from '../lib/share'
import { casesBetween, countBy, isAddOn, toCsv } from '../lib/stats'
import { byTime } from '../lib/time'
import type { Case } from '../lib/types'
import { usePlanner } from '../state/store'
import { useApp } from '../ui/app-context'
import { CaseRow, Empty, FacilityFilter, Segmented } from '../ui/bits'
import { Sheet } from '../ui/Sheet'

type Period = 'week' | 'month' | 'year'
const percent = (part: number, whole: number) => (whole ? `${Math.round((100 * part) / whole)}%` : '')

export function Numbers() {
  const planner = usePlanner()
  const { facility } = useApp()
  const [period, setPeriod] = useState<Period>('year')
  const [anchor, setAnchor] = useState(todayKey())
  const [list, setList] = useState<{ title: string; cases: Case[] } | null>(null)
  const [by, setBy] = useState<'surgeon' | 'facility' | 'procedure'>('surgeon')
  const [all, setAll] = useState(false)

  const [year, month] = anchor.split('-').map(Number)
  const today = todayKey()
  const week = weekOf(anchor, planner.weekStartDay)
  const [from, to] = period === 'week' ? [week[0], week[6]]
    : period === 'month' ? [toKey(new Date(year, month - 1, 1)), toKey(new Date(year, month, 0))]
    : [`${year}-01-01`, `${year}-12-31`]
  const title = period === 'week' ? `${formatShort(from)} to ${formatShort(to)}`
    : period === 'month' ? fromKey(from).toLocaleDateString('en-US', { month: 'long', year: 'numeric' })
    : String(year)
  const step = (n: number) => setAnchor(period === 'week' ? addDays(anchor, 7 * n) : toKey(period === 'month' ? new Date(year, month - 1 + n, 1) : new Date(year + n, 0, 1)))

  const cases = casesBetween(planner, from, to, facility)
  const fast = cases.filter((c) => c.fastTracking)
  const done = cases.filter((c) => c.reconciled)
  const addOns = cases.filter(isAddOn)
  const growth = cases.filter((c) => c.growth)
  const tiles: [string, Case[], string][] = [
    ['Cases', cases, ''],
    ['Fast tracked', fast, percent(fast.length, cases.length) && `${percent(fast.length, cases.length)} of cases`],
    ['Reconciled', done, percent(done.length, cases.length) && `${percent(done.length, cases.length)} of cases`],
    ['Add ons', addOns, percent(addOns.length, cases.length) && `${percent(addOns.length, cases.length)} of cases`],
    ['Growth', growth, percent(growth.length, cases.length) && `${percent(growth.length, cases.length)} of cases`],
    ['Growth, reconciled', growth.filter((c) => c.reconciled), percent(growth.filter((c) => c.reconciled).length, growth.length) && `${percent(growth.filter((c) => c.reconciled).length, growth.length)} of growth`],
  ]
  const months = Array.from({ length: 12 }, (_, i) => cases.filter((c) => Number(c.date.slice(5, 7)) === i + 1))
  const highest = Math.max(1, ...months.map((m) => m.length))
  const groups = countBy(cases, (c) => c[by])
  const top = groups[0]?.cases.length ?? 1

  return (
    <div className="page">
      <header className="bar">
        <h1>Numbers</h1>
        <div className="bar-end">
          <FacilityFilter />
          <button type="button" className="button" onClick={() => download(`or-planner-${today}.csv`, new Blob(['\ufeff', toCsv(planner)], { type: 'text/csv' }))}><Download />Spreadsheet</button>
        </div>
      </header>

      <div className="period">
        <Segmented label="Period" value={period} onChange={setPeriod} options={[{ value: 'week', label: 'Week' }, { value: 'month', label: 'Month' }, { value: 'year', label: 'Year' }]} />
        <div className="week-nav">
          <button type="button" className="icon-button" aria-label="Earlier" onClick={() => step(-1)}><ChevronLeft /></button>
          <h2>{title}</h2>
          <button type="button" className="icon-button" aria-label="Later" onClick={() => step(1)}><ChevronRight /></button>
          {(today < from || today > to) && <button type="button" className="button small" onClick={() => setAnchor(today)}>Now</button>}
        </div>
      </div>

      <div className="tiles">
        {tiles.map(([name, items, share]) => (
          <button key={name} type="button" className="tile" disabled={!items.length} onClick={() => setList({ title: `${name}, ${title}`, cases: items })}>
            <span>{name}</span><b>{items.length}</b><small>{share || '\u00a0'}</small>
          </button>
        ))}
      </div>

      {!cases.length ? <Empty title={`No cases in ${title}`} /> : (
        <>
          {period === 'year' && (
            <section>
              <h2 className="section-title">Cases by month</h2>
              <div className="months">
                {months.map((m, i) => {
                  const name = new Date(year, i, 1).toLocaleDateString('en-US', { month: 'long' })
                  return (
                    <button key={name} type="button" disabled={!m.length} aria-label={`${name}, ${m.length} cases`} title={`${name}: ${m.length} cases, ${m.filter((c) => c.reconciled).length} reconciled`} onClick={() => setList({ title: `${name} ${year}`, cases: m })}>
                      <span className="column-value">{m.length || ''}</span>
                      <i style={{ height: `${(100 * m.length) / highest}%` }} />
                      <span>{name.slice(0, 1)}<em>{name.slice(1, 3)}</em></span>
                    </button>
                  )
                })}
              </div>
            </section>
          )}
          <section>
            <div className="section-head">
              <h2 className="section-title">Who and what</h2>
              <Segmented label="Group by" value={by} onChange={(v) => { setBy(v); setAll(false) }} options={[{ value: 'surgeon', label: 'Surgeon' }, { value: 'facility', label: 'Hospital' }, { value: 'procedure', label: 'Procedure' }]} />
            </div>
            <ol className="ranks">
              {groups.slice(0, all ? undefined : 10).map((g) => (
                <li key={g.name}>
                  <button type="button" onClick={() => setList({ title: `${g.name}, ${title}`, cases: g.cases })}>
                    <span>{g.name}</span><b>{g.cases.length}</b><i style={{ width: `${(100 * g.cases.length) / top}%` }} />
                  </button>
                </li>
              ))}
            </ol>
            {groups.length > 10 && <button type="button" className="button" onClick={() => setAll(!all)}>{all ? 'Show the top 10' : `Show all ${groups.length}`}</button>}
          </section>
        </>
      )}

      {list && (
        <Sheet title={list.title} onClose={() => setList(null)}>
          <ul className="group">{list.cases.slice().sort((a, b) => b.date.localeCompare(a.date) || byTime(a, b)).slice(0, 400).map((c) => planner.cases[c.id] && <CaseRow key={c.id} item={planner.cases[c.id]} showDate={formatDay(c.date)} showFacility />)}</ul>
        </Sheet>
      )}
    </div>
  )
}

import { ChevronLeft, ChevronRight, Plus, Share } from 'lucide-react'
import { addDays, formatLong, formatShort, fromKey, todayKey, weekOf, weekdayName } from '../lib/dates'
import { blankCase, casesOn } from '../lib/planner'
import { shareDays } from '../lib/share'
import { countBy, describeDay } from '../lib/stats'
import { showToast, usePlanner } from '../state/store'
import { useApp } from '../ui/app-context'
import { CaseRow, Empty, FacilityFilter, Pip } from '../ui/bits'
import { useWide } from '../ui/hooks'

const weekTitle = (days: string[]) => {
  const [a, b] = [days[0], days[6]]
  const sameMonth = a.slice(0, 7) === b.slice(0, 7)
  const year = b.slice(0, 4) === todayKey().slice(0, 4) ? '' : `, ${b.slice(0, 4)}`
  return `${formatShort(a)} to ${sameMonth ? fromKey(b).getDate() : formatShort(b)}${year}`
}

export function Week() {
  const planner = usePlanner()
  const { facility, date, setDate, openCase } = useApp()
  const wide = useWide()
  const days = weekOf(date, planner.weekStartDay)
  const today = todayKey()
  const byDay = days.map((day) => ({ day, cases: casesOn(planner, day, facility) }))
  const total = byDay.reduce((sum, d) => sum + d.cases.length, 0)

  const add = (day: string) => openCase({ ...blankCase(day), facility }, true)
  const share = async (list: string[]) => {
    const picked = byDay.filter((d) => list.includes(d.day)).map((d) => ({ date: d.day, cases: d.cases.filter((c) => c.fastTracking) })).filter((d) => d.cases.length)
    if (!picked.length) return showToast('Nothing is fast tracked here yet')
    try {
      const message = await shareDays(picked)
      if (message) showToast(message)
    } catch { showToast('The picture could not be made. Try again.', { tone: 'error' }) }
  }

  return (
    <div className="week">
      <header className="bar">
        <div className="week-nav">
          <button type="button" className="icon-button" aria-label="Previous week" onClick={() => setDate(addDays(date, -7))}><ChevronLeft /></button>
          <h1>{weekTitle(days)}</h1>
          <button type="button" className="icon-button" aria-label="Next week" onClick={() => setDate(addDays(date, 7))}><ChevronRight /></button>
          {!days.includes(today) || (!wide && date !== today) ? <button type="button" className="button small" onClick={() => setDate(today)}>Today</button> : null}
        </div>
        <div className="bar-end">
          <FacilityFilter />
          {wide && <button type="button" className="button" onClick={() => share(days)}><Share />Share fast tracks</button>}
          {wide && <button type="button" className="button primary" onClick={() => add(days.includes(today) ? today : days[1])}><Plus />Add case</button>}
        </div>
      </header>

      {wide ? (
        <div className="board" style={{ gridTemplateColumns: byDay.map((d) => (d.cases.length || ![0, 6].includes(fromKey(d.day).getDay()) ? 'minmax(0, 1fr)' : 'minmax(0, .45fr)')).join(' ') }}>
          {byDay.map(({ day, cases }) => (
            <section key={day} className={`column${day === today ? ' today' : ''}${!cases.length && [0, 6].includes(fromKey(day).getDay()) ? ' slim' : ''}`} aria-label={formatLong(day)}>
              <header>
                <h2>{weekdayName(day).slice(0, 3)} <b>{fromKey(day).getDate()}</b></h2>
                <span className="pips" aria-label={describeDay(cases)}>{cases.map((c) => <Pip key={c.id} item={c} />)}</span>
                <button type="button" className="icon-button" aria-label={`Add a case on ${formatLong(day)}`} onClick={() => add(day)}><Plus /></button>
              </header>
              {countBy(cases, (c) => c.facility).sort((a, b) => a.name.localeCompare(b.name)).map((group) => (
                <div key={group.name} className="group">
                  {!facility && <h3>{group.name}</h3>}
                  <ul>{group.cases.map((c) => <CaseRow key={c.id} item={c} />)}</ul>
                </div>
              ))}
            </section>
          ))}
        </div>
      ) : (
        <>
          <nav className="strip" aria-label="Days of this week">
            {byDay.map(({ day, cases }) => (
              <button key={day} type="button" aria-current={day === date ? 'date' : undefined} className={day === today ? 'today' : ''} aria-label={`${formatLong(day)}, ${describeDay(cases)}`} onClick={() => setDate(day)}>
                <span>{weekdayName(day).slice(0, 3)}</span>
                <b>{fromKey(day).getDate()}</b>
                <span className="pips">{cases.slice(0, 12).map((c) => <Pip key={c.id} item={c} />)}</span>
              </button>
            ))}
          </nav>
          {dayList(date)}
          <button type="button" className="fab" onClick={() => add(date)}><Plus />Add case</button>
        </>
      )}

      {!Object.keys(planner.cases).length ? (
        <Empty title="Your planner is empty"><p>Add a case, or bring your cases in from Salesforce screenshots on the Reconcile tab. Sign in under Setup to open the planner you already have.</p></Empty>
      ) : wide && !total ? <Empty title="No cases this week" /> : null}
    </div>
  )

  function dayList(day: string) {
    const cases = casesOn(planner, day, facility)
    return (
      <section className="day">
        <header>
          <h2>{formatLong(day)}</h2>
          <p>{cases.length === 1 ? '1 case' : `${cases.length} cases`}</p>
          {cases.some((c) => c.fastTracking) && <button type="button" className="button small" onClick={() => share([day])}><Share />Share</button>}
        </header>
        {countBy(cases, (c) => c.facility).sort((a, b) => a.name.localeCompare(b.name)).map((group) => (
          <div key={group.name} className="group">
            <h3>{group.name}</h3>
            <ul>{group.cases.map((c) => <CaseRow key={c.id} item={c} />)}</ul>
          </div>
        ))}
        {!cases.length && Object.keys(planner.cases).length > 0 && <p className="quiet pad">Nothing planned{facility ? ` at ${facility}` : ''}.</p>}
      </section>
    )
  }
}

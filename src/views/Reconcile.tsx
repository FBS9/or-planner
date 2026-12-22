import { Check, ImageUp, RotateCcw, Trash2 } from 'lucide-react'
import { useState } from 'react'
import { formatDay, todayKey } from '../lib/dates'
import { cancelCases, patchCase, restoreCancelled, without } from '../lib/planner'
import { countBy, overdueAt } from '../lib/stats'
import { update, usePlanner } from '../state/store'
import { useApp } from '../ui/app-context'
import { Empty, FacilityFilter } from '../ui/bits'

export function Reconcile() {
  const planner = usePlanner()
  const { facility, go, openCase } = useApp()
  const [picked, setPicked] = useState<Set<string>>(new Set())
  const waiting = overdueAt(planner, facility)
  const chosen = waiting.filter((c) => picked.has(c.id))
  const cancelled = Object.values(planner.cancelled).filter((c) => !facility || c.facility === facility).sort((a, b) => b.originalDateKey.localeCompare(a.originalDateKey))
  const today = waiting.length === 0 ? Object.values(planner.cases).filter((c) => c.date === todayKey() && c.fastTracking && !c.reconciled && (!facility || c.facility === facility)).length : 0

  const toggle = (ids: string[], on: boolean) => setPicked((now) => {
    const next = new Set(now)
    ids.forEach((id) => (on ? next.add(id) : next.delete(id)))
    return next
  })
  const count = (n: number) => (n === 1 ? '1 case' : `${n} cases`)

  return (
    <div className="page">
      <header className="bar">
        <h1>Reconcile</h1>
        <div className="bar-end"><FacilityFilter /><button type="button" className="button" onClick={() => go('import')}><ImageUp />Import screenshots</button></div>
      </header>

      <section>
        <h2 className="section-title">Fast tracked, waiting on Salesforce <span className="count">{waiting.length}</span></h2>
        {waiting.length ? <p className="lead">These dates have passed, and Salesforce has not confirmed the cases. Import a Procedures or Auto Reconciled screenshot to close most of them at once.</p>
          : <Empty title="All caught up"><p>Every fast-tracked case from before today is reconciled.{today ? ` ${count(today)} from today will show up here tomorrow if still open.` : ''}</p></Empty>}
        {countBy(waiting, (c) => c.date).sort((a, b) => b.name.localeCompare(a.name)).map(({ name: date, cases }) => {
          const ids = cases.map((c) => c.id)
          const all = ids.every((id) => picked.has(id))
          return (
            <div key={date} className="group">
              <h3><label><input type="checkbox" checked={all} onChange={() => toggle(ids, !all)} />{formatDay(date)}</label></h3>
              <ul>{cases.map((c) => (
                <li key={c.id} className="case overdue pickable">
                  <input type="checkbox" aria-label={`Select ${c.surgeon}, ${c.procedure}`} checked={picked.has(c.id)} onChange={() => toggle([c.id], !picked.has(c.id))} />
                  <button type="button" className="case-main" onClick={() => openCase(c)}>
                    <span className="case-time">{c.time || 'No time'}</span>
                    <span className="case-text"><strong>{c.surgeon}</strong><span>{c.procedure}</span><span className="quiet">{c.facility}</span></span>
                  </button>
                  <button type="button" className="mark done" aria-pressed={false} aria-label="Reconciled" title="Reconciled" onClick={() => update((p) => patchCase(p, c.id, { reconciled: true }), 'Reconciled')}><Check /></button>
                </li>
              ))}</ul>
            </div>
          )
        })}
        {chosen.length > 0 && (
          <div className="action-bar">
            <span className="grow">{count(chosen.length)} selected</span>
            <button type="button" className="button" onClick={() => { update((p) => cancelCases(p, chosen.map((c) => c.id)), `${count(chosen.length)} moved to Cancelled F/U`); setPicked(new Set()) }}>Cancelled F/U</button>
            <button type="button" className="button primary" onClick={() => { update((p) => chosen.reduce((next, c) => patchCase(next, c.id, { reconciled: true }), p), `${count(chosen.length)} reconciled`); setPicked(new Set()) }}>Reconcile</button>
          </div>
        )}
      </section>

      <section>
        <h2 className="section-title">Cancelled F/U <span className="count">{cancelled.length}</span></h2>
        {!cancelled.length && <p className="lead">Cases that did not happen go here, so you can follow up with the surgeon.</p>}
        <ul className="group">{cancelled.map((c) => (
          <li key={c.cancelledFuId} className="case cancelled">
            <div className="case-main">
              <span className="case-time">{formatDay(c.originalDateKey || c.date)}</span>
              <span className="case-text"><strong>{c.surgeon}</strong><span>{c.procedure}</span><span className="quiet">{c.facility}</span>{c.notes && <span className="note">{c.notes}</span>}</span>
            </div>
            <button type="button" className="icon-button" aria-label={`Put ${c.surgeon} back on the planner`} title="Put back on the planner" onClick={() => update((p) => restoreCancelled(p, c.cancelledFuId), 'Back on the planner')}><RotateCcw /></button>
            <button type="button" className="icon-button" aria-label={`Remove ${c.surgeon} from this list`} title="Followed up, remove" onClick={() => update((p) => ({ ...p, cancelled: without(p.cancelled, c.cancelledFuId) }), 'Removed from Cancelled F/U')}><Trash2 /></button>
          </li>
        ))}</ul>
      </section>
    </div>
  )
}

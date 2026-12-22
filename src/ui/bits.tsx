import { Check, Zap } from 'lucide-react'
import type { ReactNode } from 'react'
import { facilityNames, patchCase } from '../lib/planner'
import { isAddOn, stateOf, STATE_NAMES } from '../lib/stats'
import { todayKey } from '../lib/dates'
import type { Case } from '../lib/types'
import { showToast, update, usePlanner } from '../state/store'
import { useApp } from './app-context'

export const Pip = ({ item }: { item: Case }) => <i className={`pip ${stateOf(item)}`} aria-hidden />

export function Toggle({ label, checked, onChange, hint }: { label: string; checked: boolean; onChange: (on: boolean) => void; hint?: string }) {
  return (
    <label className="toggle">
      <span>{label}{hint && <small>{hint}</small>}</span>
      <input type="checkbox" role="switch" checked={checked} onChange={(e) => onChange(e.target.checked)} />
    </label>
  )
}

export function Segmented<T extends string>({ label, value, options, onChange }: { label: string; value: T; options: { value: T; label: string }[]; onChange: (value: T) => void }) {
  return (
    <div className="segmented" role="group" aria-label={label}>
      {options.map((o) => <button key={o.value} type="button" aria-pressed={o.value === value} onClick={() => onChange(o.value)}>{o.label}</button>)}
    </div>
  )
}

export function FacilityFilter() {
  const planner = usePlanner()
  const { facility, setFacility } = useApp()
  const names = facilityNames(planner)
  if (names.length < 2) return null
  return (
    <select className="filter" aria-label="Hospital" value={facility} onChange={(e) => setFacility(e.target.value)}>
      <option value="">All hospitals</option>
      {names.map((name) => <option key={name}>{name}</option>)}
    </select>
  )
}

export const Empty = ({ title, children }: { title: string; children?: ReactNode }) => (
  <div className="empty"><h3>{title}</h3>{children}</div>
)

function setReconciled(c: Case) {
  const on = !c.reconciled
  update((p) => patchCase(p, c.id, { reconciled: on }), on && c.date > todayKey() ? 'Reconciled, though this case has not happened yet' : on ? 'Reconciled' : 'No longer reconciled')
}
function setFastTracked(c: Case) {
  update((p) => patchCase(p, c.id, { fastTracking: !c.fastTracking }))
  if (c.fastTracking) showToast('No longer fast tracked', { undo: () => update((p) => patchCase(p, c.id, { fastTracking: true })) })
}

export function CaseRow({ item, showDate, showFacility }: { item: Case; showDate?: string; showFacility?: boolean }) {
  const { openCase } = useApp()
  const state = stateOf(item)
  return (
    <li className={`case ${state}`}>
      <button type="button" className="case-main" onClick={() => openCase(item)}>
        <span className="case-time">{showDate && <b>{showDate}</b>}{item.time || 'No time'}</span>
        <span className="case-text">
          <strong>{item.surgeon || 'No surgeon'}</strong>
          <span>{item.procedure || 'No procedure'}</span>
          {isAddOn(item) && <span className="add-on">Add on</span>}
          {showFacility && <span className="quiet">{item.facility}</span>}
          {item.notes && <span className="note">{item.notes}</span>}
        </span>
        <span className="sr-only">{STATE_NAMES[state]}</span>
      </button>
      <button type="button" className="mark fast" aria-pressed={item.fastTracking} aria-label="Fast tracked" title="Fast tracked" onClick={() => setFastTracked(item)}><Zap /></button>
      <button type="button" className="mark done" aria-pressed={item.reconciled} aria-label="Reconciled" title="Reconciled" onClick={() => setReconciled(item)}><Check /></button>
    </li>
  )
}

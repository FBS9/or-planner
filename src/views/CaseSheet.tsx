import { CalendarPlus, CircleSlash, Minus, Plus, Trash2 } from 'lucide-react'
import { useState } from 'react'
import { formatDay } from '../lib/dates'
import { cancelCases, copyToNextWeek, deleteCases, facilityNames, isGrowthSurgeon, newId, procedureSuggestions, putCases, putSurgeon, surgeonKey, surgeonsAt } from '../lib/planner'
import { isAddOn } from '../lib/stats'
import { tidyTime } from '../lib/time'
import type { Case } from '../lib/types'
import { showToast, update, usePlanner } from '../state/store'
import { Toggle } from '../ui/bits'
import { Combobox } from '../ui/Combobox'
import { Sheet } from '../ui/Sheet'

const changed = (a: Case, b: Case) => JSON.stringify(a) !== JSON.stringify(b)

export function CaseSheet({ item, isNew, onClose }: { item: Case; isNew: boolean; onClose: () => void }) {
  const planner = usePlanner()
  const [start, setStart] = useState(item)
  const [draft, setDraft] = useState(item)
  const [count, setCount] = useState(1)
  const [problem, setProblem] = useState('')
  const [asking, setAsking] = useState(false)
  const patch = (values: Partial<Case>) => { setDraft((d) => ({ ...d, ...values }) as Case); setProblem(''); setAsking(false) }

  const roster = surgeonsAt(planner, draft.facility)
  const surgeonOptions = (draft.facility && roster.length ? roster : surgeonsAt(planner, ''))
    .map((s) => ({ value: s.name, detail: draft.facility ? s.subspecialty : s.facility, key: surgeonKey(s.facility, s.name) }))

  const pickSurgeon = (name: string, facility?: string) => {
    const at = Object.values(planner.surgeons).filter((s) => s.name === name).map((s) => s.facility)
    patch({ surgeon: name, growth: isGrowthSurgeon(planner, name), ...(!draft.facility && (facility || at.length === 1) ? { facility: facility ?? at[0] } : {}) })
  }

  const save = (another = false) => {
    const facility = draft.facility.trim()
    const surgeon = draft.surgeon.trim()
    if (!facility) return setProblem('Choose a hospital.')
    if (!draft.date) return setProblem('Choose a date.')
    if (!surgeon && !draft.procedure.trim()) return setProblem('Add a surgeon or a procedure.')
    const ready: Case = { ...draft, facility, surgeon, procedure: draft.procedure.trim(), time: tidyTime(draft.time), notes: draft.notes.trim() }
    const copies = isNew ? Array.from({ length: count }, (_, i) => ({ ...ready, id: i ? newId() : ready.id })) : [ready]
    update((p) => {
      let next = p
      if (surgeon && !p.surgeons[surgeonKey(facility, surgeon)]) {
        const known = Object.values(p.surgeons).find((s) => s.name === surgeon)
        next = putSurgeon(next, { facility, name: surgeon, subspecialty: known?.subspecialty ?? '' })
      } else if (!p.facilities[facility]) next = { ...next, facilities: { ...next.facilities, [facility]: true } }
      return putCases(next, copies)
    }, isNew ? (count > 1 ? `${count} cases added to ${formatDay(ready.date)}` : `Case added to ${formatDay(ready.date)}`) : 'Case saved')
    if (!another) return onClose()
    const fresh = { ...ready, id: newId(), time: '', procedure: '', notes: '', fastTracking: false, reconciled: false }
    setStart(fresh)
    setDraft(fresh)
    setCount(1)
  }

  const leave = () => (changed(start, draft) && !asking ? setAsking(true) : onClose())

  return (
    <Sheet title={isNew ? 'Add a case' : 'Edit case'} onClose={leave} footer={
      asking ? (
        <>
          <p className="grow">Leave without saving your changes?</p>
          <button type="button" className="button" onClick={onClose}>Discard</button>
          <button type="button" className="button primary" onClick={() => save()}>Save</button>
        </>
      ) : (
        <>
          {problem && <p className="problem grow" role="alert">{problem}</p>}
          {isNew && <button type="button" className="button" onClick={() => save(true)}>Save and add another</button>}
          <button type="button" className="button primary" onClick={() => save()}>Save</button>
        </>
      )
    }>
      <form onSubmit={(e) => { e.preventDefault(); save() }}>
        <button type="submit" hidden />
        <div className="field-row">
          <div className="field"><label htmlFor="case-date">Date</label><input id="case-date" type="date" value={draft.date} onChange={(e) => patch({ date: e.target.value })} /></div>
          <div className="field"><label htmlFor="case-time">Time</label>
            <input id="case-time" value={draft.time} placeholder="7:30" autoComplete="off" onChange={(e) => patch({ time: e.target.value })} onBlur={() => { const time = tidyTime(draft.time); if (time !== draft.time) patch({ time }) }} /></div>
        </div>
        <Combobox label="Hospital" value={draft.facility} options={facilityNames(planner).map((value) => ({ value }))} onChange={(facility) => patch({ facility })} />
        <Combobox label="Surgeon" value={draft.surgeon} options={surgeonOptions} onChange={(name) => pickSurgeon(name)} onPick={(o) => pickSurgeon(o.value, o.key?.split('\u0001')[0])} />
        <Combobox label="Procedure" value={draft.procedure} options={procedureSuggestions(planner, draft.facility, draft.surgeon).map((value) => ({ value }))} onChange={(procedure) => patch({ procedure })} />
        <div className="toggles">
          <Toggle label="Fast tracked" hint={isAddOn(draft) ? 'Add on. Salesforce had this case with no matching fast track.' : 'Entered in Salesforce before the case'} checked={draft.fastTracking} onChange={(fastTracking) => patch({ fastTracking })} />
          <Toggle label="Reconciled" hint="Completed in Salesforce" checked={draft.reconciled} onChange={(reconciled) => patch({ reconciled })} />
          <Toggle label="Growth" checked={draft.growth} onChange={(growth) => patch({ growth })} />
        </div>
        <div className="field"><label htmlFor="case-notes">Notes</label><textarea id="case-notes" rows={2} value={draft.notes} onChange={(e) => patch({ notes: e.target.value })} /></div>
        {isNew ? (
          <div className="stepper">
            <span>How many of this case</span>
            <button type="button" className="icon-button" aria-label="One fewer" disabled={count === 1} onClick={() => setCount(count - 1)}><Minus /></button>
            <output>{count}</output>
            <button type="button" className="icon-button" aria-label="One more" disabled={count === 12} onClick={() => setCount(count + 1)}><Plus /></button>
          </div>
        ) : (
          <div className="sheet-actions">
            <button type="button" onClick={() => {
              const copy = copyToNextWeek(draft)
              update((p) => putCases(p, [copy]))
              showToast(`Copied to ${formatDay(copy.date)}`, { undo: () => update((p) => deleteCases(p, [copy.id])) })
              onClose()
            }}><CalendarPlus />Copy to next week</button>
            <button type="button" onClick={() => { update((p) => cancelCases(p, [item.id]), 'Moved to Cancelled F/U'); onClose() }}><CircleSlash />Move to Cancelled F/U</button>
            <button type="button" className="danger" onClick={() => { update((p) => deleteCases(p, [item.id]), 'Case deleted'); onClose() }}><Trash2 />Delete</button>
          </div>
        )}
      </form>
    </Sheet>
  )
}

import { Check, ChevronDown, ImageUp, LoaderCircle, RotateCcw, TriangleAlert, X } from 'lucide-react'
import { useMemo, useRef, useState } from 'react'
import { formatDay } from '../lib/dates'
import type { Evidence, Item, ShotKind } from '../lib/match/resolve'
import { cancelCases, facilityNames, surgeonsAt } from '../lib/planner'
import type { Case } from '../lib/types'
import { addDemoShots, addFiles, applyReady, clearImport, currentPlan, decideAll, patchFix, patchShot, removeUpload, retry, setFix, useImport, type Upload } from '../state/import'
import { isDemo, update, usePlanner } from '../state/store'
import { useSync } from '../state/sync'
import { useApp } from '../ui/app-context'
import { Combobox } from '../ui/Combobox'

const KINDS: Record<ShotKind, string> = { scheduled: 'Fast tracked cases', auto: 'Auto Reconciled Cases', history: 'Procedures', unknown: 'Not recognized' }
const cases = (n: number) => (n === 1 ? '1 case' : `${n} cases`)

export function Import() {
  const planner = usePlanner()
  const state = useImport()
  const sync = useSync()
  const { go } = useApp()
  const picker = useRef<HTMLInputElement>(null)
  const [over, setOver] = useState(false)
  const plan = useMemo(() => currentPlan(planner, state), [planner, state])
  const signedIn = sync.email !== ''

  const check = plan.items.filter((i) => i.state === 'check')
  const ready = plan.items.filter((i) => i.state === 'ready')
  const skipped = plan.items.filter((i) => i.state === 'skip')
  const busy = state.uploads.some((u) => u.status === 'reading')
  const tally = (action: Item['action'], word: string) => { const n = ready.filter((i) => i.action === action).length; return n ? `${n} ${word}` : '' }
  const summary = [tally('reconcile', 'to reconcile'), tally('add', 'to add'), tally('fastTrack', 'to mark fast tracked'), tally('cancel', 'to cancel')].filter(Boolean).join(', ')
  // The same question many times over gets one answer.
  const sameQuestion = Object.entries(Object.groupBy(check.filter((i) => i.action === 'add' && !i.match && !i.options.length && i.reading.date && i.reading.facility.name), (i) => i.reason)).filter(([, list]) => list!.length > 2) as [string, Item[]][]

  return (
    <section className="import">
      {!signedIn && !isDemo ? (
        <div className="notice"><p>Sign in to read screenshots. It uses the same account as cloud sync.</p><button type="button" className="button primary" onClick={() => go('setup')}>Go to sign in</button></div>
      ) : (
        <button type="button" className={`drop${over ? ' over' : ''}${state.uploads.length ? ' compact' : ''}`}
          onClick={() => (isDemo ? addDemoShots() : picker.current?.click())}
          onDragOver={(e) => { e.preventDefault(); setOver(true) }} onDragLeave={() => setOver(false)}
          onDrop={(e) => { e.preventDefault(); e.stopPropagation(); setOver(false); if (!isDemo) addFiles(e.dataTransfer.files) }}>
          <ImageUp />
          <strong>{isDemo ? 'Load sample screenshots' : 'Choose, drop or paste screenshots'}</strong>
          {!state.uploads.length && <span>Fast tracked cases (Salesforce calls that list Scheduled Procedures), Procedures, or Auto Reconciled Cases. Finished cases are paired with the ones you fast tracked.</span>}
        </button>
      )}
      <input ref={picker} type="file" accept="image/*" multiple hidden onChange={(e) => { addFiles(e.target.files!); e.target.value = '' }} />

      {state.uploads.length > 0 && <div className="shots-head"><h2>{state.uploads.length === 1 ? '1 screenshot' : `${state.uploads.length} screenshots`}</h2><button type="button" className="button small" onClick={clearImport}>Clear</button></div>}
      {state.uploads.length > 0 && <ul className="shots">{state.uploads.map((u) => <ShotRow key={u.id} upload={u} />)}</ul>}

      {check.length > 0 && (
        <section>
          <h2 className="section-title attention">Needs your answer <span className="count">{check.length}</span></h2>
          {sameQuestion.map(([reason, list]) => (
            <div key={reason} className="notice"><p>{cases(list.length)} with the same question: {reason}</p><button type="button" className="button" onClick={() => decideAll(list)}>Add all {list.length}</button></div>
          ))}
          <ul className="questions">{check.map((item) => <Question key={item.id} item={item} />)}</ul>
        </section>
      )}

      {ready.length > 0 && (
        <section>
          <h2 className="section-title">Ready <span className="count">{ready.length}</span></h2>
          <p className="lead">Each row is one case from your screenshots. Nothing changes in your planner until you tap Apply.</p>
          <ul className="pairs"><PairHeads />{ready.map((item) => <Pair key={item.id} item={item} />)}</ul>
        </section>
      )}

      {plan.notInSalesforce.length > 0 && !busy && <Missing list={plan.notInSalesforce} />}

      {skipped.length > 0 && (
        <details className="skipped">
          <summary>Nothing to do <span className="count">{skipped.length}</span><ChevronDown /></summary>
          <ul className="pairs"><PairHeads />{skipped.map((item) => <Pair key={item.id} item={item} />)}</ul>
        </details>
      )}

      {ready.length > 0 && (
        <div className="action-bar">
          <p className="grow"><strong>{summary}</strong>{check.length > 0 && <small>{check.length === 1 ? '1 still needs' : `${check.length} still need`} your answer. You can apply these first.</small>}</p>
          <button type="button" className="button primary" disabled={busy} onClick={applyReady}>{busy ? 'Still reading' : `Apply ${ready.length}`}</button>
        </div>
      )}
      {!busy && state.uploads.some((u) => u.shot && u.shot.kind !== 'unknown') && !ready.length && !check.length && (
        <div className="notice good"><Check /><p>Your planner matches these screenshots.</p><button type="button" className="button" onClick={clearImport}>Done</button></div>
      )}
    </section>
  )
}

function ShotRow({ upload: u }: { upload: Upload }) {
  const planner = usePlanner()
  const names = facilityNames(planner)
  const shot = u.shot
  const short = shot && shot.visibleRowCount !== shot.rows.length
  return (
    <li className={`shot ${u.status}`}>
      {u.preview ? <a href={u.preview} target="_blank" rel="noreferrer" aria-label={`Open ${u.name}`}><img src={u.preview} alt="" /></a> : <span className="shot-blank" />}
      <div className="grow">
        <strong>{shot ? KINDS[shot.kind] : u.name}</strong>
        {u.status === 'reading' && <span className="quiet"><LoaderCircle className="spin" />Reading</span>}
        {u.status === 'failed' && <span className="problem">{u.error}</span>}
        {shot && shot.kind !== 'unknown' && <span className="quiet">{shot.rows.length === 1 ? '1 row' : `${shot.rows.length} rows`}{shot.accountName && ` from ${shot.accountName}`}</span>}
        {shot?.kind === 'unknown' && <span className="problem">This does not look like one of the three Salesforce lists.</span>}
        {short && <span className="problem"><TriangleAlert />{shot.visibleRowCount} rows are visible but {shot.rows.length} were read. Compare them, or try again.</span>}
        {shot?.kind === 'history' && !shot.scheduledColumnVisible && <span className="quiet">The Scheduled Start Date column, which shows what was fast tracked, is not in the picture. New cases are marked as add ons.</span>}
        {shot?.kind === 'history' && names.length > 1 && (!shot.accountName || shot.facility || !names.includes(shot.accountName)) && (
          <select className="filter" aria-label="Hospital for this screenshot" value={shot.facility ?? ''} onChange={(e) => patchShot(u.id, { facility: e.target.value || undefined })}>
            <option value="">{shot.accountName ? `Match “${shot.accountName}” for me` : 'Work out the hospital from the surgeons'}</option>
            {names.map((name) => <option key={name}>{name}</option>)}
          </select>
        )}
      </div>
      {u.file && u.status !== 'reading' && <button type="button" className="icon-button" aria-label="Read again" title="Read again" onClick={() => retry(u.id)}><RotateCcw /></button>}
      <button type="button" className="icon-button" aria-label="Remove screenshot" title="Remove" onClick={() => removeUpload(u.id)}><X /></button>
    </li>
  )
}

const LABELS = { reconcile: 'Reconcile', add: 'Add', fastTrack: 'Mark fast tracked', cancel: 'Move to Cancelled F/U', skip: 'Skip' }

/** The Salesforce row as it was read. */
function FromSalesforce({ item }: { item: Item }) {
  const { reading, row } = item
  const unclear = (field: Item['row']['unclear'][number], value: string) => (item.row.unclear.includes(field) ? <mark title="Hard to read">{value || '?'}</mark> : value)
  return (
    <div className="side">
      <span className="side-when">{unclear('date', reading.date ? formatDay(reading.date) : row.date || 'No date')}{reading.time && <> {unclear('time', reading.time)}</>}</span>
      <strong>{unclear('surgeon', reading.surgeon.name || 'No surgeon')}</strong>
      <span>{unclear('procedure', row.procedure || 'No procedure')}</span>
      <span className="quiet">{reading.facility.name || row.hospital || 'No hospital'}</span>
    </div>
  )
}

function FromPlanner({ item: c, differences = [], pair }: { item: Case; differences?: Evidence['differences']; pair?: boolean }) {
  const show = (field: Evidence['differences'][number], value: string) => (differences.includes(field) ? <mark>{value}</mark> : value)
  return (
    <div className={`side${pair && !differences.length ? ' same' : ''}`}>
      <span className="side-when">{show('date', formatDay(c.date))} {show('time', c.time || 'no time')}</span>
      <strong>{show('surgeon', c.surgeon || 'No surgeon')}</strong>
      <span>{show('procedure', c.procedure || 'No procedure')}</span>
      <span className="quiet">{show('hospital', c.facility)}{c.fastTracking ? ', fast tracked' : ''}{c.reconciled ? ', reconciled' : ''}</span>
    </div>
  )
}

/** Finished or under way in Salesforce, with no fast track behind it. */
const addsOn = (item: Item) => (item.action === 'add' || item.action === 'reconcile') && item.shot.kind !== 'scheduled' && !item.fastTracking && !item.match?.case.fastTracking

const PairHeads = () => <li className="pair-heads" aria-hidden><span>In Salesforce</span><span>What Apply does</span><span>In your planner now</span></li>

function Pair({ item }: { item: Item }) {
  const [open, setOpen] = useState(false)
  if (open) return <Question item={item} onClose={() => setOpen(false)} />
  return (
    <li className={`pair ${item.state === 'skip' ? 'skip' : item.action}`}>
      <FromSalesforce item={item} />
      <div className="pair-link"><b>{item.action === 'add' && addsOn(item) ? 'Add on' : LABELS[item.action]}</b><small>{item.reason}</small></div>
      {item.match ? <FromPlanner item={item.match.case} differences={item.match.differences} pair /> : <div className="side none">{item.state === 'skip' ? '' : <>Not there yet. It will be added{item.fastTracking && ' as fast tracked'}{addsOn(item) && ' as an add on'}{item.reconciled && ' and reconciled'}.</>}</div>}
      <button type="button" className="button small" onClick={() => setOpen(true)}>Change</button>
    </li>
  )
}

function Question({ item, onClose }: { item: Item; onClose?: () => void }) {
  const planner = usePlanner()
  const [editing, setEditing] = useState(false)
  const { reading, row, shot, fix } = item
  const decide = (values: Parameters<typeof patchFix>[1]) => { patchFix(item.id, values); onClose?.() }
  // The planner side of a match made earlier in this same import is not saved yet.
  const options = item.options.slice(0, 4)
  const matchAction = item.action === 'add' || item.action === 'skip'
    ? (shot.kind === 'scheduled' ? 'fastTrack' : reading.status === 'cancelled' ? 'cancel' : 'reconcile') as Item['action'] : item.action
  const canAdd = Boolean(reading.date && reading.facility.name)
  const needsHospital = !reading.facility.name || reading.facility.how === 'unsure'
  const needsSurgeon = reading.surgeon.how === 'unsure'

  return (
    <li className="question">
      <div className="question-top">
        <FromSalesforce item={item} />
        <span className="tag">{shot.kind === 'auto' ? 'Auto reconciled' : row.status || KINDS[shot.kind]}{row.scheduled && ', fast tracked'}</span>
      </div>
      <p className="why">{item.reason}</p>

      {needsHospital && (
        <div className="choices" role="group" aria-label="Hospital">
          {(reading.facility.options.length ? reading.facility.options : facilityNames(planner)).map((name) => (
            <button key={name} type="button" className="chip" onClick={() => (shot.kind === 'history' && !row.hospital ? patchShot(shot.id, { facility: name }) : patchFix(item.id, { facility: name }))}>{name}</button>
          ))}
        </div>
      )}
      {!needsHospital && needsSurgeon && (
        <div className="choices" role="group" aria-label="Surgeon">
          {reading.surgeon.options.map((name) => <button key={name} type="button" className="chip" onClick={() => patchFix(item.id, { surgeon: name })}>{name}</button>)}
          <button type="button" className="chip" onClick={() => patchFix(item.id, { surgeon: row.surgeon })}>Someone new: {row.surgeon}</button>
        </div>
      )}

      {options.length > 0 && (
        <><p className="options-title">In your planner now</p><ul className="options">
          {options.map((o) => (
            <li key={o.case.id}>
              <FromPlanner item={o.case} differences={o.differences} />
              <button type="button" className={`button${o.case.id === item.match?.case.id ? ' primary' : ''}`} onClick={() => decide({ action: matchAction, caseId: o.case.id })}>
                {matchAction === 'cancel' ? 'Move to Cancelled F/U' : 'Same case'}
              </button>
            </li>
          ))}
        </ul></>
      )}

      {editing && (
        <div className="fixes">
          <div className="field"><label htmlFor={`d-${item.id}`}>Date</label><input id={`d-${item.id}`} type="date" value={reading.date} onChange={(e) => patchFix(item.id, { date: e.target.value })} /></div>
          <Combobox label="Hospital" value={fix.facility ?? reading.facility.name} options={facilityNames(planner).map((value) => ({ value }))} onChange={(facility) => patchFix(item.id, { facility })} />
          <Combobox label="Surgeon" value={fix.surgeon ?? reading.surgeon.name} options={surgeonsAt(planner, reading.facility.name in planner.facilities ? reading.facility.name : '').map((s) => ({ value: s.name, key: `${s.facility}${s.name}` }))} onChange={(surgeon) => patchFix(item.id, { surgeon })} />
          <Combobox label="Procedure" value={fix.procedure ?? reading.procedure.name} options={[...new Set(Object.values(planner.cases).map((c) => c.procedure))].sort().map((value) => ({ value }))} onChange={(procedure) => patchFix(item.id, { procedure })} />
        </div>
      )}

      <div className="question-actions">
        <button type="button" className={`button${!options.length && canAdd ? ' primary' : ''}`} disabled={!canAdd} onClick={() => decide({ action: 'add', caseId: undefined })}>
          {options.length ? 'Different case, add it' : `Add${item.fastTracking ? ' as fast tracked' : item.shot.kind !== 'scheduled' ? ' as an add on' : ''}${item.reconciled ? ' and reconciled' : ''}`}
        </button>
        <button type="button" className="button" onClick={() => decide({ action: 'skip', caseId: undefined })}>Skip</button>
        <button type="button" className="button quiet-button" onClick={() => setEditing(!editing)}>{editing ? 'Hide details' : 'Fix details'}</button>
        {item.decided && <button type="button" className="button quiet-button" onClick={() => { setFix(item.id, null); onClose?.() }}>Undo my change</button>}
        {onClose && <button type="button" className="button quiet-button" onClick={onClose}>Close</button>}
      </div>
    </li>
  )
}

function Missing({ list }: { list: Case[] }) {
  const [picked, setPicked] = useState<Set<string>>(new Set())
  const chosen = list.filter((c) => picked.has(c.id))
  return (
    <section>
      <h2 className="section-title">Fast tracked, but not in these screenshots <span className="count">{list.length}</span></h2>
      <p className="lead">The hospital and dates are covered, but Salesforce does not list these. They may have been cancelled or moved.</p>
      <ul className="group">{list.map((c) => (
        <li key={c.id} className="case overdue pickable">
          <input type="checkbox" id={`m-${c.id}`} checked={picked.has(c.id)} onChange={() => setPicked((now) => { const next = new Set(now); next.has(c.id) ? next.delete(c.id) : next.add(c.id); return next })} />
          <label className="case-main" htmlFor={`m-${c.id}`}><span className="case-time"><b>{formatDay(c.date)}</b>{c.time || 'No time'}</span><span className="case-text"><strong>{c.surgeon}</strong><span>{c.procedure}</span><span className="quiet">{c.facility}</span></span></label>
        </li>
      ))}</ul>
      {chosen.length > 0 && <button type="button" className="button" onClick={() => { update((p) => cancelCases(p, chosen.map((c) => c.id)), `${cases(chosen.length)} moved to Cancelled F/U`); setPicked(new Set()) }}>Move {chosen.length} to Cancelled F/U</button>}
    </section>
  )
}

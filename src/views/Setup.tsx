import { Download, Pencil, Plus, Table2, Trash2, Upload } from 'lucide-react'
import { useRef, useState } from 'react'
import { todayKey } from '../lib/dates'
import { merge3 } from '../lib/merge'
import { addFacility, addProcedure, editSurgeon, facilityNames, fromSnapshot, hideProcedure, isGrowthSurgeon, isSnapshot, procedureRoster, putSurgeon, removeFacility, removeSurgeon, renameFacility, renameProcedure, setGrowthSurgeon, surgeonsAt, toSnapshot, type ProcedureEntry } from '../lib/planner'
import { download } from '../lib/share'
import { toCsv } from '../lib/stats'
import type { Surgeon } from '../lib/types'
import { getPlanner, getTheme, isDemo, keepRestorePoint, restorePoints, setPlanner, setTheme, showToast, update, usePlanner, type Theme } from '../state/store'
import { signIn, signOut, syncNow, useSync } from '../state/sync'
import { Segmented } from '../ui/bits'
import { Combobox } from '../ui/Combobox'
import { Sheet } from '../ui/Sheet'

const SPECIALTIES = ['General Surgery', 'Gynecology', 'Urology', 'Thoracic', 'Colorectal', 'Bariatric']

export function Setup() {
  const planner = usePlanner()
  const [theme, pickTheme] = useState<Theme>(getTheme())
  return (
    <div className="page setup">
      <header className="bar"><h1>Setup</h1></header>
      <Account />
      <Hospitals />
      <Procedures />
      <section>
        <h2 className="section-title">Display</h2>
        <div className="setting"><span>Appearance</span><Segmented label="Appearance" value={theme} onChange={(value) => { setTheme(value); pickTheme(value) }} options={[{ value: 'system', label: 'Match device' }, { value: 'light', label: 'Light' }, { value: 'dark', label: 'Dark' }]} /></div>
        <div className="setting"><span>Week starts on</span><Segmented label="Week starts on" value={planner.weekStartDay === 'Monday' ? 'Monday' : 'Sunday'} onChange={(weekStartDay) => update((p) => ({ ...p, weekStartDay }))} options={[{ value: 'Sunday', label: 'Sunday' }, { value: 'Monday', label: 'Monday' }]} /></div>
      </section>
      <Backups />
    </div>
  )
}

function Account() {
  const sync = useSync()
  const [email, setEmail] = useState('')
  const [password, setPassword] = useState('')
  const [message, setMessage] = useState('')
  const [busy, setBusy] = useState(false)
  const submit = async (create: boolean) => {
    if (!email.trim() || !password) return setMessage('Enter your email and password.')
    setBusy(true)
    setMessage(await signIn(email.trim(), password, create))
    setBusy(false)
    setPassword('')
  }
  const states = { off: '', 'signed-out': '', syncing: 'Saving to the cloud', synced: 'Everything is saved to the cloud', offline: 'Offline. Changes will sync when you are back online.', error: sync.error }
  return (
    <section>
      <h2 className="section-title">Account</h2>
      {isDemo ? <p className="lead">This is a demo with invented cases. Nothing here touches your planner. <a href="/">Open your planner</a></p>
        : sync.status === 'off' ? <p className="lead">Cloud sync is not set up for this copy of the app. Your planner is saved on this device.</p>
        : sync.email ? (
          <div className="setting">
            <span>{sync.email}<small className={sync.status === 'error' ? 'problem' : ''}>{states[sync.status]}</small></span>
            <span className="row"><button type="button" className="button" onClick={syncNow}>Sync now</button><button type="button" className="button" onClick={signOut}>Sign out</button></span>
          </div>
        ) : (
          <form className="sign-in" onSubmit={(e) => { e.preventDefault(); void submit(false) }}>
            <p className="lead">Sign in to keep your phone and computer in step, and to read Salesforce screenshots. Use the same account as before.</p>
            <div className="field"><label htmlFor="email">Email</label><input id="email" type="email" autoComplete="username" value={email} onChange={(e) => setEmail(e.target.value)} /></div>
            <div className="field"><label htmlFor="password">Password</label><input id="password" type="password" autoComplete="current-password" value={password} onChange={(e) => setPassword(e.target.value)} /></div>
            {message && <p className="problem" role="alert">{message}</p>}
            <div className="row"><button type="submit" className="button primary" disabled={busy}>{busy ? 'Signing in' : 'Sign in'}</button><button type="button" className="button" disabled={busy} onClick={() => submit(true)}>Create account</button></div>
          </form>
        )}
    </section>
  )
}

function Hospitals() {
  const planner = usePlanner()
  const names = facilityNames(planner)
  const [surgeon, setSurgeon] = useState<{ before: Surgeon | null; draft: Surgeon } | null>(null)
  const [hospital, setHospital] = useState<{ before: string; name: string } | null>(null)
  const [problem, setProblem] = useState('')

  const saveSurgeon = () => {
    const { before, draft } = surgeon!
    const after = { ...draft, name: draft.name.trim(), subspecialty: draft.subspecialty.trim() }
    if (!after.name) return setProblem('Enter a name.')
    if (before?.name !== after.name && surgeonsAt(planner, after.facility).some((s) => s.name === after.name)) return setProblem(`${after.name} is already at this hospital.`)
    update((p) => (before ? editSurgeon(p, before, after) : putSurgeon(p, after)), before ? 'Surgeon saved' : 'Surgeon added')
    setSurgeon(null)
  }
  const saveHospital = () => {
    const { before, name } = hospital!
    const next = name.trim()
    if (!next) return setProblem('Enter a name.')
    if (next !== before && names.includes(next)) return setProblem('That hospital is already on the list.')
    if (next !== before) update((p) => (before ? renameFacility(p, before, next) : addFacility(p, next)), before ? 'Hospital renamed' : 'Hospital added')
    setHospital(null)
  }

  return (
    <section>
      <div className="section-head"><h2 className="section-title">Hospitals and surgeons</h2><button type="button" className="button" onClick={() => { setProblem(''); setHospital({ before: '', name: '' }) }}><Plus />Hospital</button></div>
      <p className="lead">New cases for General Surgery count as growth. Turn it on for other surgeons here.</p>
      {names.map((name) => {
        const roster = surgeonsAt(planner, name)
        return (
          <details key={name} className="roster">
            <summary><span>{name}</span><span className="quiet">{roster.length === 1 ? '1 surgeon' : `${roster.length} surgeons`}</span></summary>
            <ul>{roster.map((s) => {
              const automatic = isGrowthSurgeon({ ...planner, growthSurgeons: {} }, s.name)
              return (
                <li key={s.name}>
                  <button type="button" className="roster-name" onClick={() => { setProblem(''); setSurgeon({ before: s, draft: s }) }}><strong>{s.name}</strong><span className="quiet">{s.subspecialty || 'No specialty'}</span></button>
                  <button type="button" className="chip" aria-pressed={isGrowthSurgeon(planner, s.name)} disabled={automatic} title={automatic ? 'General Surgery always counts as growth' : ''} onClick={() => update((p) => setGrowthSurgeon(p, s.name, !p.growthSurgeons[s.name]))}>Growth</button>
                </li>
              )
            })}</ul>
            <div className="row">
              <button type="button" className="button small" onClick={() => { setProblem(''); setSurgeon({ before: null, draft: { facility: name, name: '', subspecialty: '' } }) }}><Plus />Surgeon</button>
              <button type="button" className="button small" onClick={() => { setProblem(''); setHospital({ before: name, name }) }}><Pencil />Rename</button>
              <button type="button" className="button small" onClick={() => update((p) => removeFacility(p, name), `${name} removed. Its cases stay on the planner.`)}><Trash2 />Remove</button>
            </div>
          </details>
        )
      })}
      {surgeon && (
        <Sheet title={surgeon.before ? 'Edit surgeon' : 'Add a surgeon'} onClose={() => setSurgeon(null)} footer={<>
          {problem && <p className="problem grow" role="alert">{problem}</p>}
          {surgeon.before && <button type="button" className="button danger" onClick={() => { const s = surgeon.before!; update((p) => removeSurgeon(p, s), `${s.name} removed from ${s.facility}. Their cases stay.`); setSurgeon(null) }}>Remove</button>}
          <button type="button" className="button primary" onClick={saveSurgeon}>Save</button></>}>
          <p className="quiet">{surgeon.draft.facility}</p>
          <div className="field"><label htmlFor="surgeon-name">Name</label><input id="surgeon-name" autoComplete="off" value={surgeon.draft.name} onChange={(e) => setSurgeon({ ...surgeon, draft: { ...surgeon.draft, name: e.target.value } })} /></div>
          <Combobox label="Specialty" value={surgeon.draft.subspecialty} options={[...new Set([...SPECIALTIES, ...Object.values(planner.surgeons).map((s) => s.subspecialty).filter(Boolean)])].map((value) => ({ value }))} onChange={(subspecialty) => setSurgeon({ ...surgeon, draft: { ...surgeon.draft, subspecialty } })} />
          {surgeon.before && surgeon.before.name !== surgeon.draft.name.trim() && <p className="quiet">Cases at this hospital will change to the new name.</p>}
        </Sheet>
      )}
      {hospital && (
        <Sheet title={hospital.before ? 'Rename hospital' : 'Add a hospital'} onClose={() => setHospital(null)} footer={<>{problem && <p className="problem grow" role="alert">{problem}</p>}<button type="button" className="button primary" onClick={saveHospital}>Save</button></>}>
          <div className="field"><label htmlFor="hospital-name">Name, as Salesforce shows it</label><input id="hospital-name" autoComplete="off" value={hospital.name} onChange={(e) => setHospital({ ...hospital, name: e.target.value })} /></div>
        </Sheet>
      )}
    </section>
  )
}

function Procedures() {
  const planner = usePlanner()
  const [query, setQuery] = useState('')
  const [edit, setEdit] = useState<{ entry: ProcedureEntry | null; name: string; specialty: string } | null>(null)
  const roster = procedureRoster(planner)
  const shown = roster.filter((p) => `${p.procedure} ${p.specialty}`.toLowerCase().includes(query.trim().toLowerCase()))
  const save = () => {
    const name = edit!.name.trim()
    if (!name) return
    const { entry, specialty } = edit!
    if (!entry) update((p) => addProcedure(p, { procedure: name, specialty: specialty.trim() || 'Unassigned' }), 'Procedure added')
    else if (name !== entry.procedure) update((p) => renameProcedure(p, entry, name), entry.count ? `Renamed on ${entry.count} cases` : 'Procedure renamed')
    setEdit(null)
  }
  return (
    <section>
      <div className="section-head"><h2 className="section-title">Procedures</h2><button type="button" className="button" onClick={() => setEdit({ entry: null, name: '', specialty: '' })}><Plus />Procedure</button></div>
      <details className="roster">
        <summary><span>Names suggested when you add a case</span><span className="quiet">{roster.length}</span></summary>
        <div className="field"><label htmlFor="find-procedure">Find a procedure</label><input id="find-procedure" type="search" value={query} onChange={(e) => setQuery(e.target.value)} /></div>
        <ul>{shown.slice(0, 80).map((p) => (
          <li key={`${p.procedure}${p.specialty}`}>
            <button type="button" className="roster-name" onClick={() => setEdit({ entry: p, name: p.procedure, specialty: p.specialty })}><strong>{p.procedure}</strong><span className="quiet">{p.specialty}{p.count > 0 && `, ${p.count === 1 ? '1 case' : `${p.count} cases`}`}</span></button>
            <button type="button" className="icon-button" aria-label={`Stop suggesting ${p.procedure}`} title="Stop suggesting" onClick={() => update((x) => hideProcedure(x, p.procedure), `${p.procedure} will not be suggested`)}><Trash2 /></button>
          </li>
        ))}</ul>
      </details>
      {edit && (
        <Sheet title={edit.entry ? 'Rename procedure' : 'Add a procedure'} onClose={() => setEdit(null)} footer={<button type="button" className="button primary" onClick={save}>Save</button>}>
          <div className="field"><label htmlFor="procedure-name">Name</label><input id="procedure-name" autoComplete="off" value={edit.name} onChange={(e) => setEdit({ ...edit, name: e.target.value })} /></div>
          {!edit.entry && <Combobox label="Specialty" value={edit.specialty} options={SPECIALTIES.map((value) => ({ value }))} onChange={(specialty) => setEdit({ ...edit, specialty })} />}
        </Sheet>
      )}
    </section>
  )
}

function Backups() {
  const picker = useRef<HTMLInputElement>(null)
  const [incoming, setIncoming] = useState<{ name: string; data: unknown } | null>(null)
  const [points, setPoints] = useState(restorePoints)
  const count = (data: unknown) => Object.keys(fromSnapshot(data).cases).length

  const open = async (file: File) => {
    try {
      const data = JSON.parse(await file.text())
      if (!isSnapshot(data)) throw new Error()
      setIncoming({ name: file.name, data })
    } catch { showToast('That file is not an OR Planner backup', { tone: 'error' }) }
  }
  const use = (how: 'add' | 'replace') => {
    const next = fromSnapshot(incoming!.data)
    keepRestorePoint('Before opening a backup')
    update((p) => (how === 'add' ? merge3(null, next, p) : next), how === 'add' ? 'Backup added to your planner' : 'Planner replaced with the backup')
    setPoints(restorePoints())
    setIncoming(null)
  }
  return (
    <section>
      <h2 className="section-title">Backups</h2>
      <div className="row">
        <button type="button" className="button" onClick={() => download(`or-planner-backup-${todayKey()}.json`, new Blob([JSON.stringify(toSnapshot(getPlanner()), null, 1)], { type: 'application/json' }))}><Download />Download a backup</button>
        <button type="button" className="button" onClick={() => picker.current?.click()}><Upload />Open a backup</button>
        <button type="button" className="button" onClick={() => download(`or-planner-${todayKey()}.csv`, new Blob(['\ufeff', toCsv(getPlanner())], { type: 'text/csv' }))}><Table2 />Spreadsheet of every case</button>
        <input ref={picker} type="file" accept="application/json,.json" hidden onChange={(e) => { const file = e.target.files?.[0]; if (file) void open(file); e.target.value = '' }} />
      </div>
      {points.length > 0 && (
        <details className="roster">
          <summary><span>Restore points on this device</span><span className="quiet">{points.length}</span></summary>
          <ul>{points.map((p) => (
            <li key={p.at}>
              <span className="roster-name"><strong>{new Date(p.at).toLocaleString('en-US', { dateStyle: 'medium', timeStyle: 'short' })}</strong><span className="quiet">{p.why}, {count(p.snapshot)} cases</span></span>
              <button type="button" className="button small" onClick={() => {
                const now = getPlanner()
                keepRestorePoint('Before going back')
                setPlanner(fromSnapshot(p.snapshot))
                setPoints(restorePoints())
                showToast('Planner restored', { undo: () => setPlanner(now) })
              }}>Restore</button>
            </li>
          ))}</ul>
        </details>
      )}
      {incoming && (
        <Sheet title="Open this backup?" onClose={() => setIncoming(null)} footer={<><button type="button" className="button" onClick={() => use('replace')}>Replace my planner</button><button type="button" className="button primary" onClick={() => use('add')}>Add to my planner</button></>}>
          <p>{incoming.name} has {count(incoming.data)} cases. Your planner has {Object.keys(getPlanner().cases).length}.</p>
          <p className="quiet">Adding keeps everything in both. Replacing leaves only what is in the backup. Either way, a restore point is saved first.</p>
        </Sheet>
      )}
    </section>
  )
}

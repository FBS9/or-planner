import { CalendarDays, ChartNoAxesColumn, CircleCheckBig, CloudAlert, CloudOff, LoaderCircle, Settings, X } from 'lucide-react'
import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { todayKey } from './lib/dates'
import { overdueAt } from './lib/stats'
import type { Case } from './lib/types'
import { addFiles } from './state/import'
import { hideToast, isDemo, usePlanner, useSaveError, useToast } from './state/store'
import { useSync } from './state/sync'
import { Context, type AppContext, type View } from './ui/app-context'
import { CaseSheet } from './views/CaseSheet'
import { Numbers } from './views/Numbers'
import { Reconcile } from './views/Reconcile'
import { Setup } from './views/Setup'
import { Week } from './views/Week'

const VIEWS: { id: View; name: string; Icon: typeof CalendarDays }[] = [
  { id: 'week', name: 'Week', Icon: CalendarDays },
  { id: 'reconcile', name: 'Reconcile', Icon: CircleCheckBig },
  { id: 'numbers', name: 'Numbers', Icon: ChartNoAxesColumn },
  { id: 'setup', name: 'Setup', Icon: Settings },
]
const viewFromHash = (): View => VIEWS.find((v) => `#${v.id}` === location.hash)?.id ?? 'week'

export function App({ update }: { update: (() => void) | null }) {
  const planner = usePlanner()
  const sync = useSync()
  const saveError = useSaveError()
  const [view, setView] = useState<View>(viewFromHash)
  const [date, setDate] = useState(todayKey())
  const [picked, setPicked] = useState(() => localStorage.getItem('or-planner-facility') ?? '')
  const [editing, setEditing] = useState<{ item: Case; isNew: boolean } | null>(null)
  // The hospital may have been renamed or removed since it was picked.
  const facility = picked in planner.facilities ? picked : ''

  const go = useCallback((next: View) => { location.hash = next; scrollTo(0, 0) }, [])
  const openCase = useCallback((item: Case, isNew = false) => setEditing({ item, isNew }), [])
  const setFacility = useCallback((name: string) => { setPicked(name); try { localStorage.setItem('or-planner-facility', name) } catch { /* not kept */ } }, [])
  const context = useMemo<AppContext>(() => ({ facility, setFacility, date, setDate, go, openCase }), [facility, setFacility, date, go, openCase])

  useEffect(() => {
    const change = () => setView(viewFromHash())
    addEventListener('hashchange', change)
    return () => removeEventListener('hashchange', change)
  }, [])

  // A screenshot pasted or dropped anywhere goes to the reconcile screen.
  const canRead = sync.email !== '' && !isDemo
  useEffect(() => {
    const take = (files: FileList | undefined, event: Event) => {
      if (!canRead || ![...(files ?? [])].some((f) => f.type.startsWith('image/'))) return
      event.preventDefault()
      addFiles(files!)
      go('reconcile')
    }
    const paste = (e: ClipboardEvent) => take(e.clipboardData?.files, e)
    const drop = (e: DragEvent) => take(e.dataTransfer?.files, e)
    const over = (e: DragEvent) => { if (e.dataTransfer?.types.includes('Files')) e.preventDefault() }
    addEventListener('paste', paste)
    addEventListener('drop', drop)
    addEventListener('dragover', over)
    return () => { removeEventListener('paste', paste); removeEventListener('drop', drop); removeEventListener('dragover', over) }
  }, [canRead, go])

  const waiting = overdueAt(planner, facility).length
  return (
    <Context value={context}>
      <nav className="tabs" aria-label="Main">
        <p className="brand">OR Planner{isDemo && <span>Demo</span>}</p>
        {VIEWS.map(({ id, name, Icon }) => (
          <a key={id} href={`#${id}`} aria-current={view === id ? 'page' : undefined}>
            <Icon /><span>{name}</span>
            {id === 'reconcile' && waiting > 0 && <b className="badge" aria-label={`${waiting} waiting`}>{waiting > 99 ? '99+' : waiting}</b>}
            {id === 'setup' && (sync.status === 'error' ? <CloudAlert className="sync bad" aria-label="Sync problem" /> : sync.status === 'offline' ? <CloudOff className="sync" aria-label="Offline" /> : sync.status === 'syncing' ? <LoaderCircle className="sync spin" aria-label="Syncing" /> : null)}
          </a>
        ))}
      </nav>
      <main>
        {update && <div className="notice"><p>A new version of OR Planner is ready.</p><button type="button" className="button primary" onClick={update}>Update</button></div>}
        {saveError && <div className="notice bad" role="alert"><p>{saveError}</p></div>}
        {view === 'week' && <Week />}
        {view === 'reconcile' && <Reconcile />}
        {view === 'numbers' && <Numbers />}
        {view === 'setup' && <Setup />}
      </main>
      {editing && <CaseSheet key={editing.item.id} {...editing} onClose={() => setEditing(null)} />}
      <ToastArea />
    </Context>
  )
}

function ToastArea() {
  const toast = useToast()
  const ref = useRef<HTMLDivElement>(null)
  // As a popover it stays above any open dialog.
  useEffect(() => {
    if (ref.current?.matches(':popover-open')) ref.current.hidePopover()
    if (toast) ref.current?.showPopover()
  }, [toast])
  return (
    <div ref={ref} popover="manual" className="toasts" role="status">
      {toast && (
        <div key={toast.id} className={`toast ${toast.tone ?? ''}`}>
          <span>{toast.text}</span>
          {toast.undo && <button type="button" onClick={() => { toast.undo!(); hideToast() }}>Undo</button>}
          <button type="button" className="icon-button" aria-label="Dismiss" onClick={hideToast}><X /></button>
        </div>
      )}
    </div>
  )
}

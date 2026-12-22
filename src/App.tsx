import { ChevronLeft, CloudAlert, CloudOff, X } from 'lucide-react'
import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { todayKey } from './lib/dates'
import type { Case } from './lib/types'
import { addFiles } from './state/import'
import { hideToast, isDemo, usePlanner, useSaveError, useToast } from './state/store'
import { useSync } from './state/sync'
import { Context, isZoom, type AppContext, type View, type Zoom } from './ui/app-context'
import { Board } from './views/Board'
import { CaseSheet } from './views/CaseSheet'
import { Settle } from './views/Settle'
import { Setup } from './views/Setup'

const VIEWS: View[] = ['day', 'week', 'months', 'settle', 'setup']
/** Links and home screen shortcuts from the earlier version, and invite links. */
const OLD: Record<string, View> = { reconcile: 'settle', numbers: 'months', join: 'setup' }
const viewFromHash = (): View => {
  const name = location.hash.slice(1).split('?')[0]
  return VIEWS.find((v) => v === name) ?? OLD[name] ?? 'week'
}

export function App({ update }: { update: (() => void) | null }) {
  const planner = usePlanner()
  const sync = useSync()
  const saveError = useSaveError()
  const [view, setView] = useState<View>(viewFromHash)
  const [zoom, setZoom] = useState<Zoom>(() => { const v = viewFromHash(); return isZoom(v) ? v : 'week' })
  const [date, setDate] = useState(todayKey())
  const [picked, setPicked] = useState(() => localStorage.getItem('or-planner-facility') ?? '')
  const [editing, setEditing] = useState<{ item: Case; isNew: boolean } | null>(null)
  // The hospital may have been renamed or removed since it was picked.
  const facility = picked in planner.facilities ? picked : ''

  const go = useCallback((next: View) => { location.hash = next }, [])
  const back = useCallback(() => { location.hash = zoom }, [zoom])
  const openCase = useCallback((item: Case, isNew = false) => setEditing({ item, isNew }), [])
  const setFacility = useCallback((name: string) => { setPicked(name); try { localStorage.setItem('or-planner-facility', name) } catch { /* not kept */ } }, [])
  const context = useMemo<AppContext>(() => ({ facility, setFacility, date, setDate, go, back, openCase }), [facility, setFacility, date, go, back, openCase])

  useEffect(() => {
    const change = () => {
      const next = viewFromHash()
      setView(next)
      if (isZoom(next)) setZoom(next)
      else scrollTo(0, 0)
    }
    addEventListener('hashchange', change)
    return () => removeEventListener('hashchange', change)
  }, [])

  // A screenshot pasted or dropped anywhere is read.
  const canRead = sync.email !== '' && !isDemo
  useEffect(() => {
    const take = (files: FileList | undefined, event: Event) => {
      if (!canRead || ![...(files ?? [])].some((f) => f.type.startsWith('image/'))) return
      event.preventDefault()
      addFiles(files!)
      if (viewFromHash() !== 'settle') back()
    }
    const paste = (e: ClipboardEvent) => take(e.clipboardData?.files, e)
    const drop = (e: DragEvent) => take(e.dataTransfer?.files, e)
    const over = (e: DragEvent) => { if (e.dataTransfer?.types.includes('Files')) e.preventDefault() }
    addEventListener('paste', paste)
    addEventListener('drop', drop)
    addEventListener('dragover', over)
    return () => { removeEventListener('paste', paste); removeEventListener('drop', drop); removeEventListener('dragover', over) }
  }, [canRead, back])

  const onBoard = isZoom(view)
  const notices = (
    <>
      {update && <div className="notice"><p>A new version of OR Planner is ready.</p><button type="button" className="button primary" onClick={update}>Update</button></div>}
      {saveError && <div className="notice bad" role="alert"><p>{saveError}</p></div>}
      {onBoard && sync.status === 'error' && <div className="notice bad" role="alert"><CloudAlert /><p>Your changes are saved on this device but not in the cloud yet.</p><button type="button" className="button" onClick={() => go('setup')}>See why</button></div>}
      {onBoard && sync.status === 'offline' && <p className="offline"><CloudOff />Offline. Changes sync when you are back.</p>}
    </>
  )
  return (
    <Context value={context}>
      <Board zoom={zoom} hidden={!onBoard} banner={onBoard ? notices : null} />
      {!onBoard && (
        <main>
          <button type="button" className="soft back" onClick={back}><ChevronLeft />Back to {zoom === 'months' ? 'months' : `the ${zoom}`}</button>
          {notices}
          {view === 'settle' ? <Settle /> : <Setup />}
        </main>
      )}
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

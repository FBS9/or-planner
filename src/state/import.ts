import { useSyncExternalStore } from 'react'
import { addDays, todayKey } from '../lib/dates'
import { applyImport, planImport, type Fix, type Item, type Plan, type RowText, type Shot } from '../lib/match/resolve'
import type { Case, Planner } from '../lib/types'
import { getPlanner, keepRestorePoint, showToast, update } from './store'
import { readScreenshot } from './screenshots'

export interface Upload {
  id: string
  name: string
  file: Blob | null
  preview: string
  status: 'reading' | 'done' | 'failed'
  error: string
  shot: Shot | null
}

interface State { uploads: Upload[]; fixes: Record<string, Fix> }
let state: State = { uploads: [], fixes: {} }
const listeners = new Set<() => void>()
const set = (patch: Partial<State>) => {
  state = { ...state, ...patch }
  listeners.forEach((run) => run())
}
export const useImport = () => useSyncExternalStore((run) => {
  listeners.add(run)
  return () => { listeners.delete(run) }
}, () => state)

const patchUpload = (id: string, patch: Partial<Upload>) => set({ uploads: state.uploads.map((u) => (u.id === id ? { ...u, ...patch } : u)) })

// Three at a time keeps a stack of screenshots quick without tripping AI limits.
let reading = 0
const queue: Upload[] = []
function next() {
  while (reading < 3 && queue.length) {
    const upload = queue.shift()!
    if (!state.uploads.some((u) => u.id === upload.id)) continue
    reading += 1
    readScreenshot(upload.id, upload.name, upload.file!)
      .then((shot) => patchUpload(upload.id, { status: 'done', shot }))
      .catch((error) => patchUpload(upload.id, { status: 'failed', error: error instanceof Error ? error.message : 'The screenshot could not be read.' }))
      .finally(() => { reading -= 1; next() })
  }
}

export function addFiles(files: Iterable<File>) {
  const pictures = [...files].filter((f) => f.type.startsWith('image/'))
  if (!pictures.length) return showToast('Those files are not pictures', { tone: 'error' })
  const uploads = pictures.map((file, i): Upload => ({
    id: crypto.randomUUID(), name: file.name && file.name !== 'image.png' ? file.name : `Screenshot ${state.uploads.length + i + 1}`, file, preview: URL.createObjectURL(file), status: 'reading', error: '', shot: null,
  }))
  set({ uploads: [...state.uploads, ...uploads] })
  queue.push(...uploads)
  next()
}

export function retry(id: string) {
  const upload = state.uploads.find((u) => u.id === id)
  if (!upload?.file) return
  patchUpload(id, { status: 'reading', error: '', shot: null })
  queue.push(upload)
  next()
}

export const retryFailed = () => state.uploads.filter((u) => u.status === 'failed').forEach((u) => retry(u.id))

// Closing the app now would lose what was read.
addEventListener('beforeunload', (e) => {
  if (state.uploads.some((u) => u.file && u.status !== 'failed')) e.preventDefault()
})

export function removeUpload(id: string) {
  const upload = state.uploads.find((u) => u.id === id)
  if (upload?.preview) URL.revokeObjectURL(upload.preview)
  set({ uploads: state.uploads.filter((u) => u.id !== id), fixes: Object.fromEntries(Object.entries(state.fixes).filter(([key]) => !key.startsWith(`${id}:`))) })
}
export const clearImport = () => state.uploads.forEach((u) => removeUpload(u.id))

export const patchShot = (id: string, patch: Partial<Shot>) => {
  const upload = state.uploads.find((u) => u.id === id)
  if (upload?.shot) patchUpload(id, { shot: { ...upload.shot, ...patch } })
}
export const setFix = (id: string, fix: Fix | null) => {
  const { [id]: _old, ...rest } = state.fixes
  set({ fixes: fix && Object.keys(fix).length ? { ...rest, [id]: fix } : rest })
}
export const patchFix = (id: string, patch: Fix) => setFix(id, { ...state.fixes[id], ...patch })
export const decideAll = (items: Item[]) =>
  set({ fixes: { ...state.fixes, ...Object.fromEntries(items.map((i) => [i.id, { ...state.fixes[i.id], action: i.action, caseId: i.match?.case.id }])) } })

const shotsOf = (uploads: Upload[]) => uploads.flatMap((u) => (u.shot ? [u.shot] : []))
let last: { planner: Planner; state: State; plan: Plan } | null = null
/** What the screenshots mean for the planner as it is right now. */
export function currentPlan(planner: Planner, current: State): Plan {
  if (last?.planner !== planner || last.state.uploads !== current.uploads || last.state.fixes !== current.fixes) {
    last = { planner, state: current, plan: planImport(planner, shotsOf(current.uploads), current.fixes) }
  }
  return last.plan
}

/** Finished or under way in Salesforce, with no fast track behind it. */
export const addsOn = (item: Item) => (item.action === 'add' || item.action === 'reconcile') && item.shot.kind !== 'scheduled' && !item.fastTracking && !item.match?.case.fastTracking

const count = (n: number, one: string) => `${n} ${one}`

/** `message` replaces the counts in the notice when the screen already gives them. */
export function applyReady(message?: string) {
  const planner = getPlanner()
  const { items, notInSalesforce } = currentPlan(planner, state)
  const ready = items.filter((i) => i.state === 'ready')
  const result = applyImport(planner, items)
  keepRestorePoint('Before a Salesforce import')
  const said = [
    result.reconciled && count(result.reconciled, 'reconciled'), result.added && count(result.added, 'added'),
    result.fastTracked && count(result.fastTracked, 'updated as fast tracked'), result.cancelled && count(result.cancelled, 'moved to Cancelled F/U'),
  ].filter(Boolean).join(', ')
  update(() => result.planner, message ?? said)
  // With nothing left to answer, the pictures have done their job.
  const done = items.every((i) => i.state !== 'check') && state.uploads.every((u) => u.status === 'done')
  // Corrections stay, but the decisions are carried out and must not run twice.
  const fixes = { ...state.fixes }
  for (const { id } of ready) {
    if (!fixes[id]) continue
    const { action: _a, caseId: _c, fastTracking: _f, reconciled: _r, ...rest } = fixes[id]
    if (Object.keys(rest).length) fixes[id] = rest
    else delete fixes[id]
  }
  set({ fixes })
  if (done) clearImport()
  return { ...result, items: ready, missing: notInSalesforce, finished: done }
}

/** Made-up rows that fit the demo planner, one list of each kind. */
export function addDemoShots() {
  const today = todayKey()
  const all = Object.values(getPlanner().cases)
  const recent = all.filter((c) => c.date < today && c.date >= addDays(today, -12)).sort((a, b) => b.date.localeCompare(a.date))
  const slash = (key: string) => { const [y, m, d] = key.split('-').map(Number); return `${m}/${d}/${y}` }
  const swap = (name: string) => name.replace(/^(\S+) (.+)$/, '$1 M $2')
  const row = (c: Case, over: Partial<RowText> = {}): RowText => ({
    number: '', date: slash(c.date), time: '', hospital: '', category: getPlanner().surgeons[`${c.facility}\u0001${c.surgeon}`]?.subspecialty ?? '', procedure: c.procedure, surgeon: swap(c.surgeon),
    scheduled: c.fastTracking ? slash(c.date) : '', status: 'Completed', unclear: [], ...over,
  })
  const [first, second] = [...new Set(recent.map((c) => c.facility))]
  const at = (facility: string) => recent.filter((c) => c.facility === facility)
  const list = at(first).filter((_, i) => i !== 3).map((c, i) => row(c, i === 1 ? { procedure: 'Appendectomy' } : {}))
  list.splice(2, 0, { ...list[0], surgeon: '', procedure: '', category: '', scheduled: '', status: 'OnSite' })
  if (list[4]) list.push({ ...list[4], surgeon: 'Rosalind Achterberg', scheduled: '' })
  const shots: Omit<Shot, 'id' | 'visibleRowCount'>[] = [
    { name: `Procedures, ${first}`, kind: 'history', accountName: first, scheduledColumnVisible: true, rows: list },
    { name: 'Auto Reconciled Cases', kind: 'auto', accountName: '', scheduledColumnVisible: false, rows: at(second).map((c, i) => row(c, { hospital: c.facility, scheduled: '', status: '', number: `C3227${String(1000 + i * 37)}`, time: c.time || '9:42 AM' })) },
    { name: 'Fast tracked cases', kind: 'scheduled', accountName: '', scheduledColumnVisible: false, rows: all.filter((c) => c.date > today).slice(0, 9).map((c) => row(c, { hospital: c.facility, time: c.time || '6:00 AM', scheduled: '', status: '' })) },
  ]
  set({
    uploads: [...state.uploads, ...shots.map((shot): Upload => {
      const id = crypto.randomUUID()
      return { id, name: shot.name, file: null, preview: '', status: 'done', error: '', shot: { ...shot, id, visibleRowCount: shot.rows.length } }
    })],
  })
}

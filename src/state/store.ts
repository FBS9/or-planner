import { useSyncExternalStore } from 'react'
import { merge3 } from '../lib/merge'
import { emptyPlanner, fromSnapshot, toSnapshot } from '../lib/planner'
import type { Planner } from '../lib/types'
import { demoPlanner } from './demo'

export const isDemo = new URLSearchParams(location.search).has('demo')

const KEY = isDemo ? 'or-planner-demo' : 'or-planner-v3'
/** What earlier versions saved. Read once, never changed or removed. */
const EARLIER_KEYS = ['or-planner-ipad-calendar-v2', 'or-planner-ipad-v1']

export interface Toast { id: number; text: string; undo?: () => void; tone?: 'error' }

interface State {
  planner: Planner
  /** Set when this device could not save. */
  saveError: string
  toast: Toast | null
}

const read = (key: string): unknown => {
  try { return JSON.parse(localStorage.getItem(key) ?? 'null') } catch { return null }
}

function load(): Planner {
  const saved = read(KEY)
  if (saved) return fromSnapshot(saved)
  if (isDemo) return demoPlanner()
  for (const key of EARLIER_KEYS) {
    const earlier = read(key)
    if (earlier) return fromSnapshot(earlier)
  }
  return emptyPlanner()
}

let state: State = { planner: load(), saveError: '', toast: null }
const listeners = new Set<() => void>()
const plannerListeners = new Set<(planner: Planner) => void>()

function set(patch: Partial<State>) {
  state = { ...state, ...patch }
  listeners.forEach((run) => run())
}

let timer: ReturnType<typeof setTimeout> | undefined
function save() {
  clearTimeout(timer)
  timer = undefined
  try {
    localStorage.setItem(KEY, JSON.stringify(toSnapshot(state.planner)))
    if (state.saveError) set({ saveError: '' })
  } catch {
    set({ saveError: 'This device is out of storage, so changes are not being saved here. Download a backup in Setup.' })
  }
}
addEventListener('pagehide', () => { if (timer) save() })
addEventListener('visibilitychange', () => { if (timer && document.visibilityState === 'hidden') save() })
// Another tab of the app changed the planner.
addEventListener('storage', (event) => {
  if (event.key === KEY && event.newValue && !timer) set({ planner: fromSnapshot(read(KEY)) })
})

export const getPlanner = () => state.planner

export function setPlanner(planner: Planner) {
  if (planner === state.planner) return
  set({ planner })
  clearTimeout(timer)
  timer = setTimeout(save, 150)
  plannerListeners.forEach((run) => run(planner))
}

export const onPlannerChange = (run: (planner: Planner) => void) => {
  plannerListeners.add(run)
  return () => { plannerListeners.delete(run) }
}

let toastId = 0
let toastTimer: ReturnType<typeof setTimeout> | undefined
export function showToast(text: string, options: Pick<Toast, 'undo' | 'tone'> = {}) {
  clearTimeout(toastTimer)
  set({ toast: { id: ++toastId, text, ...options } })
  toastTimer = setTimeout(hideToast, options.undo || options.tone ? 8000 : 3500)
}
export const hideToast = () => set({ toast: null })

/** Changes the planner. With a message, the change can be undone for a few seconds. */
export function update(change: (planner: Planner) => Planner, message?: string) {
  const before = state.planner
  const after = change(before)
  setPlanner(after)
  if (message) showToast(message, { undo: () => setPlanner(merge3(after, state.planner, before)) })
}

const subscribe = (run: () => void) => {
  listeners.add(run)
  return () => { listeners.delete(run) }
}
export const usePlanner = () => useSyncExternalStore(subscribe, () => state.planner)
export const useToast = () => useSyncExternalStore(subscribe, () => state.toast)
export const useSaveError = () => useSyncExternalStore(subscribe, () => state.saveError)

// --- Restore points --------------------------------------------------------

export interface RestorePoint { at: string; why: string; snapshot: unknown }
const POINTS_KEY = `${KEY}-restore-points`

export const restorePoints = (): RestorePoint[] => {
  const list = read(POINTS_KEY)
  return Array.isArray(list) ? list : []
}

/** Keeps a copy of the planner before something large happens to it. */
export function keepRestorePoint(why: string, planner = state.planner) {
  if (!Object.keys(planner.cases).length) return
  const points = [{ at: new Date().toISOString(), why, snapshot: toSnapshot(planner) }, ...restorePoints()].slice(0, 4)
  while (points.length) {
    try { return localStorage.setItem(POINTS_KEY, JSON.stringify(points)) } catch { points.pop() }
  }
}

// --- Settings that belong to this device -----------------------------------

export type Theme = 'system' | 'light' | 'dark'
export const getTheme = (): Theme => {
  const value = localStorage.getItem('or-planner-theme')
  return value === 'light' || value === 'dark' ? value : 'system'
}
export function setTheme(theme: Theme) {
  try { theme === 'system' ? localStorage.removeItem('or-planner-theme') : localStorage.setItem('or-planner-theme', theme) } catch { /* only lasts until reload */ }
  applyTheme()
}
export function applyTheme() {
  const theme = getTheme()
  const dark = theme === 'dark' || (theme === 'system' && matchMedia('(prefers-color-scheme: dark)').matches)
  document.documentElement.dataset.theme = dark ? 'dark' : 'light'
  document.querySelector('meta[name="theme-color"]')?.setAttribute('content', dark ? '#0f1b20' : '#e9eff1')
}

import type { RealtimeChannel, Session, SupabaseClient } from '@supabase/supabase-js'
import { useSyncExternalStore } from 'react'
import { merge3 } from '../lib/merge'
import { emptyPlanner, fromSnapshot, samePlanner, toSnapshot } from '../lib/planner'
import type { Planner } from '../lib/types'
import { getPlanner, isDemo, keepRestorePoint, onPlannerChange, setPlanner } from './store'

const url = import.meta.env.VITE_SUPABASE_URL as string | undefined
const key = import.meta.env.VITE_SUPABASE_ANON_KEY as string | undefined
const TABLE = 'or_planner_sync'
const BASE_KEY = 'or-planner-v3-sync'

export type SyncStatus = 'off' | 'signed-out' | 'syncing' | 'synced' | 'offline' | 'error'
export interface SyncState { status: SyncStatus; email: string; error: string; syncedAt: number }

let state: SyncState = { status: isDemo || !url || !key ? 'off' : 'signed-out', email: '', error: '', syncedAt: 0 }
const listeners = new Set<() => void>()
const set = (patch: Partial<SyncState>) => {
  state = { ...state, ...patch }
  listeners.forEach((run) => run())
}
const subscribe = (run: () => void) => {
  listeners.add(run)
  return () => { listeners.delete(run) }
}
export const useSync = () => useSyncExternalStore(subscribe, () => state)

// ---------------------------------------------------------------------------
// The last version this device and the cloud agreed on. Merging against it is
// what lets two devices change things at the same time without losing either.
// ---------------------------------------------------------------------------

interface Shared { userId: string; updatedAt: string; planner: Planner }
let shared: Shared | null = null

function loadShared(): Shared | null {
  try {
    const saved = JSON.parse(localStorage.getItem(BASE_KEY) ?? 'null')
    return saved ? { userId: saved.userId, updatedAt: saved.updatedAt, planner: fromSnapshot(saved.snapshot) } : null
  } catch { return null }
}
function saveShared(next: Shared) {
  shared = next
  try {
    localStorage.setItem(BASE_KEY, JSON.stringify({ userId: next.userId, updatedAt: next.updatedAt, snapshot: toSnapshot(next.planner) }))
  } catch {
    // Without a saved base the next start merges both sides in full. Nothing is lost.
    localStorage.removeItem(BASE_KEY)
  }
}

let client: SupabaseClient | null = null
let session: Session | null = null
let channel: RealtimeChannel | null = null
let running: Promise<void> | null = null
let again = false
let timer: ReturnType<typeof setTimeout> | undefined

const size = (planner: Planner) => Object.keys(planner.cases).length

async function exchange(userId: string, attempt = 0): Promise<void> {
  const table = client!.from(TABLE)
  const stamp = await table.select('updated_at').eq('user_id', userId).maybeSingle()
  if (stamp.error) throw stamp.error
  const remoteAt: string | null = stamp.data?.updated_at ?? null

  if (shared && shared.userId !== userId) {
    // Signed in to a different account. This device's planner belongs to the
    // other one, so keep a copy and open the new account's planner.
    keepRestorePoint('Before switching accounts')
    shared = null
    if (remoteAt) setPlanner(emptyPlanner())
  }

  const start = getPlanner()
  let remote = shared?.planner ?? null
  if (remoteAt && remoteAt !== shared?.updatedAt) {
    const row = await table.select('planner_data').eq('user_id', userId).single()
    if (row.error) throw row.error
    remote = fromSnapshot(row.data.planner_data)
  }
  if (!remoteAt) remote = null

  const base = shared?.planner ?? null
  const merged = remote ? merge3(base, start, remote) : start
  if (remote && !base && size(start) && !samePlanner(merged, start)) keepRestorePoint('Before joining with the cloud copy')
  else if (size(merged) < size(start) - 10) keepRestorePoint('Before another device removed cases')

  let updatedAt = remoteAt
  if (!remote || !samePlanner(merged, remote)) {
    const now = new Date().toISOString()
    const planner_data = toSnapshot(merged)
    const saved = remoteAt
      ? await table.update({ planner_data, updated_at: now }).eq('user_id', userId).eq('updated_at', remoteAt).select('updated_at')
      : await table.insert({ user_id: userId, planner_data, updated_at: now }).select('updated_at')
    const raced = saved.error?.code === '23505' || (!saved.error && !saved.data.length)
    if (raced) {
      // Another device saved in between. Take its version in and try again.
      if (attempt >= 4) throw new Error('Another device keeps saving at the same time.')
      return exchange(userId, attempt + 1)
    }
    if (saved.error) throw saved.error
    updatedAt = saved.data[0].updated_at
  }
  saveShared({ userId, updatedAt: updatedAt!, planner: merged })
  // Keep anything typed while the request was on its way.
  setPlanner(samePlanner(start, getPlanner()) ? (samePlanner(merged, start) ? start : merged) : merge3(start, getPlanner(), merged))
}

const describe = (error: unknown) => {
  // Only the "members only" rule refuses a signed-in person their own planner.
  if ((error as { code?: string })?.code === '42501') return 'This account does not have access any more. Ask the person who runs OR Planner to invite you again.'
  const message = error instanceof Error ? error.message : String((error as { message?: string })?.message ?? error)
  return /fetch|network|load failed/i.test(message) ? 'The cloud is not answering. If this lasts, the Supabase project may be paused.' : message
}

export function syncNow(): Promise<void> {
  const userId = session?.user.id
  if (!client || !userId) return Promise.resolve()
  if (!navigator.onLine) {
    set({ status: 'offline', error: '' })
    return Promise.resolve()
  }
  if (running) {
    again = true
    return running
  }
  clearTimeout(timer)
  timer = undefined
  set({ status: 'syncing', error: '' })
  running = exchange(userId)
    .then(() => set({ status: 'synced', syncedAt: Date.now() }))
    .catch((error) => set(navigator.onLine ? { status: 'error', error: describe(error) } : { status: 'offline' }))
    .finally(() => {
      running = null
      if (again) {
        again = false
        void syncNow()
      }
    })
  return running
}

const soon = (delay = 1000) => {
  clearTimeout(timer)
  timer = setTimeout(syncNow, delay)
}

function use(next: Session | null) {
  const changed = next?.user.id !== session?.user.id
  session = next
  if (!changed) return
  if (channel) void client!.removeChannel(channel)
  channel = null
  if (!next) return set({ status: 'signed-out', email: '', error: '' })
  set({ email: next.user.email ?? '' })
  channel = client!.channel(`planner-${next.user.id}`)
    .on('postgres_changes', { event: '*', schema: 'public', table: TABLE, filter: `user_id=eq.${next.user.id}` }, () => soon(200))
    .subscribe()
  void syncNow()
}

export async function startSync() {
  if (state.status === 'off') return
  shared = loadShared()
  const { createClient } = await import('@supabase/supabase-js')
  client = createClient(url!, key!)
  client.auth.onAuthStateChange((_event, next) => { setTimeout(() => use(next), 0) })
  onPlannerChange((planner) => { if (session && planner !== shared?.planner && !samePlanner(planner, shared?.planner ?? emptyPlanner())) soon() })
  addEventListener('online', () => soon(0))
  addEventListener('offline', () => { if (session) set({ status: 'offline' }) })
  addEventListener('focus', () => soon(200))
  document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'visible') soon(200) })
  // Live updates can drop without a word, so also look now and then.
  setInterval(() => { if (document.visibilityState === 'visible' && !timer) void syncNow() }, 60_000)
}

const authMessage = (message: string) =>
  /invalid login/i.test(message) ? 'That email and password do not match an account.'
  : /not confirmed/i.test(message) ? 'Open the confirmation link in your email first, then sign in.'
  // The database turns away a sign-up without a matching invite.
  : /database error saving/i.test(message) ? 'This invite has been used or cancelled. Ask for a new one.'
  : /already registered/i.test(message) ? 'You already have an account. Sign in instead.'
  : /not authorized/i.test(message) ? 'The confirmation email could not be sent. Tell the person who invited you.'
  : describe(message)

/** With an invite code this creates the account. Without one it signs in. */
export async function signIn(email: string, password: string, invite = ''): Promise<string> {
  if (!client) return 'Cloud sync is not set up for this copy of the app.'
  const { data, error } = invite
    ? await client.auth.signUp({ email, password, options: { data: { invite } } })
    : await client.auth.signInWithPassword({ email, password })
  if (error) return authMessage(error.message)
  // Sign-up answers this way for an address that already has an account.
  if (invite && data.user && !data.session && !data.user.identities?.length) return 'You already have an account. Sign in instead.'
  return data.session ? '' : 'Check your email for a link to confirm the account, then sign in.'
}

export async function signOut() {
  if (running) await running
  await client?.auth.signOut({ scope: 'local' })
}

/** The signed-in connection, for the few things that are not the planner. */
export const cloud = () => (session ? client : null)

/** Proves to the screenshot reader who is asking. */
export async function accessToken(): Promise<string> {
  const { data } = (await client?.auth.getSession()) ?? { data: { session: null } }
  return data.session?.access_token ?? ''
}

import { useSyncExternalStore } from 'react'
import { askPlanner, type Lookup, type Reply } from '../lib/ask'
import { getPlanner } from './store'
import { accessToken } from './sync'

export interface Turn { id: string; question: string; answer: string; lookups: Lookup[]; error: string; busy: boolean }

let turns: Turn[] = []
let stop: AbortController | null = null
const listeners = new Set<() => void>()
const set = (next: Turn[]) => { turns = next; listeners.forEach((run) => run()) }
export const useAsk = () => useSyncExternalStore((run) => { listeners.add(run); return () => { listeners.delete(run) } }, () => turns)
const patch = (id: string, values: Partial<Turn>) => set(turns.map((t) => (t.id === id ? { ...t, ...values } : t)))

async function send(body: unknown, signal: AbortSignal): Promise<Reply> {
  const response = await fetch('/api/ask', {
    method: 'POST', signal,
    headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${await accessToken()}` },
    body: JSON.stringify(body),
  }).catch((error) => { throw error?.name === 'AbortError' ? error : new Error('No connection. Try again when you are online.') })
  const reply = await response.json().catch(() => null)
  if (!response.ok || !reply) throw new Error(reply?.error ?? 'The question could not be answered. Try again.')
  return reply
}

/** Starts a question and gives back its id, or nothing while another one is running. */
export function ask(question: string): string | null {
  const text = question.trim().slice(0, 1000)
  if (!text || turns.some((t) => t.busy)) return null
  const id = crypto.randomUUID()
  void run(id, text)
  return id
}

async function run(id: string, text: string) {
  const before = turns.filter((t) => t.answer)
  set([...turns.filter((t) => !t.error), { id, question: text, answer: '', lookups: [], error: '', busy: true }])
  const { signal } = (stop = new AbortController())
  try {
    const { text: answer, lookups } = await askPlanner(getPlanner(), before, text, (body) => send(body, signal))
    patch(id, { answer, lookups, busy: false })
  } catch (error) {
    if (signal.aborted) set(turns.filter((t) => t.id !== id))
    else patch(id, { error: error instanceof Error ? error.message : 'The question could not be answered. Try again.', busy: false })
  }
}
export const stopAsking = () => stop?.abort()
export const clearAsk = () => { stopAsking(); set([]) }

import { createContext, use } from 'react'
import type { Case } from '../lib/types'

export type View = 'week' | 'reconcile' | 'import' | 'numbers' | 'setup'

export interface AppContext {
  /** Hospital filter for the whole app. Empty means every hospital. */
  facility: string
  setFacility: (facility: string) => void
  date: string
  setDate: (date: string) => void
  go: (view: View) => void
  /** Opens a case to edit, or a new one that starts from these details. */
  openCase: (item: Case, isNew?: boolean) => void
}

export const Context = createContext<AppContext | null>(null)
export const useApp = () => use(Context)!

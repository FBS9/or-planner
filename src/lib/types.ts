export interface Case {
  id: string
  /** YYYY-MM-DD */
  date: string
  facility: string
  time: string
  surgeon: string
  procedure: string
  fastTracking: boolean
  reconciled: boolean
  growth: boolean
  notes: string
  salesforceImportedAt?: string
  salesforceStatus?: string
  salesforceScheduledDate?: string
  /** Salesforce's own procedure number, such as C12345678. Never two cases with one number. */
  salesforceNumber?: string
  /** When Salesforce says the case started. */
  salesforceTime?: string
  [extra: string]: unknown
}

export interface CancelledCase extends Case {
  cancelledFuId: string
  originalDateKey: string
  movedAt: string
}

export interface Surgeon {
  facility: string
  name: string
  subspecialty: string
}

export interface ManualProcedure {
  procedure: string
  specialty: string
}

/**
 * The planner in memory. Every collection is a flat keyed record, so two
 * versions can be merged entry by entry (see merge.ts).
 */
export interface Planner {
  title: string
  weekStartDay: string
  cases: Record<string, Case>
  cancelled: Record<string, CancelledCase>
  facilities: Record<string, true>
  surgeons: Record<string, Surgeon>
  growthSurgeons: Record<string, true>
  hiddenProcedures: Record<string, true>
  manualProcedures: Record<string, ManualProcedure>
  surgeonAliases: Record<string, string>
  procedureAliases: Record<string, string>
  facilityAliases: Record<string, string>
  /** Fields a different version of the app wrote. Kept so nothing is lost. */
  extra: Record<string, unknown>
}

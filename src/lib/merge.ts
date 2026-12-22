import { samePlanner, stable } from './planner'
import type { Planner } from './types'

type Rec = Record<string, any>
const isPlain = (value: unknown): value is Rec => Boolean(value) && typeof value === 'object' && !Array.isArray(value)
const same = (a: unknown, b: unknown) => a === b || stable(a) === stable(b)

/** Both sides changed the same value. */
function mergeValue(base: unknown, local: unknown, remote: unknown): unknown {
  if (same(local, remote) || same(remote, base)) return local
  if (same(local, base)) return remote
  if (isPlain(local) && isPlain(remote)) {
    const out: Rec = {}
    for (const field of new Set([...Object.keys(remote), ...Object.keys(local)])) {
      const value = mergeValue(isPlain(base) ? base[field] : undefined, local[field], remote[field])
      if (value !== undefined) out[field] = value
    }
    return out
  }
  return local
}

/** No shared history: keep everything either side knows. */
function joinValue(local: unknown, remote: unknown): unknown {
  if (isPlain(local) && isPlain(remote)) {
    const out: Rec = { ...local }
    for (const [field, value] of Object.entries(remote)) out[field] = field in local ? joinValue(local[field], value) : value
    return out
  }
  if (typeof local === 'boolean' && typeof remote === 'boolean') return local || remote
  return remote === '' || remote == null ? local : remote
}

function mergeMap<T>(base: Record<string, T>, local: Record<string, T>, remote: Record<string, T>): Record<string, T> {
  const out: Record<string, T> = {}
  for (const key of new Set([...Object.keys(remote), ...Object.keys(local)])) {
    const inLocal = key in local
    const inRemote = key in remote
    if (inLocal && inRemote) out[key] = mergeValue(base[key], local[key], remote[key]) as T
    // Missing on one side: a deletion counts only if the other side left the entry alone.
    else if (inLocal) { if (!(key in base) || !same(local[key], base[key])) out[key] = local[key] }
    else if (!(key in base) || !same(remote[key], base[key])) out[key] = remote[key]
  }
  return out
}

const MAPS = ['cases', 'cancelled', 'facilities', 'surgeons', 'growthSurgeons', 'hiddenProcedures', 'manualProcedures', 'surgeonAliases', 'procedureAliases', 'facilityAliases', 'extra'] as const

/**
 * Combines two versions of the planner. `base` is the last version both sides
 * shared. Where both changed the same field, `local` wins.
 */
export function merge3(base: Planner | null, local: Planner, remote: Planner): Planner {
  if (local === remote) return local
  if (base && samePlanner(base, local)) return remote
  if (base && samePlanner(base, remote)) return local

  const out: Rec = base
    ? {
        title: mergeValue(base.title, local.title, remote.title),
        weekStartDay: mergeValue(base.weekStartDay, local.weekStartDay, remote.weekStartDay),
      }
    : { title: remote.title, weekStartDay: remote.weekStartDay }
  for (const map of MAPS) out[map] = base ? mergeMap(base[map] as Rec, local[map] as Rec, remote[map] as Rec) : joinValue(local[map], remote[map])

  // A case moved to cancelled on one device must not stay active because the
  // other device touched it.
  const merged = out as Planner
  for (const [key, item] of Object.entries(merged.cancelled)) {
    if (merged.cases[item.id] && !base?.cancelled[key]) {
      const { [item.id]: _moved, ...rest } = merged.cases
      merged.cases = rest
    }
  }
  return merged
}

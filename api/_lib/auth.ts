import type { IncomingMessage, ServerResponse } from 'node:http'
import { ReadError } from './read.js'

export type Request = IncomingMessage & { body?: any }
export type Response = ServerResponse & { status(code: number): Response; json(body: unknown): void }

export interface Refusal { status: number; error: string }

const asleep = () => new ReadError('The sign-in service is not answering. The Supabase project may be paused.', 503)

/** The database address and its public key, which only opens what the row policies allow. */
export function database() {
  const url = process.env.SUPABASE_URL || process.env.VITE_SUPABASE_URL
  const key = process.env.SUPABASE_ANON_KEY || process.env.VITE_SUPABASE_ANON_KEY
  return url && key ? { url: url.replace(/\/$/, ''), key } : null
}

/**
 * Only people the owner invited may spend the AI credit. The database checks
 * the sign-in and shows people their own row in app_members, so no row means
 * no access. Returns why someone is turned away, or null to let them in.
 */
export async function refusal(req: Request, purpose: string): Promise<Refusal | null> {
  const signIn = { status: 401, error: `Sign in again to ${purpose}.` }
  const token = req.headers.authorization?.match(/^Bearer\s+(.+)$/i)?.[1]?.trim()
  const db = database()
  if (!token || !db) return signIn
  let response: globalThis.Response
  try {
    response = await fetch(`${db.url}/rest/v1/app_members?select=role&limit=1`, { headers: { apikey: db.key, Authorization: `Bearer ${token}` }, signal: AbortSignal.timeout(10_000) })
  } catch {
    throw asleep()
  }
  if (response.status >= 500) throw asleep()
  if (!response.ok) return signIn
  const rows = await response.json()
  return Array.isArray(rows) && rows.length ? null : { status: 403, error: `Only invited people can ${purpose}. Ask the owner to invite you.` }
}

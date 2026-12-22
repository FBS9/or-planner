import type { IncomingMessage, ServerResponse } from 'node:http'
import { ReadError } from './read.js'

export type Request = IncomingMessage & { body?: any }
export type Response = ServerResponse & { status(code: number): Response; json(body: unknown): void }

/** Only someone signed in to OR Planner may spend the AI credit. */
export async function isAllowed(req: Request): Promise<boolean> {
  const token = req.headers.authorization?.match(/^Bearer\s+(.+)$/i)?.[1]?.trim()
  const secret = process.env.SALESFORCE_EXTRACT_API_SECRET
  if (secret && (token === secret || req.headers['x-api-secret'] === secret)) return true
  const url = process.env.SUPABASE_URL || process.env.VITE_SUPABASE_URL
  const key = process.env.SUPABASE_ANON_KEY || process.env.VITE_SUPABASE_ANON_KEY
  if (!token || !url || !key) return false
  let response: globalThis.Response
  try {
    response = await fetch(`${url.replace(/\/$/, '')}/auth/v1/user`, { headers: { apikey: key, Authorization: `Bearer ${token}` }, signal: AbortSignal.timeout(10_000) })
  } catch {
    throw new ReadError('The sign-in service is not answering. The Supabase project may be paused.', 503)
  }
  if (response.status >= 500) throw new ReadError('The sign-in service is not answering. The Supabase project may be paused.', 503)
  return response.ok
}

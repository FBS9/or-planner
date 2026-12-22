import type { IncomingMessage, ServerResponse } from 'node:http'
import { ReadError, readScreenshot, type Image } from './_lib/read.js'

type Request = IncomingMessage & { body?: any }
type Response = ServerResponse & { status(code: number): Response; json(body: unknown): void }

const TYPES = ['image/png', 'image/jpeg', 'image/webp']

function readImage(body: any): Image | null {
  if (typeof body?.imageBase64 !== 'string') return null
  const dataUrl = body.imageBase64.match(/^data:([^;,]+);base64,/)
  const mimeType = String(dataUrl?.[1] ?? body.mimeType ?? '').toLowerCase().replace('image/jpg', 'image/jpeg')
  const base64 = body.imageBase64.slice(dataUrl?.[0].length ?? 0).replace(/\s/g, '')
  if (!base64 || !TYPES.includes(mimeType) || !/^[A-Za-z0-9+/]+=*$/.test(base64)) return null
  return { base64, mimeType: mimeType as Image['mimeType'] }
}

/** Only someone signed in to OR Planner may spend the AI credit. */
async function isAllowed(req: Request): Promise<boolean> {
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

export default async function handler(req: Request, res: Response) {
  if (req.method !== 'POST') {
    res.setHeader('Allow', 'POST')
    return res.status(405).json({ error: 'Send a POST request.' })
  }
  try {
    if (!(await isAllowed(req))) return res.status(401).json({ error: 'Sign in again to read screenshots.' })
    const image = readImage(req.body)
    if (!image) return res.status(400).json({ error: 'Send a PNG, JPEG or WebP screenshot.' })
    return res.status(200).json(await readScreenshot(image))
  } catch (error) {
    if (!(error instanceof ReadError)) console.error('extract failed', error instanceof Error ? error.message : error)
    return res.status(error instanceof ReadError ? error.status : 500).json({ error: error instanceof ReadError ? error.message : 'The screenshot could not be read. Try again.' })
  }
}

import { createHash, timingSafeEqual } from 'node:crypto'
import { answer, readItems } from './_lib/ask.js'

// Temporary, for checking answers against made-up data. Never runs on the live site.
const TOKEN_HASH = '6a32932903961cb817b099bb06909d342a742b8cc24b1d48ea349e7942cb23ee'
const allowed = (token: unknown) => timingSafeEqual(createHash('sha256').update(String(token ?? '')).digest(), Buffer.from(TOKEN_HASH, 'hex'))

export default async function handler(req: any, res: any) {
  if (process.env.VERCEL_ENV === 'production' || req.method !== 'POST' || !allowed(req.headers['x-test-token'])) return res.status(404).end()
  const items = readItems(req.body?.items)
  if (!items) return res.status(400).json({ error: 'bad request' })
  try { return res.status(200).json(await answer(items, req.body.about ?? {}, req.body.last === true)) } catch (error) { return res.status(502).json({ error: String(error) }) }
}

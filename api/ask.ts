import { answer, readItems } from './_lib/ask.js'
import { refusal, type Request, type Response } from './_lib/auth.js'
import { ReadError } from './_lib/read.js'

export default async function handler(req: Request, res: Response) {
  if (req.method !== 'POST') {
    res.setHeader('Allow', 'POST')
    return res.status(405).json({ error: 'Send a POST request.' })
  }
  try {
    const refused = await refusal(req, 'ask about your cases')
    if (refused) return res.status(refused.status).json({ error: refused.error })
    const items = readItems(req.body?.items)
    if (!items) return res.status(400).json({ error: 'This conversation got too long. Start a new one.' })
    return res.status(200).json(await answer(items, req.body.about ?? {}, req.body.last === true))
  } catch (error) {
    if (!(error instanceof ReadError)) console.error('ask failed', error instanceof Error ? error.message : error)
    return res.status(error instanceof ReadError ? error.status : 500).json({ error: error instanceof ReadError ? error.message : 'The question could not be answered. Try again.' })
  }
}

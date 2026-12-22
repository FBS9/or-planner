import { refusal, type Request, type Response } from './_lib/auth.js'
import { ReadError, readScreenshot, type Image } from './_lib/read.js'


const TYPES = ['image/png', 'image/jpeg', 'image/webp']

function readImage(body: any): Image | null {
  if (typeof body?.imageBase64 !== 'string') return null
  const dataUrl = body.imageBase64.match(/^data:([^;,]+);base64,/)
  const mimeType = String(dataUrl?.[1] ?? body.mimeType ?? '').toLowerCase().replace('image/jpg', 'image/jpeg')
  const base64 = body.imageBase64.slice(dataUrl?.[0].length ?? 0).replace(/\s/g, '')
  if (!base64 || !TYPES.includes(mimeType) || !/^[A-Za-z0-9+/]+=*$/.test(base64)) return null
  return { base64, mimeType: mimeType as Image['mimeType'] }
}

export default async function handler(req: Request, res: Response) {
  if (req.method !== 'POST') {
    res.setHeader('Allow', 'POST')
    return res.status(405).json({ error: 'Send a POST request.' })
  }
  try {
    const refused = await refusal(req, 'read screenshots')
    if (refused) return res.status(refused.status).json({ error: refused.error })
    const image = readImage(req.body)
    if (!image) return res.status(400).json({ error: 'Send a PNG, JPEG or WebP screenshot.' })
    return res.status(200).json(await readScreenshot(image))
  } catch (error) {
    if (!(error instanceof ReadError)) console.error('extract failed', error instanceof Error ? error.message : error)
    return res.status(error instanceof ReadError ? error.status : 500).json({ error: error instanceof ReadError ? error.message : 'The screenshot could not be read. Try again.' })
  }
}

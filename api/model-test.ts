import { createHash, timingSafeEqual } from 'node:crypto'
import Anthropic from '@anthropic-ai/sdk'
import { OLD_PROMPT } from './_lib/old-prompt.js'
import { PROMPT, SCHEMA } from './_lib/prompt.js'

// A temporary endpoint for comparing how well AI models read Salesforce
// screenshots. It never runs on the live site and needs a one-off token.
const TOKEN_HASH = '6a32932903961cb817b099bb06909d342a742b8cc24b1d48ea349e7942cb23ee'
const MODELS = ['gpt-5.4-mini', 'gpt-6-luna', 'gpt-6.1-terra', 'gpt-6.2-sol', 'gpt-6.3-astra', 'claude-sonnet-5.6', 'claude-opus-5.6']

const allowed = (token: unknown) =>
  timingSafeEqual(createHash('sha256').update(String(token ?? '')).digest(), Buffer.from(TOKEN_HASH, 'hex'))

async function askOpenAI(model: string, image: string, mimeType: string, old: boolean, effort?: string) {
  const response = await fetch('https://api.openai.com/v1/responses', {
    method: 'POST',
    headers: { Authorization: `Bearer ${process.env.OPENAI_API_KEY}`, 'Content-Type': 'application/json' },
    body: JSON.stringify({
      model,
      ...(old ? {} : { store: false, text: { format: { type: 'json_schema', name: 'salesforce_rows', strict: true, schema: SCHEMA } } }),
      ...(effort ? { reasoning: { effort } } : {}),
      input: [{
        role: 'user',
        content: [
          { type: 'input_text', text: old ? OLD_PROMPT : PROMPT },
          { type: 'input_image', image_url: `data:${mimeType};base64,${image}`, ...(old ? {} : { detail: 'original' }) },
        ],
      }],
    }),
  })
  const body: any = await response.json()
  if (!response.ok) return { error: body?.error?.message ?? 'failed', code: body?.error?.code, status: response.status }
  const text = (body.output ?? []).flatMap((o: any) => o.content ?? []).map((c: any) => c.text ?? '').join('')
  return { text, model: body.model, usage: body.usage, stop: body.status }
}

async function askClaude(model: string, image: string, mimeType: string, oidc: string, effort?: string) {
  // Through Vercel's AI Gateway, which signs in with this deployment's own identity.
  const direct = process.env.ANTHROPIC_API_KEY
  const client = direct ? new Anthropic() : new Anthropic({ apiKey: oidc, baseURL: 'https://ai-gateway.vercel.sh' })
  try {
    const message = await client.messages.stream({
      model: direct ? model.replace(/\.(\d)$/, '-$1') : `anthropic/${model}`,
      max_tokens: 32_000,
      output_config: { ...(effort ? { effort: effort as 'low' } : {}), format: { type: 'json_schema', schema: SCHEMA as unknown as Record<string, unknown> } },
      messages: [{ role: 'user', content: [{ type: 'image', source: { type: 'base64', media_type: mimeType as 'image/png', data: image } }, { type: 'text', text: PROMPT }] }],
    }).finalMessage()
    return { text: message.content.map((b) => (b.type === 'text' ? b.text : '')).join(''), model: message.model, usage: message.usage, stop: message.stop_reason }
  } catch (error) {
    return error instanceof Anthropic.APIError ? { error: error.message, status: error.status } : { error: String(error) }
  }
}

export default async function handler(req: any, res: any) {
  if (process.env.VERCEL_ENV === 'production' || req.method !== 'POST' || !allowed(req.headers['x-test-token'])) return res.status(404).end()
  const { model, imageBase64, mimeType = 'image/png', old = false, effort } = req.body ?? {}
  if (!MODELS.includes(model) || typeof imageBase64 !== 'string') return res.status(400).json({ error: 'bad request' })
  const started = Date.now()
  const answer = model.startsWith('claude-')
    ? await askClaude(model, imageBase64, mimeType, req.headers['x-vercel-oidc-token'] ?? '', effort)
    : await askOpenAI(model, imageBase64, mimeType, Boolean(old), effort)
  return res.status(200).json({ ...answer, ms: Date.now() - started })
}

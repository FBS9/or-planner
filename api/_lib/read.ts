import Anthropic from '@anthropic-ai/sdk'
import { FIELDS, PROMPT, SCHEMA } from './prompt.js'

/** Reads the screenshot well for its price. Change it with EXTRACT_MODEL. */
export const DEFAULT_MODEL = 'gpt-6.2-sol'
const SMALL_MODEL = 'gpt-5.4-mini'

export class ReadError extends Error {
  constructor(message: string, readonly status = 502) { super(message) }
}

export interface Extraction {
  kind: 'scheduled' | 'auto' | 'history' | 'unknown'
  accountName: string
  scheduledColumnVisible: boolean
  visibleRowCount: number
  rows: Record<string, string | string[]>[]
  model: string
}

export interface Image { base64: string; mimeType: 'image/png' | 'image/jpeg' | 'image/webp' }

const parse = (text: string): unknown => {
  try { return JSON.parse(text) } catch { throw new ReadError('The AI gave an unreadable answer. Try this screenshot again.') }
}

/** Never trust the shape of what comes back, even with a strict schema. */
export function clean(value: unknown, model: string): Extraction {
  const raw = (value && typeof value === 'object' ? value : {}) as Record<string, any>
  if (!Array.isArray(raw.rows)) throw new ReadError('The AI gave an incomplete answer. Try this screenshot again.')
  const text = (v: unknown) => (typeof v === 'string' ? v.replace(/\s+/g, ' ').trim().replace(/^(n\/a|null|none|-+|—)$/i, '') : '')
  const kind = ['scheduled', 'auto', 'history'].includes(raw.kind) ? raw.kind : 'unknown'
  const rows = raw.rows.filter((r: unknown) => r && typeof r === 'object').map((r: Record<string, unknown>) => ({
    number: text(r.number), date: text(r.date), time: text(r.time), hospital: text(r.hospital), category: text(r.category), procedure: text(r.procedure),
    surgeon: text(r.surgeon), scheduled: text(r.scheduled), status: text(r.status),
    unclear: Array.isArray(r.unclear) ? FIELDS.filter((f) => (r.unclear as unknown[]).includes(f)) : [],
  }))
  return {
    kind,
    accountName: text(raw.accountName),
    scheduledColumnVisible: raw.scheduledColumnVisible === true,
    visibleRowCount: Number.isInteger(raw.visibleRowCount) ? raw.visibleRowCount : rows.length,
    rows,
    model,
  }
}

/** Calls OpenAI and turns its failures into something a person can act on. */
export async function callOpenAI(request: { model: string } & Record<string, unknown>): Promise<{ body: any; model: string }> {
  const key = process.env.OPENAI_API_KEY
  if (!key) throw new ReadError('OPENAI_API_KEY is missing in the Vercel project settings.', 500)
  const response = await fetch('https://api.openai.com/v1/responses', {
    method: 'POST',
    headers: { Authorization: `Bearer ${key}`, 'Content-Type': 'application/json' },
    body: JSON.stringify({ store: false, ...request }),
  })
  const body: any = await response.json().catch(() => ({}))
  if (!response.ok) {
    const code = body?.error?.code
    // The key may not have access to the newer model yet.
    if ((code === 'model_not_found' || response.status === 404) && request.model !== SMALL_MODEL) return callOpenAI({ ...request, model: SMALL_MODEL })
    if (code === 'insufficient_quota') throw new ReadError('Your OpenAI account is out of credit. Add credit at platform.openai.com, then try again.', 402)
    if (response.status === 429) throw new ReadError('OpenAI is busy. Wait a minute, then try again.', 429)
    if (response.status === 401) throw new ReadError('OpenAI did not accept the API key saved in Vercel.', 502)
    throw new ReadError(body?.error?.message || 'OpenAI could not answer. Try again.')
  }
  return { body, model: request.model }
}

async function readWithOpenAI(image: Image, asked: string): Promise<Extraction> {
  const { body, model } = await callOpenAI({
    model: asked,
    reasoning: { effort: process.env.EXTRACT_EFFORT || 'low' },
    input: [{
      role: 'user',
      content: [
        { type: 'input_text', text: PROMPT },
        // Full resolution. The default shrinks a wide table until dates blur.
        { type: 'input_image', image_url: `data:${image.mimeType};base64,${image.base64}`, detail: 'original' },
      ],
    }],
    text: { format: { type: 'json_schema', name: 'salesforce_rows', strict: true, schema: SCHEMA } },
  })
  if (body.status === 'incomplete') throw new ReadError('This screenshot has too many rows to read at once. Split it in two.')
  const parts = (body.output ?? []).flatMap((item: any) => item.content ?? [])
  if (parts.some((part: any) => part.type === 'refusal')) throw new ReadError('The AI declined to read this screenshot.')
  return clean(parse(parts.filter((part: any) => part.type === 'output_text').map((part: any) => part.text).join('')), model)
}

async function readWithClaude(image: Image, model: string): Promise<Extraction> {
  if (!process.env.ANTHROPIC_API_KEY) throw new ReadError('ANTHROPIC_API_KEY is missing in the Vercel project settings.', 500)
  const client = new Anthropic()
  try {
    const message = await client.beta.messages.stream({
      model,
      max_tokens: 32_000,
      betas: ['server-side-fallback-2026-07-01'],
      fallbacks: 'default',
      output_config: {
        effort: (process.env.EXTRACT_EFFORT as 'low' | 'medium' | 'high' | undefined) || 'medium',
        format: { type: 'json_schema', schema: SCHEMA as unknown as Record<string, unknown> },
      },
      messages: [{
        role: 'user',
        content: [
          { type: 'image', source: { type: 'base64', media_type: image.mimeType, data: image.base64 } },
          { type: 'text', text: PROMPT },
        ],
      }],
    }).finalMessage()
    if (message.stop_reason === 'refusal') throw new ReadError('The AI declined to read this screenshot.')
    if (message.stop_reason === 'max_tokens') throw new ReadError('This screenshot has too many rows to read at once. Split it in two.')
    if (message.stop_reason !== 'end_turn') throw new ReadError('The AI gave an incomplete answer. Try this screenshot again.')
    return clean(parse(message.content.map((block) => (block.type === 'text' ? block.text : '')).join('')), message.model)
  } catch (error) {
    if (error instanceof ReadError) throw error
    if (error instanceof Anthropic.RateLimitError) throw new ReadError('Claude is busy. Wait a minute, then try again.', 429)
    if (error instanceof Anthropic.AuthenticationError) throw new ReadError('Anthropic did not accept the API key saved in Vercel.')
    throw new ReadError(error instanceof Error ? error.message : 'Claude could not read this screenshot.')
  }
}

export function readScreenshot(image: Image): Promise<Extraction> {
  const model = process.env.EXTRACT_MODEL?.trim() || DEFAULT_MODEL
  return model.startsWith('claude-') ? readWithClaude(image, model) : readWithOpenAI(image, model)
}

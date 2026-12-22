import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import handler from '../api/extract-salesforce-cases'

const PNG = 'iVBORw0KGgo='
const answer = { kind: 'history', accountName: 'Northside', scheduledColumnVisible: true, visibleRowCount: 1, rows: [{ number: '', date: '3/16/2026', time: '', hospital: 'N/A', category: 'General Surgery', procedure: 'Cholecystectomy', surgeon: 'Dana  Whitfield', scheduled: '', status: 'Completed', unclear: ['time', 'nonsense'] }] }
const openai = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status })
const good = () => openai({ status: 'completed', output: [{ type: 'reasoning' }, { type: 'message', content: [{ type: 'output_text', text: JSON.stringify(answer) }] }] })

const calls: { url: string; body: any }[] = []
let replies: (() => Response)[] = []
let signedIn = 200
let membership: unknown = [{ role: 'member' }]

async function post(body: unknown, headers: Record<string, string> = { authorization: 'Bearer user-token' }) {
  let status = 0
  let json: any
  const res: any = { setHeader() {}, status(code: number) { status = code; return res }, json(value: unknown) { json = value } }
  await handler({ method: 'POST', headers, body } as any, res)
  return { status, json }
}

beforeEach(() => {
  calls.length = 0
  replies = [good]
  signedIn = 200
  membership = [{ role: 'member' }]
  vi.stubEnv('OPENAI_API_KEY', 'test')
  vi.stubEnv('VITE_SUPABASE_URL', 'https://db.test')
  vi.stubEnv('VITE_SUPABASE_ANON_KEY', 'anon')
  vi.stubGlobal('fetch', async (url: string, init: any) => {
    if (url.startsWith('https://db.test')) return new Response(JSON.stringify(membership), { status: signedIn })
    calls.push({ url, body: JSON.parse(init.body) })
    return replies.shift()!()
  })
})
afterEach(() => { vi.unstubAllEnvs(); vi.unstubAllGlobals() })

it('sends the picture at full size and returns tidy rows', async () => {
  const { status, json } = await post({ imageBase64: PNG, mimeType: 'image/png' })
  expect(status).toBe(200)
  expect(calls[0].body.input[0].content[1]).toMatchObject({ detail: 'original', image_url: `data:image/png;base64,${PNG}` })
  expect(calls[0].body.text.format).toMatchObject({ type: 'json_schema', strict: true })
  expect(json).toMatchObject({ kind: 'history', model: 'gpt-6.2-sol', rows: [{ surgeon: 'Dana Whitfield', hospital: '', unclear: ['time'] }] })
})
it('uses the model from the settings', async () => {
  vi.stubEnv('EXTRACT_MODEL', 'gpt-test')
  expect((await post({ imageBase64: PNG, mimeType: 'image/png' })).json.model).toBe('gpt-test')
})
it('falls back to the old model when the key cannot use the new one', async () => {
  replies = [() => openai({ error: { code: 'model_not_found' } }, 404), good]
  expect((await post({ imageBase64: PNG, mimeType: 'image/png' })).json.model).toBe('gpt-5.4-mini')
})
it('refuses strangers and says when the database is asleep', async () => {
  expect((await post({ imageBase64: PNG, mimeType: 'image/png' }, {})).status).toBe(401)
  signedIn = 401
  expect((await post({ imageBase64: PNG, mimeType: 'image/png' })).status).toBe(401)
  signedIn = 503
  expect((await post({ imageBase64: PNG, mimeType: 'image/png' })).json.error).toContain('paused')
  expect(calls).toHaveLength(0)
})
it('refuses someone who has an account but was not invited or was removed', async () => {
  membership = []
  const { status, json } = await post({ imageBase64: PNG, mimeType: 'image/png' })
  expect(status).toBe(403)
  expect(json.error).toContain('invited')
  expect(calls).toHaveLength(0)
})
it('explains bad files, cut-off answers and missing credit', async () => {
  expect((await post({ imageBase64: 'x', mimeType: 'application/pdf' })).status).toBe(400)
  replies = [() => openai({ status: 'incomplete', output: [] })]
  expect((await post({ imageBase64: PNG, mimeType: 'image/png' })).json.error).toContain('Split it')
  replies = [() => openai({ error: { code: 'insufficient_quota' } }, 429)]
  expect((await post({ imageBase64: PNG, mimeType: 'image/png' })).json.error).toContain('credit')
})

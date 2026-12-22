import { readFileSync } from 'node:fs'
import { afterEach, expect, it, vi } from 'vitest'
import { POST } from '../api/keep-awake'
import { inviteFromLink, inviteLink } from '../src/lib/invite'

afterEach(() => { vi.unstubAllGlobals(); vi.unstubAllEnvs() })

it('puts the invite in the part of the link that is never sent to a server', () => {
  const link = new URL(inviteLink({ email: 'dana+or@x.test', code: 'abc' }, 'https://app.test'))
  expect(link.pathname + link.search).toBe('/')
  expect(inviteFromLink(link.hash)).toEqual({ email: 'dana+or@x.test', code: 'abc' })
  expect(inviteFromLink('#setup')).toBeNull()
  expect(inviteFromLink('#join?email=a@x.test')).toBeNull()
})

it('keeps the database check-in private and on a schedule', () => {
  const config = JSON.parse(readFileSync('vercel.json', 'utf8'))
  expect(config.schedules['keep-database-awake'].function).toBe('api/keep-awake')
  expect(config.functions['api/keep-awake.ts'].experimentalTriggers).toEqual([{ type: 'schedule/v1beta' }])
})

it('asks the database for something, and fails loudly when it is asleep', async () => {
  vi.stubEnv('VITE_SUPABASE_URL', 'https://db.test'); vi.stubEnv('VITE_SUPABASE_ANON_KEY', 'anon')
  const asked: string[] = []
  let status = 200
  vi.stubGlobal('fetch', async (url: string) => { asked.push(url); return new Response('[]', { status }) })
  const run = () => POST(new Request('https://app.test/api/keep-awake', { method: 'POST', headers: { 'ce-specversion': '1.0', 'ce-type': 'com.vercel.schedule.v1beta', 'ce-source': 's', 'ce-id': '1', 'ce-vssscheduledat': '2026-12-23T00:00:00Z', 'ce-vssscheduleid': 'i', 'ce-vssschedulename': 'keep-database-awake', 'ce-vssnamespace': 'default', 'ce-vssschedulesource': 'static', 'ce-vssexpression': '0 */6 * * *' } }))
  expect((await run()).status).toBe(200)
  expect(asked[0]).toContain('https://db.test/rest/v1/')
  status = 540
  await expect(run().then((r) => { if (!r.ok) throw new Error(String(r.status)) })).rejects.toThrow()
})

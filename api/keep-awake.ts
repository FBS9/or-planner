import { handleSchedule } from '@vercel/schedules'
import { database } from './_lib/auth.js'

/**
 * The free database pauses after about a week of little use, so this asks it
 * for something a few times a day. Signed out, the row policies return no rows,
 * so it never sees a case. It has no public address. Only the schedule in
 * vercel.json can run it, and only on the live app.
 */
export const POST = handleSchedule(async () => {
  const db = database()
  if (!db) throw new Error('The database address is not set.')
  const response = await fetch(`${db.url}/rest/v1/or_planner_sync?select=id&limit=1`, { headers: { apikey: db.key }, signal: AbortSignal.timeout(20_000) })
  if (!response.ok) throw new Error(`The database answered ${response.status}. It may be paused.`)
  console.log('The database is awake')
})

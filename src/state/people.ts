import { cloud } from './sync'
import type { Invite } from '../lib/invite'

export interface Member { user_id: string; email: string; role: 'owner' | 'member' }
export interface People { members: Member[]; invites: Invite[] }

const PROBLEM = 'That did not work. Check your connection and try again.'

/** Everyone with access, or null when the person signed in is not the owner: others only see their own row. */
export async function loadPeople(): Promise<People | null> {
  const db = cloud()
  if (!db) return null
  const { data: members, error } = await db.from('app_members').select('user_id, email, role').order('joined_at')
  if (error) throw new Error(PROBLEM)
  if (!members.some((m) => m.role === 'owner')) return null
  const { data: invites, error: failed } = await db.from('app_invites').select('email, code').order('created_at')
  if (failed) throw new Error(PROBLEM)
  return { members, invites }
}

/** Returns the invite, or null when that person has an account and can simply sign in. */
export async function invite(email: string): Promise<Invite | null> {
  const { data, error } = await cloud()!.from('app_invites').insert({ email: email.trim().toLowerCase() }).select('email, code')
  if (error) throw new Error(error.code === '23505' ? 'You already invited this person. Their link is in the list.' : error.code === '23514' ? 'Enter a full email address.' : PROBLEM)
  return data[0] ?? null
}

export async function cancelInvite(email: string) {
  const { error } = await cloud()!.from('app_invites').delete().eq('email', email)
  if (error) throw new Error(PROBLEM)
}

/** Stops their sync and AI. Their own planner stays, in case they come back. */
export async function removeMember(userId: string) {
  const { error } = await cloud()!.from('app_members').delete().eq('user_id', userId)
  if (error) throw new Error(PROBLEM)
}

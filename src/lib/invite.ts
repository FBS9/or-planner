export interface Invite { email: string; code: string }

/** After the # so the code is never sent to a server or kept in its logs. */
export const inviteLink = ({ email, code }: Invite, origin: string) => `${origin}/#join?${new URLSearchParams({ email, code })}`

export function inviteFromLink(hash: string): Invite | null {
  if (!hash.startsWith('#join?')) return null
  const query = new URLSearchParams(hash.slice(6))
  const [email, code] = [query.get('email') ?? '', query.get('code') ?? '']
  return email && code ? { email, code } : null
}

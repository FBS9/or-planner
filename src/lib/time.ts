/**
 * Minutes since midnight, or null when the text is not a time.
 * ORs run in the daytime, so a bare "1:00" to "5:59" means the afternoon.
 */
export const toMinutes = (value: string): number | null => {
  const text = String(value || '').toLowerCase().replace(/[\s.]/g, '')
  const match = text.match(/^(\d{1,2})(?::?(\d{2}))?(?::\d{2})?(am?|pm?)?$/)
  if (!match) return null
  let hours = Number(match[1])
  const minutes = Number(match[2] || 0)
  if (hours > 23 || minutes > 59) return null
  const suffix = match[3]?.[0]
  if (suffix && hours > 12) return null
  if (suffix === 'p' && hours < 12) hours += 12
  else if (suffix === 'a' && hours === 12) hours = 0
  else if (!suffix && hours >= 1 && hours <= 5 && match[1].length === 1) hours += 12
  return hours * 60 + minutes
}

export const fromMinutes = (minutes: number) => {
  const hours = Math.floor(minutes / 60)
  return `${hours % 12 || 12}:${String(minutes % 60).padStart(2, '0')} ${hours < 12 ? 'AM' : 'PM'}`
}

/** "730", "7:30" and "7:30am" all become "7:30 AM". Text that is not a time stays as typed. */
export const tidyTime = (value: string) => {
  const minutes = toMinutes(value)
  return minutes === null ? value.trim() : fromMinutes(minutes)
}

/** Cases with no time come first, so they are not missed. */
export const byTime = (a: { time: string; id: string }, b: { time: string; id: string }) => {
  const left = toMinutes(a.time) ?? -1
  const right = toMinutes(b.time) ?? -1
  return left - right || a.id.localeCompare(b.id)
}

export const DAYS = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday']

const pad = (n: number) => String(n).padStart(2, '0')

export const toKey = (d: Date) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`

export const fromKey = (key: string) => {
  const [y, m, d] = key.split('-').map(Number)
  return new Date(y, m - 1, d)
}

export const isKey = (value: string) => {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(value)) return false
  return toKey(fromKey(value)) === value
}

export const todayKey = () => toKey(new Date())

export const addDays = (key: string, days: number) => {
  const d = fromKey(key)
  d.setDate(d.getDate() + days)
  return toKey(d)
}

/** Whole days from a to b. Negative when b is earlier. */
export const daysBetween = (a: string, b: string) => {
  const utc = (key: string) => {
    const [y, m, d] = key.split('-').map(Number)
    return Date.UTC(y, m - 1, d)
  }
  return Math.round((utc(b) - utc(a)) / 86_400_000)
}

export const weekOf = (key: string, weekStartDay: string) => {
  const start = Math.max(0, DAYS.indexOf(weekStartDay))
  const first = addDays(key, -((fromKey(key).getDay() - start + 7) % 7))
  return Array.from({ length: 7 }, (_, i) => addDays(first, i))
}

const format = (key: string, options: Intl.DateTimeFormatOptions) =>
  fromKey(key).toLocaleDateString('en-US', options)

export const formatDay = (key: string) => format(key, { weekday: 'short', month: 'short', day: 'numeric' })
export const formatLong = (key: string) => format(key, { weekday: 'long', month: 'long', day: 'numeric' })
export const formatShort = (key: string) => format(key, { month: 'short', day: 'numeric' })
export const weekdayName = (key: string) => format(key, { weekday: 'long' })

/**
 * Reads the date formats Salesforce shows. When the year is missing, picks the
 * year that puts the date closest to today.
 */
export const parseDate = (text: string, today = todayKey()): string => {
  const value = text.trim().replace(/\s+/g, ' ')
  if (!value) return ''
  if (isKey(value)) return value

  let month = 0
  let day = 0
  let year = 0

  const numeric = value.match(/^(?:[A-Za-z]+,? )?(\d{1,2})[/\-.](\d{1,2})(?:[/\-.](\d{2}|\d{4}))?\b/)
  const named = value.match(/^(?:[A-Za-z]+,? )?([A-Za-z]{3,9})\.? (\d{1,2})(?:st|nd|rd|th)?(?:,? (\d{4}))?\b/)
  if (numeric) {
    month = Number(numeric[1])
    day = Number(numeric[2])
    year = Number(numeric[3] || 0)
    if (year && year < 100) year += 2000
  } else if (named) {
    const names = ['jan', 'feb', 'mar', 'apr', 'may', 'jun', 'jul', 'aug', 'sep', 'oct', 'nov', 'dec']
    month = names.indexOf(named[1].slice(0, 3).toLowerCase()) + 1
    day = Number(named[2])
    year = Number(named[3] || 0)
  }
  if (!month || !day) return ''

  const build = (y: number) => {
    const key = `${y}-${pad(month)}-${pad(day)}`
    return isKey(key) ? key : ''
  }
  if (year) return build(year)
  const thisYear = Number(today.slice(0, 4))
  return [thisYear - 1, thisYear, thisYear + 1]
    .map(build)
    .filter(Boolean)
    .sort((a, b) => Math.abs(daysBetween(today, a)) - Math.abs(daysBetween(today, b)))[0] || ''
}

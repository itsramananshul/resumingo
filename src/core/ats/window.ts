// Deterministic parsing and comparison of graduation dates and posting windows.

export interface MonthYear {
  year: number
  month: number // 1..12
}

export type GraduationWindow =
  | { kind: 'between'; start: MonthYear; end: MonthYear; text: string }
  | { kind: 'single'; date: MonthYear; text: string }
  | { kind: 'class_of'; year: number; text: string }

const MONTH_INDEX: Record<string, number> = {
  jan: 1, january: 1, feb: 2, february: 2, mar: 3, march: 3, apr: 4, april: 4,
  may: 5, jun: 6, june: 6, jul: 7, july: 7, aug: 8, august: 8, sep: 9, sept: 9,
  september: 9, oct: 10, october: 10, nov: 11, november: 11, dec: 12, december: 12
}

function monthNumber(name: string): number {
  return MONTH_INDEX[name.toLowerCase().replace(/\.$/, '')] ?? NaN
}

const monthYear = /\b(Jan(?:uary)?|Feb(?:ruary)?|Mar(?:ch)?|Apr(?:il)?|May|Jun(?:e)?|Jul(?:y)?|Aug(?:ust)?|Sep(?:t(?:ember)?)?|Oct(?:ober)?|Nov(?:ember)?|Dec(?:ember)?)\b([.\s,-]*)(\d{4})\b/i

/** Extract a month name plus a four digit year, for example "May 2028" or "December 2027". */
export function parseMonthYear(text: string): MonthYear | null {
  const match = monthYear.exec(text)
  if (!match) return null
  const month = monthNumber(match[1])
  const year = Number(match[3])
  if (!Number.isInteger(month) || !Number.isInteger(year)) return null
  return { year, month }
}

/**
 * Parse a required graduation window from a posting. Recognizes:
 *  - Two month/year values joined by and, to, through, or a dash
 *  - "expected graduation of May 2028" (single)
 *  - "Class of 2028"
 * Returns null when no window can be read.
 */
export function parseGraduationWindow(text: string): GraduationWindow | null {
  const source = text.trim()
  if (!source) return null

  for (const first of source.matchAll(new RegExp(monthYear.source, 'gi'))) {
    const tail = source.slice(first.index + first[0].length)
    const separator = /^\s*(?:and\b|to\b|through\b|[-\u2013\u2014])\s*/i.exec(tail)
    if (separator) {
      const second = tail.slice(separator[0].length)
      const start = parseMonthYear(first[0])
      const end = monthYear.exec(second)?.index === 0 ? parseMonthYear(second) : null
      if (start && end && compare(start, end) <= 0) return { kind: 'between', start, end, text: source }
    }
  }

  const classOf = /\bclass\s+of\s+(\d{4})\b/i.exec(source)
  if (classOf) return { kind: 'class_of', year: Number(classOf[1]), text: source }

  const single = parseMonthYear(source)
  if (single) return { kind: 'single', date: single, text: source }

  return null
}

function compare(a: MonthYear, b: MonthYear): number {
  return (a.year * 12 + a.month) - (b.year * 12 + b.month)
}

/** True when a graduation date satisfies the required window. */
export function graduationMeets(graduation: MonthYear, window: GraduationWindow): boolean {
  if (window.kind === 'between') {
    return compare(graduation, window.start) >= 0 && compare(graduation, window.end) <= 0
  }
  if (window.kind === 'single') {
    return compare(graduation, window.date) <= 0
  }
  return graduation.year === window.year
}

/** Suggest the latest month when the current date does not satisfy the posting. */
export function graduationWindowSuggestion(profile: string, windowText: string): string | null {
  const date = parseMonthYear(profile)
  const window = parseGraduationWindow(windowText)
  if (!window || (date && graduationMeets(date, window))) return null
  const latest = window.kind === 'between' ? window.end : window.kind === 'single' ? window.date : { year: window.year, month: 12 }
  if (!graduationMeets(latest, window)) return null
  if (!date) {
    const format = new Intl.DateTimeFormat('en-US', { month: 'long', timeZone: 'UTC' })
    return 'Expected ' + format.format(new Date(Date.UTC(2000, latest.month - 1))) + ' ' + latest.year
  }
  return profile.replace(monthYear, (_, month: string, separator: string) => {
    const abbreviated = month.toLowerCase() !== 'may' && month.length <= 4 && !/^(june|july)$/i.test(month)
    const format = new Intl.DateTimeFormat('en-US', { month: abbreviated ? 'short' : 'long', timeZone: 'UTC' })
    const name = format.format(new Date(Date.UTC(2000, latest.month - 1)))
    const styled = month === month.toUpperCase() ? name.toUpperCase() : month === month.toLowerCase() ? name.toLowerCase() : name
    return styled + separator + String(latest.year).padStart(4, '0')
  })
}

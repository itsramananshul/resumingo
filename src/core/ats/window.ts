// Deterministic graduation window parsing. Never suggests changing a graduation date:
// it only reports whether the profile's graduation falls inside a posting's required window.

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

/** Extract a month name plus a four digit year, for example "May 2028" or "December 2027". */
export function parseMonthYear(text: string): MonthYear | null {
  const match = /\b(Jan(?:uary)?|Feb(?:ruary)?|Mar(?:ch)?|Apr(?:il)?|May|Jun(?:e)?|Jul(?:y)?|Aug(?:ust)?|Sep(?:t(?:ember)?)?|Oct(?:ober)?|Nov(?:ember)?|Dec(?:ember)?)\b[.\s,-]*(\d{4})\b/i
    .exec(text)
  if (!match) return null
  const month = monthNumber(match[1])
  const year = Number(match[2])
  if (!Number.isInteger(month) || !Number.isInteger(year)) return null
  return { year, month }
}

/**
 * Parse a required graduation window from a posting. Recognizes:
 *  - "graduating between December 2027 and May 2028"
 *  - "from December 2027 to May 2028"
 *  - "expected graduation of May 2028" (single)
 *  - "Class of 2028"
 * Returns null when no window can be read.
 */
export function parseGraduationWindow(text: string): GraduationWindow | null {
  const source = text.trim()
  if (!source) return null

  const between = /\bbetween\b\s+(.+?)\s+\band\b\s+(.+)$/i.exec(source)
  if (between) {
    const start = parseMonthYear(between[1])
    const end = parseMonthYear(between[2])
    if (start && end) return { kind: 'between', start, end, text: source }
  }

  const fromTo = /\bfrom\b\s+(.+?)\s+\bto\b\s+(.+)$/i.exec(source)
  if (fromTo) {
    const start = parseMonthYear(fromTo[1])
    const end = parseMonthYear(fromTo[2])
    if (start && end) return { kind: 'between', start, end, text: source }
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

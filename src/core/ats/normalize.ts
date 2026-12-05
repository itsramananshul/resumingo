// Keyword normalization and matching for the deterministic ATS layer.
// Pure string helpers: case folding, punctuation stripping, plural tolerance and a
// built in alias table for common skill spellings. No I/O, no model calls.

/**
 * Normalize a term or chunk of text for keyword comparison: Unicode NFKC, lower case,
 * drop typographic apostrophes, keep only letters, numbers, '+' (C++) and '#' (C#),
 * collapse whitespace.
 */
export function normalize(text: string): string {
  return text
    .normalize('NFKC')
    .toLowerCase()
    .replace(/[.\u2018\u2019\u02bc']/g, '')
    .replace(/[^\p{L}\p{N}+#]+/gu, ' ')
    .replace(/\s+/g, ' ')
    .trim()
}

export function escapeRegex(text: string): string {
  return text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
}

// Words that carry no skill signal when a cluster name is split for evidence search.
const CLUSTER_STOPWORDS = new Set(['software', 'application', 'development', 'of', 'and', 'the', 'for', 'with', 'a', 'an'])

export function clusterWords(cluster: string): string[] {
  return normalize(cluster).split(/\s+/).filter((word) => word && !CLUSTER_STOPWORDS.has(word))
}

/** A light morphological stem for plural tolerance ("cases" -> "case"). */
export function stem(word: string): string {
  if (word.length <= 2) return word
  if (!/^[a-z]+$/.test(word)) return word
  if (word.endsWith('ies') && word.length > 3) return word.slice(0, -3) + 'y'
  if (/(?:ss|us|is)$/.test(word)) return word
  if (/(?:ches|shes|xes|zes|ses|oes)$/.test(word)) return word.slice(0, -2)
  if (word.endsWith('s')) return word.slice(0, -1)
  return word
}

const NON_WORD = '[^\\p{L}\\p{N}+#]'

function stemPattern(word: string): string {
  const root = stem(word)
  return /^[a-z]+$/.test(root) ? escapeRegex(root) + 's?' : escapeRegex(root)
}

function phrasePattern(phrase: string): string {
  return phrase.split(/\s+/).filter(Boolean).map(stemPattern).join('[\\s]+')
}

/** Build a word boundary aware regex for a normalized phrase (plural tolerant). */
export function phraseRegex(phrase: string): RegExp {
  return new RegExp('(?:^|' + NON_WORD + ')' + phrasePattern(phrase) + '(?=$|' + NON_WORD + ')', 'u')
}

/** True when `phrase` appears in `haystack` as a whole phrase (case, punctuation, plural tolerant). */
export function matchesPhrase(haystack: string, phrase: string): boolean {
  const needle = normalize(phrase)
  if (!needle) return false
  return phraseRegex(needle).test(normalize(haystack))
}

/** True when a single `word` appears with light morphology tolerance ("test" in "testing"/"tests"). */
export function matchesWord(haystack: string, word: string): boolean {
  const root = stem(normalize(word))
  if (!root) return false
  if (matchesPhrase(haystack, root)) return true
  // Prefix match for inflected forms ("debug" in "debugging", "test" in "testing").
  const re = new RegExp('(?:^|' + NON_WORD + ')' + escapeRegex(root) + '[a-z]*' + '(?=$|' + NON_WORD + ')', 'u')
  return re.test(normalize(haystack))
}

/** Count occurrences of a phrase in the haystack (approximate, enough for the repetition cap). */
export function countPhraseOccurrences(haystack: string, phrase: string): number {
  const needle = normalize(phrase)
  if (!needle) return 0
  const re = new RegExp('(?:^|' + NON_WORD + ')' + phrasePattern(needle) + '(?=$|' + NON_WORD + ')', 'gu')
  return (normalize(haystack).match(re) ?? []).length
}

// Built in alias table keyed by normalized form. Expands a keyword into every spelling
// an ATS parser might treat as equivalent. Additions here are pure data.
const BUILT_IN_ALIASES: Record<string, string[]> = {
  rest: ['restful', 'restful api', 'restful apis', 'rest api', 'rest apis', 'web api'],
  'rest apis': ['rest', 'restful', 'restful api', 'restful apis', 'rest api', 'web api'],
  restful: ['rest', 'restful api', 'restful apis', 'rest apis'],
  'restful apis': ['rest', 'restful', 'rest api', 'rest apis'],
  postgres: ['postgresql'],
  postgresql: ['postgres'],
  'ci cd': ['continuous integration', 'continuous deployment', 'cicd'],
  cicd: ['ci cd', 'continuous integration', 'continuous deployment'],
  'continuous integration': ['ci cd', 'cicd'],
  js: ['javascript'],
  javascript: ['js'],
  ts: ['typescript'],
  typescript: ['ts'],
  k8s: ['kubernetes'],
  kubernetes: ['k8s'],
  node: ['nodejs'],
  nodejs: ['node'],
  ui: ['user interface'],
  'user interface': ['ui'],
  'c sharp': ['c#'],
  'c#': ['c sharp'],
  'sql server': ['mssql', 'ms sql'],
  mssql: ['sql server', 'ms sql'],
  'ms sql': ['sql server', 'mssql'],
  'test automation': ['automated testing', 'automation testing', 'automation test frameworks'],
  'automated testing': ['test automation', 'automation test frameworks'],
  'automation test frameworks': ['automated testing', 'test automation'],
  'test scripts': ['test scripting', 'automated test scripts'],
  'test scripting': ['test scripts'],
  'test cases': ['test case design'],
  'ui testing': ['ui test', 'ui automation'],
  'api testing': ['api test'],
  'mobile testing': ['mobile application testing', 'mobile development', 'mobile'],
  'mobile application testing': ['mobile testing', 'mobile development', 'mobile'],
  'desktop testing': ['desktop application testing', 'desktop application development', 'desktop'],
  'desktop application testing': ['desktop testing', 'desktop application development', 'desktop'],
  debugging: ['debug'],
  troubleshooting: ['troubleshoot'],
  sprints: ['sprint'],
  standups: ['standup', 'stand up']
}

/**
 * Expand a job keyword into the full set of normalized search forms: the term itself,
 * its aliases, and any built in aliases, transitively.
 */
export function expandKeyword(term: string, aliases: string[] = []): string[] {
  const phrases = new Set<string>()
  const seen = new Set<string>()
  const queue = [term, ...aliases]
  while (queue.length) {
    const raw = queue.shift()!
    const current = normalize(raw)
    if (!current || seen.has(current)) continue
    seen.add(current)
    phrases.add(current)
    for (const next of BUILT_IN_ALIASES[current] ?? []) queue.push(next)
  }
  return [...phrases]
}

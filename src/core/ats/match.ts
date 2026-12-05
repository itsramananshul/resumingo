import type { RunMatch } from '../../shared/run'
import type { Identity, JobDescription, ResumeBody, ResumeStrictness } from '../../shared/types'
import { excludedKeywords } from '../lint'
import { matchJobTitle } from './keywords'
import { expandKeyword, normalize, phraseRegex, stem } from './normalize'

const genericTerms = new Set(['intern', 'internship', 'software', 'software development', 'software engineering',
  'development', 'engineering', 'engineer', 'developer', 'team', 'teamwork', 'company', 'equal opportunity employer'])

function meaningful(term: string, job: JobDescription): boolean {
  const key = normalize(term)
  if (!key || genericTerms.has(key) || key === normalize(job.job_title) || key === normalize(job.company)) return false
  const words = key.split(' ')
  return !words.every((word) => genericTerms.has(word) || ['development', 'co', 'op', 'junior', 'senior'].includes(word))
}

function technicalStem(word: string): string {
  const root = stem(word)
  if (root.length < 5 || !/^[a-z]+$/.test(root)) return root
  const base = root.replace(/(?:ing|ed)$/, '')
  return base === root || base.length < 4 ? root : base.replace(/([gntp])\1$/, '$1')
}

function keywordMatcher(text: string): (forms: string[]) => boolean {
  const normalized = normalize(text)
  const dotNet = /(?:^|[^\p{L}\p{N}])(?:asp)?\.net\b/iu.test(text)
  const stemmed = normalized.split(' ').map(technicalStem).join(' ')
  return (forms) => forms.some((form) => {
    const term = normalize(form)
    if (term === 'net') return dotNet
    return phraseRegex(term).test(normalized) || phraseRegex(term.split(' ').map(technicalStem).join(' ')).test(stemmed)
  })
}

export function scoreJobMatch(input: {
  job: JobDescription; identity: Identity; body: ResumeBody; resumeText: string; material: string;
  strictness: ResumeStrictness; target: number; allowed?: string[]; weak: string[]
}): RunMatch {
  const { job, identity, body, resumeText, material, strictness, target, allowed = [], weak } = input
  const exclude = excludedKeywords(body, identity, job)
  const approved = new Set(allowed.map(normalize))
  const fromMaterial = keywordMatcher(material)
  const inResume = keywordMatcher(resumeText)
  const terms = [...job.hard_skills].filter(({ term }) => meaningful(term, job) && !exclude(term))
    .sort((a, b) => Number(b.importance === 'required') - Number(a.importance === 'required') || b.frequency - a.frequency)
  const seen = new Set<string>()
  let possible = 0
  let matched = 0
  let total = 0
  const addable: RunMatch['addable'] = []
  const gaps: RunMatch['gaps'] = []
  for (const { term, aliases, importance, frequency } of terms) {
    const key = normalize(term)
    if (seen.has(key)) continue
    seen.add(key)
    const forms = expandKeyword(term, aliases).filter((form) => meaningful(form, job) && !exclude(form))
    const weight = importance === 'required' ? 2 : 1
    total += weight
    if (strictness === 'none' || approved.has(key) || fromMaterial(forms)) {
      possible += weight
      if (inResume(forms)) matched += weight
      else addable.push({ term, importance, frequency })
    } else gaps.push({ term, importance, frequency })
  }
  const percent = (value: number) => total ? Math.round(value * 100 / total) : 100
  return { rate: percent(matched), best: percent(possible), target, addable, gaps,
    title: matchJobTitle(resumeText, job.job_title), weak }
}

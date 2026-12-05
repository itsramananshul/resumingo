import type { GraduationOverride, RunRequirement, RunState } from '../../shared/run'
import type { ResumeBody } from '../../shared/types'
import { graduationWindowSuggestion } from '../ats/window'

export function prefillGraduationOverride(state: RunState, profile: string, globalOverride: string | null): void {
  const option = state.options.graduationOverride
  const suggestion = graduationWindowSuggestion(profile, state.job?.graduation_window ?? '')
  // New runs always supply an option. Older runs can still use the workspace setting when analyzed again.
  const legacy = option === undefined
  const chosen = legacy && globalOverride?.trim()
    ? { enabled: true, value: globalOverride.trim(), source: 'user' as const }
    : option?.source === 'user' ? option : {
      enabled: option?.enabled ?? false,
      value: suggestion ?? (profile || null),
      source: suggestion ? 'posting_window' as const : 'profile' as const
    }
  applyGraduationOverride(state, chosen, profile)
}

export function applyGraduationOverride(state: RunState, option: GraduationOverride, profile: string): void {
  state.options.graduationOverride = option
  if (option.enabled && option.value && option.value !== profile) {
    state.graduationOverride = { value: option.value, profile, source: option.source }
  } else {
    delete state.graduationOverride
  }
}

export function gpaFrom(degree: string): string {
  return degree.match(/\bGPA\s*:?\s*(\d+(?:\.\d+)?)/i)?.[1] ?? ''
}

export function minimumGpa(education: string): string | undefined {
  const number = '(\\d+(?:\\.\\d+)?)'
  const minimum = '(?:minimum(?:\\s+(?:of|required))?|at least)'
  const options = [
    'GPA\\s*:?\\s*(?:of\\s+)?' + minimum + '\\s*:?\\s*' + number,
    minimum + '\\s*(?:cumulative\\s+)?GPA\\s*:?\\s*(?:of\\s+)?' + number,
    minimum + '\\s*' + number + '\\s*(?:cumulative\\s+)?GPA',
    number + '\\s*(?:cumulative\\s+)?GPA\\s*(?:minimum|required)',
    'GPA\\s*:?\\s*(?:of\\s+)?' + number + '\\s*(?:\\+|or\\s+(?:above|higher|better|greater|more)|minimum|required)',
    number + '\\s*(?:\\+|or\\s+(?:above|higher|better|greater|more))\\s*(?:cumulative\\s+)?GPA',
    'requires?\\s+(?:a\\s+)?(?:cumulative\\s+)?GPA\\s*(?:of\\s+)?' + number
  ]
  return options.map((pattern) => new RegExp('\\b' + pattern, 'i').exec(education)?.[1])
    .find((value) => value !== undefined)
}

export function prepareRequirements(state: RunState, body: ResumeBody): void {
  const job = state.job!
  const previous = state.requirements ?? []
  const requirements: RunRequirement[] = []
  const gpa = gpaFrom(body.education.degree_line)
  const suggestedGpa = minimumGpa(job.education_requirements)
  if (suggestedGpa && (!gpa || Number(gpa) < Number(suggestedGpa))) {
    requirements.push({ kind: 'gpa', posting: 'a minimum GPA of ' + suggestedGpa, current: gpa, suggested: suggestedGpa })
  }
  const graduation = body.education.date
  const suggestedDate = graduationWindowSuggestion(graduation, job.graduation_window)
  if (suggestedDate) {
    const option = state.options.graduationOverride
    const answer: RunRequirement['answer'] = option?.enabled === false ? { choice: 'keep', value: graduation }
      : state.graduationOverride?.source === 'user' ? { choice: 'custom', value: state.graduationOverride.value }
      : { choice: 'job', value: suggestedDate }
    requirements.push({ kind: 'graduation', posting: job.graduation_window, current: graduation, suggested: suggestedDate, answer })
  }
  const authorization = job.work_authorization.trim()
  if (authorization) requirements.push({ kind: 'work_authorization', posting: authorization, current: '' })
  for (const requirement of requirements) {
    const existing = previous.find(({ kind, posting, current }) =>
      kind === requirement.kind && posting === requirement.posting && current === requirement.current)
    requirement.answer = existing?.answer ?? requirement.answer
  }
  state.requirements = requirements
  const answer = requirements.find(({ kind }) => kind === 'graduation')?.answer
  if (answer) applyGraduationOverride(state, { enabled: answer.choice !== 'keep', value: answer.value || null,
    source: answer.choice === 'job' ? 'posting_window' : answer.choice === 'custom' ? 'user' : 'profile' }, graduation)
}

export function applyRequirementAnswers(body: ResumeBody, state: Pick<RunState, 'graduationOverride' | 'requirements'>): void {
  const graduation = state.requirements?.find(({ kind }) => kind === 'graduation')?.answer
  if (state.graduationOverride || graduation) body.education.date = state.graduationOverride?.value ?? graduation!.value
  const gpa = state.requirements?.find(({ kind }) => kind === 'gpa')?.answer
  if (!gpa) return
  const degree = body.education.degree_line
  const field = /\bGPA\s*:?\s*\d+(?:\.\d+)?(?:\s*\/\s*\d+(?:\.\d+)?)?/i
  if (!gpa.value) body.education.degree_line = degree.replace(new RegExp('(?:[|,]\\s*)?' + field.source, 'i'), '').trim()
  else if (gpaFrom(degree) !== gpa.value) {
    body.education.degree_line = field.test(degree) ? degree.replace(field, 'GPA: ' + gpa.value) : degree + ' | GPA: ' + gpa.value
  }
}

export function restoreRunEducation(body: ResumeBody, state: RunState): void {
  // A Git undo of a bullet edit may restore an older body file.
  const date = state.body?.education.date
  if (state.options?.graduationOverride && date !== undefined) body.education.date = date
  applyRequirementAnswers(body, state)
}

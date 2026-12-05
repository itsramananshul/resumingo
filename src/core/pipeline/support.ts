import { join } from 'node:path'
import type { DebateRound, PageFitRound, RunState, RunSummary } from '../../shared/run'
import type { LayoutKnobs, ResumeBody, Settings } from '../../shared/types'
import { compileLatex } from '../latex'
import type { LintViolation } from '../lint'
import { extractPdf } from '../pdf'
import { checkLayout } from '../pdf/layout'
import { renderBody } from '../resume/render'
import { assembleTemplate, type KnobValues } from '../resume/template'

const ranges = ['line_spacing', 'bullet_gap_pt', 'entry_gap_pt', 'section_spacing_pt'] as const
const sides = ['left', 'right', 'top', 'bottom'] as const

export const serious = (lint: LintViolation[]): boolean => lint.some(({ severity }) => severity !== 'minor')
export const json = (value: unknown): string => JSON.stringify(value, null, 2)
export const now = (): string => new Date().toISOString()

export function summaryOf({ id, company, title, created, status, scoreBefore, scoreAfter, applyUrl, graduationOverride }: RunState): RunSummary {
  return { id, company, title, created, status, scoreBefore, scoreAfter, applyUrl, graduationOverride }
}

export function runName(posting: string, date: Date): string {
  const lines = posting.split(/\r?\n/).map((line) => line.trim()).filter(Boolean)
  const labels = (pattern: RegExp) => lines.map((line) => pattern.exec(line)?.[1]).find(Boolean)
  const headings = lines.filter((line) => line.length <= 90 && !/[:.!?]$/.test(line))
  const title = labels(/^(?:job title|position|title)\s*:\s*(.+)$/i) ?? headings[0] ?? 'Job'
  const company = labels(/^(?:company|employer|organization)\s*:\s*(.+)$/i) ?? headings.find((line) => line !== title) ?? 'Company'
  const slug = (value: string) => value.normalize('NFKD').replace(/[^\w\s-]/g, '').trim().replace(/\s+/g, '-').slice(0, 55)
  const pad = (value: number) => String(value).padStart(2, '0')
  const day = [date.getFullYear(), pad(date.getMonth() + 1), pad(date.getDate())].join('-')
  const time = pad(date.getHours()) + pad(date.getMinutes())
  return [day, time, slug(company) || 'Company', slug(title) || 'Job'].join('_')
}

export function knobValues(flat: RunState['knobs']): Partial<KnobValues> {
  const knobs: Partial<KnobValues> = {}
  for (const key of ranges) if (Number.isFinite(flat[key])) knobs[key] = flat[key]
  for (const side of sides) {
    const value = flat['margins_in.' + side]
    if (Number.isFinite(value)) (knobs.margins_in ??= {})[side] = value
  }
  return knobs
}

export function fitKnobs(current: RunState['knobs'], changes: PageFitRound['knob_changes'], limits: LayoutKnobs) {
  const knobs = { ...current }
  const applied: PageFitRound['knob_changes'] = []
  for (const { knob, to } of changes) {
    const aliases: Record<string, string> = { bullet_gap: 'bullet_gap_pt', entry_gap: 'entry_gap_pt', section_spacing: 'section_spacing_pt' }
    const key = Object.hasOwn(aliases, knob) ? aliases[knob] : knob
    const range = ranges.find((name) => name === key)
    const side = sides.find((name) => 'margins_in.' + name === key)
    const match = /^(-?(?:\d+(?:\.\d+)?|\.\d+))(?:\s*(?:pt|in))?$/.exec(to.trim())
    if ((!range && !side) || !match) continue
    const bounds = range ? limits[range] : { min: limits.margins_in.min_any,
      max: limits.margins_in.max_any ?? Infinity, default: limits.margins_in[side!] }
    const from = knobs[key] ?? bounds.default
    const value = Math.min(bounds.max, Math.max(bounds.min, Number(match[1])))
    if (from === value || !Number.isFinite(value)) continue
    knobs[key] = value
    applied.push({ knob: key, from: String(from), to: String(value) })
  }
  return { knobs, applied }
}

export async function compileBody(body: ResumeBody, template: string, settings: Settings, knobs: RunState['knobs'],
  cwd: string, signal: AbortSignal, atsSafe = false) {
  const result = assembleTemplate(template, renderBody(body), settings.layout_knobs, { knobs: knobValues(knobs), atsSafe })
  const build = await compileLatex(result.tex, { ...settings.paths, bodyLines: result.bodyLines, buildDir: join(cwd, 'build'), signal })
  signal.throwIfAborted()
  if (!build.ok) throw new Error(build.diagnostics.map(({ message, bodyLine }) => bodyLine === undefined ? message :
    'Resume body line ' + bodyLine + ': ' + message).join('\n') || 'LaTeX did not compile.')
  const pdf = await extractPdf(build.pdfPath)
  const margins = settings.layout_knobs.margins_in
  const margin = (side: typeof sides[number]) => Math.min(margins.max_any ?? Infinity,
    Math.max(margins.min_any, knobs['margins_in.' + side] ?? margins[side])) * 72
  return { ...result, pdf, pdfPath: build.pdfPath, layout: checkLayout(pdf, body, {
    bottomMarginPt: margin('bottom'), horizontalMarginsPt: margin('left') + margin('right')
  }) }
}

export function transcript(state: RunState): string {
  const lines = ['# Tailoring transcript', '', state.title + ' at ' + state.company, '']
  const override = state.graduationOverride
  if (override) lines.push('Graduation date overridden for this run: ' + override.value + ' (profile: ' +
    (override.profile || 'unknown') + '). Source: ' + override.source.replaceAll('_', ' ') + '.', '')
  if (state.strategy) {
    lines.push('## Strategy', '', state.strategy.plan, '')
    for (const { question, answer } of state.strategy.conflicts) lines.push('- ' + question, '  Your answer: ' + (answer ?? 'Unanswered'))
    lines.push('')
  }
  if (state.gapChoices?.length) lines.push('## Keywords added at your request', '', ...state.gapChoices.map((term) => '- ' + term), '')
  if (state.match) lines.push('## ATS match', '', state.match.rate + '% current, ' + state.match.best + '% best achievable, ' +
    state.match.target + '% target.', state.match.note ?? '', '')
  const heading = (round: DebateRound) => '## Debate round ' + round.round
  for (const round of state.rounds) {
    lines.push(heading(round), '')
    if (round.directive) lines.push('User directive: ' + round.directive, '')
    if (round.rewrite) {
      const { adapter, verdict, note, unchanged } = round.rewrite
      const name = { claude: 'Claude', codex: 'Codex', opencode: 'OpenCode' }[adapter]
      lines.push(name + (verdict === 'approve' && unchanged ? ' approved. ' : ' rewrote: ') + note, '')
    }
    if (!round.rewrite && round.draft?.notes) lines.push('Draft: ' + round.draft.notes, '')
    if (round.review) {
      lines.push('Reviewer verdict: ' + round.review.verdict.replaceAll('_', ' '), '', round.review.summary, '')
      for (const issue of round.review.issues) lines.push('- ' + issue.id + ' (' + issue.severity + ', ' + issue.location + '): ' + issue.problem + ' ' + issue.suggestion)
      for (const response of round.review.responses_to_previous) lines.push('- ' + response.issue_id + ': ' + response.status + '. ' + response.comment)
      lines.push('')
    }
    if (round.revision) {
      lines.push('Revision verdict: ' + round.revision.verdict.replaceAll('_', ' '), '', round.revision.body.notes, '')
      for (const response of round.revision.responses) lines.push('- ' + response.issue_id + ': ' + response.decision + '. ' + response.reason)
      lines.push('')
    }
    for (const violation of round.lint) lines.push('- Lint (' + violation.severity + ', ' + violation.where + '): ' + violation.detail)
    lines.push('')
  }
  if (state.steps.agreement.message) lines.push('## Agreement', '', state.steps.agreement.message, '')
  for (const round of state.pageFit) {
    lines.push('## Page fit round ' + round.round, '', ...round.problems.map((problem) => '- ' + problem), '')
    if (round.strategy) lines.push(round.strategy, '')
    if (round.match) lines.push('Candidate ATS match: ' + round.match.rate + '%.', '')
    for (const attempt of round.attempts ?? []) {
      lines.push(attempt.label + (attempt.verdict === 'approve' ? ' approved: ' : ' rewrote: ') + attempt.note)
      for (const change of attempt.changes) lines.push('- ' + change.location + ': ' + (change.before || '(empty)') +
        ' -> ' + (change.after || '(removed or combined)') + (change.removed_facts.length ? ' (removed facts: ' + change.removed_facts.join(', ') + ')' : ''))
      for (const change of attempt.knob_changes) lines.push('- ' + change.knob + ': ' + change.from + ' -> ' + change.to)
      lines.push('')
    }
    for (const change of round.attempts ? [] : round.changes) lines.push('- ' + change.location + ': ' + change.before + ' → ' + change.after +
      (change.removed_facts.length ? ' (removed facts: ' + change.removed_facts.join(', ') + ')' : ''))
    for (const change of round.attempts ? [] : round.knob_changes) lines.push('- ' + change.knob + ': ' + change.from + ' → ' + change.to)
    if (round.verifier) lines.push('', 'Verifier verdict: ' + round.verifier.verdict.replaceAll('_', ' '), '', round.verifier.summary)
    if (round.pagesAfter !== undefined) lines.push('', 'Candidate pages: ' + round.pagesAfter)
    lines.push('')
  }
  if (state.layout?.orphans.length || state.layout?.freeLinesAtBottom.some(({ lines }) => lines > 0)) {
    lines.push('## Layout warnings', '')
    for (const { path, page, line } of state.layout.orphans) lines.push('- Page ' + page + ', ' + path + ': ' + line)
    for (const { page, lines: free } of state.layout.freeLinesAtBottom) if (free) lines.push('- Page ' + page + ': ' + free + ' free line(s) at the bottom.')
  }
  return lines.join('\n').trimEnd() + '\n'
}

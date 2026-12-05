import { useIpcQuery, useInvoke, errorMessage } from '../../lib/api'
import { navigate } from '../../lib/router'
import { useState } from 'react'
import { ChevronLeft, Sparkles } from 'lucide-react'
import type { RunOptions } from '../../../shared/run'
import type { ModelRoleChoice, ResumeStrictness } from '../../../shared/types'
import { Card, CardSection, Spinner } from '../../components/ui'
import { GraduationOverrideHelp, GraduationOverrideOption } from './GraduationOverrideControl'

interface Options {
  jobTitleRule: RunOptions['jobTitleRule']
  projectsToShow: number
}

const adapters: Record<ModelRoleChoice, string> = { auto: 'Auto', claude: 'Claude', codex: 'Codex', opencode: 'OpenCode' }
const strictness: Record<ResumeStrictness, string> = {
  own_facts: 'Own facts', loose: 'Loose', none: 'None', strict: 'Strict'
}

export default function NewRunScreen() {
  const invoke = useInvoke()
  const [jobDescription, setJobDescription] = useState('')
  const [applyUrl, setApplyUrl] = useState('')
  const [graduationOverride, setGraduationOverride] = useState(true)
  const [overrides, setOptions] = useState<Partial<Options>>({})
  const [submitting, setSubmitting] = useState(false)
  const [error, setError] = useState('')
  const settings = useIpcQuery('settings:get')

  const loaded = settings.data
  const options = {
    jobTitleRule: overrides.jobTitleRule ?? loaded?.resume.job_title_rule,
    projectsToShow: overrides.projectsToShow ?? loaded?.resume.projects_to_show
  }

  const canAnalyze = loaded && jobDescription.trim().length > 0 && !submitting

  const analyze = async (): Promise<void> => {
    if (!canAnalyze) return
    setSubmitting(true)
    setError('')
    try {
      const state = await invoke('runs:create', {
        jobDescription: jobDescription.trim(),
        ...(applyUrl.trim() ? { applyUrl: applyUrl.trim() } : {}),
        options: {
          ...overrides,
          graduationOverride: {
            enabled: graduationOverride,
            value: loaded.resume.graduation_override,
            source: loaded.resume.graduation_override ? 'user' : 'profile'
          }
        }
      })
      navigate(`run/${encodeURIComponent(state.id)}`)
    } catch (cause) {
      setError(errorMessage(cause))
      setSubmitting(false)
    }
  }

  return (
    <div className="mx-auto max-w-[820px] px-8 py-5 max-[800px]:px-5">
      <a href={'#runs'} className="mb-2 inline-flex min-h-7 items-center gap-1 text-xs text-muted hover:text-foreground">
        <ChevronLeft size={14} aria-hidden="true" /> Runs
      </a>
      <header className="flex flex-wrap items-start justify-between gap-3">
        <div className="min-w-0 flex-1">
          <h1 className="text-[29px] font-semibold tracking-tight">New Run</h1>
          <p className="mt-1 text-sm text-muted">
            Paste a job description. The app scores your base resume like an ATS, then your models take turns rewriting until they agree.
          </p>
        </div>
        <button type="button" onClick={() => void analyze()} disabled={!canAnalyze}
          className="inline-flex min-h-10 shrink-0 items-center gap-2 rounded-md bg-accent px-4 text-sm font-medium text-canvas hover:bg-accent/90 disabled:cursor-default disabled:opacity-50">
          {submitting ? <Spinner /> : <Sparkles size={15} aria-hidden="true" />}
          {submitting ? 'Analyzing…' : 'Analyze resume'}
        </button>
      </header>

      <div className="mt-4 space-y-3">
        <Card>
          <CardSection>
            <label htmlFor="job-description" className="mb-2 block text-sm font-semibold">Job description</label>
            <textarea id="job-description" value={jobDescription}
              onChange={(event) => setJobDescription(event.target.value)}
              rows={8}
              placeholder="Paste the full posting here…"
              className="w-full resize-y rounded-md border border-border bg-subtle px-3 py-2.5 font-mono text-[13px] leading-relaxed text-foreground placeholder:text-muted focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-0 focus-visible:outline-accent" />
          </CardSection>
          <CardSection>
            <label htmlFor="apply-url" className="mb-2 block text-sm font-semibold">Apply URL <span className="font-normal text-muted">(optional)</span></label>
            <input id="apply-url" value={applyUrl} onChange={(event) => setApplyUrl(event.target.value)}
              type="url" inputMode="url" placeholder="https://…"
              className="h-9 w-full rounded-md border border-border bg-subtle px-3 text-sm text-foreground placeholder:text-muted focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-0 focus-visible:outline-accent" />
          </CardSection>
        </Card>

        <Card>
          <CardSection>
            <h2 className="mb-3 text-sm font-semibold">Options</h2>
            {loaded && <p className="mb-3 text-xs text-muted">
              Drafter {adapters[loaded.roles.drafter]} · Reviewer {adapters[loaded.roles.reviewer]} · {strictness[loaded.resume.strictness ?? 'own_facts']} strictness
            </p>}
            {settings.error && <p role="alert" className="mb-3 text-sm text-bad">{settings.error}</p>}
            <div className="grid gap-4 sm:grid-cols-2">
              <div>
                <label htmlFor="job-title-rule" className="mb-2 block text-xs font-medium text-muted">Job title rule</label>
                <select id="job-title-rule"
                  value={options.jobTitleRule ?? ''} disabled={!loaded}
                  onChange={(event) => setOptions((previous) => ({ ...previous, jobTitleRule: event.target.value as RunOptions['jobTitleRule'] }))}
                  className="h-9 w-full rounded-md border border-border bg-subtle px-2.5 text-sm text-foreground focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-0 focus-visible:outline-accent">
                  {!loaded && <option value="">{settings.loading ? 'Loading…' : 'Unavailable'}</option>}
                  <option value="off">Off</option>
                  <option value="summary_line">Summary line</option>
                </select>
              </div>
              <div>
                <label htmlFor="projects-to-show" className="mb-2 block text-xs font-medium text-muted">Projects to show</label>
                <input id="projects-to-show" type="number" min={0} max={12} value={options.projectsToShow ?? ''} disabled={!loaded}
                  onChange={(event) => setOptions((previous) => ({ ...previous, projectsToShow: Number(event.target.value) }))}
                  className="h-9 w-full rounded-md border border-border bg-subtle px-2.5 text-sm tabular-nums text-foreground focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-0 focus-visible:outline-accent" />
              </div>
            </div>
          </CardSection>
          <CardSection>
            <h2 className="text-sm font-semibold">Graduation date for this run</h2>
            <GraduationOverrideOption enabled={graduationOverride} onChange={setGraduationOverride} pending />
            <div className="mt-1"><GraduationOverrideHelp /></div>
          </CardSection>
        </Card>

        {error && <p role="alert" className="text-sm text-bad">{error}</p>}

      </div>
    </div>
  )
}

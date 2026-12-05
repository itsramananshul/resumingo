import { useState } from 'react'
import { AlertCircle, AlertTriangle, BookOpen, CheckCircle2, ClipboardList, FileCheck2, Zap } from 'lucide-react'
import type { ScoredCheck, ScoredReport } from '../../../core/ats/types'
import type { AtsKeyword } from '../../../shared/types'
import { Badge, Button } from '../../components/ui'
import { cn } from '../../lib/cn'
import { atsStatusMeta } from './status'

const matchCategories = [
  'job_title_match', 'education_match', 'experience_level_match', 'hard_skills_keywords',
  'skills_match', 'competency_match', 'location_match'
]

const bestPractices: Record<string, string> = {
  job_title_match: 'ATS searches often look for the exact title from the posting. If your summary line rule allows it, use the title in an honest summary and keep every past title as approved.',
  education_match: 'Make your degree, field of study and expected graduation date easy to find. Use the dates in your approved profile.',
  experience_level_match: 'Lead with work that reflects the role’s responsibilities. Show what you contributed and how you worked with others.',
  hard_skills_keywords: 'Use the posting’s wording where it accurately describes your work. Put relevant terms in context and keep skills gaps on the learning list.',
  skills_match: 'Show the skills you have used in project and experience bullets. Pair each claim with a specific example.',
  competency_match: 'Show teamwork and communication with concrete examples of what you did and who you worked with.',
  location_match: 'Keep your current location accurate. If you can work on site or relocate, clarify that in your application.'
}

export function AtsReportView({ report, before, jobTitle }: {
  report: ScoredReport
  before?: ScoredReport | null
  jobTitle: string
}) {
  const [version, setVersion] = useState<'before' | 'after'>('after')
  const [selected, setSelected] = useState('job_title_match')
  const shown = version === 'before' && before ? before : report
  const active = shown.checks.find(({ id }) => id === selected)
  const matchChecks = matchCategories.flatMap((id) => shown.checks.filter((check) => check.id === id))
  const otherChecks = shown.checks.filter(({ id }) => !matchCategories.includes(id))
  const unmet = shown.eligibility.filter(({ meets }) => meets === 'no')
  const warning = shown.fit_warning || unmet.map(({ requirement, note }) => requirement + '. ' + note).join(' ')

  return (
    <div className="ats-report flex h-full min-h-0 flex-col overflow-auto">
      {warning && (
        <div className="flex shrink-0 items-start gap-2.5 border-b border-warn/25 bg-warn/10 px-4 py-3">
          <AlertTriangle size={17} aria-hidden className="mt-0.5 shrink-0 text-warn" />
          <div className="min-w-0 break-words">
            <p className="text-sm font-semibold text-warn">Eligibility warning</p>
            <p className="mt-0.5 text-xs leading-relaxed text-foreground">{warning}</p>
          </div>
        </div>
      )}

      {!!shown.addedAtRequest?.length && <p role="status" className="border-b border-warn/25 bg-warn/10 px-4 py-2 text-sm text-warn">
        <strong>Added at your request.</strong> {shown.addedAtRequest.join(', ')}
      </p>}
      <header className="flex shrink-0 flex-wrap items-center gap-x-3 gap-y-2 border-b border-border px-4 py-2.5">
        <div className="flex items-center gap-2.5">
          <p className={cn('rounded-md px-2.5 py-1.5 text-sm font-semibold tabular-nums',
            shown.blocked ? 'bg-bad/10 text-bad' : 'bg-accent/10 text-accent')}>
            {shown.blocked ? 'Blocked' : shown.score === null ? 'N/A' : Math.round(shown.score)}
          </p>
          <span className="text-sm font-medium">Overall ATS fit</span>
        </div>
        {before && (
          <div className="flex rounded-md border border-border bg-subtle p-0.5" role="group" aria-label="Report version">
            {(['before', 'after'] as const).map((key) => (
              <button key={key} type="button" onClick={() => setVersion(key)} aria-pressed={version === key}
                className={cn('min-h-7 rounded px-2.5 text-xs font-medium',
                  version === key ? 'bg-panel text-foreground shadow-sm' : 'text-muted hover:text-foreground')}>
                {key === 'before' ? 'Before' : 'After'}
              </button>
            ))}
          </div>
        )}
        <dl className="flex flex-wrap gap-x-3 gap-y-1 text-xs text-muted">
          {[
            ['Workday', shown.employer_views.workday_grade],
            ['Greenhouse', shown.employer_views.greenhouse_tier],
            ['Match rate', shown.employer_views.match_rate_percent + '%']
          ].map(([label, value]) => (
            <div key={label} className="flex items-center gap-1"><dt>{label}</dt><dd className="font-medium tabular-nums text-foreground">{value}</dd></div>
          ))}
        </dl>
      </header>

      <div className="ats-checks grid min-h-52 flex-1">
        <nav aria-label="ATS categories" className="ats-categories min-h-0 overflow-auto border-r border-border bg-panel/40 p-2">
          <button type="button" onClick={() => setSelected('actions')} aria-current={selected === 'actions' ? 'true' : undefined}
            className={cn('flex min-h-9 w-full items-center gap-2 rounded-md px-2 text-left text-xs font-medium',
              selected === 'actions' ? 'bg-accent/10 text-accent' : 'text-muted hover:bg-subtle hover:text-foreground')}>
            <ClipboardList size={16} aria-hidden /> Action items
          </button>
          <ul className="mt-1 space-y-0.5">
            {matchChecks.map((check) => <CategoryRow key={check.id} check={check}
              selected={selected === check.id} onSelect={() => setSelected(check.id)} />)}
          </ul>
          {otherChecks.length > 0 && <>
            <p className="mx-2 mb-1 mt-3 border-t border-border pt-2 text-[11px] font-medium text-muted">Additional checks</p>
            <ul className="space-y-0.5">
              {otherChecks.map((check) => <CategoryRow key={check.id} check={check}
                selected={selected === check.id} onSelect={() => setSelected(check.id)} />)}
            </ul>
          </>}
        </nav>

        <div key={version + selected} className="min-h-0 overflow-auto overscroll-contain p-4">
          {active ? <CheckDetail check={active} report={shown} jobTitle={jobTitle} /> : <ActionItems report={shown} />}
        </div>
      </div>
    </div>
  )
}

function CategoryRow({ check, selected, onSelect }: { check: ScoredCheck; selected: boolean; onSelect: () => void }) {
  const meta = atsStatusMeta[check.status]
  const Icon = meta.icon
  return (
    <li>
      <button type="button" onClick={onSelect} aria-current={selected ? 'true' : undefined}
        className={cn('flex w-full items-center gap-2 rounded-md border px-2 py-1 text-left transition-colors',
          selected ? 'border-accent/35 bg-accent/10' : 'border-transparent hover:bg-subtle')}>
        <Icon size={16} aria-hidden className={cn('shrink-0', meta.text)} />
        <span className="min-w-0">
          <span className="block text-xs font-medium leading-4">{check.label}</span>
          <span className={cn('block text-[11px] leading-4', meta.text)}>{meta.label}</span>
        </span>
      </button>
    </li>
  )
}

function CheckDetail({ check, report, jobTitle }: { check: ScoredCheck; report: ScoredReport; jobTitle: string }) {
  const meta = atsStatusMeta[check.status]
  const Icon = meta.icon
  const keywordCheck = check.id === 'hard_skills_keywords'
  const eligibilityCheck = ['education_match', 'experience_level_match', 'eligibility_knockouts'].includes(check.id)
  const eligibility = check.id === 'education_match' && check.eligibility?.length ? check.eligibility : report.eligibility
  const practice = bestPractices[check.id]
  const clusters = check.clusters ?? []
  const evidenced = clusters.filter(({ evidenced }) => evidenced)
  const missing = clusters.filter(({ evidenced }) => !evidenced)
  const evidence = keywordCheck ? check.evidence.filter((item) => !/^(gaps|missing):/i.test(item)) : check.evidence
  const summary = keywordCheck && check.coverage !== undefined
    ? 'Keyword coverage is ' + Math.round(check.coverage * 100) + '%. Required keywords count double.'
    : clusters.length > 0
      ? evidenced.length + ' of ' + clusters.length + ' skill clusters have evidence on this resume.'
      : check.reason
  const suggestions = keywordCheck && report.keywords.some(({ status }) => status === 'addable')
    ? ['Use addable keywords where they describe work you have done. Use the posting’s terms where they fit.']
    : check.fixes

  return (
    <article className="space-y-4 break-words">
      <section className={cn('rounded-lg border border-border p-3.5', meta.surface)} aria-label={check.label}>
        <h2 className={cn('flex items-center gap-2 text-sm font-semibold', meta.text)}>
          <Icon size={17} aria-hidden className="shrink-0" />{meta.label}
          {check.blocking && <Badge variant="outline" className="ml-auto text-muted">Blocking check</Badge>}
        </h2>
        <p className="mt-2 text-[13px] leading-relaxed">{summary}</p>
        {suggestions.length > 0 && (
          <section className="mt-3 rounded-md border border-border bg-panel p-3">
            <h3 className="mb-1.5 flex items-center gap-2 text-[13px] font-semibold">
              <FileCheck2 size={15} aria-hidden className="shrink-0 text-accent" /> How to improve your resume
            </h3>
            <TextList items={suggestions} />
          </section>
        )}
      </section>

      {check.id === 'job_title_match' && jobTitle && (
        <p className="text-sm">The job title you need to match for is: <strong>{jobTitle}</strong></p>
      )}

      {keywordCheck && <KeywordLists keywords={report.keywords} />}
      {clusters.length > 0 && (
        <div className="divide-y divide-border rounded-lg border border-border bg-panel">
          <MatchList label="Skills Not Matched" matched={false} items={missing.map(({ cluster }) => ({ name: cluster }))}
            empty="Every skill cluster in the posting has evidence on this resume." />
          <MatchList label="Skills Matched" matched items={evidenced.map(({ cluster, evidence }) => ({ name: cluster, note: evidence.join(', ') }))}
            empty="The report found no evidence for the listed skills in this version." />
        </div>
      )}
      {eligibilityCheck && eligibility.length > 0 && <EligibilityDetails flags={eligibility} />}
      {practice && (
        <details className="rounded-lg border border-border bg-panel" open={check.id === 'job_title_match'}>
          <summary className="cursor-pointer rounded-lg px-3.5 py-2.5 text-[13px] font-semibold marker:text-accent">
            <span className="ml-1 inline-flex items-center gap-1.5"><Zap size={14} aria-hidden className="text-accent" />Follow These Best Practices</span>
          </summary>
          <p className="border-t border-border px-3.5 py-3 text-[13px] leading-relaxed text-muted">{practice}</p>
        </details>
      )}

      {(evidence.length > 0 || summary !== check.reason) && (
        <section className="rounded-lg border border-border bg-panel p-3.5">
          <h3 className="mb-1.5 text-[13px] font-semibold">Evidence</h3>
          {summary !== check.reason && <p className="mb-2 text-[13px] leading-relaxed text-muted">{check.reason}</p>}
          {evidence.length > 0 && <TextList items={evidence} />}
          {suggestions !== check.fixes && check.fixes.length > 0 && <div className="mt-2"><TextList items={check.fixes} /></div>}
        </section>
      )}
      {(keywordCheck || check.id === 'skills_match') && <SkillsToLearn skills={report.skills_to_learn} />}
    </article>
  )
}

function TextList({ items }: { items: string[] }) {
  if (items.length === 1) return <p className="text-[13px] leading-relaxed text-muted">{items[0]}</p>
  return <ul className="list-disc space-y-1 pl-4 text-[13px] leading-relaxed text-muted">
    {items.map((item) => <li key={item}>{item}</li>)}
  </ul>
}

function KeywordLists({ keywords }: { keywords: AtsKeyword[] }) {
  const matched = keywords.filter(({ status }) => status === 'matched')
  const missing = keywords.filter(({ status }) => status !== 'matched')
  return (
    <div className="divide-y divide-border rounded-lg border border-border bg-panel">
      <MatchList label="Keywords Not Matched" matched={false}
        items={missing.map(({ term, status, where, importance }) => ({ name: term, label: status === 'addable' ? 'Addable' : 'Gap', note: [importance, where].filter(Boolean).join(' · ') }))}
        empty={keywords.length ? 'Every listed keyword matches this resume.' : 'The report has no keywords for this posting.'} />
      <MatchList label="Keywords Matched" matched items={matched.map(({ term, where }) => ({ name: term, note: where }))}
        empty="None of the listed keywords match this version." />
    </div>
  )
}

function MatchList({ label, matched, items, empty }: {
  label: string
  matched: boolean
  items: { name: string; label?: string; note?: string }[]
  empty: string
}) {
  const [expanded, setExpanded] = useState(false)
  const limit = 6
  const Icon = matched ? CheckCircle2 : AlertCircle
  return (
    <section className="p-3.5">
      <h3 className="flex items-center gap-2 text-[13px] font-semibold">
        <Icon size={16} aria-hidden className={matched ? 'text-good' : 'text-bad'} />{label}
        <span className="text-xs font-medium tabular-nums text-muted">{items.length}</span>
      </h3>
      {items.length ? (
        <ul className={cn('mt-2 list-disc space-y-1 pl-4 text-[13px]', matched ? 'marker:text-good' : 'marker:text-bad')}>
          {(expanded ? items : items.slice(0, limit)).map(({ name, label: badge, note }) => (
            <li key={name}>
              <span>{name}</span>
              {badge && <span className={cn('ml-2 text-[11px] font-medium', badge === 'Addable' ? 'text-warn' : 'text-bad')}>{badge}</span>}
              {note && <span className="ml-2 text-xs text-muted">{note}</span>}
            </li>
          ))}
        </ul>
      ) : <p className="mt-2 text-xs text-muted">{empty}</p>}
      {items.length > limit && (
        <Button variant="ghost" size="sm" className="mt-1.5 text-accent" aria-expanded={expanded}
          onClick={() => setExpanded(!expanded)}>{expanded ? 'Show Less' : 'Show All'}</Button>
      )}
    </section>
  )
}

function EligibilityDetails({ flags }: { flags: ScoredReport['eligibility'] }) {
  return (
    <section className="rounded-lg border border-border bg-panel p-3.5">
      <h3 className="mb-2 text-[13px] font-semibold">Eligibility requirements</h3>
      <ul className="space-y-2">
        {flags.map(({ requirement, meets, note, overridden }) => (
          <li key={requirement}>
            <div className="flex flex-wrap items-center gap-x-2 text-[13px]">
              <span className="font-medium">{requirement}</span>
              <span className={cn('text-xs font-medium', meets === 'yes' ? 'text-good' : meets === 'no' ? 'text-bad' : 'text-muted')}>
                {meets === 'yes' ? 'Met' : meets === 'no' ? 'Unmet' : 'Unknown'}{overridden ? ' (overridden)' : ''}
              </span>
            </div>
            <p className="text-xs leading-relaxed text-muted">{note}</p>
          </li>
        ))}
      </ul>
    </section>
  )
}

function SkillsToLearn({ skills }: { skills: ScoredReport['skills_to_learn'] }) {
  if (!skills.length) return null
  return (
    <section className="rounded-lg border border-border bg-panel p-3.5">
      <h3 className="mb-2 flex items-center gap-1.5 text-[13px] font-semibold">
        <BookOpen size={15} className="text-accent" aria-hidden />Skills to learn
      </h3>
      <dl className="space-y-2 text-[13px]">
        {skills.map(({ skill, how_to_gain }) => (
          <div key={skill}><dt className="font-medium">{skill}</dt><dd className="text-xs text-muted">{how_to_gain}</dd></div>
        ))}
      </dl>
    </section>
  )
}

function ActionItems({ report }: { report: ScoredReport }) {
  return (
    <article className="space-y-4 break-words">
      <section className="rounded-lg border border-border bg-panel p-3.5">
        <h2 className="mb-2 text-sm font-semibold">Top truthful changes</h2>
        {report.top_changes.length ? (
          <ol className="list-decimal space-y-1.5 pl-5 text-[13px] leading-relaxed text-muted">
            {report.top_changes.map((item) => <li key={item}>{item}</li>)}
          </ol>
        ) : <p className="text-[13px] text-muted">The report has no suggested changes for this version.</p>}
      </section>
      {report.blockedReasons.length > 0 && (
        <section className="rounded-lg border border-bad/30 bg-bad/10 p-3.5">
          <h3 className="mb-1.5 text-sm font-semibold text-bad">Blocking checks</h3>
          <TextList items={report.blockedReasons} />
        </section>
      )}
      <SkillsToLearn skills={report.skills_to_learn} />
    </article>
  )
}

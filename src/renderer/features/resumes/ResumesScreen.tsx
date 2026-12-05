import { formatDate } from '../../lib/format'
import { useIpcQuery, useAppEvent, useInvoke, errorMessage } from '../../lib/api'
import { resumeFilePath } from '../../lib/web-api'
import { navigate } from '../../lib/router'
import { useState } from 'react'
import { BadgeCheck, FileStack, Pencil, Upload } from 'lucide-react'
import type { ResumeMeta } from '../../../core/import'
import { Badge, Button, Card, CardSection, EmptyState, Input, Skeleton, Spinner } from '../../components/ui'

import { useApprovalFeedback } from '../pending/useApproval'
import { TemplatePicker } from '../settings/TemplatePicker'

const ACCEPT_FILTERS = [
  { name: 'Resume (.tex, .pdf, .docx)', extensions: ['tex', 'pdf', 'docx'] },
  { name: 'LaTeX', extensions: ['tex'] },
  { name: 'PDF', extensions: ['pdf'] },
  { name: 'Word', extensions: ['docx'] }
]

export default function ResumesScreen() {
  const invoke = useInvoke()
  const feedback = useApprovalFeedback()
  const { data, loading, error, refetch } = useIpcQuery('resumes:list')
  const [dragging, setDragging] = useState(false)
  const [uploading, setUploading] = useState(false)
  const [progress, setProgress] = useState('')
  const [notice, setNotice] = useState('')

  useAppEvent('import:progress', (payload) => setProgress(payload.message))
  useAppEvent('history:changed', refetch)

  const resumes = data ?? []

  const upload = async (filePath: string): Promise<void> => {
    setUploading(true)
    setNotice('')
    setProgress('')
    try {
      const result = await invoke('resumes:upload', { filePath })
      feedback(result.approval, 'Imported ' + result.version.name)
      setNotice(result.warnings.join(' ') || (result.questions.length ? 'This resume has import questions you can review.' :
        result.approval.sha ? '' : 'Resume uploaded. No profile changes were needed.'))
      refetch()
    } catch (cause) {
      setNotice(errorMessage(cause))
    } finally {
      setUploading(false)
      setProgress('')
    }
  }

  const pickAndUpload = async (): Promise<void> => {
    try {
      const filePath = await invoke('dialog:openFile', { title: 'Choose a resume', filters: ACCEPT_FILTERS })
      if (filePath) await upload(filePath)
    } catch (cause) { setNotice(errorMessage(cause)) }
  }

  const onDrop = (event: React.DragEvent): void => {
    event.preventDefault()
    setDragging(false)
    const file = event.dataTransfer.files[0]
    if (!file || uploading) return
    const path = resumeFilePath(file)
    if (typeof path === 'string') {
      if (path) void upload(path)
      else setNotice('Drop a local .tex, .pdf or .docx file or choose Upload resume.')
    } else {
      setUploading(true)
      setNotice('')
      void path.then(upload, (cause) => {
        setNotice(errorMessage(cause))
        setUploading(false)
      })
    }
  }

  const byId = (id: string): void => navigate(`resumes/${encodeURIComponent(id)}/import`)

  return (
    <div
      className="mx-auto max-w-[980px] px-8 py-8 max-[800px]:px-5"
      onDragOver={(event) => { event.preventDefault(); setDragging(true) }}
      onDragLeave={() => setDragging(false)}
      onDrop={onDrop}
    >
      <div className="mb-5 flex flex-wrap items-end justify-between gap-4">
        <div>
          <h1 className="text-[29px] font-semibold tracking-tight">Resumes</h1>
          <p className="mt-1 text-sm text-muted">Your uploaded resumes are the source of truth. One is marked Base for tailoring.</p>
        </div>
        <Button onClick={() => void pickAndUpload()} disabled={uploading}>
          {uploading ? <Spinner /> : <Upload size={15} aria-hidden="true" />} Upload resume
        </Button>
      </div>

      {uploading && (
        <div role="status" className="mb-3 flex items-center gap-2 text-sm text-muted">
          <Spinner /> {progress || 'Importing…'}
        </div>
      )}
      {notice && !uploading && (
        <div className="mb-3 flex items-start gap-2 rounded-md border border-border bg-subtle px-3 py-2 text-sm text-foreground/90">
          {notice}
        </div>
      )}

      {dragging && (
        <div className="pointer-events-none fixed inset-0 z-50 grid place-items-center bg-canvas/70 backdrop-blur-sm">
          <div className="rounded-lg border-2 border-dashed border-accent bg-panel px-10 py-12 text-center">
            <Upload size={28} aria-hidden="true" className="mx-auto mb-3 text-accent" />
            <p className="text-sm font-medium">Drop to import</p>
            <p className="text-xs text-muted">.tex is preferred, .pdf and .docx work too</p>
          </div>
        </div>
      )}

      {error ? (
        <Card><p role="alert" className="px-4 py-6 text-sm text-bad">{error}</p></Card>
      ) : loading ? (
        <div className="grid gap-3 sm:grid-cols-2">{[0, 1, 2, 3].map((index) => <Skeleton key={index} className="h-28" />)}</div>
      ) : resumes.length === 0 ? (
        <Card>
          <EmptyState icon={FileStack} title="No resumes yet"
            description="Upload a resume you wrote to add its facts, identity and skills to your profile."
            action={
              <Button onClick={() => void pickAndUpload()}>
                <Upload size={15} aria-hidden="true" /> Upload your resume
              </Button>
            } />
        </Card>
      ) : (
        <div className="grid gap-3 sm:grid-cols-2">
          {resumes.map((resume) => (
            <ResumeCard key={resume.id} resume={resume} onOpen={byId} onChanged={refetch} onNotice={setNotice} />
          ))}
        </div>
      )}

    </div>
  )
}

function ResumeCard({ resume, onOpen, onChanged, onNotice }: {
  resume: ResumeMeta; onOpen: (id: string) => void; onChanged: () => void; onNotice: (message: string) => void
}) {
  const invoke = useInvoke()
  const [renaming, setRenaming] = useState(false)
  const [name, setName] = useState(resume.name)
  const [showVersions, setShowVersions] = useState(false)
  const [busy, setBusy] = useState(false)

  const latest = resume.versions.at(-1)

  const rename = async (): Promise<void> => {
    if (renaming) {
      setBusy(true)
      try {
        await invoke('resumes:rename', { id: resume.id, name: name.trim() || resume.name })
        onChanged()
      } catch (cause) {
        onNotice(errorMessage(cause))
      } finally {
        setBusy(false)
      }
      setRenaming(false)
    } else {
      setName(resume.name)
      setRenaming(true)
    }
  }

  return (
    <Card data-resume-id={resume.id}>
      <div className="p-4">
        <div className="flex items-start gap-2">
          {renaming ? (
              <Input value={name} onChange={(event) => setName(event.target.value)}
                onKeyDown={(event) => { if (event.key === 'Enter') void rename() }}
                autoFocus aria-label="Resume name" className="min-w-0 flex-1" />
            ) : (
              <h2 className="min-w-0 flex-1 truncate text-sm font-semibold">
                <a href={`#resumes/${encodeURIComponent(resume.id)}/import`} onClick={(event) => {
                  if (event.ctrlKey || event.metaKey || event.shiftKey || event.altKey) return
                  event.preventDefault()
                  onOpen(resume.id)
                }} className="hover:text-accent">{resume.name}</a>
              </h2>
            )}
          {resume.is_base && <Badge className="bg-accent/10 text-accent"><BadgeCheck size={12} aria-hidden="true" /> Base</Badge>}
        </div>
        <p className="mt-1 text-xs text-muted">
          Uploaded {formatDate(resume.uploaded)} · {resume.versions.length} version{resume.versions.length === 1 ? '' : 's'}
          {latest ? ' · ' + latest.format.toUpperCase() : ''}
        </p>
        <div className="mt-3 flex items-center gap-1.5">
          <Button variant="outline" size="sm" onClick={() => void rename()} disabled={busy}>
            <Pencil size={12} aria-hidden="true" /> {renaming ? 'Save' : 'Rename'}
          </Button>
          <Button variant="outline" size="sm" onClick={() => setShowVersions((value) => !value)} aria-expanded={showVersions}>
            <FileStack size={12} aria-hidden="true" /> Versions
          </Button>
          {!resume.is_base && latest && (
            <TemplatePicker target={{ id: resume.id, version: latest.id }} onSaved={onChanged}
              trigger={<Button variant="outline" size="sm" disabled={busy}>
                <BadgeCheck size={12} aria-hidden="true" /> Set as Base
              </Button>} />
          )}
        </div>
      </div>
      {showVersions && <VersionPanel resume={resume} />}
    </Card>
  )
}

function VersionPanel({ resume }: { resume: ResumeMeta }) {
  const versions = resume.versions
  const [from, setFrom] = useState(versions.at(-2)?.id ?? versions[0]?.id ?? '')
  const [to, setTo] = useState(versions.at(-1)?.id ?? '')
  const diff = useIpcQuery('resumes:versionDiff', { id: resume.id, from, to })

  return (
    <CardSection>
      <div className="mb-2 flex flex-wrap items-center gap-2">
        <label className="text-xs text-muted">Compare</label>
        <select value={from} onChange={(event) => setFrom(event.target.value)}
          className="h-7 rounded border border-border bg-subtle px-1.5 text-xs text-foreground">
          {versions.map((version) => <option key={version.id} value={version.id}>{version.name}</option>)}
        </select>
        <span className="text-xs text-muted">to</span>
        <select value={to} onChange={(event) => setTo(event.target.value)}
          className="h-7 rounded border border-border bg-subtle px-1.5 text-xs text-foreground">
          {versions.map((version) => <option key={version.id} value={version.id}>{version.name}</option>)}
        </select>
      </div>
      {diff.loading ? <Skeleton className="h-20" /> :
        <pre className="max-h-48 overflow-auto whitespace-pre-wrap break-words rounded-md border border-border bg-canvas p-2 font-mono text-[11px] leading-relaxed text-muted">{diff.data?.unified ?? 'No differences.'}</pre>}
    </CardSection>
  )
}

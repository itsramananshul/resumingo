import { useEffect, useState } from 'react'
import Editor, { type OnMount } from '@monaco-editor/react'
import { Button, Card, Spinner } from '../../components/ui'
import { errorMessage } from '../../lib/api'
import { monaco } from '../../lib/monaco'
import { useUnsavedChanges } from '../../lib/router'
import { useTheme } from '../../lib/theme'

export function RuleEditor({ title, language, value, defaultValue, save }: {
  title: string; language: 'markdown' | 'json'; value: string; defaultValue?: string; save: (value: string) => Promise<string | void>
}) {
  const theme = useTheme()
  const [draft, setDraft] = useState(value)
  const [saved, setSaved] = useState(value)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const dirty = draft !== saved
  useUnsavedChanges(dirty || busy)
  useEffect(() => {
    if (value === saved) return
    setDraft((current) => current === saved ? value : current)
    setSaved(value)
  }, [value, saved])

  async function submit(next: string) {
    setBusy(true)
    setError('')
    try { setDraft((await save(next)) ?? next) }
    catch (cause) { setError(errorMessage(cause)) }
    finally { setBusy(false) }
  }

  return <Card className="space-y-3 p-4">
    <div className="flex flex-wrap items-center justify-between gap-2">
      <h2 className="text-base font-semibold">{title}</h2>
      <div className="flex flex-wrap gap-2">
        {defaultValue !== undefined && <Button size="sm" variant="outline" disabled={busy || draft === defaultValue}
          onClick={() => setDraft(defaultValue)}>Reset to default</Button>}
        <Button size="sm" disabled={busy || !dirty} onClick={() => void submit(draft)}>{busy && <Spinner />} Save {title}</Button>
      </div>
    </div>
    {error && <p role="alert" className="whitespace-pre-wrap break-words text-sm text-bad">{error}</p>}
    <div className="overflow-hidden rounded-lg border border-border">
      <Editor height="min(42vh, 28rem)" language={language} value={draft} onChange={(next) => setDraft(next ?? '')}
        theme={theme === 'light' ? 'light' : 'vs-dark'} loading={<p className="p-4 text-sm text-muted">Loading editor…</p>}
        options={{ ariaLabel: title, readOnly: busy, minimap: { enabled: false }, wordWrap: 'on',
          automaticLayout: true, fontFamily: 'JetBrains Mono Variable, Consolas, monospace', fontSize: 13,
          scrollBeyondLastLine: false, tabFocusMode: true }} />
    </div>
  </Card>
}

export function TemplateViewer({ tex, lockedRanges }: { tex: string; lockedRanges: { startLine: number; endLine: number }[] }) {
  const theme = useTheme()
  const markLocked: OnMount = (editor) => {
    const lineCount = editor.getModel()?.getLineCount() ?? 0
    editor.createDecorationsCollection(lockedRanges.filter(({ startLine, endLine }) => startLine > 0 && endLine >= startLine && startLine <= lineCount)
      .map(({ startLine, endLine }) => ({
        range: new monaco.Range(startLine, 1, Math.min(endLine, lineCount), 1),
        options: { isWholeLine: true, className: 'template-locked', inlineClassName: 'template-locked-text' }
      })))
  }
  return <Card className="space-y-2 p-4">
    <h2 className="font-semibold">LaTeX template</h2>
    <p className="text-sm text-muted">Shaded lines mark the locked header and footer.</p>
    <div className="overflow-hidden rounded-lg border border-border">
      <Editor height="min(52vh, 38rem)" language="latex" value={tex} onMount={markLocked}
        theme={theme === 'light' ? 'light' : 'vs-dark'} loading={<p className="p-4 text-sm text-muted">Loading template…</p>}
        options={{ ariaLabel: 'LaTeX template', readOnly: true, domReadOnly: true, minimap: { enabled: false }, tabFocusMode: true,
          automaticLayout: true, wordWrap: 'on', fontFamily: 'JetBrains Mono Variable, Consolas, monospace', fontSize: 13 }} />
    </div>
  </Card>
}

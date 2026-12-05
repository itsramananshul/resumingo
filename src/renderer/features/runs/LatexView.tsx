import { useIpcQuery } from '../../lib/api'
import Editor from '@monaco-editor/react'
import { FileCode2 } from 'lucide-react'
import type { editor as MonacoEditor } from 'monaco-editor'
import { monaco } from '../../lib/monaco'
import { EmptyState, Skeleton } from '../../components/ui'
import { splitTemplate } from '../../../core/resume/template'
import { useTheme } from '../../lib/theme'

function lockedLineRanges(tex: string): { startLine: number; endLine: number }[] {
  try {
    const { header, footer } = splitTemplate(tex)
    const total = tex.split('\n').length
    return [
      { startLine: 1, endLine: header.split('\n').length - 1 },
      { startLine: total - footer.split('\n').length + 1, endLine: total }
    ].filter(({ startLine, endLine }) => endLine >= startLine)
  } catch {
    return []
  }
}

export function LatexView({ runId }: { runId: string }) {
  const text = useIpcQuery('runs:readText', { id: runId, file: 'resume.tex' })
  const theme = useTheme()

  if (text.loading) return <div className="m-4 space-y-3">{[0, 1, 2].map((index) => <Skeleton key={index} className="h-5" />)}</div>

  const tex = text.data ?? ''
  if (text.error || !tex.trim()) {
    return (
      <div className="flex min-h-full items-center justify-center">
        <EmptyState icon={FileCode2} title="No LaTeX yet"
          description="The resume compiles after the debate agrees. Once exported, resume.tex appears here with the locked header and footer greyed." />
      </div>
    )
  }

  const ranges = lockedLineRanges(tex)

  const onMount = (editor: MonacoEditor.IStandaloneCodeEditor): void => {
    if (!ranges.length) return
    editor.createDecorationsCollection(ranges.map(({ startLine, endLine }) => ({
      range: new monaco.Range(startLine, 1, endLine, 1),
      options: { isWholeLine: true, className: 'template-locked', inlineClassName: 'template-locked-text' }
    })))
  }

  return (
    <div className="flex h-full min-h-0 flex-col">
      <div className="flex shrink-0 items-center justify-between border-b border-border/70 px-3 py-1.5">
        <span className="text-xs text-muted">Read only. Header and footer are locked and greyed.</span>
        <span className="text-xs tabular-nums text-muted">{tex.split(/\r?\n/).length} lines</span>
      </div>
      <div className="min-h-0 flex-1">
        <Editor
          height="100%"
          language="latex"
          value={tex}
          theme={theme === 'light' ? 'light' : 'vs-dark'}
          onMount={onMount}
          options={{
            readOnly: true,
            domReadOnly: true,
            tabFocusMode: true,
            minimap: { enabled: false },
            fontFamily: 'JetBrains Mono Variable, Consolas, monospace',
            fontSize: 12.5,
            lineNumbers: 'on',
            scrollBeyondLastLine: false,
            wordWrap: 'off',
            renderWhitespace: 'none',
            automaticLayout: true
          }}
        />
      </div>
    </div>
  )
}

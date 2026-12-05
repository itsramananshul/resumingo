import type { RunState } from '../../shared/run'

const builtSteps = ['compile', 'layout', 'final_ats', 'export'] as const
export const exportFiles = ['resume.pdf', 'resume_ats_safe.pdf', 'resume.tex', 'extracted_text.txt', 'transcript.md', 'diff.json']
const outputFiles = new Set([...exportFiles, 'final_ats.json', 'ats_comparison.json'])

type RunOutputs = Pick<RunState, 'steps' | 'files' | 'pages' | 'layout' | 'finalAts' | 'scoreAfter' | 'acceptedLayoutPages'>

export function invalidateRunOutputs(state: Partial<RunOutputs>): void {
  const { steps, files } = state
  if (!steps || !files) return
  if (builtSteps.every((step) => steps[step]?.status === 'pending') && !files.some((file) => outputFiles.has(file))) return
  for (const step of builtSteps) steps[step] = { status: 'pending' }
  state.files = files.filter((file) => !outputFiles.has(file))
  delete state.acceptedLayoutPages
  delete state.pages
  delete state.layout
  delete state.finalAts
  state.scoreAfter = null
}

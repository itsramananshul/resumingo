import { lazy, Suspense } from 'react'
import { Spinner, ToastProvider, TooltipProvider } from './components/ui'
import { useCurrentScreen } from './lib/router'
import NotesScreen from './features/notes/NotesScreen'
import HistoryScreen from './features/history/HistoryScreen'
import DoctorScreen from './features/doctor/DoctorScreen'
import { useDoctor } from './features/doctor/useDoctor'
import { LegalGate } from './features/legal/LegalGate'
import { WorkspaceShell } from './features/shell/WorkspaceShell'

const RunsScreen = lazy(() => import('./features/runs/RunsScreen'))
const NewRunScreen = lazy(() => import('./features/runs/NewRunScreen'))
const RunWorkspace = lazy(() => import('./features/runs/RunWorkspace'))
const ResumesScreen = lazy(() => import('./features/resumes/ResumesScreen'))
const ImportReview = lazy(() => import('./features/resumes/ImportReview'))
const ResumeFactSource = lazy(() => import('./features/resumes/ResumeFactSource'))
const ProfileScreen = lazy(() => import('./features/profile/ProfileScreen'))
const SettingsScreen = lazy(() => import('./features/settings/SettingsScreen'))

export function App() {
  return <LegalGate><WorkspaceApp /></LegalGate>
}

function WorkspaceApp() {
  const screen = useCurrentScreen()
  const doctor = useDoctor()
  const view = (() => {
    switch (screen.screen) {
      case 'runs': return <RunsScreen />
      case 'new-run': return <NewRunScreen />
      case 'run': return <RunWorkspace key={screen.runId} runId={screen.runId} />
      case 'resumes': return <ResumesScreen />
      case 'import-review': return <ImportReview key={JSON.stringify(screen)}
        resumeId={screen.resumeId} version={screen.version} quote={screen.quote} />
      case 'resume-source': return <ResumeFactSource key={JSON.stringify(screen)}
        reference={screen.reference} factId={screen.factId} quote={screen.quote} />
      case 'profile': return <ProfileScreen />
      case 'notes': return <NotesScreen key={screen.noteId ?? 'notes'} noteId={screen.noteId} quote={screen.quote} />
      case 'history': return <HistoryScreen />
      case 'settings': return <SettingsScreen showLicense={screen.section === 'license'} />
      case 'doctor': return <DoctorScreen doctor={doctor} />
      case 'chat': return null
    }
  })()
  return <TooltipProvider delayDuration={550} skipDelayDuration={225}>
    <ToastProvider><WorkspaceShell screen={screen} doctor={doctor}>
      <Suspense fallback={<p role="status" className="flex items-center gap-2 p-5 text-sm text-muted"><Spinner /> Loading screen…</p>}>
        {view}
      </Suspense>
    </WorkspaceShell></ToastProvider>
  </TooltipProvider>
}

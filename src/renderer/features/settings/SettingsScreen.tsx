import { useCallback, useEffect, useRef, useState, type ReactNode } from 'react'
import { Activity, Download, Upload } from 'lucide-react'
import { Button, Card, Spinner, Tabs, TabsContent, TabsList, TabsTrigger, useToast } from '../../components/ui'
import { errorMessage, useAppEvent, useInvoke } from '../../lib/api'
import { navigate } from '../../lib/router'
import type { IpcResponse, RulesData } from '../../../shared/ipc'
import type { AtsChecks, KnobRange, ModelRole, ModelRoleChoice, ResumeStrictness, Settings } from '../../../shared/types'
import { RuleEditor, TemplateViewer } from './RuleEditor'
import { SettingField, type SaveSetting } from './SettingField'
import { SeedFolderImport } from '../shell/SeedFolderImport'
import { LicenseSection } from './LicenseSection'
import { TemplatePicker } from './TemplatePicker'

type SettingsData = Settings & { mock_mode?: boolean }
const modelRoles: Record<ModelRole, string> = {
  drafter: 'Drafter', reviewer: 'Reviewer', ats_evaluator: 'ATS evaluator', job_extractor: 'Job extractor',
  page_fitter: 'Page fitter', page_fit_verifier: 'Page fit reviewer', importer: 'Resume importer',
  note_extractor: 'Note extractor', assistant: 'Assistant'
}
const adapters = [{ value: 'auto', label: 'Auto' }, { value: 'claude', label: 'Claude Code' },
  { value: 'codex', label: 'Codex' }, { value: 'opencode', label: 'OpenCode' }]
const modelPresets = [
  { label: 'Claude + Codex', primary: 'claude', reviewer: 'codex' },
  { label: 'Codex only', primary: 'codex' },
  { label: 'Claude only', primary: 'claude' },
  { label: 'OpenCode only', primary: 'opencode' },
  { label: 'Auto (use what is available)', primary: 'auto' }
] satisfies { label: string; primary: ModelRoleChoice; reviewer?: ModelRoleChoice }[]
const models = [{ value: 'small.en', label: 'small.en' }, { value: 'base.en', label: 'base.en' }]
const ranges = {
  line_spacing: 'Line spacing', bullet_gap_pt: 'Bullet gap (pt)', entry_gap_pt: 'Entry gap (pt)', section_spacing_pt: 'Section spacing (pt)'
} as const

function Section({ title, children, action }: { title: string; children: ReactNode; action?: ReactNode }) {
  return <Card className="space-y-4 p-4 sm:p-5">
    <div className="flex flex-wrap items-center justify-between gap-2">
      <h2 className="font-semibold">{title}</h2>{action}
    </div>
    {children}
  </Card>
}
const columns = 'grid grid-cols-1 gap-4 lg:grid-cols-2'

function parseRules(value: string): Record<string, unknown> {
  const json: unknown = JSON.parse(value)
  if (!json || typeof json !== 'object' || Array.isArray(json)) throw new Error('Enter a JSON object for My Rules.')
  const rules = json as Record<string, unknown>
  for (const [key, entry] of Object.entries(rules)) {
    if (!/^\w+$/.test(key) || ['prototype', '__proto__', 'constructor'].includes(key)) throw new Error('Invalid rule key: ' + key)
    if (['banned_titles', 'banned_phrases', 'hyphen_allow'].includes(key) &&
      (!Array.isArray(entry) || !entry.every((item: unknown) => typeof item === 'string'))) throw new Error(key + ' must contain a list of strings.')
    if (key === 'protected_terms' && (!entry || typeof entry !== 'object' || Array.isArray(entry) ||
      !Object.values(entry).every((item) => typeof item === 'string'))) throw new Error('protected_terms must map keys to strings.')
    if (['max_keyword_repeats', 'max_bullets_per_opening_verb'].includes(key) && typeof entry !== 'number') throw new Error(key + ' must be a number.')
    if (key === 'show_scholarship_amounts' && typeof entry !== 'boolean') throw new Error(key + ' must be a boolean.')
  }
  return rules
}

export default function SettingsScreen({ showLicense }: { showLicense: boolean }) {
  const invoke = useInvoke()
  const toast = useToast()
  const [settings, setSettings] = useState<SettingsData>()
  const [rules, setRules] = useState<RulesData>()
  const [template, setTemplate] = useState<IpcResponse<'template:get'>>()
  const [devices, setDevices] = useState<MediaDeviceInfo[]>([])
  const [deviceError, setDeviceError] = useState('')
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState('')
  const [zip, setZip] = useState<'import' | 'export'>()
  const [zipStatus, setZipStatus] = useState('')
  const [settingsTab, setSettingsTab] = useState('tools')
  const [savingModelPreset, setSavingModelPreset] = useState('')
  const [modelPresetError, setModelPresetError] = useState('')
  const tab = showLicense ? 'license' : settingsTab
  const request = useRef(0)

  const load = useCallback(async () => {
    const version = ++request.current
    try {
      const [nextSettings, nextRules, nextTemplate] = await Promise.all([
        invoke('settings:get', undefined), invoke('rules:get', undefined), invoke('template:get', undefined)
      ])
      if (request.current !== version) return
      setSettings(nextSettings)
      setRules(nextRules)
      setTemplate(nextTemplate)
      setError('')
    } catch (cause) { if (request.current === version) setError(errorMessage(cause)) }
    finally { if (request.current === version) setLoading(false) }
  }, [invoke])
  useEffect(() => { void load(); return () => { request.current += 1 } }, [load])
  useAppEvent('workspace:changed', () => { void load() })
  useAppEvent('history:changed', () => { void load() })

  const enumerate = useCallback(async (requestAccess = false) => {
    setDeviceError('')
    try {
      if (!navigator.mediaDevices) throw new Error('Microphone selection is unavailable.')
      if (requestAccess) {
        const stream = await navigator.mediaDevices.getUserMedia({ audio: true })
        stream.getTracks().forEach((track) => track.stop())
      }
      setDevices((await navigator.mediaDevices.enumerateDevices()).filter(({ kind, deviceId }) => kind === 'audioinput' && !!deviceId))
    } catch (cause) { setDeviceError(errorMessage(cause)) }
  }, [])
  useEffect(() => {
    if (tab !== 'voice') return
    const refresh = () => { void enumerate() }
    refresh()
    navigator.mediaDevices?.addEventListener('devicechange', refresh)
    return () => navigator.mediaDevices?.removeEventListener('devicechange', refresh)
  }, [enumerate, tab])

  const manual: SaveSetting = async (target, after, summary) => {
    const result = await invoke('edit:manual', { target, after, summary })
    if (!result.applied.length) throw new Error(result.rejectedAsInvalid.flatMap(({ reasons }) => reasons).join(' ') || 'The change could not be saved.')
  }

  const save: SaveSetting = async (target, after, summary) => {
    await manual(target, after, summary)
    await load()
    toast({ title: 'Saved to workspace history' })
  }

  async function saveModelPreset(label: string, roles: Settings['roles']) {
    setSavingModelPreset(label)
    setModelPresetError('')
    try { await save('settings.roles', JSON.stringify(roles), 'Set model roles to ' + label) }
    catch (cause) { setModelPresetError(errorMessage(cause)) }
    finally { setSavingModelPreset('') }
  }

  async function saveMyRules(value: string) {
    if (!rules) return
    const previous = parseRules(rules.myRulesJson)
    const next = parseRules(value)
    const keys = [...new Set([...Object.keys(previous), ...Object.keys(next)])]
      .filter((key) => JSON.stringify(previous[key]) !== JSON.stringify(next[key]))
    const current = parseRules((await invoke('rules:get', undefined)).myRulesJson)
    if (keys.some((key) => JSON.stringify(previous[key]) !== JSON.stringify(current[key]))) {
      throw new Error('These rules changed while you were editing. Review the latest rules before trying again.')
    }
    const failed: string[] = []
    for (const key of keys) {
      try { await manual('rules.' + key, Object.hasOwn(next, key) ? JSON.stringify(next[key]) : null, 'Edit My Rules: ' + key) }
      catch (cause) { failed.push(key + ': ' + errorMessage(cause)) }
    }
    await load()
    if (failed.length) throw new Error(failed.join('\n'))
    if (keys.length) toast({ title: 'My Rules saved to workspace history' })
    return (await invoke('rules:get', undefined)).myRulesJson
  }

  async function archive(action: 'import' | 'export') {
    setZip(action)
    setZipStatus('')
    setError('')
    try {
      if (action === 'export') {
        const dest = await invoke('dialog:saveFile', { title: 'Export workspace', defaultPath: 'Resumingo.zip' })
        if (!dest) return
        const result = await invoke('workspace:exportZip', { dest: /\.zip$/i.test(dest) ? dest : dest + '.zip' })
        setZipStatus('Exported to ' + result.path)
      } else {
        const source = await invoke('dialog:openFile', { title: 'Import workspace', filters: [{ name: 'Workspace ZIP', extensions: ['zip'] }] })
        if (!source) return
        if (!window.confirm('Import this archive and switch to the imported workspace?')) return
        const result = await invoke('workspace:importZip', { source })
        setZipStatus('Opened ' + result.name)
      }
    } catch (cause) { setError(errorMessage(cause)) }
    finally { setZip(undefined) }
  }

  const microphones = [{ value: 'default', label: 'System default' }, ...devices.filter(({ deviceId }) => deviceId !== 'default')
    .map(({ label, deviceId }, index) => ({ value: deviceId, label: label || 'Microphone ' + (index + 1) }))]
  return <div className="mx-auto max-w-5xl space-y-5 p-5 sm:p-8">
    <header>
      <h1 className="text-3xl font-semibold tracking-tight">Settings</h1>
      <p className="mt-1 text-sm text-muted">Edits save directly to workspace history.</p>
    </header>
    {error && <p role="alert" className="whitespace-pre-wrap break-words text-sm text-bad">{error}</p>}
    {loading && <p role="status" className="flex items-center gap-2 text-sm text-muted"><Spinner /> Loading settings…</p>}
    {!loading && !settings && <Button variant="outline" onClick={() => { setLoading(true); void load() }}>Retry</Button>}
    <Tabs value={tab} onValueChange={(value) => {
      if (value === 'license') navigate('settings/license')
      else {
        setSettingsTab(value)
        if (showLicense) navigate('settings')
      }
    }}>
      <TabsList aria-label="Settings sections">
        <TabsTrigger value="tools" disabled={!settings}>Tools and models</TabsTrigger>
        <TabsTrigger value="voice" disabled={!settings}>Voice</TabsTrigger>
        <TabsTrigger value="layout" disabled={!settings}>Debate and layout</TabsTrigger>
        <TabsTrigger value="rules" disabled={!settings}>Rules and checks</TabsTrigger>
        <TabsTrigger value="workspace" disabled={!settings}>Template and workspace</TabsTrigger>
        <TabsTrigger value="license">License</TabsTrigger>
      </TabsList>
      <TabsContent value="license"><LicenseSection /></TabsContent>
      {settings && rules && template && <>
      <TabsContent value="tools" forceMount className="space-y-4 data-[state=inactive]:hidden">
        <Section title="CLI paths" action={<Button asChild variant="outline" size="sm"><a href="#doctor"><Activity size={15} aria-hidden /> Open Doctor</a></Button>}>
          <div className={columns}>
            <SettingField label="Claude Code" target="settings.paths.claude" value={settings.paths.claude} save={save} />
            <SettingField label="Codex" target="settings.paths.codex" value={settings.paths.codex} save={save} />
            <SettingField label="OpenCode" target="settings.paths.opencode" value={settings.paths.opencode} save={save} />
            <SettingField label="latexmk" target="settings.paths.latexmk" value={settings.paths.latexmk} save={save} />
            <SettingField label="pdfLaTeX" target="settings.paths.pdflatex" value={settings.paths.pdflatex} save={save} />
          </div>
        </Section>
        <Section title="Models">
          <div className={columns}>
            <SettingField label="Claude model" target="settings.models.claude_model" value={settings.models.claude_model} placeholder="CLI default…" save={save} />
            <SettingField label="Codex model" target="settings.models.codex_model" value={settings.models.codex_model} placeholder="CLI default…" save={save} />
            <SettingField label="OpenCode model" target="settings.models.opencode_model" value={settings.models.opencode_model} placeholder="CLI default…" save={save} />
            <SettingField label="Codex reasoning effort" target="settings.models.codex_reasoning_effort" value={settings.models.codex_reasoning_effort ?? 'medium'}
              choices={['none', 'minimal', 'low', 'medium', 'high', 'xhigh'].map((value) => ({ value, label: value }))} save={save} />
            <SettingField label="Mock mode" target="settings.mock_mode" value={settings.mock_mode ?? false} type="switch" save={save} />
          </div>
        </Section>
        <Section title="Model roles">
          <SettingField label="Research the company and role during strategy" target="settings.models.research_online"
            value={settings.models.research_online ?? true} type="switch" save={save} />
          <div className="flex flex-wrap gap-2" role="group" aria-label="Model role presets">
            {modelPresets.map(({ label, primary, reviewer = primary }) => {
              const roles = Object.fromEntries(Object.keys(settings.roles).map((role) => [
                role, role === 'reviewer' || role === 'page_fit_verifier' ? reviewer : primary
              ])) as Settings['roles']
              const selected = (Object.keys(modelRoles) as ModelRole[]).every((role) => roles[role] === settings.roles[role])
              return <Button key={label} size="sm" variant={selected ? 'default' : 'outline'} aria-pressed={selected}
                disabled={!!savingModelPreset} onClick={() => { if (!selected) void saveModelPreset(label, roles) }}>
                {savingModelPreset === label && <Spinner />} {label}
              </Button>
            })}
          </div>
          {modelPresetError && <p role="alert" className="break-words text-sm text-bad">{modelPresetError}</p>}
          <fieldset className={columns + ' min-w-0 [&_select]:bg-canvas [&_select]:text-foreground'} disabled={!!savingModelPreset}>
            {Object.entries(modelRoles).map(([role, label]) => <SettingField key={role} label={label} target={'settings.roles.' + role}
              value={settings.roles[role as ModelRole]} choices={adapters} save={save} />)}
          </fieldset>
        </Section>
      </TabsContent>
      <TabsContent value="voice" forceMount className="space-y-4 data-[state=inactive]:hidden">
        <Section title="Voice input" action={<Button variant="outline" size="sm" onClick={() => void enumerate(true)}>Refresh microphone list</Button>}>
          <div className={columns}>
            <SettingField label="Microphone" target="settings.voice.microphone" value={settings.voice.microphone} choices={microphones} save={save} />
            <SettingField label="Speech model" target="settings.voice.model" value={settings.voice.model} choices={models} save={save} />
            <SettingField label="Maximum recording (minutes)" target="settings.voice.max_recording_minutes" type="number" min={0} value={settings.voice.max_recording_minutes} save={save} />
            <SettingField label="Send automatically after recording" target="settings.voice.auto_send" value={settings.voice.auto_send} type="switch" save={save} />
            <SettingField label="Keep recorded audio" target="settings.voice.keep_audio" value={settings.voice.keep_audio} type="switch" save={save} />
          </div>
          {deviceError && <p role="alert" className="text-sm text-bad">{deviceError}</p>}
        </Section>
      </TabsContent>
      <TabsContent value="layout" forceMount className="space-y-4 data-[state=inactive]:hidden">
        <Section title="Tailoring">
          <SettingField label="ATS match target (%)" target="settings.resume.ats_target"
            value={settings.resume.ats_target ?? 85} min={0} max={100} step={1} type="number" save={save} />
          <StrictnessField value={settings.resume.strictness ?? 'own_facts'} save={save} />
          <details className="rounded-md border border-border p-3">
            <summary className="min-h-6 cursor-pointer text-sm font-medium">Advanced</summary>
            <div className="mt-3">
              <SettingField label="Pause if 3 rounds in a row change almost nothing" target="settings.debate.pause_on_stall"
                value={settings.debate.pause_on_stall ?? true} type="switch" save={save} />
              <SettingField label="Max rewrite rounds (0 for no limit)" target="settings.debate.max_rounds"
                value={settings.debate.max_rounds} type="number" min={0} step={1} save={save} />
            </div>
          </details>
        </Section>
        <Section title="Layout knob limits">
          {Object.entries(ranges).map(([key, label]) => <Knob key={key} path={key} label={label}
            range={settings.layout_knobs[key as keyof typeof ranges]} save={save} />)}
          <fieldset className="space-y-2">
            <legend className="font-medium">Margins (in)</legend>
            <div className={columns}>{(['left', 'right', 'top', 'bottom', 'min_any', 'max_any'] as const).map((side) =>
              <SettingField key={side} label={side === 'min_any' ? 'Minimum margin' : side === 'max_any' ? 'Maximum margin' : side[0].toUpperCase() + side.slice(1)}
                target={'settings.layout_knobs.margins_in.' + side} type="number" min={0}
                value={settings.layout_knobs.margins_in[side] ?? ''} placeholder="No limit…" save={save} />)}</div>
          </fieldset>
        </Section>
      </TabsContent>
      <TabsContent value="rules" forceMount className="space-y-4 data-[state=inactive]:hidden">
        <RuleEditor title="ATS Rules" language="markdown" value={rules.atsRules} defaultValue={rules.atsRulesDefault}
          save={(value) => save('ats_rules.md', value, 'Edit ATS Rules')} />
        <Section title="Fixed ATS checks">
          {rules.atsChecks.checks.map((check: AtsChecks['checks'][number]) => <div key={check.id} className="space-y-2 border-t border-border pt-3">
            <div><h3 className="text-sm font-semibold">{check.label}</h3><p className="mt-1 text-xs text-muted">{check.description}</p></div>
            <div className="grid gap-3 md:grid-cols-3">
              <SettingField label="Weight" target={'checks.' + check.id + '.weight'} value={check.weight} type="number" min={0} save={save} />
              <SettingField label="Threshold" target={'checks.' + check.id + '.threshold'} value={typeof check.threshold === 'number' ? check.threshold : ''}
                type="number" min={0} placeholder="Default…" save={save} />
              <SettingField label="Visible in report" target={'checks.' + check.id + '.visible'} value={check.visible !== false} type="switch" save={save} />
            </div>
          </div>)}
        </Section>
        <RuleEditor title="My Rules Markdown" language="markdown" value={rules.myRulesMd} save={(value) => save('my_rules.md', value, 'Edit My Rules Markdown')} />
        <RuleEditor title="My Rules JSON" language="json" value={rules.myRulesJson} save={saveMyRules} />
        <RuleEditor title="Style rules" language="markdown" value={rules.styleRules} save={(value) => save('style_rules.md', value, 'Edit style rules')} />
      </TabsContent>
      <TabsContent value="workspace" forceMount className="space-y-4 data-[state=inactive]:hidden">
        <Section title="Template">
          <TemplatePicker trigger={<Button variant="outline">Choose or customize template</Button>} />
        </Section>
        <TemplateViewer key={template.tex} {...template} />
        <Section title="Template QR code">
          <SettingField label="QR code link" target="template.qr_code_link" value={template.qrCodeLink}
            placeholder="https://…" save={save} serialize={(url) => JSON.stringify({ url })} />
        </Section>
        <Section title="Seed profile">
          <p className="text-sm text-muted">Choose a folder containing seed_profile.md, skills_inventory.md and identity.json.</p>
          <SeedFolderImport />
        </Section>
        <Section title="Workspace archive">
          <p className="text-sm text-muted">Export the current workspace or open a workspace from a ZIP archive.</p>
          <div className="flex flex-wrap gap-2">
            <Button variant="outline" disabled={!!zip} onClick={() => void archive('export')}>
              {zip === 'export' ? <Spinner /> : <Download size={15} aria-hidden />} Export ZIP
            </Button>
            <Button variant="outline" disabled={!!zip} onClick={() => void archive('import')}>
              {zip === 'import' ? <Spinner /> : <Upload size={15} aria-hidden />} Import ZIP
            </Button>
          </div>
          {zipStatus && <p role="status" className="break-all text-sm text-good">{zipStatus}</p>}
        </Section>
      </TabsContent>
      </>}
    </Tabs>
  </div>
}

function Knob({ path, label, range, save }: { path: string; label: string; range: KnobRange; save: SaveSetting }) {
  return <fieldset className="space-y-2">
    <legend className="font-medium">{label}</legend>
    <div className="grid gap-3 md:grid-cols-3">
      {(['min', 'default', 'max'] as const).map((key) => <SettingField key={key}
        label={({ min: 'Minimum', default: 'Default', max: 'Maximum' })[key]} target={'settings.layout_knobs.' + path + '.' + key}
        value={range[key]} type="number" save={save} />)}
    </div>
  </fieldset>
}

const strictnessOptions: { value: ResumeStrictness; label: string; description: string }[] = [
  { value: 'own_facts', label: 'Your own stuff counts (default)',
    description: 'Use your resumes, profile, notes and chat. Reword, sell, combine and reorder freely. Employers, titles, degrees, schools and numbers must come from your material.' },
  { value: 'loose', label: 'Loose',
    description: 'Also allow reasonable inferences, implied skills, rounding and totals. Employers, titles, degrees and schools must come from your material.' },
  { value: 'none', label: 'No restrictions',
    description: 'Skip fact checks. You check everything before sending.' },
  { value: 'strict', label: 'Strict',
    description: 'Use approved facts only, cite fact IDs, keep skills in the inventory and pass all lint rules.' }
]

function StrictnessField({ value, save }: { value: ResumeStrictness; save: SaveSetting }) {
  const [saving, setSaving] = useState(false)
  const [error, setError] = useState('')
  async function select(choice: ResumeStrictness) {
    setSaving(true)
    setError('')
    try { await save('settings.resume.strictness', JSON.stringify(choice), 'Set resume strictness') }
    catch (cause) { setError(errorMessage(cause)) }
    finally { setSaving(false) }
  }
  return <fieldset disabled={saving} className="space-y-1">
    <legend className="mb-1 text-sm font-medium">Fact checking {saving && <Spinner />}</legend>
    {strictnessOptions.map(({ value: choice, label, description }) => (
      <label key={choice} className="flex min-h-8 cursor-pointer items-start gap-2 rounded-md px-2 py-1.5 text-sm hover:bg-subtle">
        <input className="mt-1 accent-accent focus-visible:outline-accent" type="radio" name="resume-strictness" value={choice}
          checked={value === choice} onChange={() => void select(choice)} />
        <span><strong>{label}.</strong> <span className="text-muted">{description}</span></span>
      </label>
    ))}
    {error && <p role="alert" className="text-sm text-bad">{error}</p>}
  </fieldset>
}

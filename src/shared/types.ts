export interface ResumeBullet {
  text: string
  facts: string[]
}

export interface Education {
  school: string
  location: string
  degree_line: string
  date: string
  bullets: ResumeBullet[]
}

export interface Experience {
  org: string
  location: string
  title: string
  dates: string
  bullets: ResumeBullet[]
}

export interface Project {
  name: string
  date: string
  subtitle: string
  bullets: ResumeBullet[]
}

export interface ResumeBody {
  summary: ResumeBullet | null
  education: Education
  experience: Experience[]
  projects: Project[]
  awards: { label: string; text: string }[]
  skills: { label: string; items: string }[]
  notes: string
}

export interface FactSource {
  type: 'resume' | 'brain_dump' | 'chat' | 'seed' | 'manual'
  ref: string
  quote: string
}

export interface Fact {
  id: string
  section: string
  text: string
  numbers: string[]
  sources: FactSource[]
  status: 'active' | 'archived'
  created: string
  updated: string
}

export interface Profile {
  facts: Fact[]
}

export interface Identity {
  name: string
  education: { school: string; degree: string; gpa: string; graduation: string }
  roles: Pick<Experience, 'org' | 'title' | 'dates'>[]
  contact?: { email?: string; phone?: string }
}

export interface Skill {
  skill: string
  category: string
  evidence: string[]
}

export interface Skills {
  verified: Skill[]
  comfortable: Skill[]
  soft: { competency: string; evidence: string[] }[]
}

export interface MyRules {
  banned_titles?: string[]
  banned_phrases?: string[]
  protected_terms?: Record<string, string>
  hyphen_allow?: string[]
  max_keyword_repeats?: number
  max_bullets_per_opening_verb?: number
  show_scholarship_amounts?: boolean
}

export interface KnobRange {
  default: number
  min: number
  max: number
}

export interface Margins {
  left: number
  right: number
  top: number
  bottom: number
}

export interface LayoutKnobs {
  line_spacing: KnobRange
  bullet_gap_pt: KnobRange
  entry_gap_pt: KnobRange
  section_spacing_pt: KnobRange
  margins_in: Margins & { min_any: number; max_any?: number }
}

export const modelAdapters = ['claude', 'codex', 'opencode'] as const
export type AdapterName = typeof modelAdapters[number]
export type ModelRole = 'drafter' | 'reviewer' | 'ats_evaluator' | 'job_extractor' |
  'page_fitter' | 'page_fit_verifier' | 'importer' | 'note_extractor' | 'assistant'
export type ModelRoleChoice = AdapterName | 'auto'

export type ResumeStrictness = 'own_facts' | 'loose' | 'none' | 'strict'

export interface Settings {
  template?: import('./template').TemplateSettings
  license_notice_dismissed?: boolean
  paths: { claude: string; codex: string; opencode: string; latexmk: string; pdflatex: string; workspace: string }
  models: { research_online?: boolean; claude_model: string; codex_model: string; opencode_model: string; codex_reasoning_effort?: string; _comment?: string }
  roles: Record<ModelRole, ModelRoleChoice>
  debate: { pause_on_stall?: boolean; max_rounds: number }
  resume: {
    strictness?: ResumeStrictness
    ats_target?: number
    graduation_override: string | null
    job_title_rule: 'off' | 'summary_line'
    bullet_budget: number
    projects_to_show: number
    max_keyword_repeats: number
  }
  layout_knobs: LayoutKnobs & { _comment?: string }
  exports: { make_ats_safe_variant: boolean; _comment?: string }
  ats: { rules_file: string; fixed_checks_file: string }
  voice: {
    enabled: boolean
    engine: string
    whisper_cli: string
    model: string
    fast_model: string
    use_gpu: boolean
    microphone: string
    push_to_talk_shortcut: string
    auto_send: boolean
    max_recording_minutes: number
    live_partial_transcript: boolean
    keep_audio: boolean
    vocabulary_from_profile: boolean
    _comment?: string
  }
}

export interface AtsChecks {
  _comment?: string
  checks: {
    id: string
    label: string
    method: 'deterministic' | 'llm' | 'both'
    weight: number
    blocking?: boolean
    description: string
    pass_rule?: string
    fix_policy?: string
    [key: string]: unknown
  }[]
}

export interface DoctorCheck {
  id: string
  label: string
  ok: boolean
  detail: string
  fixHint: string
  optional?: boolean
}

export interface CliCapability {
  executable: string | null
  flags: Record<string, boolean>
}

export interface DoctorReport {
  checks: DoctorCheck[]
  flags: Record<AdapterName, CliCapability>
}

export interface WorkspaceInfo {
  name: string
  path: string
  gitReady: boolean
  gitError?: string
}

// --- Job description (schema job_description.schema.json) ---
export interface JobHardSkill {
  term: string
  aliases: string[]
  importance: 'required' | 'preferred' | 'mentioned'
  frequency: number
}

export type WorkModel = 'onsite' | 'hybrid' | 'remote' | 'unknown'
export type RoleLevel = 'intern' | 'co-op' | 'new_grad' | 'junior' | 'mid' | 'senior' | 'unknown'

export interface JobDescription {
  job_title: string
  company: string
  location: string
  work_model: WorkModel
  role_level: RoleLevel
  graduation_window: string
  education_requirements: string
  work_authorization: string
  hard_skills: JobHardSkill[]
  skill_clusters: string[]
  soft_skills: string[]
  other_keywords: string[]
  ats_vendor_guess: string
  summary: string
}

// --- ATS report (schema ats_report.schema.json) ---
export type AtsStatus = 'good' | 'almost' | 'needs_work' | 'blocked' | 'info'

export interface AtsCheck {
  id: string
  status: AtsStatus
  reason: string
  evidence: string[]
  fixes: string[]
}

export interface AtsKeyword {
  term: string
  importance: string
  status: 'matched' | 'addable' | 'gap'
  where: string
}

export interface AtsEligibility {
  requirement: string
  meets: 'yes' | 'no' | 'unknown'
  note: string
}

export interface AtsEmployerViews {
  workday_grade: 'A' | 'B' | 'C' | 'D'
  greenhouse_tier: 'Strong' | 'Good' | 'Partial' | 'Limited'
  match_rate_percent: number
}

export interface AtsReport {
  fit_warning: string
  checks: AtsCheck[]
  keywords: AtsKeyword[]
  top_changes: string[]
  skills_to_learn: { skill: string; how_to_gain: string }[]
  eligibility: AtsEligibility[]
  employer_views: AtsEmployerViews
}

export type ProposalAction = 'add_fact' | 'update_fact' | 'archive_fact' | 'restore_fact' | 'update_identity' |
  'add_skill' | 'move_skill' | 'remove_skill' | 'update_rule' | 'update_style_rule' |
  'update_ats_rules' | 'update_check_weight' | 'update_setting' | 'edit_run_bullet' |
  'pin_bullet' | 'unpin_bullet' | 'update_template_knob' | 'set_base_resume' | 'start_run' | 'rerun_step' | 'pause_run' | 'resume_run' |
  'send_directive' | 'continue_run' | 'finish_run' | 'rerun_from' | 'set_qr_code' | 'answer_gaps'

export interface ProposedFact {
  id_suggestion: string
  section: string
  text: string
  numbers: string[]
  source: FactSource
}

export interface Proposal {
  id: string
  action: ProposalAction
  target: string
  summary: string
  before: string | null
  after: string | null
  fact: ProposedFact | null
  reason: string
  confidence: 'high' | 'medium' | 'low'
  questions: string[]
}

export interface ProposalOrigin {
  type: 'chat' | 'notes' | 'import' | 'seed' | 'manual' | 'run'
  ref: string
}

export type ProposalStatus = 'pending' | 'approved' | 'edited_and_approved' | 'rejected' | 'stale' | 'already_applied' | 'undone'

export interface ProposalRecord extends Proposal {
  origin: ProposalOrigin
  status: ProposalStatus
  createdAt: string
  updatedAt: string
  editedAt?: string
  refreshedAt?: string
  dismissedAt?: string
  answers?: Record<string, string>
  rejectionReason?: string
  commitSha?: string
  undoSha?: string
  validationReasons?: string[]
  sourceQuote?: string
  appliedDiff?: { paths: string[]; before: string | null; after: string | null; factId?: string }
}

export interface ChatMessage {
  id: string
  role: 'user' | 'assistant'
  text: string
  input_mode: 'text' | 'voice'
  ts: string
  proposalIds: string[]
  dropped?: { proposal: Proposal; reason: string }[]
  actionResults?: {
    message: string
    undoSha?: string
    undone?: boolean
    undo?: Pick<Proposal, 'action' | 'target' | 'before' | 'after'>
  }[]
}

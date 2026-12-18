// Domain model shared between main-process services and the renderer UI.
// This file must stay free of Node and Electron imports (D2: web reuse).

// ---------- Projects ----------

export interface GithubRepoRef {
  owner: string
  repo: string
}

/**
 * A user-configured quick link shown on the project view, e.g. a Vercel
 * dashboard or the hosted URL of the project's website.
 */
export interface ProjectLink {
  label: string
  /** Absolute http(s) URL; opened in the system browser. */
  url: string
}

/** A Vercel project linked for deployment pipeline monitoring. */
export interface VercelProjectRef {
  /** Vercel project ID (prj_…) or name. */
  projectId: string
  /** Team ID or slug; required when the Vercel project belongs to a team account. */
  teamId: string | null
}

export interface Project {
  id: string
  name: string
  /** Absolute path of the local git working copy. */
  path: string
  tags: string[]
  github: GithubRepoRef | null
  /** Vercel project linked for deployment pipeline monitoring, or null. */
  vercel: VercelProjectRef | null
  /** Important links configured by the user, shown on the project view. */
  links: ProjectLink[]
  /**
   * Looping mode (off by default): while enabled, completed runs in this
   * project are approved automatically instead of waiting for the user's
   * review, and when the project's agent is free the next draft task in the
   * backlog is delegated automatically. So the loop can run unattended, a
   * delegated run's permission prompts are auto-approved for every tool
   * (only the loop's own sessions; manual sessions still prompt). Questions
   * and failures still escalate to the user.
   */
  looping: boolean
  /**
   * Agent task creation (off by default): while enabled, agents running
   * delegated work in this project may add tasks to the backlog by emitting
   * fenced apt-task blocks, e.g. to report a defect they noticed, promote a
   * release, or propose a functionality or code-quality improvement.
   * Proposed tasks always land as drafts for the user to review.
   */
  agentTaskCreation: boolean
  createdAt: string
}

export interface AddProjectInput {
  path: string
  name: string
  tags: string[]
  github: GithubRepoRef | null
}

export interface ProjectPatch {
  name?: string
  tags?: string[]
  github?: GithubRepoRef | null
  /** Link or unlink the Vercel project used for deployment pipeline monitoring. */
  vercel?: VercelProjectRef | null
  /** Replace the project's important links (full-list semantics). */
  links?: ProjectLink[]
  /** Relocate the project to a new directory. */
  path?: string
  /** Turn looping mode on or off (see Project.looping). */
  looping?: boolean
  /** Turn agent task creation on or off (see Project.agentTaskCreation). */
  agentTaskCreation?: boolean
}

/**
 * Outcome of an open-in-editor request: opened in VS Code, opened in a
 * user-picked fallback program, or dismissed without opening anything.
 */
export type EditorLaunchResult = 'vscode' | 'other' | 'cancelled'

/** Result of validating a directory chosen during registration. */
export interface DirectoryInspection {
  path: string
  isDirectory: boolean
  isGitRepo: boolean
  detectedGithub: GithubRepoRef | null
  suggestedName: string
}

export interface ProjectStatusSummary {
  projectId: string
  /** 'missing' when the project directory no longer exists. */
  state: 'ok' | 'missing'
  branch: string | null
  dirty: boolean
  changedFileCount: number
  sessionCount: number
  sessionsNeedingAttention: number
  pipeline: PipelineStatusSummary | null
  delegation: DelegationSummary
}

/** Per-project rollup of the task backlog and active run, shown on dashboard cards. */
export interface DelegationSummary {
  queued: number
  running: number
  needsInput: number
  review: number
  /** Deliberately parked by the user; see TaskState's 'paused' case. */
  paused: number
  /** Title of the currently running task, when one exists. */
  activeTaskTitle: string | null
  /** Latest progress note reported by the active run. */
  activeProgressNote: string | null
}

// ---------- Git diffs ----------

export type FileChangeType = 'added' | 'modified' | 'deleted' | 'renamed'

/** Which part of the working tree a file change belongs to; null for ref-to-ref diffs. */
export type WorkingTreeArea = 'staged' | 'unstaged' | 'untracked'

export interface DiffLine {
  kind: 'context' | 'add' | 'del'
  oldLineNo: number | null
  newLineNo: number | null
  text: string
}

export interface DiffHunk {
  header: string
  lines: DiffLine[]
}

export interface DiffFile {
  /** New path (or old path for deletions). */
  path: string
  /** Previous path when renamed. */
  oldPath: string | null
  changeType: FileChangeType
  binary: boolean
  area: WorkingTreeArea | null
  additions: number
  deletions: number
  hunks: DiffHunk[]
}

export interface WorkingTreeDiff {
  projectId: string
  files: DiffFile[]
}

export interface RefDiff {
  projectId: string
  base: string
  head: string
  files: DiffFile[]
}

export interface RepoRefs {
  currentBranch: string | null
  defaultBranch: string | null
  branches: string[]
  tags: string[]
}

// ---------- Agent sessions ----------

/** Claude Code permission modes surfaced in the UI. 'auto' maps to bypassPermissions. */
export type SessionPermissionMode = 'plan' | 'acceptEdits' | 'auto'

export type SessionState = 'idle' | 'running' | 'awaiting-input' | 'permission-prompt'

/**
 * Which local CLI a session's transcripts come from. Kept as a plain string
 * union so the main process can register additional AgentSessionSource
 * implementations (see SessionService) without further changes here;
 * SESSION_AGENT_KIND_LABELS gives known kinds a display label.
 */
export type SessionAgentKind = 'claude' | 'codex' | 'grok'

/** Display label per agent kind, used by the Sessions tab. */
export const SESSION_AGENT_KIND_LABELS: Record<SessionAgentKind, string> = {
  claude: 'Claude',
  codex: 'Codex',
  grok: 'Grok'
}

export interface SessionSummary {
  id: string
  projectId: string
  /** Which local CLI this session belongs to; only 'claude' sessions can be managed or resumed. */
  agentKind: SessionAgentKind
  /** Custom curated title; falls back to derived summary in the UI. */
  title: string | null
  /** Derived from the first or latest exchange. */
  summary: string | null
  startedAt: string | null
  lastActivityAt: string | null
  /** 'managed' sessions run inside the app via the Agent SDK; 'discovered' come from session storage. */
  origin: 'managed' | 'discovered'
  /** True when the session appears attached to an external process (view-only). */
  liveExternal: boolean
  state: SessionState
  mode: SessionPermissionMode | null
  pinned: boolean
  archived: boolean
  messageCount: number
  /** Set when the session was started by the agent run loop for a task. */
  taskId: string | null
  taskTitle: string | null
}

export type TranscriptItem =
  | { kind: 'user'; text: string; at: string | null }
  | { kind: 'assistant'; text: string; at: string | null }
  | { kind: 'tool'; name: string; input: string; output: string | null; at: string | null }
  | { kind: 'system'; text: string; at: string | null }

export interface SessionCurationPatch {
  pinned?: boolean
  title?: string | null
  archived?: boolean
}

// ---------- Task backlog ----------

/**
 * A preset LLM model choice offered when configuring a task. `id` is what the
 * Agent SDK receives: a stable alias ('opus', 'sonnet', 'haiku') that always
 * resolves to the current generation of that tier, or null to inherit the
 * Claude CLI's configured default model.
 */
export interface AgentModelPreset {
  id: string | null
  label: string
  hint: string
}

export const AGENT_MODEL_PRESETS: readonly AgentModelPreset[] = [
  { id: null, label: 'Default', hint: "Uses the Claude CLI's configured model" },
  { id: 'opus', label: 'Opus', hint: 'Most capable; best for hard or long-running tasks' },
  { id: 'sonnet', label: 'Sonnet', hint: 'Balanced speed, cost, and capability' },
  { id: 'haiku', label: 'Haiku', hint: 'Fastest and cheapest; for simple tasks' }
]

/** Display label for a task's model: preset label, raw custom id, or 'Default'. */
export function agentModelLabel(model: string | null): string {
  const preset = AGENT_MODEL_PRESETS.find((p) => p.id === model)
  return preset ? preset.label : (model ?? 'Default')
}

/**
 * 'paused' is a deliberate, user-initiated park: unlike the other states it is
 * never reached by the run loop on its own. Pausing a queued, running, or
 * needs-input task interrupts any live session but keeps its run resumable,
 * and immediately frees the task's project so other queued work can start -
 * the escape hatch for a task blocked on something outside the agent's
 * control (an upstream review, a dependency update from a third party, etc).
 * Requeuing returns it to 'queued'; see RunOrchestrator.pause/requeue.
 */
export type TaskState =
  'draft' | 'queued' | 'running' | 'needs-input' | 'paused' | 'review' | 'done' | 'failed'

export interface TaskTransition {
  state: TaskState
  at: string
}

export interface TaskDefinition {
  id: string
  projectId: string
  title: string
  /** What the agent should build; the core of the run briefing. */
  purpose: string
  acceptanceCriteria: string[]
  state: TaskState
  /** Backlog position within the project; lower starts first. */
  order: number
  /** Permission mode for the run session; delegated work defaults to acceptEdits. */
  mode: SessionPermissionMode
  /**
   * LLM model for the run session: an alias ('opus', 'sonnet', 'haiku') or a
   * full model id (e.g. 'claude-opus-4-8'); null inherits the CLI default.
   */
  model: string | null
  /** Maximum agent turns before the run is interrupted and escalated. */
  stepBudget: number
  /** Maximum corrective follow-ups before a failing run escalates. */
  recoveryBudget: number
  /**
   * When true, a run that completes with a passing quality gate is accepted
   * automatically instead of waiting in review for the user's feedback. Runs
   * that escalate a question, exhaust recovery, or blow the step budget still
   * reach the user; auto-approve only skips the final sign-off.
   */
  autoApprove: boolean
  /** Feedback from the last send-back review, included in the next briefing. */
  reviewFeedback: string | null
  /**
   * Archived tasks are hidden from the default backlog view. Completing a
   * task (accepting its review into done) archives it automatically; reviving
   * an archived task returns it to the backlog, resetting done back to draft.
   */
  archived: boolean
  /**
   * Loop participation (on by default): while false, looping mode skips this
   * task when it picks up the next draft, moving on to other backlog work.
   * The task can still be delegated manually at any time.
   */
  loopEnabled: boolean
  /**
   * Link to the GitHub issue this task was imported from (see
   * GithubIssuesService.import), or null for tasks created directly. Set
   * once at creation and never changed afterward; lets importing the same
   * issue twice return the existing task instead of creating a duplicate.
   */
  sourceIssueUrl: string | null
  createdAt: string
  updatedAt: string
  transitions: TaskTransition[]
}

export interface TaskInput {
  title: string
  purpose: string
  acceptanceCriteria: string[]
  mode?: SessionPermissionMode
  model?: string | null
  stepBudget?: number
  recoveryBudget?: number
  autoApprove?: boolean
  /** Loop participation (see TaskDefinition.loopEnabled); defaults to true. */
  loopEnabled?: boolean
  /**
   * Set when this task is being created from an imported GitHub issue (see
   * GithubIssuesService.import); omitted for tasks created directly through
   * the New Task dialog.
   */
  sourceIssueUrl?: string | null
}

export interface TaskPatch {
  title?: string
  purpose?: string
  acceptanceCriteria?: string[]
  mode?: SessionPermissionMode
  model?: string | null
  stepBudget?: number
  recoveryBudget?: number
  autoApprove?: boolean
  /** Turn loop participation on or off (see TaskDefinition.loopEnabled). */
  loopEnabled?: boolean
}

// ---------- Agent run loop ----------

/** Parsed from the agent's fenced apt-status block; never inferred from prose. */
export interface RunStatusReport {
  state: 'working' | 'question' | 'blocked' | 'complete'
  /** Progress note, question text, blocked reason, or completion summary. */
  note: string
  /** For complete reports: whether the agent says the quality gate passed. */
  gatePassed: boolean | null
  /** For complete reports: how the gate result was obtained (e.g. patrol output). */
  gateSummary: string | null
  /** For complete reports: http(s) link to test the changes in a debug environment, when the agent could provide one. */
  debugUrl: string | null
  /** For complete reports: http(s) link to the branch or pull request holding the changes, when the agent delivered to one. */
  changesUrl: string | null
}

/**
 * A backlog task proposed by an agent through a fenced apt-task block
 * (see Project.agentTaskCreation); parsed like RunStatusReport, never
 * inferred from prose.
 */
export interface AgentTaskProposal {
  title: string
  purpose: string
  acceptanceCriteria: string[]
}

export type RunState = 'active' | 'needs-input' | 'review' | 'done' | 'failed' | 'interrupted'

export type RunEscalationKind = 'question' | 'recovery-exhausted' | 'step-budget' | 'interrupted'

export interface RunEscalation {
  kind: RunEscalationKind
  message: string
  /** Accumulated failure context from earlier recovery attempts. */
  history: string[]
  at: string
}

export interface RunCompletion {
  summary: string
  gatePassed: boolean
  gateSummary: string | null
  /** Link to test the changes in a debug environment; null when the agent had nothing to link. */
  debugUrl: string | null
  /** Link to the branch or pull request holding the changes; null when the agent had nothing to link. */
  changesUrl: string | null
  at: string
}

export interface RunEvent {
  kind:
    | 'started'
    | 'status'
    | 'task-created'
    | 'nudge'
    | 'escalated'
    | 'answered'
    | 'completed'
    | 'accepted'
    | 'sent-back'
    | 'stopped'
    | 'interrupted'
    | 'resumed'
    | 'paused'
    | 'model-changed'
  detail: string
  at: string
}

export interface RunRecord {
  id: string
  taskId: string
  projectId: string
  /** Local id of the managed session currently driving this run. */
  sessionId: string
  /** CLI session id; enables resume after an app restart. */
  sdkSessionId: string | null
  state: RunState
  /** Latest progress note from the agent's status reports. */
  progressNote: string | null
  /** Pending escalation while the run is in needs-input or interrupted. */
  escalation: RunEscalation | null
  nudgesUsed: number
  stepsUsed: number
  /** Total tokens consumed across all turns (input + output + cache reads/writes). */
  tokensUsed: number
  /**
   * Distinct project-relative paths the run changed through file-editing tools
   * (Edit/Write/NotebookEdit). An approximation: changes made via shell
   * commands are not counted.
   */
  filesChanged: string[]
  completion: RunCompletion | null
  /** False when the workspace quality-gate skills were missing at delegation. */
  workflowVerified: boolean
  events: RunEvent[]
  startedAt: string
  endedAt: string | null
}

// ---------- Active tasks overview ----------

/** Task states shown in the cross-project active tasks view: delegated work that has not reached a terminal state. */
export const ACTIVE_TASK_STATES: readonly TaskState[] = ['queued', 'running', 'needs-input', 'review']

/** One active task enriched with live progress from the run driving it. */
export interface ActiveTaskEntry {
  task: TaskDefinition
  /**
   * Latest progress note reported by the task's current run; null before the
   * first report and for queued tasks (whose latest run belongs to an earlier attempt).
   */
  progressNote: string | null
  /** Steps consumed by the current run, or null when no run is attached (see progressNote). */
  stepsUsed: number | null
}

/** The active tasks of one project, for the per-project grouping of the active tasks view. */
export interface ActiveTasksGroup {
  projectId: string
  projectName: string
  /** Most urgent first: needs-input, running, review, then queued in backlog order. */
  tasks: ActiveTaskEntry[]
}

// ---------- Release publishing ----------

/** One commit that would ship in the next release. */
export interface ReleaseCommit {
  sha: string
  /** First line of the commit message. */
  subject: string
  author: string
  /** ISO author date of the commit. */
  at: string
}

/** A backlog task completed since the last release, credited to the next one. */
export interface ReleaseTaskSummary {
  taskId: string
  title: string
  /** ISO timestamp of the task's transition to done. */
  completedAt: string
}

/** Semver bump implied by the commits waiting to ship. */
export type ReleaseBump = 'major' | 'minor' | 'patch'

/** The publish task currently driving a release, when one is in flight. */
export interface ActivePublishTask {
  taskId: string
  title: string
  state: TaskState
}

/**
 * What the next release would contain, derived from local git history and the
 * task backlog. `nextVersion` is a suggestion computed from conventional-commit
 * subjects; the publishing agent makes the final call.
 */
export interface ReleasePreview {
  projectId: string
  /** Newest semver release tag (vX.Y.Z or X.Y.Z), or null before the first release. */
  lastTag: string | null
  /** ISO committer date of the commit `lastTag` points at; null before the first release. */
  lastTagAt: string | null
  /** Suggested tag for the next release, e.g. "v0.3.0". */
  nextVersion: string
  /** Bump kind behind the suggestion. */
  bump: ReleaseBump
  /** Commits since `lastTag` (entire history before the first release), newest first. */
  commits: ReleaseCommit[]
  /** Tasks completed after the last release was tagged, newest first. */
  completedTasks: ReleaseTaskSummary[]
  /** Publish task currently in flight for this project, or null. */
  activePublishTask: ActivePublishTask | null
}

// ---------- Attention inbox ----------

export type InboxItemKind =
  'question' | 'permission' | 'recovery-exhausted' | 'step-budget' | 'review' | 'interrupted'

/** A derived escalation entry; computed from live task/run/session state, never stored. */
export interface InboxItem {
  /** Stable id derived from the underlying object, e.g. `run:<id>` or `permission:<sessionId>`. */
  id: string
  kind: InboxItemKind
  projectId: string
  projectName: string
  taskId: string | null
  taskTitle: string | null
  /**
   * Current model of the owning task (see TaskDefinition.model), so answer and
   * resume actions can offer a model switch; null for the CLI default or when
   * the item has no task.
   */
  taskModel: string | null
  runId: string | null
  sessionId: string | null
  /** Question text, failure history, or completion summary. */
  message: string
  /** For review items: link to test the changes in a debug environment, when the agent provided one. */
  debugUrl: string | null
  /** For review items: link to the branch or pull request holding the changes, when the agent provided one. */
  changesUrl: string | null
  at: string
}

// ---------- Pipelines ----------

export type RunStatus =
  'queued' | 'in_progress' | 'success' | 'failure' | 'cancelled' | 'action_required' | 'neutral' | 'unknown'

/**
 * Which pipeline source produced a run. Kept as a plain string union so the
 * main process can register additional PipelineProvider implementations
 * (see PipelineService) without further changes here; PIPELINE_KIND_LABELS
 * gives known kinds a display label.
 */
export type PipelineKind = 'github-actions' | 'vercel'

/** Display label per pipeline kind, used by the Pipelines tab. */
export const PIPELINE_KIND_LABELS: Record<PipelineKind, string> = {
  'github-actions': 'GitHub Actions',
  vercel: 'Vercel'
}

/**
 * One run from any pipeline provider (a GitHub Actions workflow run, a
 * Vercel deployment, or a future provider), normalized to a common shape so
 * the UI and the rolling failure-rate calculation work the same way
 * regardless of source.
 */
export interface PipelineRun {
  /** Unique within its `pipeline` kind; ids from different kinds may collide, so pair with `pipeline`. */
  id: string
  pipeline: PipelineKind
  /** Workflow name (GitHub Actions) or deployment target, e.g. "Production" (Vercel). */
  name: string
  branch: string
  commitSha: string
  commitMessage: string
  status: RunStatus
  startedAt: string | null
  durationSeconds: number | null
  /** Link to view the run/deployment on the provider's site. */
  url: string
  /** True when getPipelineLogs can fetch build/run logs for this run. */
  logsAvailable: boolean
}

export interface PipelineStatusSummary {
  overall: RunStatus
  failingRuns: number
  updatedAt: string | null
  /** Message from the most recent failed poll; null while polling succeeds. */
  error?: string | null
  /**
   * Rolling failure rate over the most recently completed runs across every
   * pipeline configured for the project (see computeFailureRate in the main
   * process), shown on the dashboard as an at-a-glance stability indicator.
   * Null until at least one completed (success or failure) run exists.
   */
  failureRatePercent: number | null
  /** How many completed runs `failureRatePercent` was computed from. */
  failureRateSampleSize: number
}

/** One log line from a pipeline run/deployment, normalized across providers. */
export interface PipelineLogLine {
  /** ISO timestamp, when the provider reports one. */
  at: string | null
  stream: 'stdout' | 'stderr' | 'system'
  text: string
}

/** Build/run logs for one pipeline run, fetched on demand for inspection. */
export interface PipelineLogs {
  lines: PipelineLogLine[]
  /** Link to view the full logs on the provider's site. */
  externalUrl: string
}

export interface RateLimitState {
  limit: number | null
  remaining: number | null
  resetAt: string | null
  /** True when polling has backed off because the limit is nearly exhausted. */
  low: boolean
}

export interface GithubAuthState {
  configured: boolean
  source: 'vault' | 'gh-cli' | null
}

/** Vercel access token configuration state; storage mirrors GithubAuthState but has no CLI import. */
export interface VercelAuthState {
  configured: boolean
}

// ---------- GitHub issues ----------

/**
 * An open issue from a project's linked GitHub repo, normalized for display
 * and import into the task backlog (see GithubIssuesService in main). Pull
 * requests are excluded by the main-process fetch, not by this shape.
 */
export interface GithubIssue {
  number: number
  title: string
  /** Markdown body as GitHub stores it; null when the issue has no description. */
  body: string | null
  /** Link to the issue on github.com. */
  url: string
  author: string | null
  labels: string[]
  updatedAt: string
}

// ---------- App settings ----------

/**
 * UI color theme preference: an explicit light or dark theme, or 'system' to
 * follow the operating system's preference, including live changes to it.
 */
export type ThemePreference = 'light' | 'dark' | 'system'

/** All theme preferences, in the order the settings UI offers them. */
export const THEME_PREFERENCES: readonly ThemePreference[] = ['light', 'dark', 'system']

// ---------- Release analytics ----------

export interface ReleaseAsset {
  name: string
  downloadCount: number
  sizeBytes: number
}

export interface ReleaseInfo {
  tag: string
  name: string | null
  publishedAt: string | null
  notes: string | null
  url: string
  assets: ReleaseAsset[]
}

// ---------- Analytics widgets ----------

/**
 * Input types the generic widget-config form can render. 'secret' values are
 * write-only: stored encrypted in the main process and never sent back to the
 * renderer (see AnalyticsWidget.secretsSet).
 */
export type WidgetConfigFieldType = 'text' | 'url' | 'secret'

/**
 * One configurable setting of a widget kind. The renderer builds the add/edit
 * form generically from these, so new sources need no UI changes.
 */
export interface WidgetConfigField {
  key: string
  label: string
  type: WidgetConfigFieldType
  required: boolean
  /** Example value shown as the input placeholder; null for none. */
  placeholder: string | null
  /** Short explanation shown under the field; null for none. */
  help: string | null
}

/** Describes one pluggable analytics source that widgets can be created from. */
export interface WidgetKindDescriptor {
  /** Stable identifier, e.g. 'github-traffic-views' or 'json-metric'. */
  kind: string
  label: string
  description: string
  /** True when the source reads from the project's linked GitHub repo. */
  requiresGithub: boolean
  configFields: WidgetConfigField[]
}

/** One widget placed on a project's analytics dashboard. */
export interface AnalyticsWidget {
  id: string
  /** Which source drives the widget (see WidgetKindDescriptor.kind). */
  kind: string
  /** Custom heading; null falls back to the kind's label. */
  title: string | null
  /** Non-secret settings keyed by the kind's config fields. */
  config: Record<string, string>
  /**
   * Keys of secret config fields that currently have a stored value. The
   * values themselves never leave the main process.
   */
  secretsSet: string[]
}

/** Write shape for replacing a project's dashboard (full-list semantics). */
export interface AnalyticsWidgetInput {
  /** Existing widget id to keep its stored secrets; omitted for new widgets. */
  id?: string
  kind: string
  title: string | null
  config: Record<string, string>
  /**
   * Plaintext secret values to store encrypted. A key absent here keeps the
   * widget's existing stored value; an empty string clears it.
   */
  secrets?: Record<string, string>
}

/** A dated numeric sample of a timeseries widget. */
export interface WidgetPoint {
  /** ISO date of the sample. */
  date: string
  value: number
  /** Extra tooltip lines for the point, e.g. '7 unique'. */
  details: string[]
}

/** One tile of a stat widget. */
export interface WidgetStat {
  label: string
  /** Preformatted display value, e.g. '12.4k'. */
  value: string
}

/**
 * Generic data envelope every widget resolves to, so the UI can render any
 * source with the same components. 'unavailable' reports an expected,
 * provider-known gap (missing token, no repo access) in-band instead of as an
 * error; unexpected failures reject the getWidgetData call.
 */
export type WidgetData =
  | { shape: 'timeseries'; unit: string; points: WidgetPoint[] }
  | { shape: 'stat'; stats: WidgetStat[] }
  | { shape: 'releases'; releases: ReleaseInfo[] }
  | { shape: 'unavailable'; reason: string }

// ---------- About ----------

/**
 * One usage-limit window of the Claude account's budget (e.g. the 5-hour
 * session window or a weekly window, possibly scoped to a model).
 */
export interface ClaudeUsageWindow {
  /** Window identifier as reported by the account API, e.g. "session", "weekly_all", "weekly_scoped". */
  kind: string
  /** Percent of the window's budget consumed, 0-100. */
  percent: number
  /** Severity as reported by the account API, e.g. "normal" or "warning". */
  severity: string
  /** ISO timestamp at which the window resets, or null when unknown. */
  resetsAt: string | null
  /** Display name of the model the window is scoped to, or null for account-wide windows. */
  scope: string | null
}

/**
 * Claude usage-budget metrics for the account configured on this machine.
 * `status` explains why `windows` may be empty: "not-logged-in" means no
 * Claude CLI credentials were found, "error" means the usage API call failed.
 */
export interface ClaudeUsage {
  status: 'ok' | 'not-logged-in' | 'error'
  /** Subscription tier from the stored credentials (e.g. "pro"), when known. */
  subscription: string | null
  windows: ClaudeUsageWindow[]
  /** Human-readable failure description when status is "error". */
  error: string | null
  /** ISO timestamp of when the usage data was read. */
  fetchedAt: string
}

/** Data shown on the About view. */
export interface AboutInfo {
  appVersion: string
  usage: ClaudeUsage
}

// ---------- Terminals ----------

/**
 * A live or recently-exited PTY-backed shell instance in a project's
 * Terminals tab. Unlike a Session, the app does not parse what runs inside
 * it; it is a raw, unmanaged terminal for ad hoc work (an interactive claude
 * REPL, nvim, or any CLI command).
 */
export interface TerminalSnapshot {
  id: string
  projectId: string
  /** Auto-assigned display label, e.g. "Terminal 1"; not user-editable. */
  title: string
  createdAt: string
  /** False once the underlying shell process has exited. */
  alive: boolean
  /** Exit code once the process has exited; null while alive. */
  exitCode: number | null
  /**
   * Output emitted since creation (capped to a recent window), replayed into
   * a freshly (re)mounted terminal view so switching tabs or projects and
   * coming back reconstructs the same on-screen state.
   */
  buffer: string
  /**
   * Total characters this terminal had emitted when the buffer was captured.
   * A pane replaying the buffer drops any `terminal-data` chunk whose
   * `endOffset` is at or below this, since the buffer already covers it.
   */
  bufferEndOffset: number
}

// ---------- Skills ----------

/**
 * One discovered Claude Code skill: a directory containing a SKILL.md.
 * Frontmatter parsing is deliberately tolerant (SKILL.md is an undocumented
 * convention), mirroring SessionStorage/RunProtocol: a broken skill is still
 * listed, flagged via `warning`, rather than dropped.
 */
export interface SkillEntry {
  /** Frontmatter `name`; falls back to the folder name when missing. */
  name: string
  /** Frontmatter `description`; empty string when missing. */
  description: string
  /** The skill's directory name, e.g. "domain-modeling". */
  folderName: string
  /** Raw SKILL.md content, shown verbatim in the source-viewer modal. */
  content: string
  /** Set when frontmatter was missing or incomplete; explains what's wrong. Null when the skill parsed cleanly. */
  warning: string | null
  /**
   * True when a personal/global skill of the same name overrides this one
   * (personal skills win over project skills per Claude Code's precedence
   * rules, so a shadowed project skill never actually loads). Always false
   * for global-tier entries.
   */
  shadowed: boolean
}

/**
 * Skills discovered for a project, grouped by scope tier: broad to narrow,
 * left to right (see docs/adr for why this is a display taxonomy, not an
 * override-precedence ordering - personal skills actually win over project
 * skills on a name collision, the opposite direction).
 */
export interface ProjectSkills {
  /** From ~/.claude/skills (or APT_CLAUDE_HOME); applies to every project on this machine. */
  global: SkillEntry[]
  /** From <project.path>/.claude/skills, root only (no nested/monorepo dirs); applies to this project alone. */
  project: SkillEntry[]
}

// ---------- Dependency graph ----------

/**
 * Which manifest section a direct dependency was declared in. A package listed
 * in more than one section is reported once under the highest-precedence scope:
 * production, then peer, then optional, then development.
 */
export type DependencyScope = 'production' | 'development' | 'peer' | 'optional'

/** All dependency scopes, in the precedence/display order the UI uses. */
export const DEPENDENCY_SCOPES: readonly DependencyScope[] = ['production', 'development', 'peer', 'optional']

/**
 * One package in a project's dependency graph. `direct` packages are declared
 * in the project's own package.json; the rest are transitive, discovered by
 * walking the installed packages' manifests under node_modules.
 */
export interface DependencyNode {
  /** Package name; unique within the graph (installed packages are deduped by name, as npm hoists them). */
  name: string
  /** Resolved version from the installed package's manifest; null when the package is not installed. */
  version: string | null
  /** Short description from the installed manifest; null when unavailable. */
  description: string | null
  /** True when the project's own package.json declares this package directly. */
  direct: boolean
  /** Declared scope for a direct dependency; null for transitive-only packages. */
  scope: DependencyScope | null
  /** Version range the manifest declared for a direct dependency (e.g. "^19.2.0"); null for transitive-only. */
  range: string | null
  /** True when a declared dependency could not be found under node_modules (declared but not installed). */
  missing: boolean
}

/**
 * A directed edge from a package to one of its own dependencies. Edges cover
 * package-to-package (transitive) relationships used to expand the graph; a
 * direct dependency of the project is instead flagged on its node via `direct`.
 */
export interface DependencyEdge {
  /** Depending package name. */
  from: string
  /** Depended-upon package name. */
  to: string
}

/** Rollup counts shown in the dependency visualizer's summary. */
export interface DependencyCounts {
  production: number
  development: number
  peer: number
  optional: number
  /** Distinct packages in the graph, including transitive ones. */
  total: number
  /** Direct dependencies declared but not found under node_modules. */
  missing: number
}

/**
 * A project's dependency graph, built from its package.json plus the manifests
 * of the packages installed under node_modules. `hasManifest` is false for a
 * project that is not a Node package; `manifestError` is set when the
 * package.json exists but could not be parsed.
 */
export interface DependencyGraph {
  projectId: string
  /** False when the project has no package.json at its root. */
  hasManifest: boolean
  /** Message when package.json exists but could not be read or parsed; null otherwise. */
  manifestError: string | null
  /** Root package name from the manifest; null when absent. */
  rootName: string | null
  /** Root package version from the manifest; null when absent. */
  rootVersion: string | null
  /** All packages in the graph, sorted by name. */
  nodes: DependencyNode[]
  /** Package-to-package edges, sorted by (from, to). */
  edges: DependencyEdge[]
  counts: DependencyCounts
}

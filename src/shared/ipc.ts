// Typed contract between the UI and the service layer (D2).
// Electron IPC implements it today; an HTTP/WebSocket adapter can implement
// the same interface for a future web deployment.

import type {
  AboutInfo,
  ActiveTasksGroup,
  AddProjectInput,
  AnalyticsWidget,
  AnalyticsWidgetInput,
  DependencyGraph,
  DirectoryInspection,
  EditorLaunchResult,
  GithubAuthState,
  GithubIssue,
  InboxItem,
  PipelineKind,
  PipelineLogs,
  PipelineRun,
  PipelineStatusSummary,
  Project,
  ProjectPatch,
  ProjectSkills,
  ProjectStatusSummary,
  RateLimitState,
  RefDiff,
  ReleasePreview,
  RepoRefs,
  RunRecord,
  SessionCurationPatch,
  SessionPermissionMode,
  SessionSummary,
  TaskDefinition,
  TaskInput,
  TaskPatch,
  TerminalSnapshot,
  ThemePreference,
  TranscriptItem,
  VercelAuthState,
  WidgetData,
  WidgetKindDescriptor,
  WorkingTreeDiff
} from './domain'

/** Request/response surface. Every method returns a Promise. */
export interface TrackerApi {
  // Projects
  listProjects(): Promise<Project[]>
  addProject(input: AddProjectInput): Promise<Project>
  updateProject(id: string, patch: ProjectPatch): Promise<Project>
  removeProject(id: string): Promise<void>
  getProjectStatus(id: string): Promise<ProjectStatusSummary>
  /** Desktop-only helper; returns null when the user cancels the picker. */
  pickProjectDirectory(): Promise<string | null>
  inspectDirectory(path: string): Promise<DirectoryInspection>
  /**
   * Open the project's git repository root in VS Code; when VS Code is not
   * installed, prompt the user to pick another program instead.
   */
  openProjectInEditor(projectId: string): Promise<EditorLaunchResult>

  // Git diffs
  getWorkingTreeDiff(projectId: string): Promise<WorkingTreeDiff>
  getRefDiff(projectId: string, base: string, head: string): Promise<RefDiff>
  listRefs(projectId: string): Promise<RepoRefs>

  // Agent sessions
  listSessions(projectId: string): Promise<SessionSummary[]>
  getTranscript(projectId: string, sessionId: string): Promise<TranscriptItem[]>
  startSession(projectId: string, prompt: string, mode: SessionPermissionMode): Promise<SessionSummary>
  respondToSession(projectId: string, sessionId: string, message: string): Promise<void>
  setSessionMode(projectId: string, sessionId: string, mode: SessionPermissionMode): Promise<void>
  /** Answer a pending permission prompt on a managed session. */
  respondToPermission(projectId: string, sessionId: string, allow: boolean): Promise<void>
  interruptSession(projectId: string, sessionId: string): Promise<void>
  curateSession(projectId: string, sessionId: string, patch: SessionCurationPatch): Promise<void>

  // Task backlog
  listTasks(projectId: string): Promise<TaskDefinition[]>
  createTask(projectId: string, input: TaskInput): Promise<TaskDefinition>
  updateTask(projectId: string, taskId: string, patch: TaskPatch): Promise<TaskDefinition>
  deleteTask(projectId: string, taskId: string): Promise<void>
  /** Move a task directly before another queued task, or to the end when beforeTaskId is null. */
  reorderTask(projectId: string, taskId: string, beforeTaskId: string | null): Promise<TaskDefinition[]>
  /**
   * Hide a settled task (draft, done, or failed) in the project's archive.
   * Rejects while the task is queued, running, needs-input, or in review.
   */
  archiveTask(projectId: string, taskId: string): Promise<TaskDefinition>
  /**
   * Bring an archived task back to the backlog; a completed task loses its
   * done state and returns to draft so it can be delegated again.
   */
  reviveTask(projectId: string, taskId: string): Promise<TaskDefinition>

  // Agent run loop
  delegateTask(projectId: string, taskId: string): Promise<TaskDefinition>
  /** Latest run for the task; null when it has never been delegated. */
  getTaskRun(projectId: string, taskId: string): Promise<RunRecord | null>
  /**
   * Deliver the user's answer to an escalated run and resume it. An explicit
   * `model` switches the run to that model (alias, full id, or null for the
   * CLI default) before the answer is sent, e.g. when the current model's
   * usage limit is exhausted; leaving it undefined keeps the task's model.
   */
  answerRun(projectId: string, taskId: string, answer: string, model?: string | null): Promise<void>
  /** Interrupt an active run and move the task to failed. */
  stopRun(projectId: string, taskId: string): Promise<void>
  /**
   * Reattach an interrupted run to its session and continue. An explicit
   * `model` switches the run to that model before it resumes (see answerRun).
   */
  resumeRun(projectId: string, taskId: string, model?: string | null): Promise<void>
  /** Accept a reviewed task as done. */
  acceptTask(projectId: string, taskId: string): Promise<void>
  /** Re-queue a reviewed task with feedback for the next briefing. */
  sendBackTask(projectId: string, taskId: string, feedback: string): Promise<void>
  /**
   * Manually park a queued, running, or needs-input task: interrupts a live
   * session but keeps the run resumable, and immediately frees the task's
   * project so other queued work can start. The escape hatch for a task
   * blocked on something outside the agent's control, e.g. an upstream
   * review or a dependency update from a third party.
   */
  pauseTask(projectId: string, taskId: string): Promise<void>
  /** Return a paused task to the queue; a parked run resumes where it left off once a slot is free. */
  requeueTask(projectId: string, taskId: string): Promise<TaskDefinition>

  // GitHub issues
  /** Open issues (pull requests excluded) from the project's linked repo, most recently updated first. */
  listGithubIssues(projectId: string): Promise<GithubIssue[]>
  /**
   * Import one open issue into the task backlog as a draft task titled and
   * briefed from the issue. Idempotent: importing an issue already present
   * in the backlog (matched by GithubIssue.url) returns the existing task
   * instead of creating a duplicate.
   */
  importGithubIssue(projectId: string, issueNumber: number): Promise<TaskDefinition>

  // Release publishing
  /**
   * What the next release would ship: commits and completed tasks since the
   * last semver release tag, plus a suggested next version.
   */
  getReleasePreview(projectId: string): Promise<ReleasePreview>
  /**
   * Create a publish task for the next release and delegate it to an agent
   * immediately. Rejects when a publish task is already in flight for the
   * project or when there is nothing to release.
   */
  publishRelease(projectId: string): Promise<TaskDefinition>

  // Attention inbox
  listInbox(): Promise<InboxItem[]>

  // Active tasks overview
  /**
   * Currently active tasks (queued, running, needs-input, review) across all
   * projects, grouped per project in registry order. Projects without active
   * tasks are omitted; derived from live state, so consumers refresh on
   * `tasks-changed` and `run-updated` events.
   */
  listActiveTasks(): Promise<ActiveTasksGroup[]>

  // Pipelines
  /** All runs across every pipeline provider configured for the project (GitHub Actions, Vercel, …), newest first. */
  getPipelineRuns(projectId: string): Promise<PipelineRun[]>
  /** Fetch build/run logs for one pipeline run; rejects when its provider does not support logs or is not configured. */
  getPipelineLogs(projectId: string, pipeline: PipelineKind, runId: string): Promise<PipelineLogs>
  getRateLimit(): Promise<RateLimitState>

  // Analytics widgets
  /** All widget sources the analytics dashboard can host, for the add-widget picker. */
  listWidgetKinds(): Promise<WidgetKindDescriptor[]>
  /**
   * The project's dashboard layout. Projects that were never customized get a
   * default layout (the GitHub traffic and releases widgets when a repo is
   * linked, empty otherwise).
   */
  getAnalyticsWidgets(projectId: string): Promise<AnalyticsWidget[]>
  /**
   * Replace the project's dashboard (full-list semantics, like links).
   * Rejects on unknown kinds or missing required config; secret values are
   * stored encrypted and echoed back only as AnalyticsWidget.secretsSet keys.
   */
  setAnalyticsWidgets(projectId: string, widgets: AnalyticsWidgetInput[]): Promise<AnalyticsWidget[]>
  /**
   * Resolve one widget's current data. Expected gaps (missing token, no repo
   * access) come back in-band as the 'unavailable' shape; unexpected source
   * failures reject and the UI shows them on the widget card.
   */
  getWidgetData(projectId: string, widgetId: string): Promise<WidgetData>

  // Settings / GitHub auth
  getGithubAuthState(): Promise<GithubAuthState>
  setGithubToken(token: string): Promise<void>
  clearGithubToken(): Promise<void>
  /** Returns true when a token was found and imported from the gh CLI. */
  importGhCliToken(): Promise<boolean>

  // Settings / Vercel auth
  /** Vercel access token used to poll deployment pipelines and fetch their logs. */
  getVercelAuthState(): Promise<VercelAuthState>
  setVercelToken(token: string): Promise<void>
  clearVercelToken(): Promise<void>

  // Settings / appearance
  /** The persisted UI theme preference; 'system' follows the OS. */
  getThemePreference(): Promise<ThemePreference>
  /**
   * Persist the UI theme preference and apply it immediately, restyling the
   * app (and, on desktop, the native window chrome) without a restart.
   */
  setThemePreference(pref: ThemePreference): Promise<void>

  // About
  /**
   * App version plus the Claude usage budget of the account the Claude CLI is
   * logged in with. Never rejects for usage problems: failures are reported
   * in-band via `AboutInfo.usage.status`.
   */
  getAboutInfo(): Promise<AboutInfo>

  // Terminals
  /**
   * Live and recently-exited terminals for a project, each carrying its
   * buffered output so a (re)mounted Terminals tab can replay it.
   */
  listTerminals(projectId: string): Promise<TerminalSnapshot[]>
  /**
   * One terminal with its buffer as of now, or null once it has been closed.
   * A pane mounting for a shell that was already running replays this rather
   * than a snapshot captured when the tab first loaded (see ADR 0002).
   */
  getTerminal(terminalId: string): Promise<TerminalSnapshot | null>
  /** Spawn a new shell in the project's directory, sized to the given viewport. */
  createTerminal(projectId: string, cols: number, rows: number): Promise<TerminalSnapshot>
  /** Send keyboard input (or pasted text) to a terminal's shell. */
  writeToTerminal(terminalId: string, data: string): Promise<void>
  /** Notify the shell of a viewport resize. */
  resizeTerminal(terminalId: string, cols: number, rows: number): Promise<void>
  /** Kill the shell (if still alive) and forget the terminal. */
  closeTerminal(terminalId: string): Promise<void>

  // Skills
  /**
   * Claude Code skills that apply to the project, grouped by scope tier
   * (personal, then project). Read fresh from disk on every call; the UI
   * re-fetches on demand rather than watching for filesystem changes.
   */
  listProjectSkills(projectId: string): Promise<ProjectSkills>

  // Dependencies
  /**
   * The project's package dependency graph, built from its root package.json
   * and the manifests of packages installed under node_modules. Read fresh
   * from disk on every call; the UI re-fetches on demand. Never rejects for an
   * absent or malformed package.json: those come back in-band via
   * DependencyGraph.hasManifest / manifestError.
   */
  getDependencyGraph(projectId: string): Promise<DependencyGraph>
}

/** Push events flowing from services to the UI. */
export interface TrackerEvents {
  'project-status-changed': ProjectStatusSummary
  'projects-changed': Project[]
  'diff-changed': { projectId: string }
  'session-updated': SessionSummary
  'transcript-appended': { projectId: string; sessionId: string; items: TranscriptItem[] }
  'pipeline-updated': { projectId: string; summary: PipelineStatusSummary; runs: PipelineRun[] }
  'rate-limit-changed': RateLimitState
  'tasks-changed': { projectId: string; tasks: TaskDefinition[] }
  'run-updated': RunRecord
  'inbox-changed': InboxItem[]
  /** A chunk of output the shell wrote; appended to the terminal's live buffer. */
  /**
   * `endOffset` is the terminal's total emitted-character count including this
   * chunk, so a pane that replayed a snapshot can drop chunks the snapshot
   * already covered (its bufferEndOffset).
   */
  'terminal-data': { terminalId: string; chunk: string; endOffset: number }
  /** The shell process exited (typed `exit`, crashed, or was killed externally). */
  'terminal-exit': { terminalId: string; exitCode: number }
  /** Emitted when the user clicks a desktop notification; the UI should navigate. */
  navigate: {
    projectId: string
    view: 'dashboard' | 'diffs' | 'sessions' | 'pipelines' | 'release' | 'analytics' | 'tasks'
  }
}

export type TrackerEventName = keyof TrackerEvents

export type TrackerMethodName = keyof TrackerApi

/** Shape exposed on window.tracker by the preload bridge. */
export interface TrackerBridge {
  invoke<M extends TrackerMethodName>(
    method: M,
    ...args: Parameters<TrackerApi[M]>
  ): ReturnType<TrackerApi[M]>
  on<E extends TrackerEventName>(event: E, listener: (payload: TrackerEvents[E]) => void): () => void
}

export const INVOKE_CHANNEL = 'tracker:invoke'
export const EVENT_CHANNEL = 'tracker:event'

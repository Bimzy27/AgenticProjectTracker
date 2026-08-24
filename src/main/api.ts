import type {
  AddProjectInput,
  AnalyticsWidgetInput,
  PipelineKind,
  ProjectPatch,
  SessionCurationPatch,
  SessionPermissionMode,
  TaskInput,
  TaskPatch,
  ThemePreference
} from '@shared/domain'
import type { TrackerApi } from '@shared/ipc'
import type { ActiveTasksService } from './services/ActiveTasksService'
import type { AnalyticsService } from './services/AnalyticsService'
import type { DependencyService } from './services/DependencyService'
import type { EditorService } from './services/EditorService'
import type { GithubClient } from './services/GithubClient'
import type { GithubIssuesService } from './services/GithubIssuesService'
import type { GitService } from './services/GitService'
import type { InboxService } from './services/InboxService'
import type { PipelineService } from './services/PipelineService'
import type { ProjectService } from './services/ProjectService'
import type { ProjectStore } from './services/ProjectStore'
import type { ReleaseService } from './services/ReleaseService'
import type { RunOrchestrator } from './services/RunOrchestrator'
import type { SessionService } from './services/SessionService'
import type { SettingsStore } from './services/SettingsStore'
import type { SkillsService } from './services/SkillsService'
import type { TaskService } from './services/TaskService'
import type { TerminalService } from './services/TerminalService'
import type { TokenStore } from './services/TokenStore'
import type { UsageService } from './services/UsageService'
import type { VercelTokenStore } from './services/VercelTokenStore'

export interface ApiDeps {
  store: ProjectStore
  projects: ProjectService
  git: GitService
  sessions: SessionService
  tasks: TaskService
  orchestrator: RunOrchestrator
  release: ReleaseService
  inbox: InboxService
  activeTasks: ActiveTasksService
  pipelines: PipelineService
  analytics: AnalyticsService
  github: GithubClient
  githubIssues: GithubIssuesService
  tokens: TokenStore
  vercelTokens: VercelTokenStore
  editor: EditorService
  usage: UsageService
  settings: SettingsStore
  terminals: TerminalService
  skills: SkillsService
  dependencies: DependencyService
  /**
   * Applies a theme preference to the running app, injected by the
   * composition root (sets Electron's nativeTheme.themeSource, which flips
   * prefers-color-scheme in the renderer and restyles the native chrome).
   */
  applyTheme: (pref: ThemePreference) => void
  /** App version string, injected by the composition root (app.getVersion()). */
  appVersion: string
  /** Desktop directory picker, injected by the composition root. */
  pickDirectory: () => Promise<string | null>
  /** Called after any registry mutation so watchers and pollers resync. */
  onProjectsChanged: () => void
}

export function createTrackerApi(deps: ApiDeps): TrackerApi {
  return {
    // Projects
    listProjects: async () => deps.store.list(),
    addProject: async (input: AddProjectInput) => {
      const project = await deps.projects.add(input)
      deps.onProjectsChanged()
      return project
    },
    updateProject: async (id: string, patch: ProjectPatch) => {
      const project = await deps.projects.update(id, patch)
      deps.onProjectsChanged()
      // Toggling looping mode changes scheduling inputs: reschedule so turning
      // it on unblocks parked reviews and picks up the backlog immediately,
      // and release permission prompts already parked on delegated runs.
      if (patch.looping !== undefined) {
        if (project.looping) deps.sessions.approvePendingRunPermissions(id)
        deps.orchestrator.reschedule()
      }
      return project
    },
    removeProject: async (id: string) => {
      deps.projects.remove(id)
      deps.analytics.removeProject(id)
      deps.terminals.closeAllForProject(id)
      deps.onProjectsChanged()
    },
    getProjectStatus: async (id: string) => deps.projects.getStatus(id),
    pickProjectDirectory: async () => deps.pickDirectory(),
    inspectDirectory: async (path: string) => deps.projects.inspectDirectory(path),
    openProjectInEditor: async (projectId: string) => {
      const project = deps.store.getOrThrow(projectId)
      // Open from the repository root even when the tracked path is a subdirectory.
      return deps.editor.openProject(await deps.git.repoRoot(project.path))
    },

    // Git diffs
    getWorkingTreeDiff: async (projectId: string) => {
      const project = deps.store.getOrThrow(projectId)
      return { projectId, files: await deps.git.workingTreeDiff(project.path) }
    },
    getRefDiff: async (projectId: string, base: string, head: string) => {
      const project = deps.store.getOrThrow(projectId)
      return { projectId, base, head, files: await deps.git.refDiff(project.path, base, head) }
    },
    listRefs: async (projectId: string) => {
      const project = deps.store.getOrThrow(projectId)
      return deps.git.listRefs(project.path)
    },

    // Agent sessions
    listSessions: async (projectId: string) => deps.sessions.listSessions(projectId),
    getTranscript: async (projectId: string, sessionId: string) =>
      deps.sessions.getTranscript(projectId, sessionId),
    startSession: async (projectId: string, prompt: string, mode: SessionPermissionMode) =>
      deps.sessions.startSession(projectId, prompt, mode),
    respondToSession: async (projectId: string, sessionId: string, message: string) =>
      deps.sessions.respondToSession(projectId, sessionId, message),
    setSessionMode: async (projectId: string, sessionId: string, mode: SessionPermissionMode) =>
      deps.sessions.setSessionMode(projectId, sessionId, mode),
    respondToPermission: async (projectId: string, sessionId: string, allow: boolean) =>
      deps.sessions.respondToPermission(projectId, sessionId, allow),
    interruptSession: async (projectId: string, sessionId: string) =>
      deps.sessions.interruptSession(projectId, sessionId),
    curateSession: async (projectId: string, sessionId: string, patch: SessionCurationPatch) =>
      deps.sessions.curateSession(projectId, sessionId, patch),

    // Task backlog
    listTasks: async (projectId: string) => deps.tasks.listTasks(projectId),
    createTask: async (projectId: string, input: TaskInput) => deps.tasks.create(projectId, input),
    updateTask: async (_projectId: string, taskId: string, patch: TaskPatch) => {
      const task = deps.tasks.update(taskId, patch)
      // Toggling loop participation changes scheduling inputs: reschedule so a
      // draft toggled back into the loop is picked up immediately when its
      // looping project is idle, instead of waiting for the next run event.
      if (patch.loopEnabled !== undefined) deps.orchestrator.reschedule()
      return task
    },
    deleteTask: async (_projectId: string, taskId: string) => deps.tasks.delete(taskId),
    reorderTask: async (projectId: string, taskId: string, beforeTaskId: string | null) => {
      deps.tasks.reorder(taskId, beforeTaskId)
      return deps.tasks.listTasks(projectId)
    },
    archiveTask: async (_projectId: string, taskId: string) => deps.tasks.archive(taskId),
    reviveTask: async (_projectId: string, taskId: string) => deps.tasks.revive(taskId),

    // Agent run loop
    delegateTask: async (_projectId: string, taskId: string) => deps.orchestrator.delegate(taskId),
    getTaskRun: async (_projectId: string, taskId: string) => deps.orchestrator.latestRun(taskId),
    answerRun: async (_projectId: string, taskId: string, answer: string, model?: string | null) =>
      deps.orchestrator.answer(taskId, answer, model),
    stopRun: async (_projectId: string, taskId: string) => deps.orchestrator.stop(taskId),
    resumeRun: async (_projectId: string, taskId: string, model?: string | null) =>
      deps.orchestrator.resume(taskId, model),
    acceptTask: async (_projectId: string, taskId: string) => deps.orchestrator.accept(taskId),
    sendBackTask: async (_projectId: string, taskId: string, feedback: string) =>
      deps.orchestrator.sendBack(taskId, feedback),
    pauseTask: async (_projectId: string, taskId: string) => deps.orchestrator.pause(taskId),
    requeueTask: async (_projectId: string, taskId: string) => deps.orchestrator.requeue(taskId),

    // GitHub issues
    listGithubIssues: async (projectId: string) => deps.githubIssues.list(deps.store.getOrThrow(projectId)),
    importGithubIssue: async (projectId: string, issueNumber: number) =>
      deps.githubIssues.import(deps.store.getOrThrow(projectId), issueNumber),

    // Release publishing
    getReleasePreview: async (projectId: string) => deps.release.getPreview(deps.store.getOrThrow(projectId)),
    publishRelease: async (projectId: string) => {
      const task = await deps.release.createPublishTask(deps.store.getOrThrow(projectId))
      return deps.orchestrator.delegate(task.id)
    },

    // Attention inbox
    listInbox: async () => deps.inbox.list(),

    // Active tasks overview
    listActiveTasks: async () => deps.activeTasks.list(),

    // Pipelines
    getPipelineRuns: async (projectId: string) => deps.pipelines.getRuns(projectId),
    getPipelineLogs: async (projectId: string, pipeline: PipelineKind, runId: string) =>
      deps.pipelines.fetchLogs(projectId, pipeline, runId),
    getRateLimit: async () => deps.github.getRateLimit(),

    // Analytics widgets
    listWidgetKinds: async () => deps.analytics.listKinds(),
    getAnalyticsWidgets: async (projectId: string) =>
      deps.analytics.getWidgets(deps.store.getOrThrow(projectId)),
    setAnalyticsWidgets: async (projectId: string, widgets: AnalyticsWidgetInput[]) =>
      deps.analytics.setWidgets(deps.store.getOrThrow(projectId), widgets),
    getWidgetData: async (projectId: string, widgetId: string) =>
      deps.analytics.getWidgetData(deps.store.getOrThrow(projectId), widgetId),

    // Settings / GitHub auth
    getGithubAuthState: async () => deps.tokens.getAuthState(),
    setGithubToken: async (token: string) => deps.tokens.setToken(token),
    clearGithubToken: async () => deps.tokens.clearToken(),
    importGhCliToken: async () => deps.tokens.importFromGhCli(),

    // Settings / Vercel auth
    getVercelAuthState: async () => deps.vercelTokens.getAuthState(),
    setVercelToken: async (token: string) => deps.vercelTokens.setToken(token),
    clearVercelToken: async () => deps.vercelTokens.clearToken(),

    // Settings / appearance
    getThemePreference: async () => deps.settings.getTheme(),
    setThemePreference: async (pref: ThemePreference) => {
      deps.settings.setTheme(pref) // validates and persists before applying
      deps.applyTheme(pref)
    },

    // About
    getAboutInfo: async () => ({ appVersion: deps.appVersion, usage: await deps.usage.getUsage() }),

    // Terminals
    listTerminals: async (projectId: string) => deps.terminals.list(projectId),
    getTerminal: async (terminalId: string) => deps.terminals.get(terminalId),
    createTerminal: async (projectId: string, cols: number, rows: number) => {
      const project = deps.store.getOrThrow(projectId)
      return deps.terminals.create(projectId, project.path, cols, rows)
    },
    writeToTerminal: async (terminalId: string, data: string) => deps.terminals.write(terminalId, data),
    resizeTerminal: async (terminalId: string, cols: number, rows: number) =>
      deps.terminals.resize(terminalId, cols, rows),
    closeTerminal: async (terminalId: string) => deps.terminals.close(terminalId),

    // Skills
    listProjectSkills: async (projectId: string) => deps.skills.list(deps.store.getOrThrow(projectId).path),

    // Dependencies
    getDependencyGraph: async (projectId: string) =>
      deps.dependencies.analyze(deps.store.getOrThrow(projectId).path, projectId)
  }
}

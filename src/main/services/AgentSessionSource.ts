import type { SessionAgentKind, TranscriptItem } from '@shared/domain'

export interface StoredSessionFile {
  sessionId: string
  filePath: string
  modifiedAt: Date
}

export interface StoredSession {
  sessionId: string
  items: TranscriptItem[]
  /** From the CLI's own summary/title record, when the format provides one. */
  summary: string | null
  firstTimestamp: string | null
  lastTimestamp: string | null
  messageCount: number
  /** Records that failed to parse or that this source could not recognize, and were skipped. */
  skippedRecords: number
}

/**
 * A pluggable, read-only source of agent sessions discovered from a local
 * CLI's on-disk storage (Claude, Codex, Grok, or a future CLI). SessionService
 * merges every registered source's discovered sessions into one list, so a
 * new CLI plugs in by implementing this interface without further changes to
 * SessionService, the IPC contract, or the Sessions tab (mirrors the
 * PipelineProvider pattern used for pipeline sources).
 *
 * Every CLI's on-disk format is undocumented or only partially documented, so
 * implementations must parse tolerantly: a record or session that cannot be
 * understood is skipped (and counted via `skippedRecords`), never thrown -
 * see the `session-parsing-stays-in-storage` POLICE rule.
 */
export interface AgentSessionSource {
  readonly kind: SessionAgentKind
  /** Sessions belonging to the given project's working directory, newest first. */
  listSessionFiles(projectPath: string): StoredSessionFile[]
  readSession(filePath: string): StoredSession
}

import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs'
import { homedir } from 'node:os'
import { join } from 'node:path'
import type { TranscriptItem } from '@shared/domain'
import type { AgentSessionSource, StoredSession, StoredSessionFile } from './AgentSessionSource'

/** Session directories scanned per listing pass, to bound a large local history. */
const MAX_SESSIONS_SCANNED = 500

/** How deep under the sessions root a session directory can be nested. */
const MAX_SCAN_DEPTH = 4

const SESSION_LOG_FILENAMES = ['chat_history.jsonl', 'updates.jsonl']

/**
 * Adapter over Grok Build CLI's (xAI) local session storage
 * (`~/.grok/sessions/`, one directory per session, documented as "organized
 * by working directory").
 *
 * Only the storage location, the per-session filenames (`summary.json`,
 * `chat_history.jsonl`, `updates.jsonl`), and the CLI's own `grok sessions` /
 * `grok export` commands are publicly documented; the JSONL record shape
 * inside those files is not. This adapter was written against that public
 * documentation only (no local Grok Build installation was available to
 * verify against), so it recognizes only unambiguous chat-message shapes
 * (a `role` plus text content) and skips everything else - it may need
 * hardening once run against real session data.
 *
 * Because the directory-naming scheme for "organized by working directory"
 * isn't documented either, listing does not trust directory names: it walks
 * every session directory and matches on the `cwd`-like field inside its
 * `summary.json`, the same way CodexSessionStorage matches on rollout
 * `session_meta.cwd` rather than a directory encoding.
 */
export class GrokSessionStorage implements AgentSessionSource {
  readonly kind = 'grok' as const

  constructor(private readonly grokHome: string = join(homedir(), '.grok')) {}

  private sessionsRoot(): string {
    return join(this.grokHome, 'sessions')
  }

  listSessionFiles(projectPath: string): StoredSessionFile[] {
    const root = this.sessionsRoot()
    if (!existsSync(root)) return []
    const target = normalizePath(projectPath)
    const files: StoredSessionFile[] = []
    let scanned = 0

    for (const sessionDir of walkSessionDirs(root, MAX_SCAN_DEPTH)) {
      if (scanned >= MAX_SESSIONS_SCANNED) break
      scanned++
      const cwd = readSessionCwd(sessionDir)
      if (!cwd || normalizePath(cwd) !== target) continue
      const logPath = findSessionLog(sessionDir)
      if (!logPath) continue
      try {
        const stat = statSync(logPath)
        files.push({
          sessionId: sessionDir.split(/[/\\]/).pop() ?? sessionDir,
          filePath: logPath,
          modifiedAt: stat.mtime
        })
      } catch {
        // directory disappeared between discovery and stat; skip
      }
    }
    return files.sort((a, b) => b.modifiedAt.getTime() - a.modifiedAt.getTime())
  }

  readSession(filePath: string): StoredSession {
    const sessionId = filePath.replace(/\\/g, '/').split('/').slice(-2, -1)[0] ?? filePath
    const items: TranscriptItem[] = []
    let firstTimestamp: string | null = null
    let lastTimestamp: string | null = null
    let skippedRecords = 0

    let raw: string
    try {
      raw = readFileSync(filePath, 'utf8')
    } catch {
      const summary = null
      return { sessionId, items, summary, firstTimestamp, lastTimestamp, messageCount: 0, skippedRecords: 1 }
    }

    for (const line of raw.split('\n')) {
      if (!line.trim()) continue
      let record: Record<string, unknown>
      try {
        record = JSON.parse(line) as Record<string, unknown>
      } catch {
        skippedRecords++
        continue
      }
      try {
        const at = firstString(record, ['timestamp', 'at', 'createdAt'])
        if (at) {
          if (!firstTimestamp) firstTimestamp = at
          lastTimestamp = at
        }
        const item = messageToTranscriptItem(record)
        if (item) items.push(item)
      } catch {
        skippedRecords++
      }
    }

    const messageCount = items.filter((i) => i.kind === 'user' || i.kind === 'assistant').length
    const firstUser = items.find((i) => i.kind === 'user')
    const summary = firstUser && firstUser.kind === 'user' ? firstUser.text : null
    return { sessionId, items, summary, firstTimestamp, lastTimestamp, messageCount, skippedRecords }
  }
}

/** Yields every directory under `root` that contains a recognized session log file. */
function* walkSessionDirs(dir: string, depthRemaining: number): Generator<string> {
  if (depthRemaining <= 0) return
  let entries: string[]
  try {
    entries = readdirSync(dir, { withFileTypes: true })
      .filter((e) => e.isDirectory())
      .map((e) => e.name)
  } catch {
    return
  }
  for (const name of entries) {
    const path = join(dir, name)
    if (findSessionLog(path)) yield path
    yield* walkSessionDirs(path, depthRemaining - 1)
  }
}

function findSessionLog(sessionDir: string): string | null {
  for (const name of SESSION_LOG_FILENAMES) {
    const candidate = join(sessionDir, name)
    if (existsSync(candidate)) return candidate
  }
  return null
}

/** Reads the working directory a session belongs to from its summary.json, when present. */
function readSessionCwd(sessionDir: string): string | null {
  const summaryPath = join(sessionDir, 'summary.json')
  try {
    const parsed = JSON.parse(readFileSync(summaryPath, 'utf8')) as Record<string, unknown>
    return firstString(parsed, ['cwd', 'workingDirectory', 'directory', 'projectPath', 'path'])
  } catch {
    return null
  }
}

function firstString(record: Record<string, unknown>, keys: string[]): string | null {
  for (const key of keys) {
    const value = record[key]
    if (typeof value === 'string' && value.trim()) return value
  }
  return null
}

/**
 * Recognizes only an unambiguous chat-message shape: a `role` field of user
 * or assistant, paired with string content or a content array whose parts
 * carry a `text` string. Everything else (tool calls, todo/plan updates,
 * unrecognized event kinds) is left to a future revision once the real
 * format is confirmed, rather than guessed at.
 */
function messageToTranscriptItem(record: Record<string, unknown>): TranscriptItem | null {
  const role = record.role
  if (role !== 'user' && role !== 'assistant') return null
  const at = firstString(record, ['timestamp', 'at', 'createdAt'])
  const content = record.content ?? record.text ?? record.message
  const text = typeof content === 'string' ? content : joinContentText(content)
  if (!text.trim()) return null
  return role === 'user' ? { kind: 'user', text, at } : { kind: 'assistant', text, at }
}

function joinContentText(content: unknown): string {
  if (!Array.isArray(content)) return ''
  return content
    .map((part) =>
      typeof part === 'object' && part !== null && typeof (part as Record<string, unknown>).text === 'string'
        ? String((part as Record<string, unknown>).text)
        : ''
    )
    .filter(Boolean)
    .join('\n')
}

function normalizePath(path: string): string {
  return path.replace(/\\/g, '/').replace(/\/+$/, '').toLowerCase()
}

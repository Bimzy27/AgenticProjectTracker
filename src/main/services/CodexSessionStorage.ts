import { closeSync, openSync, readdirSync, readFileSync, readSync, statSync } from 'node:fs'
import { homedir } from 'node:os'
import { join } from 'node:path'
import type { TranscriptItem } from '@shared/domain'
import type { AgentSessionSource, StoredSession, StoredSessionFile } from './AgentSessionSource'

/**
 * Bytes read from the start of a rollout file to find its `session_meta`
 * line during listing. session_meta can carry a large embedded
 * `base_instructions` payload, so this is generous, but listing must never
 * read an entire rollout file (some grow into the hundreds of MB).
 */
const META_PEEK_BYTES = 512 * 1024

/** Newest rollout files scanned per listing pass, across all date folders. */
const MAX_FILES_SCANNED = 500

interface SessionMeta {
  sessionId: string | null
  cwd: string | null
}

/**
 * Adapter over OpenAI Codex CLI's local session storage
 * (`~/.codex/sessions/YYYY/MM/DD/rollout-<timestamp>-<uuid>.jsonl`).
 *
 * Unlike Claude's storage, rollout files are not grouped by project: every
 * session on the machine lands in the same date-based tree, and the file's
 * `session_meta` record carries the working directory it belongs to. Listing
 * therefore peeks each file's `session_meta` line and matches it against the
 * requested project path, newest date folders first.
 *
 * The format is undocumented (reverse-engineered from real rollout files),
 * so parsing is deliberately tolerant: any record or item shape that cannot
 * be understood is counted and skipped, never thrown - see the
 * `session-parsing-stays-in-storage` POLICE rule.
 */
export class CodexSessionStorage implements AgentSessionSource {
  readonly kind = 'codex' as const

  constructor(private readonly codexHome: string = join(homedir(), '.codex')) {}

  private sessionsRoot(): string {
    return join(this.codexHome, 'sessions')
  }

  listSessionFiles(projectPath: string): StoredSessionFile[] {
    const target = normalizePath(projectPath)
    const files: StoredSessionFile[] = []
    let scanned = 0

    for (const filePath of this.rolloutFilesNewestFirst()) {
      if (scanned >= MAX_FILES_SCANNED) break
      scanned++
      const meta = this.peekMeta(filePath)
      if (!meta || !meta.cwd || normalizePath(meta.cwd) !== target) continue
      try {
        const stat = statSync(filePath)
        files.push({
          sessionId: meta.sessionId ?? sessionIdFromFilename(filePath),
          filePath,
          modifiedAt: stat.mtime
        })
      } catch {
        // file disappeared between discovery and stat; skip
      }
    }
    return files.sort((a, b) => b.modifiedAt.getTime() - a.modifiedAt.getTime())
  }

  readSession(filePath: string): StoredSession {
    const sessionId = sessionIdFromFilename(filePath)
    const items: TranscriptItem[] = []
    let summary: string | null = null
    let firstTimestamp: string | null = null
    let lastTimestamp: string | null = null
    let skippedRecords = 0

    let raw: string
    try {
      raw = readFileSync(filePath, 'utf8')
    } catch {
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
        const at = typeof record.timestamp === 'string' ? record.timestamp : null
        if (at) {
          if (!firstTimestamp) firstTimestamp = at
          lastTimestamp = at
        }
        const payload = record.payload as Record<string, unknown> | undefined
        if (record.type !== 'event_msg' || !payload || payload.type !== 'item_completed') continue
        const item = payload.item as Record<string, unknown> | undefined
        if (!item) continue
        const transcriptItem = itemToTranscriptItem(item, at)
        if (!transcriptItem) continue
        items.push(transcriptItem)
        if (!summary && transcriptItem.kind === 'user') summary = transcriptItem.text
      } catch {
        skippedRecords++
      }
    }

    const messageCount = items.filter((i) => i.kind === 'user' || i.kind === 'assistant').length
    return { sessionId, items, summary, firstTimestamp, lastTimestamp, messageCount, skippedRecords }
  }

  /** Rollout files under the date-based sessions tree, most recent date folder first. */
  private *rolloutFilesNewestFirst(): Generator<string> {
    const root = this.sessionsRoot()
    for (const year of listDirsDesc(root)) {
      for (const month of listDirsDesc(join(root, year))) {
        for (const day of listDirsDesc(join(root, year, month))) {
          const dayDir = join(root, year, month, day)
          let entries: string[]
          try {
            entries = readdirSync(dayDir)
          } catch {
            continue
          }
          for (const entry of entries
            .filter((e) => e.endsWith('.jsonl'))
            .sort()
            .reverse()) {
            yield join(dayDir, entry)
          }
        }
      }
    }
  }

  /** Reads just enough of a rollout file's first line to parse its session_meta record. */
  private peekMeta(filePath: string): SessionMeta | null {
    let fd: number
    try {
      fd = openSync(filePath, 'r')
    } catch {
      return null
    }
    try {
      const buffer = Buffer.alloc(META_PEEK_BYTES)
      const bytesRead = readSync(fd, buffer, 0, META_PEEK_BYTES, 0)
      const chunk = buffer.toString('utf8', 0, bytesRead)
      const newlineIndex = chunk.indexOf('\n')
      const firstLine = newlineIndex === -1 ? chunk : chunk.slice(0, newlineIndex)
      const record = JSON.parse(firstLine) as Record<string, unknown>
      if (record.type !== 'session_meta') return null
      const payload = record.payload as Record<string, unknown> | undefined
      if (!payload) return null
      const sessionId =
        typeof payload.session_id === 'string'
          ? payload.session_id
          : typeof payload.id === 'string'
            ? payload.id
            : null
      const cwd = typeof payload.cwd === 'string' ? payload.cwd : null
      return { sessionId, cwd }
    } catch {
      return null
    } finally {
      closeSync(fd)
    }
  }
}

/** Newest-first directory entry names (used for the YYYY/MM/DD tree), non-numeric entries ignored. */
function listDirsDesc(dir: string): string[] {
  let entries: string[]
  try {
    entries = readdirSync(dir, { withFileTypes: true })
      .filter((e) => e.isDirectory())
      .map((e) => e.name)
  } catch {
    return []
  }
  return entries
    .filter((e) => /^\d+$/.test(e))
    .sort()
    .reverse()
}

/** Rollout filenames end in `-<uuid>.jsonl`; used when session_meta itself could not be read. */
function sessionIdFromFilename(filePath: string): string {
  const base = filePath.replace(/\\/g, '/').split('/').pop() ?? filePath
  const withoutExt = base.replace(/\.jsonl$/, '')
  const match = withoutExt.match(/([0-9a-fA-F]{8}-[0-9a-fA-F-]{27,})$/)
  return match ? match[1] : withoutExt
}

function normalizePath(path: string): string {
  return path.replace(/\\/g, '/').replace(/\/+$/, '').toLowerCase()
}

/**
 * Converts one `item_completed` event's item into a transcript entry.
 * Recognizes the item shapes seen in current Codex CLI rollouts (UserMessage,
 * AgentMessage, CommandExecution, Extension); Reasoning items and anything
 * else unrecognized are skipped rather than guessed at.
 */
function itemToTranscriptItem(item: Record<string, unknown>, at: string | null): TranscriptItem | null {
  const type = item.type
  if (type === 'UserMessage') {
    const text = joinContentText(item.content)
    return text ? { kind: 'user', text, at } : null
  }
  if (type === 'AgentMessage') {
    const text = joinContentText(item.content)
    return text ? { kind: 'assistant', text, at } : null
  }
  if (type === 'CommandExecution') {
    const command = Array.isArray(item.command) ? (item.command as unknown[]).map(String) : []
    return {
      kind: 'tool',
      name: 'exec',
      input: command.join(' '),
      output: typeof item.stdout === 'string' ? item.stdout : null,
      at
    }
  }
  if (type === 'Extension') {
    const name = typeof item.kind === 'string' ? item.kind : 'extension'
    const input = typeof item.query === 'string' ? item.query : safeStringify(item.action)
    return { kind: 'tool', name, input, output: summarizeExtensionResults(item.results), at }
  }
  return null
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
    .trim()
}

function summarizeExtensionResults(results: unknown): string | null {
  if (!Array.isArray(results)) return null
  const lines = results
    .map((r) => {
      if (typeof r !== 'object' || r === null) return ''
      const rec = r as Record<string, unknown>
      const title = typeof rec.title === 'string' ? rec.title : null
      const snippet = typeof rec.snippet === 'string' ? rec.snippet : null
      return [title, snippet].filter(Boolean).join(' - ')
    })
    .filter(Boolean)
  return lines.length > 0 ? lines.join('\n') : null
}

function safeStringify(value: unknown): string {
  if (value === undefined || value === null) return ''
  try {
    return typeof value === 'string' ? value : JSON.stringify(value)
  } catch {
    return String(value)
  }
}

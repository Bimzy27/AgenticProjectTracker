import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { CodexSessionStorage } from '../src/main/services/CodexSessionStorage'

const PROJECT_PATH = 'C:\\repos\\demo'

function metaLine(cwd: string, sessionId: string): string {
  return JSON.stringify({
    timestamp: '2026-09-01T10:00:00.000Z',
    type: 'session_meta',
    payload: { id: sessionId, session_id: sessionId, cwd, originator: 'codex-tui', cli_version: '0.153.4' }
  })
}

const RECORDS = [
  metaLine(PROJECT_PATH, 'sess-1'),
  JSON.stringify({
    timestamp: '2026-09-01T10:00:01.000Z',
    type: 'event_msg',
    payload: {
      type: 'item_completed',
      item: { type: 'UserMessage', id: 'u1', content: [{ type: 'text', text: 'Fix the login bug' }] }
    }
  }),
  JSON.stringify({
    timestamp: '2026-09-01T10:00:02.000Z',
    type: 'event_msg',
    payload: {
      type: 'item_completed',
      item: { type: 'AgentMessage', id: 'a1', content: [{ type: 'Text', text: 'Looking into it.' }] }
    }
  }),
  JSON.stringify({
    timestamp: '2026-09-01T10:00:03.000Z',
    type: 'event_msg',
    payload: {
      type: 'item_completed',
      item: {
        type: 'CommandExecution',
        id: 'exec-1',
        command: ['pwsh.exe', '-Command', 'Get-Content auth.ts'],
        status: 'completed',
        stdout: 'file contents here'
      }
    }
  }),
  JSON.stringify({
    timestamp: '2026-09-01T10:00:04.000Z',
    type: 'event_msg',
    payload: {
      type: 'item_completed',
      item: { type: 'Reasoning', id: 'r1', summary_text: [], raw_content: [] }
    }
  }),
  'this line is not JSON {{{',
  JSON.stringify({
    timestamp: '2026-09-01T10:00:05.000Z',
    type: 'event_msg',
    payload: { type: 'task_complete' }
  })
].join('\n')

describe('CodexSessionStorage', () => {
  let home: string
  let storage: CodexSessionStorage
  let dayDir: string

  beforeEach(() => {
    home = mkdtempSync(join(tmpdir(), 'apt-codex-'))
    storage = new CodexSessionStorage(home)
    dayDir = join(home, 'sessions', '2026', '09', '01')
    mkdirSync(dayDir, { recursive: true })
  })

  afterEach(() => {
    rmSync(home, { recursive: true, force: true })
  })

  it('finds rollout files whose session_meta cwd matches the project, ignoring others', () => {
    writeFileSync(join(dayDir, 'rollout-2026-09-01T10-00-00-sess-1.jsonl'), RECORDS)
    writeFileSync(
      join(dayDir, 'rollout-2026-09-01T11-00-00-sess-2.jsonl'),
      metaLine('C:\\repos\\other-project', 'sess-2')
    )

    const files = storage.listSessionFiles(PROJECT_PATH)
    expect(files).toHaveLength(1)
    expect(files[0].sessionId).toBe('sess-1')
  })

  it('matches cwd case-insensitively and regardless of slash direction', () => {
    writeFileSync(join(dayDir, 'rollout-2026-09-01T10-00-00-sess-1.jsonl'), RECORDS)
    const files = storage.listSessionFiles('c:/repos/DEMO')
    expect(files).toHaveLength(1)
  })

  it('returns empty for a project with no matching rollout files', () => {
    expect(storage.listSessionFiles(PROJECT_PATH)).toEqual([])
  })

  it('parses UserMessage/AgentMessage/CommandExecution items and skips Reasoning and malformed lines', () => {
    const filePath = join(dayDir, 'rollout-2026-09-01T10-00-00-sess-1.jsonl')
    writeFileSync(filePath, RECORDS)

    const session = storage.readSession(filePath)
    expect(session.summary).toBe('Fix the login bug')
    expect(session.messageCount).toBe(2)

    const kinds = session.items.map((i) => i.kind)
    expect(kinds).toEqual(['user', 'assistant', 'tool'])
    expect(session.items[2]).toMatchObject({
      kind: 'tool',
      name: 'exec',
      input: 'pwsh.exe -Command Get-Content auth.ts',
      output: 'file contents here'
    })
    expect(session.skippedRecords).toBe(1)
  })

  it('returns an errored-but-safe result for unreadable files', () => {
    const session = storage.readSession(join(home, 'does-not-exist.jsonl'))
    expect(session.items).toEqual([])
    expect(session.skippedRecords).toBe(1)
  })
})

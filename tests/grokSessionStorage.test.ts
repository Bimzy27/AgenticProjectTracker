import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { GrokSessionStorage } from '../src/main/services/GrokSessionStorage'

const PROJECT_PATH = 'C:\\repos\\demo'

const CHAT_HISTORY = [
  JSON.stringify({ timestamp: '2026-09-01T10:00:00Z', role: 'user', content: 'Fix the login bug' }),
  JSON.stringify({
    timestamp: '2026-09-01T10:00:05Z',
    role: 'assistant',
    content: [{ type: 'text', text: 'Looking into it.' }]
  }),
  'not json {{{',
  JSON.stringify({ timestamp: '2026-09-01T10:00:06Z', role: 'tool', content: 'irrelevant tool-only record' }),
  JSON.stringify({ timestamp: '2026-09-01T10:00:07Z', role: 'user', content: '   ' })
].join('\n')

describe('GrokSessionStorage', () => {
  let home: string
  let storage: GrokSessionStorage

  beforeEach(() => {
    home = mkdtempSync(join(tmpdir(), 'apt-grok-'))
    storage = new GrokSessionStorage(home)
  })

  afterEach(() => {
    rmSync(home, { recursive: true, force: true })
  })

  function writeSession(dirSegments: string[], cwd: string | null, chatHistory: string | null): string {
    const dir = join(home, 'sessions', ...dirSegments)
    mkdirSync(dir, { recursive: true })
    if (cwd !== null) writeFileSync(join(dir, 'summary.json'), JSON.stringify({ cwd, title: 'demo session' }))
    if (chatHistory !== null) writeFileSync(join(dir, 'chat_history.jsonl'), chatHistory)
    return dir
  }

  it('returns empty when the sessions directory does not exist', () => {
    expect(storage.listSessionFiles(PROJECT_PATH)).toEqual([])
  })

  it('matches sessions by summary.json cwd regardless of directory naming', () => {
    writeSession(['some-encoded-dir', 'sess-1'], PROJECT_PATH, CHAT_HISTORY)
    writeSession(['other-encoded-dir', 'sess-2'], 'C:\\repos\\other-project', CHAT_HISTORY)

    const files = storage.listSessionFiles(PROJECT_PATH)
    expect(files).toHaveLength(1)
    expect(files[0].sessionId).toBe('sess-1')
  })

  it('skips a session directory with no summary.json rather than guessing its project', () => {
    writeSession(['some-encoded-dir', 'sess-1'], null, CHAT_HISTORY)
    expect(storage.listSessionFiles(PROJECT_PATH)).toEqual([])
  })

  it('parses unambiguous user/assistant messages and skips everything else', () => {
    const dir = writeSession(['some-encoded-dir', 'sess-1'], PROJECT_PATH, CHAT_HISTORY)
    const session = storage.readSession(join(dir, 'chat_history.jsonl'))

    expect(session.items.map((i) => i.kind)).toEqual(['user', 'assistant'])
    expect(session.summary).toBe('Fix the login bug')
    expect(session.messageCount).toBe(2)
    expect(session.skippedRecords).toBe(1)
  })

  it('returns an errored-but-safe result for unreadable files', () => {
    const session = storage.readSession(join(home, 'does-not-exist.jsonl'))
    expect(session.items).toEqual([])
    expect(session.skippedRecords).toBe(1)
  })
})

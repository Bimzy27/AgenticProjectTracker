import { execFileSync } from 'node:child_process'
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { _electron as electron, expect, test } from '@playwright/test'
import type { ElectronApplication, Page } from '@playwright/test'

let app: ElectronApplication
let page: Page
let userData: string
let claudeHome: string
let repo: string
let shellScript: string

function git(cwd: string, ...args: string[]): void {
  execFileSync('git', args, { cwd, stdio: 'pipe' })
}

test.beforeAll(async () => {
  userData = mkdtempSync(join(tmpdir(), 'apt-e2e-term-data-'))
  claudeHome = mkdtempSync(join(tmpdir(), 'apt-e2e-term-claude-'))
  repo = mkdtempSync(join(tmpdir(), 'apt-e2e-term-repo-'))

  git(repo, 'init', '-b', 'main')
  git(repo, 'config', 'user.email', 'e2e@example.com')
  git(repo, 'config', 'user.name', 'E2E')
  writeFileSync(join(repo, 'hello.ts'), 'export const greeting = "hello"\n')
  git(repo, 'add', '.')
  git(repo, 'commit', '-m', 'initial')

  // APT_TEST_SHELL seam: a deterministic stand-in for the real default shell.
  // Windows' console host echoes typed input itself (ENABLE_ECHO_INPUT), so
  // this only needs to react per line, not re-echo keystrokes.
  shellScript = join(userData, 'fake-terminal-shell.cjs')
  writeFileSync(
    shellScript,
    [
      "const readline = require('node:readline')",
      'const rl = readline.createInterface({ input: process.stdin, terminal: false })',
      "process.stdout.write('ready\\r\\n')",
      "rl.on('line', (line) => {",
      "  if (line.trim() === 'exit') {",
      "    process.stdout.write('bye\\r\\n')",
      '    process.exit(3)',
      '  }',
      // Emits after a delay so a test can switch away and have this land while
      // no pane is mounted for this shell.
      // Enough numbered lines to fill a pane's scrollback several times over,
      // so a test can scroll up and land well away from the bottom.
      "  if (line.trim() === 'flood') {",
      '    for (let i = 1; i <= 400; i++) process.stdout.write(`line ${i}\\r\\n`)',
      '    return',
      '  }',
      "  if (line.trim() === 'delayed') {",
      "    setTimeout(() => process.stdout.write('delayed output arrived\\r\\n'), 300)",
      '    return',
      '  }',
      '  process.stdout.write(`you said: ${line}\\r\\n`)',
      '})'
    ].join('\n')
  )

  app = await electron.launch({
    args: ['.'],
    env: {
      ...process.env,
      APT_USER_DATA_DIR: userData,
      APT_CLAUDE_HOME: claudeHome,
      APT_TEST_PICK_DIR: repo,
      APT_TEST_SHELL: shellScript
    }
  })
  page = await app.firstWindow()

  await page.getByRole('button', { name: '+ Add project' }).click()
  await page.getByRole('button', { name: 'Choose directory…' }).click()
  await page.getByPlaceholder('Project name').fill('Terminal Demo')
  await page.getByRole('button', { name: 'Add project', exact: true }).click()
  await expect(page.getByRole('heading', { name: 'Terminal Demo' })).toBeVisible()
  await page.locator('.sidebar').getByRole('button', { name: 'Terminal Demo' }).click()
  await page.getByRole('button', { name: 'Terminals' }).click()
})

test.afterAll(async () => {
  await app?.close()
  for (const dir of [userData, claudeHome, repo]) rmSync(dir, { recursive: true, force: true })
})

test('starts empty with no terminals for a fresh project', async () => {
  await expect(page.getByText('No terminals open for this project.')).toBeVisible()
})

test('creating a terminal spawns the seamed shell and shows its output', async () => {
  await page.getByRole('button', { name: '+ New terminal' }).click()
  await expect(page.locator('.terminal-subtab', { hasText: 'Terminal 1' })).toHaveClass(/active/)
  await expect(page.locator('.terminal-pane.active .xterm-rows')).toContainText('ready')
})

test('typing is sent to the shell and its response streams back', async () => {
  await page.locator('.terminal-pane.active .terminal-surface').click()
  await page.keyboard.type('hello')
  await page.keyboard.press('Enter')
  await expect(page.locator('.terminal-pane.active .xterm-rows')).toContainText('you said: hello')
})

test('a second terminal is independent and switching back preserves the first', async () => {
  await page.getByRole('button', { name: '+ New terminal' }).click()
  await expect(page.locator('.terminal-subtab', { hasText: 'Terminal 2' })).toHaveClass(/active/)
  await expect(page.locator('.terminal-pane.active .xterm-rows')).not.toContainText('you said: hello')

  await page.locator('.terminal-subtab', { hasText: 'Terminal 1' }).click()
  await expect(page.locator('.terminal-subtab', { hasText: 'Terminal 1' })).toHaveClass(/active/)
  await expect(page.locator('.terminal-pane.active .xterm-rows')).toContainText('you said: hello')
})

test('terminals survive navigating away from and back to the Terminals tab', async () => {
  await page.getByRole('button', { name: 'Diffs', exact: true }).click()
  await expect(page.getByRole('heading', { name: 'Terminal Demo' })).toBeVisible()
  await page.getByRole('button', { name: 'Terminals' }).click()

  await expect(page.locator('.terminal-subtab', { hasText: 'Terminal 1' })).toBeVisible()
  await expect(page.locator('.terminal-subtab', { hasText: 'Terminal 2' })).toBeVisible()
  await expect(page.locator('.terminal-pane.active .xterm-rows')).toContainText('you said: hello')
})

test('only the active terminal has a mounted pane', async () => {
  // Two shells are alive and listed...
  await expect(page.locator('.terminal-subtab')).toHaveCount(2)
  // ...but only the visible one has a view attached to it, so a background
  // terminal costs no xterm instance of its own.
  await expect(page.locator('.terminal-pane')).toHaveCount(1)
})

test('output produced while a terminal is not on screen is replayed on return', async () => {
  // Only the active terminal has a mounted view, so a background shell's output
  // is buffered in the main process; coming back must show it, not lose it -
  // and must show it exactly once, which is what catches a replay that
  // double-applies chunks already covered by the buffer it replayed.
  // Note: on Windows, ConPTY also repaints on the resize a mounting pane
  // triggers, so this cannot by itself distinguish a stale replayed buffer
  // from a fresh one; TerminalService's unit tests pin that.
  await page.locator('.terminal-subtab', { hasText: 'Terminal 1' }).click()
  await page.locator('.terminal-pane.active .terminal-surface').click()
  await page.keyboard.type('delayed')
  await page.keyboard.press('Enter')

  // Switch away before the shell emits, and stay away until well after it has.
  await page.locator('.terminal-subtab', { hasText: 'Terminal 2' }).click()
  await expect(page.locator('.terminal-pane.active .xterm-rows')).not.toContainText('delayed output arrived')
  await page.waitForTimeout(600)

  await page.locator('.terminal-subtab', { hasText: 'Terminal 1' }).click()
  const rows = page.locator('.terminal-pane.active .xterm-rows')
  await expect(rows).toContainText('delayed output arrived')
  // The earlier scrollback is still there, and the replay did not duplicate it.
  await expect(rows).toContainText('you said: hello')
  expect((await rows.textContent())?.match(/delayed output arrived/g)).toHaveLength(1)
})

test('an exited shell shows an exited banner instead of disappearing', async () => {
  await page.locator('.terminal-subtab', { hasText: 'Terminal 2' }).click()
  await page.locator('.terminal-pane.active .terminal-surface').click()
  await page.keyboard.type('exit')
  await page.keyboard.press('Enter')

  await expect(page.locator('.terminal-pane.active .terminal-exited-banner')).toHaveText('Exited (code 3)')
  await expect(page.locator('.terminal-subtab', { hasText: 'Terminal 2' })).toContainText('●')
})

test('closing a live terminal asks for confirmation; closing an exited one does not', async () => {
  // Terminal 1 is still alive: closing it must be confirmed first.
  const terminal1 = page.locator('.terminal-subtab', { hasText: 'Terminal 1' })
  await terminal1.locator('.terminal-subtab-close').click()
  const modal = page.locator('.modal', { hasText: 'Close Terminal 1?' })
  await expect(modal).toBeVisible()
  await modal.getByRole('button', { name: 'Cancel' }).click()
  await expect(terminal1).toBeVisible()

  await terminal1.locator('.terminal-subtab-close').click()
  await modal.getByRole('button', { name: 'Close anyway' }).click()
  await expect(terminal1).toHaveCount(0)

  // Terminal 2 already exited: closing it is immediate, no confirmation.
  const terminal2 = page.locator('.terminal-subtab', { hasText: 'Terminal 2' })
  await terminal2.locator('.terminal-subtab-close').click()
  await expect(page.locator('.modal')).toHaveCount(0)
  await expect(terminal2).toHaveCount(0)
  await expect(page.getByText('No terminals open for this project.')).toBeVisible()
})

test('scrolled-back position survives switching to another terminal and back', async () => {
  // Switching unmounts the pane holding the scroll position, so returning to a
  // terminal you had scrolled up in must not dump you back at the bottom.
  // Addressed by position, not title: the previous test closed every terminal
  // but titles keep counting up, so these two are simply the only ones left.
  await page.getByRole('button', { name: '+ New terminal' }).click()
  const scrolled = page.locator('.terminal-subtab').first()
  await page.locator('.terminal-pane.active .terminal-surface').click()
  await page.keyboard.type('flood')
  await page.keyboard.press('Enter')

  const rows = page.locator('.terminal-pane.active .xterm-rows')
  await expect(rows).toContainText('line 400')

  await page.locator('.terminal-pane.active .terminal-surface').hover()
  await page.mouse.wheel(0, -3000)
  // Only the visible viewport is in the DOM, so losing the last line proves the
  // view really moved up into the scrollback.
  await expect(rows).not.toContainText('line 400')
  const marker = (await rows.textContent())?.match(/line \d+/)?.[0]
  expect(marker).toBeTruthy()

  await page.getByRole('button', { name: '+ New terminal' }).click()
  await expect(page.locator('.terminal-subtab').nth(1)).toHaveClass(/active/)
  await scrolled.click()

  await expect(rows).toContainText(marker!)
  await expect(rows).not.toContainText('line 400')
})

import { execFileSync } from 'node:child_process'
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { _electron as electron, expect, test } from '@playwright/test'
import type { ElectronApplication, Page } from '@playwright/test'

let app: ElectronApplication
let page: Page
let userData: string
let repo: string

function git(cwd: string, ...args: string[]): void {
  execFileSync('git', args, { cwd, stdio: 'pipe' })
}

/** Install a fixture package under the repo's top-level node_modules. */
function installPackage(repoPath: string, name: string, manifest: Record<string, unknown>): void {
  const dir = join(repoPath, 'node_modules', name)
  mkdirSync(dir, { recursive: true })
  writeFileSync(join(dir, 'package.json'), JSON.stringify({ name, ...manifest }))
}

test.beforeAll(async () => {
  userData = mkdtempSync(join(tmpdir(), 'apt-e2e-deps-data-'))
  repo = mkdtempSync(join(tmpdir(), 'apt-e2e-deps-repo-'))

  git(repo, 'init', '-b', 'main')
  git(repo, 'config', 'user.email', 'e2e@example.com')
  git(repo, 'config', 'user.name', 'E2E')

  writeFileSync(
    join(repo, 'package.json'),
    JSON.stringify({
      name: 'deps-demo',
      version: '2.1.0',
      dependencies: { alpha: '^1.0.0' },
      devDependencies: { betatool: '^3.0.0' },
      optionalDependencies: { ghost: '^9.0.0' }
    })
  )
  git(repo, 'add', '.')
  git(repo, 'commit', '-m', 'initial')

  installPackage(repo, 'alpha', {
    version: '1.4.2',
    description: 'The alpha runtime package',
    dependencies: { gamma: '^1.0.0' }
  })
  installPackage(repo, 'betatool', { version: '3.2.0', description: 'A build tool' })
  installPackage(repo, 'gamma', { version: '1.1.0', description: 'A transitive helper' })
  // `ghost` is declared as optional but deliberately not installed.

  app = await electron.launch({
    args: ['.'],
    env: {
      ...process.env,
      APT_USER_DATA_DIR: userData,
      APT_TEST_PICK_DIR: repo
    }
  })
  page = await app.firstWindow()

  await page.getByRole('button', { name: '+ Add project' }).click()
  await page.getByRole('button', { name: 'Choose directory…' }).click()
  await page.getByPlaceholder('Project name').fill('Deps Demo')
  await page.getByRole('button', { name: 'Add project', exact: true }).click()
  await expect(page.getByRole('heading', { name: 'Deps Demo' })).toBeVisible()
  await page.locator('.sidebar').getByRole('button', { name: 'Deps Demo' }).click()
  await page.getByRole('button', { name: 'Dependencies', exact: true }).click()
})

test.afterAll(async () => {
  await app?.close()
  for (const dir of [userData, repo]) rmSync(dir, { recursive: true, force: true })
})

test('summarizes the root package and its dependency counts', async () => {
  await expect(page.locator('.dep-root-name')).toHaveText('deps-demo')
  await expect(page.locator('.dep-root .badge', { hasText: 'v2.1.0' })).toBeVisible()

  const production = page.locator('.stat-tile', { hasText: 'Production' })
  await expect(production.locator('.stat-value')).toHaveText('1')
  const missing = page.locator('.stat-tile', { hasText: 'Missing' })
  await expect(missing.locator('.stat-value')).toHaveText('1')
})

test('lists direct dependencies with resolved versions and scope badges', async () => {
  const alpha = page.locator('.dep-node', { hasText: 'alpha' }).first()
  await expect(alpha.locator('.dep-name').first()).toHaveText('alpha')
  await expect(alpha.locator('.badge', { hasText: 'v1.4.2' }).first()).toBeVisible()
  await expect(alpha.locator('.badge.dep-scope-production').first()).toBeVisible()
  await expect(alpha).toContainText('The alpha runtime package')
})

test('flags a declared but uninstalled dependency as not installed', async () => {
  const ghost = page.locator('.dep-node', { hasText: 'ghost' }).first()
  await expect(ghost.locator('.dep-missing').first()).toHaveText('not installed')
})

test('expands a package to reveal its transitive dependencies', async () => {
  const alpha = page.locator('.dep-tree > .dep-node', { hasText: 'alpha' })
  await expect(alpha.locator('.dep-node', { hasText: 'gamma' })).toHaveCount(0)
  await alpha.locator('.dep-toggle').first().click()
  const gamma = alpha.locator('.dep-node', { hasText: 'gamma' })
  await expect(gamma).toBeVisible()
  await expect(gamma.locator('.badge', { hasText: 'v1.1.0' }).first()).toBeVisible()
})

test('filters the tree to a single scope', async () => {
  await page.getByRole('button', { name: /^Development/ }).click()
  await expect(page.locator('.dep-tree > .dep-node', { hasText: 'betatool' })).toBeVisible()
  await expect(page.locator('.dep-tree > .dep-node', { hasText: 'alpha' })).toHaveCount(0)
  // Restore the unfiltered view for any later runs.
  await page.getByRole('button', { name: 'All', exact: true }).click()
})

test('filters the tree by a search term', async () => {
  await page.locator('.dep-search').fill('beta')
  await expect(page.locator('.dep-tree > .dep-node', { hasText: 'betatool' })).toBeVisible()
  await expect(page.locator('.dep-tree > .dep-node', { hasText: 'alpha' })).toHaveCount(0)
  await page.locator('.dep-search').fill('')
})

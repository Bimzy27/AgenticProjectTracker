import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { DependencyService } from '../src/main/services/DependencyService'

/** Write the project's root package.json. */
function writeManifest(projectPath: string, manifest: unknown): void {
  writeFileSync(join(projectPath, 'package.json'), JSON.stringify(manifest))
}

/** Install a package under the project's top-level node_modules with the given manifest. */
function installPackage(projectPath: string, name: string, manifest: Record<string, unknown>): void {
  const dir = join(projectPath, 'node_modules', name)
  mkdirSync(dir, { recursive: true })
  writeFileSync(join(dir, 'package.json'), JSON.stringify({ name, ...manifest }))
}

describe('DependencyService', () => {
  let projectPath: string
  let service: DependencyService

  beforeEach(() => {
    projectPath = mkdtempSync(join(tmpdir(), 'apt-deps-'))
    service = new DependencyService()
  })

  afterEach(() => {
    rmSync(projectPath, { recursive: true, force: true })
  })

  it('reports no manifest when the project has no package.json', () => {
    const graph = service.analyze(projectPath, 'p1')
    expect(graph.hasManifest).toBe(false)
    expect(graph.nodes).toEqual([])
    expect(graph.counts.total).toBe(0)
  })

  it('reports a manifest error when package.json is not valid JSON', () => {
    writeFileSync(join(projectPath, 'package.json'), '{ not valid json')
    const graph = service.analyze(projectPath, 'p1')
    expect(graph.hasManifest).toBe(true)
    expect(graph.manifestError).toBeTruthy()
    expect(graph.nodes).toEqual([])
  })

  it('categorizes direct dependencies by scope and resolves installed versions', () => {
    writeManifest(projectPath, {
      name: 'root',
      version: '1.0.0',
      dependencies: { react: '^19.0.0' },
      devDependencies: { vitest: '^3.0.0' },
      peerDependencies: { electron: '^43.0.0' },
      optionalDependencies: { fsevents: '^2.0.0' }
    })
    installPackage(projectPath, 'react', { version: '19.2.0', description: 'A JS library' })
    installPackage(projectPath, 'vitest', { version: '3.1.0' })
    installPackage(projectPath, 'electron', { version: '43.0.1' })
    installPackage(projectPath, 'fsevents', { version: '2.3.3' })

    const graph = service.analyze(projectPath, 'p1')

    expect(graph.rootName).toBe('root')
    expect(graph.rootVersion).toBe('1.0.0')
    const react = graph.nodes.find((n) => n.name === 'react')
    expect(react).toMatchObject({
      version: '19.2.0',
      description: 'A JS library',
      direct: true,
      scope: 'production',
      range: '^19.0.0',
      missing: false
    })
    expect(graph.nodes.find((n) => n.name === 'vitest')?.scope).toBe('development')
    expect(graph.nodes.find((n) => n.name === 'electron')?.scope).toBe('peer')
    expect(graph.nodes.find((n) => n.name === 'fsevents')?.scope).toBe('optional')
    expect(graph.counts).toMatchObject({
      production: 1,
      development: 1,
      peer: 1,
      optional: 1,
      missing: 0
    })
  })

  it('flags a declared dependency that is not installed as missing', () => {
    writeManifest(projectPath, { name: 'root', dependencies: { ghost: '^1.0.0' } })
    const graph = service.analyze(projectPath, 'p1')
    const ghost = graph.nodes.find((n) => n.name === 'ghost')
    expect(ghost?.missing).toBe(true)
    expect(ghost?.version).toBeNull()
    expect(graph.counts.missing).toBe(1)
  })

  it('walks transitive dependencies and records edges', () => {
    writeManifest(projectPath, { name: 'root', dependencies: { a: '^1.0.0' } })
    installPackage(projectPath, 'a', { version: '1.0.0', dependencies: { b: '^1.0.0' } })
    installPackage(projectPath, 'b', { version: '1.0.0', dependencies: { c: '^1.0.0' } })
    installPackage(projectPath, 'c', { version: '1.0.0' })

    const graph = service.analyze(projectPath, 'p1')

    expect(graph.nodes.map((n) => n.name)).toEqual(['a', 'b', 'c'])
    expect(graph.nodes.find((n) => n.name === 'c')).toMatchObject({ direct: false, scope: null })
    expect(graph.edges).toEqual([
      { from: 'a', to: 'b' },
      { from: 'b', to: 'c' }
    ])
    expect(graph.counts.total).toBe(3)
    expect(graph.counts.production).toBe(1)
  })

  it('follows optionalDependencies of transitive packages but ignores their devDependencies', () => {
    writeManifest(projectPath, { name: 'root', dependencies: { a: '^1.0.0' } })
    installPackage(projectPath, 'a', {
      version: '1.0.0',
      optionalDependencies: { opt: '^1.0.0' },
      devDependencies: { devonly: '^1.0.0' }
    })
    installPackage(projectPath, 'opt', { version: '1.0.0' })
    installPackage(projectPath, 'devonly', { version: '1.0.0' })

    const graph = service.analyze(projectPath, 'p1')

    expect(graph.nodes.map((n) => n.name)).toEqual(['a', 'opt'])
    expect(graph.edges).toEqual([{ from: 'a', to: 'opt' }])
  })

  it('terminates on dependency cycles and lists each package once', () => {
    writeManifest(projectPath, { name: 'root', dependencies: { a: '^1.0.0' } })
    installPackage(projectPath, 'a', { version: '1.0.0', dependencies: { b: '^1.0.0' } })
    installPackage(projectPath, 'b', { version: '1.0.0', dependencies: { a: '^1.0.0' } })

    const graph = service.analyze(projectPath, 'p1')

    expect(graph.nodes.map((n) => n.name)).toEqual(['a', 'b'])
    expect(graph.edges).toEqual([
      { from: 'a', to: 'b' },
      { from: 'b', to: 'a' }
    ])
  })

  it('lists a package declared in several sections once, under the highest-precedence scope', () => {
    writeManifest(projectPath, {
      name: 'root',
      dependencies: { shared: '^1.0.0' },
      devDependencies: { shared: '^1.0.0' }
    })
    installPackage(projectPath, 'shared', { version: '1.0.0' })

    const graph = service.analyze(projectPath, 'p1')

    const shared = graph.nodes.filter((n) => n.name === 'shared')
    expect(shared).toHaveLength(1)
    expect(shared[0].scope).toBe('production')
  })

  it('resolves a nested dependency co-located under the requiring package', () => {
    writeManifest(projectPath, { name: 'root', dependencies: { a: '^1.0.0' } })
    installPackage(projectPath, 'a', { version: '1.0.0', dependencies: { nested: '^2.0.0' } })
    // `nested` is not hoisted to the top level; it lives beside `a`.
    const nestedDir = join(projectPath, 'node_modules', 'a', 'node_modules', 'nested')
    mkdirSync(nestedDir, { recursive: true })
    writeFileSync(join(nestedDir, 'package.json'), JSON.stringify({ name: 'nested', version: '2.5.0' }))

    const graph = service.analyze(projectPath, 'p1')

    const nested = graph.nodes.find((n) => n.name === 'nested')
    expect(nested).toMatchObject({ version: '2.5.0', missing: false })
  })

  it('resolves scoped package names', () => {
    writeManifest(projectPath, { name: 'root', dependencies: { '@scope/pkg': '^1.0.0' } })
    installPackage(projectPath, '@scope/pkg', { version: '1.2.3' })

    const graph = service.analyze(projectPath, 'p1')

    expect(graph.nodes.find((n) => n.name === '@scope/pkg')).toMatchObject({
      version: '1.2.3',
      missing: false
    })
  })
})

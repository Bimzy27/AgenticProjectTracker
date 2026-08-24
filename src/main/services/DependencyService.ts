import { existsSync, readFileSync } from 'node:fs'
import { basename, dirname, isAbsolute, join, relative } from 'node:path'
import type {
  DependencyCounts,
  DependencyEdge,
  DependencyGraph,
  DependencyNode,
  DependencyScope
} from '@shared/domain'

/** Manifest sections mapped to their scope, in precedence order (first match wins for a package listed in several). */
const SCOPE_SECTIONS: ReadonlyArray<{ section: string; scope: DependencyScope }> = [
  { section: 'dependencies', scope: 'production' },
  { section: 'peerDependencies', scope: 'peer' },
  { section: 'optionalDependencies', scope: 'optional' },
  { section: 'devDependencies', scope: 'development' }
]

/** The one-level dependency sections that are actually installed for a transitive package. */
const INSTALLED_SECTIONS = ['dependencies', 'optionalDependencies'] as const

/** The subset of a package.json this service reads; every field is optional and untrusted. */
interface Manifest {
  name?: unknown
  version?: unknown
  description?: unknown
  dependencies?: unknown
  devDependencies?: unknown
  peerDependencies?: unknown
  optionalDependencies?: unknown
}

/**
 * Builds a project's package dependency graph from its root package.json and
 * the manifests of the packages installed under node_modules.
 *
 * Resolution mirrors Node's own algorithm loosely: a dependency is looked up in
 * the requiring package's node_modules and then in each ancestor's, bounded to
 * the project directory (hoisted installs live at the project root, nested ones
 * beside the requiring package). Packages are deduped by name, so the graph
 * lists each installed package once even when many packages depend on it. The
 * traversal is read-only and tolerant: an absent or unreadable manifest is
 * reported in-band rather than thrown, so one broken package never breaks the
 * listing.
 */
export class DependencyService {
  /**
   * Analyze the project rooted at `projectPath`. Never throws for filesystem or
   * parse problems: a missing package.json yields `hasManifest: false`, an
   * unparseable one yields a `manifestError`, and a declared-but-uninstalled
   * dependency is flagged `missing` on its node.
   */
  analyze(projectPath: string, projectId: string): DependencyGraph {
    const manifestPath = join(projectPath, 'package.json')
    if (!existsSync(manifestPath)) return empty(projectId, false, null)

    let manifest: Manifest
    try {
      manifest = JSON.parse(readFileSync(manifestPath, 'utf-8')) as Manifest
    } catch (err) {
      return empty(projectId, true, err instanceof Error ? err.message : String(err))
    }

    const directs = collectDirectDependencies(manifest)
    const nodes = new Map<string, DependencyNode>()
    const edges: DependencyEdge[] = []
    // Names whose own dependencies have already been expanded; guards against
    // re-processing shared packages and against dependency cycles.
    const expanded = new Set<string>()
    const queue: Array<{ name: string; dir: string }> = []

    for (const { name, scope, range } of directs) {
      const dir = resolvePackageDir(name, projectPath, projectPath)
      const info = dir ? readManifest(dir) : null
      nodes.set(name, {
        name,
        version: readString(info?.version),
        description: readString(info?.description),
        direct: true,
        scope,
        range,
        missing: dir === null
      })
      if (dir) queue.push({ name, dir })
    }

    while (queue.length > 0) {
      const { name, dir } = queue.shift()!
      if (expanded.has(name)) continue
      expanded.add(name)
      const info = readManifest(dir)
      if (!info) continue
      for (const depName of collectInstalledDependencyNames(info)) {
        edges.push({ from: name, to: depName })
        if (nodes.has(depName)) continue
        const depDir = resolvePackageDir(depName, dir, projectPath)
        const depInfo = depDir ? readManifest(depDir) : null
        nodes.set(depName, {
          name: depName,
          version: readString(depInfo?.version),
          description: readString(depInfo?.description),
          direct: false,
          scope: null,
          range: null,
          missing: depDir === null
        })
        if (depDir) queue.push({ name: depName, dir: depDir })
      }
    }

    const nodeList = [...nodes.values()].sort((a, b) => a.name.localeCompare(b.name))
    edges.sort((a, b) => a.from.localeCompare(b.from) || a.to.localeCompare(b.to))

    return {
      projectId,
      hasManifest: true,
      manifestError: null,
      rootName: readString(manifest.name),
      rootVersion: readString(manifest.version),
      nodes: nodeList,
      edges,
      counts: countNodes(nodeList)
    }
  }
}

function empty(projectId: string, hasManifest: boolean, manifestError: string | null): DependencyGraph {
  return {
    projectId,
    hasManifest,
    manifestError,
    rootName: null,
    rootVersion: null,
    nodes: [],
    edges: [],
    counts: { production: 0, development: 0, peer: 0, optional: 0, total: 0, missing: 0 }
  }
}

/** Direct dependencies from the manifest, each mapped to a single scope by precedence. */
function collectDirectDependencies(
  manifest: Manifest
): Array<{ name: string; scope: DependencyScope; range: string }> {
  const byName = new Map<string, { name: string; scope: DependencyScope; range: string }>()
  for (const { section, scope } of SCOPE_SECTIONS) {
    for (const [name, range] of readDependencyRecord(manifest[section as keyof Manifest])) {
      // First match wins: SCOPE_SECTIONS is ordered by precedence.
      if (!byName.has(name)) byName.set(name, { name, scope, range })
    }
  }
  return [...byName.values()]
}

/** Names of the dependencies actually installed for a transitive package (runtime + optional). */
function collectInstalledDependencyNames(manifest: Manifest): string[] {
  const names = new Set<string>()
  for (const section of INSTALLED_SECTIONS) {
    for (const [name] of readDependencyRecord(manifest[section])) names.add(name)
  }
  return [...names]
}

/** Read a `{ name: range }` dependency record defensively; non-object or non-string values are skipped. */
function readDependencyRecord(value: unknown): Array<[string, string]> {
  if (!value || typeof value !== 'object') return []
  const result: Array<[string, string]> = []
  for (const [name, range] of Object.entries(value as Record<string, unknown>)) {
    if (typeof range === 'string') result.push([name, range])
  }
  return result
}

/**
 * Locate a package's directory by walking node_modules from the requiring
 * package up to the project root, mirroring Node's resolution but bounded to
 * the project so it never reaches globally installed packages.
 */
function resolvePackageDir(name: string, fromDir: string, projectPath: string): string | null {
  for (const nmDir of nodeModulesDirs(fromDir, projectPath)) {
    const candidate = join(nmDir, name)
    if (existsSync(join(candidate, 'package.json'))) return candidate
  }
  return null
}

/**
 * Candidate node_modules directories for a lookup starting at `fromDir`,
 * ascending to `projectPath`. Ancestors named `node_modules` are skipped (a
 * package never nests its own dependencies under a doubled node_modules), and
 * the walk stops at the project root so resolution stays inside the project.
 */
function nodeModulesDirs(fromDir: string, projectPath: string): string[] {
  const dirs: string[] = []
  let dir = fromDir
  while (isWithin(projectPath, dir)) {
    if (basename(dir) !== 'node_modules') dirs.push(join(dir, 'node_modules'))
    if (dir === projectPath) break
    const parent = dirname(dir)
    if (parent === dir) break
    dir = parent
  }
  return dirs
}

/** True when `p` is the root itself or a descendant of it. */
function isWithin(root: string, p: string): boolean {
  if (p === root) return true
  const rel = relative(root, p)
  return rel.length > 0 && !rel.startsWith('..') && !isAbsolute(rel)
}

/** Parse a package's manifest defensively; returns null when it is missing or unparseable. */
function readManifest(dir: string): Manifest | null {
  try {
    return JSON.parse(readFileSync(join(dir, 'package.json'), 'utf-8')) as Manifest
  } catch {
    // A single unreadable manifest must not break the traversal; the node is
    // still listed (version/description simply come back null).
    return null
  }
}

/** Coerce an untrusted manifest field to a trimmed string, or null when it is not a usable string. */
function readString(value: unknown): string | null {
  if (typeof value !== 'string') return null
  const trimmed = value.trim()
  return trimmed.length > 0 ? trimmed : null
}

function countNodes(nodes: DependencyNode[]): DependencyCounts {
  const counts: DependencyCounts = {
    production: 0,
    development: 0,
    peer: 0,
    optional: 0,
    total: nodes.length,
    missing: 0
  }
  for (const node of nodes) {
    if (node.scope) counts[node.scope] += 1
    if (node.direct && node.missing) counts.missing += 1
  }
  return counts
}

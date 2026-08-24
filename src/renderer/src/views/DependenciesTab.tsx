import { useEffect, useMemo, useState } from 'react'
import type { DependencyGraph, DependencyNode, DependencyScope, Project } from '@shared/domain'
import { DEPENDENCY_SCOPES } from '@shared/domain'
import { tracker } from '../tracker'

const SCOPE_LABELS: Record<DependencyScope, string> = {
  production: 'Production',
  development: 'Development',
  peer: 'Peer',
  optional: 'Optional'
}

const SCOPE_HINTS: Record<DependencyScope, string> = {
  production: 'Shipped at runtime (dependencies)',
  development: 'Build and test tooling only (devDependencies)',
  peer: 'Expected to be provided by the host project (peerDependencies)',
  optional: 'Installed when possible; failures are tolerated (optionalDependencies)'
}

type ScopeFilter = 'all' | DependencyScope

/**
 * Lookups the recursive tree rows share: the node record for a name and the
 * names each package depends on (its outgoing edges).
 */
interface GraphIndex {
  nodes: Map<string, DependencyNode>
  children: Map<string, string[]>
}

export function DependenciesTab({ project }: { project: Project }): React.JSX.Element {
  const [graph, setGraph] = useState<DependencyGraph | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [scope, setScope] = useState<ScopeFilter>('all')
  const [search, setSearch] = useState('')

  const load = (): void => {
    tracker
      .invoke('getDependencyGraph', project.id)
      .then((result) => {
        setGraph(result)
        setError(null)
      })
      .catch((err) => setError(err instanceof Error ? err.message : String(err)))
  }

  useEffect(load, [project.id])

  const index = useMemo(() => (graph ? buildIndex(graph) : null), [graph])

  const directNodes = useMemo(() => {
    if (!graph) return []
    const term = search.trim().toLowerCase()
    return graph.nodes
      .filter((n) => n.direct)
      .filter((n) => scope === 'all' || n.scope === scope)
      .filter((n) => term === '' || n.name.toLowerCase().includes(term))
  }, [graph, scope, search])

  return (
    <div className="dependencies-tab">
      <div className="toolbar">
        <span className="muted">
          Packages this project depends on, resolved from its package.json and the manifests installed under
          node_modules. Expand a package to walk its own dependencies.
        </span>
        <button className="refresh" onClick={load} title="Re-scan package.json and node_modules">
          ↻ Refresh
        </button>
      </div>

      {error && <div className="error-text">{error}</div>}
      {!error && graph === null && <div className="empty-state">Loading dependencies…</div>}

      {graph && !graph.hasManifest && (
        <div className="empty-state">
          No package.json found at the project root; this project is not a Node package.
        </div>
      )}
      {graph && graph.hasManifest && graph.manifestError && (
        <div className="error-text">package.json could not be parsed: {graph.manifestError}</div>
      )}

      {graph && graph.hasManifest && !graph.manifestError && index && (
        <>
          <DependencySummary graph={graph} />

          <div className="dep-filters">
            <ScopeChip
              label="All"
              hint="Every declared dependency"
              active={scope === 'all'}
              onClick={() => setScope('all')}
            />
            {DEPENDENCY_SCOPES.map((s) => (
              <ScopeChip
                key={s}
                label={`${SCOPE_LABELS[s]} (${graph.counts[s]})`}
                hint={SCOPE_HINTS[s]}
                active={scope === s}
                onClick={() => setScope(s)}
              />
            ))}
            <input
              className="dep-search"
              type="search"
              placeholder="Filter by name…"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
            />
          </div>

          {directNodes.length === 0 ? (
            <p className="empty-state">No dependencies match this filter.</p>
          ) : (
            <ul className="dep-tree" role="tree">
              {directNodes.map((node) => (
                <DependencyRow key={node.name} node={node} index={index} ancestors={EMPTY_ANCESTORS} />
              ))}
            </ul>
          )}
        </>
      )}
    </div>
  )
}

const EMPTY_ANCESTORS: ReadonlySet<string> = new Set()

function DependencySummary({ graph }: { graph: DependencyGraph }): React.JSX.Element {
  return (
    <div className="dep-summary">
      <div className="dep-root">
        <span className="dep-root-name">{graph.rootName ?? '(unnamed package)'}</span>
        {graph.rootVersion && <span className="badge dep-version">v{graph.rootVersion}</span>}
      </div>
      <div className="stat-tiles">
        <Tile value={graph.counts.production} label="Production" />
        <Tile value={graph.counts.development} label="Development" />
        <Tile value={graph.counts.peer} label="Peer" />
        <Tile value={graph.counts.optional} label="Optional" />
        <Tile value={graph.counts.total} label="Total packages" />
        {graph.counts.missing > 0 && <Tile value={graph.counts.missing} label="Missing" warn />}
      </div>
    </div>
  )
}

function Tile({ value, label, warn }: { value: number; label: string; warn?: boolean }): React.JSX.Element {
  return (
    <div className="stat-tile">
      <span className={`stat-value ${warn ? 'dep-missing-value' : ''}`}>{value}</span>
      <span className="stat-label">{label}</span>
    </div>
  )
}

function ScopeChip({
  label,
  hint,
  active,
  onClick
}: {
  label: string
  hint: string
  active: boolean
  onClick: () => void
}): React.JSX.Element {
  return (
    <button className={`chip ${active ? 'active' : ''}`} onClick={onClick} title={hint}>
      {label}
    </button>
  )
}

function DependencyRow({
  node,
  index,
  ancestors
}: {
  node: DependencyNode
  index: GraphIndex
  ancestors: ReadonlySet<string>
}): React.JSX.Element {
  const [expanded, setExpanded] = useState(false)
  const childNames = index.children.get(node.name) ?? []
  const isCycle = ancestors.has(node.name)
  // A cyclic reference is a leaf in the tree: expanding it would loop forever,
  // so it is shown as a back-reference marker instead.
  const canExpand = childNames.length > 0 && !isCycle

  const nextAncestors = useMemo(() => new Set([...ancestors, node.name]), [ancestors, node.name])

  return (
    <li className="dep-node" role="treeitem" aria-expanded={canExpand ? expanded : undefined}>
      <div className="dep-row">
        {canExpand ? (
          <button
            className="dep-toggle"
            onClick={() => setExpanded((v) => !v)}
            aria-label={expanded ? 'Collapse' : 'Expand'}
            title={expanded ? 'Collapse' : 'Expand dependencies'}
          >
            {expanded ? '▾' : '▸'}
          </button>
        ) : (
          <span className="dep-toggle dep-toggle-empty" aria-hidden="true" />
        )}
        <span className="dep-name">{node.name}</span>
        {node.version ? (
          <span className="badge dep-version">v{node.version}</span>
        ) : node.missing ? (
          <span className="badge attention dep-missing" title="Declared but not found under node_modules">
            not installed
          </span>
        ) : null}
        {node.range && (
          <span className="dep-range" title="Version range declared in package.json">
            {node.range}
          </span>
        )}
        {node.scope && <span className={`badge dep-scope dep-scope-${node.scope}`}>{SCOPE_LABELS[node.scope]}</span>}
        {isCycle && (
          <span className="badge dep-cycle" title="Already shown higher up this branch (dependency cycle)">
            ↺ cycle
          </span>
        )}
        {childNames.length > 0 && (
          <span className="dep-child-count" title="Direct dependencies of this package">
            {childNames.length} dep{childNames.length === 1 ? '' : 's'}
          </span>
        )}
      </div>
      {node.description && <p className="dep-description">{node.description}</p>}
      {canExpand && expanded && (
        <ul className="dep-tree dep-tree-nested" role="group">
          {childNames.map((childName) => {
            const child = index.nodes.get(childName)
            if (!child) return null
            return (
              <DependencyRow key={childName} node={child} index={index} ancestors={nextAncestors} />
            )
          })}
        </ul>
      )}
    </li>
  )
}

function buildIndex(graph: DependencyGraph): GraphIndex {
  const nodes = new Map<string, DependencyNode>()
  for (const node of graph.nodes) nodes.set(node.name, node)
  const children = new Map<string, string[]>()
  for (const edge of graph.edges) {
    const list = children.get(edge.from)
    if (list) list.push(edge.to)
    else children.set(edge.from, [edge.to])
  }
  for (const list of children.values()) list.sort((a, b) => a.localeCompare(b))
  return { nodes, children }
}

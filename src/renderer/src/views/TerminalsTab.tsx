import { useCallback, useEffect, useRef, useState } from 'react'
import { FitAddon } from '@xterm/addon-fit'
import { Terminal as XTerm } from '@xterm/xterm'
import type { ITheme } from '@xterm/xterm'
import '@xterm/xterm/css/xterm.css'
import type { Project, TerminalSnapshot } from '@shared/domain'
import { tracker, useTrackerEvent } from '../tracker'

/** Initial pty size before a mounted pane's fit-to-container resize corrects it. */
const DEFAULT_COLS = 80
const DEFAULT_ROWS = 24

export function TerminalsTab({ project }: { project: Project }): React.JSX.Element {
  const [terminals, setTerminals] = useState<TerminalSnapshot[] | null>(null)
  const [activeId, setActiveId] = useState<string | null>(null)
  const [closing, setClosing] = useState<TerminalSnapshot | null>(null)
  const [error, setError] = useState<string | null>(null)
  /**
   * Where each terminal was scrolled to when its pane was last unmounted, so
   * switching away and back does not dump you at the bottom of the scrollback.
   * Lives here rather than in the pane, which is destroyed on every switch, and
   * out of React state because nothing renders from it.
   */
  const scrollAnchors = useRef(new Map<string, number>())

  // Accessors rather than a prop holding the value: a pane reads its anchor
  // when it mounts and writes one back as it unmounts, so this stays out of
  // render entirely.
  const readScrollAnchor = useCallback(
    (terminalId: string): number | null => scrollAnchors.current.get(terminalId) ?? null,
    []
  )
  const saveScrollAnchor = useCallback((terminalId: string, viewportY: number | null): void => {
    if (viewportY === null) scrollAnchors.current.delete(terminalId)
    else scrollAnchors.current.set(terminalId, viewportY)
  }, [])

  useEffect(() => {
    tracker
      .invoke('listTerminals', project.id)
      .then((list) => {
        setTerminals(list)
        setActiveId((prev) => prev ?? list[0]?.id ?? null)
      })
      .catch((err) => setError(err instanceof Error ? err.message : String(err)))
  }, [project.id])

  useTrackerEvent(
    'terminal-exit',
    useCallback(({ terminalId, exitCode }: { terminalId: string; exitCode: number }) => {
      setTerminals((prev) =>
        prev ? prev.map((t) => (t.id === terminalId ? { ...t, alive: false, exitCode } : t)) : prev
      )
    }, [])
  )

  // A closed terminal's anchor is dead weight; its pane's unmount writes one
  // last anchor as it goes, so this prunes afterwards rather than on close.
  useEffect(() => {
    if (!terminals) return
    const open = new Set(terminals.map((t) => t.id))
    for (const id of [...scrollAnchors.current.keys()]) {
      if (!open.has(id)) scrollAnchors.current.delete(id)
    }
  }, [terminals])

  const createTerminal = (): void => {
    setError(null)
    tracker
      .invoke('createTerminal', project.id, DEFAULT_COLS, DEFAULT_ROWS)
      .then((snapshot) => {
        setTerminals((prev) => [...(prev ?? []), snapshot])
        setActiveId(snapshot.id)
      })
      .catch((err) => setError(err instanceof Error ? err.message : String(err)))
  }

  const doClose = (id: string): void => {
    tracker
      .invoke('closeTerminal', id)
      .then(() => {
        setTerminals((prev) => {
          const next = (prev ?? []).filter((t) => t.id !== id)
          setActiveId((current) => (current === id ? (next[0]?.id ?? null) : current))
          return next
        })
      })
      .catch((err) => setError(err instanceof Error ? err.message : String(err)))
  }

  const requestClose = (terminal: TerminalSnapshot): void => {
    if (terminal.alive) {
      setClosing(terminal)
      return
    }
    doClose(terminal.id)
  }

  if (terminals === null) return <div className="empty-state">Loading terminals…</div>

  const activeTerminal = terminals.find((t) => t.id === activeId) ?? null

  return (
    <div className="terminals-tab">
      <div className="terminal-subtabs">
        {terminals.map((t) => (
          <button
            key={t.id}
            className={`tab terminal-subtab ${t.id === activeId ? 'active' : ''}`}
            onClick={() => setActiveId(t.id)}
          >
            {t.title}
            {!t.alive && (
              <span className="terminal-subtab-exited" title={`Exited (code ${t.exitCode})`}>
                ●
              </span>
            )}
            <span
              className="terminal-subtab-close"
              role="button"
              title="Close terminal"
              onClick={(e) => {
                e.stopPropagation()
                requestClose(t)
              }}
            >
              ×
            </span>
          </button>
        ))}
        <button className="terminal-new" title="New terminal" onClick={createTerminal}>
          + New terminal
        </button>
      </div>
      {error && <div className="error-text">{error}</div>}
      <div className="terminal-panes">
        {terminals.length === 0 && (
          <div className="empty-state">
            No terminals open for this project. Click "+ New terminal" to start a shell here.
          </div>
        )}
        {/*
          Only the active terminal is mounted (ADR 0002 already puts the PTY and
          its scrollback in the main process, so a pane is an attachable view,
          not the shell's owner). Keying by id makes switching a genuine
          unmount/remount, which re-attaches and replays the buffer.
        */}
        {activeTerminal && (
          <TerminalPane
            key={activeTerminal.id}
            terminal={activeTerminal}
            readScrollAnchor={readScrollAnchor}
            saveScrollAnchor={saveScrollAnchor}
          />
        )}
      </div>
      {closing && (
        <div className="modal-backdrop" onClick={() => setClosing(null)}>
          <div className="modal" onClick={(e) => e.stopPropagation()}>
            <h2>Close {closing.title}?</h2>
            <p>Its shell is still running; closing ends the process immediately.</p>
            <div className="modal-actions">
              <button onClick={() => setClosing(null)}>Cancel</button>
              <button
                className="primary"
                onClick={() => {
                  doClose(closing.id)
                  setClosing(null)
                }}
              >
                Close anyway
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  )
}

/** Reads the app's current theme colors from CSS custom properties for xterm's imperative theme option. */
function readXtermTheme(): ITheme {
  const style = getComputedStyle(document.documentElement)
  const read = (name: string): string | undefined => style.getPropertyValue(name).trim() || undefined
  return {
    background: read('--bg-panel'),
    foreground: read('--text'),
    cursor: read('--text'),
    selectionBackground: read('--bg-active')
  }
}

function TerminalPane({
  terminal,
  readScrollAnchor,
  saveScrollAnchor
}: {
  terminal: TerminalSnapshot
  /** The line this pane should scroll back to after replay, or null to sit at the bottom. */
  readScrollAnchor: (terminalId: string) => number | null
  /** Called on unmount with the line to return to, or null if the pane was already at the bottom. */
  saveScrollAnchor: (terminalId: string, viewportY: number | null) => void
}): React.JSX.Element {
  const containerRef = useRef<HTMLDivElement>(null)
  const xtermRef = useRef<XTerm | null>(null)
  const fitRef = useRef<FitAddon | null>(null)
  // Latest alive flag for the onData closure, which is only created once at mount.
  const aliveRef = useRef(terminal.alive)
  /**
   * Attach state for the async replay below. Live chunks that arrive before the
   * replayed buffer has been written are held here and applied afterwards, so
   * output can never land out of order; `attachedOffset` then discards the ones
   * the buffer already contained.
   */
  const attachRef = useRef<{ attached: boolean; queued: Array<{ chunk: string; endOffset: number }> }>({
    attached: false,
    queued: []
  })
  const attachedOffsetRef = useRef(0)

  useEffect(() => {
    aliveRef.current = terminal.alive
  }, [terminal.alive])

  useEffect(() => {
    const container = containerRef.current
    if (!container) return

    const term = new XTerm({ theme: readXtermTheme(), cursorBlink: true, scrollback: 5000 })
    const fit = new FitAddon()
    term.loadAddon(fit)
    term.open(container)
    xtermRef.current = term
    fitRef.current = fit

    // Replay this shell's output as of now, once, at attach time; live output
    // then arrives via terminal-data. Re-read rather than trusting the snapshot
    // this pane was handed: a terminal keeps producing output in the main
    // process while no pane is mounted for it, so the listTerminals copy goes
    // stale as soon as another terminal is selected.
    const attach = attachRef.current
    /**
     * Puts the viewport back where this terminal was left, once the replayed
     * output has actually been parsed. Approximate if the shell overflowed its
     * buffer while unmounted, since trimming shifts every line index down;
     * clamping keeps that case at the bottom rather than out of bounds.
     */
    const anchor = readScrollAnchor(terminal.id)
    const restoreScrollAnchor = (): void => {
      // Left at the bottom: stay there, so live output keeps scrolling into view.
      if (anchor === null) return
      term.scrollToLine(Math.min(anchor, term.buffer.active.baseY))
    }
    const replay = (snapshot: Pick<TerminalSnapshot, 'buffer' | 'bufferEndOffset'>): void => {
      if (attach.attached) return
      attach.attached = true
      attachedOffsetRef.current = snapshot.bufferEndOffset
      // Anything that streamed in while the fetch was in flight goes after the
      // buffer, minus what the buffer already covered.
      const pending = [
        ...(snapshot.buffer ? [snapshot.buffer] : []),
        ...attach.queued.filter((q) => q.endOffset > snapshot.bufferEndOffset).map((q) => q.chunk)
      ]
      attach.queued = []
      if (pending.length === 0) {
        restoreScrollAnchor()
        return
      }
      // Writes are parsed asynchronously and each one scrolls the viewport, so
      // the anchor can only be restored from the last write's callback.
      pending.forEach((chunk, i) =>
        i === pending.length - 1 ? term.write(chunk, restoreScrollAnchor) : term.write(chunk)
      )
    }
    void tracker
      .invoke('getTerminal', terminal.id)
      .then((current) => replay(current ?? terminal))
      // The terminal was closed underneath us, or the call failed: fall back to
      // the snapshot we already have rather than showing an empty pane.
      .catch(() => replay(terminal))

    fit.fit()
    void tracker.invoke('resizeTerminal', terminal.id, term.cols, term.rows).catch(() => {})

    const dataDisposable = term.onData((data) => {
      if (aliveRef.current) void tracker.invoke('writeToTerminal', terminal.id, data).catch(console.error)
    })

    const resizeObserver = new ResizeObserver(() => {
      fit.fit()
      void tracker.invoke('resizeTerminal', terminal.id, term.cols, term.rows).catch(() => {})
    })
    resizeObserver.observe(container)

    const media = window.matchMedia('(prefers-color-scheme: dark)')
    const applyTheme = (): void => {
      term.options.theme = readXtermTheme()
    }
    media.addEventListener('change', applyTheme)

    return () => {
      // Hand the scroll position back before the instance holding it is
      // destroyed; sitting at the bottom is stored as "no anchor" so a
      // terminal left following its output keeps doing that on return.
      const view = term.buffer.active
      saveScrollAnchor(terminal.id, view.viewportY < view.baseY ? view.viewportY : null)
      dataDisposable.dispose()
      resizeObserver.disconnect()
      media.removeEventListener('change', applyTheme)
      term.dispose()
    }
    // One xterm instance per terminal id for its whole mounted lifetime; the
    // initial buffer/theme are only ever applied here, at attach time.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [terminal.id])

  useTrackerEvent(
    'terminal-data',
    useCallback(
      (payload: { terminalId: string; chunk: string; endOffset: number }) => {
        if (payload.terminalId !== terminal.id) return
        const attach = attachRef.current
        if (!attach.attached) {
          attach.queued.push({ chunk: payload.chunk, endOffset: payload.endOffset })
          return
        }
        // Ordering is guaranteed once attached; the offset check only matters
        // for the replay hand-off above, but stays cheap insurance here.
        if (payload.endOffset > attachedOffsetRef.current) xtermRef.current?.write(payload.chunk)
      },
      [terminal.id]
    )
  )

  // Only the active terminal is ever mounted, so this pane is always the
  // visible one and `active` is implicit; the class stays for existing
  // selectors (styles and E2E) that address the on-screen pane.
  return (
    <div className="terminal-pane active">
      <div className="terminal-surface" ref={containerRef} />
      {!terminal.alive && <div className="terminal-exited-banner">Exited (code {terminal.exitCode})</div>}
    </div>
  )
}

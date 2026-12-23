// Task 735 — the applied edit-mode switch, for the readers that assumed a switch is synchronous.
//
// Vditor's `setEditMode` used to switch the surface inside the click. The sliced switch
// (boot/sliced-switch.ts) builds the new surface over later tasks and applies the mode only at its commit,
// so the readers that ran a fixed time after the click (the edit-sync notice, the mode report and the
// mode persistence) would read the old mode. Both paths report here instead: the whole path from the
// patched tail of `setEditMode` (`window.__vmdeSwitchCommitted`, `patchEditModeSliced` in
// media-src/esbuild-shared.mjs), the sliced path through the same call at its commit.
import { reportError } from '../util/webview-log'

export interface SwitchCommit {
  /** The mode now applied (`vditor.currentMode`). */
  mode: string
  /** True for a user switch (toolbar, chord, command), false for `setEditMode` with given Markdown. */
  user: boolean
}

type Listener = (commit: SwitchCommit) => void

const committed = new Set<Listener>()
const settled: { listener: Listener; order: number }[] = []
let pending = 0

/** `listener` runs inside the commit, right after `setEditMode` applied the mode. */
export function onSwitchCommitted(listener: Listener): () => void {
  committed.add(listener)
  return () => {
    committed.delete(listener)
  }
}

/**
 * `listener` runs in the task after the commit, in ascending `order` (registration order within one
 * order): the edit-sync notice is order 0, so a reader of the mode report sees edit-sync rebaselined.
 */
export function onSwitchSettled(listener: Listener, order = 0): () => void {
  const entry = { listener, order }
  settled.push(entry)
  settled.sort((a, b) => a.order - b.order)
  return () => {
    const at = settled.indexOf(entry)
    if (at !== -1) settled.splice(at, 1)
  }
}

function run(listener: Listener, commit: SwitchCommit): void {
  // One throwing reader must not keep the others from hearing of the switch.
  try {
    listener(commit)
  } catch (error) {
    reportError(error, 'switch-events')
  }
}

/** Report an applied switch (see the file comment). */
export function emitSwitchCommitted(commit: SwitchCommit): void {
  for (const listener of Array.from(committed)) run(listener, commit)
  const later = settled.map((entry) => entry.listener)
  if (later.length === 0) return
  setTimeout(() => {
    for (const listener of later) run(listener, commit)
  }, 0)
}

/** Marks a sliced switch in flight until the returned function runs (idempotent). */
export function beginSwitch(): () => void {
  pending++
  let ended = false
  return () => {
    if (ended) return
    ended = true
    pending--
  }
}

/** True while a sliced switch builds its surface (between the click and the commit). */
export function switchPending(): boolean {
  return pending > 0
}

interface CommitWindow {
  __vmdeSwitchCommitted?: (vditor: unknown, user: boolean) => void
}

/** Install the hook the patched `setEditMode` tail calls; returns the uninstall. */
export function installSwitchCommitHook(win: Window = window): () => void {
  const slot = win as Window & CommitWindow
  const hook = (vditor: unknown, user: boolean): void => {
    const mode = (vditor as { currentMode?: string } | null)?.currentMode
    if (typeof mode === 'string') emitSwitchCommitted({ mode, user })
  }
  slot.__vmdeSwitchCommitted = hook
  return () => {
    if (slot.__vmdeSwitchCommitted === hook) delete slot.__vmdeSwitchCommitted
  }
}

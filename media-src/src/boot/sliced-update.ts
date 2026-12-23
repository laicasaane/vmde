// Task 735 — a whole-text update from the host (an outside change of the file) in slices.
//
// Vditor's `setValue` rendered and laid out the whole document in one task (0.5 to 4.7 s on the measured
// documents). Here each slice puts its new blocks in front of the old blocks that are left and removes as
// much old text, so the surface always shows a complete document and keeps its height and scroll.
// The input gate (build-gate.ts) holds the surface meanwhile: it is part old and part new text, so
// `streaming` keeps edit-sync and the text model from reading or posting it. A newer update waits in
// `deferredHostUpdate`; a newer init supersedes the build.
import {
  removeStreamSpinner,
  showStreamSpinner,
} from '../chrome/prerender-overlay'
import { captureCaretAndScroll } from '../editing/caret-preserve'
import { disarmAfterRenderUndoEntry } from '../editing/undo-boundaries'
import { macrotaskYield } from '../diagrams/sliced-render'
import { innerVditor } from '../util/inner-vditor'
import { spreadWholeUnitChanges } from '../util/unit-changes'
import { reportError } from '../util/webview-log'
import { holdMutationRecords } from '../util/wrap-hint-mark'
import { acquireBuildLock } from './build-gate'
import {
  buildSlicedSurface,
  replayDeferredHostUpdate,
  resetHistory,
  shouldSlice,
  sliceModeOf,
} from './deferred-edit-view'
import { sessionState } from './editor-session-state'
import { framePace } from './frame-pace'

export interface SlicedUpdate {
  /** The text the surface renders. */
  content: string
  /** The host's own text and epoch, for the text model. */
  hostText: string
  epoch: number
  /** What the caller does once the surface holds `content` and may be read again. */
  rendered(): void
  /** What restores history or state of its own, after the history of the old text was cleared. */
  shown(): void
}

/** The user's own input during the build wins over the scroll position held at its start. */
function watchScrollInput(): { moved(): boolean; end(): void } {
  let moved = false
  const note = () => {
    moved = true
  }
  const types = ['wheel', 'pointerdown', 'keydown', 'touchmove'] as const
  for (const type of types)
    window.addEventListener(type, note, { capture: true, passive: true })
  return {
    moved: () => moved,
    end: () => {
      for (const type of types)
        window.removeEventListener(type, note, { capture: true })
    },
  }
}

const holdObservers = () =>
  holdMutationRecords((error) => reportError(error, 'sliced-update-observer'))

/** Whether an update to `content` renders in slices in the current mode. */
export function slicesHostUpdate(content: string): boolean {
  return shouldSlice(content, innerVditor()?.currentMode)
}

/** Starts the sliced update; false when the document or the mode takes the whole `setValue`. */
export function renderHostUpdateInSlices(update: SlicedUpdate): boolean {
  const inner = innerVditor()
  const mode = sliceModeOf(inner?.currentMode)
  const root = mode ? inner?.[mode]?.element : undefined
  if (!mode || !root || !shouldSlice(update.content, mode)) return false
  const restore = captureCaretAndScroll(window.vditor)
  const lock = acquireBuildLock(root)
  // A re-init during the build starts from this text, not from the one of the open.
  if (sessionState.lastInitMsg)
    sessionState.lastInitMsg.content = update.content
  // The model leaves its old text now and builds again once `streaming` ends.
  sessionState.modelSession?.onHostText(update.hostText, update.epoch)
  const deliver = holdObservers()
  const scrollInput = watchScrollInput()
  const progress = window.setTimeout(showStreamSpinner, 1000)
  const complete = async () => {
    const pace = framePace(() => lock.current)
    if (!(await deliver(pace)) || !lock.current) return
    lock.endStreaming()
    update.rendered()
    const announced = spreadWholeUnitChanges(window, pace)
    try {
      sessionState.modelSession?.onEditDomComplete()
      await macrotaskYield()
    } finally {
      await announced()
    }
    if (!lock.current) return
    // As `setValue(content, true)`: an outside change starts the history again.
    // Its snapshot writes a caret marker into the root, which wakes every decorator over the document.
    disarmAfterRenderUndoEntry(innerVditor())
    const deliverReset = holdObservers()
    try {
      resetHistory()
      update.shown()
      await macrotaskYield()
    } finally {
      await deliverReset(pace)
    }
    // The caret below reads the layout: the frame of the work above comes first.
    await framePace(() => lock.current)()
  }
  const run = async () => {
    try {
      const built = await buildSlicedSurface(update.content, mode, lock, {
        replace: true,
      })
      // Superseded: a newer init owns the editor. Failed: the partial surface stays locked.
      if (built.status !== 'complete' || !lock.current) return
      try {
        await complete()
      } catch (error) {
        // The surface is complete: an editor without one late step beats one that stays locked.
        reportError(error, 'sliced-update')
      }
      if (!lock.current) return
      restore({ scroll: !scrollInput.moved() })
      await framePace(() => lock.current)()
      if (!lock.current) return
      // Last, while the gate still refuses or queues every other writer: only decorators wrote since
      // the build, and their writes would drop the text again (edit-sync's proof observer).
      sessionState.editSync?.noteSurfaceText(update.content)
      lock.release()
      replayDeferredHostUpdate()
    } finally {
      clearTimeout(progress)
      removeStreamSpinner()
      scrollInput.end()
      void deliver(async () => false)
    }
  }
  void run()
  return true
}

// Task 643 — a Preview-first open builds no edit view. Vditor's shell is constructed empty, the
// document text waits in `sessionState.deferredEditView`, and Preview renders from it. This module
// owns that state and the one-time build when the user first leaves Preview.
//
// The router (`bridge/`) may not import `boot/`, so it reads and writes `sessionState.deferredEditView`
// directly for host updates; everything that builds the edit view lives here.
import { historyStoreOf } from '../editing/history-store'
import { innerVditor } from '../util/inner-vditor'
import {
  STREAM_MIN_CHARS,
  streamRenderIR,
  streamRenderSV,
} from '../diagrams/stream-render'
import {
  SliceBuildError,
  type SliceMode,
  type SliceOutcome,
  sliceRender,
} from '../diagrams/sliced-render'
import { reportError } from '../util/webview-log'
import { acquireBuildLock, type BuildLock } from './build-gate'
import {
  type DeferredCheckboxEntry,
  sessionState,
} from './editor-session-state'

/** A preview rule or a remembered Preview opens Preview first, whatever the document size. */
export function shouldOpenPreviewFirst(
  options: { defaultMode?: string } | undefined,
  rememberedPreview: boolean,
): boolean {
  return options?.defaultMode === 'preview' || rememberedPreview
}

// The router replays a toggle through its owned-history path, but it already depends on this layer
// (boot/vditor-init) for types; main.ts, the composition root, hands the function in instead.
let replayCheckbox: ((entry: DeferredCheckboxEntry) => void) | undefined

export function configureDeferredEditView(deps: {
  replay: (entry: DeferredCheckboxEntry) => void
}): void {
  replayCheckbox = deps.replay
}

export function beginDeferredEditView(text: string, mode: string): void {
  sessionState.deferredEditView = { text, mode, history: [] }
}

export function deferredEditViewPending(): boolean {
  return sessionState.deferredEditView !== null
}

export function queueDeferredCheckboxHistory(
  entry: DeferredCheckboxEntry,
): void {
  sessionState.deferredEditView?.history.push(entry)
}

/** An outside change replaces the text; checkbox history made against the old text is void. */
export function updateDeferredEditViewText(text: string): void {
  const view = sessionState.deferredEditView
  if (!view) return
  view.text = text
  view.history = []
}

let inflight: Promise<boolean> | null = null

/** Task 700 (G2): true while `build` reconstructs the edit view. `deferredEditView` is already null
 * then, but the view starts from the pre-checkbox text the host may no longer hold, so its first
 * history entry must not register a current-host base. The first entry is recorded synchronously
 * inside `setValue(start, true)` / `clearStack()`, within this window. */
export function editViewReconstructing(): boolean {
  return reconstructing
}
let reconstructing = false

// Large documents stream into the edit view as a Preview-less open does (task 49 / 188): held
// read-only, edit sync suspended through `sessionState.streaming`, released when the stream ends.
// Resolves true when the document is complete and the view released. On a failed stream it fails
// closed, as vditor-init does: restore the whole document first, and if that fails too keep the
// partial view locked with sync suspended, so a truncated document can never be posted as an edit.
async function streamBuild(text: string, mode: string): Promise<boolean> {
  const pub = window.vditor as any
  const inner = pub?.vditor
  const element: HTMLElement | undefined =
    mode === 'sv' ? inner?.sv?.element : inner?.ir?.element
  sessionState.streaming = true
  element?.setAttribute('contenteditable', 'false')
  element?.classList.add('vmde-streaming')
  const release = () => {
    sessionState.streaming = false
    element?.setAttribute('contenteditable', 'true')
    element?.classList.remove('vmde-streaming')
  }
  try {
    await (mode === 'sv' ? streamRenderSV : streamRenderIR)(pub, text, {
      onDone: release,
    })
    return true
  } catch (error) {
    reportError(error, 'deferred-edit-view-stream')
    try {
      pub.setValue(text)
      release()
      return true
    } catch (restoreError) {
      reportError(restoreError, 'deferred-edit-view-restore')
      return false
    }
  }
}

/** Task 735: the edit modes the sliced build serves (Source keeps the whole render). */
export function sliceModeOf(mode: string | undefined): SliceMode | null {
  return mode === 'ir' || mode === 'wysiwyg' ? mode : null
}

/** Task 735: documents above this size are built in slices; a smaller one renders whole in one task that
 *  is under the limit anyway, without a lock. The sliced switch (sliced-switch.ts) shares it. */
export const SLICE_MIN_CHARS = 4_000

export function shouldSlice(text: string, mode: string | undefined): boolean {
  return (
    sliceModeOf(mode) !== null &&
    text.length > SLICE_MIN_CHARS &&
    text.length <= STREAM_MIN_CHARS
  )
}

export type SlicedSurface =
  | { status: 'complete'; outcome?: SliceOutcome; fallback?: string }
  | { status: 'superseded' }
  | { status: 'failed' }

/**
 * Task 735: build the `mode` surface of the live editor from `text` in slices while `lock` holds it
 * (shared by the open in vditor-init.ts and the deferred build below). A refused or failed sliced
 * build falls back to the whole `setValue`; when that fails too the result is `failed` and the caller
 * keeps the surface locked, so a partial document can never be edited or posted. `replace`: the new blocks
 * take the place of the old ones slice by slice, for a surface the user sees (sliced-update.ts).
 */
export async function buildSlicedSurface(
  text: string,
  mode: SliceMode,
  lock: BuildLock,
  options: { replace?: boolean } = {},
): Promise<SlicedSurface> {
  const pub = window.vditor as unknown as Parameters<typeof sliceRender>[0]
  try {
    const outcome = await sliceRender(pub, mode, text, {
      isCurrent: () => lock.current,
      replace: options.replace,
    })
    return outcome.status === 'superseded'
      ? { status: 'superseded' }
      : { status: 'complete', outcome }
  } catch (error) {
    if (!lock.current) return { status: 'superseded' }
    // A SliceBuildError is a planned refusal (counted in the open metrics); anything else is a fault.
    if (!(error instanceof SliceBuildError)) reportError(error, 'sliced-build')
    try {
      pub.setValue(text)
      return {
        status: 'complete',
        fallback: error instanceof SliceBuildError ? error.reason : 'error',
      }
    } catch (restoreError) {
      reportError(restoreError, 'sliced-build-restore')
      innerVditor()?.[mode]?.element?.setAttribute('contenteditable', 'false')
      return { status: 'failed' }
    }
  }
}

// An outside change that arrived while the edit view was streaming in was kept, not applied; replay
// it now (as vditor-init's endStream does) so the view does not stay on stale text.
export function replayDeferredHostUpdate(): void {
  // Task 735: the host sent these for the text before that update.
  for (const write of sessionState.deferredHostWrites.splice(0))
    window.postMessage(write, '*')
  const deferred = sessionState.deferredHostUpdate
  sessionState.deferredHostUpdate = null
  if (deferred) window.postMessage(deferred, '*')
}

async function build(view: NonNullable<typeof sessionState.deferredEditView>) {
  reconstructing = true
  try {
    return await buildEditView(view)
  } finally {
    reconstructing = false
  }
}

async function buildEditView(
  view: NonNullable<typeof sessionState.deferredEditView>,
) {
  // Build from the text the first queued toggle started from; replay then walks to the current text.
  const start = view.history[0]?.before ?? view.text
  let lock: BuildLock | null = null
  const sliceMode = sliceModeOf(view.mode)
  if (sliceMode && shouldSlice(start, view.mode)) {
    // Task 735: the same sliced build as the open; the gate stays up through the replay and seed.
    const root = innerVditor()?.[sliceMode]?.element
    lock = acquireBuildLock(root)
    const built = await buildSlicedSurface(start, sliceMode, lock)
    // Superseded: a newer init owns the editor. Failed: the partial view stays locked (as below).
    if (built.status !== 'complete' || !lock.current) return true
    lock.endStreaming()
    resetHistory()
  } else if (start.length > STREAM_MIN_CHARS) {
    // A locked partial view stays as it is: nothing is replayed, seeded or posted from it.
    const complete = await streamBuild(start, view.mode)
    if (!complete) return true
    resetHistory()
  } else {
    sessionState.applyingExtensionUpdate = true
    try {
      ;(window.vditor as any).setValue(start, true)
    } finally {
      // The edit view's own input events settle on the next task, as for an outside update.
      setTimeout(() => {
        sessionState.applyingExtensionUpdate = false
      }, 0)
    }
  }
  try {
    for (const entry of view.history) replayCheckbox?.(entry)
    sessionState.editSync?.invalidate()
    sessionState.editSync?.startIncrementalSeed()
    // Task 733: the model session holds the host text, and after the replay the DOM shows it.
    sessionState.modelSession?.onEditDomComplete()
    // Task 735: a sliced build arms no after-render entry, which gives the unit history its base.
    if (lock) historyStoreOf(innerVditor())?.checkpoint()
  } finally {
    // Task 735: the view is complete; input typed during a sliced build is replayed now.
    lock?.release()
  }
  replayDeferredHostUpdate()
  return true
}

// The undo history starts fresh, as the small path's setValue(start, true) does.
// Without an Undo object (a partial host) the outer API stays the fallback.
// Task 735: the sliced open (vditor-init.ts) uses it too, so its Undo base is the complete document.
export function resetHistory(): void {
  const store = historyStoreOf(innerVditor())
  if (store) store.reset()
  else (window.vditor as any).clearStack?.()
}

/** Build the edit view once, when the user first leaves Preview. Resolves true when this call built
 *  it, false when it was already built (or never deferred). */
export function ensureEditView(): Promise<boolean> {
  if (inflight !== null) return inflight
  const view = sessionState.deferredEditView
  if (!view) return Promise.resolve(false)
  // Cleared first: from here an outside update takes the ordinary (or streaming-deferred) path.
  sessionState.deferredEditView = null
  inflight = build(view).finally(() => {
    inflight = null
  })
  return inflight
}

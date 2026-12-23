// Task 735 — the sliced IR <-> WYSIWYG switch.
//
// Vditor's `setEditMode` serialized the old surface, rendered the whole new one and laid it out in the
// task of the click (0.5 to 3.7 s on the measured documents). Here the patched `setEditMode`
// (`patchEditModeSliced`, media-src/esbuild-shared.mjs) hands the switch to `window.__vmdeSlicedSwitch`:
//
// - Click task: the text from edit-sync's cheap sources (`switchText`, else one `getValue`), the
//   build gate on the visible old surface (build-gate.ts, `modeSwitch`), and the cover: the new wrapper
//   is shown in flow under the old one, which keeps its width and is drawn over it (main.css). No
//   inherited property is set on either wrapper (switch design section 9: revealing a `visibility:
//   hidden` subtree restyled every descendant, 268 ms at factor 4).
// - Build tasks: the open's slice builder fills the new root (diagrams/sliced-render.ts), then the code
//   previews in budgeted groups. The editor's observers are held from the click and delivered one per
//   task before the commit, so no slice wakes every decorator over the document.
// - Commit task: the scroll anchor of the old surface, `setEditMode` again with the prebuilt flag (mode,
//   wrappers, after-render pass, `setPadding`, focus, toolbar, ToC, outline), the scroll write. The old
//   surface goes behind the new one; hiding it is the next task's work (79 ms at factor 16).
// - Then: the notice, mode report and persistence (editing/switch-events.ts), the old surface hidden,
//   the Undo entry, the observer records of the commit (held again), the surface proof, the gate released with the typed text.
//
// A second click during the build: the same target is ignored, the old mode cancels, Source cancels and
// takes Vditor's whole path from the intact old surface. A failure falls back to the whole path with
// the same text. A new init abandons the gate; the build stops at its next yield.
import { setEditMode } from 'vditor/src/ts/toolbar/EditMode'
import { processCodeRender } from 'vditor/src/ts/util/processCode'
import {
  removeStreamSpinner,
  showStreamSpinner,
} from '../chrome/prerender-overlay'
import {
  buildSlicedDom,
  macrotaskYield,
  SLICE_BUDGET_MS,
  SliceBuildError,
  type SliceLute,
  type SliceMode,
} from '../diagrams/sliced-render'
import { historyStoreOf } from '../editing/history-store'
import { beginSwitch } from '../editing/switch-events'
import { disarmAfterRenderUndoEntry } from '../editing/undo-boundaries'
import { captureEditScrollTransfer } from '../nav/preview-scroll-preserve'
import { innerVditor } from '../util/inner-vditor'
import { recordSwitchMetrics } from '../util/open-metrics'
import { writeSelection } from '../util/selection-write'
import { planSlices, type SliceUnit } from '../util/slice-plan'
import { spreadWholeUnitChanges } from '../util/unit-changes'
import { reportError } from '../util/webview-log'
import { holdMutationRecords } from '../util/wrap-hint-mark'
import { acquireBuildLock, type BuildLock, buildLocked } from './build-gate'
import {
  replayDeferredHostUpdate,
  SLICE_MIN_CHARS,
  shouldSlice,
  sliceModeOf,
} from './deferred-edit-view'
import { sessionState } from './editor-session-state'
import { framePace, nextFrame } from './frame-pace'

/** The Vditor internals the switch drives (`window.vditor.vditor`). */
export interface SwitchVditor {
  currentMode?: string
  lute?: SliceLute
  ir?: { element: HTMLElement }
  wysiwyg?: { element: HTMLElement }
  vmdePrebuilt?: string
}

type Pace = () => Promise<boolean>
type Deliver = (pace: Pace) => Promise<boolean>

export interface SlicedSwitchDeps {
  setEditMode(vditor: SwitchVditor, type: string, event: Event): void
  /** The whole serialization of the old surface (`window.vditor.getValue()`). */
  wholeText(): string
  /** Ends the current task (`macrotaskYield`). */
  yieldTask(): Promise<void>
  /** Waits for the next rendering opportunity: the frame work an observer scheduled runs first. */
  nextFrame(): Promise<void>
  renderPreview(preview: HTMLElement, vditor: SwitchVditor): void
  now(): number
}

const defaultDeps: SlicedSwitchDeps = {
  setEditMode: (vditor, type, event) =>
    setEditMode(vditor as unknown as IVditor, type, event),
  wholeText: () =>
    (window.vditor as unknown as { getValue(): string }).getValue(),
  yieldTask: macrotaskYield,
  nextFrame,
  renderPreview: (preview, vditor) =>
    processCodeRender(preview, vditor as unknown as IVditor),
  now: () => performance.now(),
}

/** The wrappers' state for the build: see main.css (Task 735 switch cover). */
interface Cover {
  old: HTMLElement
  next: HTMLElement
}

interface Flight {
  generation: number
  vditor: SwitchVditor
  from: SliceMode
  to: SliceMode
  text: string
  units: SliceUnit[]
  event: Event
  lock: BuildLock
  cover: Cover
  /** Ends `switchPending()`. */
  end: () => void
  phase: 'building' | 'settling' | 'done'
  /** A mode chosen while the committed switch settles; it is applied when the gate opens. */
  request?: { type: string; event: Event }
  /** Delivers the observer records held since the click. */
  deliver: Deliver
  delivered?: Promise<boolean>
}

const COVER_OLD = 'vmde-switch-old'
const COVER_NEW = 'vmde-switch-new'
const COVER_BEHIND = 'vmde-switch-behind'

function startCover(old: HTMLElement, next: HTMLElement): Cover {
  // Layout is clean at the click: the width costs no layout of its own. Inline declarations and not a
  // custom property: that is inherited, so it restyled the whole old surface (251 ms at factor 16).
  const width = old.offsetWidth
  // The new wrapper follows the old one in the flex row (WYSIWYG, Source, IR): the old one's margin
  // goes toward it, so both take the same box.
  const nextFirst =
    (old.compareDocumentPosition(next) & Node.DOCUMENT_POSITION_PRECEDING) !== 0
  old.style.setProperty('flex', `0 0 ${width}px`, 'important')
  old.style.setProperty(
    nextFirst ? 'margin-left' : 'margin-right',
    `${-width}px`,
  )
  old.classList.add(COVER_OLD)
  next.classList.add(COVER_NEW)
  next.setAttribute('aria-hidden', 'true')
  return { old, next }
}

/** The old surface behind the new one, still laid out: hiding it is the next task's work. */
function coverBehind(cover: Cover): void {
  cover.old.classList.add(COVER_BEHIND)
  cover.next.removeAttribute('aria-hidden')
}

function endCover(cover: Cover): void {
  cover.old.classList.remove(COVER_OLD, COVER_BEHIND)
  for (const property of ['flex', 'margin-left', 'margin-right'])
    cover.old.style.removeProperty(property)
  cover.next.classList.remove(COVER_NEW)
  cover.next.removeAttribute('aria-hidden')
}

const holdObservers = (): Deliver =>
  holdMutationRecords((error) => reportError(error, 'sliced-switch-observer'))

/** Ends the task once `SLICE_BUDGET_MS` is spent; false once the switch is no longer current. */
function budgeted(deps: SlicedSwitchDeps, isCurrent: () => boolean): Pace {
  let start = deps.now()
  return async () => {
    if (deps.now() - start >= SLICE_BUDGET_MS) {
      await deps.yieldTask()
      start = deps.now()
    }
    return isCurrent()
  }
}

const rootOf = (vditor: SwitchVditor, mode: SliceMode): HTMLElement | null =>
  vditor[mode]?.element ?? null

function holdReinitText(text: string): void {
  if (sessionState.lastInitMsg) sessionState.lastInitMsg.content = text
}

/** Vditor focuses the new root, and the browser then puts the caret at the document start. Here the root
 *  is decorated already: when the front matter shows as a table, its source is hidden, and the focus
 *  left no caret at all. The caret goes to the same place, which also reveals that source. */
function caretAtStart(root: HTMLElement): void {
  const doc = root.ownerDocument
  const selection = doc.getSelection()
  if (
    !selection ||
    (selection.rangeCount && root.contains(selection.anchorNode))
  )
    return
  const walker = doc.createTreeWalker(root, NodeFilter.SHOW_TEXT)
  for (let node = walker.nextNode(); node; node = walker.nextNode()) {
    if (node.parentElement?.closest('[contenteditable="false"], [data-render]'))
      continue
    writeSelection({
      anchorNode: node,
      anchorOffset: 0,
      focusNode: node,
      focusOffset: 0,
    })
    return
  }
}

export interface SlicedSwitch {
  /** `window.__vmdeSlicedSwitch`: true (taken), a string (this switch's text), undefined (upstream). */
  hook(
    vditor: SwitchVditor,
    type: string,
    event: Event,
  ): true | string | undefined
  /** True while a switch is building or settling. */
  busy(): boolean
}

export function createSlicedSwitch(
  deps: SlicedSwitchDeps = defaultDeps,
): SlicedSwitch {
  let active: Flight | null = null
  let generation = 0
  /** The text of a failed build, for the whole path it starts (the hook returns it). */
  let fallbackText: string | null = null

  const isCurrent = (flight: Flight) => () =>
    active === flight && flight.lock.current

  /** Delivers the held records once; on an abort without pauses (they may belong to the next editor). */
  const releaseRecords = (
    flight: Flight,
    pace: Pace = async () => false,
  ): Promise<boolean> => {
    if (!flight.delivered) flight.delivered = flight.deliver(pace)
    return flight.delivered
  }

  /** Stops a flight that will not commit: cover off, records out, the switch no longer pending. */
  const stop = (flight: Flight, outcome: 'cancelled' | 'superseded') => {
    if (flight.phase === 'done') return
    flight.phase = 'done'
    if (active === flight) active = null
    endCover(flight.cover)
    void releaseRecords(flight)
    flight.end()
    recordSwitchMetrics({ outcome, refusedInputs: flight.lock.refused })
  }

  const cancel = (flight: Flight) => {
    stop(flight, 'cancelled')
    // The old surface is intact and still current: typed text goes there.
    flight.lock.release()
  }

  const renderPreviews = async (
    flight: Flight,
    root: HTMLElement,
    pace: Pace,
  ): Promise<boolean> => {
    const previews = Array.from(
      root.querySelectorAll<HTMLElement>(
        `.vditor-${flight.to}__preview[data-render='2']`,
      ),
    )
    for (const preview of previews) {
      deps.renderPreview(preview, flight.vditor)
      // renderDomByMd's own step: the WYSIWYG source of a rendered preview is hidden.
      if (flight.to === 'wysiwyg')
        preview.previousElementSibling?.setAttribute('style', 'display:none')
      if (!(await pace())) return false
    }
    return true
  }

  /** The Undo entry of the switch, now instead of at Vditor's render timer after the gate opened: there,
   *  the caret marker it writes woke every decorator over the document (450 ms at factor 16). */
  const takeUndoEntry = (flight: Flight) => {
    if (disarmAfterRenderUndoEntry(flight.vditor))
      historyStoreOf(flight.vditor as never)?.checkpoint()
  }

  const settle = async (
    flight: Flight,
    spread: () => Promise<boolean>,
    deliver: Deliver,
  ) => {
    const current = () => flight.lock.current
    // After the notice and the mode report (editing/switch-events.ts runs them one task after the commit).
    await new Promise((resolve) => setTimeout(resolve, 0))
    endCover(flight.cover)
    await deps.yieldTask()
    try {
      if (current()) takeUndoEntry(flight)
      await deps.yieldTask()
      await deliver(framePace(current, deps))
    } catch (error) {
      // The new surface is complete: the switch ends without that step, never locked.
      reportError(error, 'sliced-switch-settle')
      void deliver(async () => false)
    }
    try {
      if (!current()) return
      // Last, while the gate still refuses or queues every other writer: only decorators wrote since
      // the commit, and their writes would drop the text again (edit-sync's proof observer).
      sessionState.editSync?.noteSurfaceText(flight.text)
      flight.lock.release()
      recordSwitchMetrics({
        outcome: 'committed',
        refusedInputs: flight.lock.refused,
        completeMs: deps.now(),
      })
      // Task 646: an outside change kept while the surface was built.
      replayDeferredHostUpdate()
    } finally {
      flight.phase = 'done'
      if (active === flight) active = null
      await spread()
    }
    const { request, vditor } = flight
    // Another editor or build may own the surface by now.
    if (
      request &&
      request.type !== vditor.currentMode &&
      !buildLocked() &&
      innerVditor() === (vditor as unknown)
    )
      deps.setEditMode(vditor, request.type, request.event)
  }

  const commit = (flight: Flight) => {
    const { vditor, to } = flight
    const next = rootOf(vditor, to)
    const transfer = captureEditScrollTransfer(to)
    coverBehind(flight.cover)
    // A model build that the switch starts announces the document to every decorator: one per task.
    const spread = spreadWholeUnitChanges(
      window,
      budgeted(deps, () => true),
    )
    // The commit's own small writes would wake every decorator in this task.
    const deliver = holdObservers()
    flight.phase = 'settling'
    flight.end()
    try {
      vditor.vmdePrebuilt = to
      deps.setEditMode(vditor, to, flight.event)
    } catch (error) {
      // Whichever mode is current now holds a complete document (the old one, or the prebuilt new
      // one), so the editor is unlocked rather than left dead.
      vditor.vmdePrebuilt = undefined
      reportError(error, 'sliced-switch-commit')
      endCover(flight.cover)
      flight.phase = 'done'
      if (active === flight) active = null
      void spread()
      void deliver(async () => false)
      const shown = sliceModeOf(vditor.currentMode)
      const root = shown && rootOf(vditor, shown)
      if (root) flight.lock.retarget(root)
      flight.lock.release()
      return
    }
    if (next) flight.lock.retarget(next)
    try {
      if (next) caretAtStart(next)
      transfer?.()
    } catch (error) {
      reportError(error, 'sliced-switch-place')
    }
    recordSwitchMetrics({ commitMs: deps.now() })
    void settle(flight, spread, deliver)
  }

  /** The whole path from the same text, the old surface intact (switch design section 5). */
  const fallBack = (flight: Flight, error: unknown) => {
    if (!(error instanceof SliceBuildError)) reportError(error, 'sliced-switch')
    stop(flight, 'superseded')
    recordSwitchMetrics({
      outcome: 'fallback',
      wholeReason: error instanceof SliceBuildError ? error.reason : 'error',
    })
    flight.vditor.vmdePrebuilt = undefined
    fallbackText = flight.text
    try {
      deps.setEditMode(flight.vditor, flight.to, flight.event)
    } catch (wholeError) {
      // Fail closed: the gate stays on, as for a failed open (deferred-edit-view.ts).
      reportError(wholeError, 'sliced-switch-whole')
      return
    } finally {
      fallbackText = null
    }
    const next = rootOf(flight.vditor, flight.to)
    if (next) flight.lock.retarget(next)
    flight.lock.release()
  }

  /** The build tasks; true when the new surface is complete and the switch still current. */
  const build = async (
    flight: Flight,
    current: () => boolean,
  ): Promise<boolean> => {
    await deps.yieldTask()
    if (!current()) return false
    const next = rootOf(flight.vditor, flight.to)
    const lute = flight.vditor.lute
    if (!next || !lute) throw new SliceBuildError('editor')
    // The same `setPadding` result the commit computes: the same width, the same formula.
    const old = rootOf(flight.vditor, flight.from)
    if (old) next.style.padding = old.style.padding
    const metrics = await buildSlicedDom(
      lute,
      flight.to,
      next,
      flight.text,
      flight.units,
      { isCurrent: current, now: deps.now, yieldTask: deps.yieldTask },
    )
    if (!metrics || !current()) return false
    recordSwitchMetrics({
      units: metrics.units,
      tasks: metrics.tasks,
      maxSliceMs: metrics.maxTaskMs,
    })
    if (!(await renderPreviews(flight, next, budgeted(deps, current))))
      return false
    await deps.yieldTask()
    return (await releaseRecords(flight, framePace(current, deps))) && current()
  }

  const run = async (flight: Flight) => {
    const current = isCurrent(flight)
    // As for the open: progress once the total passes 1 s. The old surface stays readable under it.
    const progress = setTimeout(showStreamSpinner, 1000)
    try {
      if (await build(flight, current)) commit(flight)
    } catch (error) {
      if (current() && flight.phase === 'building') fallBack(flight, error)
      else reportError(error, 'sliced-switch')
    } finally {
      clearTimeout(progress)
      removeStreamSpinner()
      if (flight.phase === 'building') stop(flight, 'superseded')
      void releaseRecords(flight)
    }
  }

  const start = (
    vditor: SwitchVditor,
    from: SliceMode,
    to: SliceMode,
    event: Event,
  ): true | string | undefined => {
    const old = rootOf(vditor, from)
    const next = rootOf(vditor, to)
    if (!old?.parentElement || !next?.parentElement || !vditor.lute)
      return undefined
    // Small surfaces keep Vditor's whole path unchanged (requirement 3); the estimate reads no Markdown.
    if ((old.textContent?.length ?? 0) <= SLICE_MIN_CHARS) return undefined
    const taken = sessionState.editSync?.switchText() ?? null
    const text = taken?.text ?? deps.wholeText()
    const source = taken?.source ?? 'whole'
    recordSwitchMetrics(
      { from, to, switchTextSource: source, clickMs: deps.now() },
      true,
    )
    const plan = shouldSlice(text, to) ? planSlices(text) : null
    if (plan?.kind !== 'sliced') {
      // The whole path renders the text already taken: no second serialization (decision D4).
      recordSwitchMetrics({
        plan: 'whole',
        wholeReason: plan?.reason ?? 'size',
      })
      return text
    }
    recordSwitchMetrics({ plan: 'sliced' })
    // A re-init while the gate is up reads this text (bridge/message-router.ts), not the one of the open.
    holdReinitText(text)
    const lock = acquireBuildLock(old, { modeSwitch: true })
    const deliver = holdObservers()
    // The new root still holds its last visit; the cover would lay all of it out (890 ms at factor 16).
    next.replaceChildren()
    const flight: Flight = {
      generation: ++generation,
      vditor,
      from,
      to,
      text,
      units: plan.units,
      event,
      lock,
      cover: startCover(old.parentElement, next.parentElement),
      end: beginSwitch(),
      phase: 'building',
      deliver,
    }
    active = flight
    void run(flight)
    return true
  }

  /** A mode choice while a switch is in flight (switch design section 5). */
  const secondClick = (
    flight: Flight,
    vditor: SwitchVditor,
    type: string,
    event: Event,
  ): true | undefined => {
    if (flight.phase !== 'building') {
      flight.request = { type, event }
      return true
    }
    if (type === flight.to) return true
    cancel(flight)
    // Back to the old mode: it is still current, nothing to switch. Source: Vditor's whole path.
    return type === vditor.currentMode ? true : undefined
  }

  return {
    busy: () => active !== null,
    hook(vditor, type, event) {
      if (fallbackText !== null) return fallbackText
      if (active) return secondClick(active, vditor, type, event)
      const from = sliceModeOf(vditor.currentMode)
      const to = sliceModeOf(type)
      if (!from || !to || from === to || editorBusy()) return undefined
      return start(vditor, from, to, event)
    },
  }
}

/** Another build or an outside update owns the surface: Vditor's whole path, as before. */
const editorBusy = (): boolean =>
  buildLocked() ||
  sessionState.streaming ||
  sessionState.surfaceBuilding ||
  sessionState.applyingExtensionUpdate ||
  sessionState.deferredEditView !== null

interface SwitchWindow {
  __vmdeSlicedSwitch?: SlicedSwitch['hook']
}

/** Install `window.__vmdeSlicedSwitch` (boot/finish-init.ts); returns the uninstall. */
export function installSlicedSwitch(
  win: Window = window,
  deps: SlicedSwitchDeps = defaultDeps,
): () => void {
  const slot = win as Window & SwitchWindow
  const sliced = createSlicedSwitch(deps)
  const hook = sliced.hook
  slot.__vmdeSlicedSwitch = hook
  return () => {
    if (slot.__vmdeSlicedSwitch === hook) delete slot.__vmdeSlicedSwitch
  }
}

import type { InitPayload } from './init-payload'
import { historyStoreOf } from '../editing/history-store'
import type { Disposables } from '../util/disposables'
import { innerVditor } from '../util/inner-vditor'
import { activeModeElement } from '../util/source-map'
import { observePreviewDiffMarkers } from '../chrome/diff-markers'
import { fixResponsiveTables } from '../chrome/responsive-tables'
import { installTableColumnResize } from '../chrome/table-resize'
import { handleToolbarClick } from '../chrome/toolbar-actions'
import { fixPanelHover } from '../util/utils'
import { fixTableIr } from '../editing/fix-table-ir'
import { provideReplayTableSource } from '../editing/table-actions'
import { installTableCellSelection } from '../editing/table-cell-selection'
import { installTableWysiwygControls } from '../editing/table-wysiwyg-controls'
import { installNativePopoverPlacement } from '../chrome/native-popover-position'
import { setupOutlineFlash } from '../nav/outline'
import { installOutlineKeyboard, outlineTipAt } from '../nav/outline-keyboard'
import { installOutlineViewportSync } from '../nav/outline-viewport-sync'
import { setupOutlineResize } from '../nav/outline-resize'
import { installOutlineState } from '../nav/outline-state'
import { sessionState } from './editor-session-state'
import { installOutlineReorder } from '../nav/outline-reorder'
import { installSectionHoist } from '../nav/section-hoist'
import {
  installSectionFold,
  storedFrontMatterFold,
  storeFrontMatterFold,
} from '../nav/section-fold'
import { installSectionIndent } from '../nav/section-indent'
import { installReadingPosition } from '../nav/reading-position'
import {
  installUndoBoundaries,
  preparePendingHistory,
} from '../editing/undo-boundaries'
import { installPreviewMorph } from '../editing/preview-morph'
import { installPreviewState } from '../editing/preview-state'
import { installPreviewTaskCheckboxes } from '../editing/preview-task-checkboxes'
import {
  persistAndReportMode,
  reportEditorMode,
} from '../chrome/toolbar-actions'
import {
  installSwitchCommitHook,
  onSwitchSettled,
} from '../editing/switch-events'
import { installSlicedSwitch } from './sliced-switch'
import { setupSplitScrollSync } from '../nav/split-scroll-sync'
import { setupPreviewScrollPreserve } from '../nav/preview-scroll-preserve'
import {
  installCalloutAuthoringControls,
  observeCallouts,
} from '../editing/callouts'
import type { FrontMatterParseResult } from '../../../src/shared/front-matter'
import {
  type FrontMatterDeps,
  installFrontMatterFold,
  observeFrontMatter,
} from '../editing/front-matter-table'
import { observeDetails } from '../editing/details'
import { installSnippetHintUndoBoundary } from '../editing/snippet-templates'
import { installDetailsToggleControls } from '../editing/details-toggle'
import { observeCaretLink } from '../links/caret-link-decorate'
import { installLinkTooltips } from '../links/link-tooltip'
import { observeBareUrls } from '../links/bare-url-decorate'
import { observeCodeRefs } from '../links/code-ref-decorate'
import { observeGithubColorLiterals } from '../editing/github-color-literals'
import { observeDiagramZoom } from '../diagrams/diagram-zoom'
import { observeDiagramControls } from '../diagrams/diagram-controls'
import {
  observeHtmlComments,
  observePreviewComments,
} from '../editing/html-comment'
import { observeSvgDataImagePreviews } from '../editing/svg-data-image-adapter'
import { observeHtmlInlineFormattingReaders } from '../editing/html-subscript'
import { installHtmlInlineFormattingControls } from '../editing/html-subscript-command'
import {
  installGithubFencedMathInsertion,
  installGithubInlineMathInsertion,
} from '../editing/math-insertion'
import { installIdInsertion } from '../editing/id-insertion'
import {
  installInlinePictureInsertion,
  observeInlinePictures,
} from '../editing/inline-picture'
import { observeCodeSource } from '../editing/code-source'
import { resolveWrapHintsMinLastPiece } from '../../../src/shared/theme-registry'
import { installWrapHints } from '../editing/wrap-hint-engine'
import {
  ensureHljsLoaded,
  observeWysiwygCodeHighlight,
  wrapLuteFlatten,
} from '../editing/wysiwyg-code-highlight'
import { installEditCounters } from '../testing/edit-counters'
import { observeTrailingParagraph } from '../editing/gap-paragraph'
import { installDiagramZoomGate } from '../diagrams/diagram-zoom-gate'
import { installGatedDiagramZoomKeys } from '../diagrams/diagram-zoom-keys-gated'
import { installListBackspace } from '../editing/list-backspace'
import { installListAutoRenumber } from '../editing/list-normalize'
import { installToolbarFlow } from './toolbar-flow-install'
import {
  installEditViewBuildOnLeave,
  installPreviewMemory,
  previewButton,
} from '../chrome/open-preview'
import { installPreviewCaretRestore } from '../editing/preview-caret'
import { installToolbarMenuPosition } from '../chrome/toolbar-menu-position'
import { installToolbarRowHover } from '../chrome/toolbar-row-hover'
import { installHoverTips } from '../chrome/hover-tip'
import { installEmojiPicker } from '../editing/emoji-picker'
import { installCalloutPopoverKeys } from '../editing/callout-popover-keys'
import {
  installFormatWordExpand,
  installFindReplace,
  installStructuralSelection,
} from '../editing/selection-scope'
import { installDiagramRuntime } from '../diagrams/diagram-runtime'
import { disposeDiagramRethemeGate } from '../diagrams/diagram-retheme'
import {
  flushPendingEditorRespin,
  installEditActivity,
  isSettleRespinning,
} from '../editing/edit-activity'
import {
  installUnitSpin,
  setDefinitionContextProvider,
  type UnitSpinDeps,
  type UnitSpinResult,
} from '../editing/unit-spin'
import { installCaretBlockRendering } from '../editing/caret-block-rendering'
import { installUnitHistory } from '../editing/unit-history'
import { placeInitialCaret } from '../editing/initial-caret'
import { installDblclickWordSelectFix } from '../editing/dblclick-word-select'
import { installIrWholeDocumentEdit } from '../editing/ir-whole-document-edit'
import { installSvSelectionEdit } from '../editing/sv-selection-edit-dom'
import { markEditorReady, recordE2ESwitches } from '../testing/e2e-readiness'
import { VDITOR_SINGLE_SELECTION_WRITE } from '../util/selection-write'
import { isCompositionActive } from '../util/caret-gesture'
import { installMutationRecordProbe } from '../util/mutation-impact'
import { installVditorHistoryCoupling } from '../editing/undo-keybind'
import { bindUndoSnapshotNeutral } from '../editing/undo-snapshot-neutral'
import { installScreenReaderSemantics } from '../util/screen-reader'
import { observeLinkLikeSemantics } from '../links/link-like-semantics'
import { observeDiagramSemantics } from '../diagrams/diagram-semantics'
import { installWebviewContext } from '../chrome/webview-context'
import { installSelectionBubble } from '../editing/selection-bubble'
import { installLinkPopover } from '../editing/link-popover'
import { reportError } from '../util/webview-log'
import { loadScript } from '../util/load-script'
import {
  DEFINITION_UNITS,
  provideUnitFeed,
  SOURCE_UNITS,
  unitFeedOf,
  unitModeOf,
  WYSIWYG_UNITS,
} from '../util/unit-changes'
import {
  currentBlockProjection,
  installBlockHandleLayer,
  resolveBlockHandleUnits,
} from '../nav/block-handle'
import { createSourceBlockIndex } from '../nav/source-block-index'
import {
  spinDefinitionHtml,
  spinFootnoteHtml,
  stripDefinitionContext,
} from '../bridge/definition-units'
import { modelBlockUnits } from '../bridge/model-block-units'
import { createUnitFeed, installUnitFeedStats } from '../bridge/unit-feed'
import { installSourceInputHooks } from '../editing/sv-input-spin'
import {
  type ModeLute,
  spinCellHtml,
  spinListItemHtml,
  spinListItemsHtml,
  type SpinLute,
  spinLuteOf,
} from '../bridge/unit-lute'
import {
  cancelPendingBlockActions,
  requestBlockAction,
  acquireBlockActionAuthority,
} from '../editing/block-action-client'
import {
  bindBlockTransformSource,
  requestBlockTransformOptionsAtSource,
} from '../editing/block-transform-command'
import {
  bindRewrapSource,
  hasRewrapDocumentHistoryTransition,
} from '../editing/rewrap-command'

interface FinishInitDeps {
  /** Task 735: leave `markEditorReady` to the caller (the sliced open marks it at lock release). */
  holdReady?: boolean
  /** The shared observer registry — every observer below registers through it so a
   *  re-init disposes the previous instance (task 152 item 2). */
  observers: Disposables
  /** Resolved Vditor asset cdn (for the lazy hljs load). */
  cdn: string
  /** Post the active large-doc helper set to the host (status-bar marker). */
  reportDocMode: () => void
  /** Exact live Markdown authority; large IR documents reuse Task 529/69 incremental state.
   * `null` when the webview owns no exact source (Task 607). */
  snapshotExactMarkdown: () => string | null
  /** Exact bytes plus the rendered serialization from one serializer run (Task 574). */
  snapshotPair: () => { exact: string | null; rendered: string }
  snapshotRevision: () => object | undefined
  /** Task 643: true while the edit view has not been built (Preview-first open). */
  editViewDeferred?: () => boolean
  /** Task 643: build the deferred edit view (the first time the user leaves Preview). */
  ensureEditView?: () => Promise<boolean>
  /** Start one background exact-authority request (Task 607); its result advances the revision.
   * The promise settles with the reply (`null` when it was not adopted). */
  acquireExactAuthority?: () => Promise<unknown> | undefined
  /** Task 630: the action variant for exact actions that plan on the acquired bytes. It settles
   * typing first (unlike the background variant above) and resolves `null` when no proof of the
   * live rendering exists; `publish: true` is for actions whose DOM change fires a trusted input. */
  acquireActionAuthority?: (opts?: {
    publish?: boolean
  }) => Promise<{ exact: string; rendered: string } | null>
  /** Tell edit-sync about DOM changes it did not schedule (undo/redo transitions). */
  markEditorChange?: () => void
  /** Task 733: tell the text model an Undo or Redo transition changed the document. */
  onHistoryTransition?: () => void
  /** Post a still-scheduled edit before an Undo/Redo transition (Task 601). */
  flushHistoryInput?: (options?: {
    recordedEntry?: boolean
  }) => boolean | 'deferred'
  /** Whether a boundary's state renders like the text the host holds (Task 628). */
  equivalentToHost?: (markdown: string) => boolean
  /** The document text in the form edit posts use, for history messages (Task 602). */
  historyText?: () => string
  /** Task 700: serialize a saved history snapshot, for a base endpoint recognized by value. */
  historySnapshotText?: (mode: string, html: string) => string | undefined
  /** Task 700: the host revision the webview applied last, named on a history base. */
  hostRevision?: () => number | undefined
  setApplying: (value: boolean) => void
  /** `before` names the host bytes the edit replaces (default: the owned base); `rollback`
   * restores what an action changed besides the DOM when the host refuses (`false` keeps the DOM). */
  postExact: (
    markdown: string,
    opts?: { before?: string; rollback?: { restore(): void } | false },
  ) => void
}

// Non-visual editor wiring that needs the fully-built editor DOM (task 152 item 1,
// extracted from main.ts). Runs once per (re-)init — for the streaming path, only after
// the whole document is streamed in. main.ts owns the editor instance + the observer
// registry + the edit-sync controller; they're injected via deps.
// The observers bound to the Preview toolbar button (tasks 651, 652, 643).
function installPreviewToggleObservers(
  observers: Disposables,
  button: HTMLElement | undefined,
  ensureEditView: (() => Promise<boolean>) | undefined,
): void {
  if (!button) return
  // Task 651: store the Preview state when the user toggles it (not for rule-driven opens).
  observers.set('preview-memory', installPreviewMemory(button))
  // Task 643: leaving Preview builds the edit view that a Preview-first open deferred.
  if (ensureEditView)
    observers.set(
      'preview-edit-view',
      installEditViewBuildOnLeave(button, ensureEditView),
    )
  // Task 652: give the editor selection back when Preview is turned off.
  observers.set('preview-caret', installPreviewCaretRestore(button))
}

// Task 643: an empty, not-yet-built edit view has no history base worth posting. Task 700 (G2):
// neither does the edit view's reconstruction from a Preview-first open, whose first entry is the
// pre-checkbox text while the host may already hold the final checkbox state. The message carries
// an ID and the applied host revision, never document text.
function postHistoryBase(
  editViewDeferred: (() => boolean) | undefined,
  hostRevision: (() => number | undefined) | undefined,
  mode: string,
  baseId: string,
): void {
  if (editViewDeferred?.()) return
  window.vscode?.postMessage({
    command: 'history-base',
    mode,
    baseId,
    revision: hostRevision?.(),
  })
}

/** Q-46: bullet and task items spin alone; ordered items keep the block spin (spinUnit checks the list tag). */
const LIST_ITEM_UNIT_SPIN = true

type UnitSpinStats = { spun: number } & Partial<Record<string, number>>

// The live wrapped Lute, read at call time (the wrappers are installed on it at init). The InnerVditor
// type lists no spin method, so it is narrowed here.
// Task 733 / 013: the spin entry of the served mode (SpinVditorDOM in WYSIWYG); allocation-free per call.
const liveSpinLute = (): SpinLute | undefined => {
  const inner = innerVditor()
  const mode = unitModeOf(inner?.currentMode)
  return inner?.lute && mode
    ? spinLuteOf(inner.lute as unknown as ModeLute, mode)
    : undefined
}
const NO_LUTE: UnitSpinResult = { kind: 'refused', reason: 'shape' }

/**
 * Task 733 / 009: an undo boundary publishes through the text model instead of serializing the
 * document. Read at call time (inside the boundary's timeout): true after one edit-sync flush when
 * the IR model can publish a delta; false (the boundary keeps its serialization) during a
 * composition or while a rewrap-document history transition waits for its exact replay in `input()`.
 */
function publishBoundaryNow(): boolean {
  const inner = innerVditor()
  if (!inner) return false
  if (modeComposingLock() || isCompositionActive()) return false
  if (hasRewrapDocumentHistoryTransition(inner)) return false
  const editSync = sessionState.editSync
  if (!editSync || sessionState.modelSession?.canPublishDelta() !== true)
    return false
  editSync.flush()
  return true
}

/**
 * Task 733 / 005: provides the unit feed of the IR model session to consumers outside `bridge`
 * (`util/unit-changes`). Only the session this init saw counts; a replaced session is cleared by
 * the re-init that follows. Returns the removal.
 */
function installUnitFeed(): () => void {
  const session = sessionState.modelSession
  const editSync = sessionState.editSync
  // Task 733 / 013: the feed follows the served root (IR, or WYSIWYG with WYSIWYG units); it is created
  // whatever mode is shown, and `isLive()` is false while the model serves no mode.
  const root = servedRoot() ?? innerVditor()?.ir?.element ?? null
  if (!session || !editSync || !root) return () => undefined
  const feed = createUnitFeed(session, editSync, {
    isComposing: () => modeComposingLock() || isCompositionActive(),
    root: servedRoot,
  })
  provideUnitFeed(window, feed)
  const stopStats = window.__vmdeE2EReadiness
    ? installUnitFeedStats(window)
    : undefined
  return () => {
    stopStats?.()
    // A newer init may already have provided its own feed: clear only ours.
    if (unitFeedOf(window) === feed) provideUnitFeed(window, undefined)
  }
}

/**
 * Task 733 / 015 (R-1): tells edit-sync of every user switch (see `EditSync.noteModeSwitch`). Task 735:
 * in the task after the switch's commit (editing/switch-events.ts), which a sliced switch reaches tasks
 * after the click, and before the mode report and persistence (order 1), so a reader of the report
 * finds edit-sync rebaselined. Returns the uninstall.
 */
export function installModeSwitchNotice(): () => void {
  const offNotice = onSwitchSettled((commit) => {
    if (commit.user) sessionState.editSync?.noteModeSwitch()
  }, 0)
  const offReport = onSwitchSettled((commit) => {
    if (commit.user) persistAndReportMode()
  }, 1)
  return () => {
    offNotice()
    offReport()
  }
}

/** Task 733 / 045: see `installSourceEditSignals`. */
export interface SourceEditSignalsOptions {
  /** An `input` of the active editor (boot/main.ts `isActiveEditorInput`); a toolbar dialog's is not. */
  isEditorInput(event: Event): boolean
}

/** Task 733 / 045: a Source composition start, the evidence its end may use (Q-289). */
interface SourceCompositionStart {
  root: Element
  block: Element
  text: string
  inputs: number
}

/**
 * Task 733 / 045: a Source start that gives no evidence (a selection, a caret outside its root, or a
 * second start before an end). Its root lets its own end retire it, in every mode.
 */
interface AmbiguousSourceStart {
  root: Element
  ambiguous: true
}

/**
 * Task 733 / 045 (F2): the user-input mark of every editor `input` and the two Source hooks.
 * Vditor's Source handlers render the preview synchronously, before any document bubble listener, and
 * the preview reads the exact source.
 * - The mark (`EditSync.markUserInput(event.isTrusted)`) is made once per dispatch. A Source input is
 *   marked in the capture phase, before Vditor's target handler renders, so a trusted edit keeps its
 *   pre-edit bytes for the one-span rebase (Task 607, Q-284). Any other editor input (IR, WYSIWYG, or a
 *   Source input whose capture found no controller) is marked in the bubble phase, as before. A per-event
 *   record lets the bubble skip what capture marked: nested inputs count once each, and every dispatch
 *   first drops a record an earlier dispatch of the same event object left (a stopped event dispatched
 *   again).
 * - `window.__vmdeSourceRenderEdit` is called by the patched Source `processAfterRender` before
 *   `preview.render` for an edit-driven render (`patchSvRenderEditSignal`), so edit-sync hears of every
 *   edit, including those without an `input` event: toolbar list, check and quote, Enter, Paste Plain and
 *   `compositionend` (Q-283).
 * - `window.__vmdeSourceCompositionEnd(event)` is called by Vditor's own Source `compositionend` handler
 *   (`patchSvCompositionEndRebuild`) before its rebuild. It answers false only for a composition that
 *   changed nothing, and the handler then skips the rebuild: no re-spin, no render, no post, and the
 *   pending Task 601 checkpoint of an earlier edit stays armed (Q-285 b). Evidence (Q-286, Q-289): the
 *   Source `compositionstart` of a collapsed caret in the current Source root records the caret's block
 *   (or the root, for a caret on the root itself), its text and the Source input count; a selection, a
 *   caret outside the current root, or a second start before an end records no evidence. The next Source
 *   `compositionend` takes that record as its own evidence, keyed by the end event object, at window
 *   capture; each observed dispatch first drops any evidence of that object. This listener is the first
 *   window-capture `compositionend` listener (boot/main.ts registers it first; Q-290). Vditor's handler
 *   uses only the evidence of the event it handles, and only when no Source input was counted since the
 *   start (up to this decision), the root is still the current Source root and contains the block, and
 *   the block's text is unchanged. Any other end (unmatched, displaced, nested, overlapping, or of a dialog
 *   or IR) has no evidence and rebuilds. Q-288 (residual
 *   risk R7): an equal-text structural change inside the block without an input is not checked.
 * No subtree observer (test/backend/observer-registry.test.ts). The session is read at call time, so a
 * re-init's edit-sync counts. Returns the uninstall.
 */
export function installSourceEditSignals(
  options: SourceEditSignalsOptions,
): () => void {
  const { isEditorInput } = options
  const marked = new WeakSet<Event>()
  // Source editor inputs seen so far; a start records the count, its end's handler compares it.
  let sourceInputs = 0
  // The latest Source start not yet taken by an end.
  let pending: SourceCompositionStart | AmbiguousSourceStart | null = null
  const evidence = new WeakMap<Event, SourceCompositionStart>()
  const sourceRoot = (): Element | null =>
    innerVditor()?.currentMode === 'sv'
      ? (innerVditor()?.sv?.element ?? null)
      : null
  const sourceEvent = (event: Event): Element | null => {
    const root = sourceRoot()
    return root && isEditorInput(event) ? root : null
  }
  const onCaptureInput = (event: Event): void => {
    marked.delete(event)
    if (!sourceEvent(event)) return
    sourceInputs++
    const sync = sessionState.editSync
    if (!sync) return
    sync.markUserInput(event.isTrusted)
    marked.add(event)
  }
  const onBubbleInput = (event: Event): void => {
    if (!isEditorInput(event) || marked.delete(event)) return
    sessionState.editSync?.markUserInput(event.isTrusted)
  }
  // The evidence a Source start gives: its caret's block (or the root) and text, or none.
  const startRecord = (
    root: Element,
  ): SourceCompositionStart | AmbiguousSourceStart => {
    const selection = getSelection()
    if (!selection?.isCollapsed || !selection.anchorNode)
      return { root, ambiguous: true }
    const node = selection.anchorNode
    const element = node instanceof Element ? node : node.parentElement
    // Only a caret inside the current Source root at start time is evidence (no foreign caret, and no
    // root fallback for one).
    if (!element || !root.contains(element)) return { root, ambiguous: true }
    const inner = element.closest('[data-block]')
    const block = inner && root.contains(inner) ? inner : root
    return { root, block, text: block.textContent ?? '', inputs: sourceInputs }
  }
  const onCompositionStart = (event: Event): void => {
    const root = sourceEvent(event)
    if (!root) return
    // Overlapping starts before an end are ambiguous (Q-289): that end rebuilds.
    const overlapping = pending !== null
    pending = overlapping ? { root, ambiguous: true } : startRecord(root)
  }

  // An end on the pending start's own Source surface, even while that surface is inactive.
  const ownsPendingStart = (event: Event): boolean =>
    pending !== null &&
    event.target instanceof Node &&
    pending.root.contains(event.target)
  const onCompositionEndCapture = (event: Event): void => {
    // Each observed dispatch starts without evidence, in every mode: a re-dispatched end object never
    // reuses the old.
    evidence.delete(event)
    if (!sourceEvent(event)) {
      // Source inactive: the end still retires its own pending start, an ambiguous one too; a dialog
      // or IR end, or an end on another surface, leaves it.
      if (ownsPendingStart(event)) pending = null
      return
    }
    if (pending && !('ambiguous' in pending)) evidence.set(event, pending)
    pending = null
  }
  const onCompositionEnd = (event?: Event): boolean => {
    const start = event ? evidence.get(event) : undefined
    if (event) evidence.delete(event)
    return !(
      start &&
      start.inputs === sourceInputs &&
      start.root === sourceRoot() &&
      start.root.contains(start.block) &&
      start.block.textContent === start.text
    )
  }
  const onRender = (): void => sessionState.editSync?.noteSourceEdit()
  document.addEventListener('input', onCaptureInput, true)
  document.addEventListener('input', onBubbleInput)
  window.addEventListener('compositionstart', onCompositionStart, true)
  window.addEventListener('compositionend', onCompositionEndCapture, true)
  window.__vmdeSourceRenderEdit = onRender
  window.__vmdeSourceCompositionEnd = onCompositionEnd
  return () => {
    document.removeEventListener('input', onCaptureInput, true)
    document.removeEventListener('input', onBubbleInput)
    window.removeEventListener('compositionstart', onCompositionStart, true)
    window.removeEventListener('compositionend', onCompositionEndCapture, true)
    pending = null
    if (window.__vmdeSourceRenderEdit === onRender)
      delete window.__vmdeSourceRenderEdit
    if (window.__vmdeSourceCompositionEnd === onCompositionEnd)
      delete window.__vmdeSourceCompositionEnd
  }
}

declare global {
  interface Window {
    /** Task 733 / 045: called by the patched Source `processAfterRender` (`patchSvRenderEditSignal`). */
    __vmdeSourceRenderEdit?(): void
    /**
     * Task 733 / 045: called by Vditor's patched Source `compositionend` handler
     * (`patchSvCompositionEndRebuild`); false skips the rebuild of a composition that changed nothing.
     */
    __vmdeSourceCompositionEnd?(event: Event): boolean
    /** 036 core C2 (R4.3): called first by the patched `setEditMode` (`patchBeforeEditMode`). */
    __vmdeBeforeEditMode?(vditor: unknown, type: string, user: boolean): void
    /**
     * 036 core C4 (M1, Q-269): the admission of an editor command's write during a replay
     * (`installReplayAdmission`); `prepare` renders the endpoint groups first. False: refused, counted.
     */
    __vmdeReplayAdmit?(prepare: boolean): boolean
  }
}

/**
 * 036 core C4 (M1, Q-269): the admission an editor command runs before its DOM write during a replay: the
 * endpoint groups render (`prepare`), then `replayAcceptsInput` reads the selection; the command calls it
 * again, without `prepare`, immediately before the write. True outside a replay; an abandoned replay
 * without its logical text refuses. A refusal is counted `replayInputRefused`. Returns the uninstall.
 */
export function installReplayAdmission(): () => void {
  const admit = (prepare: boolean): boolean => {
    const session = sessionState.modelSession
    if (!session) return true
    if (!session.replayLive()) return !session.editsRefused()
    const event = new Event('paste', { cancelable: true })
    if (prepare) {
      session.beforeReplayInput(event)
      if (event.defaultPrevented) return false
    }
    const selection = document.getSelection()
    const anchorNode = selection?.anchorNode
    const focusNode = selection?.focusNode
    if (
      anchorNode &&
      focusNode &&
      session.replayAcceptsInput({
        startContainer: anchorNode,
        endContainer: focusNode,
      })
    )
      return true
    session.refuseReplayInput(event)
    return false
  }
  window.__vmdeReplayAdmit = admit
  return () => {
    if (window.__vmdeReplayAdmit === admit) delete window.__vmdeReplayAdmit
  }
}

/**
 * 036 core C2 (R4.3): the hook the patched Vditor `setEditMode` calls first (`patchBeforeEditMode`,
 * esbuild-shared.mjs), before it reads the Markdown and changes the surface. A user switch (toolbar,
 * chord, command: `user` true) to another mode posts the outstanding user edits while IR, the host epoch
 * and the publisher are live. A programmatic switch with given Markdown is host-driven and flushes
 * nothing. Returns the uninstall.
 */
export function installBeforeEditMode(): () => void {
  const hook = (vditor: unknown, type: string, user: boolean): void => {
    if (!user || type === (vditor as { currentMode?: string })?.currentMode)
      return
    sessionState.modelSession?.flushUserEdits()
    window.__vmdeUnitHistory?.leaving?.(vditor)
  }
  window.__vmdeBeforeEditMode = hook
  return () => {
    if (window.__vmdeBeforeEditMode === hook) delete window.__vmdeBeforeEditMode
  }
}

/**
 * Task 004: installs the IR unit history engine (`window.__vmdeUnitHistory`, consumed by the patched
 * Vditor `Undo` class and by the history store). The model session and the delta publisher are read at
 * call time through `sessionState`; only the instance this init subscribed to counts, and only in IR.
 * The old engine keeps running when the port is absent (no live session or no delta publisher).
 */
/**
 * Task 733 / 036 (step C, fix design 2.6): a programmatic insert (`insertValue`: toolbar, drop upload,
 * paste from the host) during a replay is handled at the editor API entry as a keyboard paste: its
 * endpoint groups render and its intent is captured before it writes. Returns the uninstall.
 */
export function installReplayInsertHook(): () => void {
  const editor = window.vditor as
    | { insertValue?: (value: string, render?: boolean) => void }
    | undefined
  const original = editor?.insertValue
  if (!editor || !original)
    return () => {
      // Nothing was installed.
    }
  editor.insertValue = function (value, render) {
    const session = sessionState.modelSession
    // 036 core C4 (M1): one cancelable event per insert, so a refusal is seen on it.
    const paste = new Event('paste', { cancelable: true })
    // H2 fix design rev2 (review point 4): after a mismatch every edit is refused before it reaches the DOM.
    if (session?.editsRefused?.()) return
    if (session?.replayLive()) {
      // 036 core C4 (M1, R2.1): prepare the endpoint, admit, then recheck right before the write.
      session.beforeReplayInput(paste)
      const selection = document.getSelection()
      if (
        paste.defaultPrevented ||
        (selection?.anchorNode &&
          selection.focusNode &&
          !session.replayAcceptsInput({
            startContainer: selection.anchorNode,
            endContainer: selection.focusNode,
          }))
      ) {
        if (!paste.defaultPrevented) session.refuseReplayInput(paste)
        return
      }
    }
    return original.call(this, value, render)
  }
  return () => {
    if (editor.insertValue !== original) editor.insertValue = original
  }
}

function installUnitHistoryHook(): () => void {
  const sessionAtInit = sessionState.modelSession
  const liveSession = () => {
    const session = sessionState.modelSession
    return session &&
      session === sessionAtInit &&
      sessionState.deltaSync &&
      (unitModeOf(innerVditor()?.currentMode) !== undefined ||
        (SOURCE_UNITS && innerVditor()?.currentMode === 'sv'))
      ? session
      : undefined
  }
  return installUnitHistory(window, {
    port: () => liveSession()?.historyPort(),
    liveMode: () => liveSession()?.liveMode(),
    publishHistory: (kind, steps, exactId) => {
      // Task 733 / 036 (step C, fix design 2.6): during a replay the typing goes out first, so a
      // superseding move follows it; an untagged move is reserved and posted against `L`.
      // 036 core C4 (R35.1): the transition wrapper already drained the user mutations before the move,
      // so the reserved history delta carries the restoration only.
      const session = liveSession()
      if (session?.replayLive() && exactId === undefined)
        return session.publishReplayHistory(kind, steps)
      return (
        sessionState.deltaSync?.publishHistory(kind, steps, exactId) ??
        'nothing'
      )
    },
    // Task 733 / 036: an evicted Find pair takes the Task 685 exact recovery; a refusal keeps the DOM.
    postExactHistory: (exact, before, kind) => {
      sessionState.editSync?.postExact(exact, {
        before,
        history: kind,
        rollback: false,
      })
    },
    exactBusy: () => liveSession()?.exactBusy() ?? false,
    replayLive: () => liveSession()?.replayLive() ?? false,
    beforeReplayInput: (event) => liveSession()?.beforeReplayInput(event),
    renderReplayCaretGroup: () => liveSession()?.renderReplayCaretGroup(),
    lastPostedSequence: () => sessionState.deltaSync?.lastPostedSequence() ?? 0,
    epoch: () => liveSession()?.deltaPort().epoch(),
  })
}

/** Installs the unit spin hook over the live IR model; returns the uninstall. */
function installUnitSpinHook(): () => void {
  const sessionAtInit = sessionState.modelSession
  const counting = Boolean(window.__vmdeE2EReadiness)
  const slot = window as unknown as { __vmdeUnitSpinStats?: UnitSpinStats }
  if (counting) slot.__vmdeUnitSpinStats = { spun: 0 }
  const liveSession = () => {
    const session = sessionState.modelSession
    return session &&
      session === sessionAtInit &&
      unitModeOf(innerVditor()?.currentMode) !== undefined
      ? session
      : undefined
  }
  // Task 733 / 017: the referenced definitions of a spin source; sessions without the index answer none.
  const definitionContextOf = (source: string) =>
    liveSession()?.definitionContextFor?.(source)
  const deps: UnitSpinDeps = {
    liveUnitOf: (node) => liveSession()?.liveUnitOf(node),
    isModelLive: () => liveSession()?.isLive() ?? false,
    // The live wrapped Lute is read at call time (it is replaced on a theme or option change).
    // Task 733 / 017: cells and items spin with the definitions they reference (IR only).
    spinCell: (html) => {
      const lute = liveSpinLute()
      return lute
        ? spinCellHtml(lute, html, definitionContextOf(html))
        : NO_LUTE
    },
    spinListItem: (open, outer) => {
      const lute = liveSpinLute()
      return lute
        ? spinListItemHtml(lute, open, outer, definitionContextOf(outer))
        : NO_LUTE
    },
    spinDefinition: (outer) => {
      const lute = liveSpinLute()
      return lute ? spinDefinitionHtml(lute, outer) : NO_LUTE
    },
    spinFootnote: (open, outer) => {
      const lute = liveSpinLute()
      return lute
        ? spinFootnoteHtml(lute, open, outer, definitionContextOf(outer))
        : NO_LUTE
    },
    contextFor: (source) => definitionContextOf(source),
    spinListItems: (open, items) => {
      const lute = liveSpinLute()
      return lute ? spinListItemsHtml(lute, open, items) : NO_LUTE
    },
    isSettleRespin: isSettleRespinning,
    listItemSpin: LIST_ITEM_UNIT_SPIN,
    count: counting
      ? (result) => {
          const stats = slot.__vmdeUnitSpinStats
          if (stats) stats[result] = (stats[result] ?? 0) + 1
        }
      : undefined,
  }
  const uninstall = installUnitSpin(window, deps)
  // Task 733 / 017 (patch V-D1): the IR block spin's definition context comes from the same session.
  setDefinitionContextProvider({
    isLive: (root) =>
      DEFINITION_UNITS &&
      innerVditor()?.currentMode === 'ir' &&
      liveSession()?.isLive() === true &&
      root.isConnected,
    contextFor: (source) => definitionContextOf(source),
    strip: (html, context) =>
      stripDefinitionContext(html, context, (label) =>
        liveSession()?.footnoteOf?.(label),
      ),
  })
  return () => {
    uninstall()
    setDefinitionContextProvider(undefined)
    delete slot.__vmdeUnitSpinStats
  }
}

/** Task 735: the root was built from the init text (a stream, a deferred view or an update mutates it
 *  afterwards, which ends the proof), so a first switch needs no whole serialization of it. */
function noteInitSurface(
  msg: InitPayload,
  editViewDeferred: (() => boolean) | undefined,
): void {
  if (typeof msg.content === 'string' && !editViewDeferred?.())
    sessionState.editSync?.noteSurfaceText(msg.content)
}

export function runFinishInit(msg: InitPayload, deps: FinishInitDeps): void {
  for (const _checkpoint of finishInitSteps(msg, deps)) {
    // Drained in one task: every caller except the sliced open (runFinishInitSliced).
  }
}

/**
 * Task 735: the same steps for the sliced open, spread over tasks. `yieldIfDue` ends the current task
 * once its budget is spent and resolves false when the open was superseded; the steps then stop.
 * The order of the installers is the one runFinishInit has; only task boundaries are added, at the
 * checkpoints placed before the installers that scan the whole document (each 50-80 ms at factor 16
 * in the Task 735 profiles).
 */
export async function runFinishInitSliced(
  msg: InitPayload,
  deps: FinishInitDeps,
  yieldIfDue: () => Promise<boolean>,
): Promise<boolean> {
  for (const _checkpoint of finishInitSteps(msg, deps)) {
    if (!(await yieldIfDue())) return false
  }
  return true
}

function* finishInitSteps(
  msg: InitPayload,
  deps: FinishInitDeps,
): Generator<void, void, void> {
  const {
    observers,
    cdn,
    reportDocMode,
    snapshotExactMarkdown,
    editViewDeferred,
    ensureEditView,
    snapshotPair,
    snapshotRevision,
    acquireExactAuthority,
    acquireActionAuthority,
    markEditorChange,
    onHistoryTransition,
    flushHistoryInput,
    equivalentToHost,
    historyText,
    historySnapshotText,
    hostRevision,
    setApplying,
    postExact,
  } = deps
  cancelPendingBlockActions()
  // Vditor's history engine changes the DOM without an input callback; edit-sync must learn of it
  // before any exact read, or it could pair the restored DOM with the pre-transition bytes.
  // Task 601: each transition first settles a pending edit (the undo-boundaries instance installed
  // below; preparation is late-bound, so this order is safe).
  // Task 602: transitions use edit-sync's text form; every recorded entry publishes a pending edit
  // first (the checkpoint flush), so each webview entry state is a host state native Undo can
  // reach; a history base reaches the host after that flush, through the same edit queue.
  installVditorHistoryCoupling(
    window,
    (message) => {
      markEditorChange?.()
      // Task 733: the message goes out as it always did. A `sequence` would make the host answer a
      // declined transition (the 64-step limit) with an `update` that undoes the Undo.
      if (message.command === 'history-transition') onHistoryTransition?.()
      window.vscode?.postMessage(message)
    },
    preparePendingHistory,
    {
      readText: historyText,
      snapshotText: historySnapshotText,
      // Task 677: only this flush names itself, so edit-sync can keep auto-wrap's pending typing.
      // Task 700 (G1): an auto-wrap-deferred flush did not publish, so that entry gets no base.
      onEntryRecorded: () =>
        flushHistoryInput?.({ recordedEntry: true }) !== 'deferred',
      onHistoryBase: (mode, baseId) =>
        postHistoryBase(editViewDeferred, hostRevision, mode, baseId),
      // Task 733 / 022 (Q-183): an Undo or Redo while a whole post awaits its rebind answer is held by
      // the model session and posted with exact host bytes at the answer.
      holdTransition: (kind, publish) =>
        sessionState.modelSession?.holdHistoryTransition(kind, publish) ??
        false,
      reserveSequence: () => sessionState.editSync?.reserveSequence(),
      transitionHeld: () =>
        sessionState.modelSession?.publicationHeld() ?? false,
      // Task 733 / 036: a tagged exact move is decided before the 022 hold.
      exactMove: (inner, kind) =>
        window.__vmdeUnitHistory?.peekExact(inner, kind) ?? false,
      // 036 core C4 (R35.1): the transition wrapper drains the replay input before the move.
      replayLive: () => sessionState.modelSession?.replayLive() ?? false,
      drainReplayInput: () => sessionState.modelSession?.drainReplayInput(),
      refuseReplayReentry: () =>
        sessionState.modelSession?.refuseReplayReentry(),
    },
  )
  installScreenReaderSemantics(msg.documentName)
  handleToolbarClick()
  fixTableIr()
  // Task 219: this is class-only state on Lute-owned cells, and both editable mode trees exist
  // after Vditor construction. Register one disposer so a re-init cannot retain stale table nodes.
  const tableSelections = [
    innerVditor()?.ir?.element,
    innerVditor()?.wysiwyg?.element,
  ]
    .filter((element): element is HTMLElement => Boolean(element))
    .map((element) =>
      installTableCellSelection(element, {
        // Task 733 / 036 (step C, 2.6): a rectangle Copy renders its table's pending groups first.
        beforeRectangleCopy: (table) =>
          void sessionState.modelSession?.replayTableSource(table),
      }),
    )
  // Task 733 / 036 (step C, 2.6): rectangle Copy reads a table's logical bytes during a replay.
  provideReplayTableSource((table) =>
    sessionState.modelSession?.replayTableSource(table),
  )
  observers.set('table-cell-selection', () => {
    provideReplayTableSource(undefined)
    tableSelections.forEach((selection) => {
      selection.dispose()
    })
  })
  observers.set('table-wysiwyg-moves', installTableWysiwygControls())
  observers.set('native-popover-placement', installNativePopoverPlacement())
  fixResponsiveTables()
  observers.set('table-column-resize', installTableColumnResize())
  const activeBlockRoot = (): HTMLElement | null => {
    const inner = innerVditor()
    if (inner?.currentMode === 'ir') return inner.ir?.element ?? null
    if (inner?.currentMode === 'wysiwyg') return inner.wysiwyg?.element ?? null
    return null
  }
  // Every source-index build and every block-action re-proof goes through this one pair.
  const countedSnapshotPair = () => {
    // The real-VS-Code performance spec installs this opt-in counter to distinguish
    // block-handle reads from unrelated consumers of Vditor's full serializer.
    const metrics = (
      window as unknown as {
        __vmdeBlockHandleCacheMetrics?: {
          blockHandleSnapshotCalls?: number
        }
      }
    ).__vmdeBlockHandleCacheMetrics
    if (metrics)
      metrics.blockHandleSnapshotCalls =
        (metrics.blockHandleSnapshotCalls ?? 0) + 1
    return snapshotPair()
  }
  // Task 607: consumers outside this layer still take a string exact source. They receive the
  // rendering when no exact source is owned, as before; the host guard refuses any exact edit
  // they plan on it, because no owned base backs it. Their own null handling is follow-up work.
  const legacyExactMarkdown = (): string =>
    snapshotExactMarkdown() ?? window.vditor.getValue()
  // Task 574: one per-revision source index shared by the block handle and the passive
  // selection controls (bubble, Details); it is disposed with the block-handle layer. Created
  // before installSelectionBubble so the bubble can key its display bookmark on it.
  const modelSessionAtInit = sessionState.modelSession
  const sourceIndex = createSourceBlockIndex({
    getActiveRoot: activeBlockRoot,
    projection: currentBlockProjection,
    snapshotPair: countedSnapshotPair,
    // Task 733 / 036 (Q9 (b)): passive display reads (Details) take a pair that never publishes.
    passivePair: () => sessionState.editSync?.passiveSnapshotPair() ?? null,
    snapshotRevision,
    acquireExactAuthority,
    resolveUnits: (root, exact, rendered) =>
      resolveBlockHandleUnits(root, exact, rendered, currentBlockProjection()),
    // Task 733: hover and the passive reads take their units from the confirmed text model (IR
    // only). The session is read through `sessionState`, so no `vditor-init.ts` wiring is needed;
    // only the instance this finish-init subscribed to counts, otherwise the index falls back.
    modelUnits: () => {
      const session = sessionState.modelSession
      return session &&
        session === modelSessionAtInit &&
        unitModeOf(innerVditor()?.currentMode) !== undefined
        ? modelBlockUnits(session)
        : undefined
    },
    onModelUnitsChanged: (listener) =>
      modelSessionAtInit?.onUnitsChanged(listener) ?? (() => undefined),
  })
  observers.set(
    'selection-bubble',
    installSelectionBubble({
      enabled: msg.options?.selectionToolbar !== false,
      wikiEnabled: Boolean(msg.wiki?.enabled),
      // Task 630: Link/Wiki Link acquires exact authority (publish) instead of reading a pair.
      acquireExactAuthority: (opts) =>
        acquireActionAuthority?.(opts) ?? Promise.resolve(null),
      index: sourceIndex,
      setApplying,
      postExact,
      onError: (error) => reportError(error, 'selection-bubble'),
    }),
  )
  observers.set(
    'link-popover',
    installLinkPopover({
      index: sourceIndex,
      snapshotExactMarkdown: legacyExactMarkdown,
      // Task 630: Edit acquires with publish; Remove without.
      acquireExactAuthority: (opts) =>
        acquireActionAuthority?.(opts) ?? Promise.resolve(null),
      setApplying,
      postExact,
      onError: (error) => reportError(error, 'link-popover'),
    }),
  )
  const disposeBlockHandle = installBlockHandleLayer(
    activeBlockRoot,
    {
      snapshotRevision,
      // Task 607: no owned exact source means no snapshot, so the handle shows no units.
      snapshot: () => {
        const pair = countedSnapshotPair()
        return pair.exact === null
          ? null
          : { exact: pair.exact, rendered: pair.rendered }
      },
      acquireExactAuthority: acquireBlockActionAuthority,
      // Task 733 / 010 (Q-79 OQ-1): the keyboard move plans on the confirmed model units while the
      // model owns the text (the subscribed IR session only), so it reads no whole document.
      modelUnits: () => {
        const session = sessionState.modelSession
        return session &&
          session === modelSessionAtInit &&
          unitModeOf(innerVditor()?.currentMode) !== undefined &&
          session.ownsText()
          ? modelBlockUnits(session)
          : undefined
      },
      move: (sourceStart, targetStart, placement, basis) =>
        requestBlockAction(
          { kind: 'move', sourceStart, targetStart, placement },
          basis,
        ).then(() => undefined),
      delete: (sourceStart, basis) =>
        requestBlockAction({ kind: 'delete', sourceStart }, basis).then(
          () => undefined,
        ),
      duplicate: (sourceStart, basis) =>
        requestBlockAction({ kind: 'duplicate', sourceStart }, basis).then(
          () => undefined,
        ),
      turnInto: (sourceStart, sourceEnd) => {
        const options = requestBlockTransformOptionsAtSource(
          window,
          sourceStart,
          sourceEnd,
          (exact, rendered, editor) =>
            Boolean(
              resolveBlockHandleUnits(
                editor,
                exact,
                rendered,
                currentBlockProjection(),
              )?.some(
                (unit) => unit.start === sourceStart && unit.end === sourceEnd,
              ),
            ),
        )
        if (!options) return
        vscode.postMessage({
          command: 'block-transform-options',
          token: options.token,
          currentType: options.currentType,
          fenceLanguage: options.fenceLanguage,
          targets: options.targets,
        })
      },
    },
    sourceIndex,
  )
  const unbindTurnIntoSource = bindBlockTransformSource({
    index: sourceIndex,
    snapshotPair,
  })
  // Task 606: Rewrap proves its target against the same shared source (unbound with the layer).
  const unbindRewrapSource = bindRewrapSource({
    index: sourceIndex,
    snapshotPair,
  })
  // Task 610: Undo's caret-marker snapshots are source-neutral for this index (bound late, as the
  // index is created after the history coupling above; unbound with the block-handle layer).
  const unbindUndoSnapshotNeutral = bindUndoSnapshotNeutral(window, sourceIndex)
  observers.set('block-handle', () => {
    disposeBlockHandle()
    unbindTurnIntoSource()
    unbindRewrapSource()
    unbindUndoSnapshotNeutral()
    sourceIndex.dispose()
  })

  fixPanelHover()
  if (msg.options?.outlineHighlight !== false) {
    setupOutlineFlash(window.vditor)
  }
  {
    const oel: HTMLElement | undefined = innerVditor()?.outline?.element
    if (oel) {
      const pos = msg.options?.outlinePosition === 'left' ? 'left' : 'right'
      setupOutlineResize(oel, pos, (w) =>
        vscode.postMessage({ command: 'save-outline-width', width: w }),
      )
    }
  }
  {
    // Task 650: store the Outline open state when the user toggles it (not for mode switches,
    // re-inits or the `defaultOpen` rule), and keep the live init options current for re-inits.
    const inner = innerVditor()
    const outlineBtn: HTMLElement | undefined =
      inner?.toolbar?.elements?.outline
    if (outlineBtn)
      observers.set(
        'outline-state',
        installOutlineState(outlineBtn, {
          readEnabled: () =>
            (inner?.options as { outline?: { enable?: boolean } } | undefined)
              ?.outline?.enable === true,
          remember: (open) => {
            const last = sessionState.lastInitMsg
            if (last) last.options = { ...last.options, outlineOpen: open }
          },
        }),
      )
  }
  // Task 458 (outline panel keyboard operability): role="tree"/"treeitem" + roving tabindex +
  // ArrowUp/Down/Left/Right + Enter/Space on the outline items — the resize handle's own keyboard
  // support is wired above, inside setupOutlineResize itself.
  yield
  observers.set('outline-keyboard', installOutlineKeyboard(window.vditor))
  observers.set(
    'outline-reorder',
    installOutlineReorder(
      window.vditor,
      (window as any).__vmdeRunOutlineSectionMoveByIndex,
    ),
  )
  // Task 289: restore the per-webview section scope before viewport/cache observers scan the DOM.
  // The controller changes attributes only; the complete editable DOM remains serializer-owned.
  observers.set('section-hoist', installSectionHoist(window.vditor).dispose)
  observers.set(
    'section-fold',
    installSectionFold(window.vditor, msg.foldState, (state) =>
      vscode.postMessage({ command: 'save-fold-state', state }),
    ),
  )
  // Task 724: the front-matter fold control reads and writes the section fold store above, so its
  // state is saved per file with the heading and list folds.
  observers.set(
    'front-matter-fold',
    installFrontMatterFold(window, {
      stored: storedFrontMatterFold,
      store: storeFrontMatterFold,
    }),
  )
  // Task 649: indent each section by its heading level. Attribute-only and display-only; with the
  // setting off the controller owns no observer, and the live toggle reaches it from applyBodyOptions.
  observers.set(
    'section-indent',
    installSectionIndent(innerVditor(), msg.options?.sectionIndent === true)
      .dispose,
  )
  // Task 517: project the active content viewport onto Vditor's outline rows. Registry ownership is
  // required because re-init replaces editor DOM; the old IntersectionObserver must not retain it.
  observers.set(
    'outline-viewport-sync',
    installOutlineViewportSync(window.vditor),
  )
  // Task 187: must be installed before the first preview.render (sv entry / Preview
  // toggle) — the patched vditor render consumes window.__vmdeMorphPreview.
  observers.set(
    'preview-state',
    // Task 607: the preview only displays; the rendering stands in when no exact source is owned.
    // Task 733 / 015 (D-6): the model text, when the model owns it, is the snapshot with no serialization.
    installPreviewState(innerVditor() ?? window.vditor, () => {
      // Task 733 / 045: e2e only, which route answered the preview read (the first-edit probe).
      const modelText = sessionState.modelSession?.modeSwitchText()
      const stats = (
        window as { __vmdeIncrementalSeedStats?: Record<string, number> }
      ).__vmdeIncrementalSeedStats
      if (stats) {
        const key =
          modelText === undefined ? 'previewLegacyRoutes' : 'previewModelRoutes'
        stats[key] = (stats[key] ?? 0) + 1
      }
      return modelText ?? legacyExactMarkdown()
    }),
  )
  observers.set(
    'preview-task-checkboxes',
    installPreviewTaskCheckboxes(
      innerVditor() ?? window.vditor,
      msg.options?.interactivePreviewCheckboxes === true,
    ).dispose,
  )
  installPreviewMorph()
  // Task 187: seed the status-bar mode label (a persisted sv/wysiwyg mode reopens
  // directly in that mode, so the label must not assume the default).
  reportEditorMode()
  setupSplitScrollSync()
  // Preserve scroll position when toggling edit (IR/WYSIWYG) ↔ full Preview overlay.
  setupPreviewScrollPreserve()
  // Callouts / GitHub Alerts (task 106): restyle `[!TYPE]` blockquotes (attribute-only, so it's
  // safe in the editable IR/WYSIWYG and round-trips). Bind to the STABLE `#app` mount, NOT
  // activeModeElement: runFinishInit runs once, but the user can be in (or switch to) WYSIWYG, and
  // toggling the full Preview overlay can make Vditor re-render/replace a mode's editor element — a
  // mode-specific observer then dies and callouts stop re-colouring on return (reported: WYSIWYG →
  // Preview → WYSIWYG drops the colours). #app survives every mode switch / element rebuild and
  // covers IR + WYSIWYG; observeCallouts runs its FIRST batch synchronously before paint (the
  // no-flash contract — NOT "rAF-debounced", that claim here was stale) and coalesces same-frame
  // bursts into one trailing rAF pass (coalescePerFrameWithRecords), plus is idempotent AND scoped
  // to the mutated block since task 173 — so the wider #app binding is cheap. (Same rationale as the
  // WYSIWYG code-highlight observer below.)
  yield
  const app = document.getElementById('app')
  const previewEl = innerVditor()?.preview?.previewElement
  observers.set('webview-context', installWebviewContext(app))
  observers.set('mutation-impact-probe', installMutationRecordProbe(app))
  observers.set('link-like-semantics', observeLinkLikeSemantics(app))
  observers.set('diagram-semantics', observeDiagramSemantics(app))
  // Debounce diagram re-render while typing in a diagram's source (task 161 step 1): arms a quiet-timer
  // on every editor input and exposes window.__vmdeDeferIrDiagramRender for the patched ir/input.ts
  // processCodeRender loop (Vditor-native engines) — observeCustomDiagrams (d2/…) consults the same gate.
  observers.set('edit-activity', installEditActivity(app))
  // Task 733 / 002: a key in a table cell or bullet item re-spins that unit alone (window.__vmdeSpinUnit,
  // consumed by the patched ir/input.ts and IR paste handler). The model session is read through
  // `sessionState`; only the instance this init subscribed to counts, and only in IR.
  observers.set('unit-spin', installUnitSpinHook())
  // Task 733 / 005: the live units and unit changes of the IR session for `nav`, `editing`, `links`, `chrome`.
  observers.set('unit-feed', installUnitFeed())
  // Task 733 / 015: the Source input and mode-switch hooks of patches V-S1 and V-S2. The session is read at
  // call time, so a re-init's session counts.
  // Task 733 / 015 (run-1 repair R-1): Vditor renders a new edit mode without an input event, so the
  // text model hears of a toolbar or chord switch here, after `setEditMode` has applied (Task 735: in the
  // task after the switch's commit) and re-reading the mode.
  observers.set('mode-switch-notice', installModeSwitchNotice())
  // Task 735: the commit report of the patched `setEditMode` tail, and the sliced IR <-> WYSIWYG switch
  // that the patched text line hands a large document to (both in `patchEditModeSliced`).
  observers.set('switch-commit-hook', installSwitchCommitHook(window))
  observers.set('sliced-switch', installSlicedSwitch(window))
  observers.set(
    'source-input-hooks',
    installSourceInputHooks(window, {
      modeSwitchText: () => sessionState.modelSession?.modeSwitchText(),
      replayText: () => sessionState.modelSession?.replayLogicalText(),
    }),
  )
  observers.set('before-edit-mode', installBeforeEditMode())
  observers.set('replay-admission', installReplayAdmission())
  // Task 733 / 004: Undo and Redo of IR restore the changed units and post a `history-delta`. The
  // end-to-end harness can keep Vditor's own engine for the specs that read its internals
  // (`VMDE_E2E_HISTORY_ENGINE=vditor`, sent in `init` only under `VMDE_E2E`).
  if (!(msg.e2e === true && msg.historyEngine === 'vditor')) {
    observers.set('unit-history', installUnitHistoryHook())
    observers.set('replay-insert', installReplayInsertHook())
  }
  yield
  observers.set('callouts', observeCallouts(app))
  // Task 257: Lute splits details into sibling HTML/body/HTML blocks in edit modes. Pair those
  // siblings on the stable app root; Preview keeps the browser's native details element untouched.
  observers.set('details', observeDetails(app))
  observers.set(
    'snippet-undo-boundary',
    installSnippetHintUndoBoundary(document, () => {
      const inner = innerVditor()
      historyStoreOf(inner)?.checkpoint()
    }),
  )
  // Task 457 — caret-targeted link activation (Activate Link at Caret, link-click-fix.ts): paint
  // `vmde-caret-inside` on whatever link-like element (wiki chip, code ref, plain `[text](url)`)
  // the caret currently sits in. Bound to #app only, NOT previewEl — the read-only Preview pane has
  // no caret, so there's nothing for this to track there (unlike callouts, which decorates content
  // in both panes).
  observers.set('caret-link', observeCaretLink(app))
  // Task 731 — links and images show their target as written on hover, in IR, WYSIWYG, Split's
  // preview pane and Preview; Task 729 — outline entries show their full label. Task 732 — both in
  // the toolbar-style hover box. Document-level pointer listeners: every surface, including a
  // re-created mode element or outline, is covered without rebinding.
  observers.set(
    'link-tooltips',
    installLinkTooltips(document, installHoverTips),
  )
  observers.set('outline-tooltips', installHoverTips(document, outlineTipAt))
  // Task 391's `tight-lists` repair observer was RETIRED here by task 461: its only measured trigger
  // (Backspace at the start of a nested item merging into the parent and leaving a lone `<p>`) is now
  // prevented upstream by task 462's `patchFixListOutdent`, which routes every nested case through
  // `listOutdent` — a path that never block-wraps. Nothing left to repair, so the per-mutation
  // observer is gone rather than kept as a no-op.
  // The full Preview overlay (`.vditor-preview`) is rendered by Lute, which emits `[!TYPE]`
  // callouts as PLAIN blockquotes — so style them there too (same dual-node: tag + inject the
  // render). The preview never gets `--expand` (no caret), so it stays "collapsed" → the CSS shows
  // the injected render + hides the source, identical to a collapsed IR callout (so Edit↔Preview
  // match in look AND height). The observer re-applies after each preview re-render (fresh innerHTML).
  observers.set('preview-callouts', observeCallouts(previewEl))
  // Task 721: the Git change bars follow full Preview (shown, re-rendered, folded) in their own layer.
  observers.set(
    'preview-diff-markers',
    observePreviewDiffMarkers(window.vditor),
  )
  // Task 207 — YAML front matter as a properties table. Same `#app` + previewEl binding as callouts
  // (survives mode switches; Preview is a separate tree Lute re-renders wholesale). The parser is a
  // lazy bundle, requested only when a front-matter block exists; the promise is cached so every
  // block and both observers share one load, and a failed load clears it for a later retry.
  let frontMatterParser: Promise<
    (yamlText: string) => FrontMatterParseResult
  > | null = null
  const frontMatterDeps: FrontMatterDeps = {
    loadParser: () => {
      frontMatterParser ??= loadScript(
        `${cdn}/dist/js/front-matter/front-matter-main.js`,
        'vmdeFrontMatterScript',
      ).then(() => {
        const parse = (
          window as unknown as {
            __vmdeFrontMatter?: {
              parse?: (yamlText: string) => FrontMatterParseResult
            }
          }
        ).__vmdeFrontMatter?.parse
        if (!parse) {
          frontMatterParser = null
          throw new Error('front-matter parser bundle did not load')
        }
        return parse
      })
      return frontMatterParser
    },
  }
  yield
  observers.set('front-matter', observeFrontMatter(app, frontMatterDeps))
  observers.set(
    'preview-front-matter',
    observeFrontMatter(previewEl, frontMatterDeps),
  )
  // Task 655 — bare URLs as links (IR/WYSIWYG span, Preview anchor). Same `#app` + previewEl binding
  // as code refs, registered first so a code-ref match overlapping a URL finds the URL decorated.
  yield
  observers.set('bare-urls', observeBareUrls(app))
  observers.set('preview-bare-urls', observeBareUrls(previewEl))
  // Task 229 — clickable code references (`src/foo.ts:42`). Same dual `#app` + previewEl
  // binding as callouts, same rationale (survives mode switches; Preview gets its own instance
  // since it's a separate DOM tree Lute re-renders wholesale, not a mutation `#app` would see).
  yield
  observers.set(
    'code-refs',
    observeCodeRefs(app, (m) => vscode.postMessage(m)),
  )
  observers.set(
    'preview-code-refs',
    observeCodeRefs(previewEl, (m) => vscode.postMessage(m)),
  )
  yield
  observers.set('github-color-literals', observeGithubColorLiterals(app))
  observers.set(
    'preview-github-color-literals',
    observeGithubColorLiterals(previewEl),
  )
  // HTML comments (`<!-- ... -->`): the browser-invisible preview is replaced with visible
  // styled text (html-comment.ts). Bound to #app (same rationale as callouts — survives mode
  // switches). Preview pane gets its own walker (Comment nodes, not data-type wrappers).
  // Inline zoom/pan + ⛶ fullscreen button on rendered static-SVG diagrams (d2/mermaid/flowchart/
  // graphviz/abc/smiles). Bound to #app (survives mode switches + async/per-keystroke rebuilds), same
  // pattern as callouts. markmap/mindmap have their own zoom (diagram-zoom-gate.ts) and are excluded.
  observers.set('diagram-zoom', observeDiagramZoom(app))
  observers.set('diagram-controls', observeDiagramControls(app))
  observers.set('html-comments', observeHtmlComments(app))
  observers.set('preview-html-comments', observePreviewComments(previewEl))
  // Task 47: the source remains Lute-sanitized; only a masked Preview candidate can acquire a
  // blob URL, inside a data-render node that every Lute serializer ignores.
  observers.set(
    'preview-svg-data-images',
    observeSvgDataImagePreviews(previewEl, cdn),
  )
  observers.set('editor-svg-data-images', observeSvgDataImagePreviews(app, cdn))
  yield
  observers.set(
    'html-inline-formatting',
    observeHtmlInlineFormattingReaders(app),
  )
  yield
  observers.set('inline-pictures', observeInlinePictures(app))
  // Code-block edit surface: tag the editable source `<code>` with `.hljs` so the highlight.js
  // theme styles it like the render (size/padding/bg/base colour) — editing matches preview, no
  // shift. Survives IR DOM rebuilds via its own observer; round-trips (class is invisible to Lute).
  observers.set(
    'code-source',
    observeCodeSource(activeModeElement(window.vditor)),
  )
  // WYSIWYG live code highlighting: while editing a code block in WYSIWYG, paint live syntax
  // colours onto the editable source via the CSS Custom Highlight API (zero DOM mutation, so
  // Lute serialisation/typing stay intact — unlike IR, whose source is monochrome). Bound to the
  // stable `#app` mount (not activeModeElement): the default mode is IR, and runFinishInit runs
  // once, so we must keep working after a later switch into WYSIWYG. hljs is eager-loaded here so
  // highlighting is ready from the start instead of lazily on first render.
  // Make our hljs token spans invisible to Lute (it reparses the wysiwyg source every keystroke +
  // on getValue) so the highlighted edit surface still round-trips byte-clean. Idempotent per Lute.
  wrapLuteFlatten(window.vditor)
  // Task 733: edit-path counters, only in real-VS-Code end-to-end runs (the readiness ledger exists).
  if (window.__vmdeE2EReadiness)
    installEditCounters(window, window.vditor as any)
  // Task 733 / 024: the shipped switches, read by the real-VS-Code spec guards (`shippedSwitches`).
  if (window.__vmdeE2EReadiness)
    recordE2ESwitches({
      wysiwygUnits: WYSIWYG_UNITS,
      sourceUnits: SOURCE_UNITS,
      definitionUnits: DEFINITION_UNITS,
      singleSelectionWrite: VDITOR_SINGLE_SELECTION_WRITE,
    })
  // Task 640: wrap hints (empty zero-width-break spans) in inline code too wide for its line, in
  // IR, WYSIWYG and Preview. View-only: the WYSIWYG strip just above keeps them out of Lute, and
  // util/wrap-hint-mark.ts keeps them out of the observers, Undo and the incremental IR cache.
  observers.set(
    'wrap-hints',
    installWrapHints(
      () => {
        const inner = innerVditor()
        return [
          inner?.ir?.element,
          inner?.wysiwyg?.element,
          inner?.preview?.previewElement,
        ]
      },
      {
        minLastPiece: resolveWrapHintsMinLastPiece(
          msg.options?.wrapHintsMinLastPiece,
        ),
      },
    ),
  )
  // Eager-load hljs for WYSIWYG live code highlighting so it downloads IN PARALLEL with the diagram
  // engines from the start. addScript appends an async <script> — this does NOT block first paint.
  // Do NOT defer it to requestIdleCallback (task 145 item 1 tried that, REVERTED 2026-06-28): on a
  // diagram-heavy doc the main thread stays busy (D2 wasm compile ~470 ms, mermaid/echarts), so the
  // idle callback starves for seconds and code colouring loads LAST, behind the diagrams ("in
  // sequence"). The observer below reads window.hljs lazily; IR code is highlighted by Vditor's own
  // lazy hljs load too.
  // ensureHljsLoaded never rejects (it catches internally, see wysiwyg-code-highlight.ts) — `void`
  // marks this fire-and-forget deliberately, not an oversight (task 482).
  void ensureHljsLoaded(cdn).then(() =>
    // Nudge the highlighter once the script lands, in case a code block is already focused + idle.
    document.dispatchEvent(new Event('selectionchange')),
  )
  observers.set(
    'wysiwyg-highlight',
    observeWysiwygCodeHighlight(app, () => (window as any).hljs),
  )
  // Trailing-paragraph invariant: a document ending with a block (callout/code/table/…)
  // always offers an empty paragraph below it — without one there is NO caret position
  // after the last block (arrow-down at EOF dropped the selection → caret+view jumped to
  // the top). Tag is serializer-invisible; survives IR rebuilds via its own observer.
  observers.set(
    'trailing',
    observeTrailingParagraph(activeModeElement(window.vditor)),
  )
  // Task 439: place the caret at offset 0 of the first block on open (Vditor's own init leaves NO
  // selection at all — see initial-caret.ts). Run AFTER observeTrailingParagraph: its install call
  // (`run()` at the end of observeTrailingParagraph) mutates the editor's DOM synchronously, so
  // placing the caret first would risk resolving the TreeWalker before that settles.
  placeInitialCaret(window.vditor, msg.content)
  observers.set(
    'undo-boundaries',
    installUndoBoundaries(window.vditor, window, {
      flushHistoryInput,
      equivalentToHost,
      flushRespin: flushPendingEditorRespin,
      publishNow: publishBoundaryNow,
      // Task 733 / 036 (re-review finding 1): a tagged exact move takes no outstanding-input flush.
      exactMove: (inner, kind) =>
        window.__vmdeUnitHistory?.peekExact(inner, kind) ?? false,
    }),
  )
  observers.set(
    'caret-block-rendering',
    installCaretBlockRendering(window, () => window.vditor),
  )
  observers.set(
    'reading-position',
    installReadingPosition(
      window.vditor,
      msg.readingPosition,
      (state) =>
        vscode.postMessage({ command: 'save-reading-position', state }),
      msg.options?.restorePosition !== false,
    ).dispose,
  )
  // Ctrl-to-interact gate for the zooming diagrams (markmap + ECharts mindmap): plain wheel scrolls
  // the page, Ctrl+wheel zooms, Ctrl+drag pans. Document-level + idempotent.
  installDiagramZoomGate()
  // Task 459: `+`/`-`/`0` keyboard zoom for the gated diagrams (markmap/mindmap/geojson/topojson),
  // once installDiagramZoomGate's Ctrl+mousedown branch above has focused one.
  observers.set('gated-diagram-zoom-keys', installGatedDiagramZoomKeys())
  // Task 428: Backspace at the start of a non-first list item's text outdents / lifts it to a
  // paragraph like a real editor, instead of Vditor's default text-merge into the previous item.
  observers.set('list-backspace', installListBackspace())
  observers.set('list-auto-renumber', installListAutoRenumber())
  // Task 456 (WCAG 2.1.2 keyboard trap): Tab can never leave the editable surface today because
  // `tab: '\t'` makes Vditor preventDefault every Tab. Escape arms a one-shot "next Tab leaves"
  // flag instead of weakening that setting; ships with role="toolbar" + roving tabindex on the
  // toolbar so the destination is actually reachable/traversable by keyboard too.
  // Task 661: rows, Escape handler, collapse state and overflow flow install together, at toolbar
  // construction for a streamed open (a no-op here then) and at this spot otherwise.
  yield
  installToolbarFlow(observers)
  const toolbarEl = innerVditor()?.toolbar?.element
  // Task 506: a collapsed caret inside a word + Ctrl+B/I/D (or the matching toolbar click) wraps
  // THAT WORD instead of inserting open markers at the caret — capture-phase click word-expansion
  // in front of Vditor's MenuItem handler, uniform across the hotkey and toolbar paths.
  observers.set('format-word-expand', installFormatWordExpand())
  observers.set('structural-selection', installStructuralSelection())
  // Task 196: Find searches EditSync's exact bytes through the shared source index.
  observers.set(
    'find-replace',
    installFindReplace(document, {
      index: sourceIndex,
      // Task 607: a missing exact source shows no matches and starts one background acquire;
      // the replace actions pull authority themselves (selection-scope.ts).
      snapshotPair,
      acquireExactAuthority,
      snapshotRevision,
    }),
  )
  if (toolbarEl) {
    installPreviewToggleObservers(observers, previewButton(), ensureEditView)
    observers.set('emoji-picker', installEmojiPicker(toolbarEl))
    observers.set(
      'toolbar-menu-position',
      installToolbarMenuPosition(toolbarEl),
    )
    // The More and Math rows describe themselves through this hover box, not a native title.
    observers.set('toolbar-row-hover', installToolbarRowHover(toolbarEl))
  }
  // Task 459: Ctrl/Cmd+Alt+Enter (caret inside a WYSIWYG callout) focuses the callout popover's
  // type/title controls — Tab can't reach them (same trap as above; the popover is a SIBLING of the
  // contenteditable, not inside it, so Tab-trapping doesn't even apply, but there's still no in-editor
  // Tab stop to LEAVE from). Escape from inside the popover returns focus + caret to the editor.
  observers.set('callout-popover-keys', installCalloutPopoverKeys())
  observers.set('callout-authoring-controls', installCalloutAuthoringControls())
  observers.set(
    'details-toggle-controls',
    installDetailsToggleControls(sourceIndex),
  )
  observers.set(
    'html-inline-formatting-controls',
    installHtmlInlineFormattingControls(),
  )
  observers.set('github-inline-math', installGithubInlineMathInsertion())
  observers.set('github-fenced-math', installGithubFencedMathInsertion())
  observers.set('id-insertion', installIdInsertion())
  observers.set('inline-picture-insertion', installInlinePictureInsertion())
  // Task 404: the runtime installer preserves the prior ECharts→SMILES→cache→custom→
  // Markmap→ABC→mindmap→Mermaid sequence while making the synchronous cache-before-render
  // contract structural and registering every teardown through Disposables.
  yield
  installDiagramRuntime({
    app,
    win: window,
    observers,
    postCacheMessage: (message) => vscode.postMessage(message),
  })
  // Task 412 — tear down the shared viewport-gate IntersectionObserver diagram-retheme.ts's
  // reThemeMono/reRenderEcharts/reThemeGeoAndD2 use, on every re-init — same lifecycle as mermaid's
  // own defer observer (installDiagramRuntime's mermaid adapter, above): a re-init rebuilds Vditor's
  // DOM, and any node the observer still tracked from the OLD tree would otherwise leak (observed
  // forever, never intersecting once detached). Registered directly here, not through
  // installDiagramRuntime's per-lang adapter table — this gate is shared across several engines, not
  // owned by one lang.
  observers.set('diagram-retheme-gate', undefined)
  observers.set('diagram-retheme-gate', disposeDiagramRethemeGate)
  // Task 485 — trim a double-click word selection's trailing whitespace (Windows Chromium only
  // over-selects it). document-level, not #app/previewEl: see dblclick-word-select.ts's header.
  observers.set('dblclick-word-select', installDblclickWordSelectFix())
  // Task 619: VMDE-owned SV edit of a selection that starts at a line start (document-level, SV only).
  observers.set('sv-selection-edit', installSvSelectionEdit(window))
  // Task 617: VMDE-owned IR replacement of a whole-document selection (document-level, IR only).
  observers.set('ir-whole-document-edit', installIrWholeDocumentEdit(window))
  yield
  noteInitSurface(msg, editViewDeferred)
  reportDocMode()
  const mode = innerVditor()?.currentMode
  // Task 735: a sliced open marks the editor ready when it releases its lock, not here.
  if (
    !deps.holdReady &&
    (mode === 'ir' || mode === 'wysiwyg' || mode === 'sv')
  ) {
    markEditorReady(mode)
  }
}

/** Task 733 / 013: the root of the mode the model serves (IR, or WYSIWYG with WYSIWYG units), else null. */
function servedRoot(): HTMLElement | null {
  const inner = innerVditor()
  const mode = unitModeOf(inner?.currentMode)
  return (mode && inner?.[mode]?.element) || null
}

/** Task 733 / 013: Vditor's composition lock of the current mode (WYSIWYG keeps its own). */
function modeComposingLock(): boolean {
  const inner = innerVditor()
  const state =
    inner?.currentMode === 'wysiwyg'
      ? (inner.wysiwyg as { composingLock?: boolean } | undefined)
      : inner?.ir
  return state?.composingLock === true
}

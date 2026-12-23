// Host→webview message handling (task 399, split out of main.ts). One handler per
// `command`, keyed by the HostMessage discriminant so adding a command is a compile
// error until a handler exists (exhaustive) and each handler receives its narrowed
// variant — no `any`, so a field rename in protocol.ts breaks here at compile time
// (task 151). Reads/writes the fields of sessionState it shares with vditor-init.ts;
// state that's purely internal to message handling (lastDiffChanges,
// inlineInitedContent) stays local to this module.
import { escapeTableCodePipes } from '../../../src/shared/table-code-pipes'
import {
  firstShapeViolation,
  type RequiredField,
} from '../../../src/shared/message-shape'
import type { OutlineHeadingIdentity } from '../nav/outline-move-routes'
import type {
  FindWidgetAction,
  HostMessage,
  VmdeConfigOptions,
} from '../../../src/shared/protocol'
import { TOOLBAR_COMMAND_NAMES } from '../../../src/shared/editor-shortcuts'
import { resolveSectionIndentSize } from '../../../src/shared/theme-registry'
import type { InitPayload } from '../boot/init-payload'
import {
  setEmojiPickerCloseOnSelect,
  setEmojiPickerRecentState,
} from '../editing/emoji-picker'
import { invalidateEmojiInsertion } from '../editing/emoji-insertion'
import {
  type HistoryMode,
  type HistorySlotToken,
  type HistoryStore,
  historyStoreOf,
} from '../editing/history-store'
import {
  beginE2EActivity,
  markE2EError,
  markRouterReady,
} from '../testing/e2e-readiness'
// Task 460 phase 3 — the last remaining cycle (boot -> bridge -> boot). These 3 lines are
// TYPE-only imports (erase at compile time, same as the InitPayload import above), used purely
// to spell out MessageRouterDeps below via `typeof`. The VALUES come from main.ts (the
// composition root, already in boot/) via configureMessageRouter — see that type's own comment.
import type {
  applyBodyOptions,
  applyPreviewReflowSetting,
  effectivePreviewReflow,
  swapStyle,
  initOnlyChanged,
} from '../boot/live-config'
import type { sessionState } from '../boot/editor-session-state'
import type { initVditor, renderCacheThemeKey } from '../boot/vditor-init'
import type { DiffChange } from '../chrome/diff-markers'
import { openClock, resetOpenMetrics } from '../util/open-metrics'
import { logToHost, reportError } from '../util/webview-log'
import { saveVditorOptions } from '../chrome/toolbar-actions'
import { receiveToolbarCollapsed } from '../chrome/toolbar-collapse'
import { d2ConfigFromOptions, setD2Config } from '../diagram-kit/d2-config'
import {
  setRenderCacheConfig,
  applyCacheHits,
} from '../diagrams/render-cache-client'
import { runCaretGestureHandlers } from '../util/caret-gesture'
import { applyCodeRefResolution } from '../links/code-ref-resolve'
import { rethemeDiagrams } from '../diagrams/diagram-retheme'
import { applyLinkOpenSetting } from '../links/link-open-policy'
import { applyPasteUrlSetting } from '../links/link-url'
import { applyWrapHintsSetting } from '../editing/wrap-hint-engine'
import { applyPasteCsvSetting } from '../clipboard/paste-table'
import { applySlugifyModeSetting } from '../links/same-doc-anchor'
import {
  finishPreviewTaskCheckboxOutcome,
  isPendingPreviewTaskCheckboxHistoryUpdate,
  setPreviewTaskCheckboxesEnabled,
} from '../editing/preview-task-checkboxes'
import {
  checkpointEditorUndo,
  exactHistoryTarget,
  recordRewrapDocumentHistory,
} from '../editing/rewrap-command'
import { refreshVisiblePreviewAfterHostUpdate } from '../editing/preview-state'
import { stripAnsi } from '../clipboard/paste-transform'
import { renderDiffMarkers, clearDiffMarkers } from '../chrome/diff-markers'
import { invalidateCaret, writeSelection } from '../editing/caret'
import { findScroller } from '../chrome/toolbar-scroll-guard'
import { preserveCaretAndScroll } from '../editing/caret-preserve'
import { restoreEditorCaretIfLost } from '../editing/editor-caret'
import {
  disarmAfterRenderUndoEntry,
  seedHistoryOf,
} from '../editing/undo-boundaries'
import {
  discardCommandSelection,
  refusesBlocklessInlineFormat,
  restoreCommandSelection,
} from '../editing/format-hotkey-guard'
import { clickToolbarHotkeyButton } from '../editing/format-hotkey-context'
import { applyThemeKind, themeMode } from '../util/theme-kind'
import {
  activeModeElement,
  getCursorSourceOffset,
  lineAndTextForOffset,
} from '../util/source-map'
import {
  fixAllListNumbering,
  fixListNumberingAtCaret,
} from '../editing/list-normalize'
import { runSourceListCommand } from '../editing/list-normalize-source-command'
import {
  applyBlockTransformChoice,
  cancelBlockTransformChoice,
  requestBlockTransformOptionsAcquiring,
} from '../editing/block-transform-command'
import {
  prepareBlockAction,
  finishBlockAction,
} from '../editing/block-action-client'
import { refreshChangedImages } from '../links/image-refresh'
import {
  refreshWikiChips,
  rerunWikiLoadingHint,
  validWikiAliasHints,
  type WikiHintHost,
} from '../links/wiki-keys'
import { scrollToHeadingIndex } from '../nav/outline'
import { type LineRevealRequest, revealLineOnSurface } from './line-reveal'
import { innerVditor, type InnerVditor } from '../util/inner-vditor'
import { applyUndoRedoKeys } from '../editing/undo-redo-keys'
import { singleSpanDiff } from './change-set'
import {
  openFindReplace,
  runFindWidgetAction,
} from '../editing/selection-scope'
import { toggleFoldAtCaret } from '../nav/section-fold'
import { noteExplicitReadingPositionReveal } from '../nav/reading-position'
import { exitHoistForFind } from '../nav/section-hoist'
import { applyTextFieldHistory } from '../editing/text-field-history'
import { uploadedMarkup } from '../clipboard/upload-handler'
import {
  diagramConfigDelta,
  rethemeFlagsFor,
} from '../diagram-kit/diagram-config-delta'
import { announce } from '../util/screen-reader'
import {
  focusedTextInput,
  isEditorAction,
  runEditorAction,
} from './editor-actions'
import { answerFlushForSave } from './save-flush'

// Task 460 phase 3 — the boot-layer symbols this module used to import as VALUES (closing the
// last cycle: boot/main.ts -> bridge/message-router.ts -> boot/{live-config,editor-session-state,
// vditor-init}.ts). main.ts is the composition root — it already imports the real
// live-config/editor-session-state/vditor-init modules for its own use — so it builds one of
// these and hands it in via configureMessageRouter() before the first message can be dispatched
// (main.ts calls it immediately before installMessageRouter(window); handleUpdate's own direct
// call further down main.ts happens after that, so it's covered too). Every handler below reads
// these off `routerDeps`, never off a direct import.
type MessageRouterDeps = {
  applyBodyOptions: typeof applyBodyOptions
  applyPreviewReflowSetting: typeof applyPreviewReflowSetting
  effectivePreviewReflow: typeof effectivePreviewReflow
  swapStyle: typeof swapStyle
  initOnlyChanged: typeof initOnlyChanged
  sessionState: typeof sessionState
  initVditor: typeof initVditor
  renderCacheThemeKey: typeof renderCacheThemeKey
  runRewrap: () => void
  runFormatTable: () => void
  shiftHeadingLevel: (direction: -1 | 1, section?: boolean) => void
  prepareRewrapDocument: () => void
  runRewrapDocument: (markdown: string) => void
  runOutlineSectionMove: (
    source: OutlineHeadingIdentity,
    target: OutlineHeadingIdentity,
    placement: 'before' | 'after',
  ) => void
  prepareOutlineSectionMove: (
    message: Extract<HostMessage, { command: 'prepare-outline-section-move' }>,
  ) => void
  finishOutlineSectionMove: (
    message: Extract<HostMessage, { command: 'outline-section-move-outcome' }>,
  ) => void
  applyAutoWrapConfig: (
    options: VmdeConfigOptions | undefined,
    rerender: boolean,
  ) => void
  cancelAutoWrap: () => void
  /** Task 735: renders a large whole-text update over several tasks; false: render it whole. */
  renderHostUpdateInSlices?: (update: {
    content: string
    hostText: string
    epoch: number
    rendered: () => void
    shown: () => void
  }) => boolean
  /** Task 735: whether `renderHostUpdateInSlices` takes this text in the current mode. */
  slicesHostUpdate?: (content: string) => boolean
}

let routerDeps: MessageRouterDeps | undefined

export function configureMessageRouter(deps: MessageRouterDeps): void {
  routerDeps = deps
}

function getRouterDeps(): MessageRouterDeps {
  if (!routerDeps) {
    throw new Error(
      '[message-router] configureMessageRouter() must run before any host message is handled',
    )
  }
  return routerDeps
}

// Git-gutter diff markers for the current document (tasks 15/16).
let lastDiffChanges: DiffChange[] = []
// Task 38: the content we already booted Vditor from via the inlined `#vmark-init` payload (null when
// we didn't inline-init). The host still posts `init` after `ready`; that echo with identical content
// is no-op'd in handleUpdate so it doesn't re-mount (which would reset caret/scroll). Set by
// markInlineInited, called from main.ts's bootstrap right after it drives the inline payload through
// handleUpdate directly (so that first call isn't itself skipped by the still-null guard below).
let inlineInitedContent: string | null = null

export function markInlineInited(content: string): void {
  inlineInitedContent = content
}

type UpdateMessage = Extract<HostMessage, { command: 'update' }>
type CheckboxHistory = NonNullable<UpdateMessage['previewTaskCheckboxHistory']>

interface OwnedCheckboxHistory {
  history: CheckboxHistory
  inner: InnerVditor
  mode: string
  store: HistoryStore
  nativeSlot: HistorySlotToken
}

function ownedCheckboxHistory(msg: UpdateMessage): OwnedCheckboxHistory | null {
  const history = msg.previewTaskCheckboxHistory
  if (
    !history ||
    history.before === history.after ||
    history.renderedAfter !== msg.content ||
    !isPendingPreviewTaskCheckboxHistoryUpdate(
      history.requestId,
      history.before,
      history.after,
    )
  )
    return null
  const inner = innerVditor()
  const mode = inner?.currentMode
  const store = historyStoreOf(inner)
  const nativeSlot = mode ? store?.slot(mode as HistoryMode) : undefined
  if (
    !inner ||
    !mode ||
    !store ||
    !nativeSlot ||
    typeof inner.undo?.addToUndoStack !== 'function' ||
    getRouterDeps().sessionState.editSync?.snapshotExactMarkdown() !==
      history.before
  )
    return null
  return {
    history,
    inner,
    mode,
    store,
    nativeSlot,
  }
}

function setHostUpdateValue(
  content: string,
  owned: OwnedCheckboxHistory | null,
): void {
  const beforeRendered = owned ? vditor.getValue() : undefined
  preserveCaretAndScroll(window.vditor, () => {
    if (owned) checkpointEditorUndo(owned.inner)
    // Only a pending, exact-source checkbox transaction keeps native history. An ordinary external
    // update clears it inside Vditor's own `setValue(content, true)`, and the history starts there
    // (Task 603 item 3). That clear takes the base before the caret is restored, so the base holds
    // a root-level caret marker (or none), not a text caret. That is intended: Task 597's restore
    // places the caret at the change site on the Undo that returns to this base, and Vditor's
    // `recordFirstPosition` moves the base caret on the first key where the DOM still equals it.
    // A base with the restored caret was tried and sent Undo back to the caret held at update time
    // (for example the document start), which is worse. `setValue` also armed a delayed
    // after-render record that would add a second, caret-only entry 800 ms later.
    vditor.setValue(content, !owned)
    if (!owned) {
      // Keep the record's callback (counter, cache, render work); drop only its undo entry.
      disarmAfterRenderUndoEntry(innerVditor())
      return
    }
    checkpointEditorUndo(owned.inner)
    // Re-read now: the entry belongs to the slot captured before the checkpoints.
    const nativeState =
      owned.store.slot(owned.mode as HistoryMode) === owned.nativeSlot
        ? owned.store.top(owned.mode as HistoryMode)
        : undefined
    if (!nativeState) return
    recordRewrapDocumentHistory({
      owner: owned.inner,
      mode: owned.mode,
      nativeState,
      beforeRendered: beforeRendered ?? owned.history.before,
      beforeExact: owned.history.before,
      afterRendered: vditor.getValue(),
      afterExact: owned.history.after,
    })
  })
}

// Task 643: replay one checkbox toggle made in Preview while the edit view was not yet built, through
// the same owned-history path a live toggle uses, so each stays one native Undo step. Called by the
// deferred edit view build, in the order the toggles were made.
export function replayDeferredCheckboxHistory(
  entry: Omit<CheckboxHistory, 'requestId'>,
): void {
  const inner = innerVditor()
  const mode = inner?.currentMode
  const store = historyStoreOf(inner)
  const nativeSlot = mode ? store?.slot(mode as HistoryMode) : undefined
  const owned: OwnedCheckboxHistory | null =
    inner &&
    mode &&
    store &&
    nativeSlot &&
    typeof inner.undo?.addToUndoStack === 'function'
      ? {
          history: { requestId: 'deferred-replay', ...entry },
          inner,
          mode,
          store,
          nativeSlot,
        }
      : null
  setHostUpdateValue(entry.renderedAfter, owned)
  getRouterDeps().sessionState.editSync?.reseed(undefined, entry.after)
}

// Task 643: a Preview-first open has no edit view, so an outside change is held as text and the
// visible Preview re-renders from it. A checkbox echo of a click this webview made (it names the text
// held now) extends the queued history; any other change voids it.
function applyDeferredUpdate(msg: UpdateMessage): void {
  const { sessionState } = getRouterDeps()
  const view = sessionState.deferredEditView
  sessionState.hostRevision = msg.revision
  // Task 733: no edit DOM exists; the model session only holds the host text and epoch.
  if (view)
    sessionState.modelSession?.onHostText(
      msg.raw ?? msg.content,
      msg.epoch ?? 0,
    )
  if (!view || msg.content === view.text) return
  const history = msg.previewTaskCheckboxHistory
  const owned =
    history !== undefined &&
    history.before !== history.after &&
    history.before === view.text &&
    history.renderedAfter === msg.content &&
    isPendingPreviewTaskCheckboxHistoryUpdate(
      history.requestId,
      history.before,
      history.after,
    )
  view.text = msg.content
  // A re-init after the stream (or a failed restore) must start from this text, not the opening one.
  if (sessionState.lastInitMsg) sessionState.lastInitMsg.content = msg.content
  if (owned)
    view.history.push({
      before: history.before,
      after: history.after,
      renderedAfter: history.renderedAfter,
    })
  else view.history = []
  sessionState.editSync?.reseed(msg.incrementalSeed, msg.content)
  if (!refreshVisiblePreviewAfterHostUpdate(msg.content))
    (window as any).__vmdeInvalidatePreview?.('content')
}

// Task 646 + the update branch of handleUpdate: replace the DOM with the host's text.
// `whole`: the replay recovery needs the finished DOM when this returns.
function applyHostUpdate(
  msg: UpdateMessage,
  options: { whole?: boolean } = {},
): void {
  // Task 646: typing not yet posted is posted now, while the old revision is still held, so the
  // host refuses it visibly instead of the DOM replacement dropping it silently.
  // A repost of the revision already applied (after a rollback or a refused stale edit) is not
  // newer than the webview's text, so its pending typing stays.
  if (msg.revision !== getRouterDeps().sessionState.hostRevision)
    getRouterDeps().sessionState.editSync?.flushHistoryInput()
  getRouterDeps().sessionState.hostRevision = msg.revision
  const ownedHistory = ownedCheckboxHistory(msg)
  getRouterDeps().cancelAutoWrap()
  if (
    !options.whole &&
    !ownedHistory &&
    getRouterDeps().renderHostUpdateInSlices?.({
      content: msg.content,
      hostText: msg.raw ?? msg.content,
      epoch: msg.epoch ?? 0,
      shown: () => {
        getRouterDeps().sessionState.deltaSync?.afterUpdate?.(true)
      },
      rendered: () => {
        const { editSync } = getRouterDeps().sessionState
        editSync?.reseed(msg.incrementalSeed, msg.content)
        editSync?.reportDocMode()
        if (!refreshVisiblePreviewAfterHostUpdate(msg.content))
          (window as any).__vmdeInvalidatePreview?.('content')
        if (window.vditor && lastDiffChanges.length)
          renderDiffMarkers(window.vditor, lastDiffChanges)
      },
    })
  )
    return
  getRouterDeps().sessionState.applyingExtensionUpdate = true
  try {
    // setValue rebuilds the DOM and would drop the caret/scroll to the top (#1912).
    // For an external update landing while the user edits, keep them put.
    setHostUpdateValue(msg.content, ownedHistory)
    // The DOM was rebuilt wholesale. Replace the stale cache from the host-canonical
    // snapshot in bounded post-paint batches; an ineligible update just invalidates.
    getRouterDeps().sessionState.editSync?.reseed(
      msg.incrementalSeed,
      ownedHistory?.history.after ?? msg.content,
    )
    // Task 733: the DOM was rebuilt from the host text; the model session builds again on the next
    // animation frame (Vditor can finish a rebuild in later microtasks).
    getRouterDeps().sessionState.modelSession?.onHostText(
      msg.raw ?? msg.content,
      msg.epoch ?? 0,
    )
    getRouterDeps().sessionState.editSync?.reportDocMode()
    // The host replaced the active edit DOM, so an older Preview commit cannot be reused.
    // Reseed the exact host source before refreshing a visible Preview/SV pane; the matching
    // source-render callback is the only event that can unlock source-owned controls.
    const refreshedPreview = refreshVisiblePreviewAfterHostUpdate(
      ownedHistory?.history.after ?? msg.content,
    )
    if (!refreshedPreview) (window as any).__vmdeInvalidatePreview?.('content')
  } finally {
    setTimeout(() => {
      getRouterDeps().sessionState.applyingExtensionUpdate = false
      // setValue re-rendered the blocks → re-apply the gutter bars.
      if (window.vditor && lastDiffChanges.length) {
        renderDiffMarkers(window.vditor, lastDiffChanges)
      }
    }, 0)
  }
}

// Task 733: a reload keeps the old inline payload, but the host moved to a new epoch with the echo.
// The session must adopt it, or every delta carries a stale epoch (M1). The first-open echo has the
// epoch the session already holds: it changes nothing, or it would drop deltas the host accepted (N1).
// A new epoch follows the host-own rule of `onRebind`: typing the host does not hold, or a dirty
// unit, forces the next publication whole.
function adoptInlineInitEpoch(msg: UpdateMessage): void {
  const { sessionState } = getRouterDeps()
  const session = sessionState.modelSession
  // 036 core C5 (R34.3): the echo waits for an active composition during a replay, as an update does.
  if (session?.deferUpdateForComposition?.(msg, adoptInlineInitEpoch)) return
  const epoch = msg.epoch ?? 0
  if (session?.deltaPort().epoch() === epoch) {
    sessionState.deltaSync?.onUpdate(msg)
    return
  }
  const content = msg.raw ?? msg.content
  sessionState.deltaSync?.onRebind({ epoch, afterSequence: 0, content })
  session?.onHostText(content, epoch, { sameDom: true })
}

// Task 733 / 010 (shared rules 3.7): while the text model owns the text, an update is compared with
// the model text, not the DOM's serialization: the DOM can hold typing (or a table command) that is
// not published yet, and replacing it with the host text would drop that change silently (Q-62).
// A different text is applied by units; 'fallback' sends the update down today's whole path.
type HostApply = 'same' | 'applied' | 'fallback'

/** The caret as its top-level block's index and a text offset inside that block (O(block), 010-R N3). */
interface UnitCaret {
  readonly anchor: Node
  readonly index: number
  readonly offset: number
}

function captureUnitCaret(root: HTMLElement): UnitCaret | undefined {
  const selection = document.getSelection()
  const anchor = selection?.anchorNode
  if (!selection || !anchor || !root.contains(anchor) || anchor === root)
    return undefined
  let top: Node = anchor
  while (top.parentNode && top.parentNode !== root) top = top.parentNode
  const index = Array.prototype.indexOf.call(root.children, top)
  if (index < 0) return undefined
  let offset = anchor.nodeType === Node.TEXT_NODE ? selection.anchorOffset : 0
  const walker = document.createTreeWalker(top, NodeFilter.SHOW_TEXT)
  for (let node = walker.nextNode(); node && node !== anchor; )
    if (!node.contains(anchor)) {
      offset += (node as Text).length
      node = walker.nextNode()
    } else break
  return { anchor, index, offset }
}

/** Keeps a caret outside the replaced units; puts one inside them back at its offset in the new block. */
function restoreUnitCaret(
  root: HTMLElement,
  caret: UnitCaret | undefined,
): void {
  if (!caret || caret.anchor.isConnected) return
  const top = root.children[caret.index]
  if (!top) return
  const walker = document.createTreeWalker(top, NodeFilter.SHOW_TEXT)
  let left = caret.offset
  let last: Text | undefined
  for (let node = walker.nextNode() as Text | null; node; ) {
    last = node
    if (left <= node.length) break
    left -= node.length
    node = walker.nextNode() as Text | null
  }
  if (!last) return
  const range = document.createRange()
  range.setStart(last, Math.min(left, last.length))
  range.collapse(true)
  // Deliberate: the caret stays in the block the host change replaced.
  writeSelection(range)
}
/**
 * Applies the host change by units with caret and scroll kept (010-R N3). A throw after the render
 * wrote the DOM leaves units the model cannot trust (010-R F10): the model turns off and the caller
 * runs today's whole path.
 */
function applyKeepingCaret(
  session: NonNullable<
    ReturnType<typeof getRouterDeps>['sessionState']['modelSession']
  >,
  diff: { from: number; to: number; insert: string },
): boolean {
  const root = window.vditor ? activeModeElement(window.vditor) : null
  // The live selection stays when it is outside the replaced units; no read from the document start.
  const caret = root ? captureUnitCaret(root) : undefined
  const scroller = root ? findScroller(root) : undefined
  const scrollTop = scroller?.scrollTop
  try {
    const applied = session.applyText?.([diff], 'host').kind === 'applied'
    if (applied && root) restoreUnitCaret(root, caret)
    if (scroller && scrollTop !== undefined) scroller.scrollTop = scrollTop
    return applied
  } catch (error) {
    reportError(error, 'host update by units')
    try {
      session.turnOff('sync-error')
    } catch {
      // The session is unusable; the whole path still runs.
    }
    return false
  }
}

type Change = { from: number; to: number; insert: string }

/** Changes of pending typing against the model text, taken into the model; [] when none; undefined: not takeable. */
function takePendingTyping(
  session: NonNullable<
    ReturnType<typeof getRouterDeps>['sessionState']['modelSession']
  >,
): readonly Change[] | undefined {
  const port = session.deltaPort?.()
  if (!port?.hasDirty?.()) return []
  // The sequence only stamps `changedAt`; the typing is posted after the host change.
  const prepared = port.prepareDelta(1)
  return prepared.kind === 'changes' ? prepared.changes : undefined
}

/**
 * The host change shifted past the typing before it, and the typing shifted past the host change for
 * the host text; undefined when they touch (the host text then wins).
 */
/** The changes from `base` to the model text now, as one span (the deltas the host did not answer). */
function unansweredSince(
  session: NonNullable<
    ReturnType<typeof getRouterDeps>['sessionState']['modelSession']
  >,
  base: string,
): readonly Change[] {
  const now = session.deltaPort?.().modelText()
  const change = now === undefined ? null : singleSpanDiff(base, now)
  return change ? [change] : []
}

function rebaseHostChange(
  host: Change,
  typed: readonly Change[],
): { host?: Change; typing: Change[] } | undefined {
  let before = 0
  const hostDelta = host.insert.length - (host.to - host.from)
  const typing: Change[] = []
  for (const change of typed) {
    const delta = change.insert.length - (change.to - change.from)
    if (
      change.to < host.from ||
      (change.to === host.from && change.from < host.from)
    ) {
      before += delta
      typing.push(change)
    } else if (
      change.from > host.to ||
      (change.from === host.to && change.to > host.to)
    )
      typing.push({
        from: change.from + hostDelta,
        to: change.to + hostDelta,
        insert: change.insert,
      })
    else return undefined
  }
  return {
    host: {
      from: host.from + before,
      to: host.to + before,
      insert: host.insert,
    },
    typing,
  }
}

/** The bookkeeping of a host update applied by units: revision, history, epoch, edit sync, typing. */
function finishHostApply(
  msg: UpdateMessage,
  session: NonNullable<
    ReturnType<typeof getRouterDeps>['sessionState']['modelSession']
  >,
  content: string,
  hostChanged: boolean,
  typing: readonly Change[],
): void {
  const { sessionState } = getRouterDeps()
  sessionState.hostRevision = msg.revision
  // The Undo history follows today's rule: cleared unless an owned checkbox transaction (Task 603). An
  // update that changes no text beyond our unanswered deltas is no outside change: history stays.
  if (hostChanged && !ownedCheckboxHistory(msg))
    historyStoreOf(innerVditor())?.reset()
  // Q-80: the units stay; only the host text, epoch and revision move.
  session.adoptHostEpoch?.(content, msg.epoch ?? 0)
  // Host-originated bytes (as `applyHostUpdate`): edit sync's anchors restart from them (010-R F6).
  if (hostChanged) sessionState.editSync?.reseed(msg.incrementalSeed, content)
  sessionState.editSync?.reportDocMode()
  // G5: typing outside the window was kept; publish it on the new epoch.
  if (
    typing.length > 0 &&
    sessionState.deltaSync?.publishApplied?.(content, typing)?.kind !== 'delta'
  )
    // Not posted (awaiting, latched, limits): the host holds `content`, so the typing is pending
    // again against it and the scheduled publication takes it (DR2).
    session.reopenTyping?.(content)
  sessionState.editSync?.schedule?.()
  if (!refreshVisiblePreviewAfterHostUpdate(msg.content))
    (window as any).__vmdeInvalidatePreview?.('content')
  setTimeout(() => {
    if (window.vditor && lastDiffChanges.length)
      renderDiffMarkers(window.vditor, lastDiffChanges)
  }, 0)
}

function applyHostUpdateByUnits(msg: UpdateMessage): HostApply {
  const session = getRouterDeps().sessionState.modelSession
  if (!session?.ownsText?.()) return 'fallback'
  const modelText = session.deltaPort?.().modelText()
  if (modelText === undefined) return 'fallback'
  const content = (msg.raw ?? msg.content).replace(/\r\n?/gu, '\n')
  if (content === modelText) return 'same'
  const { sessionState } = getRouterDeps()
  // DR3: an update that ended the epoch below deltas posted in it answers the text before them; those
  // changes are re-applied on the new epoch past the host change, as pending typing is.
  const refusedBase = sessionState.deltaSync?.takeRefusedBase?.()
  const base = refusedBase ?? modelText
  // Typing the model has not taken yet (a Vditor block spin marks the root structure, which no apply
  // window can bound) is taken into the model first; the host change is applied beside it and the
  // typing is published on the new epoch (G5, DR1). On overlap the host text wins (today's path).
  const taken = takePendingTyping(session)
  if (taken === undefined) return 'fallback'
  const typed =
    refusedBase === undefined ? taken : unansweredSince(session, base)
  // A fallback after the typing was taken gives it back first, so today's path flushes it (DR2).
  const giveBack = (): 'fallback' => {
    if (taken.length > 0 || refusedBase !== undefined)
      session.reopenTyping?.(modelText)
    return 'fallback'
  }
  const diff = singleSpanDiff(base, content)
  const rebased = diff ? rebaseHostChange(diff, typed) : { typing: [...typed] }
  if (!rebased) return giveBack()
  getRouterDeps().cancelAutoWrap()
  if (rebased.host && !applyKeepingCaret(session, rebased.host))
    return giveBack()
  finishHostApply(msg, session, content, diff !== null, rebased.typing)
  return 'applied'
}

const isInlineInitEcho = (msg: UpdateMessage): boolean =>
  msg.type === 'init' &&
  inlineInitedContent !== null &&
  msg.content === inlineInitedContent

export function handleUpdate(msg: UpdateMessage) {
  // Even a same-content init identifies a new accepted host update boundary. A picker opened
  // against the preceding editor/session must fail closed before the inline-init early return.
  invalidateEmojiInsertion()
  const adoptRevision = () => {
    getRouterDeps().sessionState.hostRevision = msg.revision
  }
  if (msg.type === 'init') {
    resetOpenMetrics({ initReceivedMs: openClock() })
    adoptRevision()
    // This text is newer than an update kept while the surface was built.
    getRouterDeps().sessionState.deferredHostUpdate = null
    setEmojiPickerCloseOnSelect(msg.options?.emojiPickerCloseOnSelect !== false)
    setEmojiPickerRecentState(msg.emojiRecents)
    // Task 631 F2: the shared toolbar state is known before the toolbar is built, so its first
    // paint is already collapsed or expanded. Set ahead of the inline-init echo return below.
    receiveToolbarCollapsed(msg.toolbarCollapsed)
    // Task 38: the host re-sends `init` after `ready` even when we already inline-inited. If this echo
    // carries the same content we booted from `#vmark-init`, skip the re-mount (it would reset
    // caret/scroll). Cleared either way so a genuine re-init (content changed mid-open) still runs.
    if (inlineInitedContent !== null && msg.content === inlineInitedContent) {
      inlineInitedContent = null
      adoptInlineInitEpoch(msg)
      return
    }
    inlineInitedContent = null
    // A fresh editor: drop any stale gutter bars from a previous instance.
    lastDiffChanges = []
    clearDiffMarkers()
    document.body.setAttribute('data-wiki-file', msg.wiki?.enabled ? '1' : '0')
    getRouterDeps().applyBodyOptions(msg.options)
    getRouterDeps().applyAutoWrapConfig(msg.options, false)
    getRouterDeps().applyPreviewReflowSetting(
      getRouterDeps().effectivePreviewReflow(msg.options),
    )
    try {
      getRouterDeps().initVditor(msg)
    } catch (error) {
      // Init failed with the saved options — log it to the Output channel (not the
      // hidden webview console, task 151 item 3) and retry with content only.
      reportError(error, 'initVditor failed; retrying with content only')
      // The retry carries no epoch, so the model session stays off until the next host text.
      getRouterDeps().initVditor({ content: msg.content })
      saveVditorOptions()
    }
  } else if (getRouterDeps().sessionState.deferredEditView) {
    applyDeferredUpdate(msg)
  } else if (
    getRouterDeps().sessionState.streaming ||
    getRouterDeps().sessionState.surfaceBuilding
  ) {
    // A large doc is still streaming in; getValue() is partial. Don't diff/setValue
    // against it (would clobber the stream with a monolithic re-render). The content
    // being streamed is already this init's content. Task 646: keep the update and replay it when
    // the stream ends; nothing re-sends an outside change that arrives during the stream.
    getRouterDeps().sessionState.deferredHostUpdate = msg
    return
  } else {
    applyLiveUpdate(msg, adoptRevision)
  }
}

/**
 * Task 733 / 036 (E, fix design 3.5): an update with a newer epoch during a replay goes to the replay
 * recovery first, before the unit path and the whole-document `getValue()` below: the replay ends and the
 * host text renders through the bounded writer. false when no replay is active (today's path).
 */
function recoverReplayUpdate(msg: UpdateMessage): boolean {
  const { sessionState } = getRouterDeps()
  const session = sessionState.modelSession
  const content = msg.raw ?? msg.content
  const outcome = session?.recoverReplay?.(
    content,
    msg.epoch ?? 0,
    msg.replayAfterOp,
    // 036 core C5 (R3.1, R4.1): the whole render renders the recovery's updated target, with the host's
    // content contract (`doc-sync.ts`); the seed belongs to the original text, so it is dropped.
    (text) =>
      applyHostUpdate(
        {
          ...msg,
          content: escapeTableCodePipes(text),
          raw: text,
          incrementalSeed: undefined,
        },
        { whole: true },
      ),
  )
  if (outcome === undefined || outcome === 'none') return false
  // The host text cannot render by units: whole, with no compare against the DOM's serialization.
  if (outcome === 'fallback') {
    applyHostUpdate(msg, { whole: true })
    return true
  }
  getRouterDeps().cancelAutoWrap()
  sessionState.hostRevision = msg.revision
  // An outside text: the Undo history follows today's rule (cleared unless an owned checkbox transaction).
  if (!ownedCheckboxHistory(msg)) historyStoreOf(innerVditor())?.reset()
  sessionState.editSync?.reseed(msg.incrementalSeed, msg.content)
  sessionState.editSync?.reportDocMode()
  if (!refreshVisiblePreviewAfterHostUpdate(msg.content))
    (window as any).__vmdeInvalidatePreview?.('content')
  return true
}

/** Task 735: whether the surface already shows `content`. The serialization that answers this blocked up to
 *  1 s on a large document, so there the text the surface is known to hold is compared instead. A known
 *  text that differs only in form renders again, which costs time but loses nothing of the document. */
function surfaceShows(content: string): boolean {
  const { sessionState, slicesHostUpdate } = getRouterDeps()
  const known = slicesHostUpdate?.(content)
    ? (sessionState.editSync?.knownSurfaceText() ?? null)
    : null
  return (known ?? vditor.getValue()) === content
}

/** A non-init update outside a deferred view and a stream: by units, by setValue, or the same text. */
function applyLiveUpdate(msg: UpdateMessage, adoptRevision: () => void): void {
  if (recoverReplayUpdate(msg)) return
  const byUnits = applyHostUpdateByUnits(msg)
  if (byUnits === 'applied') return
  if (byUnits === 'fallback' && !surfaceShows(msg.content)) {
    applyHostUpdate(msg)
    return
  }
  // The webview already shows this text: it still holds the host's revision from now on.
  adoptRevision()
  // Task 733: the same DOM may come with a new epoch, so the model builds again.
  getRouterDeps().sessionState.modelSession?.onHostText(
    msg.raw ?? msg.content,
    msg.epoch ?? 0,
    { sameDom: true },
  )
}

function handleSetTheme(msg: Extract<HostMessage, { command: 'set-theme' }>) {
  ;(window as any).__vmdeInvalidatePreview?.('config')
  const themeKind = msg.themeKind ?? msg.theme
  applyThemeKind(themeKind)
  // Live re-theme without re-initialising (keeps cursor/scroll). Chrome colors
  // already follow via --vscode-* CSS vars.
  const theme = themeMode(msg.theme)
  // Keep the mode current so the D2 'auto' theme picks the right light/dark palette when D2
  // re-renders below. Set BEFORE rethemeDiagrams.
  setD2Config({ mode: theme, themeKind })
  // …and the render cache's key too (task 436). A workbench flip arrives as `set-theme` and NOTHING
  // else — the host posts only this one command (editor-session.ts, onDidChangeActiveColorTheme) —
  // while `themeKey` is `mode|contentTheme|fontSize`. Without this, a flip that moves the mode left
  // the key at the PRE-flip mode: every render PUT afterwards was filed under the wrong mode, and a
  // later open in that mode could be served those SVGs — wrong colours out of the cache, not merely
  // a miss. It also makes the cache-first re-theme lookup below possible at all, since that hashes
  // with whatever key is current. BEFORE rethemeDiagrams, for the same reason config-changed does.
  // (A content theme that pins its own light/dark keeps `effectiveThemeKind` stable, so those
  // themes never drifted — only `auto` did.)
  setRenderCacheConfig({
    themeKey: getRouterDeps().renderCacheThemeKey({
      ...(getRouterDeps().sessionState.lastInitMsg ?? { content: '' }),
      theme,
      themeKind,
    } as InitPayload),
    mode: theme,
  })
  // A VS Code theme flip re-themes EVERYTHING — route through the single authority with all flags on.
  rethemeDiagrams({
    theme,
    code: true,
    mermaid: true,
    echarts: true,
    smiles: true,
    flowchart: true,
    vega: true,
    monoGroup: true,
    geo: true,
    d2: true,
  })
}

function handleEmojiRecents(
  msg: Extract<HostMessage, { command: 'emoji-recents' }>,
) {
  setEmojiPickerRecentState(msg.state)
}

function handleToolbarCollapsed(
  msg: Extract<HostMessage, { command: 'toolbar-collapsed' }>,
) {
  receiveToolbarCollapsed(msg.collapsed)
}

// Task 649: a live toggle or size change moves block boxes, so geometry caches that listen to a
// window `resize` (table handles, list fold glyphs) re-measure once, and the Git change bars (placed
// from block offsets, repainted only on `diff-info`) are drawn again from the last known changes.
function refreshAfterSectionIndentChange(
  before: VmdeConfigOptions | undefined,
  after: VmdeConfigOptions | undefined,
) {
  const enabled = after?.sectionIndent === true
  const sameSetting =
    (before?.sectionIndent === true) === enabled &&
    resolveSectionIndentSize(before?.sectionIndentSize) ===
      resolveSectionIndentSize(after?.sectionIndentSize)
  if (sameSetting || !window.vditor) return
  window.dispatchEvent(new Event('resize'))
  if (lastDiffChanges.length) renderDiffMarkers(window.vditor, lastDiffChanges)
}

// biome-ignore lint/complexity/noExcessiveCognitiveComplexity: applies a live config-changed message across every reload-without-reinit vs constructor-only-option branch; pre-existing (task 469 baseline)
function handleConfigChanged(
  msg: Extract<HostMessage, { command: 'config-changed' }>,
) {
  setEmojiPickerCloseOnSelect(msg.options?.emojiPickerCloseOnSelect !== false)
  setPreviewTaskCheckboxesEnabled(
    msg.options?.interactivePreviewCheckboxes === true,
  )
  ;(window as any).__vmdeInvalidatePreview?.('config')
  // Live config reload (task 26): body-attr / CSS-var options apply without
  // touching Vditor. Constructor-only options (toolbar, word count, …) can't
  // — re-init Vditor with the merged options, preserving the current content.
  const indentBefore = getRouterDeps().sessionState.lastInitMsg?.options
  getRouterDeps().applyBodyOptions(msg.options)
  refreshAfterSectionIndentChange(indentBefore, msg.options)
  getRouterDeps().applyAutoWrapConfig(msg.options, true)
  getRouterDeps().applyPreviewReflowSetting(
    getRouterDeps().effectivePreviewReflow(msg.options),
  )
  // Link-open policy is a plain runtime flag — apply it live (no re-init needed).
  applyLinkOpenSetting(msg.options?.linkOpenWithModifier)
  // Task 733 / 036 D-18: the IR-owned Undo/Redo chords apply live (validated, swapped whole).
  applyUndoRedoKeys(msg.options?.undoRedoKeys)
  // Task 392 — paste-a-URL-as-a-link, on by default and switchable off.
  applyPasteUrlSetting(msg.options?.pasteUrlAsLink)
  // Task 640 — the wrap-hint last-piece rule applies live, before any init-only re-init below.
  applyWrapHintsSetting(msg.options?.wrapHintsMinLastPiece)
  // Task 218 — a change to vmde.paste.csvFormat must take effect without a reopen, exactly like
  // the URL-paste toggle above.
  applyPasteCsvSetting(msg.options?.pasteCsvAsTable)
  // Task 243 — which heading-slug flavor `#fragment` anchor links resolve against.
  applySlugifyModeSetting(msg.options?.slugifyMode)
  // Task 184 — the cache themeKey is plain runtime state; apply live. A live theme/engine change
  // (below) also re-renders diagrams, which re-populates the cache under the new key.
  const effectiveTheme =
    typeof msg.theme === 'string'
      ? msg.theme
      : (getRouterDeps().sessionState.lastInitMsg?.theme ?? 'light')
  const effectiveThemeKind =
    msg.themeKind ??
    getRouterDeps().sessionState.lastInitMsg?.themeKind ??
    effectiveTheme
  applyThemeKind(effectiveThemeKind)
  const mergedOptions = {
    ...getRouterDeps().sessionState.lastInitMsg?.options,
    ...msg.options,
  }
  // Task 408 — themeKey is now only the GLOBAL fragment (mode/contentTheme/fontSize — see the
  // reduced renderCacheThemeKey in vditor-init.ts); per-engine settings (mermaidTheme, d2Layout,
  // …) feed hashOf's per-lang fragment instead (render-cache-client.ts's engineCacheKeyFragment,
  // driven by `options` below), so a single engine's setting change no longer invalidates every
  // other engine's cached SVGs.
  setRenderCacheConfig({
    themeKey: getRouterDeps().renderCacheThemeKey({
      ...(getRouterDeps().sessionState.lastInitMsg ?? { content: '' }),
      options: mergedOptions,
      theme: effectiveTheme,
      themeKind: effectiveThemeKind,
    } as InitPayload),
    options: mergedOptions,
    // Keep the native-miss offscreen re-render on the current theme (cdn is init-stable).
    mode: themeMode(effectiveTheme),
  })
  // Task 408 — replaces the 8 hand-written `xxxChanged` comparisons that used to live here with a
  // pure, engine-registry-driven diff (diagramConfigDelta) + a generic per-strategy dispatcher
  // (rethemeFlagsFor). See diagram-config-delta.ts for the exhaustiveness net (every
  // VmdeConfigOptions key is either an engine's own configKey or explicitly classified
  // non-diagram) and message-router.test.ts's "task 408 pin" describe block, which asserts this
  // dispatches identically to the old hand-written code for every single-setting case.
  const delta = diagramConfigDelta(
    getRouterDeps().sessionState.lastInitMsg?.options,
    msg.options,
  )
  const contentThemeChanged = delta.changed.has('contentTheme')
  const codeThemeChanged = delta.changed.has('codeTheme')
  // Keep the D2 + geo config current so a re-render uses the new engine/theme/basemap (set before any
  // re-render).
  setD2Config(d2ConfigFromOptions(msg.options))
  ;(window as any).__vmdeAllowRemoteImages = msg.options?.allowRemoteImages
  // Mode rides on a config message for both content-theme pairing and ordinary VS Code theme
  // flips. A non-theme config change carries no msg.theme.
  if (typeof msg.theme === 'string' || typeof msg.themeKind === 'string')
    setD2Config({
      mode: themeMode(msg.theme ?? effectiveTheme),
      themeKind: effectiveThemeKind,
    })
  // Rendering theme (task 82): a GitHub theme pins the editor's light/dark mode to
  // its own (so content + code blocks are themed, not VS Code-dark). The host sends
  // the new effective mode in msg.theme; re-theme live so the content follows it.
  // (contentThemeChanged was computed above, from `delta` — task 408.)
  // Hoisted once: `getRouterDeps()` was called fresh at every access below, so strictNullChecks
  // couldn't carry a `lastInitMsg` truthy-check across separate calls (each is a distinct
  // expression to the compiler, even though the getter is a stable singleton within one
  // synchronous handler invocation). One `deps` const, and a `lastInitMsg` const in each branch
  // right after its own guard, are what let the existing narrowing actually apply — no other
  // behaviour change (task 499's untested-router caveat — kept this fix as literal as possible).
  const deps = getRouterDeps()
  if (
    deps.sessionState.lastInitMsg &&
    deps.initOnlyChanged(deps.sessionState.lastInitMsg.options, msg.options)
  ) {
    const lastInitMsg = deps.sessionState.lastInitMsg
    // Task 643: with no edit view built, the document is the held text; the edit DOM is empty.
    const content =
      deps.sessionState.deferredEditView?.text ??
      (window.vditor &&
      !deps.sessionState.applyingExtensionUpdate &&
      !deps.sessionState.streaming
        ? vditor.getValue()
        : lastInitMsg.content)
    // Task 637: a `wikiEnabled` flip drops the stored keys — they belong to the previous state and
    // the host's `wiki-update` for the new one follows `config-changed` (pending until then).
    const wikiEnabled = msg.options?.wikiEnabled ?? lastInitMsg.wiki?.enabled
    const wiki = lastInitMsg.wiki
      ? wikiEnabled === lastInitMsg.wiki.enabled
        ? lastInitMsg.wiki
        : { enabled: wikiEnabled }
      : lastInitMsg.wiki
    const reinitOptions = {
      ...lastInitMsg.options,
      ...msg.options,
    }
    // Task 650: a `vmde.outline.defaultOpen` change makes the setting decide again, so the
    // remembered open state is dropped from the re-init (the host clears its stored copy too).
    if (
      msg.options?.showOutlineByDefault !==
      lastInitMsg.options?.showOutlineByDefault
    )
      delete reinitOptions.outlineOpen
    // Task 733: `lastInitMsg.raw` and `epoch` are stale copies and `content` is Lute text, so the new
    // editor's model builds from the old model's confirmed text, or stays off. Read before the
    // old session is disposed by `initVditor`.
    const confirmed = deps.sessionState.modelSession?.confirmedSnapshot()
    deps.initVditor(
      {
        ...lastInitMsg,
        content,
        theme: msg.theme ?? lastInitMsg.theme,
        themeKind: msg.themeKind ?? lastInitMsg.themeKind,
        options: reinitOptions,
        wiki,
      },
      { hostText: confirmed ?? null },
    )
    return
  }
  if (!deps.sessionState.lastInitMsg || !window.vditor) return
  const lastInitMsg = deps.sessionState.lastInitMsg
  const modeChanged =
    typeof msg.theme === 'string' && msg.theme !== lastInitMsg.theme
  const themeKindChanged =
    typeof msg.themeKind === 'string' && msg.themeKind !== lastInitMsg.themeKind
  lastInitMsg.options = {
    ...lastInitMsg.options,
    ...msg.options,
  }
  // Keep the mermaid-layout global current (task 112) so the initialize wrapper injects the new
  // `config.layout` and rethemeDiagrams' signature reflects it. Read from the MERGED options, not the
  // (possibly partial) config-change subset, so an unrelated setting change never clears it.
  ;(window as any).__vmdeMermaidLayout = lastInitMsg.options?.mermaidLayout
  // A content-theme or workbench-theme switch flips the effective light/dark mode — adopt the
  // host's effective mode so the re-theme below uses it. The github <link>/markdown-body class
  // toggle is handled by applyBodyOptions.
  if (typeof msg.theme === 'string') {
    lastInitMsg.theme = msg.theme
  }
  if (typeof msg.themeKind === 'string') lastInitMsg.themeKind = msg.themeKind
  // Live re-theme through the single authority (task 152 item 3) — each renderer gated by what
  // actually changed. rethemeFlagsFor (task 408) derives the 8 diagram flags from `delta`: a
  // group flips on contentThemeChanged (global — every engine reacts to a palette/mode flip) OR
  // its OWN engine(s)' configKeys changing (mermaidTheme/mermaidLayout for mermaid,
  // d2Layout/d2Theme/d2Sketch for d2, geoBasemap for geo, echartsTheme for echarts/mindmap;
  // flowchart/vega/smiles/mono have no own setting, so contentTheme is their only trigger, same
  // as before). `code` (hljs) isn't a diagram engine, so it stays a direct comparison here.
  const flags = rethemeFlagsFor(delta)
  rethemeDiagrams({
    theme: lastInitMsg.theme === 'dark' ? 'dark' : 'light',
    code:
      codeThemeChanged ||
      contentThemeChanged ||
      modeChanged ||
      themeKindChanged,
    mermaid: flags.mermaid || modeChanged || themeKindChanged,
    echarts: flags.echarts || modeChanged || themeKindChanged,
    flowchart: flags.flowchart || modeChanged || themeKindChanged,
    vega: flags.vega || modeChanged || themeKindChanged,
    smiles: flags.smiles || modeChanged || themeKindChanged,
    monoGroup: flags.monoGroup || modeChanged || themeKindChanged,
    geo: flags.geo || modeChanged || themeKindChanged,
    d2: flags.d2 || modeChanged || themeKindChanged,
  })
}

function handleReloadCss(msg: Extract<HostMessage, { command: 'reload-css' }>) {
  ;(window as any).__vmdeInvalidatePreview?.('config')
  // Live CSS swap (tasks 12/26): replace the customCss or external-CSS <style>
  // node in place.
  getRouterDeps().swapStyle(msg.id, msg.css)
}

// Task 513 — a local image was replaced on disk under the same path; its cached URL still serves
// the OLD bytes, so revalidate it. Fire-and-forget: nothing downstream waits on the repaint.
function handleAssetsChanged(
  msg: Extract<HostMessage, { command: 'assets-changed' }>,
) {
  void refreshChangedImages(document, msg.paths)
}

function handleGetCursorOffset(
  msg: Extract<HostMessage, { command: 'get-cursor-offset' }>,
) {
  // Reveal-in-Source (task 16): report the caret position so the host can select
  // the matching line. Restore the last in-editor caret first (the toolbar button
  // blurs the iframe and collapses the live selection). Reply with the line number
  // AND that line's text — both measured against vditor.getValue() — so the host
  // can match by content in the on-disk doc (which may differ by Vditor's on-load
  // reflow) rather than a raw offset that drifts across the two text spaces. Always
  // reply (line -1 when unresolved) so the host's awaited round-trip never hangs.
  let line = -1
  let lineText = ''
  if (window.vditor) {
    restoreEditorCaretIfLost()
    const offset = getCursorSourceOffset(window.vditor)
    if (offset >= 0) {
      const res = lineAndTextForOffset(window.vditor.getValue(), offset)
      line = res.line
      lineText = res.lineText
    }
  }
  vscode.postMessage({
    command: 'cursor-offset',
    requestId: msg.requestId,
    line,
    lineText,
  })
}

function handleDiffInfo(msg: Extract<HostMessage, { command: 'diff-info' }>) {
  // Git gutters (task 17): stash + render the change bars.
  lastDiffChanges = (msg.changes || []) as DiffChange[]
  if (window.vditor) renderDiffMarkers(window.vditor, lastDiffChanges)
}

function handleUploaded(msg: Extract<HostMessage, { command: 'uploaded' }>) {
  // Which markup a given uploaded kind gets is upload-handler's table (uploadedMarkup), not this
  // dispatcher's business — see the comment there.
  for (const f of msg.files) vditor.insertValue(uploadedMarkup(f))
}

// Scroll the webview to the Nth heading (the native-outline tree click, task 78, and — since
// task 243 — the host's resolution of a cross-doc `file.md#frag` anchor link too). Headings
// render in document order across IR/WYSIWYG/SV, so the source-parsed ordinal lines up with the
// Nth <h1-6> in the active editor element. The scroll+flash itself lives in outline.ts
// (scrollToHeadingIndex) so the webview's own same-doc `#fragment` click handling can call the
// SAME function in-process, without a host round-trip.
function handleScrollToHeading(
  msg: Extract<HostMessage, { command: 'scroll-to-heading' }>,
) {
  noteExplicitReadingPositionReveal()
  scrollToHeadingWithRetry(msg.index)
}

function handleRevealLine(
  msg: Extract<HostMessage, { command: 'reveal-line' }>,
) {
  noteExplicitReadingPositionReveal()
  revealLineWithRetry(
    {
      line: msg.line,
      lineText: msg.lineText,
      // Task 730 — a range's end line; anything else in the field is ignored.
      ...(typeof msg.endLine === 'number'
        ? {
            endLine: msg.endLine,
            endLineText:
              typeof msg.endLineText === 'string' ? msg.endLineText : undefined,
          }
        : {}),
    },
    beginE2EActivity('reveal-line'),
  )
}

function handleOpenFindReplace(
  msg: Extract<HostMessage, { command: 'open-find-replace' }>,
) {
  if (msg.mode !== 'find' && msg.mode !== 'replace') {
    logToHost('[main] invalid open-find-replace mode — dropped')
    return
  }
  // Task 580 CP2-13: any Find trigger arrives here, so a hoisted view exits before Find opens.
  exitHoistForFind()
  openFindReplace(msg.mode)
}

const FIND_WIDGET_ACTIONS = {
  next: true,
  previous: true,
  'toggle-case': true,
  'toggle-whole-word': true,
  'replace-one': true,
  'replace-all': true,
  close: true,
} satisfies Record<FindWidgetAction, true>

function handleFindWidgetAction(
  msg: Extract<HostMessage, { command: 'find-widget-action' }>,
) {
  if (!Object.hasOwn(FIND_WIDGET_ACTIONS, msg.action)) {
    logToHost('[main] invalid find-widget-action action — dropped')
    return
  }
  runFindWidgetAction(msg.action)
}

function handleEditorAction(
  msg: Extract<HostMessage, { command: 'editor-action' }>,
) {
  // Task 580 — checked against the dispatcher's own action table before it runs, so a drifted or
  // forged name is logged and dropped, the same contract as Task 579's Find actions above.
  if (!isEditorAction(msg.action)) {
    logToHost('[main] invalid editor-action action — dropped')
    return
  }
  runEditorAction(msg.action)
}

function handleToggleSectionFold() {
  toggleFoldAtCaret()
}

// Task 468 debugging — real-VS-Code evidence (repeatable, not intermittent) showed the HOST side
// of a cross-doc `file.md#frag` open doing everything right (target index resolved, panel found,
// `postMessage` awaited) while the webview never scrolled. Root cause: a freshly-opened panel's
// `scroll-to-heading` can arrive before Vditor has finished rendering the document into the DOM —
// `window.vditor` is assigned synchronously in vditor-init.ts, but heading elements only exist
// once Vditor's own (not guaranteed-synchronous) content render has run; `vditor-init.ts`'s
// `after()` callback is the documented "fully mounted" signal, and nothing here was waiting for
// it. `scrollToHeadingIndex` silently returns `false` when the DOM isn't ready yet (no headings
// to scroll to), and — unlike the host's own `findPanelForUri` poll for the analogous "not
// registered yet" race in asset-link-actions.ts — nothing retried: the message landed and did
// nothing, forever. Poll on the SAME 50ms/2s budget the host already uses for its half of this
// race; the common case (doc already open, outline-tree click) still succeeds on attempt #1.
const SCROLL_RETRY_INTERVAL_MS = 50
const SCROLL_RETRY_BUDGET_MS = 2000
function scrollWithRetry(
  label: string,
  attempt: (quiet: boolean) => boolean,
  waitedMs = 0,
  complete: () => void = () => {
    /* no E2E activity ledger for ordinary heading scrolls */
  },
): void {
  // Only the FIRST attempt logs through scrollToHeadingIndex's own trace line; a worst-case
  // give-up would otherwise emit ~40 near-identical Output-channel lines (one per 50ms poll
  // tick) for what's meant to be a rare edge case, not the common path. This function logs its
  // own one-line summary instead once the retry loop actually has something to say.
  const quiet = waitedMs > 0
  let succeeded = false
  try {
    succeeded = attempt(quiet)
  } catch (error) {
    if (waitedMs >= SCROLL_RETRY_BUDGET_MS) {
      markE2EError(label, error)
      reportError(error, label)
      complete()
      return
    }
    setTimeout(
      () =>
        scrollWithRetry(
          label,
          attempt,
          waitedMs + SCROLL_RETRY_INTERVAL_MS,
          complete,
        ),
      SCROLL_RETRY_INTERVAL_MS,
    )
    return
  }
  if (succeeded) {
    if (quiet) {
      logToHost(`[${label}] succeeded after ${waitedMs}ms of retry`)
    }
    complete()
    return
  }
  if (waitedMs >= SCROLL_RETRY_BUDGET_MS) {
    logToHost(`[${label}] gave up after ${waitedMs}ms — target never rendered`)
    markE2EError(label, 'gave-up')
    complete()
    return
  }
  setTimeout(
    () =>
      scrollWithRetry(
        label,
        attempt,
        waitedMs + SCROLL_RETRY_INTERVAL_MS,
        complete,
      ),
    SCROLL_RETRY_INTERVAL_MS,
  )
}

function scrollToHeadingWithRetry(index: number): void {
  scrollWithRetry('scroll-to-heading', (quiet) =>
    Boolean(window.vditor && scrollToHeadingIndex(window.vditor, index, quiet)),
  )
}

// Task 730 — every surface (IR, WYSIWYG, Split, Preview) places the line; see line-reveal.ts.
function revealLineWithRetry(
  request: LineRevealRequest,
  complete: () => void,
): void {
  scrollWithRetry(
    'reveal-line',
    () => Boolean(window.vditor && revealLineOnSurface(window.vditor, request)),
    0,
    complete,
  )
}

// Task 287 — paste as PLAIN text (Ctrl+Shift+V). The host read the clipboard and sent the text; all
// that is left is inserting it as markdown SOURCE. `insertValue` is exactly that path — it spins the
// string through Lute as markdown and never touches text/html, which is what makes this chord
// different from Ctrl+V (whose whole job is converting rich HTML). Typora-compatible semantics: a
// literal `# x` in the clipboard still becomes a heading, because the SOURCE is what was pasted.
//
// Composition with the sibling paste tasks, per 287's own scope: the ANSI strip (task 242) still
// applies — invisible control bytes are never wanted, plain or not — but the TSV/CSV table
// conversion (task 218) is deliberately BYPASSED, because "plain" is an explicit instruction not to
// reformat. That is why this calls stripAnsi directly rather than transformPastedText.
function handlePastePlain(
  msg: Extract<HostMessage, { command: 'paste-plain' }>,
) {
  if (!window.vditor || typeof msg.text !== 'string' || !msg.text) return
  window.vditor.insertValue(stripAnsi(msg.text), true)
}

// Task 255 — `vmde.fixListNumbering` / `vmde.renormalizeAllLists`. Both are silent no-ops
// when there's nothing to do (no list at the caret / no list in the document at all) — same
// "declined, don't eat the trigger" contract as activate-link-at-caret's dispatch above.
function handleFixListNumbering() {
  const editor = window.vditor && activeModeElement(window.vditor)
  if (!editor) return
  if (window.vditor?.vditor.currentMode === 'sv') {
    void runSourceListCommand(window, 'caret')
    return
  }
  fixListNumberingAtCaret(window.vditor.vditor as never, editor)
}

function handleRenormalizeAllLists() {
  const editor = window.vditor && activeModeElement(window.vditor)
  if (!editor) return
  if (window.vditor?.vditor.currentMode === 'sv') {
    void runSourceListCommand(window, 'all')
    return
  }
  fixAllListNumbering(window.vditor.vditor as never, editor)
}

/**
 * Task 733 / 036 D-18: one Undo or Redo through the wrapped history store, as the `undo`/`redo` toolbar
 * route runs it. Shared by that route (command-time) and by the IR-owned keydown (injected from
 * boot/main.ts into editing/format-hotkey-guard.ts, which may not import this module).
 */
export function runHistoryMove(kind: 'undo' | 'redo'): void {
  discardCommandSelection()
  // Task 597: drop any caret request still live from an earlier undo checkpoint or restore (it
  // stays armed for up to 5 s). A Palette or menu Undo reaches here with no webview key or
  // pointer to invalidate it, and it would pull the caret this Undo restores back to the older
  // position. The restore's own fallback (undo-restore-caret.ts) arms a fresh request.
  invalidateCaret()
  // Task 603 item 2: VS Code routes its Undo/Redo keys here even while the webview's Find,
  // Replace or link-popover field has focus, where the user expects the field's own typing
  // undone, not the document. The field's own history (editing/text-field-history.ts) runs, never
  // `document.execCommand`: that pops Chromium's one frame-wide undo stack, whose top step
  // belongs to the editor whenever the field has nothing left, and it unapplied that editor step
  // (IR and SV recorded a same-text entry, a typed IR character could vanish, a WYSIWYG/SV Redo
  // moved focus into the editor). Return even when the field has nothing to undo, so it never
  // falls through and undoes the document instead. The editor-focused case is untouched: the
  // engine runs exactly once (Tasks 463/580).
  const field = focusedTextInput()
  if (field) {
    applyTextFieldHistory(field, kind)
    return
  }
  // Task 735: the history of a surface that is replaced next; the webview's own keys are refused too.
  if (getRouterDeps().sessionState.surfaceBuilding) return
  const inner = innerVditor()
  historyStoreOf(inner)?.[kind]()
}

// Task 505 — one of the `vmde.format.*` VS Code commands fired. There is no dedupe check here
// any more (task 492 Phase 4's `toolbar-hotkey-dedupe.ts`, now deleted): every toolbar item a
// command clicks has `hotkey: ''` in toolbar.ts, so Vditor's own in-webview handler never sees its
// key — nothing competes with this handler for any name.
//
// `undo`/`redo` call the undo engine directly — see inner-vditor.ts's `undo` field for why (the
// toolbar button's disabled state lags the undo stack by Vditor's `undoDelay` debounce). Task 580
// CP2-3 makes this the keyboard path too: VS Code's Undo/Redo keys run `vmde.format.undo`/`redo`,
// which post this message (editing/undo-keybind.ts header). The branch runs before the command
// selection restore, so Undo keeps the live selection. Task 603 item 2: when a text field (Find,
// Replace, link popover) has focus, Undo/Redo runs that field's own VMDE-kept history
// (editing/text-field-history.ts) instead of the document engine.
//
// Every other name dispatches a click on the toolbar item's own button (`children[0]`), the
// exact call Vditor's baked-in hotkey handler makes on itself (editorCommonEvent.ts's
// `vditor.toolbar.elements[name].children[0].dispatchEvent(...)`) — so this reuses the SAME
// formatting logic, never a second implementation. `cancelable: true` matters: MenuItem.ts's own
// click handler calls `event.preventDefault()`.
function handleTriggerToolbarHotkey(
  msg: Extract<HostMessage, { command: 'trigger-toolbar-hotkey' }>,
) {
  // Task 580 — only the toolbar names of the shared table's `vmde.format.*` commands. Before this
  // check the handler clicked any toolbar item a message named (for example `preview` or `upload`).
  if (!TOOLBAR_COMMAND_NAMES.has(msg.name)) {
    logToHost('[main] invalid trigger-toolbar-hotkey name — dropped')
    return
  }
  if (msg.name === 'undo' || msg.name === 'redo') {
    // Undo keeps the live selection, but its chord's snapshot is consumed here, not left for a
    // later chord-less command to restore.
    runHistoryMove(msg.name)
    return
  }
  // Task 580 policy 7: restore the originating chord's selection (any key, any binding); a
  // Palette route has no chord and keeps the live selection.
  restoreCommandSelection()
  // Task 600 B2: refuse blockless IR inline formats and list toggles before Task 596's gate.
  if (refusesBlocklessInlineFormat(msg.name)) return
  // Task 596: act on the LIVE selection. Vditor's click reads the button's disabled/current
  // classes, which lag the selection by its 200 ms highlight debounce (measured ~200 ms, up to
  // ~0.9 s on the large fixture) and are never refreshed for programmatic selections or in SV. The
  // gate recomputes both classes from the live range on this one button and clicks it, replacing
  // Task 506's strip of the disabled class on indent/outdent/list-family buttons. 'Blocked' (full
  // Preview, read-only, no editor) clicks nothing.
  clickToolbarHotkeyButton(msg.name)
}

type HostMessageHandlers = {
  [K in HostMessage['command']]: (
    msg: Extract<HostMessage, { command: K }>,
  ) => void
}

// Task 148 item 3 (second half): TypeScript's HostMessage union checks internal callers, not what
// actually arrives on the wire — a malformed or drifted message reached its handler as-is and
// failed as a runtime shape error INSIDE the handler rather than a rejection at this seam.
// Lightweight discriminant + required-field check per command, listing only fields a handler
// unconditionally reads (see each `handleXxx` above) — deliberately no schema library for a
// trusted-ish same-process seam; the value is turning silent shape drift into a logToHost signal,
// which is why a failure here is routed through the SAME logToHost the unhandled-command branch
// below already uses, never thrown.
const REQUIRED_HOST_MESSAGE_FIELDS: Partial<
  Record<HostMessage['command'], RequiredField[]>
> = {
  update: [['content', 'string']],
  'set-theme': [['theme', 'string']],
  'toolbar-collapsed': [['collapsed', 'boolean']],
  rebind: [
    ['epoch', 'number'],
    ['afterSequence', 'number'],
    ['content', 'string'],
  ],
  baseline: [
    ['epoch', 'number'],
    ['afterSequence', 'number'],
  ],
  'restore-baseline': [
    ['epoch', 'number'],
    ['afterSequence', 'number'],
    ['content', 'string'],
  ],
  // Task 733 / 036 (B0, fix design 3.2).
  'replay-ack': [
    ['epoch', 'number'],
    ['replayOp', 'number'],
    ['acceptedSequence', 'number'],
  ],
  'replay-status': [
    ['epoch', 'number'],
    ['replayOp', 'number'],
    ['state', 'string'],
    ['applied', 'number'],
    ['acceptedSequence', 'number'],
  ],
  'host-state': [
    ['requestId', 'string'],
    ['epoch', 'number'],
    ['revision', 'number'],
    ['content', 'string'],
  ],
  'config-changed': [], // options is read via optional chaining throughout handleConfigChanged
  'reload-css': [
    ['id', 'string'],
    ['css', 'string'],
  ],
  'assets-changed': [['paths', 'array']],
  'get-cursor-offset': [['requestId', 'string']],
  'diff-info': [['changes', 'array']],
  uploaded: [['files', 'array']],
  announce: [['message', 'string']],
  'scroll-to-heading': [['index', 'number']],
  'reveal-line': [
    ['line', 'number'],
    ['lineText', 'string'],
  ],
  'open-find-replace': [['mode', 'string']],
  'find-widget-action': [['action', 'string']],
  'toggle-section-fold': [],
  'paste-plain': [['text', 'string']],
  'activate-link-at-caret': [],
  'fix-list-numbering': [],
  'renormalize-all-lists': [],
  'request-block-transform-options': [],
  'apply-block-transform-choice': [['token', 'number']],
  'cancel-block-transform-choice': [['token', 'number']],
  'format-table': [],
  'rewrap-selection': [],
  'shift-heading-level': [
    ['direction', 'number'],
    ['section', 'boolean'],
  ],
  'prepare-rewrap-document': [],
  'rewrap-document': [['content', 'string']],
  'exact-authority': [
    ['requestId', 'string'],
    ['content', 'string'],
  ],
  'exact-edit-refused': [['content', 'string']],
  'incremental-seed': [['content', 'string']],
  'move-outline-section': [],
  'prepare-block-action': [
    ['requestId', 'string'],
    ['before', 'string'],
    ['after', 'string'],
  ],
  'block-action-outcome': [
    ['requestId', 'string'],
    ['status', 'string'],
  ],
  'preview-task-checkbox-outcome': [
    ['requestId', 'string'],
    ['status', 'string'],
    ['source', 'string'],
  ],
  'trigger-toolbar-hotkey': [['name', 'string']],
  'editor-action': [['action', 'string']],
  'flush-for-save': [['requestId', 'string']],
  'wiki-update': [['pageKeys', 'array']],
  'diagram-cache-hits': [['requestId', 'string']],
  'code-refs-resolved': [
    ['requestId', 'string'],
    ['existing', 'array'],
  ],
}

// Task 580 policy 7 ("selection capture follows the command's message"): a command that acts on
// the caret or the selection first restores the selection its originating chord saw (any key, any
// binding), as the formatting (`trigger-toolbar-hotkey`) and `editor-action` routes do. A chord's
// own keydown can move the live selection before its command arrives: Vditor's first keydown
// after load (`recordFirstPosition`) splits the caret's text node and leaves a non-collapsed
// Range, which a caret-gesture then refuses. A Command Palette route has no chord snapshot and
// keeps the live selection, and the restore never pulls focus out of another VMDE widget. Find
// widget actions are excluded: the Find widget owns its own input focus and seed.
function withChordSelection<M extends HostMessage>(
  handler: (message: M) => void,
): (message: M) => void {
  return (message) => {
    restoreCommandSelection(window, { focusEditor: false })
    handler(message)
  }
}

// Task 643: host editing commands act on the edit view. While it is not built (Preview only) or is
// still streaming in, they are refused whole: an empty or partial view must never be edited, and a
// refused command leaves no undo entry behind to be posted later.
function whenEditViewComplete<M extends HostMessage>(
  handler: (message: M) => void,
): (message: M) => void {
  return (message) => {
    const { sessionState } = getRouterDeps()
    if (
      sessionState.deferredEditView !== null ||
      sessionState.streaming ||
      sessionState.surfaceBuilding
    )
      return
    handler(message)
  }
}

// Task 735: a message that writes into the editor and answers something already done (an upload, an
// outline move) cannot be refused. While a surface is built in slices the write would land on a surface
// that is replaced next, so it waits for the gate to open.
function afterSurfaceBuild<M extends HostMessage>(
  handler: (message: M) => void,
): (message: M) => void {
  return (message) => {
    const { sessionState } = getRouterDeps()
    if (sessionState.surfaceBuilding)
      sessionState.deferredHostWrites.push(message)
    else handler(message)
  }
}

// Task 688: a host command that changes the document is often the first thing done after open,
// when the undo history is still empty. No webview key or toolbar click came first to seed it, and
// the history base would be read after the command's change (the host would pair the changed text
// with its unchanged text, so Redo applies nothing). Seed before the command acts; the seed does
// nothing once the history has an entry. Wrap inside `whenEditViewComplete`: a refused command
// seeds nothing.
function withHistorySeed<M extends HostMessage>(
  handler: (message: M) => void,
): (message: M) => void {
  return (message) => {
    seedHistoryOf(innerVditor())
    handler(message)
  }
}

// Task 733 / 036 (B0, 3.2): a `host-state` newer than the tracked epoch is the lost epoch-changing `update`
// and is handled exactly as that update; an older or equal one is ignored.
function handleHostState(
  message: Extract<HostMessage, { command: 'host-state' }>,
): void {
  if (!getRouterDeps().sessionState.deltaSync?.isNewerEpoch(message.epoch))
    return
  const { command: _command, requestId: _requestId, ...fields } = message
  messageHandlers.update({ command: 'update', type: 'update', ...fields })
}

const messageHandlers: HostMessageHandlers = {
  // Task 733 (007): the delta publisher sees the epoch change first, so that it counts a refused delta
  // against the epoch the update ends; the session then adopts the new epoch.
  update: (msg) => {
    // 036 core C5 (R34.3, R35.3): while a composition is active during a replay the update is queued
    // before any publisher sees it (no op of the new epoch is allocated); its release runs this handler.
    if (
      getRouterDeps().sessionState.modelSession?.deferUpdateForComposition?.(
        msg,
        messageHandlers.update,
      )
    )
      return
    // The inline-init echo is handled in `adoptInlineInitEpoch`, which tells the publisher itself.
    // H2 fix design rev2 (D6.1): an abandoned replay's pending typing is posted first, while the publisher
    // still allocates the old epoch's operations; then it follows the new epoch.
    if (!isInlineInitEcho(msg)) {
      getRouterDeps().sessionState.modelSession?.flushAbandonedInput?.(
        msg.epoch,
      )
      getRouterDeps().sessionState.deltaSync?.onUpdate(msg)
    }
    const { sessionState } = getRouterDeps()
    // A deferred view or a stream keeps the update for later: the host text is not shown yet.
    const shownNow =
      !sessionState.deferredEditView &&
      !sessionState.streaming &&
      !sessionState.surfaceBuilding
    let shown = false
    try {
      handleUpdate(msg)
      shown = shownNow
    } finally {
      // Task 735: the slices began just now; the update's `shown` makes this call after its history reset.
      const inSlices =
        shown && sessionState.surfaceBuilding && msg.type !== 'init'

      // Task 733 / 010 (G9): a refused exact delta rolls back once the editor shows the host text; an
      // update that threw or is kept for later drops it.
      if (!inSlices) sessionState.deltaSync?.afterUpdate?.(shown)
    }
  },
  'set-theme': handleSetTheme,
  'emoji-recents': handleEmojiRecents,
  'toolbar-collapsed': handleToolbarCollapsed,
  // Task 733 (task 004): the text model rebinds to the host bytes of a whole-text publication.
  rebind: (message) => {
    getRouterDeps().sessionState.deltaSync?.onRebind(message)
    getRouterDeps().sessionState.modelSession?.onRebind(message)
  },
  // Task 733 / 036 (B0, 3.5, 3.7): the publisher drops acknowledged operations from its ledger and counts
  // `acceptedSequence`; the session completes an awaited history move with the record's target text.
  'replay-ack': (message) => {
    const { sessionState } = getRouterDeps()
    sessionState.deltaSync?.onReplayAck(message)
    sessionState.modelSession?.onReplayAck(message, exactHistoryTarget)
  },
  'replay-status': (message) => {
    const { sessionState } = getRouterDeps()
    sessionState.deltaSync?.onReplayStatus(message)
    sessionState.modelSession?.onReplayStatus(message, exactHistoryTarget)
  },
  'host-state': handleHostState,
  // Task 733 (007): the delta publisher decides by epoch and sequence whether to apply them.
  baseline: (message) =>
    getRouterDeps().sessionState.deltaSync?.onBaseline(message),
  'restore-baseline': (message) =>
    getRouterDeps().sessionState.deltaSync?.onRestoreBaseline(message),
  'config-changed': handleConfigChanged,
  'reload-css': handleReloadCss,
  'assets-changed': handleAssetsChanged,
  'get-cursor-offset': handleGetCursorOffset,
  'diff-info': handleDiffInfo,
  uploaded: afterSurfaceBuild(handleUploaded),
  announce: (message) => announce(message.message),
  'scroll-to-heading': handleScrollToHeading,
  'reveal-line': handleRevealLine,
  'open-find-replace': handleOpenFindReplace,
  'find-widget-action': handleFindWidgetAction,
  'toggle-section-fold': withChordSelection(handleToggleSectionFold),
  'paste-plain': whenEditViewComplete(
    withHistorySeed(withChordSelection(handlePastePlain)),
  ),
  // Task 457/459 — `vmde.activateLinkAtCaret`'s trigger for the shared caret-gesture dispatch
  // (util/caret-gesture.ts); since Task 580 CP2-8 it is the only one (no webview Ctrl/Cmd+Enter
  // listener). The message name (`activate-link-at-caret`) predates task 459's unification — kept
  // as-is (see src/app/commands.ts's comment) since renaming would touch a passing e2e spec for no
  // functional gain; what it triggers is no longer link-only, it's whatever the caret is on.
  'activate-link-at-caret': withChordSelection(() => {
    runCaretGestureHandlers()
  }),
  'fix-list-numbering': whenEditViewComplete(
    withChordSelection(handleFixListNumbering),
  ),
  'renormalize-all-lists': whenEditViewComplete(handleRenormalizeAllLists),
  // Task 607: the palette opens only after the bookmark is planned on exact bytes this webview
  // owns, so the options reply may follow a short wait for the host's bytes.
  'request-block-transform-options': whenEditViewComplete(
    withChordSelection(() => {
      void requestBlockTransformOptionsAcquiring(window).then((options) => {
        if (!options) return
        vscode.postMessage({
          command: 'block-transform-options',
          token: options.token,
          currentType: options.currentType,
          fenceLanguage: options.fenceLanguage,
          targets: options.targets,
        })
      })
    }),
  ),
  'apply-block-transform-choice': (message) => {
    if (!message.target || typeof message.target.type !== 'string') return
    applyBlockTransformChoice(
      window,
      message.token,
      message.target,
      message.confirmed === true,
    )
  },
  'cancel-block-transform-choice': (message) => {
    cancelBlockTransformChoice(message.token)
  },
  'format-table': whenEditViewComplete(
    withChordSelection(() => getRouterDeps().runFormatTable()),
  ),
  'rewrap-selection': whenEditViewComplete(
    withHistorySeed(withChordSelection(() => getRouterDeps().runRewrap())),
  ),
  'shift-heading-level': whenEditViewComplete(
    withHistorySeed(
      withChordSelection((message) => {
        if (message.direction !== -1 && message.direction !== 1) return
        getRouterDeps().shiftHeadingLevel(message.direction, message.section)
      }),
    ),
  ),
  // Not seeded: this only captures the selection and asks the host for the exact text, and a seed
  // between the caret and that capture made the later `rewrap-document` find no target (measured).
  // The `rewrap-document` message below changes the document and seeds.
  'prepare-rewrap-document': whenEditViewComplete(() =>
    getRouterDeps().prepareRewrapDocument(),
  ),
  'rewrap-document': whenEditViewComplete(
    withHistorySeed((message) =>
      getRouterDeps().runRewrapDocument(message.content),
    ),
  ),
  // Task 607: the host's exact-authority reply and its guarded-write refusal belong to EditSync.
  'exact-authority': (message) =>
    getRouterDeps().sessionState.editSync?.receiveExactAuthority(message),
  'exact-edit-refused': (message) => {
    getRouterDeps().sessionState.editSync?.receiveExactRefusal(message)
    // Task 733 (D3): whatever the model awaited for the refused exact edit will not be answered.
    getRouterDeps().sessionState.modelSession?.onExactRefused(message.requestId)
  },
  // Task 641: the host seed that used to ride in `init`; EditSync decides whether it still applies.
  'incremental-seed': (message) => {
    if (typeof message.seed?.markdown !== 'string') return
    getRouterDeps().sessionState.editSync?.receiveDeferredSeed(
      message.seed,
      message.content,
    )
  },
  'prepare-block-action': whenEditViewComplete(
    withHistorySeed((message) => prepareBlockAction(message)),
  ),
  'block-action-outcome': (message) => {
    finishBlockAction(message)
    // Task 733 (D2): an applied write announces its new epoch here instead of an `update`.
    getRouterDeps().sessionState.modelSession?.onHostWriteOutcome(message)
  },
  'preview-task-checkbox-outcome': (message) => {
    finishPreviewTaskCheckboxOutcome(message)
    // An applied toggle ends with the `update` that follows; any other outcome has none.
    if (message.status !== 'applied')
      getRouterDeps().sessionState.modelSession?.onHostWriteEnded()
  },
  'move-outline-section': whenEditViewComplete((message) => {
    const identity = (value: unknown): value is OutlineHeadingIdentity =>
      typeof value === 'object' &&
      value !== null &&
      Number.isSafeInteger((value as { start?: unknown }).start) &&
      Number.isSafeInteger((value as { level?: unknown }).level) &&
      typeof (value as { label?: unknown }).label === 'string' &&
      Number.isSafeInteger((value as { index?: unknown }).index) &&
      Number.isSafeInteger((value as { count?: unknown }).count)
    if (
      (message.placement !== 'before' && message.placement !== 'after') ||
      !identity(message.source) ||
      !identity(message.target)
    )
      return
    getRouterDeps().runOutlineSectionMove(
      message.source,
      message.target,
      message.placement,
    )
  }),
  'prepare-outline-section-move': whenEditViewComplete((message) =>
    getRouterDeps().prepareOutlineSectionMove(message),
  ),
  'outline-section-move-outcome': afterSurfaceBuild((message) => {
    getRouterDeps().finishOutlineSectionMove(message)
    getRouterDeps().sessionState.modelSession?.onHostWriteOutcome(message)
  }),
  'trigger-toolbar-hotkey': handleTriggerToolbarHotkey,
  'editor-action': handleEditorAction,
  // Task 580 CP2-12 — the host's will-save flush; see save-flush.ts.
  'flush-for-save': (msg) => {
    const editSync = getRouterDeps().sessionState.editSync
    answerFlushForSave(
      msg.requestId,
      editSync ? (done) => editSync.flushForSave(() => done()) : undefined,
      (reply) => vscode.postMessage(reply),
    )
    // Task 733: the host is about to save; the text model audits one full pass in its idle slices.
    getRouterDeps().sessionState.modelSession?.onSave()
  },
  'wiki-update': (msg) => {
    if (!Array.isArray(msg.pageKeys)) return
    const { sessionState } = getRouterDeps()
    sessionState.wikiKnownPages.clear()
    for (const k of msg.pageKeys) sessionState.wikiKnownPages.add(k)
    sessionState.wikiDisplayNames.clear()
    if (Array.isArray(msg.displayNames)) {
      for (const n of msg.displayNames) sessionState.wikiDisplayNames.add(n)
    }
    // Task 709: a missing list means no page declares an alias.
    const aliases = validWikiAliasHints(msg.aliases)
    sessionState.wikiAliases = aliases
    // Task 636: the host may have posted `init` without keys while its page scan ran. From here
    // on the sets are authoritative, so chips may be flagged missing.
    sessionState.wikiKeysKnown = true
    // Keep the stored init message current: a configuration re-init (`config-changed` ->
    // initVditor({ ...lastInitMsg })) rebuilds the editor from it and would otherwise start
    // "pending" again, dropping the keys.
    const lastInitMsg = sessionState.lastInitMsg
    if (lastInitMsg?.wiki) {
      lastInitMsg.wiki = {
        ...lastInitMsg.wiki,
        pageKeys: [...msg.pageKeys],
        aliases: aliases.length > 0 ? aliases : undefined,
        ...(Array.isArray(msg.displayNames)
          ? { displayNames: [...msg.displayNames] }
          : {}),
      }
    }
    // Restyle chips already rendered while the keys were pending (or stale). Attributes only: no
    // edit message, no dirty state, no Undo entry (nothing observes attribute changes as edits).
    refreshWikiChips(document, sessionState.wikiKnownPages)
    // A `[[` hint left open on its loading row re-runs with the current query.
    rerunWikiLoadingHint(innerVditor() as unknown as WikiHintHost | null)
  },
  // Task 184 — the host's reply with cached diagram SVGs: paint hits, unblock misses.
  'diagram-cache-hits': (msg) => applyCacheHits(msg.requestId, msg.svgByHash),
  // Task 229 — the host's reply to `resolve-code-refs`: chip the now-known-to-exist paths.
  'code-refs-resolved': (msg) =>
    applyCodeRefResolution(msg.requestId, msg.existing),
}

// Task 148 item 3 (origin check — WARN-ONLY, deliberately never drops). Empirically measured
// (2026-07-28, test/vscode-e2e/webview-message-origin-probe.spec.ts) in desktop VS Code under
// xvfb: the `vscode-webview://<token>` origin's TOKEN is per-VS-Code-launch random (three
// different tokens across three separate launches) — never hardcode it — but the origin is
// STABLE within one running instance across multiple messages, a fully disposed-and-recreated
// panel for the same doc, and a second independent panel (24/24 captured messages, one origin,
// one `e.source` shape). That would support a SCHEME-level pattern check (`vscode-webview://…`,
// not the token) safely — IN DESKTOP VS CODE.
//
// But VMDE's own `package.json` declares `"extensionKind": ["workspace"]` and
// `"virtualWorkspaces": { "supported": "limited" }` — so it also runs in BROWSER-HOSTED VS Code
// (Codespaces, github.dev-style hosts), an environment this repo's e2e harness cannot launch or
// measure. There, the webview is served from a real browser tab and the origin is NOT
// `vscode-webview://` at all — it's an `https://…vscode-cdn.net`-family origin instead. A DROP
// based on the desktop-only pattern would silently reject EVERY host→webview message in that
// untested environment — no error, no render, no config, no content, ever — the exact
// catastrophic-silent-failure this task has been parked on all session, just relocated somewhere
// this repo can't see it happen. So: log an unexpected origin ONCE per webview session (never
// per-message — that would flood the Output channel) and ALWAYS dispatch regardless. Tighten this
// to a drop only once the warning has been observed quiet across real desktop + remote +
// Codespaces usage — see tasks/148-webview-security-hardening.md for the full write-up.
const VSCODE_WEBVIEW_ORIGIN_RE = /^vscode-webview:\/\//

// Wire the host→webview message listener. Called once from main.ts.
export function installMessageRouter(win: Window): void {
  // Scoped to this call (one webview session), not module-level — so a page load gets exactly
  // one warning, not zero after the first ever webview instance in the process.
  let warnedUnexpectedOrigin = false
  win.addEventListener('message', (e) => {
    const msg = e.data as HostMessage | undefined
    if (!msg || typeof msg.command !== 'string') return
    if (!VSCODE_WEBVIEW_ORIGIN_RE.test(e.origin) && !warnedUnexpectedOrigin) {
      warnedUnexpectedOrigin = true
      logToHost(
        `[main] unexpected message origin "${e.origin}" (expected vscode-webview://…) — dispatching anyway, warn-only (task 148 item 3; see tasks/148-webview-security-hardening.md)`,
      )
    }
    // Indexed through a string record because TS can't prove `handler` matches
    // `msg` once the discriminant is a runtime string — the map type above already
    // guarantees each entry is sound, so the per-call narrowing is safe to bridge.
    const handler = (
      messageHandlers as Record<string, ((m: HostMessage) => void) | undefined>
    )[msg.command]
    if (!handler) {
      logToHost(`[main] unhandled host message: ${msg.command}`)
      return
    }
    const badField = firstShapeViolation(
      REQUIRED_HOST_MESSAGE_FIELDS,
      msg as unknown as Record<string, unknown>,
      msg.command,
    )
    if (badField) {
      logToHost(
        `[main] malformed host message "${msg.command}": missing/invalid field "${badField}" — dropped, not dispatched`,
      )
      return
    }
    handler(msg)
  })
  markRouterReady()
}

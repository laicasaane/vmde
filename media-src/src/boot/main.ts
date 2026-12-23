import './preload'
import type { InitPayload } from './init-payload'
import type { VmdeConfigOptions } from '../../../src/shared/protocol'
import {
  createOutlineMoveRoutes,
  type OutlineHeadingIdentity,
} from '../nav/outline-move-routes'
import { renderHostUpdateInSlices, slicesHostUpdate } from './sliced-update'
import { logToHost, reportError } from '../util/webview-log'

import { fixLinkClick } from '../links/link-click-fix'
import { installClipboardLine } from '../clipboard/clipboard-line'
import { installCodeCopy } from '../clipboard/code-copy'
import { installFrontMatterCopy } from '../editing/front-matter-table'
import { installFrontMatterEdit } from '../editing/front-matter-editor'
import { fixCut } from '../util/utils'

import {
  applyVditorTheme,
  initVditor,
  renderCacheThemeKey,
} from './vditor-init'
import {
  applyBodyOptions,
  applyPreviewReflowSetting,
  effectivePreviewReflow,
  swapStyle,
  initOnlyChanged,
} from './live-config'
import { configureDeferredEditView } from './deferred-edit-view'
import { installBuildGate } from './build-gate'
import { sessionState } from './editor-session-state'
import { installSourceEditSignals } from './finish-init'
import {
  configureMessageRouter,
  replayDeferredCheckboxHistory,
  handleUpdate,
  installMessageRouter,
  markInlineInited,
  runHistoryMove,
} from '../bridge/message-router'
// Vditor's index.css is NOT bundled here. The host links the COPIED media/vditor/dist/index.css
// (html-builder.ts) — the same single copy the harness and HTML-export load — so build.mjs
// patchVditorIndexCss() (run post-sync) is the SOLE patch site for it. Bundling it (the old
// `import 'vditor/dist/index.css'`) pulled the UNPATCHED node_modules copy into media/dist/main.css
// → editor and harness drifted (the WYSIWYG inline-code 0-padding trap, ADR-0004). One copy = no drift.
import { setupToolbarDismiss } from '../chrome/toolbar-dismiss'
import { installFocusRestore } from '../editing/focus-restore'
import { installSelectedUrl } from '../links/link-url'
import { installPasteTransform } from '../clipboard/paste-transform'
import { installInlineCodePaste } from '../clipboard/paste-inline-code'
import { innerVditor } from '../util/inner-vditor'
import { configureDiagramRetheme } from '../diagrams/diagram-retheme'
import {
  observeGapParagraphs,
  setupTrailingNav,
} from '../editing/gap-paragraph'
import { setupCaretScroll } from '../editing/caret-scroll'
import { setupCalloutArrowNav } from '../editing/callout-nav'
import { flushPendingEditorRespin } from '../editing/edit-activity'
import { setupGapClick } from '../editing/gap-click'
import { setupGapNav } from '../editing/gap-nav'
import { setupCodeBlockPreviewEnter } from '../editing/code-block-enter'
import {
  restoreCommandSelection,
  setupFormatHotkeyGuard,
} from '../editing/format-hotkey-guard'
import {
  seedUndoBaseline,
  takeEditorActionUndoBoundary,
} from '../editing/undo-boundaries'
import { installTextFieldHistory } from '../editing/text-field-history'
import {
  captureRewrapSourceSelection,
  checkpointEditorUndo,
  recordRewrapDocumentHistory,
  runHeadingLevelShift,
  runRewrapCommand,
  runRewrapDocumentCommand,
} from '../editing/rewrap-command'
import {
  createAutoWrapController,
  prepareAutoWrapSource,
  type AutoWrapConfig,
  type AutoWrapInput,
} from '../editing/auto-wrap'
import { type HistoryMode, historyStoreOf } from '../editing/history-store'
import {
  configureEditorActionHooks,
  focusedTextInput,
  registerEditorActionRunner,
} from '../bridge/editor-actions'
import { foldAtCaret, unfoldAtCaret } from '../nav/section-fold'
import { moveBlockAtCaret } from '../nav/block-handle'
import { runTableCommand, TABLE_EDITOR_ACTIONS } from '../editing/table-hotkey'
import {
  EDIT_MODE_ACTIONS,
  runVditorChord,
  switchEditMode,
  VDITOR_CHORD_ACTIONS,
} from '../editing/vditor-chord-actions'
import { installLinkOpenGate } from '../links/link-open-policy'
import { activeModeElement, blockModeElement } from '../util/source-map'
import {
  installEditorCaretTracking,
  installIrMarkerReveal,
} from '../editing/editor-caret'
import { installIrPageNavigation } from '../editing/ir-page-navigation'
import { configureCalloutActions } from '../editing/callouts'
import { configureDetailsToggle } from '../editing/details-toggle'
import { configureHtmlSubscriptCommand } from '../editing/html-subscript-command'
import { configureTableActions } from '../editing/table-actions'
import {
  captureTableFormatSvSelection,
  configureTableFormatCommand,
  runTableFormatCommand,
} from '../editing/table-format-command'
import { configureSourceListCommand } from '../editing/list-normalize-source-command'
import { configureBlockTransformCommand } from '../editing/block-transform-command'
import { configureBlockActionClient } from '../editing/block-action-client'
import { modelBlockUnits } from '../bridge/model-block-units'
import { configureGithubInlineMathInsertion } from '../editing/math-insertion'
import { configureIdInsertion } from '../editing/id-insertion'
import { configureInlinePictureInsertion } from '../editing/inline-picture'
import {
  configureEmojiInsertion,
  invalidateEmojiInsertion,
} from '../editing/emoji-insertion'
import { setupInlineTocNavigation } from '../nav/outline'
import {
  configureFindReplaceActions,
  expandSelectionInEditor,
  selectAllInEditor,
} from '../editing/selection-scope'
import {
  installCaretInvalidation,
  installCaretWindowBridge,
  isPrimaryPointerHeld,
} from '../editing/caret'
import { installUndoRestoreCaret } from '../editing/undo-restore-caret'
import { currentUndoRedoMatcher } from '../editing/undo-redo-keys'
import {
  guardComposition,
  installCompositionState,
} from '../util/caret-gesture'
import '../main.css'
// loaded after main.css so the VS Code-native chrome rules win on the cascade
import '../vscode-chrome.css'

// ADR-0007 / task 446 — the caret authority's "a real user gesture wins" listeners. MUST be wired
// FIRST, before anything that sets a caret intent from inside its OWN keydown handler (gap-nav.ts's
// setupGapNav, gap-paragraph.ts's setupTrailingNav, both below): same-target capture-phase
// listeners fire in registration order, so registering this one first guarantees it clears any
// STALE intent before those handlers run and set a FRESH one in the same event — never the reverse,
// which would wipe out the fresh intent immediately after those handlers set it. See caret.ts's
// installCaretInvalidation doc comment.
// Task 733 / 045 (Q-290): the first listener boot registers. It owns the user-input mark of every editor
// input (a Source input's in the capture phase, before Vditor renders its preview), the Source
// edit-render signal, and the window-capture `compositionend` listener whose no-op evidence relies on
// running before any other window-capture `compositionend` listener (none is registered by an import;
// test/backend/source-edit-wiring.test.ts checks both).
installSourceEditSignals({ isEditorInput: isActiveEditorInput })
// Task 735 (review L2): the input gate of the sliced build. It is the first window-capture listener of
// every event it gates (keydown, beforeinput, paste, cut, drop, dragstart and toolbar pointer events),
// so input during a build is refused before any other capture handler (undo-boundaries' Undo seed, the
// unit engine) can read the partial document. The Source edit signals above register none of those
// events (only `input`, `compositionstart` and `compositionend`) and keep their first place (Q-290).
installBuildGate(window)
// Task 294: establish the composition authority before any capture-phase key interceptor below can
// observe an IME keydown; every handler then reads the same state instead of racing local flags.
installCompositionState()
installCaretInvalidation()
setupInlineTocNavigation()

// Task 445 — expose requestCaret to the patched Vditor undo module (esbuild-shared.mjs's
// patchUndoCaretSplitRestore), which lives outside this file's own TS module graph (ADR-0004,
// vendored source). No ordering constraint like the invalidation listeners above: the undo
// snapshot this bridges to only ever fires from an 800ms-debounced setTimeout, long after main.ts's
// synchronous top-level code (this line included) has already run.
installCaretWindowBridge()
// Task 597 — the restore fallback the patched undo module (patchUndoRestoreCaretFallback) calls
// when a snapshot has no usable caret marker; it places the caret through the bridge above.
installUndoRestoreCaret()

// Snapshot the in-editor caret on selectionchange (so Reveal-in-Source survives the
// iframe focus loss); the state + restore live in editor-caret.ts. Wired once.
installEditorCaretTracking()
installIrMarkerReveal()
// Task 612: redo a PageUp/PageDown that stalled next to collapsed inline code (Task 369's out-of-flow
// marker). Wired once; reads the active editor lazily. ir-page-navigation.ts.
installIrPageNavigation()

// Task 389: leaving the VMDE tab and coming back leaves focus on the webview's BODY — the
// selection survives (retainContextWhenHidden) but no caret is painted and keystrokes go nowhere.
// Put focus back on the editable surface, keeping the Range that is already there. Wired once.
installFocusRestore(window)

// Reclaim transient empty "gap" paragraphs Vditor splices when arrowing between adjacent
// blocks (blockquote↔code, code↔code). Wired once; reads the active editor lazily so it
// covers every re-init. See gap-paragraph.ts.
observeGapParagraphs(() =>
  window.vditor ? (activeModeElement(window.vditor) ?? null) : null,
)

// Keep the caret visible during programmatic arrow moves (table-cell up/down sets the
// selection without scrolling). Wired once; reads the active editor lazily. caret-scroll.ts.
setupCaretScroll(() =>
  window.vditor ? (activeModeElement(window.vditor) ?? null) : null,
)

// Arrow nav INTO collapsed callouts (their source is display:none — native caret movement
// can't enter, skipped them, and at EOF dropped the selection → caret jumped to the top).
// Wired once; reads the active editor lazily. callout-nav.ts.
setupCalloutArrowNav(
  () => (window.vditor ? (activeModeElement(window.vditor) ?? null) : null),
  () => innerVditor(),
)

// The gap cursor is a BLOCK-DOM feature, so it is explicitly ir/wysiwyg only: those two render a
// CHAIN of block elements, while sv renders the markdown source and Vditor's setValue wraps the
// WHOLE document in a single `<div data-block="0">` (task 495 measured this). "The boundary between
// two blocks" therefore does not exist in sv — and worse, the rule would read that one wrapper as a
// single atomic block and splice a paragraph into the source at its edges. Measured, not theorised:
// wiring it to every mode turned four sv/split specs red in the FAST tier.
const blockSurface = (): HTMLElement | null =>
  window.vditor ? blockModeElement(window.vditor) : null

// Arrow nav across VOID boundaries: step ACROSS a `<hr>` (no text node → the native move drops the
// selection on it, stuck above a rule — task 100), and STOP in a manufactured gap paragraph where
// no caret position exists at all (task 292). Wired once; reads the active editor lazily. gap-nav.ts.
setupGapNav(blockSurface)

// Task 627: Enter with the caret in a code block's rendered preview (where Control+End lands) is
// moved to the end of the block's code first, so Vditor's own code-block Enter rule runs and the
// newline stays in the code. Wired once; ir/wysiwyg only (blockSurface is null in sv). code-block-enter.ts.
setupCodeBlockPreviewEnter(blockSurface)

// The same boundaries, reached with the mouse: a click that MISSED every block (the empty strip
// above a document that starts with a diagram, the few px between two rendered blocks) lands in a
// manufactured gap paragraph instead of inside the block above it. gap-click.ts (task 292).
setupGapClick(blockSurface)

// Move the caret INTO the trailing paragraph at end-of-file. The invariant (above) keeps the
// paragraph present; this actively places the caret there on ArrowDown so the native EOF move
// can't drop the selection (→ Vditor normalising it to the editor start = the jump-to-top).
// Wired once; reads the active editor lazily. gap-paragraph.ts.
setupTrailingNav(() =>
  window.vditor ? (activeModeElement(window.vditor) ?? null) : null,
)

// Close toolbar dropdowns when clicking outside them (VS Code-native menu
// behaviour; see toolbar-dismiss.ts).
setupToolbarDismiss()

// Inject the per-init state the diagram re-theme authority needs (sessionState.lastInitMsg
// options/cdn read lazily so a re-init is reflected) + the code-theme applier that also
// runs at init (vditor-init.ts). rethemeDiagrams (diagram-retheme.ts, driven from
// message-router.ts) then drives every renderer's live re-theme from the two flip sites
// (task 152 items 1+3).
configureDiagramRetheme({
  getOptions: () => sessionState.lastInitMsg?.options,
  getCdn: () =>
    sessionState.lastInitMsg?.cdn || (window.vditor as any)?.options?.cdn || '',
  applyCodeTheme: applyVditorTheme,
})

// SV keeps the plain sync of a selection Rewrap; IR and WYSIWYG end in an exact post.
const rewrapExactAction = () => innerVditor()?.currentMode !== 'sv'
const runManualRewrap = () =>
  runRewrapCommand(window, rewrapDependencies(rewrapExactAction()))
const runManualTableFormat = () => runTableFormatCommand(window)
// Real-VS-Code syntax acceptance installs an exact Range and executes the existing transaction in
// one page task, before the editor's asynchronous caret authority can normalize synthetic input.
;(window as any).__vmdeRunRewrapForTest = runManualRewrap
// The focused real-VS-Code spec makes a synthetic Range, which does not dispatch Chromium's
// asynchronous selectionchange before CDP moves focus to the extension host. Capture it through
// the same retained source-selection path a real pointer/keyboard selection already feeds.
;(window as any).__vmdeCaptureTableFormatSelectionForTest =
  captureTableFormatSvSelection
let pendingDocumentRewrapSelection: ReturnType<
  typeof captureRewrapSourceSelection
>
const prepareDocumentRewrap = () => {
  pendingDocumentRewrapSelection ??= captureRewrapSourceSelection(window, {
    proofOnly: true,
  })
  sessionState.editSync?.prepareRewrap()
}
// The real-VS-Code test installs an exact synthetic Range without a trusted pointer gesture.
// Snapshot it through the production mapper before CDP transfers focus to the extension host.
;(window as any).__vmdeCaptureRewrapSelectionForTest = () => {
  pendingDocumentRewrapSelection = captureRewrapSourceSelection(window, {
    proofOnly: true,
  })
  const selection = pendingDocumentRewrapSelection
  return selection
    ? {
        startOffset: selection.startOffset,
        endOffset: selection.endOffset,
        caretOffset: selection.caretOffset,
      }
    : null
}
const runDocumentRewrap = (markdown: string) => {
  const selection = pendingDocumentRewrapSelection
  pendingDocumentRewrapSelection = null
  return runRewrapDocumentCommand(
    window,
    rewrapDependencies(true),
    markdown,
    selection,
  )
}

// Task 607: an exact action's own apply window. EditSync keeps its owned base across the action's
// setValue only inside it (streaming and host updates also set the applying flag, but are not this
// window), and publishes pending typing on entry when no owned base backs the coming exact post.
const setActionApplying = (applying: boolean): void => {
  if (applying) sessionState.editSync?.setActionApplying(true)
  sessionState.applyingExtensionUpdate = applying
  if (!applying) sessionState.editSync?.setActionApplying(false)
}

// Task 607: commands whose own source still takes a string exact source receive the rendering when
// EditSync owns no exact bytes, as before. Any exact edit they plan on it carries no owned `before`,
// so the host refuses it and the action is rolled back; their own null handling is follow-up work.
const legacyExactMarkdown = (): string =>
  sessionState.editSync?.snapshotExactMarkdown() ?? window.vditor.getValue()

// Task 607: the four covered actions (Turn Into, Find Replace, the table actions, Move Block) take
// the owned exact bytes or `null`, acquire authority before planning, and pass a rollback handle.
const ownedExactMarkdown = (): string | null =>
  sessionState.editSync?.snapshotExactMarkdown() ?? null
const acquireActionAuthority = (opts?: {
  publish?: boolean
  lazyRendering?: boolean
}) =>
  sessionState.editSync?.acquireExactAuthority(opts) ?? Promise.resolve(null)
const postActionExact = (
  markdown: string,
  opts?: { rollback?: { restore(): void }; replayableBefore?: string },
) => sessionState.editSync?.postExact(markdown, opts)

// Task 630: both outline routes pull the host text (publish) and use the host-planned handshake;
// the testable state machine is `nav/outline-move-routes.ts`, this wires its editor effects.
const outlineMoves = createOutlineMoveRoutes({
  acquire: () => acquireActionAuthority({ publish: true }),
  snapshotExact: ownedExactMarkdown,
  editorLive: () => Boolean(window.vditor),
  post: (message) => vscode.postMessage(message),
  newRequestId: () => crypto.randomUUID(),
  seedHistory: () => {
    const inner = innerVditor()
    // `InnerVditor` types the mode as a string; the seed reads the same object by its own
    // view.
    if (inner) seedUndoBaseline(inner as Parameters<typeof seedUndoBaseline>[0])
  },
  applyLocal: (after) => {
    const inner = innerVditor()
    const mode = inner?.currentMode
    const beforeRendered = window.vditor.getValue()
    sessionState.applyingExtensionUpdate = true
    try {
      if (inner) checkpointEditorUndo(inner)
      window.vditor.setValue(after)
      if (inner) checkpointEditorUndo(inner)
    } finally {
      sessionState.applyingExtensionUpdate = false
    }
    return {
      inner,
      mode,
      beforeRendered,
      nativeState: mode
        ? historyStoreOf(inner)?.top(mode as HistoryMode)
        : undefined,
    }
  },
  recordApplied: (local, before, after) => {
    if (!local.inner || !local.mode || !local.nativeState) return false
    recordRewrapDocumentHistory({
      owner: local.inner,
      mode: local.mode,
      nativeState: local.nativeState,
      beforeRendered: local.beforeRendered,
      beforeExact: before,
      afterRendered: window.vditor?.getValue() ?? after,
      afterExact: after,
    })
    return true
  },
  replaceContent: (content) => {
    if (!window.vditor) return
    sessionState.applyingExtensionUpdate = true
    try {
      window.vditor.setValue(content)
    } finally {
      sessionState.applyingExtensionUpdate = false
    }
  },
  // The host holds `after` now (its own guarded edit); the rendering is the move's setValue.
  reown: (after) => sessionState.editSync?.reseed(undefined, after),
})
// Route (b): the host's native outline-tree drag names headings by host-text offsets.
const runOutlineSectionMove = (
  source: OutlineHeadingIdentity,
  target: OutlineHeadingIdentity,
  placement: 'before' | 'after',
) => outlineMoves.requestByIdentity(source, target, placement)
const prepareOutlineSectionMove = outlineMoves.prepare
const finishOutlineSectionMove = outlineMoves.finish
;(window as any).__vmdeRunOutlineSectionMoveByIndex =
  outlineMoves.requestByIndex

const syncExactHistory = (
  markdown: string,
  undoMarkdown: string,
  undoRenderedMarkdown: string,
  hostBefore?: string,
) => {
  const inner = innerVditor()
  const mode = inner?.currentMode
  const nativeState = mode
    ? historyStoreOf(inner)?.top(mode as HistoryMode)
    : undefined
  if (inner && mode && nativeState) {
    recordRewrapDocumentHistory({
      owner: inner,
      mode,
      nativeState,
      beforeRendered: undoRenderedMarkdown,
      beforeExact: undoMarkdown,
      afterRendered: window.vditor?.getValue() ?? markdown,
      afterExact: markdown,
    })
  }
  // Task 607: a command planned on host-sent text (Rewrap Document) names that text as `before`;
  // the owned base is gone once its typing flush published.
  sessionState.editSync?.postExact(
    markdown,
    hostBefore === undefined ? undefined : { before: hostBefore },
  )
}

// `exactAction`: the command ends in an exact post (Rewrap in IR/WYSIWYG, Rewrap Document, heading
// shift), so its apply window is an action's (Task 606: a proven selection Rewrap is exact).
const rewrapDependencies = (exactAction = false) => ({
  column: sessionState.lastInitMsg?.options?.wrapColumn,
  setApplying: exactAction
    ? setActionApplying
    : (applying: boolean) => {
        sessionState.applyingExtensionUpdate = applying
      },
  invalidate: () => sessionState.editSync?.invalidate(),
  scheduleSync: () => sessionState.editSync?.schedule(),
  syncExact: syncExactHistory,
  onError: (error: unknown) => reportError(error, 'rewrap-command'),
})

configureEmojiInsertion({
  snapshotMarkdown: () => legacyExactMarkdown(),
  acquireExactAuthority: () => acquireActionAuthority(),
  session: () => sessionState.editSync,
  writable: () => {
    const editor = window.vditor ? activeModeElement(window.vditor) : null
    return (
      !sessionState.applyingExtensionUpdate &&
      !sessionState.streaming &&
      editor?.getAttribute('contenteditable') !== 'false'
    )
  },
  setApplying: setActionApplying,
  syncExact: syncExactHistory,
  onError: (error) => reportError(error, 'emoji-insertion'),
})

const runManualHeadingLevelShift = (direction: -1 | 1, section = false) =>
  runHeadingLevelShift(window, rewrapDependencies(true), direction, section)
;(window as any).__vmdeRunHeadingLevelShiftForTest = runManualHeadingLevelShift

configureCalloutActions({
  acquireExactAuthority: () => acquireActionAuthority(),
  setApplying: setActionApplying,
  postExact: postActionExact,
  onError: (error) => reportError(error, 'callout-action'),
})

configureDetailsToggle({
  setApplying: setActionApplying,
  acquireExactAuthority: () => acquireActionAuthority(),
  postExact: postActionExact,
  snapshotMarkdown: () =>
    sessionState.editSync?.snapshotMarkdown() ?? window.vditor.getValue(),
  onError: (error) => reportError(error, 'details-toggle'),
})

configureHtmlSubscriptCommand({
  setApplying: (applying) => {
    sessionState.applyingExtensionUpdate = applying
  },
  invalidate: () => sessionState.editSync?.invalidate(),
  scheduleSync: () => sessionState.editSync?.schedule(),
  snapshotMarkdown: () =>
    sessionState.editSync?.snapshotMarkdown() ?? window.vditor.getValue(),
  onError: (error) => reportError(error, 'html-subscript-command'),
})

configureTableActions({
  snapshotExactMarkdown: ownedExactMarkdown,
  acquireExactAuthority: () => acquireActionAuthority(),
  setApplying: setActionApplying,
  postExact: postActionExact,
  onError: (error) => reportError(error, 'table-actions'),
})

// Task 725 — edit the front-matter properties table through the same exact-source transaction.
// Installed at boot, before the editor's own capture listeners: the cell editor's events are
// stopped at the window ahead of them (front-matter-editor.ts).
installFrontMatterEdit(window, {
  snapshotExactMarkdown: ownedExactMarkdown,
  acquireExactAuthority: () => acquireActionAuthority(),
  setApplying: setActionApplying,
  postExact: postActionExact,
  onError: (error) => reportError(error, 'front-matter-edit'),
})

configureTableFormatCommand({
  acquireExactAuthority: () => acquireActionAuthority(),
  setApplying: setActionApplying,
  postExact: postActionExact,
  onError: (error) => reportError(error, 'table-format'),
})

configureSourceListCommand({
  acquireExactAuthority: () => acquireActionAuthority(),
  setApplying: setActionApplying,
  postExact: postActionExact,
  onError: (error) => reportError(error, 'list-normalize-source'),
})

configureBlockActionClient({
  settleInput: () => sessionState.editSync?.settleBlockActionInput(),
  snapshotExactMarkdown: ownedExactMarkdown,
  acquireExactAuthority: (opts) => acquireActionAuthority(opts),
  setApplying: (applying) => {
    sessionState.applyingExtensionUpdate = applying
  },
  onError: (error) => reportError(error, 'block-action'),
  reown: (after) => sessionState.editSync?.reseed(undefined, after),
  // Task 733 / 010 (Q-31, Q-79 OQ-1/OQ-2): while the model owns the text, the action plans on its
  // confirmed units and applies `after` by units; the delta carries the write.
  applyExactText: (after, opts) =>
    sessionState.editSync?.applyExactText(after, opts) ?? 'fallback',
  modelUnits: () => {
    const session = sessionState.modelSession
    return session?.ownsText() ? modelBlockUnits(session) : undefined
  },
  // The owner check reads the confirmed text only: no unit list is built for it.
  modelText: () => {
    const session = sessionState.modelSession
    return session?.ownsText() ? session.confirmedSnapshot()?.text : undefined
  },
})

configureBlockTransformCommand({
  snapshotExactMarkdown: ownedExactMarkdown,
  acquireExactAuthority: () => acquireActionAuthority(),
  snapshotRevision: () => sessionState.editSync?.snapshotRevision(),
  setApplying: setActionApplying,
  postExact: postActionExact,
  onError: (error) => reportError(error, 'block-transform'),
})

configureGithubInlineMathInsertion({
  setApplying: (applying) => {
    sessionState.applyingExtensionUpdate = applying
  },
  invalidate: () => sessionState.editSync?.invalidate(),
  scheduleSync: () => sessionState.editSync?.schedule(),
  snapshotMarkdown: () =>
    sessionState.editSync?.snapshotMarkdown() ?? window.vditor.getValue(),
  onError: (error) => reportError(error, 'github-inline-math'),
})

configureIdInsertion({
  setApplying: setActionApplying,
  acquireExactAuthority: () => acquireActionAuthority(),
  postExact: postActionExact,
  onError: (error) => reportError(error, 'id-insertion'),
})

configureInlinePictureInsertion({
  setApplying: setActionApplying,
  acquireExactAuthority: () => acquireActionAuthority(),
  postExact: postActionExact,
  onError: (error) => reportError(error, 'inline-picture-insertion'),
})

configureFindReplaceActions({
  setApplying: setActionApplying,
  postExact: postActionExact,
  acquireExactAuthority: () => acquireActionAuthority(),
  onError: (error) => reportError(error, 'find-replace'),
  reportState: (visible) =>
    vscode.postMessage({ command: 'find-widget-state', visible }),
})

interface LiveAutoWrapTarget {
  outer: typeof window.vditor
  inner: ReturnType<typeof innerVditor>
  editor: HTMLElement
  mode: string | undefined
  anchorNode: Node
  anchorOffset: number
  focusNode: Node
  focusOffset: number
}

const captureAutoWrapTarget = (): LiveAutoWrapTarget | null => {
  const outer = window.vditor
  const inner = innerVditor()
  const editor = outer ? activeModeElement(outer) : null
  const selection = window.getSelection()
  if (
    !outer ||
    !inner ||
    !editor ||
    !selection?.anchorNode ||
    !selection.focusNode ||
    !editor.contains(selection.anchorNode) ||
    !editor.contains(selection.focusNode)
  ) {
    return null
  }
  return {
    outer,
    inner,
    editor,
    mode: inner.currentMode,
    anchorNode: selection.anchorNode,
    anchorOffset: selection.anchorOffset,
    focusNode: selection.focusNode,
    focusOffset: selection.focusOffset,
  }
}

const isAutoWrapTargetCurrent = (target: LiveAutoWrapTarget): boolean => {
  const selection = window.getSelection()
  return (
    window.vditor === target.outer &&
    innerVditor() === target.inner &&
    target.editor.isConnected &&
    activeModeElement(target.outer) === target.editor &&
    target.inner?.currentMode === target.mode &&
    selection?.anchorNode === target.anchorNode &&
    selection.anchorOffset === target.anchorOffset &&
    selection.focusNode === target.focusNode &&
    selection.focusOffset === target.focusOffset
  )
}

const autoWrapController = createAutoWrapController<LiveAutoWrapTarget>({
  // Task 700: the prose-skip re-spin deferred to the typing settle would replace the captured
  // nodes during the prepare round trip and drop the attempt. Run it first (IR only). A held
  // primary pointer keeps the Task 615 rule: no re-spin under a native drag (the attempt drops).
  settlePendingRender: () => {
    const inner = innerVditor()
    if (inner?.currentMode === 'ir' && !isPrimaryPointerHeld())
      flushPendingEditorRespin(inner)
  },
  captureTarget: captureAutoWrapTarget,
  isTargetCurrent: isAutoWrapTargetCurrent,
  // Task 677: no authoritative text, exactly as manual Rewrap. IR and WYSIWYG ignored the old
  // snapshot (the proof decides), and in Source mode edit-sync's snapshot lacks the newline Vditor
  // appends to the Source text, so the capture's equality guard declined every firing.
  // Task 686: without an exact text (a Source pass just ended), publish the typing and acquire
  // authority before the Rewrap, whose proof needs one.
  prepare: () =>
    prepareAutoWrapSource({
      sourceMode: () => innerVditor()?.currentMode === 'sv',
      // Task 700 (D14): the memo-only ownership probe skips a serialization the pair read repeats.
      hasExact: () =>
        sessionState.editSync?.ownsExact() === true ||
        sessionState.editSync?.snapshotPair().exact != null,
      acquire: () => acquireActionAuthority({ publish: true }),
    }),
  apply: () => {
    runRewrapCommand(window, rewrapDependencies(rewrapExactAction()))
  },
  onError: (error) => reportError(error, 'auto-wrap'),
  pendingChanged: (pending) => {
    sessionState.autoWrapPending = pending
    if (!pending) sessionState.editSync?.resumeDeferredInput()
  },
})

function isActiveEditorInput(event: Event): boolean {
  const editor = window.vditor ? activeModeElement(window.vditor) : null
  return event.target instanceof Node && editor?.contains(event.target) === true
}

document.addEventListener('input', (event) => {
  // Toolbar dialogs (including Emoji search) also bubble input through document. They must not
  // revoke the saved editor bookmark or claim an editor-owned edit-sync transaction.
  if (!isActiveEditorInput(event)) return
  invalidateEmojiInsertion()
  ;(window as any).__vmdeInvalidatePreview?.('content')
  // Task 677: only the user's own typing schedules an automatic wrap. A programmatic input (a
  // config change's re-render, an editor rebuild) is dispatched untrusted and used to schedule a new
  // attempt right after a config change had cancelled the pending one.
  if (!event.isTrusted) return
  const input = event as InputEvent
  const autoWrapInput: AutoWrapInput = {
    inputType: input.inputType,
    isComposing: input.isComposing,
  }
  autoWrapController.handleInput(autoWrapInput)
})
document.addEventListener('compositionstart', () => {
  autoWrapController.handleCompositionStart()
})
document.addEventListener('compositionend', () => {
  autoWrapController.handleCompositionEnd()
})
document.addEventListener(
  'keydown',
  (event) => {
    if (!guardComposition(event)) autoWrapController.cancel()
  },
  true,
)
document.addEventListener(
  'pointerdown',
  () => autoWrapController.cancel(),
  true,
)

const applyAutoWrapConfig = (
  options: VmdeConfigOptions | undefined,
  _rerender: boolean,
) => {
  const nextEnabled = options?.autoWrap === true
  autoWrapController.cancel()
  const config: AutoWrapConfig = {
    enabled: nextEnabled,
    delayMs: options?.autoWrapDelay ?? 500,
    column: options?.wrapColumn ?? 80,
  }
  autoWrapController.updateConfig(config)
}

// Task 460 phase 3 — message-router.ts no longer imports these boot-layer VALUES directly (that
// was the last remaining cross-module cycle). main.ts is the composition root: it already needs
// live-config/vditor-init/editor-session-state for its own wiring above, so it hands the same
// live bindings to message-router here. MUST run before installMessageRouter (below) and before
// the direct handleUpdate() call further down for the inline-init path — both dispatch through
// handlers that read routerDeps.
configureDeferredEditView({ replay: replayDeferredCheckboxHistory })
configureMessageRouter({
  applyBodyOptions,
  applyPreviewReflowSetting,
  effectivePreviewReflow,
  swapStyle,
  initOnlyChanged,
  sessionState,
  initVditor,
  renderCacheThemeKey,
  runRewrap: runManualRewrap,
  runFormatTable: runManualTableFormat,
  shiftHeadingLevel: runManualHeadingLevelShift,
  prepareRewrapDocument: prepareDocumentRewrap,
  runRewrapDocument: runDocumentRewrap,
  runOutlineSectionMove,
  prepareOutlineSectionMove,
  finishOutlineSectionMove,
  applyAutoWrapConfig,
  cancelAutoWrap: () => autoWrapController.cancel(),
  renderHostUpdateInSlices,
  slicesHostUpdate,
})

// Wire the host→webview message listener (message-router.ts): one handler per
// `command`, keyed by the HostMessage discriminant.
installMessageRouter(window)

// Task 505 / Task 580 policy 7 — must be installed before the first keypress: blocks the
// browser's native contenteditable Ctrl/Cmd+B/I/U (and select-all on the editing surface) whatever
// the user binds, and takes the command selection snapshot. See format-hotkey-guard.ts's header.
// Task 733 / 036 D-18: the IR editor owns its Undo/Redo chords at keydown (settings
// vmde.editor.undoRedoKeys.*). Getters: this listener outlives every editor instance.
setupFormatHotkeyGuard(window, {
  matcher: currentUndoRedoMatcher,
  viewReady: () =>
    sessionState.deferredEditView === null && !sessionState.streaming,
  ownsHistoryNow: (inner) =>
    window.__vmdeUnitHistory?.ownsHistoryNow(inner) ?? false,
  focusedField: focusedTextInput,
  cancelAutoWrap: () => autoWrapController.cancel(),
  run: runHistoryMove,
  // 036 core C3 (L1): the replay's next frame yields to a user input.
  noteInput: () => sessionState.modelSession?.noteInput?.(),
})
// Task 603 item 2: record every Find, Replace and popover text field's own edits from the first
// keypress, so Undo/Redo in a focused field can run that field's history (message-router.ts) and
// never the browser's frame-wide undo stack.
installTextFieldHistory(document)
// Task 580 CP2-2 — the editor-action dispatcher's hooks. The selection restore never pulls focus
// out of another VMDE widget; the boundary hook takes the undo boundary of an action whose old key
// took one (undo-boundaries.ts lists them as each conversion lands).
configureEditorActionHooks({
  restoreSelection: () => {
    restoreCommandSelection(window, { focusEditor: false })
  },
  takeUndoBoundary: (action) => {
    takeEditorActionUndoBoundary(action)
  },
  // 036 core C4 (M1, Q-269): the replay admission (boot/finish-init.ts `installReplayAdmission`).
  admitInput: (prepare) => window.__vmdeReplayAdmit?.(prepare) ?? true,
})
// Task 580 CP2-4 — Fold and Unfold (`vmde.fold` / `vmde.unfold`, VS Code's editor.fold and
// editor.unfold keys) act on the section-fold controller of the current editor.
registerEditorActionRunner('fold', () => {
  foldAtCaret()
})
registerEditorActionRunner('unfold', () => {
  unfoldAtCaret()
})
// Task 580 CP2-5 — Move Block Up/Down (`vmde.moveBlockUp` / `Down`, VS Code's Move Line Up/Down
// keys) move the caret's block through the block handle layer's exact host transaction.
registerEditorActionRunner('move-block-up', () => {
  moveBlockAtCaret('up')
})
registerEditorActionRunner('move-block-down', () => {
  moveBlockAtCaret('down')
})
// Task 580 CP2-6 — Select All (`vmde.selectAll`, VS Code's Select All key) keeps the IR staged
// ladder and the whole-surface selection of the other modes; Expand Selection
// (`vmde.expandSelection`, VS Code's smartSelect.expand key) is the IR scope walk the webview's
// Ctrl+E ran before.
registerEditorActionRunner('select-all', () => {
  selectAllInEditor()
})
registerEditorActionRunner('expand-selection', () => {
  expandSelectionInEditor()
})
// Task 580 CP2-9 — the 13 unbound table commands (`vmde.table.*`) run at the caret's cell in IR and
// WYSIWYG: moves through the exact-source table transaction, the rest as Vditor's own table chord
// sent through the contained synthetic helper, the path the IR table panel uses.
for (const [action, command] of TABLE_EDITOR_ACTIONS) {
  registerEditorActionRunner(action, () => {
    runTableCommand(command)
  })
}
// Task 580 CP2-10 — Format: Heading 1–6 and Toggle Task Checkbox (unbound) send Vditor's former
// chord as a contained untrusted keydown, so Vditor's per-mode logic runs as the real key did
// before the build made Vditor ignore real keys. The three edit-mode switches choose the mode as
// the toolbar does, so the choice is persisted and reported.
for (const [action, chord] of VDITOR_CHORD_ACTIONS) {
  registerEditorActionRunner(action, () => {
    runVditorChord(chord)
  })
}
for (const [action, mode, chord] of EDIT_MODE_ACTIONS) {
  registerEditorActionRunner(action, () => {
    switchEditMode(mode, chord)
  })
}
// Task 534: the patched IR/WYSIWYG cut path mutates a Range and re-drives Vditor input by hand,
// so Chromium emits no trusted `input` event for the edit-sync authority above to observe. Expose
// one narrow hook that revokes an in-progress host-owned seed before that cut changes the DOM.
;(window as any).__vmdeMarkCutInput = () =>
  sessionState.editSync?.markUserInput()
// Task 733 / 034: Vditor's Source paste (`processPaste`) edits by Range calls and emits no `input` event; mark it
// as user input before Vditor's bubble handler runs, so the publication does not take it for a mode switch.
document.addEventListener(
  'paste',
  (event) => {
    if (innerVditor()?.currentMode !== 'sv' || !isActiveEditorInput(event))
      return
    sessionState.editSync?.markUserInput()
  },
  true,
)
;(window as any).__vmdeMarkEmojiInput = () =>
  sessionState.editSync?.markUserInput()
;(window as any).__vmdeScheduleEmojiInput = () =>
  sessionState.editSync?.schedule()

fixLinkClick()
fixCut()

// Task 385: give a collapsed Ctrl+C / Ctrl+X the current line, the way VS Code does — and stop the
// two defects that made the collapsed paths worse than useless (sv wiped the clipboard; cut ate a
// character). Must be installed before the first copy/cut; the Vditor patches call it by name.
installClipboardLine(window)
installCodeCopy(window, (message) => vscode.postMessage(message))
// Task 207 — copy buttons of the front-matter properties table (same host clipboard route).
installFrontMatterCopy(window, (message) => vscode.postMessage(message))

// Install the link-open gate the IR/WYSIWYG Vditor patches call (task 62). The
// mode is set per-init from the config setting; this just exposes the global.
installLinkOpenGate(window)

// Task 390: let the patched IR/WYSIWYG toolbar handlers see a URL-shaped selection, so clicking the
// link button on a selected URL puts it in BOTH halves of the link instead of leaving the
// destination as the `https://` placeholder. See link-url.ts.
installSelectedUrl(window)

// Task 242: strip ANSI escape sequences out of pasted plain text before Vditor sees it. Installed
// as a window hook for the same reason as above — the patched vditor source cannot import from our
// bundle, and one global keeps the patch itself to a single line. See paste-transform.ts.
installPasteTransform(window)
installInlineCodePaste(window)

// Task 38: boot Vditor synchronously from the inlined init payload (host emits `#vmark-init` for
// non-wiki, non-huge docs) so we don't wait for the serial `ready→init` roundtrip. Set the echo-guard
// AFTER the init runs (so this first call isn't itself skipped) via markInlineInited; fall back to
// `ready→init` if the payload is absent (wiki/large docs) or fails to parse. `ready` is still posted
// so the host runs onReady (wiki cache/watcher + the no-op init echo).
// Task 432 — record whether the host actually shipped an instant-paint teaser for THIS open, while it
// still exists (initVditor's after() removes it within ~150 ms, so a later DOM query can't tell "never
// emitted" from "already swapped"). The host omits it whenever its own Lute isn't warm yet
// (lute-host.ts renderForMode → prewarmLute, `setTimeout(0)`), which is precisely the race this flag
// exists to observe: the FIRST open of a session may be the one that gets no masking at all. Read by
// prerender-first-open.spec.ts; two assignments, no cost.
;(window as any).__vmdeHadTeaser = !!document.getElementById('vmde-prerender')

const inlineInitEl = document.getElementById('vmark-init')
if (inlineInitEl?.textContent) {
  try {
    const payload = JSON.parse(inlineInitEl.textContent) as InitPayload
    handleUpdate({ command: 'update' as const, ...payload })
    markInlineInited(payload.content)
  } catch (err) {
    logToHost(
      `[main] inline init failed, falling back to ready→init: ${String(err)}`,
    )
  }
}

vscode.postMessage({ command: 'ready' })

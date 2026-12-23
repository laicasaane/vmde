// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

// Coverage-ratchet net (task 403 group 1) for the host->webview dispatch task 399 extracted
// from main.ts. Mirrors task 151's pattern (dispatch on a known command; log + no-op on an
// unhandled one) plus the highest-risk branches of handleUpdate — the echo-guard (task 38),
// the init-failure retry (task 151 item 3), and the external-update path (caret/scroll
// preservation + cache invalidation, #1912). Heavy collaborators (Vditor construction,
// diagram re-theme, live-config, the DOM caret/diff helpers) are mocked; the routing/dispatch
// logic and handleUpdate's own control flow are real.
const h = vi.hoisted(() => ({
  seedHistoryOf: vi.fn(() => false),
  restoreCommandSelection: vi.fn(),
  discardCommandSelection: vi.fn(),
  runCaretGestureHandlers: vi.fn(),
  fixListNumberingAtCaret: vi.fn(),
  requestBlockTransformOptionsAcquiring: vi.fn(() => Promise.resolve(null)),
  initVditor: vi.fn(),
  renderCacheThemeKey: vi.fn(() => 'KEY'),
  reportError: vi.fn(),
  logToHost: vi.fn(),
  saveVditorOptions: vi.fn(),
  applyBodyOptions: vi.fn(),
  applyPreviewReflowSetting: vi.fn(),
  effectivePreviewReflow: vi.fn(
    (options: { autoWrap?: boolean; reflowLineBreaks?: boolean } | undefined) =>
      options?.reflowLineBreaks === true,
  ),
  swapStyle: vi.fn(),
  initOnlyChanged: vi.fn(() => false),
  setD2Config: vi.fn(),
  setRenderCacheConfig: vi.fn(),
  applyCacheHits: vi.fn(),
  rethemeDiagrams: vi.fn(),
  applyLinkOpenSetting: vi.fn(),
  applyPasteUrlSetting: vi.fn(),
  applyWrapHintsSetting: vi.fn(),
  renderDiffMarkers: vi.fn(),
  clearDiffMarkers: vi.fn(),
  preserveCaretAndScroll: vi.fn((_v: unknown, mutate: () => void) => mutate()),
  restoreEditorCaretIfLost: vi.fn(),
  getCursorSourceOffset: vi.fn(() => -1),
  // Explicit return-type annotation, not just `() => null` — the real activeModeElement returns
  // `HTMLElement | null`; without the annotation `vi.fn` infers the mock's type from the literal
  // `null`, so a later `mockReturnValue(someElement)` (see the "task 468" describe block below)
  // fails to type-check even though it matches the real function perfectly.
  activeModeElement: vi.fn((): HTMLElement | null => null),
  blockIndexForRevealLine: vi.fn((): number | null => 1),
  sourceLineForReveal: vi.fn((): number | null => 2),
  revealLineOnSurface: vi.fn((): boolean => true),
  lineAndTextForOffset: vi.fn(() => ({ line: -1, lineText: '' })),
  markRouterReady: vi.fn(),
  beginE2EActivity: vi.fn(() => vi.fn()),
  markE2EError: vi.fn(),
  openFindReplace: vi.fn(),
  runFindWidgetAction: vi.fn(),
  exitHoistForFind: vi.fn(),
  runEditorAction: vi.fn(),
  toggleFoldAtCaret: vi.fn(),
  ensureFoldTargetVisible: vi.fn(),
  runRewrap: vi.fn(),
  runFormatTable: vi.fn(),
  shiftHeadingLevel: vi.fn(),
  prepareRewrapDocument: vi.fn(),
  runRewrapDocument: vi.fn(),
  runOutlineSectionMove: vi.fn(),
  prepareOutlineSectionMove: vi.fn(),
  finishOutlineSectionMove: vi.fn(),
  setPreviewTaskCheckboxesEnabled: vi.fn(),
  finishPreviewTaskCheckboxOutcome: vi.fn(),
  isPendingPreviewTaskCheckboxHistoryUpdate: vi.fn(() => false),
  refreshVisiblePreviewAfterHostUpdate: vi.fn(),
  applyAutoWrapConfig: vi.fn(),
  cancelAutoWrap: vi.fn(),
  invalidateEmojiInsertion: vi.fn(),
  applyTextFieldHistory: vi.fn(() => true),
}))
// Task 460 phase 3: message-router no longer imports vditor-init/live-config as VALUES (they're
// injected via configureMessageRouter, called in beforeEach below) — vi.mock-ing those module
// specifiers here would silently do nothing (nothing imports them at runtime to intercept).
vi.mock('../util/webview-log', () => ({
  reportError: h.reportError,
  logToHost: h.logToHost,
}))
vi.mock('../chrome/toolbar-actions', () => ({
  saveVditorOptions: h.saveVditorOptions,
}))
// d2ConfigFromOptions is the real one (a pure projection): mocking it away would hide whether the
// router still forwards every D2/geo option, which is exactly what the shared helper is for.
vi.mock('../diagram-kit/d2-config', async (orig) => ({
  ...(await orig<typeof import('../diagram-kit/d2-config')>()),
  setD2Config: h.setD2Config,
}))
vi.mock('../diagrams/render-cache-client', () => ({
  setRenderCacheConfig: h.setRenderCacheConfig,
  applyCacheHits: h.applyCacheHits,
}))
vi.mock('../diagrams/diagram-retheme', () => ({
  rethemeDiagrams: h.rethemeDiagrams,
}))
vi.mock('../links/link-open-policy', () => ({
  applyLinkOpenSetting: h.applyLinkOpenSetting,
}))
vi.mock('../links/link-url', () => ({
  applyPasteUrlSetting: h.applyPasteUrlSetting,
}))
vi.mock('../editing/wrap-hint-engine', () => ({
  applyWrapHintsSetting: h.applyWrapHintsSetting,
}))
vi.mock('../chrome/diff-markers', () => ({
  renderDiffMarkers: h.renderDiffMarkers,
  clearDiffMarkers: h.clearDiffMarkers,
}))
vi.mock('../editing/caret-preserve', () => ({
  preserveCaretAndScroll: h.preserveCaretAndScroll,
}))
vi.mock('../editing/editor-caret', () => ({
  restoreEditorCaretIfLost: h.restoreEditorCaretIfLost,
}))
vi.mock('../util/source-map', () => ({
  HOIST_HIDDEN_ATTR: 'data-vmde-hoist-hidden',
  HOIST_OUTLINE_HIDDEN_ATTR: 'data-vmde-hoist-outline-hidden',
  HOIST_SCOPE_CHANGE_EVENT: 'vmde-section-scope-change',
  getCursorSourceOffset: h.getCursorSourceOffset,
  activeModeElement: h.activeModeElement,
  blockIndexForRevealLine: h.blockIndexForRevealLine,
  sourceLineForReveal: h.sourceLineForReveal,
  lineAndTextForOffset: h.lineAndTextForOffset,
}))
// Task 730 — the per-surface line placement has its own unit file (line-reveal.test.ts); here only
// the router's message-to-request routing and its retry/readiness wiring are under test.
vi.mock('./line-reveal', () => ({
  revealLineOnSurface: h.revealLineOnSurface,
}))
vi.mock('../testing/e2e-readiness', () => ({
  beginE2EActivity: h.beginE2EActivity,
  markE2EError: h.markE2EError,
  markRouterReady: h.markRouterReady,
}))
vi.mock('../editing/selection-scope', () => ({
  openFindReplace: h.openFindReplace,
  runFindWidgetAction: h.runFindWidgetAction,
}))
// Task 688: the real undo-boundaries module with a spy for the router's first-action history seed.
vi.mock('../editing/undo-boundaries', async (orig) => ({
  ...(await orig<typeof import('../editing/undo-boundaries')>()),
  seedHistoryOf: h.seedHistoryOf,
}))
// The real action-name check (isEditorAction) with a spy dispatcher behind it.
vi.mock('./editor-actions', async (importOriginal) => ({
  isEditorAction: (await importOriginal<typeof import('./editor-actions')>())
    .isEditorAction,
  focusedTextInput: (await importOriginal<typeof import('./editor-actions')>())
    .focusedTextInput,
  runEditorAction: h.runEditorAction,
}))
// The real field predicate (`focusedTextInput` reads it) with a spy for the history call.
vi.mock('../editing/text-field-history', async (orig) => ({
  ...(await orig<typeof import('../editing/text-field-history')>()),
  applyTextFieldHistory: h.applyTextFieldHistory,
}))
vi.mock('../editing/emoji-insertion', () => ({
  invalidateEmojiInsertion: h.invalidateEmojiInsertion,
}))
vi.mock('../editing/preview-task-checkboxes', () => ({
  finishPreviewTaskCheckboxOutcome: h.finishPreviewTaskCheckboxOutcome,
  isPendingPreviewTaskCheckboxHistoryUpdate:
    h.isPendingPreviewTaskCheckboxHistoryUpdate,
  setPreviewTaskCheckboxesEnabled: h.setPreviewTaskCheckboxesEnabled,
}))
vi.mock('../editing/preview-state', () => ({
  refreshVisiblePreviewAfterHostUpdate: h.refreshVisiblePreviewAfterHostUpdate,
}))
vi.mock('../nav/section-fold', () => ({
  ensureFoldTargetVisible: h.ensureFoldTargetVisible,
  toggleFoldAtCaret: h.toggleFoldAtCaret,
}))
// Task 580 CP4-1: the real snapshot restore, observed for call order (the trigger-toolbar-hotkey
// tests below drive the real guard through it).
vi.mock('../editing/format-hotkey-guard', async (orig) => {
  const real = await orig<typeof import('../editing/format-hotkey-guard')>()
  h.restoreCommandSelection.mockImplementation(real.restoreCommandSelection)
  h.discardCommandSelection.mockImplementation(real.discardCommandSelection)
  return {
    ...real,
    restoreCommandSelection: h.restoreCommandSelection,
    discardCommandSelection: h.discardCommandSelection,
  }
})
vi.mock('../util/caret-gesture', async (orig) => ({
  ...(await orig<typeof import('../util/caret-gesture')>()),
  runCaretGestureHandlers: h.runCaretGestureHandlers,
}))
vi.mock('../editing/list-normalize', async (orig) => ({
  ...(await orig<typeof import('../editing/list-normalize')>()),
  fixListNumberingAtCaret: h.fixListNumberingAtCaret,
}))
vi.mock('../editing/block-transform-command', async (orig) => ({
  ...(await orig<typeof import('../editing/block-transform-command')>()),
  requestBlockTransformOptionsAcquiring:
    h.requestBlockTransformOptionsAcquiring,
}))
vi.mock('../nav/reading-position', () => ({
  noteExplicitReadingPositionReveal: vi.fn(),
}))
vi.mock('../nav/section-hoist', async (orig) => ({
  ...(await orig<typeof import('../nav/section-hoist')>()),
  exitHoistForFind: h.exitHoistForFind,
}))

import {
  configureMessageRouter,
  handleUpdate,
  installMessageRouter,
  runHistoryMove,
  markInlineInited,
  replayDeferredCheckboxHistory,
} from './message-router'
import { sessionState } from '../boot/editor-session-state'
import {
  receiveToolbarCollapsed,
  sharedToolbarCollapsed,
} from '../chrome/toolbar-collapse'
import type { InitPayload } from '../boot/init-payload'
import { installScreenReaderSemantics } from '../util/screen-reader'
import { takeRewrapDocumentHistorySync } from '../editing/rewrap-command'
import { setupFormatHotkeyGuard } from '../editing/format-hotkey-guard'

function boot() {
  const post = vi.fn()
  ;(globalThis as unknown as { vscode: unknown }).vscode = {
    postMessage: post,
  }
  return { post }
}

const routerDeps = {
  applyBodyOptions: h.applyBodyOptions,
  applyPreviewReflowSetting: h.applyPreviewReflowSetting,
  effectivePreviewReflow: h.effectivePreviewReflow,
  swapStyle: h.swapStyle,
  initOnlyChanged: h.initOnlyChanged,
  sessionState,
  initVditor: h.initVditor,
  renderCacheThemeKey: h.renderCacheThemeKey,
  runRewrap: h.runRewrap,
  runFormatTable: h.runFormatTable,
  shiftHeadingLevel: h.shiftHeadingLevel,
  prepareRewrapDocument: h.prepareRewrapDocument,
  runRewrapDocument: h.runRewrapDocument,
  runOutlineSectionMove: h.runOutlineSectionMove,
  prepareOutlineSectionMove: h.prepareOutlineSectionMove,
  finishOutlineSectionMove: h.finishOutlineSectionMove,
  applyAutoWrapConfig: h.applyAutoWrapConfig,
  cancelAutoWrap: h.cancelAutoWrap,
}

beforeEach(() => {
  vi.clearAllMocks()
  sessionState.lastInitMsg = null
  sessionState.applyingExtensionUpdate = false
  sessionState.streaming = false
  sessionState.editSync = null
  sessionState.deltaSync = null
  sessionState.modelSession = null
  sessionState.deferredEditView = null
  ;(window as any).vditor = undefined
  // Task 460 phase 3: message-router reads these off injected deps, not direct imports — wire
  // the same h.* mocks + the real sessionState object in before every test (mirrors what
  // main.ts's composition root does at real startup).
  configureMessageRouter(routerDeps)
})
afterEach(() => {
  vi.useRealTimers()
  delete (window as any).__vmdeRequestCaret
})

describe('Find widget routing (Task 579)', () => {
  function dispatch(data: unknown) {
    const target = new EventTarget() as unknown as Window
    installMessageRouter(target)
    target.dispatchEvent(
      new MessageEvent('message', {
        data,
        origin: 'vscode-webview://test',
      }),
    )
  }

  it.each(['find', 'replace'])('forwards the %s open mode', (mode) => {
    dispatch({ command: 'open-find-replace', mode })
    expect(h.openFindReplace).toHaveBeenCalledExactlyOnceWith(mode)
    expect(h.logToHost).not.toHaveBeenCalled()
  })

  // Task 580 CP2-13: the open message is the one route every Find trigger shares (default or
  // remapped key, palette), so the hoist exits there, before the widget computes its matches.
  it.each(['find', 'replace'])(
    'exits a section hoist before the %s widget opens',
    (mode) => {
      dispatch({ command: 'open-find-replace', mode })
      expect(h.exitHoistForFind).toHaveBeenCalledOnce()
      expect(h.exitHoistForFind.mock.invocationCallOrder[0]).toBeLessThan(
        h.openFindReplace.mock.invocationCallOrder[0],
      )
    },
  )

  it('leaves the hoist alone for widget actions and dropped open messages', () => {
    dispatch({ command: 'find-widget-action', action: 'next' })
    dispatch({ command: 'open-find-replace', mode: 'unknown' })
    expect(h.exitHoistForFind).not.toHaveBeenCalled()
  })

  it.each([
    'next',
    'previous',
    'toggle-case',
    'toggle-whole-word',
    'replace-one',
    'replace-all',
    'close',
  ])('forwards the whitelisted %s action', (action) => {
    dispatch({ command: 'find-widget-action', action })
    expect(h.runFindWidgetAction).toHaveBeenCalledExactlyOnceWith(action)
    expect(h.logToHost).not.toHaveBeenCalled()
  })

  it.each([
    undefined,
    null,
    false,
    1,
    {},
    [],
    'unknown',
    '',
    'toString',
    '__proto__',
    'constructor',
  ])('rejects invalid modes and actions: %j', (value) => {
    dispatch({ command: 'open-find-replace', mode: value })
    dispatch({ command: 'find-widget-action', action: value })
    expect(h.openFindReplace).not.toHaveBeenCalled()
    expect(h.runFindWidgetAction).not.toHaveBeenCalled()
    expect(h.logToHost).toHaveBeenCalledTimes(2)
    expect(
      h.logToHost.mock.calls.every(([message]) => message.includes('dropped')),
    ).toBe(true)
  })
})

describe('editor-action routing (Task 580)', () => {
  function dispatch(data: unknown) {
    const target = new EventTarget() as unknown as Window
    installMessageRouter(target)
    target.dispatchEvent(
      new MessageEvent('message', {
        data,
        origin: 'vscode-webview://test',
      }),
    )
  }

  it.each([
    'select-all',
    'fold',
    'table-move-row-down',
    'heading-6',
    'switch-to-ir',
    'toggle-task-checkbox',
  ])('forwards the whitelisted %s action to the dispatcher', (action) => {
    dispatch({ command: 'editor-action', action })
    expect(h.runEditorAction).toHaveBeenCalledExactlyOnceWith(action)
    expect(h.logToHost).not.toHaveBeenCalled()
  })

  it.each([
    'unknown',
    '',
    'undo',
    'bold',
    'toString',
    '__proto__',
    'constructor',
  ])('drops the unknown action %j with a log', (action) => {
    dispatch({ command: 'editor-action', action })
    expect(h.runEditorAction).not.toHaveBeenCalled()
    expect(h.logToHost).toHaveBeenCalledExactlyOnceWith(
      '[main] invalid editor-action action — dropped',
    )
  })

  it.each([undefined, null, 1, {}, []])(
    'drops a malformed action field %j at the shape check',
    (action) => {
      dispatch({ command: 'editor-action', action })
      expect(h.runEditorAction).not.toHaveBeenCalled()
      expect(h.logToHost).toHaveBeenCalledExactlyOnceWith(
        expect.stringContaining('malformed host message "editor-action"'),
      )
    },
  )
})

describe('flush-for-save routing (Task 580 CP2-12)', () => {
  function dispatch(data: unknown) {
    const target = new EventTarget() as unknown as Window
    installMessageRouter(target)
    target.dispatchEvent(
      new MessageEvent('message', {
        data,
        origin: 'vscode-webview://test',
      }),
    )
  }

  it('runs the guarded EditSync.flush, then replies with the request id', () => {
    const { post } = boot()
    // 036 core C6 (S2): the router hands the reply to `flushForSave`, which calls it once.
    const flush = vi.fn((reply: () => void) => {
      post({ command: 'edit', content: 'typed\n' })
      reply()
    })
    sessionState.editSync = { flushForSave: flush } as any
    dispatch({ command: 'flush-for-save', requestId: 'save-flush-3' })
    expect(flush).toHaveBeenCalledTimes(1)
    expect(post.mock.calls.map(([m]) => m)).toEqual([
      { command: 'edit', content: 'typed\n' },
      { command: 'flush-for-save-done', requestId: 'save-flush-3' },
    ])
  })

  it('replies even before the editor exists', () => {
    const { post } = boot()
    dispatch({ command: 'flush-for-save', requestId: 'save-flush-1' })
    expect(post).toHaveBeenCalledExactlyOnceWith({
      command: 'flush-for-save-done',
      requestId: 'save-flush-1',
    })
  })

  it.each([undefined, 7, null])(
    'drops a request without a string requestId (%j) at the shape check',
    (requestId) => {
      const { post } = boot()
      const flush = vi.fn()
      sessionState.editSync = { flush } as any
      dispatch({ command: 'flush-for-save', requestId })
      expect(flush).not.toHaveBeenCalled()
      expect(post).not.toHaveBeenCalled()
      expect(h.logToHost).toHaveBeenCalledExactlyOnceWith(
        expect.stringContaining('malformed host message "flush-for-save"'),
      )
    },
  )
})

describe('installMessageRouter — routing', () => {
  it('routes host announcements through the single polite live region', async () => {
    document.body.innerHTML = ''
    installScreenReaderSemantics('router.md')
    installMessageRouter(window)
    window.dispatchEvent(
      new MessageEvent('message', {
        data: { command: 'announce', message: 'Saved router.md' },
      }),
    )
    await Promise.resolve()
    expect(document.getElementById('vmde-live-region')?.textContent).toBe(
      'Saved router.md',
    )
  })

  it('dispatches a known command to its handler', () => {
    installMessageRouter(window)
    expect(h.markRouterReady).toHaveBeenCalledOnce()
    window.dispatchEvent(
      new MessageEvent('message', {
        data: { command: 'reload-css', id: 'foo', css: '.x{}' },
      }),
    )
    expect(h.swapStyle).toHaveBeenCalledWith('foo', '.x{}')
  })

  it('routes the manual rewrap command through the injected editor action', () => {
    installMessageRouter(window)
    window.dispatchEvent(
      new MessageEvent('message', {
        data: { command: 'rewrap-selection' },
      }),
    )
    expect(h.runRewrap).toHaveBeenCalled()
  })

  it('routes the source-table formatter through the injected editor action', () => {
    installMessageRouter(window)
    window.dispatchEvent(
      new MessageEvent('message', { data: { command: 'format-table' } }),
    )
    expect(h.runFormatTable).toHaveBeenCalled()
  })

  it('routes a task-checkbox outcome to the active Preview controller', () => {
    installMessageRouter(window)
    const outcome = {
      command: 'preview-task-checkbox-outcome',
      requestId: 'task-1',
      status: 'applied',
      source: '- [x] task',
    } as const
    window.dispatchEvent(new MessageEvent('message', { data: outcome }))

    expect(h.finishPreviewTaskCheckboxOutcome).toHaveBeenCalledWith(outcome)
  })

  it('routes a heading level command through the injected editor action', () => {
    installMessageRouter(window)
    window.dispatchEvent(
      new MessageEvent('message', {
        data: {
          command: 'shift-heading-level',
          direction: -1,
          section: true,
        },
      }),
    )
    expect(h.shiftHeadingLevel).toHaveBeenCalledWith(-1, true)
  })

  it('routes the host find/replace command to the installed widget', () => {
    installMessageRouter(window)
    window.dispatchEvent(
      new MessageEvent('message', {
        data: { command: 'open-find-replace', mode: 'replace' },
      }),
    )
    expect(h.openFindReplace).toHaveBeenCalledWith('replace')
  })

  it('routes the host fold command to the caret controller', () => {
    installMessageRouter(window)
    window.dispatchEvent(
      new MessageEvent('message', {
        data: { command: 'toggle-section-fold' },
      }),
    )
    expect(h.toggleFoldAtCaret).toHaveBeenCalled()
  })

  it('routes the document rewrap command through its injected editor action', () => {
    installMessageRouter(window)
    window.dispatchEvent(
      new MessageEvent('message', {
        data: { command: 'rewrap-document', content: 'alpha beta gamma' },
      }),
    )
    expect(h.runRewrapDocument).toHaveBeenCalledWith('alpha beta gamma')
    expect(h.runRewrap).not.toHaveBeenCalled()
  })

  // Task 607: the host's exact-authority reply and its guarded-write refusal reach EditSync intact.
  it('routes exact-authority and exact-edit-refused to EditSync', () => {
    const receiveExactAuthority = vi.fn()
    const receiveExactRefusal = vi.fn()
    sessionState.editSync = {
      receiveExactAuthority,
      receiveExactRefusal,
    } as any
    installMessageRouter(window)
    const authority = {
      command: 'exact-authority',
      requestId: 'r1',
      content: 'host text\n',
    }
    const refusal = {
      command: 'exact-edit-refused',
      requestId: 'r2',
      content: 'host text\n',
    }
    window.dispatchEvent(new MessageEvent('message', { data: authority }))
    window.dispatchEvent(new MessageEvent('message', { data: refusal }))
    expect(receiveExactAuthority).toHaveBeenCalledWith(authority)
    expect(receiveExactRefusal).toHaveBeenCalledWith(refusal)
  })

  it('drops an exact-authority reply without content as a shape violation', () => {
    const receiveExactAuthority = vi.fn()
    sessionState.editSync = { receiveExactAuthority } as any
    installMessageRouter(window)
    window.dispatchEvent(
      new MessageEvent('message', {
        data: { command: 'exact-authority', requestId: 'r1' },
      }),
    )
    expect(receiveExactAuthority).not.toHaveBeenCalled()
  })

  it('routes baseline and restore-baseline to the delta publisher', () => {
    const onBaseline = vi.fn()
    const onRestoreBaseline = vi.fn()
    sessionState.deltaSync = { onBaseline, onRestoreBaseline } as any
    installMessageRouter(window)
    const baseline = { command: 'baseline', epoch: 2, afterSequence: 3 }
    const restore = {
      command: 'restore-baseline',
      epoch: 2,
      afterSequence: 3,
      content: 'saved\n',
    }
    window.dispatchEvent(new MessageEvent('message', { data: baseline }))
    window.dispatchEvent(new MessageEvent('message', { data: restore }))
    expect(onBaseline).toHaveBeenCalledWith(baseline)
    expect(onRestoreBaseline).toHaveBeenCalledWith(restore)
  })

  // Task 733 / 010 (Q-79 OQ-4): a refused exact delta rolls back after the editor shows the host text.
  it('tells the delta publisher after the update was applied', () => {
    const order: string[] = []
    sessionState.deltaSync = {
      onUpdate: () => order.push('delta-update'),
      afterUpdate: (shown: boolean) =>
        order.push(shown ? 'delta-after-update' : 'delta-dropped'),
    } as any
    ;(window as any).vditor = {
      getValue: () => 'OLD',
      setValue: () => order.push('setValue'),
      clearStack: vi.fn(),
    }
    sessionState.editSync = {
      reseed: vi.fn(),
      reportDocMode: vi.fn(),
      flushHistoryInput: vi.fn(() => false),
    } as any
    installMessageRouter(window)
    window.dispatchEvent(
      new MessageEvent('message', {
        data: { command: 'update', content: 'NEW', epoch: 2, afterSequence: 0 },
      }),
    )
    // Earlier tests leave their router listeners on the window, so the triple may repeat.
    expect(order.slice(0, 3)).toEqual([
      'delta-update',
      'setValue',
      'delta-after-update',
    ])
    sessionState.editSync = null
  })

  it('tells the delta publisher after the update even when applying it throws, and not while streaming (010-R F9)', () => {
    const afterUpdate = vi.fn()
    sessionState.deltaSync = { onUpdate: vi.fn(), afterUpdate } as any
    ;(window as any).vditor = {
      getValue: () => 'OLD',
      setValue: () => {
        throw new Error('setValue failed')
      },
      clearStack: vi.fn(),
    }
    sessionState.editSync = {
      reseed: vi.fn(),
      reportDocMode: vi.fn(),
      flushHistoryInput: vi.fn(() => false),
    } as any
    installMessageRouter(window)
    const errors: unknown[] = []
    const onError = (event: ErrorEvent) => {
      errors.push(event.error)
      event.preventDefault()
    }
    window.addEventListener('error', onError)
    try {
      window.dispatchEvent(
        new MessageEvent('message', {
          data: { command: 'update', content: 'NEW', epoch: 2 },
        }),
      )
    } catch {
      // jsdom may rethrow the listener's error.
    }
    // The update threw: the rollback is dropped, never run later (010-R pass 2).
    expect(afterUpdate).toHaveBeenCalledWith(false)
    expect(afterUpdate).not.toHaveBeenCalledWith(true)
    afterUpdate.mockClear()
    sessionState.streaming = true
    window.dispatchEvent(
      new MessageEvent('message', {
        data: { command: 'update', content: 'NEW', epoch: 3 },
      }),
    )
    expect(afterUpdate).toHaveBeenCalledWith(false)
    expect(afterUpdate).not.toHaveBeenCalledWith(true)
    window.removeEventListener('error', onError)
    sessionState.editSync = null
  })

  it('hands update and rebind to the delta publisher before the session', () => {
    const order: string[] = []
    sessionState.deltaSync = {
      onUpdate: () => order.push('delta-update'),
      onRebind: () => order.push('delta-rebind'),
    } as any
    sessionState.modelSession = {
      onRebind: () => order.push('session-rebind'),
    } as any
    installMessageRouter(window)
    window.dispatchEvent(
      new MessageEvent('message', {
        data: {
          command: 'rebind',
          epoch: 2,
          afterSequence: 0,
          content: 'x\n',
        },
      }),
    )
    // Earlier tests leave their router listeners on the window, so the pair may repeat.
    expect(order.slice(0, 2)).toEqual(['delta-rebind', 'session-rebind'])
    sessionState.modelSession = null
  })

  it('ignores baseline messages while no delta publisher exists', () => {
    installMessageRouter(window)
    window.dispatchEvent(
      new MessageEvent('message', {
        data: { command: 'baseline', epoch: 1, afterSequence: 0 },
      }),
    )
    expect(h.logToHost).not.toHaveBeenCalledWith(
      expect.stringContaining('baseline'),
    )
  })

  it.each([
    { command: 'baseline', epoch: 1 },
    { command: 'baseline', afterSequence: 1 },
    { command: 'restore-baseline', epoch: 1, afterSequence: 0 },
    { command: 'restore-baseline', epoch: 1, afterSequence: 'x', content: '' },
  ])('drops %j as a shape violation', (data) => {
    const onBaseline = vi.fn()
    const onRestoreBaseline = vi.fn()
    sessionState.deltaSync = { onBaseline, onRestoreBaseline } as any
    installMessageRouter(window)
    window.dispatchEvent(new MessageEvent('message', { data }))
    expect(onBaseline).not.toHaveBeenCalled()
    expect(onRestoreBaseline).not.toHaveBeenCalled()
    expect(h.logToHost).toHaveBeenCalledWith(
      expect.stringContaining(data.command),
    )
  })

  it('routes document preparation through exact live-edit synchronization', () => {
    installMessageRouter(window)
    window.dispatchEvent(
      new MessageEvent('message', {
        data: { command: 'prepare-rewrap-document' },
      }),
    )
    expect(h.prepareRewrapDocument).toHaveBeenCalled()
    expect(h.runRewrapDocument).not.toHaveBeenCalled()
  })

  it('logs and no-ops on an unhandled command instead of throwing', () => {
    installMessageRouter(window)
    expect(() =>
      window.dispatchEvent(
        new MessageEvent('message', { data: { command: 'not-a-real-one' } }),
      ),
    ).not.toThrow()
    expect(h.logToHost).toHaveBeenCalledWith(
      expect.stringContaining('not-a-real-one'),
    )
  })

  it('ignores a message with no string command (e.g. a foreign postMessage)', () => {
    installMessageRouter(window)
    expect(() =>
      window.dispatchEvent(new MessageEvent('message', { data: {} })),
    ).not.toThrow()
    expect(h.logToHost).not.toHaveBeenCalled()
  })
})

// Task 148 item 3 (second half): a known command with a MISSING or WRONG-TYPE required field used
// to reach its handler as-is — TypeScript's HostMessage union only checks internal callers, not
// what actually arrives on the wire, so a malformed/drifted message became a runtime shape error
// INSIDE the handler instead of a rejection at the dispatch seam. Lightweight discriminant +
// required-field check, routed to the SAME logToHost the unhandled-command branch already uses
// (never throws) — deliberately no schema library for a same-process seam.
describe('installMessageRouter — payload shape validation (task 148 item 3)', () => {
  it('drops a known command missing a required field instead of calling its handler', () => {
    installMessageRouter(window)
    // reload-css requires both `id` and `css` (handleReloadCss calls swapStyle(msg.id, msg.css));
    // `css` is missing here.
    window.dispatchEvent(
      new MessageEvent('message', {
        data: { command: 'reload-css', id: 'foo' },
      }),
    )
    expect(h.swapStyle).not.toHaveBeenCalled()
    expect(h.logToHost).toHaveBeenCalledWith(
      expect.stringContaining('reload-css'),
    )
  })

  it('drops a known command whose required field has the wrong type', () => {
    installMessageRouter(window)
    // set-theme's `theme` must be a string; handleSetTheme forwards it into rethemeDiagrams.
    window.dispatchEvent(
      new MessageEvent('message', {
        data: { command: 'set-theme', theme: 42 },
      }),
    )
    expect(h.rethemeDiagrams).not.toHaveBeenCalled()
    expect(h.logToHost).toHaveBeenCalledWith(
      expect.stringContaining('set-theme'),
    )
  })

  it('validates boolean fields before dispatch', () => {
    installMessageRouter(window)
    window.dispatchEvent(
      new MessageEvent('message', {
        data: {
          command: 'shift-heading-level',
          direction: 1,
          section: 'yes',
        },
      }),
    )
    expect(h.shiftHeadingLevel).not.toHaveBeenCalled()
    expect(h.logToHost).toHaveBeenCalledWith(
      expect.stringContaining('shift-heading-level'),
    )
  })

  it('still dispatches a valid message with every required field present and correctly typed', () => {
    installMessageRouter(window)
    window.dispatchEvent(
      new MessageEvent('message', {
        data: { command: 'reload-css', id: 'foo', css: '.x{}' },
        // A realistic trusted origin — a bare jsdom MessageEvent defaults `origin` to `""`, which
        // would (correctly) trip the UNRELATED origin-mismatch warning (task 148 item 3) and
        // break this test's "no logging at all" assertion for a reason that has nothing to do
        // with what this test checks (shape validation). See the dedicated origin-check describe
        // block below for that behaviour.
        origin: 'vscode-webview://test-instance',
      }),
    )
    expect(h.swapStyle).toHaveBeenCalledWith('foo', '.x{}')
    expect(h.logToHost).not.toHaveBeenCalled()
  })

  it('does not shape-check a command with no required fields (e.g. nothing to validate)', () => {
    installMessageRouter(window)
    // uploaded requires `files` to be an array; an empty array is a VALID array, not a missing field.
    window.dispatchEvent(
      new MessageEvent('message', {
        data: { command: 'uploaded', files: [] },
        origin: 'vscode-webview://test-instance', // see comment above
      }),
    )
    expect(h.logToHost).not.toHaveBeenCalled()
  })
})

// Task 148 item 3 (origin check — WARN-ONLY). Uses a fresh `EventTarget` per test instead of the
// shared jsdom `window` other describe blocks in this file use: `installMessageRouter` attaches a
// NEW listener each call and nothing in this file ever removes old ones, so listeners accumulate
// on `window` across the whole test file's run. That's harmless for tests that only check "was
// the handler called with X", but these tests check EXACT call counts (rate-limiting semantics),
// which stale listeners from earlier tests would silently inflate. `installMessageRouter`'s
// parameter only needs `addEventListener`/the shape a `MessageEvent` handler expects — a plain
// `EventTarget` satisfies that with zero cross-test interference.
describe('installMessageRouter — origin check (task 148 item 3, warn-only)', () => {
  function freshTarget() {
    return new EventTarget() as unknown as Window
  }

  it('warns once (not per-message) when messages arrive with an unexpected origin, but still dispatches every one', () => {
    const target = freshTarget()
    installMessageRouter(target)
    for (let i = 0; i < 3; i++) {
      target.dispatchEvent(
        new MessageEvent('message', {
          data: { command: 'reload-css', id: `f${i}`, css: '.x{}' },
          origin: 'https://evil.example.com',
        }),
      )
    }
    expect(h.swapStyle).toHaveBeenCalledTimes(3)
    const originWarnings = h.logToHost.mock.calls.filter(
      // (args: unknown[]), not a [string] tuple: `.calls`'s any[] element type fails a
      // fixed-length-tuple param check under strictFunctionTypes ("may have fewer" elements).
      (args: unknown[]) =>
        (args[0] as string).includes('unexpected message origin'),
    )
    expect(originWarnings).toHaveLength(1)
    expect(originWarnings[0][0]).toContain('https://evil.example.com')
  })

  it('does not warn when the origin matches vscode-webview://', () => {
    const target = freshTarget()
    installMessageRouter(target)
    target.dispatchEvent(
      new MessageEvent('message', {
        data: { command: 'reload-css', id: 'foo', css: '.x{}' },
        origin: 'vscode-webview://some-per-launch-random-token',
      }),
    )
    expect(h.swapStyle).toHaveBeenCalledWith('foo', '.x{}')
    expect(
      h.logToHost.mock.calls.some((args: unknown[]) =>
        (args[0] as string).includes('unexpected message origin'),
      ),
    ).toBe(false)
  })

  it('never blocks dispatch, even for an unexpected origin — warn-only means warn-only', () => {
    const target = freshTarget()
    installMessageRouter(target)
    target.dispatchEvent(
      new MessageEvent('message', {
        // A browser-hosted VS Code (Codespaces) origin shape — plausible per package.json's
        // declared `virtualWorkspaces: "limited"` support, not something this repo can launch to
        // confirm the exact string, which is exactly why this must never become a drop.
        data: { command: 'reload-css', id: 'bar', css: '.y{}' },
        origin: 'https://abc123.vscode-cdn.net',
      }),
    )
    expect(h.swapStyle).toHaveBeenCalledWith('bar', '.y{}')
  })
})

describe('handleUpdate — init', () => {
  it('a fresh init clears stale diff markers and calls initVditor', () => {
    handleUpdate({
      command: 'update',
      type: 'init',
      content: 'doc',
    } as any)
    expect(h.clearDiffMarkers).toHaveBeenCalledTimes(1)
    expect(h.applyBodyOptions).toHaveBeenCalled()
    expect(h.applyPreviewReflowSetting).toHaveBeenCalledWith(false)
    expect(h.initVditor).toHaveBeenCalledTimes(1)
    expect(h.initVditor).toHaveBeenCalledWith(
      expect.objectContaining({ type: 'init', content: 'doc' }),
    )
  })

  it('task 38: an init echo matching the inline-inited content is skipped once, then re-armed', () => {
    markInlineInited('same-content')
    handleUpdate({
      command: 'update',
      type: 'init',
      content: 'same-content',
    } as any)
    expect(h.initVditor).not.toHaveBeenCalled()
    expect(h.invalidateEmojiInsertion).toHaveBeenCalledTimes(1)

    // The guard is one-shot: a SECOND init with the same content is a real re-init, not an echo.
    handleUpdate({
      command: 'update',
      type: 'init',
      content: 'same-content',
    } as any)
    expect(h.initVditor).toHaveBeenCalledTimes(1)
  })

  it('a failed init is reported and retried with content only, then re-saves options', () => {
    h.initVditor.mockImplementationOnce(() => {
      throw new Error('boom')
    })
    handleUpdate({
      command: 'update',
      type: 'init',
      content: 'doc',
      options: { codeTheme: 'x' },
    } as any)
    expect(h.reportError).toHaveBeenCalledTimes(1)
    expect(h.initVditor).toHaveBeenCalledTimes(2)
    expect(h.initVditor).toHaveBeenLastCalledWith({ content: 'doc' })
    expect(h.saveVditorOptions).toHaveBeenCalledTimes(1)
  })
})

// Task 631 F2 (Owner, 2026-10-15): the toolbar collapsed state is one host-owned value for every
// editor and file; the init payload carries it ahead of the toolbar, a state message updates it.
describe('toolbar collapsed state routing (Task 631 F2)', () => {
  afterEach(() => receiveToolbarCollapsed(false))

  function dispatch(data: unknown) {
    const target = new EventTarget() as unknown as Window
    installMessageRouter(target)
    target.dispatchEvent(
      new MessageEvent('message', {
        data,
        origin: 'vscode-webview://test',
      }),
    )
  }

  it('an init carrying the collapsed state sets it before the editor (and its toolbar) is built', () => {
    let seenByInit: boolean | undefined
    h.initVditor.mockImplementationOnce(() => {
      seenByInit = sharedToolbarCollapsed()
    })
    handleUpdate({
      command: 'update',
      type: 'init',
      content: 'doc',
      toolbarCollapsed: true,
    } as any)
    expect(seenByInit).toBe(true)
  })

  it('an init without the field (or with an invalid one) resets to expanded', () => {
    receiveToolbarCollapsed(true)
    handleUpdate({ command: 'update', type: 'init', content: 'doc' } as any)
    expect(sharedToolbarCollapsed()).toBe(false)
    handleUpdate({
      command: 'update',
      type: 'init',
      content: 'doc',
      toolbarCollapsed: 'true',
    } as any)
    expect(sharedToolbarCollapsed()).toBe(false)
  })

  it('the inline-init echo still refreshes the state while skipping the re-mount', () => {
    markInlineInited('same-content')
    handleUpdate({
      command: 'update',
      type: 'init',
      content: 'same-content',
      toolbarCollapsed: true,
    } as any)
    expect(h.initVditor).not.toHaveBeenCalled()
    expect(sharedToolbarCollapsed()).toBe(true)
  })

  describe('inline-init echo epoch (M1, N1)', () => {
    const echo = (epoch: number) => ({
      command: 'update',
      type: 'init',
      content: 'same-content',
      epoch,
    })
    const setup = (sessionEpoch: number | undefined) => {
      const calls: string[] = []
      const onHostText = vi.fn(() => calls.push('session'))
      const onRebind = vi.fn(() => calls.push('rebind'))
      const onUpdate = vi.fn(() => calls.push('update'))
      sessionState.modelSession = {
        onHostText,
        deltaPort: () => ({ epoch: () => sessionEpoch }),
      } as any
      sessionState.deltaSync = { onRebind, onUpdate } as any
      return { calls, onHostText, onRebind, onUpdate }
    }

    it('M1: a reload echo with a new epoch is adopted after the publisher saw it', () => {
      const t = setup(0)
      markInlineInited('same-content')
      dispatch(echo(1))
      expect(h.initVditor).not.toHaveBeenCalled()
      expect(t.onRebind).toHaveBeenCalledWith({
        epoch: 1,
        afterSequence: 0,
        content: 'same-content',
      })
      expect(t.onHostText).toHaveBeenCalledWith('same-content', 1, {
        sameDom: true,
      })
      expect(t.calls).toEqual(['rebind', 'session'])
      expect(t.onUpdate).not.toHaveBeenCalled()
    })

    it('N1: a same-epoch echo (first open, after a posted delta) changes nothing', () => {
      const t = setup(1)
      markInlineInited('same-content')
      dispatch(echo(1))
      expect(t.onHostText).not.toHaveBeenCalled()
      expect(t.onRebind).not.toHaveBeenCalled()
      expect(t.onUpdate).toHaveBeenCalledTimes(1)
    })
  })

  it('a non-init update leaves the state alone', () => {
    receiveToolbarCollapsed(true)
    sessionState.streaming = true // returns early; no editor needed
    handleUpdate({ command: 'update', content: 'NEW' } as any)
    expect(sharedToolbarCollapsed()).toBe(true)
  })

  it('a toolbar-collapsed message updates the state in both directions', () => {
    dispatch({ command: 'toolbar-collapsed', collapsed: true })
    expect(sharedToolbarCollapsed()).toBe(true)
    dispatch({ command: 'toolbar-collapsed', collapsed: false })
    expect(sharedToolbarCollapsed()).toBe(false)
    expect(h.logToHost).not.toHaveBeenCalled()
  })

  it('a toolbar-collapsed message with a non-boolean value is logged and dropped', () => {
    receiveToolbarCollapsed(true)
    dispatch({ command: 'toolbar-collapsed', collapsed: 'no' })
    expect(sharedToolbarCollapsed()).toBe(true)
    expect(h.logToHost).toHaveBeenCalledWith(
      expect.stringContaining('toolbar-collapsed'),
    )
  })
})

describe('handleUpdate — external update (non-init)', () => {
  it('while streaming, a differing update is ignored (no diff/setValue against a partial doc)', () => {
    sessionState.streaming = true
    ;(window as any).vditor = { getValue: () => 'OLD' }
    handleUpdate({ command: 'update', content: 'NEW' } as any)
    expect(h.preserveCaretAndScroll).not.toHaveBeenCalled()
    expect(h.cancelAutoWrap).not.toHaveBeenCalled()
  })

  // Task 733 / 045 (rev 10 review binding 4): the return-to-IR probe route. A host update with a newer
  // revision publishes pending typing through `flushHistoryInput` while the auto-wrap is still pending,
  // and only then cancels the wrap (the editor-owned Undo chord cancels it first, D-18).
  it('flushes pending typing with the auto-wrap still pending, before it cancels the wrap', () => {
    vi.useFakeTimers()
    const atFlush: unknown[] = []
    h.cancelAutoWrap.mockClear()
    sessionState.autoWrapPending = true
    sessionState.hostRevision = 1
    sessionState.editSync = {
      reseed: vi.fn(),
      reportDocMode: vi.fn(),
      flushHistoryInput: vi.fn(() => {
        atFlush.push([
          sessionState.autoWrapPending,
          h.cancelAutoWrap.mock.calls.length,
        ])
        return true
      }),
    } as any
    ;(window as any).vditor = {
      getValue: () => 'OLD',
      setValue: vi.fn(),
      clearStack: vi.fn(),
    }
    try {
      handleUpdate({ command: 'update', content: 'NEW', revision: 2 } as any)
      expect(atFlush).toEqual([[true, 0]])
      expect(h.cancelAutoWrap).toHaveBeenCalledTimes(1)
    } finally {
      sessionState.autoWrapPending = false
      sessionState.editSync = null
    }
  })

  it('an external update rewrites the doc and atomically reseeds the cache', () => {
    vi.useFakeTimers()
    const setValue = vi.fn()
    const clearStack = vi.fn()
    const reseed = vi.fn()
    const reportDocMode = vi.fn()
    sessionState.editSync = {
      reseed,
      reportDocMode,
      flushHistoryInput: vi.fn(() => false),
    } as any
    ;(window as any).vditor = { getValue: () => 'OLD', setValue, clearStack }
    const invalidatePreview = vi.fn()
    ;(window as any).__vmdeInvalidatePreview = invalidatePreview
    const incrementalSeed = { markdown: 'CANONICAL' }
    handleUpdate({ command: 'update', content: 'NEW', incrementalSeed } as any)

    expect(sessionState.applyingExtensionUpdate).toBe(true)
    expect(h.preserveCaretAndScroll).toHaveBeenCalledTimes(1)
    expect(h.cancelAutoWrap).toHaveBeenCalledTimes(1)
    // Task 603 item 3: Vditor's own setValue clears the history (the base keeps a root marker); the
    // router adds no clear of its own after the caret restore.
    expect(setValue).toHaveBeenCalledExactlyOnceWith('NEW', true)
    expect(clearStack).not.toHaveBeenCalled()
    expect(reseed).toHaveBeenCalledWith(incrementalSeed, 'NEW')
    expect(invalidatePreview).toHaveBeenCalledWith('content')
    expect(h.refreshVisiblePreviewAfterHostUpdate).toHaveBeenCalledWith('NEW')
    expect(reseed.mock.invocationCallOrder[0]).toBeLessThan(
      h.refreshVisiblePreviewAfterHostUpdate.mock.invocationCallOrder[0],
    )
    expect(reportDocMode).toHaveBeenCalledTimes(1)

    vi.runAllTimers()
    expect(sessionState.applyingExtensionUpdate).toBe(false)
  })

  // Task 603 item 3: setValue's own clearStack takes the history base (a root-level caret marker; the
  // restore and `recordFirstPosition` place the caret) and arms a delayed after-render record that
  // would add a second, caret-only entry 800 ms later. The router keeps that record's callback
  // (counter, cache and render work) but turns off its undo entry, right after setValue.
  it.each(['ir', 'wysiwyg', 'sv'] as const)(
    'task 603: %s external update clears through setValue and arms no caret-only entry',
    (mode) => {
      vi.useFakeTimers()
      const order: string[] = []
      const record = {
        options: {
          enableAddUndoStack: true,
          enableHint: false,
          enableInput: false,
        },
        timer: 7,
        run: vi.fn(),
      }
      const inner: Record<string, unknown> = { currentMode: mode, [mode]: {} }
      const setValue = vi.fn((_content: string, clearStack: boolean) => {
        order.push(`setValue:${clearStack}`)
        // What Vditor's setValue does: arm the delayed after-render record, enabled for undo.
        ;(inner[mode] as { vmdeAfterRender?: unknown }).vmdeAfterRender = record
      })
      const clearStack = vi.fn()
      const reseed = vi.fn(() => order.push('reseed'))
      sessionState.editSync = {
        reseed,
        reportDocMode: vi.fn(),
        flushHistoryInput: vi.fn(() => false),
      } as any
      ;(window as any).vditor = {
        vditor: inner,
        getValue: () => 'OLD',
        setValue,
        clearStack,
      }
      h.preserveCaretAndScroll.mockImplementationOnce(
        (_v: unknown, mutate: () => void) => {
          mutate()
          order.push(`restore-caret:entry=${record.options.enableAddUndoStack}`)
        },
      )

      handleUpdate({ command: 'update', content: 'NEW' } as any)

      expect(order).toEqual([
        'setValue:true',
        'restore-caret:entry=false',
        'reseed',
      ])
      expect(clearStack).not.toHaveBeenCalled()
      // The record stays armed with its timer, so the callback still runs its other work.
      expect(
        (inner[mode] as { vmdeAfterRender?: unknown }).vmdeAfterRender,
      ).toBe(record)
      expect(record.timer).toBe(7)
      expect(record.run).not.toHaveBeenCalled()
    },
  )

  it('task 603: an external update with no armed record (no patched Vditor) still clears through setValue', () => {
    vi.useFakeTimers()
    const setValue = vi.fn()
    const clearStack = vi.fn()
    sessionState.editSync = {
      reseed: vi.fn(),
      reportDocMode: vi.fn(),
      flushHistoryInput: vi.fn(() => false),
    } as any
    ;(window as any).vditor = {
      vditor: { currentMode: 'ir', ir: {} },
      getValue: () => 'OLD',
      setValue,
      clearStack,
    }
    handleUpdate({ command: 'update', content: 'NEW' } as any)
    expect(setValue).toHaveBeenCalledExactlyOnceWith('NEW', true)
    expect(clearStack).not.toHaveBeenCalled()
  })

  it('retains a verified checkbox update as one exact native Undo/Redo step with earlier history', () => {
    vi.useFakeTimers()
    const rawBefore = '\n\n\n- [ ] one'
    const renderedBefore = '\n\n- [ ]  one'
    const rawAfter = '\n\n\n- [x] one'
    const renderedAfter = '\n\n- [x]  one'
    const earlier = [{ id: 'earlier-step' }]
    const slot = {
      undoStack: [earlier] as unknown[],
      redoStack: [] as unknown[],
    }
    const inner = {
      currentMode: 'ir',
      ir: {},
      undo: {
        ir: slot,
        addToUndoStack: vi.fn(() => {
          slot.undoStack.push([{ id: String(slot.undoStack.length) }])
        }),
      },
    }
    let rendered = renderedBefore
    const setValue = vi.fn((_content: string, clearStack: boolean) => {
      expect(clearStack).toBe(false)
      rendered = renderedAfter
    })
    const clearStackSpy = vi.fn()
    const reseed = vi.fn()
    sessionState.editSync = {
      snapshotExactMarkdown: vi.fn(() => rawBefore),
      reseed,
      reportDocMode: vi.fn(),
      flushHistoryInput: vi.fn(() => false),
    } as any
    ;(window as any).vditor = {
      vditor: inner,
      getValue: () => rendered,
      setValue,
      clearStack: clearStackSpy,
    }
    h.isPendingPreviewTaskCheckboxHistoryUpdate.mockReturnValue(true)

    handleUpdate({
      command: 'update',
      content: rawAfter,
      previewTaskCheckboxHistory: {
        requestId: 'owned-click',
        before: rawBefore,
        after: rawAfter,
        renderedAfter: rawAfter,
      },
    })

    expect(h.isPendingPreviewTaskCheckboxHistoryUpdate).toHaveBeenCalledWith(
      'owned-click',
      rawBefore,
      rawAfter,
    )
    expect(setValue).toHaveBeenCalledOnce()
    // Task 603 item 3 leaves the owned checkbox path alone: native history is kept, never cleared.
    expect(clearStackSpy).not.toHaveBeenCalled()
    expect(slot.undoStack).toHaveLength(3)
    expect(slot.undoStack[0]).toBe(earlier)
    expect(reseed).toHaveBeenCalledWith(undefined, rawAfter)

    const nativeState = slot.undoStack.pop()
    slot.redoStack.push(nativeState)
    expect(takeRewrapDocumentHistorySync(inner as any, renderedBefore)).toBe(
      rawBefore,
    )
    slot.undoStack.push(slot.redoStack.pop())
    expect(takeRewrapDocumentHistorySync(inner as any, renderedAfter)).toBe(
      rawAfter,
    )
  })

  it('hands a large update to the sliced render and compares with the known text (Task 735)', () => {
    const getValue = vi.fn(() => 'SERIALIZED')
    const setValue = vi.fn()
    ;(window as any).vditor = { getValue, setValue }
    let known = 'KNOWN'
    const reseed = vi.fn()
    sessionState.editSync = {
      flushHistoryInput: vi.fn(),
      knownSurfaceText: () => known,
      reseed,
      reportDocMode: vi.fn(),
    } as any
    const slices = vi.fn((_update: { rendered: () => void }) => true)
    configureMessageRouter({
      ...routerDeps,
      slicesHostUpdate: () => true,
      renderHostUpdateInSlices: slices,
    })
    handleUpdate({ command: 'update', content: 'KNOWN' } as any)
    expect(slices).not.toHaveBeenCalled()
    known = 'OTHER'
    handleUpdate({
      command: 'update',
      content: 'NEW',
      raw: 'NEW RAW',
      epoch: 4,
    } as any)
    expect(getValue).not.toHaveBeenCalled()
    expect(setValue).not.toHaveBeenCalled()
    expect(slices).toHaveBeenCalledWith(
      expect.objectContaining({
        content: 'NEW',
        hostText: 'NEW RAW',
        epoch: 4,
      }),
    )
    // The caches move to the new text only once the surface holds it.
    expect(reseed).not.toHaveBeenCalled()
    slices.mock.calls[0][0].rendered()
    expect(reseed).toHaveBeenCalledWith(undefined, 'NEW')
  })

  it('refuses commands and history, and keeps uploads, while a surface is built (Task 735)', () => {
    const target = new EventTarget() as unknown as Window
    installMessageRouter(target)
    const dispatch = (data: unknown) =>
      target.dispatchEvent(
        new MessageEvent('message', { data, origin: 'vscode-webview://test' }),
      )
    const insertValue = vi.fn()
    ;(window as any).vditor = { insertValue }
    sessionState.surfaceBuilding = true
    try {
      dispatch({ command: 'format-table' })
      const upload = { command: 'uploaded', files: ['a.png'] }
      dispatch(upload)
      expect(h.runFormatTable).not.toHaveBeenCalled()
      expect(insertValue).not.toHaveBeenCalled()
      expect(sessionState.deferredHostWrites).toEqual([upload])
      sessionState.surfaceBuilding = false
      dispatch(upload)
      expect(insertValue).toHaveBeenCalledOnce()
    } finally {
      sessionState.surfaceBuilding = false
      sessionState.deferredHostWrites.length = 0
    }
  })

  it('a no-op update (content already matches) touches nothing', () => {
    ;(window as any).vditor = { getValue: () => 'SAME' }
    handleUpdate({ command: 'update', content: 'SAME' } as any)
    expect(h.preserveCaretAndScroll).not.toHaveBeenCalled()
    expect(h.cancelAutoWrap).not.toHaveBeenCalled()
  })
})

// Task 733 / 010-T: while the text model owns the text, a host update is compared with the model text
// and applied by units (shared rules 3.7); Q-62: a same-revision update during a table command that is
// not published yet must not rebuild the DOM and drop that change.
describe('handleUpdate — model owns the text (Task 733 / 010)', () => {
  const MODEL = 'intro\n\n| a | b |\n| - | - |\n| 1 | 2 |\n'
  function owning(options: { applied?: boolean } = {}) {
    const setValue = vi.fn()
    // The live DOM holds a table row the model has not published yet.
    const getValue = vi.fn(() => `${MODEL}| 3 | 4 |\n`)
    ;(window as any).vditor = { getValue, setValue, clearStack: vi.fn() }
    const flushHistoryInput = vi.fn(() => false)
    sessionState.editSync = {
      reseed: vi.fn(),
      reportDocMode: vi.fn(),
      flushHistoryInput,
    } as any
    const onHostText = vi.fn()
    const applyText = vi.fn(() =>
      options.applied === false
        ? { kind: 'fallback', reason: 'dirty-overlap' }
        : { kind: 'applied' },
    )
    sessionState.modelSession = {
      ownsText: () => true,
      isLive: () => true,
      deltaPort: () => ({ modelText: () => MODEL, epoch: () => 1 }),
      applyText,
      onHostText,
    } as any
    sessionState.hostRevision = 4
    return { setValue, getValue, flushHistoryInput, onHostText, applyText }
  }
  afterEach(() => {
    sessionState.modelSession = null
    sessionState.editSync = null
  })

  it('Q-62: a same-revision update equal to the model text keeps the unpublished DOM change', () => {
    const t = owning()
    handleUpdate({
      command: 'update',
      content: MODEL,
      epoch: 2,
      afterSequence: 1,
      revision: 4,
    } as any)
    expect(t.setValue).not.toHaveBeenCalled()
    expect(t.flushHistoryInput).not.toHaveBeenCalled()
    expect(t.onHostText).toHaveBeenCalledExactlyOnceWith(MODEL, 2, {
      sameDom: true,
    })
    expect(t.getValue).not.toHaveBeenCalled()
  })

  it('applies a different host text by units without setValue', () => {
    const t = owning()
    const content = MODEL.replace('intro', 'INTRO')
    handleUpdate({
      command: 'update',
      content,
      epoch: 2,
      afterSequence: 1,
      revision: 5,
    } as any)
    expect(t.applyText).toHaveBeenCalledExactlyOnceWith(
      [{ from: 0, to: 5, insert: 'INTRO' }],
      'host',
    )
    expect(t.setValue).not.toHaveBeenCalled()
    expect(sessionState.hostRevision).toBe(5)
    for (const call of t.onHostText.mock.calls)
      expect(call[2]).toEqual({ sameDom: true })
    expect(t.getValue).not.toHaveBeenCalled()
  })

  it('keeps caret and scroll, cancels auto-wrap and reseeds edit sync around an apply by units (010-R F6, N3)', () => {
    const t = owning()
    // A caret outside the replaced units stays where it is: no offset from the document start.
    const outside = document.createElement('p')
    outside.textContent = 'caret here'
    document.body.append(outside)
    const range = document.createRange()
    range.setStart(outside.firstChild as Text, 3)
    range.collapse(true)
    document.getSelection()?.removeAllRanges()
    document.getSelection()?.addRange(range)
    const content = MODEL.replace('intro', 'INTRO')
    handleUpdate({
      command: 'update',
      content,
      epoch: 2,
      afterSequence: 1,
      revision: 5,
    } as any)
    expect(h.preserveCaretAndScroll).not.toHaveBeenCalled()
    expect(document.getSelection()?.anchorNode).toBe(outside.firstChild)
    expect(document.getSelection()?.anchorOffset).toBe(3)
    outside.remove()
    expect(h.cancelAutoWrap).toHaveBeenCalledTimes(1)
    expect((sessionState.editSync as any).reseed).toHaveBeenCalledWith(
      undefined,
      content,
    )
    expect((sessionState.editSync as any).reportDocMode).toHaveBeenCalledTimes(
      1,
    )
    expect(t.setValue).not.toHaveBeenCalled()
  })

  it('turns the model off and runs the whole path when the apply throws (010-R F10)', () => {
    const t = owning()
    const turnOff = vi.fn()
    ;(sessionState.modelSession as any).turnOff = turnOff
    t.applyText.mockImplementation(() => {
      throw new Error('render failed')
    })
    const content = MODEL.replace('intro', 'INTRO')
    handleUpdate({
      command: 'update',
      content,
      epoch: 2,
      afterSequence: 1,
      revision: 5,
    } as any)
    expect(turnOff).toHaveBeenCalledWith('sync-error')
    expect(t.setValue).toHaveBeenCalledExactlyOnceWith(content, true)
  })

  // DR1 (G5): typing the model has not taken yet stays and is published after the host change.
  it('takes pending typing into the model, applies the host change beside it and publishes the typing', () => {
    const t = owning()
    const typedAt = MODEL.length - 1
    const prepareDelta = vi.fn(() => ({
      kind: 'changes',
      before: MODEL,
      changes: [{ from: typedAt, to: typedAt, insert: 'x' }],
    }))
    ;(sessionState.modelSession as any).deltaPort = () => ({
      modelText: () => MODEL,
      epoch: () => 1,
      hasDirty: () => true,
      prepareDelta,
    })
    const publishApplied = vi.fn(() => ({ kind: 'delta', sequence: 1 }))
    sessionState.deltaSync = { publishApplied } as any
    const content = MODEL.replace('intro', 'INTRODUCTION')
    handleUpdate({
      command: 'update',
      content,
      epoch: 2,
      afterSequence: 1,
      revision: 5,
    } as any)
    expect(prepareDelta).toHaveBeenCalledTimes(1)
    expect(t.applyText).toHaveBeenCalledExactlyOnceWith(
      [{ from: 0, to: 5, insert: 'INTRODUCTION' }],
      'host',
    )
    expect(publishApplied).toHaveBeenCalledExactlyOnceWith(content, [
      { from: typedAt + 7, to: typedAt + 7, insert: 'x' },
    ])
    expect(t.setValue).not.toHaveBeenCalled()
    sessionState.deltaSync = null
  })

  it('lets the host text win when pending typing touches the host change', () => {
    const t = owning()
    const reopenTyping = vi.fn()
    ;(sessionState.modelSession as any).reopenTyping = reopenTyping
    ;(sessionState.modelSession as any).deltaPort = () => ({
      modelText: () => MODEL,
      epoch: () => 1,
      hasDirty: () => true,
      prepareDelta: () => ({
        kind: 'changes',
        before: MODEL,
        changes: [{ from: 2, to: 2, insert: 'x' }],
      }),
    })
    const content = MODEL.replace('intro', 'INTRODUCTION')
    handleUpdate({
      command: 'update',
      content,
      epoch: 2,
      afterSequence: 1,
      revision: 5,
    } as any)
    expect(t.applyText).not.toHaveBeenCalled()
    // DR2: the taken typing is given back before today's path flushes it.
    expect(reopenTyping).toHaveBeenCalledExactlyOnceWith(MODEL)
    expect(reopenTyping.mock.invocationCallOrder[0]).toBeLessThan(
      t.setValue.mock.invocationCallOrder[0],
    )
    expect(t.setValue).toHaveBeenCalledExactlyOnceWith(content, true)
  })

  it('gives the typing back when the apply by units falls back after taking it (DR2)', () => {
    const t = owning({ applied: false })
    const reopenTyping = vi.fn()
    ;(sessionState.modelSession as any).reopenTyping = reopenTyping
    ;(sessionState.modelSession as any).deltaPort = () => ({
      modelText: () => MODEL,
      epoch: () => 1,
      hasDirty: () => true,
      prepareDelta: () => ({
        kind: 'changes',
        before: MODEL,
        changes: [
          { from: MODEL.length - 1, to: MODEL.length - 1, insert: 'x' },
        ],
      }),
    })
    handleUpdate({
      command: 'update',
      content: MODEL.replace('intro', 'INTRO'),
      epoch: 2,
      afterSequence: 1,
      revision: 5,
    } as any)
    expect(reopenTyping).toHaveBeenCalledExactlyOnceWith(MODEL)
    expect(t.setValue).toHaveBeenCalledTimes(1)
  })

  it('makes the typing pending again when its delta cannot be posted (DR2)', () => {
    const t = owning()
    const reopenTyping = vi.fn()
    ;(sessionState.modelSession as any).reopenTyping = reopenTyping
    ;(sessionState.modelSession as any).deltaPort = () => ({
      modelText: () => MODEL,
      epoch: () => 1,
      hasDirty: () => true,
      prepareDelta: () => ({
        kind: 'changes',
        before: MODEL,
        changes: [
          { from: MODEL.length - 1, to: MODEL.length - 1, insert: 'x' },
        ],
      }),
    })
    sessionState.deltaSync = {
      publishApplied: vi.fn(() => ({
        kind: 'fallback',
        reason: 'awaiting-rebind',
      })),
    } as any
    const schedule = vi.fn()
    ;(sessionState.editSync as any).schedule = schedule
    const content = MODEL.replace('intro', 'INTRO')
    handleUpdate({
      command: 'update',
      content,
      epoch: 2,
      afterSequence: 1,
      revision: 5,
    } as any)
    expect(t.setValue).not.toHaveBeenCalled()
    expect(reopenTyping).toHaveBeenCalledExactlyOnceWith(content)
    expect(schedule).toHaveBeenCalled()
    sessionState.deltaSync = null
  })

  // DR3 (Q-62): the command's delta went out on the old epoch after the host started a new one; the
  // update answers only the text before it. The change stays and is posted on the new epoch.
  it('keeps the changes an epoch-ending update did not answer and posts them on the new epoch', () => {
    const t = owning()
    const base = MODEL.replace('| 1 | 2 |', '| 1 |')
    const publishApplied = vi.fn(() => ({ kind: 'delta', sequence: 1 }))
    sessionState.deltaSync = {
      takeRefusedBase: () => base,
      publishApplied,
    } as any
    handleUpdate({
      command: 'update',
      content: base,
      epoch: 2,
      afterSequence: 2,
      revision: 4,
    } as any)
    expect(t.setValue).not.toHaveBeenCalled()
    expect(t.applyText).not.toHaveBeenCalled()
    const from = base.indexOf('| 1 |') + 5
    expect(publishApplied).toHaveBeenCalledExactlyOnceWith(base, [
      { from, to: from, insert: ' 2 |' },
    ])
    sessionState.deltaSync = null
  })

  it('applies an outside change beside the unanswered changes', () => {
    const t = owning()
    const base = MODEL.replace('| 1 | 2 |', '| 1 |')
    const publishApplied = vi.fn(() => ({ kind: 'delta', sequence: 1 }))
    sessionState.deltaSync = {
      takeRefusedBase: () => base,
      publishApplied,
    } as any
    const content = base.replace('intro', 'INTRODUCTION')
    handleUpdate({
      command: 'update',
      content,
      epoch: 2,
      afterSequence: 2,
      revision: 5,
    } as any)
    expect(t.applyText).toHaveBeenCalledExactlyOnceWith(
      [{ from: 0, to: 5, insert: 'INTRODUCTION' }],
      'host',
    )
    const from = base.indexOf('| 1 |') + 5 + 7
    expect(publishApplied).toHaveBeenCalledExactlyOnceWith(content, [
      { from, to: from, insert: ' 2 |' },
    ])
    expect(t.setValue).not.toHaveBeenCalled()
    sessionState.deltaSync = null
  })

  it("falls back to today's setValue when the apply falls back", () => {
    const t = owning({ applied: false })
    const content = MODEL.replace('intro', 'INTRO')
    handleUpdate({
      command: 'update',
      content,
      epoch: 2,
      afterSequence: 1,
      revision: 5,
    } as any)
    expect(t.applyText).toHaveBeenCalledTimes(1)
    expect(t.setValue).toHaveBeenCalledExactlyOnceWith(content, true)
  })
})

// Task 643: a Preview-first open builds no edit view, so the edit DOM is empty and `getValue()` is
// not the document. An outside change replaces the text kept in `sessionState.deferredEditView`
// and the visible Preview is re-rendered from it; nothing is written into the edit view.
// Task 733 / 036 (E, fix design 3.5): an update with a newer epoch during a replay goes to the replay
// recovery before the unit path and the whole-document getValue(); a newer host-state is the lost update.
describe('handleUpdate — during an exact replay (036 E)', () => {
  const MODEL = 'one\n\ntwo\n'
  function replaying(outcome: 'none' | 'recovering' | 'fallback') {
    const setValue = vi.fn()
    const getValue = vi.fn(() => MODEL)
    ;(window as any).vditor = { getValue, setValue, clearStack: vi.fn() }
    sessionState.editSync = {
      reseed: vi.fn(),
      reportDocMode: vi.fn(),
      flushHistoryInput: vi.fn(() => false),
    } as any
    const onHostText = vi.fn()
    const applyText = vi.fn(() => ({ kind: 'applied' }))
    const recoverReplay = vi.fn(() => outcome)
    const modelText = vi.fn(() => MODEL)
    sessionState.modelSession = {
      // A replay is active: the model does not own the text, so today's path would read getValue().
      ownsText: () => false,
      isLive: () => true,
      deltaPort: () => ({ modelText, epoch: () => 1 }),
      applyText,
      onHostText,
      recoverReplay,
    } as any
    sessionState.hostRevision = 4
    return {
      setValue,
      getValue,
      onHostText,
      applyText,
      recoverReplay,
      modelText,
    }
  }
  afterEach(() => {
    sessionState.modelSession = null
    sessionState.editSync = null
    sessionState.deltaSync = null
  })

  it('a newer-epoch update goes to the recovery: no getValue(), no setValue, no unit apply, no rebuild', () => {
    const t = replaying('recovering')
    handleUpdate({
      command: 'update',
      content: 'ONE\n\ntwo\n',
      epoch: 2,
      afterSequence: 1,
      replayAfterOp: 1,
      revision: 5,
    } as any)
    expect(t.recoverReplay).toHaveBeenCalledOnce()
    expect(t.recoverReplay.mock.calls[0]).toEqual([
      'ONE\n\ntwo\n',
      2,
      1,
      expect.any(Function),
    ])
    expect(t.getValue).not.toHaveBeenCalled()
    expect(t.modelText).not.toHaveBeenCalled()
    expect(t.setValue).not.toHaveBeenCalled()
    expect(t.applyText).not.toHaveBeenCalled()
    expect(t.onHostText).not.toHaveBeenCalled()
    expect(sessionState.hostRevision).toBe(5)
    expect(sessionState.editSync?.reseed).toHaveBeenCalledOnce()
  })

  it('a recovery that cannot render by units renders the host text whole, with no getValue() compare', () => {
    const t = replaying('fallback')
    handleUpdate({
      command: 'update',
      content: MODEL,
      epoch: 2,
      revision: 5,
    } as any)
    expect(t.getValue).not.toHaveBeenCalled()
    expect(t.setValue).toHaveBeenCalledOnce()
    expect(t.onHostText).toHaveBeenCalledWith(MODEL, 2)
  })

  it('the whole renderer handed to the recovery is the setValue path', () => {
    const t = replaying('recovering')
    handleUpdate({
      command: 'update',
      content: 'x\n',
      epoch: 2,
      revision: 5,
    } as any)
    const whole = (t.recoverReplay.mock.calls[0] as unknown[])[3] as (
      text: string,
    ) => void
    // 036 core C5 (R3.1): the whole render takes the recovery's updated target, not the captured message.
    whole('x late\n')
    expect(t.setValue).toHaveBeenCalledOnce()
    expect(t.onHostText).toHaveBeenCalledWith('x late\n', 2)
  })

  // 036 core C5 (R4.1, stop test `whole-render-table-code-pipe`): the whole render gets the host's content
  // contract (`escapeTableCodePipes`) and the exact bytes as `raw`; raw text as content would drop the
  // last cell of a row with a pipe inside a code span.
  it('whole-render-table-code-pipe: content is escaped like the host, raw stays the exact bytes', async () => {
    const { escapeTableCodePipes } = await import(
      '../../../src/shared/table-code-pipes'
    )
    const t = replaying('recovering')
    handleUpdate({
      command: 'update',
      content: 'x\n',
      epoch: 2,
      revision: 5,
    } as any)
    const whole = (t.recoverReplay.mock.calls[0] as unknown[])[3] as (
      text: string,
    ) => void
    const target = '| a | b |\n| - | - |\n| a | `x|y` |\n'
    expect(escapeTableCodePipes(target)).not.toBe(target)
    whole(target)
    expect(t.setValue).toHaveBeenCalledWith(
      escapeTableCodePipes(target),
      expect.anything(),
    )
    expect(t.onHostText).toHaveBeenCalledWith(target, 2)
  })

  it('no replay active: today path, unchanged', () => {
    const t = replaying('none')
    handleUpdate({
      command: 'update',
      content: MODEL.replace('one', 'ONE'),
      epoch: 2,
      revision: 5,
    } as any)
    expect(t.recoverReplay).toHaveBeenCalledOnce()
    expect(t.getValue).toHaveBeenCalled()
    expect(t.setValue).toHaveBeenCalledOnce()
  })

  // H2 fix design rev2 (D6.1, S3 review): the abandoned replay's pending typing is posted while the
  // delta publisher still allocates the old epoch; only then does it follow the update's epoch.
  it('an update flushes the abandoned typing before the delta publisher follows its epoch', () => {
    const t = replaying('recovering')
    const order: string[] = []
    ;(sessionState.modelSession as any).flushAbandonedInput = (epoch: number) =>
      order.push(`flush:${epoch}`)
    sessionState.deltaSync = {
      onUpdate: (message: { epoch?: number }) =>
        order.push(`delta-update:${message.epoch}`),
      afterUpdate: vi.fn(),
    } as any
    installMessageRouter(window)
    window.dispatchEvent(
      new MessageEvent('message', {
        data: {
          command: 'update',
          type: 'update',
          content: 'host\n',
          epoch: 2,
          revision: 6,
          replayAfterOp: 1,
        },
      }),
    )
    // Earlier tests leave their router listeners on the window, so the handler may run more than once.
    expect(order.slice(0, 2)).toEqual(['flush:2', 'delta-update:2'])
    expect(t.recoverReplay).toHaveBeenCalled()
  })

  // 036 core C5 (R34.3, R35.3): an update during a composition in a replay is queued before any publisher
  // sees it; the release delivers it to the full handler once, and it is never queued again.
  it('ime-update-deferred: deferUpdateForComposition runs first; the released update runs the full handler', () => {
    const t = replaying('recovering')
    const order: string[] = []
    let deliver: ((msg: object) => void) | undefined
    let lastDeferred: object | undefined
    const released = new WeakSet<object>()
    ;(sessionState.modelSession as any).deferUpdateForComposition = (
      msg: object,
      next: (msg: object) => void,
    ) => {
      if (released.has(msg)) return false
      order.push('deferred')
      lastDeferred = msg
      deliver = (m) => {
        released.add(m)
        next(m)
      }
      return true
    }
    ;(sessionState.modelSession as any).flushAbandonedInput = (epoch: number) =>
      order.push(`flush:${epoch}`)
    sessionState.deltaSync = {
      onUpdate: (message: { epoch?: number }) =>
        order.push(`delta-update:${message.epoch}`),
      afterUpdate: vi.fn(),
    } as any
    const message = {
      command: 'update',
      type: 'update',
      content: 'host\n',
      epoch: 2,
      revision: 6,
      replayAfterOp: 1,
    }
    installMessageRouter(window)
    window.dispatchEvent(new MessageEvent('message', { data: message }))
    // Earlier tests leave their router listeners on the window: each one defers, none publishes.
    expect(order.length).toBeGreaterThan(0)
    expect(order.every((entry) => entry === 'deferred')).toBe(true)
    expect(t.recoverReplay).not.toHaveBeenCalled()
    order.length = 0
    deliver?.(lastDeferred as object)
    expect(order).toEqual(['flush:2', 'delta-update:2'])
    expect(t.recoverReplay).toHaveBeenCalledOnce()
  })

  it('a newer-epoch host-state is handled as the lost update and goes to the recovery; an older one is ignored', () => {
    const t = replaying('recovering')
    let tracked = 1
    sessionState.deltaSync = {
      isNewerEpoch: (epoch: number) => epoch > tracked,
      onUpdate: (message: { epoch?: number }) => {
        tracked = message.epoch ?? tracked
      },
      afterUpdate: vi.fn(),
    } as any
    installMessageRouter(window)
    window.dispatchEvent(
      new MessageEvent('message', {
        data: {
          command: 'host-state',
          requestId: 'replay-1-2',
          epoch: 1,
          revision: 6,
          content: 'stale\n',
        },
      }),
    )
    expect(t.recoverReplay).not.toHaveBeenCalled()
    window.dispatchEvent(
      new MessageEvent('message', {
        data: {
          command: 'host-state',
          requestId: 'replay-1-2',
          epoch: 2,
          revision: 6,
          content: 'host\n',
          afterSequence: 3,
          replayAfterOp: 1,
        },
      }),
    )
    // Earlier tests leave their router listeners on the window, so the handler may run more than once.
    expect(t.recoverReplay).toHaveBeenCalled()
    expect(t.recoverReplay.mock.calls[0].slice(0, 3)).toEqual(['host\n', 2, 1])
    expect(t.getValue).not.toHaveBeenCalled()
    expect(t.setValue).not.toHaveBeenCalled()
  })
})

describe('handleUpdate — Preview-only (deferred edit view, task 643)', () => {
  function pending(text = 'OLD') {
    sessionState.deferredEditView = { text, mode: 'ir', history: [] }
    const setValue = vi.fn()
    const reseed = vi.fn()
    const reportDocMode = vi.fn()
    sessionState.editSync = {
      reseed,
      reportDocMode,
      flushHistoryInput: vi.fn(() => false),
    } as any
    ;(window as any).vditor = { getValue: () => '', setValue }
    return { setValue, reseed }
  }

  it('replaces the deferred text, adopts the revision and re-renders Preview, without touching the edit view', () => {
    const { setValue, reseed } = pending()
    handleUpdate({ command: 'update', content: 'NEW', revision: 5 } as any)

    expect(setValue).not.toHaveBeenCalled()
    expect(h.preserveCaretAndScroll).not.toHaveBeenCalled()
    expect(sessionState.deferredEditView?.text).toBe('NEW')
    expect(sessionState.hostRevision).toBe(5)
    expect(reseed).toHaveBeenCalledWith(undefined, 'NEW')
    expect(h.refreshVisiblePreviewAfterHostUpdate).toHaveBeenCalledWith('NEW')
  })

  it('invalidates the Preview reuse when no visible Preview was refreshed', () => {
    pending()
    h.refreshVisiblePreviewAfterHostUpdate.mockReturnValue(false)
    const invalidate = vi.fn()
    ;(window as any).__vmdeInvalidatePreview = invalidate
    handleUpdate({ command: 'update', content: 'NEW', revision: 2 } as any)
    expect(invalidate).toHaveBeenCalledWith('content')
  })

  it('drops the queued checkbox history on an ordinary outside change', () => {
    pending('A')
    sessionState.deferredEditView!.history.push({
      before: 'A0',
      after: 'A',
      renderedAfter: 'A',
    })
    handleUpdate({ command: 'update', content: 'OUTSIDE', revision: 3 } as any)
    expect(sessionState.deferredEditView?.history).toEqual([])
  })

  it('an update that matches the deferred text only adopts the revision', () => {
    const { reseed } = pending('SAME')
    handleUpdate({ command: 'update', content: 'SAME', revision: 9 } as any)
    expect(sessionState.hostRevision).toBe(9)
    expect(reseed).not.toHaveBeenCalled()
    expect(h.refreshVisiblePreviewAfterHostUpdate).not.toHaveBeenCalled()
  })

  it('queues a verified checkbox echo and keeps the earlier history', () => {
    pending('- [ ] one')
    h.isPendingPreviewTaskCheckboxHistoryUpdate.mockReturnValue(true)
    handleUpdate({
      command: 'update',
      content: '- [x] one',
      revision: 4,
      previewTaskCheckboxHistory: {
        requestId: 'click-1',
        before: '- [ ] one',
        after: '- [x] one',
        renderedAfter: '- [x] one',
      },
    } as any)
    expect(h.isPendingPreviewTaskCheckboxHistoryUpdate).toHaveBeenCalledWith(
      'click-1',
      '- [ ] one',
      '- [x] one',
    )
    expect(sessionState.deferredEditView).toEqual({
      text: '- [x] one',
      mode: 'ir',
      history: [
        {
          before: '- [ ] one',
          after: '- [x] one',
          renderedAfter: '- [x] one',
        },
      ],
    })
  })

  it('does not queue a checkbox echo whose click is not pending, or whose "before" is not the held text', () => {
    pending('- [ ] one')
    h.isPendingPreviewTaskCheckboxHistoryUpdate.mockReturnValue(false)
    handleUpdate({
      command: 'update',
      content: '- [x] one',
      revision: 4,
      previewTaskCheckboxHistory: {
        requestId: 'stale',
        before: '- [ ] one',
        after: '- [x] one',
        renderedAfter: '- [x] one',
      },
    } as any)
    expect(sessionState.deferredEditView?.history).toEqual([])
    expect(sessionState.deferredEditView?.text).toBe('- [x] one')

    h.isPendingPreviewTaskCheckboxHistoryUpdate.mockReturnValue(true)
    handleUpdate({
      command: 'update',
      content: '- [x] two',
      revision: 5,
      previewTaskCheckboxHistory: {
        requestId: 'other',
        before: '- [ ] two',
        after: '- [x] two',
        renderedAfter: '- [x] two',
      },
    } as any)
    expect(sessionState.deferredEditView?.history).toEqual([])
  })

  it('an init message is not diverted: it re-initialises as before', () => {
    pending()
    handleUpdate({ command: 'update', type: 'init', content: 'FRESH' } as any)
    expect(h.initVditor).toHaveBeenCalledTimes(1)
  })
})

// Task 643 (review R1, finding 1): an init-only setting change re-initialises the editor from the
// document text. With no edit view built, getValue() is a bare newline: the re-init must use the held text,
// or leaving Preview later builds an empty document that the first key then posts over the file.
describe('config re-init while the edit view is deferred (task 643)', () => {
  function reinit(held: string | null) {
    sessionState.lastInitMsg = {
      content: 'stale init content',
      theme: 'light',
      options: { wikiEnabled: false },
    } as unknown as InitPayload
    sessionState.deferredEditView = held
      ? { text: held, mode: 'ir', history: [] }
      : null
    ;(window as any).vditor = { getValue: () => '\n' }
    h.initOnlyChanged.mockReturnValueOnce(true)
    installMessageRouter(window)
    window.dispatchEvent(
      new MessageEvent('message', {
        data: { command: 'config-changed', options: { wikiEnabled: true } },
      }),
    )
  }

  it('re-initialises from the held document text, not the empty edit DOM', () => {
    reinit('# Held document\n\nbody\n')
    expect(h.initVditor).toHaveBeenCalledTimes(1)
    expect(h.initVditor.mock.calls[0][0].content).toBe(
      '# Held document\n\nbody\n',
    )
  })

  it('still reads the editor value when an edit view exists', () => {
    ;(window as any).vditor = undefined
    sessionState.lastInitMsg = {
      content: 'stale',
      theme: 'light',
      options: { wikiEnabled: false },
    } as unknown as InitPayload
    sessionState.deferredEditView = null
    ;(window as any).vditor = { getValue: () => 'live editor text' }
    h.initOnlyChanged.mockReturnValueOnce(true)
    installMessageRouter(window)
    window.dispatchEvent(
      new MessageEvent('message', {
        data: { command: 'config-changed', options: { wikiEnabled: true } },
      }),
    )
    expect(h.initVditor.mock.calls[0][0].content).toBe('live editor text')
  })
})

// Task 643 (review R2): host editing commands act on the edit view. While it is not built (Preview
// only) or is still streaming in, they are refused whole, so an empty or partial view is never edited
// and no undo entry is left to be posted later.
describe('host editing commands without a complete edit view (task 643)', () => {
  function send(data: unknown) {
    const target = new EventTarget() as unknown as Window
    installMessageRouter(target)
    target.dispatchEvent(
      new MessageEvent('message', { data, origin: 'vscode-webview://test' }),
    )
  }
  const calls = () => [
    h.runFormatTable,
    h.runRewrap,
    h.shiftHeadingLevel,
    h.prepareRewrapDocument,
    h.runRewrapDocument,
    h.runOutlineSectionMove,
    h.prepareOutlineSectionMove,
    h.fixListNumberingAtCaret,
    h.requestBlockTransformOptionsAcquiring,
  ]
  const messages: Array<[string, Record<string, unknown>]> = [
    ['format-table', {}],
    ['rewrap-selection', {}],
    ['shift-heading-level', { direction: 1, section: false }],
    ['prepare-rewrap-document', {}],
    ['rewrap-document', { content: 'wrapped' }],
    [
      'move-outline-section',
      {
        placement: 'after',
        source: { start: 0, level: 1, label: 'A', index: 0, count: 2 },
        target: { start: 2, level: 1, label: 'B', index: 1, count: 2 },
      },
    ],
    ['prepare-outline-section-move', {}],
    ['fix-list-numbering', {}],
    ['request-block-transform-options', {}],
  ]

  function liveEditor() {
    const insertValue = vi.fn()
    h.activeModeElement.mockReturnValue(document.createElement('div'))
    ;(window as any).vditor = {
      insertValue,
      vditor: { currentMode: 'ir' },
      getValue: () => 'doc',
    }
    return insertValue
  }

  it.each(messages)(
    '%s runs when the edit view is complete',
    (command, rest) => {
      liveEditor()
      send({ command, ...rest })
      expect(calls().some((mock) => mock.mock.calls.length > 0)).toBe(true)
    },
  )

  it.each(messages)(
    '%s is refused while the edit view is deferred',
    (command, rest) => {
      liveEditor()
      sessionState.deferredEditView = { text: 'held', mode: 'ir', history: [] }
      send({ command, ...rest })
      expect(calls().every((mock) => mock.mock.calls.length === 0)).toBe(true)
    },
  )

  it.each(messages)(
    '%s is refused while an edit view streams in',
    (command, rest) => {
      liveEditor()
      sessionState.streaming = true
      send({ command, ...rest })
      expect(calls().every((mock) => mock.mock.calls.length === 0)).toBe(true)
    },
  )

  // Task 668: a route (b) message without both labels cannot be checked on the acquired text.
  it.each([
    ['no labels', { start: 0, level: 1 }, { start: 2, level: 1 }],
    [
      'a non-string source label',
      { start: 0, level: 1, label: 7, index: 0, count: 2 },
      { start: 2, level: 1, label: 'B', index: 1, count: 2 },
    ],
    [
      'a source without index and count',
      { start: 0, level: 1, label: 'A' },
      { start: 2, level: 1, label: 'B', index: 1, count: 2 },
    ],
    [
      'a non-integer target count',
      { start: 0, level: 1, label: 'A', index: 0, count: 2 },
      { start: 2, level: 1, label: 'B', index: 1, count: 2.5 },
    ],
    [
      'a missing target label',
      { start: 0, level: 1, label: 'A', index: 0, count: 2 },
      { start: 2, level: 1 },
    ],
  ])('move-outline-section with %s is ignored', (_name, source, target) => {
    liveEditor()
    send({
      command: 'move-outline-section',
      placement: 'after',
      source,
      target,
    })
    expect(h.runOutlineSectionMove).not.toHaveBeenCalled()
  })

  it('move-outline-section hands both labels to the route', () => {
    liveEditor()
    send({
      command: 'move-outline-section',
      placement: 'before',
      source: { start: 4, level: 2, label: 'Source', index: 2, count: 3 },
      target: { start: 0, level: 2, label: 'Target', index: 0, count: 3 },
    })
    expect(h.runOutlineSectionMove).toHaveBeenCalledWith(
      { start: 4, level: 2, label: 'Source', index: 2, count: 3 },
      { start: 0, level: 2, label: 'Target', index: 0, count: 3 },
      'before',
    )
  })

  it('refuses Paste Plain while the edit view is deferred', () => {
    const insertValue = liveEditor()
    sessionState.deferredEditView = { text: 'held', mode: 'ir', history: [] }
    send({ command: 'paste-plain', text: 'pasted' })
    expect(insertValue).not.toHaveBeenCalled()
    sessionState.deferredEditView = null
    send({ command: 'paste-plain', text: 'pasted' })
    expect(insertValue).toHaveBeenCalledTimes(1)
  })
})

// Review R2: while a deferred stream build is in flight (or locked after a failed restore) the edit
// view holds a partial document; a config re-init must not rebuild an editable truncated document.
describe('config re-init while an edit view streams in (task 643)', () => {
  it('re-initialises from the stored document text, not the partial view', () => {
    sessionState.lastInitMsg = {
      content: 'FULL DOCUMENT',
      theme: 'light',
      options: { wikiEnabled: false },
    } as unknown as InitPayload
    sessionState.deferredEditView = null
    sessionState.streaming = true
    sessionState.applyingExtensionUpdate = false
    ;(window as any).vditor = { getValue: () => 'partial' }
    h.initOnlyChanged.mockReturnValueOnce(true)
    installMessageRouter(window)
    window.dispatchEvent(
      new MessageEvent('message', {
        data: { command: 'config-changed', options: { wikiEnabled: true } },
      }),
    )
    expect(h.initVditor).toHaveBeenCalledTimes(1)
    expect(h.initVditor.mock.calls[0][0].content).toBe('FULL DOCUMENT')
  })

  it('keeps the stored text current when an outside change reaches a deferred view', () => {
    sessionState.lastInitMsg = {
      content: 'OLD',
      theme: 'light',
      options: {},
    } as unknown as InitPayload
    sessionState.deferredEditView = { text: 'OLD', mode: 'ir', history: [] }
    ;(window as any).vditor = { getValue: () => '\n' }
    handleUpdate({ command: 'update', content: 'NEWER', revision: 3 } as any)
    expect(sessionState.lastInitMsg?.content).toBe('NEWER')
  })
})

// Task 643: when the edit view is finally built, each checkbox toggle made in Preview is replayed
// through the same owned-history path a live toggle uses, one native Undo step each.
describe('replayDeferredCheckboxHistory (task 643)', () => {
  it('writes the toggled text with history kept, records one native step and reseeds the exact text', () => {
    const slot = {
      undoStack: [[{ id: 'earlier' }]] as unknown[],
      redoStack: [] as unknown[],
    }
    const inner = {
      currentMode: 'ir',
      ir: {},
      undo: {
        ir: slot,
        addToUndoStack: vi.fn(() => {
          slot.undoStack.push([{ id: String(slot.undoStack.length) }])
        }),
      },
    }
    const before = '- [ ] one'
    const after = '- [x] one'
    let rendered = before
    const setValue = vi.fn((_content: string, clearStack: boolean) => {
      expect(clearStack).toBe(false)
      rendered = after
    })
    const reseed = vi.fn()
    sessionState.editSync = { reseed, reportDocMode: vi.fn() } as any
    ;(window as any).vditor = {
      vditor: inner,
      getValue: () => rendered,
      setValue,
      clearStack: vi.fn(),
    }

    replayDeferredCheckboxHistory({ before, after, renderedAfter: after })

    expect(setValue).toHaveBeenCalledExactlyOnceWith(after, false)
    expect(slot.undoStack.length).toBeGreaterThan(1)
    expect(reseed).toHaveBeenCalledWith(undefined, after)
    const nativeState = slot.undoStack.pop()
    slot.redoStack.push(nativeState)
    expect(takeRewrapDocumentHistorySync(inner as any, before)).toBe(before)
  })
})

describe('handleGetCursorOffset', () => {
  it('always replies, even with no live editor (line -1, so the host round-trip never hangs)', () => {
    const { post } = boot()
    installMessageRouter(window)
    window.dispatchEvent(
      new MessageEvent('message', {
        data: { command: 'get-cursor-offset', requestId: 'r1' },
      }),
    )
    expect(post).toHaveBeenCalledWith({
      command: 'cursor-offset',
      requestId: 'r1',
      line: -1,
      lineText: '',
    })
  })
})

// Task 408 — handleConfigChanged currently hand-computes 8 `xxxChanged` booleans by comparing
// sessionState.lastInitMsg.options against msg.options field-by-field, then calls rethemeDiagrams
// with them OR'd against contentThemeChanged. This PINS that exact dispatch behavior BEFORE the
// rewrite (replacing the hand-written comparisons with diagramConfigDelta + rethemeFlagsFor) so
// the refactor is provably behavior-preserving — every case here must still pass unchanged after.
describe('handleConfigChanged — rethemeDiagrams dispatch (task 408 pin)', () => {
  function initWith(options: Record<string, unknown>) {
    sessionState.lastInitMsg = {
      content: '',
      theme: 'light',
      options,
    } as unknown as InitPayload
    ;(window as any).vditor = {}
  }
  function dispatchConfigChanged(options: Record<string, unknown>) {
    installMessageRouter(window)
    window.dispatchEvent(
      new MessageEvent('message', {
        data: { command: 'config-changed', options },
      }),
    )
  }

  // Task 650 Decision 2: a `vmde.outline.defaultOpen` change drops the remembered open value from
  // the re-init options so the setting decides again; any other init-only change keeps it.
  it('drops the remembered outlineOpen when showOutlineByDefault changes (task 650)', () => {
    initWith({ showOutlineByDefault: false, outlineOpen: true })
    ;(window as any).vditor = { getValue: () => 'doc' }
    h.initOnlyChanged.mockReturnValueOnce(true)
    dispatchConfigChanged({ showOutlineByDefault: true })

    expect(h.initVditor).toHaveBeenCalledTimes(1)
    const opts = h.initVditor.mock.calls[0][0].options
    expect(opts.showOutlineByDefault).toBe(true)
    expect('outlineOpen' in opts).toBe(false)
  })

  it('keeps the remembered outlineOpen on an unrelated init-only change (task 650)', () => {
    initWith({ showOutlineByDefault: false, outlineOpen: true })
    ;(window as any).vditor = { getValue: () => 'doc' }
    h.initOnlyChanged.mockReturnValueOnce(true)
    dispatchConfigChanged({ showOutlineByDefault: false, wikiEnabled: true })

    expect(h.initVditor).toHaveBeenCalledTimes(1)
    expect(h.initVditor.mock.calls[0][0].options.outlineOpen).toBe(true)
  })

  it('applies the resource-scoped task-checkbox option live without remounting Vditor', () => {
    initWith({ interactivePreviewCheckboxes: true })
    dispatchConfigChanged({ interactivePreviewCheckboxes: false })

    expect(h.setPreviewTaskCheckboxesEnabled).toHaveBeenCalledWith(false)
    expect(h.initVditor).not.toHaveBeenCalled()
  })

  it('applies preview reflow live without remounting Vditor', () => {
    initWith({ reflowLineBreaks: false })
    dispatchConfigChanged({ reflowLineBreaks: true })

    expect(h.applyPreviewReflowSetting).toHaveBeenCalledWith(true)
    expect(h.initVditor).not.toHaveBeenCalled()
  })

  it('applies the wrap-hint last-piece setting live, before any re-init (task 640)', () => {
    initWith({ wrapHintsMinLastPiece: 3 })
    dispatchConfigChanged({ wrapHintsMinLastPiece: 0 })

    expect(h.applyWrapHintsSetting).toHaveBeenCalledWith(0)
    expect(h.initVditor).not.toHaveBeenCalled()
  })

  it('a lone d2Layout change flips ONLY d2', () => {
    initWith({ contentTheme: 'auto', d2Layout: 'dagre' })
    dispatchConfigChanged({ contentTheme: 'auto', d2Layout: 'elk' })
    expect(h.rethemeDiagrams).toHaveBeenCalledWith(
      expect.objectContaining({
        code: false,
        mermaid: false,
        echarts: false,
        smiles: false,
        flowchart: false,
        vega: false,
        monoGroup: false,
        geo: false,
        d2: true,
      }),
    )
  })

  it('a lone mermaidLayout change flips ONLY mermaid', () => {
    initWith({ contentTheme: 'auto', mermaidLayout: 'dagre' })
    dispatchConfigChanged({ contentTheme: 'auto', mermaidLayout: 'elk' })
    expect(h.rethemeDiagrams).toHaveBeenCalledWith(
      expect.objectContaining({
        code: false,
        mermaid: true,
        echarts: false,
        smiles: false,
        flowchart: false,
        vega: false,
        monoGroup: false,
        geo: false,
        d2: false,
      }),
    )
  })

  it('a lone geoBasemap change flips ONLY geo', () => {
    initWith({ contentTheme: 'auto', geoBasemap: 'auto' })
    dispatchConfigChanged({ contentTheme: 'auto', geoBasemap: 'none' })
    expect(h.rethemeDiagrams).toHaveBeenCalledWith(
      expect.objectContaining({
        code: false,
        mermaid: false,
        echarts: false,
        smiles: false,
        flowchart: false,
        vega: false,
        monoGroup: false,
        geo: true,
        d2: false,
      }),
    )
  })

  it('a contentTheme change flips EVERY diagram flag (global) but not code alone', () => {
    initWith({ contentTheme: 'auto' })
    dispatchConfigChanged({ contentTheme: 'github-dark' })
    expect(h.rethemeDiagrams).toHaveBeenCalledWith(
      expect.objectContaining({
        code: true,
        mermaid: true,
        echarts: true,
        smiles: true,
        flowchart: true,
        vega: true,
        monoGroup: true,
        geo: true,
        d2: true,
      }),
    )
  })

  it('a lone codeTheme change flips ONLY code, no diagram flag', () => {
    initWith({ contentTheme: 'auto', codeTheme: 'github' })
    dispatchConfigChanged({ contentTheme: 'auto', codeTheme: 'monokai' })
    expect(h.rethemeDiagrams).toHaveBeenCalledWith(
      expect.objectContaining({
        code: true,
        mermaid: false,
        echarts: false,
        smiles: false,
        flowchart: false,
        vega: false,
        monoGroup: false,
        geo: false,
        d2: false,
      }),
    )
  })

  it('no change at all flips nothing', () => {
    initWith({ contentTheme: 'auto', d2Layout: 'dagre' })
    dispatchConfigChanged({ contentTheme: 'auto', d2Layout: 'dagre' })
    expect(h.rethemeDiagrams).toHaveBeenCalledWith(
      expect.objectContaining({
        code: false,
        mermaid: false,
        echarts: false,
        smiles: false,
        flowchart: false,
        vega: false,
        monoGroup: false,
        geo: false,
        d2: false,
      }),
    )
  })

  it('a workbench mode change flips every diagram even when contentTheme stays auto', () => {
    initWith({ contentTheme: 'auto' })
    installMessageRouter(window)
    window.dispatchEvent(
      new MessageEvent('message', {
        data: {
          command: 'config-changed',
          options: { contentTheme: 'auto' },
          theme: 'dark',
        },
      }),
    )
    expect(sessionState.lastInitMsg?.theme).toBe('dark')
    expect(h.rethemeDiagrams).toHaveBeenCalledWith(
      expect.objectContaining({
        theme: 'dark',
        code: true,
        mermaid: true,
        echarts: true,
        smiles: true,
        flowchart: true,
        vega: true,
        monoGroup: true,
        geo: true,
        d2: true,
      }),
    )
  })

  it("forwards the merged options to setRenderCacheConfig (feeds hashOf's per-engine fragment)", () => {
    initWith({ contentTheme: 'auto', d2Layout: 'dagre' })
    dispatchConfigChanged({ contentTheme: 'auto', d2Layout: 'elk' })
    expect(h.setRenderCacheConfig).toHaveBeenCalledWith(
      expect.objectContaining({
        options: expect.objectContaining({
          contentTheme: 'auto',
          d2Layout: 'elk',
        }),
      }),
    )
  })
})

describe('handleDiffInfo', () => {
  it('stashes the changes and renders gutter markers when an editor is live', () => {
    ;(window as any).vditor = {}
    installMessageRouter(window)
    window.dispatchEvent(
      new MessageEvent('message', {
        data: { command: 'diff-info', changes: [{ line: 3 }] },
      }),
    )
    expect(h.renderDiffMarkers).toHaveBeenCalledWith((window as any).vditor, [
      { line: 3 },
    ])
  })
})

// Task 436 (prerequisite finding) — a VS Code colour-theme flip arrives as `set-theme` and NOTHING
// ELSE: the host's onDidChangeActiveColorTheme posts only that command (editor-session.ts). But the
// render cache's `themeKey` is `mode|contentTheme|fontSize` (renderCacheThemeKey), so a flip that
// moves the MODE has to reach setRenderCacheConfig or the key goes stale — every render PUT after
// the flip is filed under the pre-flip mode, and a later lookup in that mode serves the wrong
// colours. config-changed already does this; set-theme did not, which is why 436's cache-first
// lookup could not be built on top of it.
describe('handleSetTheme — the cache key follows a workbench flip (task 436)', () => {
  beforeEach(() => {
    sessionState.lastInitMsg = {
      content: '',
      theme: 'light',
      options: { contentTheme: 'auto' },
    } as unknown as InitPayload
    ;(window as any).vditor = {}
  })

  it('updates the render-cache themeKey + mode BEFORE re-theming', () => {
    // A FRESH target, not the shared jsdom `window`: installMessageRouter adds a listener per call
    // and nothing removes them, so on `window` every earlier test's listener would also fire and
    // inflate the ordering log. Same reasoning as the origin-check block above.
    const target = new EventTarget() as unknown as Window
    installMessageRouter(target)
    const order: string[] = []
    h.setRenderCacheConfig.mockImplementation(() => {
      order.push('cache')
    })
    h.rethemeDiagrams.mockImplementation(() => {
      order.push('retheme')
    })
    target.dispatchEvent(
      new MessageEvent('message', {
        data: { command: 'set-theme', theme: 'dark' },
      }),
    )
    expect(h.setRenderCacheConfig).toHaveBeenCalledWith(
      expect.objectContaining({ mode: 'dark' }),
    )
    // The key itself is renderCacheThemeKey's job (mocked here); what this pins is that the flip's
    // new mode is what gets handed to it.
    expect(h.renderCacheThemeKey).toHaveBeenCalledWith(
      expect.objectContaining({ theme: 'dark' }),
    )
    // Ordering is the whole point: a re-theme that hashes under the OLD key would "hit" on the
    // pre-flip render and paint the colours the flip was supposed to change.
    expect(order).toEqual(['cache', 'retheme'])
  })

  it('keys and configures the cache with the non-binary high-contrast kind', () => {
    const target = new EventTarget() as unknown as Window
    installMessageRouter(target)
    target.dispatchEvent(
      new MessageEvent('message', {
        data: {
          command: 'set-theme',
          theme: 'dark',
          themeKind: 'high-contrast',
        },
      }),
    )
    expect(h.setD2Config).toHaveBeenCalledWith(
      expect.objectContaining({ mode: 'dark', themeKind: 'high-contrast' }),
    )
    expect(h.renderCacheThemeKey).toHaveBeenCalledWith(
      expect.objectContaining({ themeKind: 'high-contrast' }),
    )
  })
})

// Task 468 debugging — real-VS-Code evidence showed a cross-doc `file.md#frag` open resolving
// everything correctly host-side (index, panel, `postMessage` awaited) while the freshly-opened
// webview never scrolled: `scroll-to-heading` can arrive before Vditor has finished rendering the
// target document's headings into the DOM. `scrollToHeadingIndex` (real, from ./outline — not
// mocked here) silently returns `false` in that case; these pin the retry that now covers it.
describe('handleScrollToHeading — retry for a freshly-opened panel (task 468)', () => {
  beforeEach(() => {
    // jsdom doesn't implement scrollIntoView — outline.ts's scrollToHeadingIndex calls it
    // unconditionally (same workaround as same-doc-anchor.test.ts).
    Element.prototype.scrollIntoView = vi.fn()
    ;(window as any).vditor = undefined
    h.activeModeElement.mockReturnValue(null)
  })

  afterEach(() => {
    document.body.innerHTML = ''
    vi.useRealTimers()
  })

  it('retries until window.vditor exists and the heading has rendered, then scrolls', () => {
    vi.useFakeTimers()
    const target = new EventTarget() as unknown as Window
    installMessageRouter(target)
    target.dispatchEvent(
      new MessageEvent('message', {
        data: { command: 'scroll-to-heading', index: 0 },
      }),
    )
    // First attempt: no window.vditor yet — nothing to scroll, nothing thrown.
    expect(Element.prototype.scrollIntoView).not.toHaveBeenCalled()

    // Simulate Vditor finishing construction + DOM render partway through the retry window —
    // the exact "fresh panel catches up" case the real bug hit.
    const root = document.createElement('div')
    root.innerHTML = '<h1>Target</h1>'
    document.body.appendChild(root)
    ;(window as any).vditor = {}
    h.activeModeElement.mockReturnValue(root)

    vi.advanceTimersByTime(2000)
    expect(Element.prototype.scrollIntoView).toHaveBeenCalledTimes(1)
  })

  it('gives up after the 2s budget if the panel never finishes rendering (no crash, no infinite retry)', () => {
    vi.useFakeTimers()
    const target = new EventTarget() as unknown as Window
    installMessageRouter(target)
    target.dispatchEvent(
      new MessageEvent('message', {
        data: { command: 'scroll-to-heading', index: 0 },
      }),
    )
    vi.advanceTimersByTime(10_000) // well past the 2s retry budget
    expect(Element.prototype.scrollIntoView).not.toHaveBeenCalled()
    // Nothing left scheduled — advancing further wouldn't do anything either. Asserted by
    // absence of an error: a runaway setTimeout chain would otherwise still be firing here.
  })

  it("doesn't retry at all when the heading is already there (the common outline-click case)", () => {
    vi.useFakeTimers()
    const root = document.createElement('div')
    root.innerHTML = '<h1>Target</h1>'
    document.body.appendChild(root)
    ;(window as any).vditor = {}
    h.activeModeElement.mockReturnValue(root)
    const target = new EventTarget() as unknown as Window
    installMessageRouter(target)
    target.dispatchEvent(
      new MessageEvent('message', {
        data: { command: 'scroll-to-heading', index: 0 },
      }),
    )
    // Succeeds synchronously on attempt #1 — no timer needed at all.
    expect(Element.prototype.scrollIntoView).toHaveBeenCalledTimes(1)
    vi.advanceTimersByTime(2000)
    expect(Element.prototype.scrollIntoView).toHaveBeenCalledTimes(1) // no extra retries
  })
})

describe('handleRevealLine — source line to the visible surface (tasks 52, 730)', () => {
  function postRevealLine(data: Record<string, unknown>) {
    installMessageRouter(window)
    window.dispatchEvent(
      new MessageEvent('message', {
        data: { command: 'reveal-line', ...data },
      }),
    )
  }

  beforeEach(() => {
    h.revealLineOnSurface.mockClear()
    h.revealLineOnSurface.mockReturnValue(true)
    ;(window as any).vditor = {
      getValue: () => 'first\n\ntarget block',
      vditor: { currentMode: 'ir' },
    }
  })

  it('hands the line and its text to the surface reveal and completes once it lands', () => {
    const complete = vi.fn()
    h.beginE2EActivity.mockReturnValueOnce(complete)
    postRevealLine({ line: 3, lineText: 'target block' })
    expect(h.revealLineOnSurface).toHaveBeenCalledWith((window as any).vditor, {
      line: 3,
      lineText: 'target block',
    })
    expect(h.beginE2EActivity).toHaveBeenCalledWith('reveal-line')
    expect(complete).toHaveBeenCalledTimes(1)
  })

  it('passes a range end line and its text', () => {
    postRevealLine({
      line: 3,
      lineText: 'target block',
      endLine: 5,
      endLineText: 'end block',
    })
    expect(h.revealLineOnSurface).toHaveBeenCalledWith((window as any).vditor, {
      line: 3,
      lineText: 'target block',
      endLine: 5,
      endLineText: 'end block',
    })
  })

  it('ignores an end line that is not a number', () => {
    postRevealLine({ line: 3, lineText: 'target block', endLine: '5' })
    expect(h.revealLineOnSurface).toHaveBeenCalledWith((window as any).vditor, {
      line: 3,
      lineText: 'target block',
    })
  })

  it('retries while the surface cannot place the line, then gives up and completes', () => {
    vi.useFakeTimers()
    const complete = vi.fn()
    h.beginE2EActivity.mockReturnValueOnce(complete)
    h.revealLineOnSurface.mockReturnValue(false)
    postRevealLine({ line: 3, lineText: 'target block' })
    vi.advanceTimersByTime(10_000)
    expect(h.revealLineOnSurface.mock.calls.length).toBeGreaterThan(2)
    expect(h.markE2EError).toHaveBeenCalledWith('reveal-line', 'gave-up')
    expect(complete).toHaveBeenCalledTimes(1)
    vi.useRealTimers()
  })
})

// Task 505 — the `vmde.format.*` VS Code commands arrive here as `trigger-toolbar-hotkey`. No
// dedupe any more: every promoted key is `hotkey: ''`'d in toolbar.ts (Vditor's own handler never
// sees it), and undo/redo reach this handler from VS Code's Undo/Redo keys (Task 580 CP2-3) — see
// src/shared/editor-shortcuts.ts and this handler's own comment for why nothing competes for a name.
// Real-webview verification (incl. the Ctrl+B/I/U native-execCommand guard) lives in
// test/vscode-e2e/format-hotkeys.spec.ts; this pins the routing logic at the unit layer.
describe('handleTriggerToolbarHotkey (trigger-toolbar-hotkey)', () => {
  function dispatchAtBlocklessCaret(
    name: string,
    mode = 'ir',
    insideHeading = false,
  ) {
    const root = document.createElement('pre')
    root.className = 'vditor-reset'
    root.innerHTML = '<h1 data-block="0">Probe</h1>'
    document.body.append(root)
    h.activeModeElement.mockReturnValue(root)
    const range = document.createRange()
    range.setStart(
      insideHeading ? root.querySelector('h1')!.firstChild! : root,
      0,
    )
    range.collapse(true)
    getSelection()?.removeAllRanges()
    getSelection()?.addRange(range)
    const button = document.createElement('button')
    const click = vi.fn()
    button.addEventListener('click', click)
    ;(window as any).vditor = {
      vditor: {
        currentMode: mode,
        ir: { element: root },
        wysiwyg: { element: root },
        toolbar: { elements: { [name]: { children: [button] } } },
      },
    }
    const target = new EventTarget() as unknown as Window
    installMessageRouter(target)
    target.dispatchEvent(
      new MessageEvent('message', {
        data: { command: 'trigger-toolbar-hotkey', name },
      }),
    )
    return click
  }

  it.each([
    'bold',
    'italic',
    'strike',
    'inline-code',
    'list',
    'ordered-list',
    'check',
  ])('refuses %s at a blockless IR root caret', (name) => {
    expect(dispatchAtBlocklessCaret(name)).not.toHaveBeenCalled()
  })

  it.each(['bold', 'list'])(
    'still dispatches %s from heading content',
    (name) => {
      expect(dispatchAtBlocklessCaret(name, 'ir', true)).toHaveBeenCalledTimes(
        1,
      )
    },
  )

  it.each(['bold', 'list'])(
    'still dispatches %s at a WYSIWYG root caret',
    (name) => {
      expect(dispatchAtBlocklessCaret(name, 'wysiwyg')).toHaveBeenCalledTimes(1)
    },
  )

  // Task 580 policy 7 — the router keeps Task 600's order: the chord's selection is restored
  // first, so the refusal judges the selection the user had, not the bridge's collapsed caret.
  it('restores the originating chord selection before the Task 600 refusal', () => {
    const root = document.createElement('pre')
    root.innerHTML = '<h1 data-block="0">Probe</h1>'
    document.body.append(root)
    h.activeModeElement.mockReturnValue(root)
    const button = document.createElement('button')
    const click = vi.fn()
    button.addEventListener('click', click)
    ;(window as any).vditor = {
      vditor: {
        currentMode: 'ir',
        ir: { element: root },
        toolbar: { elements: { bold: { children: [button] } } },
      },
    }
    const heading = root.querySelector('h1')!.firstChild!
    getSelection()!.setBaseAndExtent(heading, 5, heading, 0)
    const keydownListeners: ((event: unknown) => void)[] = []
    const guardWindow = {
      navigator: { platform: 'Linux x86_64' },
      document,
      getSelection: () => document.getSelection(),
      get vditor() {
        return (window as any).vditor
      },
      addEventListener: (type: string, fn: (event: unknown) => void) => {
        if (type === 'keydown') keydownListeners.push(fn)
      },
      removeEventListener: () => undefined,
    }
    const disposeGuard = setupFormatHotkeyGuard(
      guardWindow as unknown as Window & typeof globalThis,
    )
    for (const listener of keydownListeners)
      listener({
        key: 'b',
        keyCode: 66,
        ctrlKey: true,
        metaKey: false,
        altKey: false,
        shiftKey: false,
        isTrusted: true,
        isComposing: false,
        target: root,
        preventDefault: () => undefined,
      })
    getSelection()!.collapse(root, 0)

    const target = new EventTarget() as unknown as Window
    installMessageRouter(target)
    target.dispatchEvent(
      new MessageEvent('message', {
        data: { command: 'trigger-toolbar-hotkey', name: 'bold' },
      }),
    )

    expect(click).toHaveBeenCalledTimes(1)
    expect(getSelection()!.toString()).toBe('Probe')
    expect(getSelection()!.anchorOffset).toBe(5)
    disposeGuard()
    root.remove()
  })

  // A real editor with a caret in plain text: the gate resolves the live range against the
  // mode's editor, so a mock with no mode, editor or selection now means "blocked" (no click).
  function mockToolbarButton() {
    const root = document.createElement('pre')
    root.className = 'vditor-reset'
    root.innerHTML = '<p data-block="0">plain text</p>'
    document.body.append(root)
    mockedEditors.push(root)
    h.activeModeElement.mockReturnValue(root)
    const caret = document.createRange()
    caret.setStart(root.querySelector('p')!.firstChild!, 2)
    caret.collapse(true)
    getSelection()?.removeAllRanges()
    getSelection()?.addRange(caret)
    const button = document.createElement('button')
    const click = vi.fn()
    button.addEventListener('click', click)
    ;(window as any).vditor = {
      vditor: {
        currentMode: 'ir',
        ir: { element: root },
        toolbar: { elements: { bold: { children: [button] } } },
        undo: { undo: vi.fn(), redo: vi.fn() },
      },
    }
    return { button, click }
  }
  const mockedEditors: HTMLElement[] = []
  afterEach(() => {
    for (const editor of mockedEditors.splice(0)) editor.remove()
  })

  it('dispatches a click on the toolbar item button for a plain formatting name', () => {
    const { click } = mockToolbarButton()
    const target = new EventTarget() as unknown as Window
    installMessageRouter(target)
    target.dispatchEvent(
      new MessageEvent('message', {
        data: { command: 'trigger-toolbar-hotkey', name: 'bold' },
      }),
    )
    expect(click).toHaveBeenCalledTimes(1)
  })

  it('routes undo/redo through the undo engine directly, not a toolbar button click', () => {
    const { button, click } = mockToolbarButton()
    const target = new EventTarget() as unknown as Window
    installMessageRouter(target)
    target.dispatchEvent(
      new MessageEvent('message', {
        data: { command: 'trigger-toolbar-hotkey', name: 'undo' },
      }),
    )
    const inner = (window as any).vditor.vditor
    expect(inner.undo.undo).toHaveBeenCalledWith(inner)
    expect(click).not.toHaveBeenCalled()
    void button
  })

  // Task 603 item 2 (Amendment 3): with a Find, Replace or link-popover text field focused, VS
  // Code's Undo/Redo keys still arrive here as `vmde.format.undo/redo`. They must edit that
  // field's own text through its VMDE-kept history, never the document and never
  // `document.execCommand` (which pops Chromium's one frame-wide undo stack and unapplied editor
  // steps). A field with nothing to undo still ends the branch, so it never falls through to the
  // document.
  describe.each([
    ['Find', 'input', 'text'],
    ['Replace', 'input', 'text'],
    ['link popover', 'input', 'url'],
    ['multi-line field', 'textarea', ''],
  ])('with the %s field focused', (_label, tag, type) => {
    let field: HTMLInputElement | HTMLTextAreaElement
    let execCommand: ReturnType<typeof vi.fn>
    const original = (document as any).execCommand
    function sendNamed(name: string) {
      const target = new EventTarget() as unknown as Window
      installMessageRouter(target)
      target.dispatchEvent(
        new MessageEvent('message', {
          data: { command: 'trigger-toolbar-hotkey', name },
        }),
      )
    }
    beforeEach(() => {
      field = document.createElement(tag) as HTMLInputElement
      if (type) (field as HTMLInputElement).type = type
      document.body.append(field)
      execCommand = vi.fn(() => true)
      ;(document as any).execCommand = execCommand
    })
    afterEach(() => {
      field.remove()
      ;(document as any).execCommand = original
    })

    it.each(['undo', 'redo'] as const)(
      '%s runs the field history, not execCommand or the undo engine',
      (name) => {
        const { click } = mockToolbarButton()
        field.focus()
        expect(document.activeElement).toBe(field)
        sendNamed(name)
        expect(h.applyTextFieldHistory).toHaveBeenCalledExactlyOnceWith(
          field,
          name,
        )
        expect(execCommand).not.toHaveBeenCalled()
        const inner = (window as any).vditor.vditor
        expect(inner.undo.undo).not.toHaveBeenCalled()
        expect(inner.undo.redo).not.toHaveBeenCalled()
        expect(click).not.toHaveBeenCalled()
      },
    )

    it('does not fall through to the document when the field has no history', () => {
      mockToolbarButton()
      h.applyTextFieldHistory.mockReturnValueOnce(false)
      field.focus()
      sendNamed('undo')
      expect(h.applyTextFieldHistory).toHaveBeenCalledExactlyOnceWith(
        field,
        'undo',
      )
      expect(execCommand).not.toHaveBeenCalled()
      expect((window as any).vditor.vditor.undo.undo).not.toHaveBeenCalled()
    })
  })

  it.each(['undo', 'redo'] as const)(
    'runs the undo engine exactly once and no field history or native history when the editor is focused (%s)',
    (name) => {
      const { click } = mockToolbarButton()
      const execCommand = vi.fn(() => true)
      const original = (document as any).execCommand
      ;(document as any).execCommand = execCommand
      const input = document.createElement('input')
      document.body.append(input)
      // A text field exists but is not the active element.
      ;(document.activeElement as HTMLElement | null)?.blur()
      const target = new EventTarget() as unknown as Window
      installMessageRouter(target)
      target.dispatchEvent(
        new MessageEvent('message', {
          data: { command: 'trigger-toolbar-hotkey', name },
        }),
      )
      const inner = (window as any).vditor.vditor
      expect(inner.undo[name]).toHaveBeenCalledExactlyOnceWith(inner)
      expect(execCommand).not.toHaveBeenCalled()
      expect(h.applyTextFieldHistory).not.toHaveBeenCalled()
      expect(click).not.toHaveBeenCalled()
      input.remove()
      ;(document as any).execCommand = original
    },
  )

  // Task 733 / 036 D-18: the IR-owned keydown calls the extracted `runHistoryMove`; it must make the
  // same single move as the command route (parity with the route tests above).
  it.each(['undo', 'redo'] as const)(
    'runHistoryMove(%s) runs the undo engine exactly once, as the route does',
    (name) => {
      const { click } = mockToolbarButton()
      ;(document.activeElement as HTMLElement | null)?.blur()
      runHistoryMove(name)
      const inner = (window as any).vditor.vditor
      expect(inner.undo[name]).toHaveBeenCalledExactlyOnceWith(inner)
      expect(h.applyTextFieldHistory).not.toHaveBeenCalled()
      expect(click).not.toHaveBeenCalled()
    },
  )

  it('runHistoryMove runs a focused field history instead of the document', () => {
    mockToolbarButton()
    const field = document.createElement('input')
    document.body.append(field)
    field.focus()
    runHistoryMove('undo')
    expect(h.applyTextFieldHistory).toHaveBeenCalledExactlyOnceWith(
      field,
      'undo',
    )
    expect((window as any).vditor.vditor.undo.undo).not.toHaveBeenCalled()
    field.remove()
  })

  // Task 597 S4: an undo checkpoint's caret request stays live for up to 5 s. A Command Palette
  // Undo reaches this handler with no webview key or pointer to drop it, so the request re-asserted
  // the older caret over the one the Undo restored (measured in real VS Code: the next key landed
  // two characters after the restored caret).
  it.each(['undo', 'redo'] as const)(
    'drops a live caret request before %s runs the undo engine',
    async (name) => {
      const caret = await import('../editing/caret')
      mockToolbarButton()
      const inner = (window as any).vditor.vditor
      let liveDuringEngine: unknown = 'not called'
      inner.undo[name] = vi.fn(() => {
        liveDuringEngine = caret.liveCaretIntentForTests()
      })
      caret.requestCaret({ textOffset: 3 })
      expect(caret.liveCaretIntentForTests()).not.toBeNull()
      const target = new EventTarget() as unknown as Window
      installMessageRouter(target)
      target.dispatchEvent(
        new MessageEvent('message', {
          data: { command: 'trigger-toolbar-hotkey', name },
        }),
      )
      expect(liveDuringEngine).toBeNull()
      caret.resetCaretAuthorityForTests()
    },
  )

  it.each([
    'bold',
    'italic',
    'strike',
    'headings',
    'list',
    'ordered-list',
    'check',
    'outdent',
    'indent',
    'quote',
    'code',
    'inline-code',
    'undo',
    'redo',
  ])('accepts the vmde.format.* toolbar name %s', (name) => {
    ;(window as any).vditor = undefined
    const target = new EventTarget() as unknown as Window
    installMessageRouter(target)
    target.dispatchEvent(
      new MessageEvent('message', {
        data: { command: 'trigger-toolbar-hotkey', name },
      }),
    )
    expect(h.logToHost).not.toHaveBeenCalledWith(
      '[main] invalid trigger-toolbar-hotkey name — dropped',
    )
  })

  it.each(['preview', 'upload', 'edit-mode', 'toString', '__proto__', ''])(
    'drops the non-format toolbar name %j without clicking it',
    (name) => {
      const button = document.createElement('button')
      const click = vi.fn()
      button.addEventListener('click', click)
      ;(window as any).vditor = {
        vditor: { toolbar: { elements: { [name]: { children: [button] } } } },
      }
      const target = new EventTarget() as unknown as Window
      installMessageRouter(target)
      target.dispatchEvent(
        new MessageEvent('message', {
          data: { command: 'trigger-toolbar-hotkey', name },
        }),
      )
      expect(click).not.toHaveBeenCalled()
      expect(h.logToHost).toHaveBeenCalledWith(
        '[main] invalid trigger-toolbar-hotkey name — dropped',
      )
    },
  )

  it('is a no-op when window.vditor is not ready yet', () => {
    ;(window as any).vditor = undefined
    const target = new EventTarget() as unknown as Window
    installMessageRouter(target)
    expect(() =>
      target.dispatchEvent(
        new MessageEvent('message', {
          data: { command: 'trigger-toolbar-hotkey', name: 'bold' },
        }),
      ),
    ).not.toThrow()
  })

  // Task 596 Part 2 — the live-selection gate. Vditor's click reads the button's own
  // `vditor-menu--disabled` / `vditor-menu--current` classes, which lag the selection (200 ms
  // debounce, never run for programmatic selections). The router recomputes the two classes from
  // the live range on the one button it clicks; the listener below stands in for Vditor's handler
  // and records the classes it would have read, at click time.
  interface GateRun {
    click: ReturnType<typeof vi.fn>
    button: HTMLButtonElement
    classesAtClick: string[][]
  }
  function dispatchGated(
    name: string,
    options: {
      mode?: 'ir' | 'wysiwyg' | 'sv'
      html: string
      select: (root: HTMLElement) => [Node, number]
      staleClasses?: string[]
      editorAttrs?: Record<string, string>
      fullPreview?: boolean
    },
  ): GateRun {
    const root = document.createElement('pre')
    root.className = 'vditor-reset'
    root.innerHTML = options.html
    for (const [key, value] of Object.entries(options.editorAttrs ?? {}))
      root.setAttribute(key, value)
    document.body.append(root)
    h.activeModeElement.mockReturnValue(root)
    const [node, offset] = options.select(root)
    const range = document.createRange()
    range.setStart(node, offset)
    range.collapse(true)
    getSelection()?.removeAllRanges()
    getSelection()?.addRange(range)
    const button = document.createElement('button')
    button.classList.add(...(options.staleClasses ?? []))
    const classesAtClick: string[][] = []
    const click = vi.fn(() => classesAtClick.push([...button.classList]))
    button.addEventListener('click', click)
    const mode = options.mode ?? 'ir'
    const previewButton = document.createElement('button')
    if (options.fullPreview) previewButton.classList.add('vditor-menu--current')
    ;(window as any).vditor = {
      vditor: {
        currentMode: mode,
        [mode]: { element: root },
        toolbar: {
          elements: {
            [name]: { children: [button] },
            preview: { children: [previewButton] },
          },
        },
      },
    }
    const target = new EventTarget() as unknown as Window
    installMessageRouter(target)
    target.dispatchEvent(
      new MessageEvent('message', {
        data: { command: 'trigger-toolbar-hotkey', name },
      }),
    )
    root.remove()
    return { click, button, classesAtClick }
  }
  const plainText = (root: HTMLElement): [Node, number] => [
    root.querySelector('p')!.firstChild!,
    2,
  ]
  const IR_PLAIN = '<p data-block="0">plain text</p>'
  const IR_INLINE_CODE =
    '<p data-block="0"><code data-type="code">code text</code></p>'

  it('clears a stale disabled class before the click in plain text', () => {
    const run = dispatchGated('bold', {
      html: IR_PLAIN,
      select: plainText,
      staleClasses: ['vditor-menu--disabled'],
    })
    expect(run.click).toHaveBeenCalledTimes(1)
    expect(run.classesAtClick[0]).not.toContain('vditor-menu--disabled')
  })

  it('sets the disabled class before the click inside inline code', () => {
    const run = dispatchGated('bold', {
      html: IR_INLINE_CODE,
      select: (root) => [root.querySelector('code')!.firstChild!, 2],
    })
    expect(run.click).toHaveBeenCalledTimes(1)
    expect(run.classesAtClick[0]).toContain('vditor-menu--disabled')
  })

  it('sets the disabled class for indent in plain text and still dispatches the click', () => {
    const run = dispatchGated('indent', {
      html: IR_PLAIN,
      select: plainText,
    })
    expect(run.click).toHaveBeenCalledTimes(1)
    expect(run.classesAtClick[0]).toContain('vditor-menu--disabled')
  })

  // Task 506's case, now decided by the live range instead of a blanket class strip.
  it.each(['indent', 'outdent'])(
    'clears a stale disabled class for %s inside a list item',
    (name) => {
      const run = dispatchGated(name, {
        html: '<ul data-block="0"><li data-marker="*">item</li></ul>',
        select: (root) => [root.querySelector('li')!.firstChild!, 2],
        staleClasses: ['vditor-menu--disabled'],
      })
      expect(run.click).toHaveBeenCalledTimes(1)
      expect(run.classesAtClick[0]).not.toContain('vditor-menu--disabled')
    },
  )

  it.each(['list', 'ordered-list', 'check'])(
    'clears a stale disabled class for %s in plain text',
    (name) => {
      const run = dispatchGated(name, {
        html: IR_PLAIN,
        select: plainText,
        staleClasses: ['vditor-menu--disabled'],
      })
      expect(run.classesAtClick[0]).not.toContain('vditor-menu--disabled')
    },
  )

  it.each(['list', 'ordered-list', 'check', 'quote', 'headings', 'code'])(
    'sets the disabled class for %s inside inline code',
    (name) => {
      const run = dispatchGated(name, {
        html: IR_INLINE_CODE,
        select: (root) => [root.querySelector('code')!.firstChild!, 2],
      })
      expect(run.classesAtClick[0]).toContain('vditor-menu--disabled')
    },
  )

  it('clears a stale current class in plain text', () => {
    const run = dispatchGated('italic', {
      html: IR_PLAIN,
      select: plainText,
      staleClasses: ['vditor-menu--current'],
    })
    expect(run.click).toHaveBeenCalledTimes(1)
    expect(run.classesAtClick[0]).not.toContain('vditor-menu--current')
  })

  it('sets the current class when the live caret is inside the format', () => {
    const run = dispatchGated('bold', {
      html: '<p data-block="0"><span data-type="strong">bold text</span></p>',
      select: (root) => [root.querySelector('span')!.firstChild!, 2],
    })
    expect(run.classesAtClick[0]).toContain('vditor-menu--current')
    expect(run.classesAtClick[0]).not.toContain('vditor-menu--disabled')
  })

  it('keeps unrelated classes on the button', () => {
    const run = dispatchGated('bold', {
      html: IR_PLAIN,
      select: plainText,
      staleClasses: ['vditor-tooltipped', 'vditor-menu--disabled'],
    })
    expect(run.classesAtClick[0]).toEqual(['vditor-tooltipped'])
  })

  it('gates a WYSIWYG caret by its own rules (bold is disabled in a heading)', () => {
    const run = dispatchGated('bold', {
      mode: 'wysiwyg',
      html: '<h1 data-block="0">title</h1>',
      select: (root) => [root.querySelector('h1')!.firstChild!, 2],
    })
    expect(run.classesAtClick[0]).toContain('vditor-menu--disabled')
    expect(run.classesAtClick[0]).not.toContain('vditor-menu--current')
  })

  it('gates a source-mode (SV) caret: formats enabled, indent disabled', () => {
    const bold = dispatchGated('bold', {
      mode: 'sv',
      html: 'plain text',
      select: (root) => [root.firstChild!, 2],
      staleClasses: ['vditor-menu--disabled'],
    })
    expect(bold.classesAtClick[0]).toEqual([])
    const indent = dispatchGated('indent', {
      mode: 'sv',
      html: 'plain text',
      select: (root) => [root.firstChild!, 2],
    })
    expect(indent.classesAtClick[0]).toContain('vditor-menu--disabled')
  })

  it('does not click while the full Preview overlay is showing', () => {
    const run = dispatchGated('bold', {
      html: IR_PLAIN,
      select: plainText,
      fullPreview: true,
    })
    expect(run.click).not.toHaveBeenCalled()
  })

  it('does not click or touch classes in a read-only editor', () => {
    const run = dispatchGated('bold', {
      html: IR_PLAIN,
      select: plainText,
      editorAttrs: { contenteditable: 'false' },
      staleClasses: ['vditor-menu--disabled'],
    })
    expect(run.click).not.toHaveBeenCalled()
    expect(run.button.classList.contains('vditor-menu--disabled')).toBe(true)
  })

  it('does not click when the mode has no editor element', () => {
    const button = document.createElement('button')
    const click = vi.fn()
    button.addEventListener('click', click)
    ;(window as any).vditor = {
      vditor: {
        currentMode: 'ir',
        toolbar: { elements: { bold: { children: [button] } } },
      },
    }
    const target = new EventTarget() as unknown as Window
    installMessageRouter(target)
    target.dispatchEvent(
      new MessageEvent('message', {
        data: { command: 'trigger-toolbar-hotkey', name: 'bold' },
      }),
    )
    expect(click).not.toHaveBeenCalled()
  })

  it('does not throw when the toolbar has no button for the name', () => {
    const root = document.createElement('pre')
    root.innerHTML = '<p>plain</p>'
    document.body.append(root)
    mockedEditors.push(root)
    ;(window as any).vditor = {
      vditor: {
        currentMode: 'ir',
        ir: { element: root },
        toolbar: { elements: {} },
      },
    }
    const target = new EventTarget() as unknown as Window
    installMessageRouter(target)
    expect(() =>
      target.dispatchEvent(
        new MessageEvent('message', {
          data: { command: 'trigger-toolbar-hotkey', name: 'bold' },
        }),
      ),
    ).not.toThrow()
  })
})

// Task 580 CP4-1 (policy 7): every caret or selection command restores its chord's selection
// snapshot before it acts, without pulling focus from another VMDE widget; Find does not.
describe('caret commands restore the chord selection first', () => {
  const insertValue = vi.fn()
  beforeEach(() => {
    const editor = document.createElement('div')
    h.activeModeElement.mockReturnValue(editor)
    ;(window as any).vditor = {
      insertValue,
      vditor: { currentMode: 'ir', ir: { element: editor } },
    }
  })

  function send(data: unknown) {
    const target = new EventTarget() as unknown as Window
    installMessageRouter(target)
    target.dispatchEvent(new MessageEvent('message', { data }))
  }

  it.each([
    ['activate-link-at-caret', {}, () => h.runCaretGestureHandlers],
    ['toggle-section-fold', {}, () => h.toggleFoldAtCaret],
    ['format-table', {}, () => h.runFormatTable],
    ['rewrap-selection', {}, () => h.runRewrap],
    [
      'shift-heading-level',
      { direction: 1, section: false },
      () => h.shiftHeadingLevel,
    ],
    ['fix-list-numbering', {}, () => h.fixListNumberingAtCaret],
    [
      'request-block-transform-options',
      {},
      () => h.requestBlockTransformOptionsAcquiring,
    ],
    ['paste-plain', { text: 'plain' }, () => insertValue],
  ] as const)('%s', (command, fields, action) => {
    send({ command, ...fields })
    expect(h.restoreCommandSelection).toHaveBeenCalledExactlyOnceWith(window, {
      focusEditor: false,
    })
    expect(action()).toHaveBeenCalledOnce()
    expect(h.restoreCommandSelection.mock.invocationCallOrder[0]).toBeLessThan(
      action().mock.invocationCallOrder[0],
    )
  })

  it.each(['undo', 'redo'])(
    '%s consumes the snapshot and keeps the live selection',
    (name) => {
      ;(window as any).vditor.vditor.undo = { undo: vi.fn(), redo: vi.fn() }
      send({ command: 'trigger-toolbar-hotkey', name })
      expect(h.discardCommandSelection).toHaveBeenCalledOnce()
      expect(h.restoreCommandSelection).not.toHaveBeenCalled()
    },
  )

  // Task 607: the palette's options reply follows the bookmark, which may wait for the host bytes.
  it('posts the Turn Into options only after the bookmark resolves, and nothing when it declines', async () => {
    const { post } = boot()
    let resolve!: (value: unknown) => void
    h.requestBlockTransformOptionsAcquiring.mockReturnValueOnce(
      new Promise((done) => {
        resolve = done
      }),
    )
    send({ command: 'request-block-transform-options' })
    expect(post).not.toHaveBeenCalled()
    resolve({
      token: 7,
      currentType: 'paragraph',
      fenceLanguage: undefined,
      targets: [],
    })
    await vi.waitFor(() =>
      expect(post).toHaveBeenCalledExactlyOnceWith({
        command: 'block-transform-options',
        token: 7,
        currentType: 'paragraph',
        fenceLanguage: undefined,
        targets: [],
      }),
    )
    post.mockClear()
    h.requestBlockTransformOptionsAcquiring.mockResolvedValueOnce(null)
    send({ command: 'request-block-transform-options' })
    await Promise.resolve()
    await Promise.resolve()
    expect(post).not.toHaveBeenCalled()
  })

  it.each([
    [{ command: 'open-find-replace', mode: 'find' }],
    [{ command: 'find-widget-action', action: 'next' }],
  ])('leaves the Find widget route %j alone', (data) => {
    send(data)
    expect(h.restoreCommandSelection).not.toHaveBeenCalled()
  })
})

// Task 688: an action that is the first thing done after open runs on an empty undo history. The
// history base is then read after the action's change unless the history is seeded first, and the
// host pairs that changed text with its unchanged text (Redo applies nothing). Each host editing
// command that changes the document without a webview key or toolbar click seeds first.
describe('first-action history seed (Task 688)', () => {
  const insertValue = vi.fn()
  beforeEach(() => {
    const editor = document.createElement('div')
    h.activeModeElement.mockReturnValue(editor)
    ;(window as any).vditor = {
      insertValue,
      vditor: { currentMode: 'ir', ir: { element: editor } },
    }
  })

  function send(data: unknown) {
    const target = new EventTarget() as unknown as Window
    installMessageRouter(target)
    target.dispatchEvent(new MessageEvent('message', { data }))
  }

  const seeded = [
    ['rewrap-selection', {}, () => h.runRewrap],
    ['rewrap-document', { content: 'wrapped' }, () => h.runRewrapDocument],
    [
      'shift-heading-level',
      { direction: 1, section: false },
      () => h.shiftHeadingLevel,
    ],
    ['paste-plain', { text: 'plain' }, () => insertValue],
  ] as const

  it.each(seeded)(
    '%s seeds the live editor before it acts',
    (command, fields, action) => {
      send({ command, ...fields })
      expect(h.seedHistoryOf).toHaveBeenCalledExactlyOnceWith(
        (window as any).vditor.vditor,
      )
      expect(action()).toHaveBeenCalledOnce()
      expect(h.seedHistoryOf.mock.invocationCallOrder[0]).toBeLessThan(
        action().mock.invocationCallOrder[0],
      )
    },
  )

  // The prepare message only captures the selection; a seed between the caret and that capture
  // made the later `rewrap-document` find no target (measured in real VS Code).
  it('prepare-rewrap-document does not seed: the rewrap-document message that changes the text does', () => {
    send({ command: 'prepare-rewrap-document' })
    expect(h.prepareRewrapDocument).toHaveBeenCalledOnce()
    expect(h.seedHistoryOf).not.toHaveBeenCalled()
  })

  it('prepare-block-action seeds the live editor', () => {
    send({
      command: 'prepare-block-action',
      requestId: 'none',
      before: 'a',
      after: 'b',
    })
    expect(h.seedHistoryOf).toHaveBeenCalledExactlyOnceWith(
      (window as any).vditor.vditor,
    )
  })

  it.each(seeded)(
    '%s seeds nothing while the edit view is deferred',
    (command, fields, action) => {
      sessionState.deferredEditView = { text: 'doc', mode: 'ir', history: [] }
      send({ command, ...fields })
      expect(h.seedHistoryOf).not.toHaveBeenCalled()
      expect(action()).not.toHaveBeenCalled()
    },
  )

  it('seeds nothing for a command that is refused while the document streams in', () => {
    sessionState.streaming = true
    send({ command: 'rewrap-selection' })
    expect(h.seedHistoryOf).not.toHaveBeenCalled()
  })
})

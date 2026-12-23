// @vitest-environment jsdom
import {
  type HistoryEntryToken,
  historyStoreOf,
} from '../editing/history-store'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

// Coverage-ratchet net (task 403 group 1) for the two pieces of vditor-init.ts that are
// separable from actually constructing a Vditor instance: renderCacheThemeKey (pure) and
// applyVditorTheme (a thin wrapper over setVditorTheme, gated on window.vditor). initVditor
// itself constructs a REAL `vditor/src/index` instance and is deliberately left to the
// real-VS-Code e2e suite (task 399's fast-tier run) — mocking Vditor's own construction for a
// unit test would test the mock, not the editor, the same reason editor-caret.ts/
// prerender-overlay.ts stay e2e-only.
const h = vi.hoisted(() => ({
  setVditorTheme: vi.fn(),
  // Task 651: constructed MockVditor instances (options + destroy spy) and the stream hooks.
  created: [] as Array<{ options: any; destroy: () => void }>,
  streamHooks: undefined as any,
  streamResult: undefined as (() => Promise<void>) | undefined,
  openInPreview: vi.fn(),
  previewShowing: vi.fn(() => false),
  // Task 661: the toolbar flow install and the overlay removal, for call-order checks.
  installToolbarFlow: vi.fn(),
  removePrerenderOverlay: vi.fn(),
  runFinishInit: vi.fn(),
  streamRenderSV: vi.fn(),
  // Task 735: the sliced open's builder and its budgeted finish-init.
  sliceRender: vi.fn(),
  runFinishInitSliced: vi.fn(async (..._args: unknown[]) => true),
}))
vi.mock('./toolbar-flow-install', () => ({
  installToolbarFlow: h.installToolbarFlow,
}))
vi.mock('./vditor-theme', () => ({ setVditorTheme: h.setVditorTheme }))
// vditor-init.ts imports the SOURCE entry ('vditor/src/index', not the published dist), which
// pulls in Vditor's whole source tree including its .less assets (see vscode-api.ts's own
// comment on why it avoids this as a type root) — vitest's CSS pipeline has no `less`
// preprocessor installed and fails just importing the file. Stub it out entirely: nothing
// under test here calls `new Vditor(...)`.
vi.mock('vditor/src/index', () => ({
  default: class MockVditor {
    options: any
    destroy = vi.fn()
    constructor(_id: string, options: any) {
      this.options = options
      h.created.push(this)
    }
  },
}))
vi.mock('../chrome/open-preview', () => ({
  openInPreview: h.openInPreview,
  previewShowing: h.previewShowing,
}))
// stream-render.ts (only used by initVditor's streaming branch, not by the two functions under
// test) imports Vditor's INTERNAL ts files directly (`vditor/src/ts/ir/process`, `.../
// util/processCode`), bypassing the barrel above — those reference a `VDITOR_VERSION` global
// esbuild injects via `define` at build time (media-src/esbuild-shared.mjs) and vitest does not.
// Stub the whole module rather than chase every internal Vditor import transitively.
vi.mock('../diagrams/stream-render', () => ({
  streamRenderIR: vi.fn((_v: unknown, _c: string, hooks: unknown) => {
    h.streamHooks = hooks
    return h.streamResult ? h.streamResult() : Promise.resolve()
  }),
  streamRenderSV: h.streamRenderSV,
  STREAM_MIN_CHARS: 700_000,
}))
// Everything below is a collaborator of `initVditor` (the Vditor-construction/streaming
// lifecycle we deliberately do NOT unit test — see header) that the two functions under test
// never touch. Several transitively import Vditor's internal ts files the same way
// stream-render.ts does (toolbar icons, callout/link DOM patches, mermaid/echarts wiring,
// finish-init's ~12 observer modules) — mocked wholesale so loading this file doesn't drag in
// Vditor's whole source tree a second (third, fourth…) time.
vi.mock('../diagram-kit/d2-config', () => ({
  d2ConfigFromOptions: vi.fn(() => ({})),
  setD2Config: vi.fn(),
}))
vi.mock('../clipboard/upload-handler', () => ({ createUploadHandler: vi.fn() }))
vi.mock('../chrome/toolbar', () => ({ createToolbar: vi.fn(() => []) }))
vi.mock('../links/custom-renderer', () => ({ setupCustomRenderer: vi.fn() }))
vi.mock('../links/wiki-serialize', () => ({
  patchLuteSerialize: vi.fn(),
  setKnownPagesRef: vi.fn(),
}))
vi.mock('../bridge/edit-sync', () => ({ createEditSync: vi.fn() }))
vi.mock('./finish-init', () => ({
  runFinishInit: h.runFinishInit,
  runFinishInitSliced: h.runFinishInitSliced,
}))
vi.mock('../diagrams/sliced-render', () => ({
  sliceRender: h.sliceRender,
  SliceBuildError: class SliceBuildError extends Error {},
  macrotaskYield: () => Promise.resolve(),
  SLICE_BUDGET_MS: 40,
}))
vi.mock('../chrome/prerender-overlay', () => ({
  bridgePrepaintScroll: vi.fn(),
  removePrerenderOverlay: h.removePrerenderOverlay,
  removeStreamSpinner: vi.fn(),
  showRealToolbarInOverlay: vi.fn(),
  showStreamSpinner: vi.fn(),
}))
vi.mock('../diagrams/render-cache-client', () => ({
  setRenderCacheConfig: vi.fn(),
}))
vi.mock('../diagrams/mermaid/mermaid-theme', () => ({
  applyMermaidTheme: vi.fn(),
  resolveMermaidInit: vi.fn(),
}))
vi.mock('../../../src/shared/echarts-theme', () => ({
  resolveEchartsTheme: vi.fn(),
}))
vi.mock('../diagrams/echarts-apply', () => ({
  applyEchartsTheme: vi.fn(),
  readVscodePalette: vi.fn(),
}))
vi.mock('../diagrams/flowchart-retheme', () => ({
  applyFlowchartLabelHalo: vi.fn(),
  flowchartDrawOptions: vi.fn(),
}))
vi.mock('../editing/callouts', () => ({ calloutWysiwygToolbar: vi.fn() }))
vi.mock('../links/link-click', () => ({ openLinkFromMarker: vi.fn() }))
vi.mock('../links/link-url', () => ({ applyPasteUrlSetting: vi.fn() }))
vi.mock('../bridge/edit-sync-tuning', () => ({
  undoDelayForContentLength: vi.fn(),
}))
vi.mock('../chrome/toolbar-actions', () => ({
  setPersistModeOverride: vi.fn(),
}))

import {
  applyVditorTheme,
  initVditor,
  renderCacheThemeKey,
  streamModeDecision,
} from './vditor-init'
import { sessionState } from './editor-session-state'
import { acquireBuildLock, buildLocked } from './build-gate'
import { recordRewrapDocumentHistory } from '../editing/rewrap-command'
import { createEditSync } from '../bridge/edit-sync'

describe('renderCacheThemeKey', () => {
  // Task 408 — narrowed to the GLOBAL fragment only (mode/contentTheme/fontSize: everything that
  // changes EVERY engine's render output). Per-engine settings (mermaidTheme, d2Layout, …) used to
  // live here too, folded into one flat string shared by every engine's cache key — meaning a
  // single engine's setting change invalidated every OTHER engine's cached SVGs as a side effect.
  // They now feed render-cache-client's per-lang engineCacheKeyFragment instead (see
  // diagram-config-delta.test.ts + render-cache-client.test.ts's "per-engine cache-key fragment").
  it('folds mode/themeKind/contentTheme/fontSize into one pipe-joined key', () => {
    const key = renderCacheThemeKey({
      content: '',
      theme: 'dark',
      options: {
        contentTheme: 'github-dark',
        mermaidTheme: 'auto',
        mermaidLayout: 'elk',
        echartsTheme: 'auto',
        d2Layout: 'dagre',
        d2Theme: '0',
        d2Sketch: false,
        fontSize: '14px',
      },
    })
    expect(key).toBe('dark||github-dark|14px')
  })

  it('a non-dark theme normalises to "light"', () => {
    const key = renderCacheThemeKey({ content: '', theme: 'system' as any })
    expect(key.startsWith('light|')).toBe(true)
  })

  it('missing options fold to empty segments, not "undefined"', () => {
    const key = renderCacheThemeKey({ content: '', theme: 'light' })
    expect(key).toBe('light|||')
    expect(key).not.toContain('undefined')
  })

  it('separates high contrast from the ordinary cache key at the same mode', () => {
    const base = renderCacheThemeKey({
      content: '',
      theme: 'dark',
      themeKind: 'dark',
    })
    const highContrast = renderCacheThemeKey({
      content: '',
      theme: 'dark',
      themeKind: 'high-contrast',
    })
    expect(base).toBe('dark|dark||')
    expect(highContrast).toBe('dark|high-contrast||')
  })

  it('two payloads differing only in a PER-ENGINE option (d2Theme) produce the SAME global key', () => {
    // d2Theme is now d2's own configKeys concern (render-cache-client's engineCacheKeyFragment),
    // not part of the global themeKey — so it must NOT move this key at all any more.
    const base = {
      content: '',
      theme: 'dark' as const,
      options: { d2Theme: '0' },
    }
    const changed = { ...base, options: { d2Theme: '1' } }
    expect(renderCacheThemeKey(base)).toBe(renderCacheThemeKey(changed))
  })

  it('two payloads differing in a GLOBAL option (contentTheme) produce different keys', () => {
    const base = {
      content: '',
      theme: 'dark' as const,
      options: { contentTheme: 'auto' },
    }
    const changed = { ...base, options: { contentTheme: 'github-dark' } }
    expect(renderCacheThemeKey(base)).not.toBe(renderCacheThemeKey(changed))
  })
})

describe('streamModeDecision', () => {
  it('streams persisted SV directly without session forcing', () => {
    expect(streamModeDecision(true, 'sv')).toEqual({
      streamInSV: true,
      forceToIR: false,
    })
  })

  it('keeps IR direct and session-forces only WYSIWYG', () => {
    expect(streamModeDecision(true, 'ir')).toEqual({
      streamInSV: false,
      forceToIR: false,
    })
    expect(streamModeDecision(true, 'wysiwyg')).toEqual({
      streamInSV: false,
      forceToIR: true,
    })
    expect(streamModeDecision(false, 'wysiwyg')).toEqual({
      streamInSV: false,
      forceToIR: false,
    })
  })
})

describe('applyVditorTheme', () => {
  beforeEach(() => {
    sessionState.lastInitMsg = null
    h.setVditorTheme.mockClear()
  })
  afterEach(() => {
    ;(window as any).vditor = undefined
  })

  it('no-ops when there is no live Vditor instance yet', () => {
    ;(window as any).vditor = undefined
    applyVditorTheme('dark')
    expect(h.setVditorTheme).not.toHaveBeenCalled()
  })

  it('applies the theme through setVditorTheme, reading code style + cdn from sessionState', () => {
    const vd = {}
    ;(window as any).vditor = vd
    sessionState.lastInitMsg = {
      content: '',
      cdn: 'https://cdn.example/vditor',
      options: { codeTheme: 'monokai' },
    }
    applyVditorTheme('dark')
    expect(h.setVditorTheme).toHaveBeenCalledTimes(1)
    expect(h.setVditorTheme).toHaveBeenCalledWith(
      vd,
      'dark',
      'monokai',
      'https://cdn.example/vditor',
    )
  })

  it('falls back to no cdn / no explicit code style when lastInitMsg is unset', () => {
    ;(window as any).vditor = {}
    applyVditorTheme('light')
    expect(h.setVditorTheme).toHaveBeenCalledTimes(1)
    const [, mode, , cdn] = h.setVditorTheme.mock.calls[0]
    expect(mode).toBe('light')
    expect(cdn).toBeUndefined()
  })
})

// Task 651 — which init paths open the Preview overlay. initVditor builds a real Vditor in
// production; here a recording stand-in captures the constructor options so `after()` (the
// mount hook that owns the open decision) can be driven directly.
describe('initVditor Preview open', () => {
  const SMALL = '# small'
  const HUGE = 'x'.repeat(700_001)

  function init(options: Record<string, unknown>, content = SMALL) {
    initVditor({ content, theme: 'dark', options } as never)
    const created = h.created[h.created.length - 1]
    created.options.after()
    return created
  }

  beforeEach(() => {
    h.created.length = 0
    h.streamHooks = undefined
    h.streamResult = undefined
    h.openInPreview.mockClear()
    h.previewShowing.mockReset()
    h.previewShowing.mockReturnValue(false)
    ;(window as any).vditor = undefined
  })

  it('opens Preview after a small-document init when it was left on (acceptance 2)', () => {
    init({ openInPreview: true })
    expect(h.openInPreview).toHaveBeenCalledTimes(1)
  })

  it('does not open Preview without the flag', () => {
    init({})
    expect(h.openInPreview).not.toHaveBeenCalled()
  })

  it('an explicit preview rule still opens Preview on a small document, unchanged', () => {
    init({ defaultMode: 'preview' })
    expect(h.openInPreview).toHaveBeenCalledTimes(1)
  })

  it('a huge document left in Preview opens Preview at once and streams nothing (task 643)', () => {
    init({ openInPreview: true }, HUGE)
    expect(h.streamHooks).toBeUndefined()
    expect(h.openInPreview).toHaveBeenCalledTimes(1)
  })

  it('a streamed document without the flag never opens Preview', () => {
    init({}, HUGE)
    h.streamHooks.onDone()
    expect(h.openInPreview).not.toHaveBeenCalled()
  })

  it('a preview rule on a huge document opens Preview at once instead of editable (task 643)', () => {
    init({ defaultMode: 'preview' }, HUGE)
    expect(h.streamHooks).toBeUndefined()
    expect(h.openInPreview).toHaveBeenCalledTimes(1)
  })

  it('does not open Preview when the stream of a Preview-less open fails', async () => {
    h.streamResult = () => Promise.reject(new Error('stream failed'))
    initVditor({ content: HUGE, theme: 'dark', options: {} } as never)
    const c = h.created[h.created.length - 1]
    ;(window as any).vditor = Object.assign(c, { setValue: vi.fn() })
    c.options.after()
    await new Promise((resolve) => setTimeout(resolve, 0))
    expect(h.openInPreview).not.toHaveBeenCalled()
  })

  it('re-init with the flag absent while showing Preview reopens it', () => {
    const first = init({})
    h.openInPreview.mockClear()
    h.previewShowing.mockReturnValue(true)
    ;(window as any).vditor = first
    init({})
    expect(first.destroy).toHaveBeenCalledTimes(1)
    expect(h.openInPreview).toHaveBeenCalledTimes(1)
  })

  it('re-init with the flag on while not showing Preview stays off', () => {
    const first = init({ openInPreview: true })
    h.openInPreview.mockClear()
    h.previewShowing.mockReturnValue(false)
    ;(window as any).vditor = first
    init({ openInPreview: true })
    expect(h.openInPreview).not.toHaveBeenCalled()
  })
})

// Task 661 — the toolbar rows and flow are installed in the same task as the toolbar, before a
// streamed open removes its overlay, so the first live frame is already flowed.
describe('initVditor streaming toolbar flow', () => {
  const HUGE = 'x'.repeat(700_001)

  function init(options: Record<string, unknown>, content: string) {
    initVditor({ content, theme: 'dark', options } as never)
    const created = h.created[h.created.length - 1]
    ;(window as any).vditor = Object.assign(created, { setValue: vi.fn() })
    created.options.after()
    return created
  }

  beforeEach(() => {
    h.created.length = 0
    h.streamHooks = undefined
    h.streamResult = undefined
    h.installToolbarFlow.mockClear()
    h.removePrerenderOverlay.mockClear()
    h.runFinishInit.mockClear()
    h.streamRenderSV.mockReset()
    ;(window as any).vditor = undefined
  })

  it('(a) a streamed IR open flows the toolbar before any chunk and before the overlay goes', () => {
    init({}, HUGE)
    expect(h.installToolbarFlow).toHaveBeenCalledTimes(1)
    expect(h.runFinishInit).not.toHaveBeenCalled()
    h.streamHooks.onFirstChunk()
    expect(h.removePrerenderOverlay).toHaveBeenCalledTimes(1)
    expect(h.installToolbarFlow.mock.invocationCallOrder[0]).toBeLessThan(
      h.removePrerenderOverlay.mock.invocationCallOrder[0],
    )
  })

  it('(b) a streamed SV open flows the toolbar before the stream starts', () => {
    h.streamRenderSV.mockImplementation(
      (_v: unknown, _c: string, hooks: any) => {
        h.streamHooks = hooks
        return Promise.resolve()
      },
    )
    init({ mode: 'sv' }, HUGE)
    expect(h.streamRenderSV).toHaveBeenCalledTimes(1)
    expect(h.installToolbarFlow).toHaveBeenCalledTimes(1)
    expect(h.installToolbarFlow.mock.invocationCallOrder[0]).toBeLessThan(
      h.streamRenderSV.mock.invocationCallOrder[0],
    )
    h.streamHooks.onFirstChunk()
    expect(h.installToolbarFlow.mock.invocationCallOrder[0]).toBeLessThan(
      h.removePrerenderOverlay.mock.invocationCallOrder[0],
    )
  })

  it('(c) a failed stream installs the flow exactly once', async () => {
    h.streamResult = () => Promise.reject(new Error('stream failed'))
    init({}, HUGE)
    await new Promise((resolve) => setTimeout(resolve, 0))
    expect(h.installToolbarFlow).toHaveBeenCalledTimes(1)
  })

  it('(d) a small document leaves the flow install to runFinishInit', () => {
    init({}, '# small')
    expect(h.installToolbarFlow).not.toHaveBeenCalled()
  })
})

// Task 643 — a Preview-first open (a preview rule or a remembered Preview) builds no edit view at
// any size. Vditor's shell is constructed empty (as the streaming path does), the document text
// waits in sessionState.deferredEditView, and Preview renders from it.
describe('initVditor Preview-first open (task 643)', () => {
  const SMALL = '# small'
  const HUGE = 'x'.repeat(700_001)

  function init(options: Record<string, unknown>, content = SMALL) {
    initVditor({ content, theme: 'dark', options } as never)
    const created = h.created[h.created.length - 1]
    created.options.after()
    return created
  }

  beforeEach(() => {
    h.created.length = 0
    h.streamHooks = undefined
    h.streamResult = undefined
    h.openInPreview.mockClear()
    h.previewShowing.mockReset()
    h.previewShowing.mockReturnValue(false)
    h.runFinishInit.mockClear()
    h.removePrerenderOverlay.mockClear()
    vi.mocked(createEditSync).mockClear()
    sessionState.deferredEditView = null
    sessionState.streaming = false
    ;(window as any).vditor = undefined
  })

  it('a preview rule on a huge document constructs an empty shell, streams nothing and opens Preview', () => {
    const created = init({ defaultMode: 'preview' }, HUGE)
    expect(created.options.value).toBe('')
    expect(h.streamHooks).toBeUndefined()
    expect(sessionState.streaming).toBe(false)
    expect(sessionState.deferredEditView).toEqual({
      text: HUGE,
      mode: 'ir',
      history: [],
    })
    expect(h.runFinishInit).toHaveBeenCalledTimes(1)
    expect(h.removePrerenderOverlay).toHaveBeenCalled()
    expect(h.openInPreview).toHaveBeenCalledTimes(1)
    expect(h.runFinishInit.mock.invocationCallOrder[0]).toBeLessThan(
      h.openInPreview.mock.invocationCallOrder[0],
    )
  })

  it('a remembered Preview on a small document also defers the edit view', () => {
    const created = init({ openInPreview: true })
    expect(created.options.value).toBe('')
    expect(sessionState.deferredEditView?.text).toBe(SMALL)
    expect(h.openInPreview).toHaveBeenCalledTimes(1)
  })

  it('the deferred mode is the stored edit mode', () => {
    init({ openInPreview: true, mode: 'sv' })
    expect(sessionState.deferredEditView?.mode).toBe('sv')
  })

  it('an open without Preview is unchanged: the document is the constructor value and nothing is deferred', () => {
    const created = init({})
    expect(created.options.value).toBe(SMALL)
    expect(sessionState.deferredEditView).toBeNull()
    expect(h.openInPreview).not.toHaveBeenCalled()
  })

  it('shares the delta publisher of edit-sync with the session state and drops the previous one (task 733)', () => {
    const deltaSync = { publish: vi.fn() }
    vi.mocked(createEditSync).mockReturnValueOnce({
      deltaSync,
      dispose: vi.fn(),
      startIncrementalSeed: vi.fn(),
    } as any)
    init({})
    expect(sessionState.deltaSync).toBe(deltaSync)
    vi.mocked(createEditSync).mockReturnValueOnce({
      deltaSync: null,
      dispose: vi.fn(),
      startIncrementalSeed: vi.fn(),
    } as any)
    init({})
    expect(sessionState.deltaSync).toBeNull()
    sessionState.editSync = null
  })

  it('suppresses edit sync while the edit view is deferred, and not otherwise', () => {
    init({ openInPreview: true })
    const deferredDeps = vi.mocked(createEditSync).mock.calls.at(-1)?.[0] as any
    expect(deferredDeps.isSuppressed()).toBe(true)
    sessionState.deferredEditView = null
    expect(deferredDeps.isSuppressed()).toBe(false)
  })

  it('tells finish-init the edit view is deferred, so no history base is posted from an empty editor', () => {
    init({ openInPreview: true })
    const deps = h.runFinishInit.mock.calls.at(-1)?.[1] as any
    expect(deps.editViewDeferred()).toBe(true)
    sessionState.deferredEditView = null
    expect(deps.editViewDeferred()).toBe(false)
  })

  it('serves the deferred text as the exact source for Preview', () => {
    init({ openInPreview: true })
    const deps = h.runFinishInit.mock.calls.at(-1)?.[1] as any
    expect(deps.snapshotExactMarkdown()).toBe(SMALL)
  })
})

// Task 685: the webview replays Undo/Redo of an exact action as an exact post; it names the
// direction so the host can reach the same bytes through native history first.
describe('initVditor input: exact history replay (Task 685)', () => {
  beforeEach(() => {
    h.created.length = 0
    ;(window as any).vditor = undefined
    sessionState.editSync = null
  })
  afterEach(() => {
    sessionState.editSync = null
    ;(window as any).vditor = undefined
  })

  it('posts the replay with its direction', () => {
    initVditor({ content: '# a', theme: 'dark', options: {} } as never)
    const created = h.created[h.created.length - 1]
    const nativeState = {}
    const native = { undoStack: [] as unknown[], redoStack: [nativeState] }
    const inner = { currentMode: 'ir', undo: { ir: native } }
    ;(window as any).vditor = {
      vditor: inner,
      getValue: () => 'before canonical',
    }
    // The history record names the entry by its store token.
    const token = historyStoreOf(inner)?.redoTop('ir') as HistoryEntryToken
    expect(token).toBeDefined()
    recordRewrapDocumentHistory({
      owner: inner as never,
      mode: 'ir',
      nativeState: token,
      beforeRendered: 'before canonical',
      beforeExact: 'before exact\n',
      afterRendered: 'after canonical',
      afterExact: 'after exact\n',
    })
    const postExact = vi.fn()
    sessionState.editSync = { postExact, schedule: vi.fn() } as never

    created.options.input()

    expect(postExact).toHaveBeenCalledWith(
      'before exact\n',
      expect.objectContaining({ before: 'after exact\n', history: 'undo' }),
    )
  })
})

describe('initVditor host-write requests with a frozen api object (Task 733)', () => {
  const saved = (window as any).vscode
  afterEach(() => {
    ;(window as any).vscode = saved
    ;(window as any).vditor = undefined
    sessionState.editSync = null
  })

  it('signals each host-write request once and forwards every message unchanged', () => {
    const post = vi.fn()
    const getState = vi.fn(() => ({ kept: 1 }))
    const setState = vi.fn((state: unknown) => state)
    const frozen = Object.freeze({ postMessage: post, getState, setState })
    ;(window as any).vscode = frozen
    initVditor({ content: '# a', theme: 'dark', options: {} } as never)
    const session = sessionState.modelSession
    expect(session).toBeTruthy()
    const signal = vi.spyOn(session as never, 'onHostWriteRequested' as never)
    const wrapper = window.vscode
    expect(wrapper).not.toBe(frozen)

    const write = { command: 'toggle-preview-task-checkbox', requestId: 'r1' }
    const other = { command: 'log', text: 'x' }
    wrapper.postMessage(write as never)
    wrapper.postMessage(other as never)

    expect(signal).toHaveBeenCalledTimes(1)
    expect(post).toHaveBeenCalledTimes(2)
    expect(post.mock.calls[0][0]).toBe(write)
    expect(post.mock.calls[1][0]).toBe(other)
    expect(wrapper.getState()).toEqual({ kept: 1 })
    expect(wrapper.setState({ s: 2 })).toEqual({ s: 2 })
    expect(setState).toHaveBeenCalledWith({ s: 2 })

    // A re-init keeps the one wrapper rather than wrapping it again.
    initVditor({ content: '# a', theme: 'dark', options: {} } as never)
    expect(window.vscode).toBe(wrapper)
  })
})

// Task 735 — an IR or WYSIWYG document above one slice unit is constructed empty and built in slices
// from after(), under the build lock, with the overlay up until every phase is done.
describe('initVditor sliced open (task 735)', () => {
  const MEDIUM = 'paragraph\n\n'.repeat(1_200)
  const settle = () => new Promise((resolve) => setTimeout(resolve, 0))

  function init(options: Record<string, unknown>, content = MEDIUM) {
    initVditor({ content, theme: 'dark', options } as never)
    const created = h.created[h.created.length - 1]
    const ir = document.createElement('pre')
    const wysiwyg = document.createElement('pre')
    ;(window as any).vditor = Object.assign(created, {
      setValue: vi.fn(),
      vditor: { ir: { element: ir }, wysiwyg: { element: wysiwyg }, sv: {} },
    })
    created.options.after()
    return { created, ir, wysiwyg }
  }

  beforeEach(() => {
    h.created.length = 0
    h.sliceRender.mockReset()
    h.runFinishInit.mockClear()
    h.runFinishInitSliced.mockClear()
    h.removePrerenderOverlay.mockClear()
    h.installToolbarFlow.mockClear()
    sessionState.streaming = false
    sessionState.deferredEditView = null
    ;(window as any).vditor = undefined
  })

  afterEach(() => {
    vi.useRealTimers()
    acquireBuildLock(null).abandon()
  })

  it('constructs empty, keeps the overlay and the lock through the build, then releases', async () => {
    let finishBuild: (() => void) | undefined
    h.sliceRender.mockImplementation(
      () =>
        new Promise((resolve) => {
          finishBuild = () =>
            resolve({
              status: 'complete',
              plan: 'sliced',
              metrics: { units: 3, tasks: 2, maxTaskMs: 5, totalMs: 9 },
            })
        }),
    )
    const { created, ir } = init({})
    expect(created.options.value).toBe('')
    expect(h.installToolbarFlow).toHaveBeenCalledTimes(1)
    expect(h.sliceRender.mock.calls[0][1]).toBe('ir')
    expect(h.sliceRender.mock.calls[0][2]).toBe(MEDIUM)
    expect(buildLocked()).toBe(true)
    expect(sessionState.streaming).toBe(true)
    expect(ir.classList.contains('vmde-streaming')).toBe(true)
    expect(h.removePrerenderOverlay).not.toHaveBeenCalled()
    expect(h.runFinishInit).not.toHaveBeenCalled()
    finishBuild?.()
    await settle()
    expect(h.runFinishInitSliced).toHaveBeenCalledTimes(1)
    expect(h.runFinishInitSliced.mock.calls[0][1]).toMatchObject({
      holdReady: true,
    })
    expect(h.removePrerenderOverlay).toHaveBeenCalled()
    expect(buildLocked()).toBe(false)
    expect(sessionState.streaming).toBe(false)
    expect(ir.classList.contains('vmde-streaming')).toBe(false)
    expect((window as any).__vmdeOpenMetrics).toMatchObject({
      slicePlan: 'sliced',
      sliceUnits: 3,
      surface: 'ir',
    })
  })

  it('builds the WYSIWYG surface when WYSIWYG is the open mode, and never slices Source', () => {
    h.sliceRender.mockReturnValue(new Promise(() => undefined))
    init({ mode: 'wysiwyg' })
    expect(h.sliceRender.mock.calls[0][1]).toBe('wysiwyg')
    acquireBuildLock(null).abandon()
    h.sliceRender.mockClear()
    const { created } = init({ mode: 'sv' })
    expect(h.sliceRender).not.toHaveBeenCalled()
    expect(created.options.value).toBe(MEDIUM)
  })

  it('keeps a small document on the constructor render', () => {
    const { created } = init({}, '# small')
    expect(created.options.value).toBe('# small')
    expect(h.sliceRender).not.toHaveBeenCalled()
    expect(h.runFinishInit).toHaveBeenCalledTimes(1)
  })

  it('falls back to the whole setValue when the build refuses, then finishes the open', async () => {
    h.sliceRender.mockRejectedValue(new Error('refused'))
    const { created } = init({})
    await settle()
    expect((created as any).setValue).toHaveBeenCalledWith(MEDIUM)
    expect(h.runFinishInitSliced).toHaveBeenCalledTimes(1)
    expect(buildLocked()).toBe(false)
  })

  it('a re-init during the build abandons it: the old build neither finishes nor keeps the lock', async () => {
    let finishBuild: (() => void) | undefined
    h.sliceRender.mockImplementationOnce(
      () =>
        new Promise((resolve) => {
          finishBuild = () =>
            resolve({ status: 'complete', plan: 'sliced', metrics: {} })
        }),
    )
    init({})
    expect(buildLocked()).toBe(true)
    init({}, '# small')
    expect(buildLocked()).toBe(false)
    expect(sessionState.streaming).toBe(false)
    finishBuild?.()
    await settle()
    expect(h.runFinishInitSliced).not.toHaveBeenCalled()
  })

  it('the 8 s overlay failsafe leaves the overlay up while the build holds the editor', () => {
    vi.useFakeTimers()
    h.sliceRender.mockReturnValue(new Promise(() => undefined))
    init({})
    vi.advanceTimersByTime(8_000)
    expect(h.removePrerenderOverlay).not.toHaveBeenCalled()
  })
})

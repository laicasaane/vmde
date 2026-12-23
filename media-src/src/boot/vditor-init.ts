// Vditor construction + the init/re-init lifecycle (task 399, split out of main.ts).
// Owns building a live Vditor instance from an InitPayload — including the
// large-document streaming path — and the thin live-theme wrapper. Reads/writes
// the fields of sessionState it shares with message-router.ts (which drives
// re-inits from host messages); state that's purely internal to this lifecycle
// (the observer registry) stays local to this module.
import type { InitPayload } from './init-payload'
import type { VsCodeApi } from '../../../src/shared/protocol'
import {
  configureE2EReadiness,
  markEditorReady,
} from '../testing/e2e-readiness'
import Vditor from 'vditor/src/index'
import { d2ConfigFromOptions, setD2Config } from '../diagram-kit/d2-config'
import { buildVditorOptions, codeHljsStyle } from './vditor-options'
import { setVditorTheme } from './vditor-theme'
import { createUploadHandler } from '../clipboard/upload-handler'
import { lang, t } from '../util/lang'
import { createToolbar } from '../chrome/toolbar'
import {
  setupCustomRenderer,
  wikiAliasHintItems,
  wikiHintItems,
} from '../links/custom-renderer'
import {
  guardWikiLoadingRow,
  validWikiAliasHints,
  type WikiHintHost,
  wikiLoadingHintItem,
} from '../links/wiki-keys'
import { patchLuteSerialize, setKnownPagesRef } from '../links/wiki-serialize'
import { Disposables } from '../util/disposables'
import { innerVditor } from '../util/inner-vditor'
import { applyUndoRedoKeys } from '../editing/undo-redo-keys'
import {
  provideSourceUnitFeed,
  spreadWholeUnitChanges,
  unitModeOf,
} from '../util/unit-changes'
import { holdMutationRecords } from '../util/wrap-hint-mark'
import { disarmAfterRenderUndoEntry } from '../editing/undo-boundaries'
import { createEditSync } from '../bridge/edit-sync'
import { createModelSession, type ModelSession } from '../bridge/model-session'
import { createSourceUnitFeed } from '../bridge/unit-feed'
import { countFallbackPublication } from '../testing/edit-counters'
import { isCompositionActive } from '../util/caret-gesture'
import {
  hasRewrapDocumentHistoryTransition,
  takeRewrapDocumentHistoryReplay,
  confirmExactHistory,
  evictExactHistory,
} from '../editing/rewrap-command'
import { runFinishInit, runFinishInitSliced } from './finish-init'
import { installSourcePaneState } from '../chrome/source-pane-state'
import { installToolbarFlow } from './toolbar-flow-install'
import { openInPreview, previewShowing } from '../chrome/open-preview'
import {
  bridgePrepaintScroll,
  removePrerenderOverlay,
  removeStreamSpinner,
  showRealToolbarInOverlay,
  showStreamSpinner,
} from '../chrome/prerender-overlay'
import {
  streamRenderIR,
  streamRenderSV,
  STREAM_MIN_CHARS,
} from '../diagrams/stream-render'
import {
  macrotaskYield,
  SLICE_BUDGET_MS,
  type SliceMode,
} from '../diagrams/sliced-render'
import { setRenderCacheConfig } from '../diagrams/render-cache-client'
import {
  applyMermaidTheme,
  resolveMermaidInit,
} from '../diagrams/mermaid/mermaid-theme'
import { resolveEchartsTheme } from '../../../src/shared/echarts-theme'
import { applyEchartsTheme, readVscodePalette } from '../diagrams/echarts-apply'
import { highContrastPalette } from '../diagram-kit/diagram-palette'
import {
  applyFlowchartLabelHalo,
  flowchartDrawOptions,
} from '../diagrams/flowchart-retheme'
import { calloutWysiwygToolbar } from '../editing/callouts'
import { openLinkFromMarker } from '../links/link-click'
import { tryScrollToSameDocAnchor } from '../links/same-doc-anchor'
import { applyLinkOpenSetting } from '../links/link-open-policy'
import { applyPasteUrlSetting } from '../links/link-url'
import { applyPasteCsvSetting } from '../clipboard/paste-table'
import { applySlugifyModeSetting } from '../links/same-doc-anchor'
import { undoDelayForContentLength } from '../bridge/edit-sync-tuning'
import { setPersistModeOverride } from '../chrome/toolbar-actions'
import { sessionState } from './editor-session-state'
import {
  beginDeferredEditView,
  buildSlicedSurface,
  type SlicedSurface,
  editViewReconstructing,
  ensureEditView,
  replayDeferredHostUpdate,
  resetHistory,
  shouldOpenPreviewFirst,
  shouldSlice,
  sliceModeOf,
} from './deferred-edit-view'
import {
  abandonBuildLock,
  acquireBuildLock,
  type BuildLock,
  buildLocked,
} from './build-gate'
import { recordAfterPaint, recordOpenMetrics } from '../util/open-metrics'
import { reportError } from '../util/webview-log'
import {
  applyThemeKind,
  isHighContrastTheme,
  themeMode,
} from '../util/theme-kind'
import {
  createSnippetHintExtension,
  escapeSnippetSource,
} from '../editing/snippet-templates'

// Lower bound for the content-visibility band (see initVditor). Its own constant —
// NOT reused from LARGE_DOC_CHARS (which gates undo-delay / incremental serialize) —
// because the layout-cost break-even is a different point from the serialize one.
const CONTENT_VIS_MIN_CHARS = 100_000

// The per-init observer registry (task 152 item 2): runFinishInit re-wires its ~12
// MutationObservers through `observers.set(key, observeX(...))`, which disposes the
// previous observer under that key — replacing the old hand-written `disposeX?.()`
// module-global pairs. Stable singleton across re-inits (the set() calls re-key it).
// Local to this module — nothing outside the init lifecycle touches it.
const observers = new Disposables()

// Task 735: the sliced open in flight, if any. A new init abandons it (its lock and its build stop at
// their next yield), so a superseded build can neither keep the editor locked nor touch the new one.
let slicedOpen: { generation: number; lock: BuildLock } | null = null
let openGeneration = 0

function cancelSlicedOpen(): void {
  // Also the lock of a deferred Preview build (deferred-edit-view.ts), which stops at its next yield.
  abandonBuildLock()
  if (!slicedOpen) return
  slicedOpen = null
  removeStreamSpinner()
}

/** A checkpoint for runFinishInitSliced: ends the task once the budget is spent. */
function budgetedYield(isCurrent: () => boolean): () => Promise<boolean> {
  let taskStart = performance.now()
  return async () => {
    if (performance.now() - taskStart >= SLICE_BUDGET_MS) {
      await macrotaskYield()
      taskStart = performance.now()
    }
    return isCurrent()
  }
}

/** One macrotask, then whether the open is still current. */
async function nextTask(isCurrent: () => boolean): Promise<boolean> {
  await macrotaskYield()
  return isCurrent()
}

interface SlicedOpen {
  msg: InitPayload
  mode: SliceMode
  finishDeps: () => Parameters<typeof runFinishInit>[1]
  modelSession: ModelSession
}

/** runFinishInit over several tasks, with the observers' reactions to it after the last step. */
async function finishInTasks(
  open: SlicedOpen,
  isCurrent: () => boolean,
): Promise<boolean> {
  const deliverRecords = holdMutationRecords((error) =>
    reportError(error, 'sliced-open-observer'),
  )
  let current = true
  try {
    current = await runFinishInitSliced(
      open.msg,
      { ...open.finishDeps(), holdReady: true },
      budgetedYield(isCurrent),
    )
  } catch (error) {
    // As on the whole open, a throwing installer leaves the editor usable without the rest.
    reportError(error, 'sliced-open-finish-init')
  }
  // The records of the last step arrive with the microtasks before the next task. Delivered in every
  // case, so no observer stays held.
  const next = await nextTask(isCurrent)
  const delivered = await deliverRecords(budgetedYield(isCurrent))
  return current && next && delivered && (await nextTask(isCurrent))
}

function recordSlicePlan(
  built: Extract<SlicedSurface, { status: 'complete' }>,
): void {
  const { outcome, fallback } = built
  if (outcome?.status === 'complete' && outcome.plan === 'sliced')
    recordOpenMetrics({
      slicePlan: 'sliced',
      sliceUnits: outcome.metrics.units,
      sliceTasks: outcome.metrics.tasks,
      sliceMaxTaskMs: outcome.metrics.maxTaskMs,
    })
  else
    recordOpenMetrics({
      slicePlan: 'whole',
      sliceWholeReason:
        fallback ??
        (outcome?.status === 'complete' && outcome.plan === 'whole'
          ? outcome.reason
          : undefined),
    })
}

/** The last phases of a sliced open, each in its own task: seed and text model, Undo base, overlay,
 *  release. The gate refuses input until the last one. */
async function completeSlicedOpen(
  open: SlicedOpen,
  lock: BuildLock,
  isCurrent: () => boolean,
): Promise<void> {
  // The seed and the text model only start without `streaming`; the gate still refuses input.
  lock.endStreaming()
  // No `invalidate()`: nothing was serialized from this new editor, and it would refuse the seed that
  // the host posts after `init` (Task 641).
  sessionState.editSync?.startIncrementalSeed()
  // The model build announces the whole document to every decorator, each of which scans it.
  const announced = spreadWholeUnitChanges(window, budgetedYield(isCurrent))
  let delivered = false
  try {
    shadowGuard(open.modelSession, () => open.modelSession.onEditDomComplete())
    await nextTask(isCurrent)
  } finally {
    delivered = await announced()
  }
  if (!delivered || !isCurrent()) return
  // The Undo base is the complete document, as on the whole open. After the model build, so that the
  // history engine that owns the document takes it; the entry the after-render pass armed is dropped.
  disarmAfterRenderUndoEntry(innerVditor())
  resetHistory()
  if (!(await nextTask(isCurrent))) return
  removePrerenderOverlay()
  removeStreamSpinner()
  if (!(await nextTask(isCurrent))) return
  // Before the release: it resolves a click on the overlay against the transferred scroll.
  bridgePrepaintScroll(false)
  lock.release()
  slicedOpen = null
  recordOpenMetrics({ surface: open.mode, sliceRefusedInputs: lock.refused })
  recordAfterPaint('completeMs')
  markEditorReady(open.mode)
  // Task 646: replay an outside change that arrived during the build.
  replayDeferredHostUpdate()
}

/**
 * Task 735: the open of a document above one slice unit. Vditor was constructed empty; this builds
 * the surface in slices after `after()` has registered the renderers (so no second wiki render), each
 * phase in its own tasks: the slices, the post passes, runFinishInit (budgeted), then the seed and the
 * text model. The editor stays locked (build-gate.ts) and the prerender overlay stays up until all of
 * it is done; only then do the open metrics, the readiness mark and the typed-text replay happen.
 */
async function runSlicedOpen(open: SlicedOpen): Promise<void> {
  cancelSlicedOpen()
  const generation = ++openGeneration
  const root = innerVditor()?.[open.mode]?.element
  const lock = acquireBuildLock(root)
  slicedOpen = { generation, lock }
  // The Undo entry the empty constructor render armed would clone the partial surface mid-build.
  disarmAfterRenderUndoEntry(innerVditor())
  const isCurrent = () => slicedOpen?.generation === generation && lock.current
  // The acceptance asks for progress once the total passes 1 s; the overlay itself stays up.
  const progress = window.setTimeout(showStreamSpinner, 1000)
  try {
    const built = await buildSlicedSurface(open.msg.content, open.mode, lock)
    if (built.status === 'superseded' || !isCurrent()) return
    if (built.status === 'failed') {
      // Fail closed: the whole render failed too. The partial surface stays locked, as for the stream.
      removePrerenderOverlay()
      return
    }
    recordSlicePlan(built)
    if (!(await nextTask(isCurrent))) return
    if (!(await finishInTasks(open, isCurrent))) return
    await completeSlicedOpen(open, lock, isCurrent)
  } catch (error) {
    // The surface is complete here; an editor without one late step beats one that stays locked.
    reportError(error, 'sliced-open-complete')
    if (isCurrent()) {
      removePrerenderOverlay()
      removeStreamSpinner()
      lock.release()
      slicedOpen = null
      markEditorReady(open.mode)
      replayDeferredHostUpdate()
    }
  } finally {
    window.clearTimeout(progress)
  }
}

export function streamModeDecision(
  streamActive: boolean,
  mode: string | undefined,
): { streamInSV: boolean; forceToIR: boolean } {
  const streamInSV = streamActive && mode === 'sv'
  return {
    streamInSV,
    forceToIR: streamActive && mode !== 'ir' && !streamInSV,
  }
}

// Apply the editor's light/dark mode + paired code style to the live Vditor. Thin
// wrapper that pulls the current instance/options/cdn from sessionState; the Vditor
// theme-API coupling itself lives in vditor-theme.ts (setVditorTheme). Used by both
// init (after()) and live switching (wired to the diagram-retheme authority in
// main.ts's one-time configureDiagramRetheme call).
export function applyVditorTheme(theme: 'dark' | 'light') {
  if (!window.vditor) return
  setVditorTheme(
    window.vditor,
    theme,
    codeHljsStyle(theme, sessionState.lastInitMsg?.options),
    sessionState.lastInitMsg?.cdn,
  )
}

// Task 184 (narrowed task 408) — the cache themeKey: the GLOBAL fragment, i.e. everything that
// changes EVERY diagram engine's render output regardless of which one it is (mode + content
// theme + font size). A change here flips every hash → a miss → a live re-render (correct), while
// the old entry lingers for an instant flip-back. Per-engine settings (mermaidTheme, d2Layout, …)
// used to live here too — folded into one flat string every engine's hash shared, so e.g. a
// D2-only setting change silently invalidated mermaid's/vega's/etc. cached SVGs too. They now feed
// render-cache-client.ts's per-lang engineCacheKeyFragment instead (task 408's diagram-config-
// delta.ts, driven by each engine's registry-declared configKeys), so hashOf combines this GLOBAL
// fragment with the one affected engine's OWN fragment. Exported: message-router.ts's
// handleConfigChanged re-keys the cache on a live config change.
export function renderCacheThemeKey(msg: InitPayload): string {
  const o = msg.options ?? {}
  const mode = themeMode(msg.theme)
  return [mode, msg.themeKind, o.contentTheme, o.fontSize]
    .map((v) => v ?? '')
    .join('|')
}

// Task 636 — the known-page set for chip rendering, or undefined while the host's page keys are
// still loading (an empty set then means "unknown", never "no pages"). Read live by the Lute
// renderers and the Spin re-render so the pending -> known switch needs no re-init.
const knownPagesWhenLoaded = (): Set<string> | undefined =>
  sessionState.wikiKeysKnown ? sessionState.wikiKnownPages : undefined

/**
 * Task 733: the text model only shadows. A failing session call turns the model off and must never
 * stop the editor path that called it (the post, the open); the result is then undefined.
 */
function shadowGuard<T>(session: ModelSession, call: () => T): T | undefined {
  try {
    return call()
  } catch {
    try {
      session.turnOff('sync-error')
    } catch {
      // The session is unusable; the editor carries on without it.
    }
    return undefined
  }
}

// Requests that make the host write by itself (rule 4.1 of the delta protocol): the model awaits
// their outcome. Their posts live in three feature modules that do not know the session, so the one
// shared post function is observed instead. VS Code's `acquireVsCodeApi()` object is frozen, so its
// `postMessage` cannot be replaced: `window.vscode` becomes a wrapper, built once per api object,
// that forwards every member to the original. Every post reads the `vscode` global at call time.
const HOST_WRITE_REQUESTS = new Set([
  'apply-block-action',
  'apply-outline-section-move',
  'toggle-preview-task-checkbox',
])
const hostWriteWrappers = new WeakSet<object>()
function observeHostWriteRequests(): void {
  const api = window.vscode
  if (!api || hostWriteWrappers.has(api)) return
  const wrapper: VsCodeApi = {
    postMessage: (message) => {
      if (HOST_WRITE_REQUESTS.has(message.command)) {
        const session = sessionState.modelSession
        if (session) shadowGuard(session, () => session.onHostWriteRequested())
      }
      api.postMessage(message)
    },
    getState: <T>() => api.getState<T>(),
    setState: <T>(state: T) => api.setState(state),
  }
  hostWriteWrappers.add(wrapper)
  window.vscode = wrapper
}

/**
 * `hostText` is the host text and epoch the text model builds from. Omitted: the message's own
 * `raw ?? content` and `epoch`, or none when the message has no epoch (the content-only retry).
 * `null`: no known host text (a live-configuration re-init without a confirmed model), so the model
 * stays off until the next host text.
 */
// biome-ignore lint/complexity/noExcessiveCognitiveComplexity: builds Vditor's full init options across every render-engine/theme/mode config channel; pre-existing (task 469 baseline)
export function initVditor(
  msg: InitPayload,
  options?: { hostText?: { text: string; epoch: number } | null },
) {
  configureE2EReadiness(msg.e2e === true)
  // Task 735: a sliced open of the previous init stops here and gives up its lock.
  cancelSlicedOpen()
  sessionState.lastInitMsg = msg
  applyThemeKind(msg.themeKind ?? msg.theme)
  const accessibilityPalette = isHighContrastTheme(msg.themeKind)
    ? highContrastPalette(window)
    : undefined
  // D2 render config (layout/theme/contentTheme/mode) — the typed owner (d2-config.ts)
  // is the single channel custom-diagrams.ts renderD2/reRenderD2 read (task 152 item 5).
  setD2Config({
    ...d2ConfigFromOptions(msg.options),
    mode: themeMode(msg.theme),
    themeKind: msg.themeKind ?? msg.theme,
  })
  // Whether remote basemap tiles may load on geojson/topojson maps (task 99) — read by initLeafletMap.
  ;(window as any).__vmdeAllowRemoteImages = msg.options?.allowRemoteImages
  // Task 175/180 — defer the per-keystroke spin in fenced diagram/code bodies + for inert prose
  // keystrokes. ALWAYS ON (no user setting); edit-activity reads window.__vmdeFast* as a `!== false`
  // default-on, so an unset global = ON. (The globals remain a test-only seam for the 175/180 spikes.)
  // Task 184 — persistent diagram render cache (always on). The version + themeKey fold every
  // render determinant into the cache hash so a theme/engine change misses; cdn + mode feed the
  // native cache-miss offscreen re-render.
  setRenderCacheConfig({
    version: msg.options?.assetsVersion ?? '0',
    themeKey: renderCacheThemeKey(msg),
    // Task 408 — the per-engine settings hashOf reads via engineCacheKeyFragment (mermaidTheme,
    // d2Layout, …) live in `options`, not the (now-reduced) global themeKey above.
    options: msg.options,
    cdn: msg.cdn || (window.vditor as any)?.options?.cdn || '',
    mode: themeMode(msg.theme),
  })
  // Large-document mode flags, fixed for this document's lifetime. Computed once here
  // and handed to createEditSync (status-bar marker) below; willStream also gates the
  // streaming construction path. content-visibility gates main.css's O(viewport) repaint;
  // streaming gates chunked rendering (task 49).
  const docChars = typeof msg.content === 'string' ? msg.content.length : 0
  // Gate content-visibility (main.css) to docs ≥ 100 KB (see CSS comment). Below that the
  // O(n) layout cost is negligible and `contain-intrinsic-size` on contenteditable blocks
  // triggered blank-screen bugs in Chromium 148, so leave small docs untouched. No upper
  // bound: huge docs (which ALSO stream) want it most — it keeps tab-switch repaint O(viewport).
  const cvActive =
    msg.options?.contentVisibility !== false &&
    docChars >= CONTENT_VIS_MIN_CHARS
  const streamActive =
    msg.options?.streamLargeFiles !== false && docChars > STREAM_MIN_CHARS
  document.body.classList.toggle('vmde-large-doc', cvActive)
  // Force the configured mermaid theme (wraps mermaid.initialize before Vditor
  // lazy-loads/renders it). 'auto' follows the content-theme pairing if any, else
  // Vditor's own dark/default choice (task 86).
  applyMermaidTheme(
    window,
    resolveMermaidInit(
      msg.options?.mermaidTheme,
      msg.options?.contentTheme,
      msg.theme === 'dark' ? 'dark' : 'light',
      accessibilityPalette,
    ),
  )
  // Task 112 — opt-in ELK layout for mermaid. Stash the setting + cdn on window: mermaid-theme.ts's
  // initialize wrapper reads __vmdeMermaidLayout to inject `config.layout`, and elk-bundled-shim reads
  // __vmdeCdn to boot the shared ELK. No pre-load/settle needed: mermaid-theme.ts registers the ELK
  // loaders synchronously the moment mermaid loads, and mermaid AWAITS the (lazy) loader before its first
  // render — so an ELK diagram is ELK on first paint (no dagre flash) while a dagre doc fetches nothing.
  const cdn = msg.cdn || (window.vditor as any)?.options?.cdn || ''
  ;(window as any).__vmdeCdn = cdn
  ;(window as any).__vmdeMermaidLayout = msg.options?.mermaidLayout
  // Task 376 — the patched flowchartRender reads its drawSVG colours through this global, so the
  // FIRST render and the live re-theme (diagram-retheme → reRenderFlowchart) share one definition
  // instead of two copies that can drift. The patch keeps its own foreground fallback for the case
  // where this global is not there yet.
  ;(window as any).__vmdeFlowchartOpts = (el: HTMLElement) =>
    flowchartDrawOptions(window, el)
  // …and the post-draw pass (task 378: halo the edge labels so the routed line doesn't strike
  // through them). Same reason it lives here: one definition for the first render and the re-theme.
  ;(window as any).__vmdeFlowchartAfterDraw = (el: HTMLElement) =>
    applyFlowchartLabelHalo(window, el)
  // ECharts follows the content-theme palette too (task 90). Installs the resolver the patched
  // chartRender reads on init; no diagrams → harmless.
  applyEchartsTheme(
    window,
    resolveEchartsTheme(
      msg.options?.echartsTheme,
      msg.options?.contentTheme,
      msg.theme === 'dark' ? 'dark' : 'light',
      readVscodePalette(window),
      accessibilityPalette,
    ),
  )
  // Link-open policy (task 62): Ctrl/Cmd+click vs plain-click follow. Applied live
  // here (and on config-changed) so the IR/WYSIWYG patches + fixLinkClick agree.
  applyLinkOpenSetting(msg.options?.linkOpenWithModifier)
  // Task 733 / 036 D-18: the IR-owned Undo/Redo chords (validated, swapped whole).
  applyUndoRedoKeys(msg.options?.undoRedoKeys)
  // Task 392 — paste-a-URL-as-a-link, on by default and switchable off.
  applyPasteUrlSetting(msg.options?.pasteUrlAsLink)
  // Task 218 — a change to vmde.paste.csvFormat must take effect without a reopen, exactly like
  // the URL-paste toggle above.
  applyPasteCsvSetting(msg.options?.pasteCsvAsTable)
  // Task 243 — which heading-slug flavor `#fragment` anchor links resolve against.
  applySlugifyModeSetting(msg.options?.slugifyMode)
  // Debounced edit→host serialize controller (task 152 item 1, edit-sync.ts). It owns
  // the incremental-IR serialize (task 69), the busy-cursor idle path (task 68), the
  // synchronous save flush (task 58) and the status-bar doc-mode report. Suppressed while
  // an extension-update / streaming is in flight (a partial getValue() would post a
  // truncated document) — the flags live on sessionState, so they're read through a getter.
  sessionState.editSync?.dispose()
  sessionState.deltaSync = null
  // Task 733: one text model per editor instance, beside the edit-sync controller it shadows.
  sessionState.modelSession?.dispose()
  const modelSession = createModelSession({
    win: window,
    getRoot: servedRoot,
    // Task 733 / 015: the Source root the Source model describes.
    getSourceRoot: () => (window.vditor as any)?.vditor?.sv?.element ?? null,
    getLute: () => (window.vditor as any)?.vditor?.lute ?? null,
    getMode: () => window.vditor?.getCurrentMode?.() ?? null,
    isPreviewShowing: () => previewShowing(),
    isStreaming: () => sessionState.streaming,
    isComposing: () => modeComposingLock() || isCompositionActive(),
    e2e: Boolean((window as any).__vmdeE2EReadiness),
    countFallbackPublication,
    requestAnimationFrame: (cb) => window.requestAnimationFrame(cb),
    cancelAnimationFrame: (handle) => window.cancelAnimationFrame(handle),
    now: () => performance.now(),
    setTimeout: (cb, ms) => window.setTimeout(cb, ms),
    clearTimeout: (handle) => window.clearTimeout(handle),
    inViewport: (el) => {
      const rect = el.getBoundingClientRect()
      return rect.bottom >= 0 && rect.top <= window.innerHeight
    },
    // Task 733 / 036: the host's replay-pair answers mark Find's records. B0: the replay control posts
    // (`replay-abandon`, `replay-query`, `host-state-query`) replace the abandon sender.
    confirmExactHistory,
    evictExactHistory,
    postReplay: (message) => window.vscode?.postMessage(message),
  })
  sessionState.modelSession = modelSession
  observeHostWriteRequests()
  const isComposing = (): boolean =>
    modeComposingLock() || isCompositionActive()
  sessionState.editSync = createEditSync({
    modelSession,
    isComposing,
    // Task 643: while the edit view is deferred the edit DOM is empty, so nothing may be posted.
    isSuppressed: () =>
      sessionState.applyingExtensionUpdate ||
      sessionState.streaming ||
      sessionState.deferredEditView !== null,
    setApplying: (value) => {
      sessionState.applyingExtensionUpdate = value
    },
    docMode: { cvActive, streamActive, docChars },
    incrementalSeed: msg.incrementalSeed,
    initialMarkdown: msg.content,
    deferTypingPost: () =>
      sessionState.autoWrapPending && innerVditor()?.currentMode === 'ir',
    hostRevision: () => sessionState.hostRevision,
  })
  // Task 733 (007-B): the delta publisher is created by edit-sync (its whole-text fallback is edit-sync's
  // own post) and shared with the router, which hands it the host messages that concern deltas.
  sessionState.deltaSync = sessionState.editSync?.deltaSync ?? null
  // Task 733 / 036 (step C, fix design 2.6): the replay publishes typing and reserved moves through it.
  modelSession.bindReplaySync(sessionState.deltaSync ?? undefined)
  // Task 733 / 015 (D-8): the Source feed of this session, in its own slot (the IR feed is provided in
  // finish-init); a new init replaces it.
  if (sessionState.editSync)
    provideSourceUnitFeed(
      window,
      createSourceUnitFeed(modelSession, sessionState.editSync, {
        isComposing,
        root: () => (window.vditor as any)?.vditor?.sv?.element ?? null,
      }),
    )
  const defaultOptions = buildVditorOptions(msg)
  // Task 188 gives persisted SV its own direct streaming path. WYSIWYG remains session-forced to
  // IR because only IR and SV have chunked renderers; preserve that preference across this session
  // exactly as task 187 did for every non-IR mode.
  const { streamInSV, forceToIR } = streamModeDecision(
    streamActive,
    defaultOptions.mode,
  )
  if (forceToIR) {
    setPersistModeOverride(defaultOptions.mode)
    defaultOptions.mode = 'ir'
  }
  // Task 651: the host's `openInPreview` says Preview was left on and no explicit mode applies. That
  // value is profile-wide and read at editor open, so a re-init inside a running editor must keep
  // THIS editor's own state instead (another editor's toggle must not move it): capture it before
  // destroy() rebuilds the toolbar. A first init follows the host flag. An explicit `preview` rule
  // is handled separately below and is not affected.
  const reopenRememberedPreview = window.vditor
    ? previewShowing()
    : msg.options?.openInPreview === true
  if (window.vditor) {
    vditor.destroy()
    // `Window.vditor` is typed non-nullable (vscode-api.ts) — true for the whole session except
    // this one transient tick between destroy() and the reconstruction below, which re-assigns
    // it through the same `any` bridge two lines down (source vs dist Vditor identity mismatch).
    ;(window as any).vditor = null
  }
  // Large documents are streamed in chunk-by-chunk (task 49) instead of handed to
  // Vditor whole — one monolithic Md2VditorIRDOM(fullDoc) blocks the editor for
  // seconds. When streaming, construct empty and fill in after() via streamRenderIR.
  // Task 643: a Preview-first open (a preview rule or a remembered Preview) builds no edit view at
  // any size, so it never streams one: the shell is constructed empty and Preview renders the text.
  const openPreviewFirst = shouldOpenPreviewFirst(
    msg.options,
    reopenRememberedPreview,
  )
  const willStream = streamActive && !openPreviewFirst
  // Task 735: IR and WYSIWYG documents above one slice unit are built in slices from after().
  const sliceMode = sliceModeOf(defaultOptions.mode ?? 'ir')
  const willSlice =
    !willStream &&
    !openPreviewFirst &&
    typeof msg.content === 'string' &&
    shouldSlice(msg.content, defaultOptions.mode ?? 'ir')
  // Constructed from `vditor/src` (we bundle from source); the global is typed from the
  // published `vditor` (dist) types — cast across the two identities at the assignment.
  ;(window as any).vditor = new Vditor('app', {
    width: '100%',
    height: '100%',
    minHeight: '100%',
    lang,
    // The host injects the Vditor i18n bundle as a <script> before main.js, so
    // window.VditorI18n is already set here. Passing it inline makes Vditor build
    // the editor (toolbar included) synchronously in the constructor instead of
    // waiting on its own async i18n fetch — so the toolbar is available for the
    // overlay clone immediately. Falls back to Vditor's async load if it's absent.
    i18n: (window as any).VditorI18n,
    value: willStream || openPreviewFirst || willSlice ? '' : msg.content,
    mode: 'ir',
    cache: { enable: false },
    // Opt-in: the counter recomputes on every keystroke (perf cost on large docs).
    // Word count lives in the VS Code status bar (next to reading time), not in
    // the editor — Vditor's own counter is off.
    counter: { enable: false },
    toolbar:
      msg.options?.showToolbar === false
        ? []
        : createToolbar({ wikiEnabled: Boolean(msg.wiki?.enabled) }),
    toolbarConfig: { pin: true },
    ...defaultOptions,
    // Large-doc responsiveness (perf C2): widen Vditor's reserialise/undo idle
    // window for big files so the multi-second full-document markdown serialise
    // (Lute, super-linear) fires only after a real idle instead of mid-edit. Set
    // from the initial content size; small docs keep the snappy default.
    // Constructed in IR (incremental serialize → snappy default). Kept mode-aware at
    // runtime by syncUndoDelay: only WYSIWYG widens on large docs (still a full serialize).
    undoDelay: undoDelayForContentLength(
      typeof msg.content === 'string' ? msg.content.length : 0,
      'ir',
    ),
    // Capture Tab so it indents/inserts instead of falling through to the browser
    // (which moves focus to the next tabbable element / the host iframe and scrolls
    // the view away). Vditor only handles Tab when `options.tab` is set; it was
    // unset, so Tab escaped focus. A literal tab keeps round-trips clean.
    tab: '\t',
    // IR link UX (task 62): Ctrl/Cmd+click follows the link (the modifier gate is
    // in the patched IR source — fixIrLinkClick), plain click edits. The patched
    // handler only reaches link.click on a modifier click, so this just opens.
    link: {
      click: (markerEl: Element) =>
        openLinkFromMarker(markerEl, (m) => {
          // Task 243 — same as fixLinkClick's real-<a> path: a bare `#fragment` IR marker
          // resolves + scrolls in-process (never posted to the host) before falling through
          // to the normal open-link post for every other href shape.
          if (
            m.command === 'open-link' &&
            tryScrollToSameDocAnchor(m.href, window.vditor)
          ) {
            return
          }
          vscode.postMessage(m)
        }),
    },
    hint: {
      parse: false,
      extend: [
        createSnippetHintExtension((markdown) => {
          const inner = innerVditor()
          if (!inner) return markdown
          if (inner.currentMode === 'sv') return escapeSnippetSource(markdown)
          const lute = inner.lute as typeof inner.lute & {
            SpinVditorDOM(value: string): string
            SpinVditorIRDOM(value: string): string
          }
          return inner.currentMode === 'wysiwyg'
            ? lute.SpinVditorDOM(markdown)
            : lute.SpinVditorIRDOM(markdown)
        }),
        ...(msg.wiki?.enabled
          ? ([
              {
                key: '[[',
                hint(value: string) {
                  // Task 636: keys still loading -> one non-insertable row (guarded in the
                  // after-mount wiring below); re-run by the `wiki-update` handler.
                  if (!sessionState.wikiKeysKnown)
                    return [wikiLoadingHintItem(t('wikiLoadingPages'))]
                  const pages =
                    sessionState.wikiDisplayNames.size > 0
                      ? sessionState.wikiDisplayNames
                      : sessionState.wikiKnownPages
                  return [
                    ...wikiHintItems(value, pages),
                    ...wikiAliasHintItems(value, sessionState.wikiAliases),
                  ]
                },
              },
              {
                // Editable wiki chips deliberately carry a trailing ZWSP caret landing. When a
                // completion follows one, Vditor's IR input leaves the marker plus one `[` after
                // the user types the second `[` (the atomic chip boundary consumes the first).
                // Treat that shape as the hint key and restore one real separator on fill.
                key: '\u200B[',
                hint(value: string) {
                  if (!sessionState.wikiKeysKnown)
                    return [wikiLoadingHintItem(t('wikiLoadingPages'))]
                  const pages =
                    sessionState.wikiDisplayNames.size > 0
                      ? sessionState.wikiDisplayNames
                      : sessionState.wikiKnownPages
                  return [
                    ...wikiHintItems(value, pages, ' '),
                    ...wikiAliasHintItems(value, sessionState.wikiAliases, ' '),
                  ]
                },
              },
            ] as Array<{
              key: string
              hint: (value: string) => Array<{ html: string; value: string }>
            }>)
          : []),
      ],
    },
    // Vditor 3.11.x calls this optional hook unconditionally while rendering
    // the wysiwyg toolbar; without it the editor throws on init and never
    // finishes (window.vditor stays undefined, table panel never mounts).
    // We use it to add a callout TYPE picker to the blockquote popover (the
    // floating ∧ ∨ 🗑 panel) — like a code block's language field.
    customWysiwygToolbar: (type: string, popover: HTMLElement) =>
      calloutWysiwygToolbar(type, popover),
    // biome-ignore lint/complexity/noExcessiveCognitiveComplexity: post-mount wiring for every non-visual helper that needs the full editor DOM (wiki/caret/theme/diagram runtime, …); pre-existing (task 469 baseline)
    after() {
      // Task 643: the edit modes render their content in the constructor; it is painted by the second
      // frame from here.
      recordAfterPaint('contentVisibleMs')
      // Task 733 (task 002): state for the Preview-only layout rules in main.css, installed first so
      // it is set in the same task as the surface it serves, before `openInPreview()` below runs.
      // `InnerVditor` does not type the root element; Vditor's `IVditor.element` is the `.vditor` div.
      const rootEl = (innerVditor() as { element?: HTMLElement } | null)
        ?.element
      const contentEl = rootEl?.querySelector<HTMLElement>(
        ':scope > .vditor-content',
      )
      if (contentEl)
        observers.set('source-pane-state', installSourcePaneState(contentEl))
      const wikiEnabled = Boolean(msg.wiki?.enabled)
      // Non-visual helpers that need the full editor DOM (finish-init.ts). Factored
      // out so the streaming path can run them once the whole document is streamed in;
      // this injects the observer registry + edit-sync report + resolved cdn.
      const finishDeps = (): Parameters<typeof runFinishInit>[1] => ({
        observers,
        cdn:
          sessionState.lastInitMsg?.cdn ||
          (window.vditor as any)?.options?.cdn ||
          '',
        reportDocMode: () => sessionState.editSync?.reportDocMode(),
        // Task 607: a missing exact source stays null; rendered bytes are never exact.
        // Task 643: a deferred edit view has no live source; Preview renders the held text.
        snapshotExactMarkdown: () =>
          sessionState.deferredEditView?.text ??
          sessionState.editSync?.snapshotExactMarkdown() ??
          null,
        // Task 700 (G2): the reconstruction also counts as deferred, so it registers no base.
        editViewDeferred: () =>
          sessionState.deferredEditView !== null || editViewReconstructing(),
        hostRevision: () => sessionState.hostRevision,
        ensureEditView,
        snapshotPair: () =>
          sessionState.editSync?.snapshotPair() ?? {
            exact: null,
            rendered: window.vditor.getValue(),
          },
        // Display consumers never flush typing to get authority (Undo grouping stays as is).
        acquireExactAuthority: () =>
          sessionState.editSync?.acquireExactAuthority({
            background: true,
          }),
        snapshotRevision: () => sessionState.editSync?.snapshotRevision(),
        markEditorChange: () => sessionState.editSync?.markEditorChange(),
        onHistoryTransition: () =>
          shadowGuard(modelSession, () => modelSession.onHistoryTransition()),
        flushHistoryInput: (options) =>
          sessionState.editSync?.flushHistoryInput(options) ?? false,
        equivalentToHost: (markdown) =>
          sessionState.editSync?.equivalentToHost(markdown) ?? false,
        historyText: () =>
          sessionState.editSync?.historyText() ?? window.vditor.getValue(),
        historySnapshotText: (mode, html) =>
          sessionState.editSync?.historySnapshotText(mode, html),
        // Task 607: the selection bubble and link popover are exact actions; see main.ts.
        setApplying: (value) => {
          if (value) sessionState.editSync?.setActionApplying(true)
          sessionState.applyingExtensionUpdate = value
          if (!value) sessionState.editSync?.setActionApplying(false)
        },
        // Task 630: the action variant settles typing first; `publish` is for trusted-input actions.
        acquireActionAuthority: (opts) =>
          sessionState.editSync?.acquireExactAuthority(opts) ??
          Promise.resolve(null),
        postExact: (markdown, opts) =>
          sessionState.editSync?.postExact(markdown, opts),
      })
      const finishInit = (startSeed = true) => {
        runFinishInit(msg, finishDeps())
        // Task 643: the seed describes an edit DOM; a deferred open starts it when that DOM is built.
        if (startSeed) sessionState.editSync?.startIncrementalSeed()
        // Task 733: the complete IR edit DOM is mounted (a streamed document only after `endStream`
        // cleared the streaming flag, which the session checks). A deferred open builds later.
        if (startSeed)
          shadowGuard(modelSession, () => modelSession.onEditDomComplete())
      }
      try {
        // Force the theme through setTheme at init (constructor options don't
        // reliably apply content/code theme — see applyVditorTheme).
        applyVditorTheme(msg.theme === 'dark' ? 'dark' : 'light')
        // Register wiki renderers on the lute instance BEFORE any content render, so
        // both the monolithic path and the streamed chunks (same lute) emit chips.
        // Populate the shared knownPages set (updated live by wiki-update).
        sessionState.wikiKnownPages.clear()
        sessionState.wikiDisplayNames.clear()
        // Task 636: an `init` without `pageKeys` means the host's scan is still running — the sets
        // stay empty because the keys are unknown, so chips must not read them as "missing".
        sessionState.wikiKeysKnown =
          wikiEnabled && Array.isArray(msg.wiki?.pageKeys)
        // `wikiEnabled` (Boolean(msg.wiki?.enabled)) already implies `msg.wiki` exists, but that's
        // not visible to control-flow narrowing through a separate boolean variable — `?.` here
        // re-establishes the same guard TS can actually track.
        if (wikiEnabled && msg.wiki?.pageKeys) {
          for (const k of msg.wiki.pageKeys as string[])
            sessionState.wikiKnownPages.add(k)
        }
        sessionState.wikiAliases = wikiEnabled
          ? validWikiAliasHints(msg.wiki?.aliases)
          : []
        if (wikiEnabled && msg.wiki?.displayNames) {
          for (const n of msg.wiki.displayNames as string[])
            sessionState.wikiDisplayNames.add(n)
        }
        setupCustomRenderer(window.vditor, {
          enabled: wikiEnabled,
          knownPages: wikiEnabled ? knownPagesWhenLoaded : undefined,
        })
        if (wikiEnabled) {
          setKnownPagesRef(knownPagesWhenLoaded)
          patchLuteSerialize(window.vditor)
          // Task 636: the `[[` loading row must not be insertable (Vditor's Hint cannot express that).
          guardWikiLoadingRow(innerVditor() as unknown as WikiHintHost | null)
        } else {
          // A re-init with wiki off must drop the previous editor's Escape listener.
          guardWikiLoadingRow(null)
        }

        // Task 733: the host text and epoch the model builds from. A deferred open only holds them.
        const hostText =
          options?.hostText === undefined
            ? // The host always sets the epoch of an init; the content-only retry has none, and its
              // `content` is not known to be the host bytes, so that init holds no host text.
              msg.epoch === undefined
              ? null
              : { text: msg.raw ?? msg.content, epoch: msg.epoch }
            : options.hostText
        if (hostText)
          shadowGuard(modelSession, () =>
            modelSession.onHostText(hostText.text, hostText.epoch),
          )
        if (openPreviewFirst) {
          // Task 643: no edit view and no stream. The text waits for the first switch to an edit
          // mode (ensureEditView); finishInit wires Preview hooks while the prerender overlay is
          // still up, then openInPreview renders synchronously so the overlay swaps directly to the
          // populated Preview pane with no empty-pane flash.
          beginDeferredEditView(msg.content, defaultOptions.mode ?? 'ir')
          recordOpenMetrics({ surface: 'preview' })
          finishInit(false)
          openInPreview({ syncRender: true })
          removePrerenderOverlay()
          bridgePrepaintScroll(false)
          return
        }

        if (willStream) {
          // Task 661: flow the toolbar now, in the task that built it. finishInit (rows and overflow)
          // only runs at the end of the stream, and the overlay goes at the first chunk, so without
          // this the live toolbar would show unflowed for the whole stream.
          installToolbarFlow(observers)
          // Large doc (task 49): stream it in chunk-by-chunk. Keep the instant-paint
          // overlay until the first chunk paints; hold the editor read-only and
          // suspend the edit→host sync (a partial getValue() would save a truncated
          // file) until the full document is in.
          sessionState.streaming = true
          const streamEl = streamInSV
            ? innerVditor()?.sv?.element
            : innerVditor()?.ir?.element
          // Read-only during the stream (avoids edit↔append races), but tag it so
          // our CSS cancels Vditor's [contenteditable=false] { opacity:.3 } fade —
          // the doc should look normal while it fills in, not greyed-out/disabled.
          streamEl?.setAttribute('contenteditable', 'false')
          streamEl?.classList.add('vmde-streaming')
          const endStream = () => {
            sessionState.streaming = false
            streamEl?.setAttribute('contenteditable', 'true')
            streamEl?.classList.remove('vmde-streaming')
            // The streamed DOM is a wholesale build → drop the IR cache (task 69).
            sessionState.editSync?.invalidate()
            // Task 646: replay an outside change that arrived during the stream.
            const deferred = sessionState.deferredHostUpdate
            sessionState.deferredHostUpdate = null
            // Through the window, because the router imports this module, not the reverse.
            if (deferred) window.postMessage(deferred, '*')
          }
          const stream = streamInSV ? streamRenderSV : streamRenderIR
          let helpersReady = false
          const finishHelpers = () => {
            if (helpersReady) return
            helpersReady = true
            finishInit()
          }
          stream(window.vditor, msg.content, {
            onFirstChunk: () => {
              // First chunk painted: drop the overlay, keep a (subtly different)
              // spinner going while the rest streams in, and bridge the prepaint
              // scroll into the (now mounting) editor — see bridgePrepaintScroll.
              removePrerenderOverlay()
              showStreamSpinner()
              bridgePrepaintScroll(true)
            },
            beforeFinalize: streamInSV ? finishHelpers : undefined,
            onMetrics: (metrics) => {
              if (streamInSV) {
                ;(window as any).__vmdeSVStreamMetrics = metrics
              }
            },
            onDone: () => {
              removeStreamSpinner()
              endStream()
              finishHelpers()
            },
          }).catch((error: unknown) => {
            // Fail closed: a partial stream must never become editable or enter normal writeback.
            // Restore the complete host-authoritative value first; if even that fails, leave the
            // partial surface locked with sessionState.streaming still suppressing edit sync.
            removeStreamSpinner()
            removePrerenderOverlay()
            reportError(
              error,
              streamInSV ? 'stream-render-sv' : 'stream-render-ir',
            )
            try {
              finishHelpers()
              window.vditor.setValue(msg.content)
              endStream()
            } catch (restoreError) {
              reportError(restoreError, 'stream-render-restore-authoritative')
            }
          })
          return
        }

        if (willSlice && sliceMode) {
          // Task 735: as for the stream, the toolbar flows in the task that built it (finishInit's own
          // call is then a no-op), and the overlay stays until the sliced build is complete.
          installToolbarFlow(observers)
          void runSlicedOpen({ msg, mode: sliceMode, finishDeps, modelSession })
          return
        }

        // Small doc: Vditor already rendered msg.content from the constructor. Swap
        // out the host overlay now, BEFORE the helpers, so a throw can't leave it up.
        removePrerenderOverlay()
        if (
          wikiEnabled &&
          typeof msg.content === 'string' &&
          msg.content.includes('[[')
        ) {
          // Re-render so wiki chips apply (constructor ran before setupCustomRenderer).
          sessionState.applyingExtensionUpdate = true
          try {
            vditor.setValue(msg.content)
          } finally {
            setTimeout(() => {
              sessionState.applyingExtensionUpdate = false
            }, 0)
          }
        }
        finishInit()
        recordOpenMetrics({ surface: defaultOptions.mode ?? 'ir' })
        recordAfterPaint('completeMs')
        // Bridge any prepaint scroll into the (fully rendered) editor.
        bridgePrepaintScroll(false)
        // Task 735: an outside change kept by a sliced build that this init replaced.
        replayDeferredHostUpdate()
      } finally {
        // Belt-and-suspenders for the non-streaming path: guarantee the overlay is
        // gone even if a helper threw. The streaming path manages it via hooks.
        if (!willStream && !willSlice) removePrerenderOverlay()
      }
    },
    input() {
      // Cheap signal (Vditor no longer serialises here — fixIrInputSerialize). The
      // serialize+post happens in the debounced onIdle. Suppressed while applying an
      // extension update / streaming (a partial doc would be posted).
      if (sessionState.applyingExtensionUpdate || sessionState.streaming) {
        return
      }
      const inner = innerVditor()
      const exactHistory =
        inner && hasRewrapDocumentHistoryTransition(inner)
          ? takeRewrapDocumentHistoryReplay(inner, window.vditor.getValue())
          : undefined
      if (exactHistory !== undefined) {
        // Task 607: a replay names the host text its record left, and a refused replay keeps
        // the DOM (rolling it back would change visible Undo behaviour).
        sessionState.editSync?.postExact(exactHistory.exact, {
          before: exactHistory.before,
          history: exactHistory.history,
          rollback: false,
        })
        return
      }
      sessionState.editSync?.schedule()
    },
    upload: {
      url: '/fuzzy', // 没有 url 参数粘贴图片无法上传 see: https://github.com/Vanessa219/vditor/blob/d7628a0a7cfe5d28b055469bf06fb0ba5cfaa1b2/src/ts/util/fixBrowserBehavior.ts#L1409
      // Split out to upload-handler.ts (task 191 §5.4) so the e2e harness drives the real
      // handler; it converts per vmde.image.* and posts a sanitized upload message.
      handler: createUploadHandler(() => sessionState.lastInitMsg?.options),
    },
  })
  // Vditor built its toolbar synchronously above (icons and all); surface it in
  // the instant-paint overlay now, while Lute is still loading (see helper).
  showRealToolbarInOverlay(openPreviewFirst)
  // Failsafe: after() normally drops the overlay in ~150 ms. But if the webview's
  // own Lute script never loads (network/resource failure), after() never fires
  // and the overlay would stay forever — a frozen, non-interactive teaser. Force
  // it gone after a generous grace period so a broken load degrades to the (empty)
  // editor the user can reload, instead of an indefinite hang. Idempotent no-op
  // on the normal path.
  // Task 735: a sliced build owns the overlay until its surface is complete; the failsafe must not
  // uncover a partial document (the build removes the overlay on every exit).
  setTimeout(() => {
    if (!buildLocked()) removePrerenderOverlay()
  }, 8000)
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

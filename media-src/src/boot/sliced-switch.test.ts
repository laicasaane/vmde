// @vitest-environment jsdom

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

const h = vi.hoisted(() => ({
  transfer: vi.fn(),
  capture: vi.fn(),
  replayHost: vi.fn(),
}))
vi.mock('vditor/src/ts/toolbar/EditMode', () => ({ setEditMode: vi.fn() }))
vi.mock('vditor/src/ts/util/processCode', () => ({
  processCodeRender: vi.fn(),
}))
vi.mock('vditor/src/ts/ir/process', () => ({ processAfterRender: vi.fn() }))
vi.mock('vditor/src/ts/wysiwyg/afterRenderEvent', () => ({
  afterRenderEvent: vi.fn(),
}))
vi.mock('vditor/src/ts/ui/initUI', () => ({ setPadding: vi.fn() }))
vi.mock('vditor/src/ts/util/toc', () => ({ renderToc: vi.fn() }))
vi.mock('vditor/src/ts/markdown/mathRender', () => ({ mathRender: vi.fn() }))
vi.mock('../nav/preview-scroll-preserve', () => ({
  captureEditScrollTransfer: h.capture,
}))
vi.mock('../util/webview-log', () => ({ reportError: vi.fn() }))
vi.mock('./deferred-edit-view', () => ({
  SLICE_MIN_CHARS: 4_000,
  shouldSlice: (text: string, mode: string) =>
    (mode === 'ir' || mode === 'wysiwyg') &&
    text.length > 4_000 &&
    text.length <= 500_000,
  sliceModeOf: (mode: string | undefined) =>
    mode === 'ir' || mode === 'wysiwyg' ? mode : null,
  replayDeferredHostUpdate: h.replayHost,
}))

import { abandonBuildLock, acquireBuildLock, buildLocked } from './build-gate'
import { sessionState } from './editor-session-state'
import {
  createSlicedSwitch,
  type SlicedSwitch,
  type SlicedSwitchDeps,
  type SwitchVditor,
} from './sliced-switch'
import { switchPending } from '../editing/switch-events'
import type { SwitchMetrics } from '../util/open-metrics'

// Task 735: the sliced IR <-> WYSIWYG switch with a fake Lute and a fake `setEditMode` that mirrors the
// patched one (`patchEditModeSliced`): a prebuilt call applies the mode only; any other call asks the
// hook and renders the text it returns (or the upstream "serialization").

const paragraphs = (count: number, word = 'para') =>
  Array.from(
    { length: count },
    (_, i) => `${word} ${i} ${'x'.repeat(60)}\n\n`,
  ).join('')
const TEXT = paragraphs(120)

const render = (markdown: string) =>
  markdown
    .split(/\n{2,}/)
    .filter((block) => block.trim() !== '')
    .map((block) => `<p data-block="0">${block.trim()}</p>`)
    .join('')

const metrics = (): SwitchMetrics =>
  (window as Window & { __vmdeSwitchMetrics?: SwitchMetrics })
    .__vmdeSwitchMetrics ?? {}

/** The upstream path of the fake `setEditMode`: false when the switch does not happen here. */
function renderWhole(v: SwitchVditor, type: string, event: Event): boolean {
  const taken = sliced.hook(v, type, event)
  if (taken === true || v.currentMode === type) return false
  const text = typeof taken === 'string' ? taken : 'UPSTREAM'
  wholeRenders.push(`${type}:${text.length}`)
  if (type !== 'sv')
    v[type as 'ir' | 'wysiwyg']!.element.innerHTML = render(text)
  return true
}

let vditor: SwitchVditor
let sliced: SlicedSwitch
let deps: SlicedSwitchDeps
let wholeRenders: string[]
let prebuiltCommits: string[]

function setup(oldText = TEXT) {
  document.body.innerHTML =
    '<div class="vditor-content"><div class="vditor-wysiwyg" style="display:none"><pre class="vditor-reset"></pre></div>' +
    '<div class="vditor-sv" style="display:none"></div>' +
    '<div class="vditor-ir" style="display:block"><pre class="vditor-reset"></pre></div></div>'
  const ir = document.querySelector<HTMLElement>('.vditor-ir > pre')!
  const wysiwyg = document.querySelector<HTMLElement>('.vditor-wysiwyg > pre')!
  ir.innerHTML = render(oldText)
  ir.style.padding = '10px 35px'
  vditor = {
    currentMode: 'ir',
    lute: { Md2VditorIRDOM: render, Md2VditorDOM: render },
    ir: { element: ir },
    wysiwyg: { element: wysiwyg },
  }
  ;(window as unknown as { vditor: unknown }).vditor = { vditor }
  wholeRenders = []
  prebuiltCommits = []
  let clock = 0
  deps = {
    setEditMode: (target, type, event) => {
      const v = target as SwitchVditor
      const prebuilt = v.vmdePrebuilt === type
      v.vmdePrebuilt = undefined
      if (prebuilt) prebuiltCommits.push(type)
      else if (!renderWhole(v, type, event)) return
      for (const mode of ['ir', 'wysiwyg'] as const)
        v[mode]!.element.parentElement!.style.display =
          mode === type ? 'block' : 'none'
      v.currentMode = type
    },
    wholeText: vi.fn(() => TEXT),
    yieldTask: () => new Promise((resolve) => setTimeout(resolve, 0)),
    nextFrame: () => Promise.resolve(),
    renderPreview: vi.fn(),
    now: () => (clock += 10),
  }
  sliced = createSlicedSwitch(deps)
  sessionState.editSync = {
    switchText: vi.fn(() => ({ text: TEXT, source: 'proof' as const })),
    noteSurfaceText: vi.fn(),
  } as never
}

const click = (type: string) =>
  sliced.hook(vditor, type, new MouseEvent('click'))

beforeEach(() => {
  vi.useFakeTimers()
  h.capture.mockReturnValue(h.transfer)
})
afterEach(() => {
  abandonBuildLock()
  vi.runOnlyPendingTimers()
  vi.useRealTimers()
  vi.clearAllMocks()
  sessionState.editSync = null
  sessionState.streaming = false
  sessionState.surfaceBuilding = false
})

describe('sliced IR <-> WYSIWYG switch', () => {
  it('keeps the whole path for a small surface and takes no text', () => {
    setup(paragraphs(3))
    expect(click('wysiwyg')).toBeUndefined()
    expect(sessionState.editSync?.switchText).not.toHaveBeenCalled()
  })

  it('declines Source and the same mode', () => {
    setup()
    expect(click('sv')).toBeUndefined()
    expect(click('ir')).toBeUndefined()
  })

  it('builds under the cover, commits with the prebuilt flag and releases after the settle', async () => {
    setup()
    vditor.wysiwyg!.element.innerHTML = '<p>the last visit</p>'
    expect(click('wysiwyg')).toBe(true)
    // Never laid out under the cover.
    expect(vditor.wysiwyg!.element.childElementCount).toBe(0)
    const oldWrapper = vditor.ir!.element.parentElement!
    const newWrapper = vditor.wysiwyg!.element.parentElement!
    expect(buildLocked()).toBe(true)
    expect(switchPending()).toBe(true)
    expect(oldWrapper.classList).toContain('vmde-switch-old')
    expect(oldWrapper.style.marginLeft).toBe('0px')
    // A custom property would restyle every descendant of the old surface.
    expect(oldWrapper.style.cssText).not.toContain('--')
    expect(newWrapper.classList).toContain('vmde-switch-new')
    expect(newWrapper.getAttribute('aria-hidden')).toBe('true')
    expect(vditor.currentMode).toBe('ir')

    await vi.runAllTimersAsync()

    expect(prebuiltCommits).toEqual(['wysiwyg'])
    expect(wholeRenders).toEqual([])
    expect(vditor.currentMode).toBe('wysiwyg')
    expect(vditor.wysiwyg!.element.children).toHaveLength(120)
    expect(vditor.wysiwyg!.element.style.padding).toBe('10px 35px')
    expect(h.capture).toHaveBeenCalledWith('wysiwyg')
    // The fake focus left no caret, as the decorated front matter does.
    const caret = document.getSelection()?.getRangeAt(0)
    expect(caret?.startContainer).toBe(
      vditor.wysiwyg!.element.firstElementChild!.firstChild,
    )
    expect(caret?.startOffset).toBe(0)
    expect(h.transfer).toHaveBeenCalledOnce()
    expect(oldWrapper.className).toBe('vditor-ir')
    expect(oldWrapper.style.marginLeft).toBe('')
    expect(newWrapper.className).toBe('vditor-wysiwyg')
    expect(buildLocked()).toBe(false)
    expect(switchPending()).toBe(false)
    expect(sessionState.editSync?.noteSurfaceText).toHaveBeenCalledWith(TEXT)
    expect(h.replayHost).toHaveBeenCalledOnce()
    expect(metrics()).toMatchObject({
      from: 'ir',
      to: 'wysiwyg',
      plan: 'sliced',
      switchTextSource: 'proof',
      outcome: 'committed',
    })
    expect(metrics().tasks).toBeGreaterThan(1)
  })

  it('ignores the same target during the build and cancels on the old mode', async () => {
    setup()
    click('wysiwyg')
    await vi.advanceTimersByTimeAsync(0)
    expect(click('wysiwyg')).toBe(true)
    expect(click('ir')).toBe(true)
    expect(buildLocked()).toBe(false)
    expect(switchPending()).toBe(false)
    expect(vditor.ir!.element.parentElement!.className).toBe('vditor-ir')
    await vi.runAllTimersAsync()
    expect(prebuiltCommits).toEqual([])
    expect(vditor.currentMode).toBe('ir')
    expect(metrics().outcome).toBe('cancelled')
  })

  it('ends the switch when a step after the commit throws', async () => {
    setup()
    h.transfer.mockImplementationOnce(() => {
      throw new Error('measure')
    })
    click('wysiwyg')
    await vi.runAllTimersAsync()
    expect(vditor.currentMode).toBe('wysiwyg')
    expect(vditor.ir!.element.parentElement!.className).toBe('vditor-ir')
    expect(buildLocked()).toBe(false)
    expect(sessionState.editSync?.noteSurfaceText).toHaveBeenCalledWith(TEXT)
  })

  it('applies a mode chosen while the committed switch settles, once the gate opens', async () => {
    setup()
    click('wysiwyg')
    while (vditor.currentMode === 'ir') await vi.advanceTimersByTimeAsync(1)
    expect(buildLocked()).toBe(true)
    expect(click('ir')).toBe(true)
    expect(vditor.currentMode).toBe('wysiwyg')
    await vi.runAllTimersAsync()
    expect(prebuiltCommits).toEqual(['wysiwyg', 'ir'])
    expect(vditor.currentMode).toBe('ir')
    expect(buildLocked()).toBe(false)
  })

  it('Source during the build cancels and leaves the switch to the whole path', async () => {
    setup()
    click('wysiwyg')
    await vi.advanceTimersByTimeAsync(0)
    expect(click('sv')).toBeUndefined()
    expect(buildLocked()).toBe(false)
    await vi.runAllTimersAsync()
    expect(prebuiltCommits).toEqual([])
  })

  it('a planned whole render takes the whole path with the text already taken', () => {
    setup()
    const withDefs = `${TEXT}[^1]: note\n`
    vi.mocked(sessionState.editSync!.switchText).mockReturnValue({
      text: withDefs,
      source: 'model',
    })
    expect(click('wysiwyg')).toBe(withDefs)
    expect(buildLocked()).toBe(false)
    expect(metrics()).toMatchObject({ plan: 'whole', wholeReason: 'defs' })
  })

  it('serializes the old surface once when no cheap source answers', async () => {
    setup()
    vi.mocked(sessionState.editSync!.switchText).mockReturnValue(null)
    expect(click('wysiwyg')).toBe(true)
    expect(deps.wholeText).toHaveBeenCalledOnce()
    expect(metrics().switchTextSource).toBe('whole')
    await vi.runAllTimersAsync()
    expect(prebuiltCommits).toEqual(['wysiwyg'])
  })

  it('falls back to the whole path from the same text when the build fails', async () => {
    setup()
    vditor.lute = {
      Md2VditorIRDOM: render,
      Md2VditorDOM: () => {
        throw new Error('lute')
      },
    }
    click('wysiwyg')
    await vi.runAllTimersAsync()
    expect(prebuiltCommits).toEqual([])
    expect(wholeRenders).toEqual([`wysiwyg:${TEXT.length}`])
    expect(vditor.currentMode).toBe('wysiwyg')
    expect(buildLocked()).toBe(false)
    expect(vditor.ir!.element.parentElement!.className).toBe('vditor-ir')
    expect(metrics().outcome).toBe('fallback')
  })

  it('a newer lock supersedes the build: no commit, no release of the newer owner', async () => {
    setup()
    click('wysiwyg')
    await vi.advanceTimersByTimeAsync(0)
    const newer = acquireBuildLock(null)
    await vi.runAllTimersAsync()
    expect(prebuiltCommits).toEqual([])
    expect(newer.current).toBe(true)
    expect(switchPending()).toBe(false)
    expect(vditor.ir!.element.parentElement!.className).toBe('vditor-ir')
    newer.abandon()
  })

  it('declines while another build or an outside update owns the editor', () => {
    setup()
    sessionState.applyingExtensionUpdate = true
    try {
      expect(click('wysiwyg')).toBeUndefined()
    } finally {
      sessionState.applyingExtensionUpdate = false
    }
  })
})

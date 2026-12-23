// @vitest-environment jsdom
// Task 735 — a whole-text host update in slices (sliced-update.ts).
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

const h = vi.hoisted(() => ({
  build: vi.fn(),
  replay: vi.fn(),
  reset: vi.fn(),
  restore: vi.fn(),
  inner: { value: null as unknown },
}))
vi.mock('./deferred-edit-view', () => ({
  buildSlicedSurface: h.build,
  replayDeferredHostUpdate: h.replay,
  resetHistory: h.reset,
  shouldSlice: (text: string, mode: string) =>
    mode !== 'sv' && text.length > 10,
  sliceModeOf: (mode: string) => (mode === 'sv' ? null : mode),
}))
vi.mock('../editing/caret-preserve', () => ({
  captureCaretAndScroll: () => h.restore,
}))
vi.mock('../util/inner-vditor', () => ({ innerVditor: () => h.inner.value }))
vi.mock('../editing/undo-boundaries', () => ({
  disarmAfterRenderUndoEntry: vi.fn(),
}))

import { abandonBuildLock } from './build-gate'
import { sessionState } from './editor-session-state'
import { renderHostUpdateInSlices } from './sliced-update'

const TEXT = 'a long enough text\n'
const order: string[] = []
const session = {
  onHostText: vi.fn(() => order.push('model:host-text')),
  onEditDomComplete: vi.fn(() => order.push('model:build')),
}
const update = () => ({
  content: TEXT,
  hostText: `${TEXT}raw`,
  epoch: 3,
  rendered: vi.fn(() => {
    order.push(`rendered:streaming=${sessionState.streaming}`)
  }),
  shown: vi.fn(() => order.push('shown')),
})
let release: (status: string) => void

beforeEach(() => {
  vi.useFakeTimers()
  order.length = 0
  const root = document.createElement('pre')
  document.body.replaceChildren(root)
  h.inner.value = { currentMode: 'ir', ir: { element: root } }
  h.build.mockImplementation(() => {
    order.push('build')
    return new Promise((resolve) => {
      release = (status) => resolve({ status })
    })
  })
  sessionState.modelSession = session as never
  h.reset.mockImplementation(() => order.push('history-reset'))
  sessionState.editSync = {
    noteSurfaceText: vi.fn(() => order.push('proof')),
  } as never
  sessionState.lastInitMsg = { content: 'the text of the open' } as never
})
afterEach(() => {
  abandonBuildLock()
  vi.runOnlyPendingTimers()
  vi.useRealTimers()
  vi.clearAllMocks()
  sessionState.modelSession = null as never
  sessionState.editSync = null
  sessionState.lastInitMsg = null as never
})

describe('sliced host update', () => {
  it('leaves small texts and Source to the whole path', () => {
    expect(renderHostUpdateInSlices({ ...update(), content: 'short' })).toBe(
      false,
    )
    h.inner.value = { currentMode: 'sv' }
    expect(renderHostUpdateInSlices(update())).toBe(false)
    expect(sessionState.surfaceBuilding).toBe(false)
  })

  it('keeps every reader off the mixed surface, then hands it over in order', async () => {
    const change = update()
    expect(renderHostUpdateInSlices(change)).toBe(true)
    // The model leaves its old text before the first block changes; nothing is read or posted meanwhile.
    expect(order).toEqual(['model:host-text', 'build'])
    expect(session.onHostText).toHaveBeenCalledWith(`${TEXT}raw`, 3)
    expect(sessionState.streaming).toBe(true)
    expect(sessionState.lastInitMsg?.content).toBe(TEXT)
    release('complete')
    await vi.runAllTimersAsync()
    // A rollback comes after the history reset; the proof is last, after the decorators' writes.
    expect(order.slice(2)).toEqual([
      'rendered:streaming=false',
      'model:build',
      'history-reset',
      'shown',
      'proof',
    ])
    expect(h.reset).toHaveBeenCalledOnce()
    expect(h.restore).toHaveBeenCalledWith({ scroll: true })
    expect(sessionState.editSync?.noteSurfaceText).toHaveBeenCalledWith(TEXT)
    expect(sessionState.surfaceBuilding).toBe(false)
    expect(h.replay).toHaveBeenCalledOnce()
  })

  it('leaves the scroll position to a user who scrolled meanwhile', async () => {
    renderHostUpdateInSlices(update())
    window.dispatchEvent(new Event('wheel'))
    release('complete')
    await vi.runAllTimersAsync()
    expect(h.restore).toHaveBeenCalledWith({ scroll: false })
  })

  it('keeps a surface locked whose build and whole render both failed', async () => {
    const change = update()
    renderHostUpdateInSlices(change)
    release('failed')
    await vi.runAllTimersAsync()
    expect(change.rendered).not.toHaveBeenCalled()
    expect(sessionState.streaming).toBe(true)
  })

  it('stops when a newer init takes the editor', async () => {
    const change = update()
    renderHostUpdateInSlices(change)
    abandonBuildLock()
    release('superseded')
    await vi.runAllTimersAsync()
    expect(change.rendered).not.toHaveBeenCalled()
    expect(h.restore).not.toHaveBeenCalled()
    expect(h.replay).not.toHaveBeenCalled()
  })
})

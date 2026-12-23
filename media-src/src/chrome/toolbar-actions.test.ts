// @vitest-environment jsdom
import {
  afterEach,
  beforeAll,
  beforeEach,
  describe,
  expect,
  it,
  vi,
} from 'vitest'

const h = vi.hoisted(() => ({ markModeReady: vi.fn(), announce: vi.fn() }))
vi.mock('../util/vscode-api', () => ({}))
vi.mock('../testing/e2e-readiness', () => ({ markModeReady: h.markModeReady }))
vi.mock('../util/screen-reader', () => ({ announce: h.announce }))

import {
  handleToolbarClick,
  persistAndReportMode,
  setPersistModeOverride,
} from './toolbar-actions'

// Task 735: a mode switch persists and reports its mode at its commit, not 500 ms after the click.
describe('toolbar mode persistence', () => {
  const post = vi.fn()
  const state = { mode: 'ir' }
  beforeAll(() => {
    document.body.innerHTML =
      '<div class="vditor-toolbar"><button data-mode="ir">I</button><button data-mode="wysiwyg">W</button></div>'
    ;(globalThis as unknown as { vscode: unknown }).vscode = {
      postMessage: post,
    }
    ;(globalThis as unknown as { vditor: unknown }).vditor = {
      vditor: {
        get currentMode() {
          return state.mode
        },
      },
    }
    handleToolbarClick()
  })
  beforeEach(() => {
    vi.useFakeTimers()
    state.mode = 'ir'
  })
  afterEach(() => {
    vi.useRealTimers()
    vi.clearAllMocks()
    setPersistModeOverride(null)
  })

  const click = (mode: string) =>
    document
      .querySelector(`[data-mode="${mode}"]`)
      ?.dispatchEvent(new MouseEvent('click', { bubbles: true }))

  it('a switching click posts nothing by itself', () => {
    click('wysiwyg')
    vi.advanceTimersByTime(1000)
    expect(post).not.toHaveBeenCalled()
  })

  it('the current mode choice keeps the delayed save and clears the streamed-open forcing', () => {
    setPersistModeOverride('wysiwyg')
    click('ir')
    vi.advanceTimersByTime(500)
    expect(post).toHaveBeenCalledWith({
      command: 'save-options',
      options: { mode: 'ir' },
    })
  })

  it('persistAndReportMode saves and reports the applied mode', () => {
    state.mode = 'wysiwyg'
    persistAndReportMode()
    expect(post).toHaveBeenCalledWith({
      command: 'save-options',
      options: { mode: 'wysiwyg' },
    })
    expect(post).toHaveBeenCalledWith({
      command: 'editorMode',
      mode: 'wysiwyg',
    })
    expect(h.markModeReady).toHaveBeenCalledWith('wysiwyg')
    expect(h.announce).toHaveBeenCalledWith('Editing mode: WYSIWYG')
  })
})

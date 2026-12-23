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

// The debounced keystroke→host serialize (createEditSync) is the corruption-critical core
// of the save path: a missed post loses the edit, a post while suppressed (mid stream /
// extension update) saves a truncated document, and a flush that trusts the incremental
// cache without auditing it could persist a drifted document. None of this had unit
// coverage (task 190 P0). Collaborators that touch the real Vditor/DOM/host are mocked;
// the debounce, incremental serializer and tuning stay REAL (they own their own tests).
const h = vi.hoisted(() => ({
  inner: null as {
    ir?: { element?: HTMLElement }
    options?: { undoDelay?: number }
    lute?: { VditorIRDOM2Md(html: string): string }
  } | null,
  activeEl: null as { textContent: string } | null,
  setBusyCursor: vi.fn(),
  nextPaint: vi.fn(() => Promise.resolve()),
  logToHost: vi.fn(),
}))
vi.mock('../util/inner-vditor', () => ({ innerVditor: () => h.inner }))
vi.mock('../util/source-map', () => ({ activeModeElement: () => h.activeEl }))
vi.mock('../chrome/busy-cursor', () => ({
  setBusyCursor: h.setBusyCursor,
  nextPaint: h.nextPaint,
}))
vi.mock('../util/webview-log', () => ({ logToHost: h.logToHost }))

import type { DeltaSessionPort, PrepareResult } from './delta-sync'
import type { ApplyOutcome } from './model-session'
import { createEditSync } from './edit-sync'
import { applyBareUrls } from '../links/bare-url-decorate'
import { sourceComplexitySignature } from '../../../src/shared/incremental-admission'
import { createRealLute, type RealLute } from '../testing/real-lute'
import { insertWrapHint, stripWrapHints } from '../util/wrap-hint-mark'

// Build an IR element with `n` top-level block children (drives the task-69 incremental gate:
// ≥700 blocks in IR mode → incremental serialize; below → plain getValue()).
function irElement(n: number, nested = false): HTMLElement {
  const el = document.createElement('div')
  for (let i = 0; i < n; i++) {
    const paragraph = document.createElement('p')
    paragraph.setAttribute('data-block', '0')
    if (nested)
      paragraph.innerHTML =
        `<strong>block ${i}</strong><em>rich</em>` +
        '<a href="./note.md">link</a><code>code</code>'
    el.appendChild(paragraph)
  }
  return el
}

interface Opts {
  mode?: string
  blocks?: number
  getValue?: () => string
  serialize?: (html: string) => string
  suppressed?: boolean
  textLen?: number
  nested?: boolean
  seed?: boolean
  initialMarkdown?: string
  deferTypingPost?: () => boolean
  now?: () => number
  hostRevision?: () => number | undefined
  isComposing?: () => boolean
  modelSession?: NonNullable<
    Parameters<typeof createEditSync>[0]['modelSession']
  >
}

function boot(o: Opts = {}) {
  const post = vi.fn()
  const value = o.getValue ?? (() => 'MD')
  h.inner = {
    ir: { element: irElement(o.blocks ?? 2, o.nested) },
    options: { undoDelay: 800 },
    lute: { VditorIRDOM2Md: o.serialize ?? (() => 'INCR') },
  }
  h.activeEl = { textContent: 'x'.repeat(o.textLen ?? 10) }
  const vd = { getValue: value, getCurrentMode: () => o.mode ?? 'ir' }
  ;(globalThis as unknown as { vscode: unknown }).vscode = { postMessage: post }
  ;(globalThis as unknown as { vditor: unknown }).vditor = vd
  ;(window as unknown as { vditor: unknown }).vditor = vd
  const es = createEditSync({
    isSuppressed: () => o.suppressed ?? false,
    docMode: {
      cvActive: false,
      streamActive: false,
      docChars: o.nested ? 94_533 : 123,
    },
    initialMarkdown: o.initialMarkdown,
    modelSession: o.modelSession,
    isComposing: o.isComposing,
    deferTypingPost: o.deferTypingPost,
    now: o.now,
    hostRevision: o.hostRevision,
    ...(o.seed
      ? {
          incrementalSeed: {
            markdown: h.inner.ir!.element!.innerHTML,
            source: {
              chars: 94_533,
              lines: 2_253,
              blockHints: o.blocks ?? 2,
              listItems: 0,
              tableRows: 0,
              inlineRich: (o.blocks ?? 2) * 4,
              fencedBlocks: 0,
            },
            reason: 'source-structure' as const,
            hostMs: 398.4,
          },
        }
      : {}),
  })
  const edits = () => post.mock.calls.filter((c) => c[0]?.command === 'edit')
  const docModes = () =>
    post.mock.calls.filter((c) => c[0]?.command === 'docMode')
  return { es, post, edits, docModes }
}

describe('createEditSync', () => {
  beforeEach(() => {
    vi.useFakeTimers()
    vi.stubGlobal('requestAnimationFrame', (callback: FrameRequestCallback) =>
      window.setTimeout(() => callback(performance.now()), 0),
    )
    vi.stubGlobal('cancelAnimationFrame', (id: number) => clearTimeout(id))
  })
  afterEach(() => {
    vi.useRealTimers()
    vi.unstubAllGlobals()
    vi.clearAllMocks()
  })

  it('defers only the ordinary typing post while auto-wrap owns its proof attempt', async () => {
    let pending = true
    const getValue = vi.fn(() => 'typed')
    const { es, edits } = boot({ getValue, deferTypingPost: () => pending })
    es.markUserInput()
    es.schedule()
    await vi.advanceTimersByTimeAsync(250)
    expect(edits()).toHaveLength(0)
    expect(getValue).not.toHaveBeenCalled()
    pending = false
    es.resumeDeferredInput()
    await vi.advanceTimersByTimeAsync(250)
    expect(edits()).toHaveLength(1)
    expect(getValue).toHaveBeenCalledOnce()
  })

  it.each(['flush', 'flushHistoryInput'] as const)(
    '%s publishes deferred typing immediately for Save or Undo',
    async (method) => {
      const { es, edits } = boot({
        getValue: () => 'typed',
        deferTypingPost: () => true,
      })
      es.markUserInput()
      es.schedule()
      await vi.advanceTimersByTimeAsync(250)
      expect(edits()).toHaveLength(0)
      es[method]()
      expect(edits()).toHaveLength(1)
      expect(edits()[0][0].content).toBe('typed')
      es.resumeDeferredInput()
      await vi.advanceTimersByTimeAsync(500)
      expect(edits()).toHaveLength(1)
    },
  )

  // Task 677: Vditor's own delayed undo entry can run before the auto-wrap timer. Its recorded-entry
  // flush used to publish the typing as a plain edit, which ended exact ownership, so the wrap's
  // proof found no exact source and the firing declined. While an attempt is pending and has
  // proven nothing yet, that flush keeps the typing deferred; the attempt (or its end) publishes it.
  it('a recorded history entry keeps auto-wrap deferred typing until the attempt settles', async () => {
    let pending = true
    const { es, edits } = boot({
      getValue: () => 'typed',
      deferTypingPost: () => pending,
    })
    es.markUserInput()
    es.schedule()
    expect(es.flushHistoryInput({ recordedEntry: true })).toBe('deferred')
    await vi.advanceTimersByTimeAsync(250)
    expect(edits()).toHaveLength(0)
    pending = false
    es.resumeDeferredInput()
    await vi.advanceTimersByTimeAsync(250)
    expect(edits()).toHaveLength(1)
    expect(edits()[0][0].content).toBe('typed')
  })

  it('a recorded history entry still publishes typing when no auto-wrap attempt is pending', () => {
    const { es, edits } = boot({
      getValue: () => 'typed',
      deferTypingPost: () => false,
    })
    es.markUserInput()
    es.schedule()
    expect(es.flushHistoryInput({ recordedEntry: true })).toBe(true)
    expect(edits()).toHaveLength(1)
  })

  it('an exact auto-wrap post consumes deferred typing without a later ordinary edit', async () => {
    const { es, edits } = boot({
      getValue: () => 'typed',
      deferTypingPost: () => true,
    })
    es.markUserInput()
    es.schedule()
    await vi.advanceTimersByTimeAsync(250)
    expect(edits()).toHaveLength(0)
    es.postExact('wrapped', { before: 'host' })
    es.resumeDeferredInput()
    await vi.advanceTimersByTimeAsync(500)
    expect(edits()).toHaveLength(1)
    expect(edits()[0][0]).toMatchObject({
      content: 'wrapped',
      exact: true,
      before: 'host',
    })
  })

  it('schedule() posts one debounced edit with the serialized content', () => {
    const { es, edits } = boot({ getValue: () => 'HELLO' })
    es.schedule()
    expect(edits()).toHaveLength(0)
    vi.advanceTimersByTime(250)
    expect(edits()).toHaveLength(1)
    expect(edits()[0][0]).toEqual({
      command: 'edit',
      content: 'HELLO',
      sequence: expect.any(Number),
    })
  })

  it('adds only rebind to the post when the text model asks for the host bytes (task 733)', () => {
    const beforeWholeTextPost = vi.fn(() => ({ rebind: true as const }))
    const { es, edits } = boot({
      getValue: () => 'HELLO',
      modelSession: {
        beforeWholeTextPost,
        onModeChange: vi.fn(),
        turnOff: vi.fn(),
      },
    })
    es.schedule()
    vi.advanceTimersByTime(250)
    expect(edits()[0][0]).toEqual({
      command: 'edit',
      content: 'HELLO',
      sequence: expect.any(Number),
      rebind: true,
    })
    expect(beforeWholeTextPost).toHaveBeenCalledWith(
      edits()[0][0].sequence,
      undefined,
    )
  })

  it('posts the edit unchanged when the text model throws, and turns it off (task 733)', () => {
    const turnOff = vi.fn()
    const { es, edits } = boot({
      getValue: () => 'HELLO',
      modelSession: {
        beforeWholeTextPost: () => {
          throw new Error('shadow failure')
        },
        onModeChange: vi.fn(),
        turnOff,
      },
    })
    es.schedule()
    vi.advanceTimersByTime(250)
    expect(edits()).toHaveLength(1)
    expect(edits()[0][0]).toEqual({
      command: 'edit',
      content: 'HELLO',
      sequence: expect.any(Number),
    })
    expect(turnOff).toHaveBeenCalledWith('sync-error')
  })

  // Task 733 / 015, run-1 repair R-1: Vditor renders a new edit mode without an input event, so a
  // toolbar switch reaches the text model only through `noteModeSwitch`.
  it('tells the text model of a mode switch that fired no input (task 733 / 015)', () => {
    const onModeChange = vi.fn()
    const modeSwitchText = vi.fn(() => 'MD')
    const { es, edits } = boot({
      getValue: () => 'MD',
      modelSession: {
        beforeWholeTextPost: () => undefined,
        onModeChange,
        turnOff: vi.fn(),
        modeSwitchText,
      },
    })
    es.schedule()
    vi.advanceTimersByTime(250)
    const posts = edits().length
    const vd = (window as unknown as { vditor: { getCurrentMode(): string } })
      .vditor
    vd.getCurrentMode = () => 'sv'
    es.noteModeSwitch()
    expect(onModeChange).toHaveBeenCalledWith('sv')
    // The model kept the text: no whole serialization of the new mode, and nothing is posted.
    expect(modeSwitchText).toHaveBeenCalledOnce()
    expect(edits()).toHaveLength(posts)
    // The same mode again is no switch.
    es.noteModeSwitch()
    expect(onModeChange).toHaveBeenCalledTimes(1)
  })

  it('tells the text model of the mode before anything was serialized (task 733 / 015)', () => {
    const onModeChange = vi.fn()
    const { es } = boot({
      mode: 'sv',
      modelSession: {
        beforeWholeTextPost: () => undefined,
        onModeChange,
        turnOff: vi.fn(),
      },
    })
    es.noteModeSwitch()
    expect(onModeChange).toHaveBeenCalledWith('sv')
  })

  it('coalesces rapid schedule() calls into a single edit post', () => {
    const { es, edits } = boot()
    es.schedule()
    es.schedule()
    es.schedule()
    vi.advanceTimersByTime(250)
    expect(edits()).toHaveLength(1)
  })

  it('rebaselines but does not post mode-canonicalized bytes for an untrusted mode switch', () => {
    const getValue = vi.fn(() => 'MODE CANONICAL')
    const { es, edits } = boot({
      mode: 'ir',
      blocks: 700,
      getValue,
      serialize: (html) => html,
    })
    es.snapshotMarkdown()
    ;(window.vditor as any).getCurrentMode = () => 'wysiwyg'

    es.markUserInput(false)
    es.schedule()
    vi.advanceTimersByTime(250)

    // Task 735: the rebaseline no longer serializes the new mode (its result was dropped).
    expect(getValue).not.toHaveBeenCalled()
    expect(edits()).toHaveLength(0)
  })

  // Task 624: with throttled or starved timers the trailing timer can run late, or not before the
  // next key. A schedule() that finds the pending timer overdue publishes at that point.
  describe('overdue publication (Task 624)', () => {
    const clock = { t: 0 }
    const now = () => clock.t
    beforeEach(() => {
      clock.t = 0
      h.setBusyCursor.mockClear()
      h.nextPaint.mockClear()
    })
    afterEach(() => {
      delete (window as unknown as Record<string, unknown>).__vmdeE2EReadiness
    })

    // The production order of one key: Vditor's input callback calls schedule(), then the document
    // listener marks the input. The overdue post therefore runs before the key's own mark.
    const key = (es: ReturnType<typeof boot>['es'], at: number): void => {
      clock.t = at
      es.schedule()
      es.markUserInput()
    }

    it('posts synchronously with the current host revision when the timer is late', () => {
      const { es, edits } = boot({ now, hostRevision: () => 7 })
      es.markUserInput()
      es.schedule()
      key(es, 300)
      expect(edits()).toHaveLength(1)
      expect(edits()[0][0]).toMatchObject({ command: 'edit', revision: 7 })
    })

    it('arms a fresh trailing timer, so the key marked after the overdue post is published', async () => {
      const { es, edits } = boot({ now })
      es.markUserInput()
      es.schedule()
      key(es, 300)
      expect(edits()).toHaveLength(1)
      await vi.advanceTimersByTimeAsync(250)
      expect(edits()).toHaveLength(2)
    })

    // Q5: the overdue post is followed by one trailing post even when nothing changed in between;
    // the host answers identical content without writing.
    it('the re-armed timer posts the same content again when nothing changed after the overdue post', async () => {
      const { es, edits } = boot({ now })
      es.markUserInput()
      es.schedule()
      clock.t = 300
      es.schedule()
      expect(edits()).toHaveLength(1)
      await vi.advanceTimersByTimeAsync(250)
      expect(edits()).toHaveLength(2)
      expect(edits()[1][0].content).toBe(edits()[0][0].content)
      await vi.advanceTimersByTimeAsync(1_000)
      expect(edits()).toHaveLength(2)
    })

    it('control: keys inside the wait post once, after the pause', async () => {
      const { es, edits } = boot({ now })
      es.markUserInput()
      es.schedule()
      key(es, 100)
      key(es, 200)
      expect(edits()).toHaveLength(0)
      await vi.advanceTimersByTimeAsync(250)
      expect(edits()).toHaveLength(1)
    })

    it('posts nothing while suppressed', () => {
      const { es, edits } = boot({ now, suppressed: true })
      es.markUserInput()
      es.schedule()
      key(es, 300)
      expect(edits()).toHaveLength(0)
    })

    it('keeps the mode-switch early return: no post of mode-canonicalized bytes', () => {
      const getValue = vi.fn(() => 'MODE CANONICAL')
      const { es, edits } = boot({
        mode: 'ir',
        blocks: 700,
        getValue,
        serialize: (html) => html,
        now,
      })
      es.snapshotMarkdown()
      ;(window.vditor as any).getCurrentMode = () => 'wysiwyg'
      es.markUserInput(false)
      es.schedule()
      clock.t = 300
      es.schedule()
      // Task 735: the rebaseline serializes nothing.
      expect(getValue).not.toHaveBeenCalled()
      expect(edits()).toHaveLength(0)
    })

    it('keeps the exact-seed early return, and the re-armed timer publishes the key marked after it', async () => {
      const { es, edits } = boot({
        mode: 'ir',
        blocks: 585,
        nested: true,
        seed: true,
        getValue: () => 'AUTHORITATIVE WHILE PARTIAL',
        serialize: (html) => html,
        now,
      })
      es.startIncrementalSeed()
      es.markUserInput(false) // the settling input of the seeded rebuild: not a user edit
      es.schedule()
      clock.t = 300
      es.schedule()
      expect(edits()).toHaveLength(0)
      es.markUserInput() // the trusted key whose callback ran the overdue schedule
      await vi.advanceTimersByTimeAsync(250)
      expect(edits()).toHaveLength(1)
    })

    it('posts a large non-IR document without the busy cursor or a paint wait', async () => {
      const { es, edits } = boot({ mode: 'wysiwyg', textLen: 25_000, now })
      es.markUserInput()
      es.schedule()
      key(es, 300)
      expect(edits()).toHaveLength(1)
      expect(h.setBusyCursor).not.toHaveBeenCalled()
      expect(h.nextPaint).not.toHaveBeenCalled()
    })

    it('control: the timer path of a large non-IR document still waits for a paint', async () => {
      const { es, edits } = boot({ mode: 'wysiwyg', textLen: 25_000, now })
      es.markUserInput()
      es.schedule()
      await vi.advanceTimersByTimeAsync(250)
      expect(edits()).toHaveLength(1)
      expect(h.setBusyCursor).toHaveBeenCalledWith(true)
      expect(h.nextPaint).toHaveBeenCalledTimes(1)
    })

    it('reports the overdue post as an idle callback in the renderer perf record', () => {
      ;(window as unknown as Record<string, unknown>).__vmdeE2EReadiness = true
      const { es, edits } = boot({ now })
      es.markUserInput()
      es.schedule()
      key(es, 300)
      expect(edits()).toHaveLength(1)
      expect(edits()[0][0].perf).toMatchObject({ callbackKind: 'idle' })
    })
  })

  it('flush() posts immediately and cancels the pending debounced post (no double send)', () => {
    const { es, edits } = boot({ getValue: () => 'SAVED' })
    es.schedule()
    es.flush()
    expect(edits()).toHaveLength(1)
    expect(edits()[0][0].content).toBe('SAVED')
    vi.advanceTimersByTime(250) // the coalesced idle must NOT also fire
    expect(edits()).toHaveLength(1)
  })

  // Task 602: a flush cancels the idle timer, so the idle post's mode-aware undo window never
  // ran for flushed typing and a large WYSIWYG document kept the 800 ms default instead of 2 s.
  describe('undo delay after a flushed edit (Task 602)', () => {
    const LARGE = 25_000
    const flushRoutes: Array<
      [string, (es: ReturnType<typeof boot>['es']) => void]
    > = [
      ['flush()', (es) => es.flush()],
      ['flushHistoryInput()', (es) => es.flushHistoryInput()],
      ['settleBlockActionInput()', (es) => es.settleBlockActionInput()],
      ['prepareRewrap()', (es) => es.prepareRewrap()],
    ]

    it.each(flushRoutes)(
      '%s widens a large WYSIWYG document to the 2 s window',
      (_name, flushRoute) => {
        const { es, edits } = boot({ mode: 'wysiwyg', textLen: LARGE })
        es.markUserInput()
        es.schedule()
        flushRoute(es)
        expect(edits()).toHaveLength(1)
        expect(h.inner?.options?.undoDelay).toBe(2_000)
      },
    )

    it('keeps a small WYSIWYG document and a large IR document on the 800 ms window', () => {
      const small = boot({ mode: 'wysiwyg', textLen: 100 })
      small.es.markUserInput()
      small.es.schedule()
      small.es.flush()
      expect(small.edits()).toHaveLength(1)
      expect(h.inner?.options?.undoDelay).toBe(800)

      const largeIr = boot({ mode: 'ir', textLen: LARGE })
      largeIr.es.markUserInput()
      largeIr.es.schedule()
      largeIr.es.flush()
      expect(largeIr.edits()).toHaveLength(1)
      expect(h.inner?.options?.undoDelay).toBe(800)
    })

    it('leaves the window alone when a suppressed flush posts nothing', () => {
      const { es, edits } = boot({
        mode: 'wysiwyg',
        textLen: LARGE,
        suppressed: true,
      })
      es.markUserInput()
      es.schedule()
      es.flush()
      expect(edits()).toHaveLength(0)
      expect(h.inner?.options?.undoDelay).toBe(800)
    })

    it('matches the idle post for the same large WYSIWYG document', async () => {
      const { es, edits } = boot({ mode: 'wysiwyg', textLen: LARGE })
      es.markUserInput()
      es.schedule()
      // A large non-IR idle post awaits a paint before it serializes.
      await vi.advanceTimersByTimeAsync(250)
      expect(edits()).toHaveLength(1)
      expect(h.inner?.options?.undoDelay).toBe(2_000)
    })
  })

  // Task 601: the host must hold a scheduled edit before an Undo/Redo transition is posted.
  it('flushHistoryInput() posts a scheduled edit at once, and only once', () => {
    const { es, edits } = boot({ getValue: () => 'TYPED' })
    es.schedule()
    expect(es.flushHistoryInput()).toBe(true)
    expect(edits()).toEqual([
      [
        {
          command: 'edit',
          content: 'TYPED',
          rewrapDocument: false,
          sequence: expect.any(Number),
        },
      ],
    ])
    vi.advanceTimersByTime(250)
    expect(edits()).toHaveLength(1)
    expect(es.flushHistoryInput()).toBe(false)
    expect(edits()).toHaveLength(1)
  })

  // Task 699: the boundary's immediate flush (flushHistoryInput) and the save flush go through
  // flushEdit, which must read the explicit-edit flag exactly as postEdit does. Without it the link
  // button's `[url](url)` reaches the host as an edit without `explicitBlock` and is a no-op there.
  it.each(['flushHistoryInput', 'flush'] as const)(
    '%s() carries the explicit block of a pending explicit edit and clears the flag',
    (route) => {
      const { es, edits } = boot({
        getValue: () => 'MD',
        serialize: () => 'BLOCK-MD',
      })
      const editor = document.createElement('div')
      const paragraph = document.createElement('p')
      paragraph.textContent = 'See https://example.com/a-paper'
      editor.append(paragraph)
      document.body.append(editor)
      h.activeEl = editor as unknown as { textContent: string }
      const range = document.createRange()
      range.setStart(paragraph.firstChild!, 4)
      range.collapse(true)
      getSelection()!.removeAllRanges()
      getSelection()!.addRange(range)
      const store = window as unknown as Record<string, unknown>
      store.__vmdeExplicitEditPending = Date.now()
      es.schedule()
      es[route]()
      expect(edits()).toHaveLength(1)
      expect(edits()[0]![0].explicitBlock).toBe('BLOCK-MD')
      expect(store.__vmdeExplicitEditPending).toBeUndefined()
      getSelection()!.removeAllRanges()
      editor.remove()
    },
  )

  it('flushHistoryInput() posts nothing without a scheduled edit, or while suppressed', () => {
    const idle = boot({ getValue: () => 'SETTLED' })
    expect(idle.es.flushHistoryInput()).toBe(false)
    expect(idle.edits()).toHaveLength(0)
    const suppressed = boot({ getValue: () => 'PARTIAL', suppressed: true })
    suppressed.es.schedule()
    expect(suppressed.es.flushHistoryInput()).toBe(false)
    vi.advanceTimersByTime(250)
    expect(suppressed.edits()).toHaveLength(0)
  })

  // Task 602: history messages must compare with the edits the host received, so SV uses the
  // same text as an SV edit post (without Vditor's trailing editable newline span).
  it('historyText() reads the SV edit form in SV and getValue() otherwise', () => {
    let mode = 'sv'
    const { es } = boot({ mode: 'sv', getValue: () => 'a\n\n' })
    ;(window.vditor as any).getCurrentMode = () => mode
    const svElement = document.createElement('div')
    svElement.innerHTML =
      '<div data-block="0"><span>a</span><span data-type="newline">\n</span></div>'
    h.activeEl = svElement as unknown as { textContent: string }
    expect(es.historyText()).toBe('a')

    mode = 'ir'
    expect(es.historyText()).toBe('a\n\n')
  })

  it('flushHistoryInput() keeps exact host bytes that still own the rendered baseline', () => {
    const exact = '| A | B |\n| --- | --- |\n'
    const canonical = '| A | B |\n| - | - |\n'
    const { es, edits } = boot({
      mode: 'wysiwyg',
      getValue: () => canonical,
      initialMarkdown: exact,
    })
    es.schedule()
    expect(es.flushHistoryInput()).toBe(true)
    vi.advanceTimersByTime(250)
    expect(edits()).toHaveLength(0)
  })

  it('cancels a pending canonical edit when exact host bytes still own the rendered baseline', () => {
    const exact = '| A | B |\n| --- | --- |\n'
    const canonical = '| A | B |\n| - | - |\n'
    const { es, edits } = boot({
      mode: 'wysiwyg',
      getValue: () => canonical,
      initialMarkdown: exact,
    })
    es.schedule()
    es.settleBlockActionInput()
    vi.advanceTimersByTime(250)
    expect(edits()).toHaveLength(0)
    expect(es.snapshotExactMarkdown()).toBe(exact)
  })

  it('flushes real typing before a block action after exact ownership is revoked', () => {
    const exact = '| A | B |\n| --- | --- |\n'
    const canonical = '| A | B |\n| - | - |\n'
    const { es, edits } = boot({
      mode: 'wysiwyg',
      getValue: () => canonical,
      initialMarkdown: exact,
    })
    es.markUserInput()
    es.schedule()
    es.settleBlockActionInput()
    expect(edits()).toHaveLength(1)
    expect(edits()[0][0].content).toBe(canonical)
    // Task 607: the published typing leaves no owned pair; the rendering is never exact.
    expect(es.snapshotExactMarkdown()).toBeNull()
  })

  it('a save flush keeps exact bytes the host holds instead of posting the rendered serialization', () => {
    // Task 196: Find/block actions post exact bytes; the will-save flush (save-flush.ts) must not normalize them.
    const exact = '| A | B |\n| --- | --- |\nchanged\n'
    const rendered = '| A | B |\n| - | - |\nchanged\n'
    const { es, edits } = boot({ mode: 'wysiwyg', getValue: () => rendered })
    es.postExact(exact)
    es.markUserInput(false)
    es.schedule()
    es.flush()
    vi.advanceTimersByTime(250)
    expect(edits()).toEqual([
      [
        {
          command: 'edit',
          content: exact,
          exact: true,
          requestId: expect.any(String),
        },
      ],
    ])
    expect(es.snapshotExactMarkdown()).toBe(exact)
  })

  it('a save flush still posts typing made after an exact transaction', () => {
    const exact = '| A | B |\n| --- | --- |\n'
    const rendered = '| A | B |\n| - | - |\ntyped\n'
    const { es, edits } = boot({ mode: 'wysiwyg', getValue: () => rendered })
    es.postExact(exact)
    es.markUserInput()
    es.flush()
    expect(edits().at(-1)?.[0].content).toBe(rendered)
  })

  describe('exact ownership across a mode switch (Task 196)', () => {
    const exact = '|A|B|\n|---|---|\n'
    function switchable(irDom: string) {
      let mode = 'ir'
      let rendered = '| A | B |\n| --- | --- |\n'
      const booted = boot({
        getValue: () => rendered,
        serialize: () => irDom,
        initialMarkdown: exact,
      })
      ;(window.vditor as any).getCurrentMode = () => mode
      return {
        ...booted,
        toWysiwyg() {
          mode = 'wysiwyg'
          rendered = '| A | B |\n| - | - |\n'
        },
      }
    }

    it('keeps the exact bytes when nothing changed before the switch', () => {
      const view = switchable('| A | B |\n| --- | --- |\n')
      expect(view.es.snapshotPair().exact).toBe(exact)
      const revision = view.es.snapshotRevision()
      view.toWysiwyg()
      expect(view.es.snapshotPair()).toEqual({
        exact,
        rendered: '| A | B |\n| - | - |\n',
      })
      expect(view.es.snapshotRevision()).toBe(revision)
    })

    it('revokes them when the previous mode was edited before the switch', () => {
      const view = switchable('| A | B |\n| --- | --- |\nedited\n')
      expect(view.es.snapshotPair().exact).toBe(exact)
      view.toWysiwyg()
      expect(view.es.snapshotPair().exact).toBeNull()
    })

    it('revokes them after typing', () => {
      const view = switchable('| A | B |\n| --- | --- |\n')
      expect(view.es.snapshotPair().exact).toBe(exact)
      view.es.markUserInput()
      view.toWysiwyg()
      expect(view.es.snapshotPair().exact).toBeNull()
    })

    // The two cases above anchor in IR and switch away; `serializeModeDom`'s IR branch proves the
    // previous mode's DOM still round-trips. These exercise its other branches: anchoring in
    // WYSIWYG/SV and switching away, and the "the inner mode element is gone" fallback.
    it('reanchors a WYSIWYG-anchored switch through the WYSIWYG DOM serializer', () => {
      // Switching away to IR (not SV) keeps `vditor.getValue()` the live-rendered read for both
      // legs — SV's own live read goes through `activeModeElement`/`serializeSvForHost` instead,
      // which is exercised by the SV-anchored case below.
      const wysiwygRendered = '| A | B |\n| - | - |\n'
      const irRendered = '| A | B |\n|---|---|\nafter-switch\n'
      let mode = 'wysiwyg'
      const { es } = boot({
        mode: 'wysiwyg',
        getValue: () => (mode === 'wysiwyg' ? wysiwygRendered : irRendered),
        initialMarkdown: exact,
      })
      ;(window.vditor as any).getCurrentMode = () => mode
      // The WYSIWYG DOM's own serializer always reproduces the anchored render because nothing
      // in that (hidden, but still mounted) DOM changed.
      ;(h.inner as any).wysiwyg = { element: document.createElement('div') }
      ;(h.inner as any).lute = {
        ...h.inner!.lute,
        VditorDOM2Md: () => wysiwygRendered,
      }
      expect(es.snapshotPair()).toEqual({ exact, rendered: wysiwygRendered })

      mode = 'ir'
      expect(es.snapshotPair()).toEqual({ exact, rendered: irRendered })
    })

    it('reanchors an SV-anchored switch through the SV DOM serializer', () => {
      const svRendered = 'sv rendered text'
      const wysiwygRendered = '| A | B |\n|---|---|\nafter-switch\n'
      let mode = 'sv'
      const { es } = boot({
        mode: 'sv',
        getValue: () => (mode === 'sv' ? svRendered : wysiwygRendered),
        initialMarkdown: exact,
      })
      ;(window.vditor as any).getCurrentMode = () => mode
      // `serializeSvForHost` reads the SV element's own text; a plain text node reproduces it
      // without the "drop Vditor's trailing editable newline span" special case. The live read
      // (`activeModeElement`, `h.activeEl`) and Vditor's per-mode DOM cache that `serializeModeDom`
      // reads after the switch (`h.inner.sv`) are set to the SAME element: both describe "the SV
      // mode's DOM", live vs. cached.
      const svElement = document.createElement('div')
      svElement.append(document.createTextNode(svRendered))
      h.activeEl = svElement as unknown as { textContent: string }
      ;(h.inner as any).sv = { element: svElement }
      expect(es.snapshotPair()).toEqual({ exact, rendered: svRendered })

      mode = 'wysiwyg'
      expect(es.snapshotPair()).toEqual({ exact, rendered: wysiwygRendered })
    })

    it('does not reanchor when the anchored mode no longer has a live DOM element', () => {
      // `serializeModeDom` returns null when the previous mode's element is gone (e.g. a full
      // re-init between the anchor and the switch); the switch must revoke, not guess.
      const wysiwygRendered = '| A | B |\n| - | - |\n'
      const irRendered = '| A | B |\n|---|---|\nafter-switch\n'
      let mode = 'wysiwyg'
      const { es } = boot({
        mode: 'wysiwyg',
        getValue: () => (mode === 'wysiwyg' ? wysiwygRendered : irRendered),
        initialMarkdown: exact,
      })
      ;(window.vditor as any).getCurrentMode = () => mode
      expect(es.snapshotPair()).toEqual({ exact, rendered: wysiwygRendered })

      delete (h.inner as any).wysiwyg
      mode = 'ir'
      expect(es.snapshotPair()).toEqual({ exact: null, rendered: irRendered })
    })
  })

  it('postExact sends known formatter bytes once and cancels a pending serialize', () => {
    const getValue = vi.fn(() => 'CANONICALIZED DOM')
    const { es, edits } = boot({ getValue })
    es.schedule()

    es.postExact('EXACT FORMATTER BYTES')

    expect(edits()).toEqual([
      [
        {
          command: 'edit',
          content: 'EXACT FORMATTER BYTES',
          exact: true,
          requestId: expect.any(String),
        },
      ],
    ])
    expect(getValue).not.toHaveBeenCalled()
    vi.advanceTimersByTime(250)
    expect(edits()).toHaveLength(1)
  })

  it('returns an exact large-IR snapshot from the incremental authority without getValue', () => {
    const getValue = vi.fn(() => 'FULL')
    const serialize = vi.fn((html: string) => html)
    const { es } = boot({
      mode: 'ir',
      blocks: 700,
      getValue,
      serialize,
    })

    const snapshot = es.snapshotMarkdown()

    expect(snapshot).toBe(h.inner?.ir?.element?.innerHTML)
    expect(getValue).not.toHaveBeenCalled()
    expect(serialize).toHaveBeenCalled()
  })

  // What: the two cases below seed a 585-block nested IR document (sub-700, so it is admitted by its
  // source signature) and drain the seed chunks, in one or two documents per case.
  // Why: the work is CPU-bound jsdom DOM building, about 360-470 ms alone (Task 678), but it slowed
  // by 12-20 times under a full parallel Vitest run and passed the 5 s default. The document size is
  // the scenario under test, so it cannot shrink. How: an explicit per-case timeout on these two cases
  // only; the global timeout stays unchanged.
  const NESTED_SEED_TIMEOUT_MS = 20_000

  it('admits and atomically seeds a nested sub-700 IR document after mount', {
    timeout: NESTED_SEED_TIMEOUT_MS,
  }, async () => {
    const getValue = vi.fn(() => 'AUTHORITATIVE WHILE PARTIAL')
    const serialize = vi.fn((html: string) => html)
    const { es } = boot({
      mode: 'ir',
      blocks: 585,
      nested: true,
      seed: true,
      getValue,
      serialize,
    })
    expect(typeof (es as any).startIncrementalSeed).toBe('function')
    if (typeof (es as any).startIncrementalSeed !== 'function') return

    ;(es as any).startIncrementalSeed()
    expect(es.snapshotMarkdown()).toBe('AUTHORITATIVE WHILE PARTIAL')
    expect(getValue).toHaveBeenCalledTimes(1)
    await vi.runAllTimersAsync()

    serialize.mockClear()
    expect(es.snapshotMarkdown()).toBe(h.inner!.ir!.element!.innerHTML)
    expect(getValue).toHaveBeenCalledTimes(1)
    expect(serialize).not.toHaveBeenCalled()

    const seededMarkdown = es.snapshotMarkdown()
    const helper = document.createElement('div')
    helper.id = 'fix-table-ir-wrapper'
    h.inner!.ir!.element!.appendChild(helper)
    serialize.mockClear()
    expect(es.snapshotMarkdown()).toBe(seededMarkdown)
    expect(serialize).not.toHaveBeenCalled()
  })

  it('cancels stale ownership and atomically reseeds after an external DOM rebuild', async () => {
    const getValue = vi.fn(() => 'AUTHORITATIVE WHILE PARTIAL')
    const serialize = vi.fn((html: string) => html)
    const { es } = boot({
      mode: 'ir',
      blocks: 585,
      nested: true,
      seed: true,
      getValue,
      serialize,
    })
    es.startIncrementalSeed()
    vi.advanceTimersByTime(1)

    const rebuilt = irElement(585, true)
    h.inner!.ir!.element = rebuilt
    es.reseed({
      markdown: rebuilt.innerHTML,
      source: {
        chars: 94_534,
        lines: 2_254,
        blockHints: 585,
        listItems: 0,
        tableRows: 0,
        inlineRich: 585 * 4,
        fencedBlocks: 0,
      },
      reason: 'source-structure',
      hostMs: 2,
    })
    expect(es.snapshotMarkdown()).toBe('AUTHORITATIVE WHILE PARTIAL')

    await vi.runAllTimersAsync()
    serialize.mockClear()
    expect(es.snapshotMarkdown()).toBe(rebuilt.innerHTML)
    expect(serialize).not.toHaveBeenCalled()
  })

  it('retries an equivalent delayed setValue mutation but cancels on genuine user input', {
    timeout: NESTED_SEED_TIMEOUT_MS,
  }, async () => {
    const getValue = vi.fn(() => 'AUTHORITATIVE WHILE PARTIAL')
    const serialize = vi.fn((html: string) => html)
    const first = boot({
      mode: 'ir',
      blocks: 585,
      nested: true,
      seed: true,
      getValue,
      serialize,
    })
    first.es.startIncrementalSeed()
    const owner = h.inner!.ir!.element!
    const equivalentHtml = owner.innerHTML
    owner.replaceChildren()
    owner.insertAdjacentHTML('afterbegin', equivalentHtml)
    await vi.runAllTimersAsync()
    serialize.mockClear()
    expect(first.es.snapshotMarkdown()).toBe(owner.innerHTML)
    expect(serialize).not.toHaveBeenCalled()

    const second = boot({
      mode: 'ir',
      blocks: 585,
      nested: true,
      seed: true,
      getValue,
      serialize,
    })
    second.es.startIncrementalSeed()
    second.es.markUserInput()
    h.inner!.ir!.element!.children[0].textContent = 'user edit'
    await vi.runAllTimersAsync()
    expect(second.es.snapshotMarkdown()).toBe('AUTHORITATIVE WHILE PARTIAL')
  })

  // Task 641 (fix 2): the host posts `init` without the seed and sends it afterwards in its own
  // message. Until it lands the editor stays on the unseeded path; it applies only to the untouched
  // `init` bytes.
  describe('deferred host seed (Task 641)', () => {
    const deferredSeed = (markdown: string) => ({
      markdown,
      source: {
        chars: 94_533,
        lines: 2_253,
        blockHints: 585,
        listItems: 0,
        tableRows: 0,
        inlineRich: 585 * 4,
        fencedBlocks: 0,
      },
      reason: 'source-structure' as const,
      hostMs: 966,
    })
    const bootUnseeded = () => {
      const getValue = vi.fn(() => 'FULL SERIALIZATION')
      const serialize = vi.fn((html: string) => html)
      const booted = boot({
        mode: 'ir',
        blocks: 585,
        nested: true,
        getValue,
        serialize,
        initialMarkdown: 'INIT BYTES',
      })
      return { ...booted, getValue, serialize }
    }

    it('edits before the seed use full serialization and plain posts; the late seed is then dropped (acceptance: before the seed)', async () => {
      const { es, edits, post, getValue, serialize } = bootUnseeded()
      es.startIncrementalSeed()
      es.markUserInput()
      h.inner!.ir!.element!.children[0].textContent = 'typed before the seed'
      es.schedule()
      vi.advanceTimersByTime(250)

      expect(edits()).toEqual([
        [
          {
            command: 'edit',
            content: 'FULL SERIALIZATION',
            sequence: expect.any(Number),
          },
        ],
      ])
      expect(serialize).not.toHaveBeenCalled()

      es.receiveDeferredSeed(
        deferredSeed(h.inner!.ir!.element!.innerHTML),
        'INIT BYTES',
      )
      await vi.runAllTimersAsync()
      getValue.mockClear()
      expect(es.snapshotMarkdown()).toBe('FULL SERIALIZATION')
      expect(getValue).toHaveBeenCalledTimes(1)
      expect(serialize).not.toHaveBeenCalled()
      expect(
        post.mock.calls.filter((call) => call[0]?.requestId !== undefined),
      ).toEqual([])
    })

    it('a seed for the untouched init bytes seeds the cache and the next edit is incremental (acceptance: after the seed)', async () => {
      const { es, edits, getValue, serialize } = bootUnseeded()
      es.startIncrementalSeed()
      expect(es.snapshotMarkdown()).toBe('FULL SERIALIZATION')

      es.receiveDeferredSeed(
        deferredSeed(h.inner!.ir!.element!.innerHTML),
        'INIT BYTES',
      )
      await vi.runAllTimersAsync()
      getValue.mockClear()
      serialize.mockClear()
      expect(es.snapshotMarkdown()).toBe(h.inner!.ir!.element!.innerHTML)
      expect(serialize).not.toHaveBeenCalled()

      es.markUserInput()
      h.inner!.ir!.element!.children[0].textContent = 'typed after the seed'
      es.schedule()
      vi.advanceTimersByTime(250)
      expect(edits()).toEqual([
        [
          {
            command: 'edit',
            content: h.inner!.ir!.element!.innerHTML,
            sequence: expect.any(Number),
          },
        ],
      ])
      expect(getValue).not.toHaveBeenCalled()
      expect(serialize).toHaveBeenCalled()
    })

    it('a bare-URL decoration pass while the seed is pending does not cancel the seed (Task 655)', async () => {
      const win = window as unknown as {
        __vmdeE2EReadiness?: unknown
        __vmdeIncrementalSeedStats?: { state: string }
      }
      win.__vmdeE2EReadiness = true
      try {
        // The decoration span is invisible to the serializer, as with the real Lute.
        const { es } = boot({
          mode: 'ir',
          blocks: 585,
          nested: true,
          getValue: vi.fn(() => 'FULL SERIALIZATION'),
          serialize: (html: string) =>
            html.replace(/<span class="vmde-bare-url"[^>]*>|<\/span>/g, ''),
          initialMarkdown: 'INIT BYTES',
        })
        const ir = h.inner!.ir!.element!
        ir.children[0].textContent = 'see https://example.com now'
        es.startIncrementalSeed()
        es.receiveDeferredSeed(deferredSeed(ir.innerHTML), 'INIT BYTES')
        expect(win.__vmdeIncrementalSeedStats?.state).toBe('pending')
        applyBareUrls(ir) // wraps and splits text nodes inside a seeded block
        expect(ir.querySelector('.vmde-bare-url')).not.toBeNull()
        await Promise.resolve() // let the seed's MutationObserver callback run
        expect(win.__vmdeIncrementalSeedStats?.state).toBe('pending')
        await vi.runAllTimersAsync()
        expect(win.__vmdeIncrementalSeedStats?.state).toBe('ready')
      } finally {
        delete win.__vmdeE2EReadiness
        delete win.__vmdeIncrementalSeedStats
      }
    })

    it('a real edit queued next to a decoration pass still cancels the seed (Task 655)', async () => {
      const win = window as unknown as {
        __vmdeE2EReadiness?: unknown
        __vmdeIncrementalSeedStats?: { state: string }
      }
      win.__vmdeE2EReadiness = true
      try {
        const { es } = bootUnseeded()
        const ir = h.inner!.ir!.element!
        ir.children[0].textContent = 'see https://example.com now'
        es.startIncrementalSeed()
        es.receiveDeferredSeed(deferredSeed(ir.innerHTML), 'INIT BYTES')
        ir.children[1].textContent = 'typed' // a genuine content change, still queued
        applyBareUrls(ir)
        await Promise.resolve()
        expect(win.__vmdeIncrementalSeedStats?.state).not.toBe('pending')
      } finally {
        delete win.__vmdeE2EReadiness
        delete win.__vmdeIncrementalSeedStats
      }
    })

    it('drops a seed computed for other bytes than the init (edge: older document version)', async () => {
      const { es, getValue, serialize } = bootUnseeded()
      es.startIncrementalSeed()
      es.receiveDeferredSeed(
        deferredSeed(h.inner!.ir!.element!.innerHTML),
        'OLDER BYTES',
      )
      await vi.runAllTimersAsync()
      getValue.mockClear()
      expect(es.snapshotMarkdown()).toBe('FULL SERIALIZATION')
      expect(getValue).toHaveBeenCalledTimes(1)
      expect(serialize).not.toHaveBeenCalled()
    })

    it('holds a seed that lands before the editor mounts until the mount starts seeding (edge: early seed)', async () => {
      const { es, serialize } = bootUnseeded()
      es.receiveDeferredSeed(
        deferredSeed(h.inner!.ir!.element!.innerHTML),
        'INIT BYTES',
      )
      await vi.runAllTimersAsync()
      expect(es.snapshotMarkdown()).toBe('FULL SERIALIZATION')

      es.startIncrementalSeed()
      await vi.runAllTimersAsync()
      serialize.mockClear()
      expect(es.snapshotMarkdown()).toBe(h.inner!.ir!.element!.innerHTML)
      expect(serialize).not.toHaveBeenCalled()
    })
  })

  // Task 640 S2b (S1 probe 2 items 3 and 5): the hint engine's own writes are view state. A write
  // while the seed is pending used to cancel it and restart it from block 0; a hinted block's
  // outerHTML differed from the cached string, so the next edit re-serialized it.
  it('keeps a pending seed running across a wrap-hint write and seeds the unhinted blocks', async () => {
    const getValue = vi.fn(() => 'AUTHORITATIVE WHILE PARTIAL')
    const serialize = vi.fn((html: string) => html)
    const { es } = boot({
      mode: 'ir',
      blocks: 585,
      nested: true,
      seed: true,
      getValue,
      serialize,
    })
    const owner = h.inner!.ir!.element!
    es.startIncrementalSeed()
    insertWrapHint(
      owner.children[3].querySelector('code')!.firstChild as Text,
      2,
    )

    await vi.runAllTimersAsync()
    serialize.mockClear()
    expect(es.snapshotMarkdown()).toBe(stripWrapHints(owner.innerHTML))
    expect(serialize).not.toHaveBeenCalled()
    expect(owner.innerHTML).toContain('vmde-wrap-hint')
  })

  it('still cancels a pending seed for a real edit that follows a wrap-hint write', async () => {
    const getValue = vi.fn(() => 'AUTHORITATIVE WHILE PARTIAL')
    const { es } = boot({
      mode: 'ir',
      blocks: 585,
      nested: true,
      seed: true,
      getValue,
      serialize: (html) => html,
    })
    const owner = h.inner!.ir!.element!
    es.startIncrementalSeed()
    es.markUserInput()
    insertWrapHint(
      owner.children[3].querySelector('code')!.firstChild as Text,
      2,
    )
    owner.children[0].textContent = 'user edit'
    await vi.runAllTimersAsync()
    expect(es.snapshotMarkdown()).toBe('AUTHORITATIVE WHILE PARTIAL')
  })

  it('does not re-serialize a block whose only change is a wrap hint', () => {
    const serialize = vi.fn((html: string) => html)
    const { es } = boot({
      mode: 'ir',
      blocks: 700,
      nested: true,
      getValue: () => 'FULL',
      serialize,
    })
    const owner = h.inner!.ir!.element!
    const before = es.snapshotMarkdown()
    serialize.mockClear()

    insertWrapHint(
      owner.children[5].querySelector('code')!.firstChild as Text,
      2,
    )
    expect(es.snapshotMarkdown()).toBe(before)
    expect(serialize).not.toHaveBeenCalled()

    ;(owner.children[6] as HTMLElement).textContent = 'a real edit'
    expect(es.snapshotMarkdown()).not.toBe(before)
    expect(serialize).toHaveBeenCalledTimes(1)
  })

  it('retries when a delayed exact setValue replaces the IR owner identity', async () => {
    const getValue = vi.fn(() => 'AUTHORITATIVE WHILE PARTIAL')
    const serialize = vi.fn((html: string) => html)
    const { es } = boot({
      mode: 'ir',
      blocks: 585,
      nested: true,
      seed: true,
      getValue,
      serialize,
    })
    const equivalent = h.inner!.ir!.element!.innerHTML
    es.startIncrementalSeed()
    vi.advanceTimersByTime(1)
    const replacement = irElement(585, true)
    expect(replacement.innerHTML).toBe(equivalent)
    h.inner!.ir!.element = replacement

    await vi.runAllTimersAsync()
    serialize.mockClear()
    expect(es.snapshotMarkdown()).toBe(equivalent)
    expect(serialize).not.toHaveBeenCalled()
  })

  it.each([
    ['small IR', { mode: 'ir', blocks: 2 }],
    ['WYSIWYG', { mode: 'wysiwyg', blocks: 700 }],
  ])('falls back to getValue for %s snapshots', (_label, options) => {
    const getValue = vi.fn(() => 'AUTHORITATIVE FALLBACK')
    const { es } = boot({ ...options, getValue })

    expect(es.snapshotMarkdown()).toBe('AUTHORITATIVE FALLBACK')
    expect(getValue).toHaveBeenCalledTimes(1)
  })

  it('keeps source revision identity stable while reading an unchanged exact baseline', () => {
    const { es } = boot({
      mode: 'wysiwyg',
      getValue: () => 'canonical rendered\n',
      initialMarkdown: 'canonical rendered\n\n',
    })
    const initialRevision = es.snapshotRevision()

    expect(es.snapshotExactMarkdown()).toBe('canonical rendered\n\n')
    expect(es.snapshotRevision()).toBe(initialRevision)
    expect(es.snapshotExactMarkdown()).toBe('canonical rendered\n\n')
    expect(es.snapshotRevision()).toBe(initialRevision)

    es.markUserInput(false)
    expect(es.snapshotRevision()).toBe(initialRevision)
    es.markUserInput()
    expect(es.snapshotRevision()).not.toBe(initialRevision)
  })

  it('advances source revision for postExact', () => {
    const { es } = boot()
    const initialRevision = es.snapshotRevision()

    es.postExact('formatted bytes')

    expect(es.snapshotRevision()).not.toBe(initialRevision)
  })

  it('advances source revision for reseed even when rendered DOM is unchanged', () => {
    const { es } = boot({
      mode: 'wysiwyg',
      getValue: () => 'same rendered DOM',
      initialMarkdown: 'original exact bytes',
    })
    const initialRevision = es.snapshotRevision()

    es.reseed(undefined, 'different exact bytes')

    expect(es.snapshotRevision()).not.toBe(initialRevision)
    expect(es.snapshotExactMarkdown()).toBe('different exact bytes')
  })

  it('advances source revision for invalidate and dispose', () => {
    const { es } = boot()
    const initialRevision = es.snapshotRevision()

    es.invalidate()

    const invalidatedRevision = es.snapshotRevision()
    expect(invalidatedRevision).not.toBe(initialRevision)
    es.dispose()
    expect(es.snapshotRevision()).not.toBe(invalidatedRevision)
  })

  it('advances source revision when exact ownership is revoked by a rendered mismatch', () => {
    let rendered = 'canonical baseline'
    const { es } = boot({
      mode: 'wysiwyg',
      getValue: () => rendered,
      initialMarkdown: 'exact source bytes',
    })
    const initialRevision = es.snapshotRevision()
    expect(es.snapshotExactMarkdown()).toBe('exact source bytes')
    expect(es.snapshotRevision()).toBe(initialRevision)

    rendered = 'changed canonical DOM'
    expect(es.snapshotExactMarkdown()).toBeNull()

    const revokedRevision = es.snapshotRevision()
    expect(revokedRevision).not.toBe(initialRevision)
    expect(es.snapshotExactMarkdown()).toBeNull()
    expect(es.snapshotRevision()).toBe(revokedRevision)
  })

  it('retains initial exact WYSIWYG bytes while its rendered baseline is unchanged', () => {
    const { es } = boot({
      mode: 'wysiwyg',
      getValue: () => 'canonical rendered\n',
      initialMarkdown: 'canonical rendered\n\n',
    })

    expect(es.snapshotExactMarkdown()).toBe('canonical rendered\n\n')
    expect(es.snapshotExactMarkdown()).toBe('canonical rendered\n\n')
  })

  it('recalls revoked exact bytes when genuine input leaves the rendering unchanged', () => {
    const { es } = boot({
      mode: 'wysiwyg',
      getValue: () => 'canonical rendered\n',
      initialMarkdown: 'canonical rendered\n\n',
    })
    expect(es.snapshotExactMarkdown()).toBe('canonical rendered\n\n')
    const ownedRevision = es.snapshotRevision()

    es.markUserInput()

    // Task 607: the revoked pair is remembered; its unchanged rendering proves it again.
    expect(es.snapshotRevision()).not.toBe(ownedRevision)
    expect(es.snapshotExactMarkdown()).toBe('canonical rendered\n\n')
  })

  it('updates and rebaselines the incremental snapshot after DOM edits and invalidation', () => {
    const getValue = vi.fn(() => 'FULL')
    const { es } = boot({
      mode: 'ir',
      blocks: 700,
      getValue,
      serialize: (html) => html,
    })
    const editor = h.inner?.ir?.element
    expect(editor).toBeDefined()
    es.snapshotMarkdown()
    ;(editor!.children[0] as HTMLElement).textContent = 'changed once'
    expect(es.snapshotMarkdown()).toBe(editor!.innerHTML)

    es.invalidate()
    ;(editor!.children[1] as HTMLElement).textContent = 'changed twice'
    expect(es.snapshotMarkdown()).toBe(editor!.innerHTML)
    expect(getValue).not.toHaveBeenCalled()
  })

  it('self-heals an incremental snapshot inconsistency without falling back to getValue', () => {
    const getValue = vi.fn(() => 'FULL')
    let failChangedBlockOnce = true
    const { es } = boot({
      mode: 'ir',
      blocks: 700,
      getValue,
      serialize: (html) => {
        if (failChangedBlockOnce && html === '<p>changed</p>') {
          failChangedBlockOnce = false
          throw new Error('narrow incremental serialize failed')
        }
        return html
      },
    })
    const editor = h.inner?.ir?.element
    es.snapshotMarkdown()
    ;(editor!.children[0] as HTMLElement).textContent = 'changed'

    expect(es.snapshotMarkdown()).toBe(editor!.innerHTML)
    expect(getValue).not.toHaveBeenCalled()
  })

  it('prepareRewrap flushes unsynced live bytes before requesting authoritative rewrap', () => {
    const getValue = vi.fn(() => 'live unsynced edit')
    const { es, edits } = boot({ getValue })
    es.markUserInput()
    es.schedule()

    es.prepareRewrap()

    expect(edits()).toEqual([
      [
        {
          command: 'edit',
          content: 'live unsynced edit',
          rewrapDocument: true,
          sequence: expect.any(Number),
        },
      ],
    ])
    vi.advanceTimersByTime(250)
    expect(edits()).toHaveLength(1)
  })

  it('requests host bytes without flushing a render-only pending callback', () => {
    const getValue = vi.fn(() => 'mode-normalized bytes')
    const { es, post } = boot({ getValue })
    es.schedule()

    es.prepareRewrap()

    expect(post).toHaveBeenCalledWith({ command: 'request-rewrap-document' })
    expect(getValue).not.toHaveBeenCalled()
    vi.advanceTimersByTime(250)
    expect(post).toHaveBeenCalledTimes(1)
  })

  it('posts nothing on idle while suppressed (a partial getValue would truncate the file)', () => {
    const { es, edits, docModes } = boot({ suppressed: true })
    es.schedule()
    vi.advanceTimersByTime(250)
    expect(edits()).toHaveLength(0)
    expect(docModes()).toHaveLength(0)
  })

  it('posts nothing on flush while suppressed', () => {
    const { es, edits } = boot({ suppressed: true })
    es.flush()
    expect(edits()).toHaveLength(0)
  })

  it('reportDocMode posts once per active-set signature (deduped)', () => {
    const { es, docModes } = boot()
    es.reportDocMode()
    es.reportDocMode()
    expect(docModes()).toHaveLength(1)
    expect(docModes()[0][0]).toMatchObject({
      command: 'docMode',
      contentVisibility: false,
      streaming: false,
      incremental: false,
    })
  })

  it('flush audits the incremental cache and posts the AUTHORITATIVE getValue on drift', () => {
    // Large IR doc → incremental path. Force the incremental serialize to disagree with the
    // full getValue(): the guard must log the drift, drop the cache, and save the
    // authoritative bytes — never the drifted incremental result (data-loss safety net).
    // identity serialize → the incremental cache is the joined block HTML, deterministically
    // DIFFERENT from the authoritative getValue() below → the drift guard must trip.
    const { es, edits } = boot({
      mode: 'ir',
      blocks: 700,
      serialize: (html) => html,
      getValue: () => 'AUTHORITATIVE',
    })
    es.flush()
    expect(edits()).toHaveLength(1)
    expect(edits()[0][0].content).toBe('AUTHORITATIVE')
    expect(h.logToHost).toHaveBeenCalledTimes(1)
  })
})

describe('snapshot counters and ownsExact (Task 700 D14)', () => {
  afterEach(() => {
    delete (window as unknown as { __vmdeE2EReadiness?: unknown })
      .__vmdeE2EReadiness
    delete (window as unknown as { __vmdeIncrementalSeedStats?: unknown })
      .__vmdeIncrementalSeedStats
    vi.clearAllMocks()
  })
  // Give the mocked editor a connected active-mode element, so `snapshotMarkdown` can memoize.
  const attach = (): HTMLElement => {
    const element = document.createElement('div')
    document.body.append(element)
    h.activeEl = element as unknown as { textContent: string }
    return element
  }
  const stats = () =>
    (
      window as unknown as {
        __vmdeIncrementalSeedStats: {
          snapshotCalls: number
          snapshotMemoHits: number
        }
      }
    ).__vmdeIncrementalSeedStats

  it('counts a memo hit separately from a serialization', () => {
    ;(window as unknown as { __vmdeE2EReadiness: unknown }).__vmdeE2EReadiness =
      {}
    const getValue = vi.fn(() => 'RENDERED')
    const { es } = boot({ mode: 'wysiwyg', getValue })
    attach()
    es.snapshotMarkdown()
    es.snapshotMarkdown()
    expect(getValue).toHaveBeenCalledTimes(1)
    expect(stats()).toMatchObject({ snapshotCalls: 1, snapshotMemoHits: 1 })
  })

  it('counts a serialization again after the element mutates', async () => {
    ;(window as unknown as { __vmdeE2EReadiness: unknown }).__vmdeE2EReadiness =
      {}
    const { es } = boot({ mode: 'wysiwyg', getValue: () => 'RENDERED' })
    const element = attach()
    es.snapshotMarkdown()
    element.append(document.createElement('p'))
    es.snapshotMarkdown()
    expect(stats()).toMatchObject({ snapshotCalls: 2, snapshotMemoHits: 0 })
  })

  it('ownsExact is true from a clean memo and never calls getValue', () => {
    const getValue = vi.fn(() => 'canonical')
    const { es } = boot({
      mode: 'wysiwyg',
      getValue,
      initialMarkdown: 'canonical',
    })
    attach()
    es.snapshotMarkdown()
    getValue.mockClear()
    expect(es.ownsExact()).toBe(true)
    expect(getValue).not.toHaveBeenCalled()
  })

  it('ownsExact is false without a memo, after a mutation, and without exact bytes', () => {
    const getValue = vi.fn(() => 'canonical')
    const { es } = boot({
      mode: 'wysiwyg',
      getValue,
      initialMarkdown: 'canonical',
    })
    const element = attach()
    expect(es.ownsExact()).toBe(false)
    es.snapshotMarkdown()
    element.append(document.createElement('p'))
    getValue.mockClear()
    expect(es.ownsExact()).toBe(false)
    expect(getValue).not.toHaveBeenCalled()

    const bare = boot({ mode: 'wysiwyg', getValue })
    bare.es.snapshotMarkdown()
    expect(bare.es.ownsExact()).toBe(false)
  })
})

// Task 574 Checkpoint 3: consumers that need exact bytes and the rendered serialization take both
// from one call. The pair must not add a serializer run, and `rendered` must stay byte-identical
// to Vditor's full serializer, or block-handle units misalign.
describe('snapshotPair', () => {
  beforeEach(() => {
    vi.useFakeTimers()
    vi.stubGlobal('requestAnimationFrame', (callback: FrameRequestCallback) =>
      window.setTimeout(() => callback(performance.now()), 0),
    )
    vi.stubGlobal('cancelAnimationFrame', (id: number) => clearTimeout(id))
  })
  afterEach(() => {
    vi.useRealTimers()
    vi.unstubAllGlobals()
    vi.clearAllMocks()
  })

  it('makes one full serializer call in WYSIWYG where the old pair made two', () => {
    const getValue = vi.fn(() => 'canonical rendered\n')
    const { es } = boot({
      mode: 'wysiwyg',
      getValue,
      initialMarkdown: 'canonical rendered\n\n',
    })

    expect(es.snapshotPair()).toEqual({
      exact: 'canonical rendered\n\n',
      rendered: 'canonical rendered\n',
    })
    expect(getValue).toHaveBeenCalledTimes(1)

    getValue.mockClear()
    es.snapshotExactMarkdown()
    window.vditor.getValue()
    expect(getValue).toHaveBeenCalledTimes(2)
  })

  it('makes no full serializer call in large incremental IR where the old pair made one', () => {
    const getValue = vi.fn(() => 'FULL')
    const { es } = boot({
      mode: 'ir',
      blocks: 700,
      getValue,
      serialize: (html) => html,
    })

    const pair = es.snapshotPair()

    expect(pair.rendered).toBe(h.inner?.ir?.element?.innerHTML)
    // Task 607: without host bytes there is no owned pair, so no exact source.
    expect(pair.exact).toBeNull()
    expect(getValue).not.toHaveBeenCalled()
    es.snapshotExactMarkdown()
    window.vditor.getValue()
    expect(getValue).toHaveBeenCalledTimes(1)
  })

  it('keeps the exact-transaction revocation and revision side effects', () => {
    let rendered = 'canonical baseline'
    const { es } = boot({
      mode: 'wysiwyg',
      getValue: () => rendered,
      initialMarkdown: 'exact source bytes',
    })
    const initialRevision = es.snapshotRevision()
    expect(es.snapshotPair()).toEqual({
      exact: 'exact source bytes',
      rendered: 'canonical baseline',
    })
    expect(es.snapshotRevision()).toBe(initialRevision)

    rendered = 'changed canonical DOM'
    expect(es.snapshotPair()).toEqual({
      exact: null,
      rendered: 'changed canonical DOM',
    })
    const revokedRevision = es.snapshotRevision()
    expect(revokedRevision).not.toBe(initialRevision)
    expect(es.snapshotExactMarkdown()).toBeNull()
    expect(es.snapshotRevision()).toBe(revokedRevision)
  })
})

// Parity against the vendored Lute: `rendered` equals a full serializer call on the live DOM in
// every IR serializer state (incremental, seeded, pending fallback, reseed, invalidate) and in
// WYSIWYG. The fixture is noncanonical on purpose: CRLF, a compact table delimiter, doubled
// spaces and trailing blank lines keep the exact bytes different from the rendered bytes.
// Each case renders and serializes a 737-block document through GopherJS Lute; coverage
// instrumentation makes that slower than the default per-test timeout.
describe('snapshotPair rendered parity with the vendored Lute', {
  timeout: 60_000,
}, () => {
  const noncanonical = (eol: string): string => {
    const parts: string[] = []
    for (let i = 0; i < 360; i++) {
      parts.push(`Paragraph ${i} with *emphasis*  and  spacing`)
      if (i % 40 === 0)
        parts.push(['```ts', `const x${i} = ${i}`, '```'].join(eol))
      if (i % 50 === 0)
        parts.push(['| A | B |', '|---|:-:|', `| ${i} | b |`].join(eol))
      parts.push(`- item ${i}${eol}- second`)
    }
    return `${parts.join(eol + eol)}${eol}${eol}${eol}`
  }
  let real: Record<'ir' | 'wysiwyg', RealLute>
  beforeAll(() => {
    real = { ir: createRealLute('ir'), wysiwyg: createRealLute('wysiwyg') }
  })
  beforeEach(() => {
    vi.useFakeTimers()
    vi.stubGlobal('requestAnimationFrame', (callback: FrameRequestCallback) =>
      window.setTimeout(() => callback(performance.now()), 0),
    )
    vi.stubGlobal('cancelAnimationFrame', (id: number) => clearTimeout(id))
  })
  afterEach(() => {
    vi.useRealTimers()
    vi.unstubAllGlobals()
    vi.clearAllMocks()
  })

  function bootReal(
    mode: 'ir' | 'wysiwyg',
    exact: string,
    seeded = false,
    isSuppressed: () => boolean = () => false,
    deferTypingPost?: () => boolean,
  ): {
    es: ReturnType<typeof createEditSync>
    el: HTMLElement
    getValue: ReturnType<typeof vi.fn<() => string>>
    canonical: string
  } {
    const { render, serialize } = real[mode]
    const el = document.createElement('div')
    el.innerHTML = render(exact)
    const canonical = serialize(el.innerHTML)
    h.inner = {
      ir: { element: el },
      options: { undoDelay: 800 },
      lute: real[mode].lute,
    }
    h.activeEl = el as unknown as { textContent: string }
    const getValue = vi.fn(() => serialize(el.innerHTML))
    const vd = { getValue, getCurrentMode: () => mode }
    ;(globalThis as unknown as { vscode: unknown }).vscode = {
      postMessage: vi.fn(),
    }
    ;(window as unknown as { vditor: unknown }).vditor = vd
    const source = sourceComplexitySignature(exact)
    const es = createEditSync({
      isSuppressed,
      docMode: { cvActive: false, streamActive: false, docChars: exact.length },
      initialMarkdown: exact,
      deferTypingPost,
      ...(seeded
        ? {
            incrementalSeed: {
              markdown: canonical,
              source,
              reason: 'source-blocks' as const,
              hostMs: 0,
            },
          }
        : {}),
    })
    return { es, el, getValue, canonical }
  }

  // Task 700 D6: a saved history snapshot serializes to the text `historyText` returns for the same
  // state, from the supplied HTML only: the live editor is neither read nor changed.
  it.each(['ir', 'wysiwyg'] as const)(
    'historySnapshotText serializes a %s snapshot like the live history text, without touching the live DOM',
    (mode) => {
      const exact =
        '# Title\n\n- item\n- second\n\n| A | B |\n|---|:-:|\n| 1 | 2 |\n'
      const { es, el, getValue } = bootReal(mode, exact)
      const snapshot = el.innerHTML
      const live = es.historyText()
      getValue.mockClear()

      // The live DOM moves on; the snapshot still serializes to the state it was taken in.
      el.innerHTML = real[mode].render('changed\n')
      const liveChanged = el.innerHTML
      const text = es.historySnapshotText(mode, snapshot)

      expect(text).toBe(live)
      expect(text).not.toBe(es.historyText())
      expect(el.innerHTML).toBe(liveChanged)
      expect(getValue).toHaveBeenCalledTimes(1)
    },
  )

  it('historySnapshotText serializes an SV snapshot like historyText, keeping authored terminal blank lines', () => {
    const { es } = bootReal('ir', 'a\n')
    ;(window as any).vditor.getCurrentMode = () => 'sv'
    const html =
      '<div data-block="0"><span data-type="text">a</span>' +
      '<span data-type="newline">\n</span><span data-type="newline">\n</span>' +
      '<span data-type="newline">\n</span></div>'
    const live = document.createElement('div')
    live.innerHTML = html
    h.activeEl = live as unknown as { textContent: string }

    const text = es.historySnapshotText('sv', html)

    expect(text).toBe(es.historyText())
    expect(text).toBe('a\n\n')
    expect(live.innerHTML).toBe(html)
  })

  it('historySnapshotText gives undefined for an unknown mode, a missing serializer or a failure', () => {
    const { es } = bootReal('ir', 'a\n')
    expect(es.historySnapshotText('preview', '<p>a</p>')).toBeUndefined()
    ;(h.inner as { lute: unknown }).lute = {}
    expect(es.historySnapshotText('ir', '<p>a</p>')).toBeUndefined()
    ;(h.inner as { lute: unknown }).lute = {
      VditorIRDOM2Md: () => {
        throw new Error('boom')
      },
    }
    expect(es.historySnapshotText('ir', '<p>a</p>')).toBeUndefined()
  })

  it.each(['flush', 'flushHistoryInput'] as const)(
    '%s keeps the front matter separator when it forces pending automatic typing',
    async (method) => {
      const before = '---\ntitle: doc\n---\n\nbody\n'
      const typed = before.replace('body', 'bodyz')
      const { es, el } = bootReal(
        'ir',
        before,
        false,
        () => false,
        () => true,
      )
      expect(es.snapshotPair().exact).toBe(before)
      es.markUserInput()
      el.innerHTML = real.ir.render(typed)
      es.schedule()
      await vi.advanceTimersByTimeAsync(200)
      es[method]()
      const edits = (
        (globalThis as any).vscode.postMessage as ReturnType<typeof vi.fn>
      ).mock.calls
        .map(([message]) => message)
        .filter((message) => message.command === 'edit')
      expect(edits).toHaveLength(1)
      expect(edits[0].content).toBe(typed)
      es.dispose()
    },
  )

  it.each([
    ['plain', ''],
    ['front matter', '---\ntitle: doc\n---\n\n'],
  ])(
    'an automatic checkpoint keeps the proven typing base for the following exact action (%s)',
    async (_label, prefix) => {
      const before = `${prefix}alpha beta\n\n$$\nx^2\n$$\n`
      const typed = before.replace('beta', 'betaz')
      const wrapped = typed.replace('alpha betaz', 'alpha\nbetaz')
      const { es, el, getValue } = bootReal(
        'ir',
        before,
        false,
        () => false,
        () => true,
      )
      expect(es.snapshotPair().exact).toBe(before)
      es.markUserInput()
      el.innerHTML = real.ir.render(typed)
      es.schedule()
      await vi.advanceTimersByTimeAsync(250)
      // The production source proof rebases the input before Rewrap records its first entry.
      expect(es.snapshotPair().exact).toBe(typed)
      getValue.mockClear()
      const project = vi.spyOn(real.ir.lute, 'Md2VditorIRDOM')
      project.mockClear()

      expect(es.flushHistoryInput()).toBe(true)
      // Reuse the proven span; publishing the checkpoint replaces the ordinary flush's read.
      expect(getValue).toHaveBeenCalledOnce()
      expect(project).not.toHaveBeenCalled()
      const edits = () =>
        (
          (globalThis as any).vscode.postMessage as ReturnType<typeof vi.fn>
        ).mock.calls
          .map(([message]) => message)
          .filter((message) => message.command === 'edit')
      expect(edits()).toHaveLength(1)
      expect(edits()[0]).toMatchObject({ exact: true, before, content: typed })
      es.setActionApplying(true)
      el.innerHTML = real.ir.render(wrapped)
      es.setActionApplying(false)
      es.postExact(wrapped)
      expect(edits()[1]).toMatchObject({
        exact: true,
        before: typed,
        content: wrapped,
      })
      es.resumeDeferredInput()
      await vi.advanceTimersByTimeAsync(500)
      expect(edits()).toHaveLength(2)
      project.mockRestore()
      es.dispose()
    },
  )

  it('does not publish a stale automatic typing proof as exact at a history checkpoint', async () => {
    const before = 'alpha beta\n'
    const typed = 'alpha betaz\n'
    const { es, el } = bootReal(
      'ir',
      before,
      false,
      () => false,
      () => true,
    )
    expect(es.snapshotPair().exact).toBe(before)
    es.markUserInput()
    el.innerHTML = real.ir.render(typed)
    es.schedule()
    await vi.advanceTimersByTimeAsync(250)
    expect(es.snapshotPair().exact).toBe(typed)
    // An intervening DOM change is not covered by the cached one-span proof.
    el.innerHTML = real.ir.render('alpha betazy\n')

    expect(es.flushHistoryInput()).toBe(true)

    const edits = (
      (globalThis as any).vscode.postMessage as ReturnType<typeof vi.fn>
    ).mock.calls
      .map(([message]) => message)
      .filter((message) => message.command === 'edit')
    expect(edits).toHaveLength(1)
    expect(edits[0].exact).toBeUndefined()
    expect(es.snapshotPair().exact).toBeNull()
    es.dispose()
  })

  const fullValue = (mode: 'ir' | 'wysiwyg', el: HTMLElement): string =>
    real[mode].serialize(el.innerHTML)

  const editFirstParagraph = (el: HTMLElement, text: string): void => {
    const walker = document.createTreeWalker(el, NodeFilter.SHOW_TEXT)
    let node = walker.nextNode()
    while (node && !node.nodeValue?.startsWith('Paragraph 0'))
      node = walker.nextNode()
    if (!node) throw new Error('fixture paragraph missing')
    node.nodeValue = text
  }

  // Task 574 review: the exact transaction anchors its rendered baseline lazily. An untrusted
  // edit (toolbar or bubble formatting) that lands before the first read must not be paired
  // with the pre-edit exact bytes; a render-only callback must keep noncanonical exact bytes.
  for (const mode of ['ir', 'wysiwyg'] as const) {
    it(`revokes exact ownership when an untrusted edit precedes the first read (${mode})`, () => {
      const exact = 'alpha\n\nbeta\n'
      const { es, el } = bootReal(mode, exact)
      const initialRevision = es.snapshotRevision()
      el.innerHTML = real[mode].render('**alpha**\n\nbeta\n')
      es.schedule()

      const pair = es.snapshotPair()

      expect(pair.rendered).toBe('**alpha**\n\nbeta\n')
      expect(pair.exact).toBeNull()
      expect(es.snapshotRevision()).not.toBe(initialRevision)
    })

    it(`revokes stale exact bytes after an undo that edit-sync did not schedule (${mode})`, () => {
      const exact = 'alpha\n\nbeta\n'
      const { es, el } = bootReal(mode, exact)
      es.postExact('alpha\n\n## beta\n')
      el.innerHTML = real[mode].render('alpha\n\n## beta\n')
      // Vditor's history engine restores the earlier DOM without an input callback.
      el.innerHTML = real[mode].render(exact)
      es.markEditorChange()

      // Task 607: the stale pair is revoked and the rendering is not promoted to exact.
      expect(es.snapshotPair()).toEqual({ exact: null, rendered: exact })
    })

    it(`keeps exact bytes when a redo restores their rendering (${mode})`, () => {
      const exact = '| A | B |\n|---|---|\n| 1 | 2 |\n'
      const { es, el, canonical } = bootReal(mode, exact)
      es.postExact(exact)
      el.innerHTML = real[mode].render('changed\n')
      el.innerHTML = real[mode].render(exact)
      es.markEditorChange()

      expect(es.snapshotPair()).toEqual({ exact, rendered: canonical })
    })

    it(`keeps noncanonical exact bytes across a render-only callback (${mode})`, () => {
      const exact = '| A | B |\n|---|---|\n| 1 | 2 |\n\n\n'
      const { es, canonical } = bootReal(mode, exact)
      expect(canonical).not.toBe(exact)
      const initialRevision = es.snapshotRevision()
      es.schedule()

      expect(es.snapshotPair()).toEqual({ exact, rendered: canonical })
      expect(es.snapshotRevision()).toBe(initialRevision)
    })
  }

  it('revokes exact ownership when the edit-before-anchor projection throws', () => {
    const exact = 'alpha\n\nbeta\n'
    const { es, el } = bootReal('ir', exact)
    ;(h.inner as { lute: unknown }).lute = {
      ...real.ir.lute,
      Md2VditorIRDOM: () => {
        throw new Error('render failed')
      },
      VditorIRDOM2Md: real.ir.serialize,
    }
    el.innerHTML = real.ir.render('**alpha**\n\nbeta\n')
    es.schedule()

    expect(es.snapshotPair()).toEqual({
      exact: null,
      rendered: '**alpha**\n\nbeta\n',
    })
  })

  it('keeps the first-read anchoring when no visual projection is available', () => {
    const exact = 'alpha\n\nbeta\n'
    const { es, el } = bootReal('ir', exact)
    ;(h.inner as { lute: unknown }).lute = {}
    el.innerHTML = real.ir.render('**alpha**\n\nbeta\n')
    es.schedule()

    expect(es.snapshotPair()).toEqual({
      exact,
      rendered: '**alpha**\n\nbeta\n',
    })
  })

  // Task 607 (RED until INV-A, the D3 rebase and pull-based authority land). The fixture's rendered
  // serialization differs from its source in the table delimiter row and cell padding, so
  // Vditor's own serialization is never a valid stand-in for the host bytes.
  const normalizing =
    'Intro   paragraph\n\n| a | b |\n|--|--|\n| 1 |  2 |\n\nTail paragraph here\n\n* star item\n'

  const typeInto = (
    el: HTMLElement,
    startsWith: string,
    text: string,
  ): void => {
    const walker = document.createTreeWalker(el, NodeFilter.SHOW_TEXT)
    let node = walker.nextNode()
    while (node && !node.nodeValue?.startsWith(startsWith))
      node = walker.nextNode()
    if (!node) throw new Error('fixture text missing')
    node.nodeValue = text
  }

  // The settled Task 607 seam (the contract section of the task record).
  interface AuthorityEditSync {
    acquireExactAuthority(opts?: {
      publish?: boolean
      background?: boolean
    }): Promise<{ exact: string; rendered: string } | null>
    receiveExactAuthority(message: { requestId: string; content: string }): void
    receiveExactRefusal(message: { requestId: string; content: string }): void
  }
  const authority = (es: unknown): AuthorityEditSync => es as AuthorityEditSync
  const posted = (post: ReturnType<typeof vi.fn>) =>
    post.mock.calls.map((call) => call[0])
  const authorityRequest = (post: ReturnType<typeof vi.fn>) =>
    posted(post).find(
      (message) => message?.command === 'request-exact-authority',
    )
  const hostPost = (): ReturnType<typeof vi.fn> =>
    (
      globalThis as unknown as {
        vscode: { postMessage: ReturnType<typeof vi.fn> }
      }
    ).vscode.postMessage
  const exactEdits = (post: ReturnType<typeof vi.fn>) =>
    posted(post).filter((m) => m?.command === 'edit' && m.exact === true)
  // Type into the Tail paragraph, mark the input trusted and let the plain edit post (250 ms idle),
  // so the host holds the typed text and the D3 rebase no longer applies.
  const typeTailAndPublish = (
    es: ReturnType<typeof createEditSync>,
    el: HTMLElement,
  ): void => {
    typeInto(el, 'Tail paragraph', 'Tail paragraphX here')
    es.markUserInput(true)
    es.schedule()
    vi.advanceTimersByTime(250)
  }
  // Vditor's setValue stand-in so a refusal rollback is observable.
  const withSetValue = (mode: 'ir' | 'wysiwyg', el: HTMLElement) => {
    const setValue = vi.fn((markdown: string) => {
      el.innerHTML = real[mode].render(markdown)
    })
    ;(window.vditor as unknown as { setValue: unknown }).setValue = setValue
    return setValue
  }

  for (const mode of ['ir', 'wysiwyg'] as const) {
    describe(`exact ownership after a trusted edit (Task 607, ${mode})`, () => {
      it('control: a fresh document reports the host bytes as exact', () => {
        const { es, canonical } = bootReal(mode, normalizing)
        expect(canonical).not.toBe(normalizing)
        expect(es.snapshotPair()).toEqual({
          exact: normalizing,
          rendered: canonical,
        })
      })

      it('control: a remembered owned pair stays while the rendering is unchanged', () => {
        const { es, canonical } = bootReal(mode, normalizing)
        es.schedule()
        es.snapshotPair()
        es.schedule()
        expect(es.snapshotPair()).toEqual({
          exact: normalizing,
          rendered: canonical,
        })
      })

      it('control: a round-trip document keeps exact equal to rendered after typing', () => {
        const roundTrip = 'alpha\n\nbeta\n'
        const { es, el } = bootReal(mode, roundTrip)
        typeInto(el, 'beta', 'betaX')
        es.markUserInput(true)
        es.schedule()
        const pair = es.snapshotPair()
        expect(pair.rendered).toBe('alpha\n\nbetaX\n')
        expect(pair.exact).toBe(pair.rendered)
      })

      it('does not report Vditor’s rendered serialization as exact after a trusted edit on a normalizing document', () => {
        const { es, el, canonical } = bootReal(mode, normalizing)
        expect(canonical).not.toBe(normalizing)
        typeInto(el, 'Tail paragraph', 'Tail paragraphX here')
        es.markUserInput(true)
        es.schedule()

        const pair = es.snapshotPair()

        expect(pair.rendered).not.toBe(canonical)
        // INV-A: the pair must not promote the normalized rendering to exact authority.
        expect(pair.exact).not.toBe(pair.rendered)
        expect(es.snapshotExactMarkdown()).not.toBe(pair.rendered)
      })

      it('rebases unpublished typing inside one paragraph onto the prior exact bytes (D3)', () => {
        const { es, el } = bootReal(mode, normalizing)
        typeInto(el, 'Tail paragraph', 'Tail paragraphX here')
        es.markUserInput(true)
        es.schedule()

        const pair = es.snapshotPair()

        expect(pair.exact).toBe(
          normalizing.replace('Tail paragraph here', 'Tail paragraphX here'),
        )
      })

      it('returns no exact when one span would drag normalized bytes along (D3)', () => {
        const { es, el, canonical } = bootReal(mode, normalizing)
        // Two typed spans with the normalized table between them: one common prefix/suffix span
        // would rewrite the table padding, so the change cannot be mapped to the typed spans only.
        typeInto(el, 'Intro', 'Intro   paragraphX')
        typeInto(el, 'Tail paragraph', 'Tail paragraphX here')
        es.markUserInput(true)
        es.schedule()

        const pair = es.snapshotPair()

        expect(pair.rendered).not.toBe(canonical)
        expect(pair.exact).toBeNull()
      })

      it('recovers the prior exact bytes for a block action after an edit and its Undo through host authority', async () => {
        const { es, el, canonical } = bootReal(mode, normalizing)
        const post = hostPost()
        typeInto(el, 'Tail paragraph', 'Tail paragraphX here')
        es.markUserInput(true)
        es.schedule()
        vi.advanceTimersByTime(5000)
        // The host history returns to the prior exact bytes; Vditor restores the earlier DOM.
        typeInto(el, 'Tail paragraphX', 'Tail paragraph here')
        es.markEditorChange()

        es.settleBlockActionInput()

        // Contract rule 2(b), tightened: after a plain post the host text is unknown, so the
        // remembered pair is not recalled from the rendering alone; host authority proves it.
        expect(es.snapshotExactMarkdown()).toBeNull()
        const pending = authority(es).acquireExactAuthority({ publish: true })
        authority(es).receiveExactAuthority({
          requestId: authorityRequest(post).requestId,
          content: normalizing,
        })
        expect(await pending).toEqual({
          exact: normalizing,
          rendered: canonical,
        })
        expect(es.snapshotExactMarkdown()).toBe(normalizing)
      })

      it('postExact carries the exact bytes it replaces as `before`', () => {
        const { es } = bootReal(mode, normalizing)
        const post = hostPost()
        es.postExact('Intro paragraph\n\n## Tail\n')

        const edit = post.mock.calls
          .map((call) => call[0])
          .find((message) => message?.command === 'edit')
        expect(edit).toMatchObject({
          exact: true,
          content: 'Intro paragraph\n\n## Tail\n',
          before: normalizing,
          requestId: expect.any(String),
        })
      })

      it('adopts an exact-authority reply that the rendering proves', async () => {
        const { es, el } = bootReal(mode, normalizing)
        const post = hostPost()
        typeTailAndPublish(es, el)
        const hostText = normalizing.replace(
          'Tail paragraph here',
          'Tail paragraphX here',
        )

        const pending = authority(es).acquireExactAuthority()
        const request = authorityRequest(post)
        expect(request).toBeDefined()
        authority(es).receiveExactAuthority({
          requestId: request.requestId,
          content: hostText,
        })

        expect((await pending)?.exact).toBe(hostText)
        expect(es.snapshotPair().exact).toBe(hostText)
      })

      it('rejects an exact-authority reply the rendering does not prove', async () => {
        const { es, el } = bootReal(mode, normalizing)
        const post = hostPost()
        typeTailAndPublish(es, el)

        const pending = authority(es).acquireExactAuthority()
        const request = authorityRequest(post)
        expect(request).toBeDefined()
        authority(es).receiveExactAuthority({
          requestId: request.requestId,
          content: 'unrelated host text\n',
        })

        expect(await pending).toBeNull()
        expect(es.snapshotPair().exact).not.toBe('unrelated host text\n')
      })

      it('declines with no post when no authority reply arrives within 1.5 s (D4)', async () => {
        const { es, el } = bootReal(mode, normalizing)
        const post = hostPost()
        typeTailAndPublish(es, el)
        post.mockClear()

        const pending = authority(es).acquireExactAuthority()
        await vi.advanceTimersByTimeAsync(1600)

        expect(await pending).toBeNull()
        expect(
          post.mock.calls.filter((call) => call[0]?.exact === true),
        ).toHaveLength(0)
      })

      it('posts the combined D3 write with `before` equal to the prior exact bytes', () => {
        const { es, el } = bootReal(mode, normalizing)
        const post = hostPost()
        typeInto(el, 'Tail paragraph', 'Tail paragraphX here')
        es.markUserInput(true)
        es.schedule()
        // The action plans on the rebased pair (contract rule 9: acquire before planning); that
        // read is what makes the prior exact bytes the owned base the post names.
        expect(es.snapshotPair().exact).not.toBeNull()

        es.postExact('Intro   paragraph\n\n## Tail paragraphX here\n')

        expect(exactEdits(post)).toHaveLength(1)
        expect(exactEdits(post)[0]).toMatchObject({
          content: 'Intro   paragraph\n\n## Tail paragraphX here\n',
          before: normalizing,
        })
      })

      it('rolls an action back on a host refusal when no plain edit followed', () => {
        const { es, el } = bootReal(mode, normalizing)
        const post = hostPost()
        const setValue = withSetValue(mode, el)
        es.snapshotPair()
        const action = 'Intro   paragraph\n\n## Tail paragraph here\n'
        es.postExact(action)
        el.innerHTML = real[mode].render(action)
        const { requestId } = exactEdits(post)[0]
        const hostText = `${normalizing}`

        authority(es).receiveExactRefusal({ requestId, content: hostText })

        expect(setValue).toHaveBeenCalledWith(hostText)
        expect(es.snapshotPair().exact).toBe(hostText)
      })

      it('keeps the DOM and clears ownership on a refusal after a later plain post', () => {
        const { es, el } = bootReal(mode, normalizing)
        const post = hostPost()
        const setValue = withSetValue(mode, el)
        es.snapshotPair()
        es.postExact('Intro   paragraph\n\n## Tail paragraph here\n')
        const { requestId } = exactEdits(post)[0]
        typeInto(el, 'Tail paragraph', 'Tail paragraphY here')
        es.markUserInput(true)
        es.schedule()
        vi.advanceTimersByTime(250)

        authority(es).receiveExactRefusal({ requestId, content: normalizing })

        expect(setValue).not.toHaveBeenCalled()
        expect(es.snapshotPair().exact).toBeNull()
      })

      it('posts Rewrap Document with the host-sent text as `before` after published typing', () => {
        const { es, el } = bootReal(mode, normalizing)
        const post = hostPost()
        typeTailAndPublish(es, el)
        // The host's rewrap-document reply: its text, which includes the published typing.
        const hostText = normalizing.replace(
          'Tail paragraph here',
          'Tail paragraphX here',
        )
        const rewrapped = hostText.replace(
          'Tail paragraphX here',
          'Tail\nparagraphX here',
        )

        es.postExact(rewrapped, { before: hostText })

        expect(exactEdits(post)).toHaveLength(1)
        expect(exactEdits(post)[0]).toMatchObject({
          content: rewrapped,
          before: hostText,
        })
      })

      it('a background acquire never flushes pending typing and asks once after it publishes', async () => {
        const { es, el } = bootReal(mode, normalizing)
        const post = hostPost()
        typeTailAndPublish(es, el)
        typeInto(el, 'Tail paragraphX', 'Tail paragraphXY here')
        es.markUserInput(true)
        es.schedule()
        post.mockClear()

        const pending = authority(es).acquireExactAuthority({
          background: true,
        })
        await vi.advanceTimersByTimeAsync(200)
        expect(posted(post).filter((m) => m?.command === 'edit')).toHaveLength(
          0,
        )
        expect(authorityRequest(post)).toBeUndefined()

        await vi.advanceTimersByTimeAsync(60)
        const commands = posted(post).map((m) => m?.command)
        expect(commands.filter((c) => c === 'edit')).toHaveLength(1)
        expect(
          commands.filter((c) => c === 'request-exact-authority'),
        ).toHaveLength(1)
        expect(commands.indexOf('edit')).toBeLessThan(
          commands.indexOf('request-exact-authority'),
        )
        const hostText = normalizing.replace(
          'Tail paragraph here',
          'Tail paragraphXY here',
        )
        authority(es).receiveExactAuthority({
          requestId: authorityRequest(post).requestId,
          content: hostText,
        })
        expect((await pending)?.exact).toBe(hostText)
      })

      it('an untrusted rendering change drops the owned base, so a rendering-planned exact post has no `before`', () => {
        const { es, el } = bootReal(mode, normalizing)
        const post = hostPost()
        expect(es.snapshotPair().exact).toBe(normalizing)
        // A toolbar-style edit: the DOM changes without trusted input.
        el.innerHTML = real[mode].render(
          normalizing.replace('Intro   paragraph', '**Intro** paragraph'),
        )
        expect(es.snapshotExactMarkdown()).toBeNull()

        const planned = es.snapshotMarkdown()
        es.postExact(`${planned}appended\n`)

        expect(exactEdits(post)).toHaveLength(1)
        expect(exactEdits(post)[0]).not.toHaveProperty('before')
      })

      it('control: an action’s own setValue keeps the owned base for its exact post', () => {
        let applying = false
        const { es, el } = bootReal(mode, normalizing, false, () => applying)
        const post = hostPost()
        expect(es.snapshotPair().exact).toBe(normalizing)
        const action = normalizing.replace(
          'Tail paragraph here',
          '## Tail paragraph here',
        )
        es.setActionApplying(true)
        applying = true
        el.innerHTML = real[mode].render(action)
        // A read inside the action's apply window sees its own rebuild.
        expect(es.snapshotExactMarkdown()).toBeNull()
        applying = false
        es.setActionApplying(false)

        es.postExact(action)

        expect(exactEdits(post)[0]).toMatchObject({
          content: action,
          before: normalizing,
        })
      })

      it('a streamed or host-updated rendering change drops the owned base', () => {
        let streaming = false
        const { es, el } = bootReal(mode, normalizing, false, () => streaming)
        const post = hostPost()
        expect(es.snapshotPair().exact).toBe(normalizing)
        // Suppression without an action's apply window: streaming or an extension update.
        streaming = true
        el.innerHTML = real[mode].render(
          normalizing.replace('Intro   paragraph', '**Intro** paragraph'),
        )
        expect(es.snapshotExactMarkdown()).toBeNull()
        streaming = false

        es.postExact(`${es.snapshotMarkdown()}appended\n`)

        expect(exactEdits(post)).toHaveLength(1)
        expect(exactEdits(post)[0]).not.toHaveProperty('before')
      })

      it('publishes pending typing before an action without an owned base, so a refusal keeps it', () => {
        const { es, el } = bootReal(mode, normalizing)
        const post = hostPost()
        const setValue = withSetValue(mode, el)
        // Two typed spans with normalized bytes between them: no rebase, so no owned base.
        typeInto(el, 'Intro', 'Intro   paragraphX')
        typeInto(el, 'Tail paragraph', 'Tail paragraphX here')
        es.markUserInput(true)
        es.schedule()
        expect(es.snapshotExactMarkdown()).toBeNull()
        const typedRendering = es.snapshotMarkdown()
        post.mockClear()

        // A legacy action inside the 250 ms debounce: apply window, setValue, exact post.
        es.setActionApplying(true)
        const action = `${typedRendering}appended\n`
        el.innerHTML = real[mode].render(action)
        es.setActionApplying(false)
        es.postExact(action)

        const edits = posted(post).filter((m) => m?.command === 'edit')
        expect(edits).toHaveLength(2)
        expect(edits[0]).not.toHaveProperty('exact')
        expect(edits[0].content).toBe(typedRendering)
        expect(edits[1]).toMatchObject({ exact: true, content: action })
        expect(edits[1]).not.toHaveProperty('before')

        // The host minimized the typing onto its bytes; it refuses the action with that text.
        const hostText = normalizing
          .replace('Intro   paragraph', 'Intro   paragraphX')
          .replace('Tail paragraph here', 'Tail paragraphX here')
        authority(es).receiveExactRefusal({
          requestId: edits[1].requestId,
          content: hostText,
        })
        expect(setValue).toHaveBeenCalledWith(hostText)
        expect(es.snapshotMarkdown()).toBe(typedRendering)
        vi.advanceTimersByTime(300)
        expect(posted(post).filter((m) => m?.command === 'edit')).toHaveLength(
          2,
        )
      })

      it('does not recall the pre-edit bytes after published typing is deleted again', () => {
        const { es, el } = bootReal(mode, normalizing)
        const post = hostPost()
        typeTailAndPublish(es, el)
        // Backspace: the rendering is the pre-edit one again, but the host holds the typed text.
        typeInto(el, 'Tail paragraphX', 'Tail paragraph here')
        es.markUserInput(true)
        es.schedule()

        expect(es.snapshotExactMarkdown()).toBeNull()
        void authority(es).acquireExactAuthority()
        expect(authorityRequest(post)).toBeDefined()
        expect(exactEdits(post)).toHaveLength(0)
      })

      it('ignores an authority reply that arrives after an exact post', async () => {
        const { es, el } = bootReal(mode, normalizing)
        const post = hostPost()
        typeTailAndPublish(es, el)
        const hostText = normalizing.replace(
          'Tail paragraph here',
          'Tail paragraphX here',
        )
        const pending = authority(es).acquireExactAuthority()
        const { requestId } = authorityRequest(post)
        const action = hostText.replace(
          'Tail paragraphX here',
          '## Tail paragraphX here',
        )

        es.postExact(action, { before: hostText })
        authority(es).receiveExactAuthority({ requestId, content: hostText })

        expect(await pending).toBeNull()
        el.innerHTML = real[mode].render(action)
        expect(es.snapshotExactMarkdown()).toBe(action)
      })

      it('resolves a background waiter when the pending edit resolves without posting', async () => {
        let suppressed = false
        const { es, el } = bootReal(mode, normalizing, false, () => suppressed)
        const post = hostPost()
        typeTailAndPublish(es, el)
        typeInto(el, 'Tail paragraphX', 'Tail paragraphXY here')
        es.markUserInput(true)
        es.schedule()
        post.mockClear()

        const pending = authority(es).acquireExactAuthority({
          background: true,
        })
        suppressed = true
        await vi.advanceTimersByTimeAsync(260)

        expect(await pending).toBeNull()
        expect(posted(post).filter((m) => m?.command === 'edit')).toHaveLength(
          0,
        )
      })

      it('gives up a background waiter after 1.5 s when the typing never publishes', async () => {
        const { es, el } = bootReal(mode, normalizing)
        const post = hostPost()
        typeTailAndPublish(es, el)
        typeInto(el, 'Tail paragraphX', 'Tail paragraphXY here')
        es.markUserInput(true)
        es.schedule()
        post.mockClear()
        let result: unknown = 'unsettled'

        void authority(es)
          .acquireExactAuthority({ background: true })
          .then((value) => {
            result = value
          })
        // Continuous typing keeps the debounce from firing.
        for (let elapsed = 0; elapsed < 1400; elapsed += 200) {
          es.schedule()
          await vi.advanceTimersByTimeAsync(200)
        }
        expect(result).toBe('unsettled')
        es.schedule()
        await vi.advanceTimersByTimeAsync(200)

        expect(result).toBeNull()
        expect(authorityRequest(post)).toBeUndefined()
      })

      it('accepts CRLF host text in the authority proof', async () => {
        const crlf = normalizing.replace(/\n/g, '\r\n')
        const { es, el } = bootReal(mode, crlf)
        const post = hostPost()
        typeTailAndPublish(es, el)
        const hostText = crlf.replace(
          'Tail paragraph here',
          'Tail paragraphX here',
        )

        const pending = authority(es).acquireExactAuthority()
        const request = authorityRequest(post)
        expect(request).toBeDefined()
        authority(es).receiveExactAuthority({
          requestId: request.requestId,
          content: hostText,
        })

        expect((await pending)?.exact).toBe(hostText)
      })
    })
  }

  for (const eol of ['\n', '\r\n']) {
    const label = eol === '\n' ? 'LF' : 'CRLF'

    it(`matches the full serializer through incremental IR edits (${label})`, () => {
      const exact = noncanonical(eol)
      const { es, el, getValue, canonical } = bootReal('ir', exact)
      expect(
        el.querySelectorAll(':scope > [data-block]').length,
      ).toBeGreaterThanOrEqual(700)
      expect(canonical).not.toBe(exact)

      const first = es.snapshotPair()
      expect(first.rendered).toBe(canonical)
      expect(first.exact).toBe(exact)
      expect(getValue).not.toHaveBeenCalled()

      editFirstParagraph(el, 'Paragraph 0 edited  in place')
      const edited = es.snapshotPair()
      expect(edited.rendered).toBe(fullValue('ir', el))
      expect(edited.rendered).not.toBe(canonical)
      // Task 607: an edit the pair cannot account for leaves no exact source.
      expect(edited.exact).toBeNull()
      expect(getValue).not.toHaveBeenCalled()

      es.invalidate()
      editFirstParagraph(el, 'Paragraph 0 after invalidate')
      expect(es.snapshotPair().rendered).toBe(fullValue('ir', el))
    })

    // Task 720 Part 2c (D2): the Undo/Redo coupling reads `historyText` before and after each step.
    // On a large IR document it is served from the incremental cache once that cache is
    // IR-baselined, and it must equal a full serialize of the same DOM through typing, a paste
    // (more blocks) and a block-scoped Undo/Redo restore (the old nodes back in place).
    it(`historyText matches the full serializer through typing, paste, Undo and Redo (${label})`, () => {
      const exact = noncanonical(eol)
      const { es, el, getValue } = bootReal('ir', exact)
      // The coupling's reads follow a published edit, which baselines the IR cache.
      es.snapshotPair()
      const read = () => {
        const text = es.historyText()
        expect(text).toBe(fullValue('ir', el))
        return text
      }
      const opened = read()

      editFirstParagraph(el, 'Paragraph 0 typed  here')
      const typed = read()
      expect(typed).not.toBe(opened)

      const target = Array.from(el.children)[3] as HTMLElement
      const original = target.cloneNode(true) as HTMLElement
      const holder = document.createElement('div')
      holder.innerHTML = real.ir.render(
        `pasted alpha${eol}${eol}pasted beta${eol}${eol}- pasted item`,
      )
      const pastedNodes = Array.from(holder.children)
      target.replaceWith(...pastedNodes)
      const pasted = read()
      expect(pasted).toContain('pasted beta')

      // Undo the paste: the restore puts the old block back between the kept neighbours.
      pastedNodes[0].before(original)
      for (const node of pastedNodes) node.remove()
      expect(read()).toBe(typed)
      // Redo the paste.
      original.replaceWith(...pastedNodes)
      expect(read()).toBe(pasted)
      editFirstParagraph(el, `Paragraph 0 with *emphasis*  and  spacing`)
      read()
      expect(getValue).not.toHaveBeenCalled()
    })

    it(`historyText uses the full serializer until the IR cache is baselined, without moving the serialize mode (${label})`, () => {
      const exact = noncanonical(eol)
      const { es, el, getValue } = bootReal('ir', exact)
      expect(es.historyText()).toBe(fullValue('ir', el))
      expect(getValue).toHaveBeenCalledTimes(1)
      expect(es.historyText()).toBe(fullValue('ir', el))
      expect(getValue).toHaveBeenCalledTimes(2)
      es.snapshotPair()
      getValue.mockClear()
      editFirstParagraph(el, 'Paragraph 0 after baseline')
      expect(es.historyText()).toBe(fullValue('ir', el))
      expect(getValue).not.toHaveBeenCalled()
    })

    it(`historyText matches the full serializer from a host seed and falls back while the seed is pending (${label})`, async () => {
      const exact = noncanonical(eol)
      const { es, el, getValue } = bootReal('ir', exact, true)
      es.startIncrementalSeed()
      expect(es.historyText()).toBe(fullValue('ir', el))
      expect(getValue).toHaveBeenCalledTimes(1)
      await vi.runAllTimersAsync()
      getValue.mockClear()
      expect(es.historyText()).toBe(fullValue('ir', el))
      editFirstParagraph(el, 'Paragraph 0 edited after the seed')
      expect(es.historyText()).toBe(fullValue('ir', el))
      expect(getValue).not.toHaveBeenCalled()
    })

    it(`matches the full serializer while seeding, after seeding and after reseed (${label})`, async () => {
      const exact = noncanonical(eol)
      const { es, el, getValue, canonical } = bootReal('ir', exact, true)

      es.startIncrementalSeed()
      const pending = es.snapshotPair()
      expect(pending).toEqual({ exact, rendered: canonical })
      expect(getValue).toHaveBeenCalledTimes(1)

      await vi.runAllTimersAsync()
      getValue.mockClear()
      const seeded = es.snapshotPair()
      expect(seeded).toEqual({ exact, rendered: canonical })
      expect(getValue).not.toHaveBeenCalled()

      editFirstParagraph(el, 'Paragraph 0 edited after seed')
      expect(es.snapshotPair().rendered).toBe(fullValue('ir', el))
      expect(getValue).not.toHaveBeenCalled()

      const rebuilt = real.ir.render(exact)
      el.innerHTML = rebuilt
      es.reseed(
        {
          markdown: canonical,
          source: sourceComplexitySignature(exact),
          reason: 'source-blocks',
          hostMs: 0,
        },
        exact,
      )
      expect(es.snapshotPair()).toEqual({ exact, rendered: canonical })
      await vi.runAllTimersAsync()
      expect(es.snapshotPair()).toEqual({ exact, rendered: canonical })

      es.postExact(exact)
      await vi.runAllTimersAsync()
      expect(es.snapshotPair()).toEqual({ exact, rendered: canonical })
      editFirstParagraph(el, 'Paragraph 0 after postExact')
      expect(es.snapshotPair().rendered).toBe(fullValue('ir', el))
    })

    it(`matches the full serializer in WYSIWYG (${label})`, () => {
      const exact = noncanonical(eol)
      const { es, el, getValue, canonical } = bootReal('wysiwyg', exact)

      expect(es.snapshotPair()).toEqual({ exact, rendered: canonical })
      expect(getValue).toHaveBeenCalledTimes(1)
      editFirstParagraph(el, 'Paragraph 0 edited in WYSIWYG')
      expect(es.snapshotPair().rendered).toBe(fullValue('wysiwyg', el))
    })
  }
  // Task 628 (R2): an undo boundary publishes its state unless it renders like the text the host
  // already holds. Equivalence is the host's own semantic no-op test: both texts go through the
  // visual mode's Lute round trip and compare equal up to trailing newlines.
  describe('equivalentToHost (Task 628)', () => {
    for (const mode of ['ir', 'wysiwyg'] as const) {
      it(`${mode}: a blockquote's empty quote line renders like the opened text`, () => {
        const exact = '# Probe\n\n> Echo foxtrot golf.\n'
        const { es } = bootReal(mode, exact)
        expect(
          es.equivalentToHost('# Probe\n\n> Echo foxtrot golf.\n>\n'),
        ).toBe(true)
      })

      it(`${mode}: the empty document's Enter newline renders like the empty text`, () => {
        const { es } = bootReal(mode, '')
        expect(es.equivalentToHost('\n')).toBe(true)
      })

      it(`${mode}: the opened text itself, and a trailing-newline difference, are equivalent`, () => {
        const exact = 'alpha\n\nbeta\n'
        const { es } = bootReal(mode, exact)
        expect(es.equivalentToHost(exact)).toBe(true)
        expect(es.equivalentToHost('alpha\n\nbeta')).toBe(true)
      })

      it(`${mode}: a new list item, a table cell break and typed text are not equivalent`, () => {
        const list = bootReal(mode, '- echo\n- foxtrot\n')
        expect(list.es.equivalentToHost('- echo\n- foxtrot\n- \n')).toBe(false)
        const table = bootReal(
          mode,
          '| Echo | Golf |\n| --- | --- |\n| foxtrot | hotel |\n',
        )
        expect(
          table.es.equivalentToHost(
            '| Echo | Golf |\n| --- | --- |\n| foxtrot | hotel<br /> |\n',
          ),
        ).toBe(false)
        const para = bootReal(mode, 'alpha\n\nbeta\n')
        expect(para.es.equivalentToHost('alpha\n\nbetaY\n')).toBe(false)
      })
    }

    it('compares against the last plain post once the host bytes are no longer known', () => {
      const exact = 'alpha\n\n> beta\n'
      const { es, el } = bootReal('ir', exact)
      typeInto(el, 'alpha', 'alphaX')
      es.markUserInput(true)
      es.schedule()
      vi.advanceTimersByTime(250)
      // The host now holds the typed text (minimized); the opened text is no longer its state.
      expect(es.equivalentToHost('alphaX\n\n> beta\n>\n')).toBe(true)
      expect(es.equivalentToHost(exact)).toBe(false)
    })

    it('decides nothing without a reference, past the size cap, or without a projection', () => {
      const none = bootReal('ir', '> beta\n')
      none.es.dispose()
      expect(none.es.equivalentToHost('> beta\n>\n')).toBe(false)
      const big = `${'word '.repeat(30_000)}\n\n> beta\n`
      expect(bootReal('ir', big).es.equivalentToHost(`${big}>\n`)).toBe(false)
      const noLute = bootReal('ir', '> beta\n')
      ;(h.inner as { lute: unknown }).lute = {}
      expect(noLute.es.equivalentToHost('> beta\n>\n')).toBe(false)
    })
  })
})

// Task 675: in Source mode the host-request relation of an exact-authority reply must accept text
// that Vditor or Lute changed (a padded table after a mode switch, a renumbered ordered list and one
// more trailing line break after a direct open) and refuse a stale host or any unrelated difference.
describe('Source-mode exact-authority relation (Task 675)', () => {
  beforeEach(() => {
    vi.useFakeTimers()
    vi.stubGlobal('requestAnimationFrame', (callback: FrameRequestCallback) =>
      window.setTimeout(() => callback(performance.now()), 0),
    )
    vi.stubGlobal('cancelAnimationFrame', (id: number) => clearTimeout(id))
  })
  afterEach(() => {
    vi.useRealTimers()
    vi.unstubAllGlobals()
    vi.clearAllMocks()
  })

  const RAW_TABLE = '|a| longer |\r\n|:-|---:|\r\n|x\\|y|全角|'
  const PADDED_TABLE =
    '| a    | longer |\n| :--- | -----: |\n| x\\|y |   全角 |'
  const hostDocument = (word: string, table: string, beta: string) =>
    `# SV actions\r\n\r\n${word} paragraph here.\r\n\r\n${table}\r\n\r\n3. alpha\r\n${beta}. beta\r\n\r\nTail.\r\n`
  const lf = (text: string) => text.replace(/\r\n/gu, '\n')

  interface AuthorityReply {
    acquireExactAuthority(): Promise<{ exact: string; rendered: string } | null>
    receiveExactAuthority(message: { requestId: string; content: string }): void
  }

  // Boots Source mode on `opened` (the host document as opened), types into the first paragraph so
  // the trusted input revokes the owned exact text, lets the typing post, and asks the host for its
  // text. `source` is the Source text before typing (what Vditor shows); the reply is `reply`.
  const acquireAfterTyping = async (
    opened: string,
    source: string,
    reply: string,
  ) => {
    const textNode = document.createTextNode(source)
    const editor = document.createElement('div')
    editor.append(textNode)
    const { es, post } = boot({
      mode: 'sv',
      getValue: () => editor.textContent ?? '',
      initialMarkdown: opened,
    })
    // `boot` installs a text-only stand-in; Source mode serializes the element itself.
    h.activeEl = editor as unknown as { textContent: string }
    expect(es.snapshotPair().exact).toBe(opened)
    textNode.nodeValue = source.replace('editword', 'edxitword')
    es.markUserInput(true)
    es.schedule()
    vi.advanceTimersByTime(250)
    const authority = es as unknown as AuthorityReply
    const pending = authority.acquireExactAuthority()
    const request = post.mock.calls
      .map((call) => call[0])
      .find((message) => message?.command === 'request-exact-authority')
    expect(request).toBeDefined()
    authority.receiveExactAuthority({
      requestId: request.requestId,
      content: reply,
    })
    return { result: await pending, es }
  }

  // Task 712 (Q2 A): after a switch from IR, the Source text is Lute's serialization, which can
  // drop blank lines and inline tags, so no line relation accepts it. The typing is published; the
  // host echoes the sequence of that post with its own bytes, and the Source text is that post.
  const T712_HOST = (word: string) =>
    `# T\n\n\n|a|b|\n|---|---|\n|x|y|\n\nText <N> ${word} here.\n`
  const T712_SOURCE = (word: string) =>
    `# T\n\n| a   | b   |\n| --- | --- |\n| x   | y   |\n\nText  ${word} here.\n`
  // Boots on T712_HOST, types and publishes, asks for the host text, optionally changes the Source
  // text before the reply, then answers with `reply` and the echoed sequence `echo(posted)`.
  const acquireAfterPost = async (
    reply: string,
    echo: (posted: number | undefined) => number | undefined,
    changeAfterPost = false,
  ) => {
    const textNode = document.createTextNode(T712_SOURCE('editword'))
    const editor = document.createElement('div')
    editor.append(textNode)
    const { es, post } = boot({
      mode: 'sv',
      getValue: () => editor.textContent ?? '',
      initialMarkdown: T712_HOST('editword'),
    })
    h.activeEl = editor as unknown as { textContent: string }
    textNode.nodeValue = T712_SOURCE('edxitword')
    es.markUserInput(true)
    es.schedule()
    vi.advanceTimersByTime(250)
    const authority = es as unknown as AuthorityReply
    const pending = authority.acquireExactAuthority()
    // The request settles typing first, so the echo names the last plain post before it.
    const plain = post.mock.calls
      .map((call) => call[0])
      .filter((message) => message?.command === 'edit' && !message.exact)
    expect(plain.at(-1)?.content).toBe(T712_SOURCE('edxitword'))
    const request = post.mock.calls
      .map((call) => call[0])
      .find((message) => message?.command === 'request-exact-authority')
    expect(request).toBeDefined()
    if (changeAfterPost) textNode.nodeValue = T712_SOURCE('edyitword')
    authority.receiveExactAuthority({
      requestId: request.requestId,
      content: reply,
      editSequence: echo(plain.at(-1)?.sequence),
    } as { requestId: string; content: string })
    return pending
  }

  it('Task 712: adopts the host bytes when the host echoes the post the Source text equals', async () => {
    const result = await acquireAfterPost(
      T712_HOST('edxitword'),
      (posted) => posted,
    )

    expect(result?.exact).toBe(T712_HOST('edxitword'))
  })

  it('Task 712: refuses the same reply without an echoed sequence or with another one', async () => {
    expect(
      await acquireAfterPost(T712_HOST('edxitword'), () => undefined),
    ).toBeNull()
    expect(
      await acquireAfterPost(
        T712_HOST('edxitword'),
        (posted) => (posted ?? 0) + 1,
      ),
    ).toBeNull()
  })

  it('Task 712: refuses an echoed reply when the Source text changed after the request', async () => {
    const result = await acquireAfterPost(
      T712_HOST('edxitword'),
      (posted) => posted,
      true,
    )

    expect(result).toBeNull()
  })

  it('control: accepts a host text that equals the Source text up to line endings', async () => {
    const opened = hostDocument('editword', RAW_TABLE, '4')
    const typed = hostDocument('edxitword', RAW_TABLE, '4')
    const source = lf(opened)
    const { result } = await acquireAfterTyping(opened, source, typed)

    expect(result?.exact).toBe(typed)
  })

  it('accepts a host text whose table Lute padded after a mode switch', async () => {
    const opened = hostDocument('editword', RAW_TABLE, '4')
    const typed = hostDocument('edxitword', RAW_TABLE, '4')
    const source = `${lf(hostDocument('editword', PADDED_TABLE, '4'))}`
    const { result, es } = await acquireAfterTyping(opened, source, typed)

    expect(result?.exact).toBe(typed)
    expect(es.snapshotPair().exact).toBe(typed)
  })

  it('accepts a host text whose ordered list Vditor renumbered on a direct Source open', async () => {
    const opened = hostDocument('editword', RAW_TABLE, '5')
    const typed = hostDocument('edxitword', RAW_TABLE, '5')
    // Vditor shows `4. beta` for the host's `5. beta` and one more trailing line break.
    const source = `${lf(hostDocument('editword', RAW_TABLE, '4'))}\n`
    const { result, es } = await acquireAfterTyping(opened, source, typed)

    expect(result?.exact).toBe(typed)
    expect(es.snapshotPair().exact).toBe(typed)
  })

  it('refuses a stale host text that lacks the typed character', async () => {
    const opened = hostDocument('editword', RAW_TABLE, '5')
    const source = `${lf(hostDocument('editword', RAW_TABLE, '4'))}\n`
    const { result } = await acquireAfterTyping(opened, source, opened)

    expect(result).toBeNull()
  })

  it('refuses a host text with an unrelated difference', async () => {
    const opened = hostDocument('editword', RAW_TABLE, '5')
    const source = `${lf(hostDocument('editword', RAW_TABLE, '4'))}\n`
    const unrelated = hostDocument('edxitword', RAW_TABLE, '5').replace(
      'Tail.',
      'Changed tail.',
    )
    const { result, es } = await acquireAfterTyping(opened, source, unrelated)

    expect(result).toBeNull()
    expect(es.snapshotPair().exact).not.toBe(unrelated)
  })
})

describe('rendered memo (Task 700 d)', () => {
  beforeEach(() => {
    vi.useFakeTimers()
    document.body.innerHTML = ''
  })
  afterEach(() => {
    vi.useRealTimers()
    vi.unstubAllGlobals()
    vi.clearAllMocks()
  })

  interface MemoAuthority {
    acquireExactAuthority(opts?: {
      background?: boolean
    }): Promise<{ exact: string; rendered: string } | null>
    receiveExactAuthority(message: { requestId: string; content: string }): void
  }
  const identityLute = () => ({
    VditorIRDOM2Md: (html: string) => html,
    Md2VditorIRDOM: (md: string) => md,
  })
  // A real connected element stands in for the IR element; `getValue` is the whole-document read
  // under count. No owned exact text: the pair starts with `exact: null`.
  const bootMemo = () => {
    const getValue = vi.fn(() => 'RENDERED')
    const { es, post } = boot({ getValue })
    const el = document.createElement('div')
    document.body.append(el)
    h.activeEl = el as unknown as { textContent: string }
    ;(h.inner as { lute: unknown }).lute = identityLute()
    const authority = es as unknown as MemoAuthority
    const requestId = (): string =>
      post.mock.calls
        .map((call) => call[0])
        .find((message) => message?.command === 'request-exact-authority')
        .requestId
    return { es, post, el, getValue, authority, requestId }
  }
  // Let the MutationObserver deliver (jsdom queues a microtask) before the next read.
  const settle = () => Promise.resolve()

  it('reads once for a snapshot followed by a background acquire', () => {
    const { es, post, getValue, authority } = bootMemo()

    expect(es.snapshotPair().exact).toBeNull()
    void authority.acquireExactAuthority({ background: true })

    expect(getValue).toHaveBeenCalledTimes(1)
    expect(
      post.mock.calls.filter(
        (call) => call[0]?.command === 'request-exact-authority',
      ),
    ).toHaveLength(1)
  })

  it('adopts an unchanged-DOM reply without another read', async () => {
    const { es, getValue, authority, requestId } = bootMemo()
    es.snapshotPair()
    const pending = authority.acquireExactAuthority({ background: true })
    authority.receiveExactAuthority({
      requestId: requestId(),
      content: 'RENDERED',
    })

    expect(await pending).toEqual({ exact: 'RENDERED', rendered: 'RENDERED' })
    expect(es.snapshotPair().exact).toBe('RENDERED')
    expect(getValue).toHaveBeenCalledTimes(1)
  })

  it('refuses a reply after a DOM mutation changed the rendering', async () => {
    const { es, el, getValue, authority, requestId } = bootMemo()
    es.snapshotPair()
    const pending = authority.acquireExactAuthority({ background: true })
    el.textContent = 'typed'
    getValue.mockReturnValue('CHANGED')
    authority.receiveExactAuthority({
      requestId: requestId(),
      content: 'RENDERED',
    })

    expect(await pending).toBeNull()
    expect(getValue).toHaveBeenCalledTimes(2)
    expect(es.snapshotPair().exact).toBeNull()
  })

  it('reads again after a DOM mutation, an attribute change, a mode switch, a Lute change or invalidate()', async () => {
    const { es, el, getValue } = bootMemo()
    es.snapshotPair()
    es.snapshotPair()
    expect(getValue).toHaveBeenCalledTimes(1)

    el.append(document.createElement('p'))
    es.snapshotPair()
    expect(getValue).toHaveBeenCalledTimes(2)

    el.setAttribute('class', 'x')
    es.snapshotPair()
    expect(getValue).toHaveBeenCalledTimes(3)

    es.snapshotPair()
    expect(getValue).toHaveBeenCalledTimes(3)
    ;(
      window.vditor as unknown as { getCurrentMode: () => string }
    ).getCurrentMode = () => 'wysiwyg'
    es.snapshotPair()
    expect(getValue).toHaveBeenCalledTimes(4)

    ;(h.inner as { lute: unknown }).lute = identityLute()
    es.snapshotPair()
    expect(getValue).toHaveBeenCalledTimes(5)

    es.snapshotPair()
    expect(getValue).toHaveBeenCalledTimes(5)
    es.invalidate()
    es.snapshotPair()
    expect(getValue).toHaveBeenCalledTimes(6)
    await settle()
  })

  it('serializes on every call when the element is not a connected node', () => {
    const { es, getValue } = bootMemo()
    h.activeEl = { textContent: 'plain' }
    es.snapshotPair()
    es.snapshotPair()

    expect(getValue).toHaveBeenCalledTimes(2)
  })
})

// Task 700 (b): Vditor's delayed undo entry re-arms the pending edit after the idle post already
// published the same bytes. The checkpoint flush then ran the Task 58 save audit (a full Lute
// `getValue`) and posted the identical content a second time.
describe('recorded-entry checkpoint after an idle post (Task 700 b)', () => {
  beforeEach(() => {
    vi.useFakeTimers()
    vi.stubGlobal('requestAnimationFrame', (callback: FrameRequestCallback) =>
      window.setTimeout(() => callback(performance.now()), 0),
    )
    vi.stubGlobal('cancelAnimationFrame', (id: number) => clearTimeout(id))
  })
  afterEach(() => {
    vi.useRealTimers()
    vi.unstubAllGlobals()
    vi.clearAllMocks()
  })

  const bootLarge = (mode = 'ir') => {
    const getValue = vi.fn(() => 'FULL')
    const booted = boot({
      mode,
      blocks: 700,
      getValue,
      serialize: (html) => html,
    })
    return { ...booted, getValue }
  }
  const typeAndIdlePost = async (es: ReturnType<typeof boot>['es']) => {
    es.markUserInput()
    es.schedule()
    await vi.advanceTimersByTimeAsync(250)
  }

  it('skips the audit flush and the duplicate post, and still reports the entry as published', async () => {
    const { es, edits, getValue } = bootLarge()
    await typeAndIdlePost(es)
    expect(edits()).toHaveLength(1)
    getValue.mockClear()

    es.schedule()
    expect(es.flushHistoryInput({ recordedEntry: true })).toBe(true)

    expect(getValue).not.toHaveBeenCalled()
    expect(edits()).toHaveLength(1)
    await vi.advanceTimersByTimeAsync(500)
    expect(edits()).toHaveLength(1)
  })

  it('flushes and posts the new content when the DOM changed after the idle post', async () => {
    const { es, edits } = bootLarge()
    await typeAndIdlePost(es)
    h.inner!.ir!.element!.children[0].setAttribute('data-x', '1')
    h.inner!.ir!.element!.children[0].textContent = 'changed'

    es.schedule()
    expect(es.flushHistoryInput({ recordedEntry: true })).toBe(true)

    expect(edits()).toHaveLength(2)
  })

  it('keeps today flush, with the audit, when typing continued after the idle post', async () => {
    const { es, edits, getValue } = bootLarge()
    await typeAndIdlePost(es)
    getValue.mockClear()

    es.markUserInput()
    es.schedule()
    expect(es.flushHistoryInput({ recordedEntry: true })).toBe(true)

    expect(getValue).toHaveBeenCalledOnce()
    expect(edits()).toHaveLength(2)
  })

  it('keeps the audit for Undo/Redo flushes and for Save', async () => {
    const undo = bootLarge()
    await typeAndIdlePost(undo.es)
    undo.getValue.mockClear()
    undo.es.schedule()
    expect(undo.es.flushHistoryInput()).toBe(true)
    expect(undo.getValue).toHaveBeenCalledOnce()

    const save = bootLarge()
    await typeAndIdlePost(save.es)
    save.getValue.mockClear()
    save.es.schedule()
    save.es.flush()
    expect(save.getValue).toHaveBeenCalledOnce()
  })

  it('is unchanged in WYSIWYG (no incremental element)', async () => {
    const { es, edits } = bootLarge('wysiwyg')
    await typeAndIdlePost(es)
    es.schedule()
    expect(es.flushHistoryInput({ recordedEntry: true })).toBe(true)
    expect(edits()).toHaveLength(2)
  })

  it('flushes as today after an exact post: one audit and a new plain edit', async () => {
    const { es, edits, getValue } = bootLarge()
    await typeAndIdlePost(es)
    const firstSequence = edits()[0]![0].sequence
    es.postExact('exact bytes', { before: 'host' })
    getValue.mockClear()
    es.markUserInput()
    es.schedule()
    expect(es.flushHistoryInput({ recordedEntry: true })).toBe(true)
    // The exact post is not a plain post: the skip must not apply.
    expect(getValue).toHaveBeenCalledOnce()
    const plain = edits().filter((call) => !call[0].exact)
    expect(plain).toHaveLength(2)
    expect(plain[1]![0].sequence).toBeGreaterThan(firstSequence)
  })

  it('flushes as today after a host change: the audit runs or exact ownership settles it', async () => {
    const { es, edits, getValue } = bootLarge()
    await typeAndIdlePost(es)
    getValue.mockClear()
    es.reseed(undefined, 'host changed text')
    es.schedule()
    // The host now owns exact bytes: the exact-ownership settle (not the skip) handles the entry.
    // That branch never reaches the audit and posts nothing, so the skip is not what ran: with a
    // skip the checkpoint would not consult `exactTransactionMarkdown` at all.
    expect(es.flushHistoryInput({ recordedEntry: true })).toBe(true)
    expect(getValue).not.toHaveBeenCalled()
    expect(edits()).toHaveLength(1)
    // A typed edit after the reseed then flushes through today's path, with the audit.
    es.markUserInput()
    es.schedule()
    expect(es.flushHistoryInput({ recordedEntry: true })).toBe(true)
    expect(getValue).toHaveBeenCalledOnce()
    expect(edits()).toHaveLength(2)
  })

  it('the skip consumes the explicit-edit flag so a later edit carries no stale block', async () => {
    const { es, edits } = bootLarge()
    await typeAndIdlePost(es)
    const store = window as unknown as Record<string, unknown>
    store.__vmdeExplicitEditPending = Date.now()
    es.schedule()
    expect(es.flushHistoryInput({ recordedEntry: true })).toBe(true)
    expect(edits()).toHaveLength(1)
    expect(store.__vmdeExplicitEditPending).toBeUndefined()
  })
})

// Task 700 (D11): the exact-action acquire (Details toggle, duplicate line) must not post an
// unchanged plain edit when nothing is pending; that edit adds an Undo entry before the action.
describe('acquireExactAuthority with nothing pending (Task 700 D11)', () => {
  beforeEach(() => {
    vi.useFakeTimers()
    vi.stubGlobal('requestAnimationFrame', (callback: FrameRequestCallback) =>
      window.setTimeout(() => callback(performance.now()), 0),
    )
    vi.stubGlobal('cancelAnimationFrame', (id: number) => clearTimeout(id))
  })
  afterEach(() => {
    vi.useRealTimers()
    vi.unstubAllGlobals()
    vi.clearAllMocks()
  })
  type Acquirer = { acquireExactAuthority(): Promise<unknown> }
  const commands = (post: ReturnType<typeof vi.fn>, command: string) =>
    post.mock.calls.filter((call) => call[0]?.command === command)

  it('requests the exact text directly: no edit post, one request-exact-authority', () => {
    const { es, post } = boot({ mode: 'wysiwyg', getValue: () => 'MD' })

    void (es as unknown as Acquirer).acquireExactAuthority()

    expect(commands(post, 'edit')).toHaveLength(0)
    expect(commands(post, 'request-exact-authority')).toHaveLength(1)
  })

  it('flushes a trusted keystroke that has not scheduled a post yet', () => {
    const { es, post } = boot({ mode: 'wysiwyg', getValue: () => 'typed' })
    es.markUserInput()

    void (es as unknown as Acquirer).acquireExactAuthority()

    expect(commands(post, 'edit')).toHaveLength(1)
    const order = post.mock.calls.map((call) => call[0]?.command)
    expect(order.indexOf('edit')).toBeLessThan(
      order.indexOf('request-exact-authority'),
    )
  })

  it('still flushes pending typing first', () => {
    const { es, post } = boot({ mode: 'wysiwyg', getValue: () => 'typed' })
    es.markUserInput()
    es.schedule()

    void (es as unknown as Acquirer).acquireExactAuthority()

    expect(commands(post, 'edit')).toHaveLength(1)
    expect(commands(post, 'request-exact-authority')).toHaveLength(1)
    const order = post.mock.calls.map((call) => call[0]?.command)
    expect(order.indexOf('edit')).toBeLessThan(
      order.indexOf('request-exact-authority'),
    )
  })
})

// Task 733 / 007-B: while the model is live the publication sites ask the delta publisher first.
describe('createEditSync with a live text model (007-B)', () => {
  beforeEach(() => {
    vi.useFakeTimers()
  })
  afterEach(() => {
    vi.useRealTimers()
    vi.unstubAllGlobals()
    vi.clearAllMocks()
  })

  function live(
    overrides: { canPublish?: boolean; suppressed?: boolean } = {},
  ) {
    const results: PrepareResult[] = []
    const state = { awaiting: false, owns: true, dirty: false, text: 'alpha\n' }
    const port: DeltaSessionPort = {
      prepareDelta: vi.fn(
        (): PrepareResult => results.shift() ?? { kind: 'nothing' },
      ),
      epoch: () => 3,
      awaiting: () => state.awaiting,
      hasDirty: () => state.dirty,
      modelText: () => state.text,
      rebind: vi.fn(),
      markPublishedWhole: vi.fn(),
      clearForms: vi.fn(),
    }
    const session = {
      beforeWholeTextPost: vi.fn(() => undefined),
      onModeChange: vi.fn(),
      turnOff: vi.fn(),
      deltaPort: () => port,
      canPublishDelta: () => overrides.canPublish ?? true,
      ownsText: () => state.owns,
      onWholeTextPublished: vi.fn(),
      recordFallback: vi.fn(),
      markExplicitAtCaret: vi.fn(),
      // Task 733 / 010: the apply of an exact action by units and the rebuild after a caller's setValue.
      applyText: vi.fn((): ApplyOutcome => ({ kind: 'applied' })),
      rebuildAfterExact: vi.fn(),
    }
    const getValue = vi.fn(() => 'FULL')
    const rig = boot({
      getValue,
      modelSession: session,
      suppressed: overrides.suppressed,
    })
    const deltas = () =>
      rig.post.mock.calls.filter((c) => c[0]?.command === 'edit-delta')
    return { ...rig, results, state, port, session, getValue, deltas }
  }
  const typed = {
    kind: 'changes' as const,
    before: 'alpha\n',
    changes: [{ from: 5, to: 5, insert: 'X' }],
  }

  it('a typed letter posts one edit-delta and no edit, and reads no full document', () => {
    const t = live()
    t.results.push(typed)
    t.es.schedule()
    vi.advanceTimersByTime(250)
    expect(t.deltas()).toHaveLength(1)
    expect(t.deltas()[0][0]).toMatchObject({
      command: 'edit-delta',
      epoch: 3,
      sequence: 1,
      changes: [{ oldText: '', text: 'X' }],
    })
    expect(t.edits()).toHaveLength(0)
    expect(t.getValue).not.toHaveBeenCalled()
  })

  it('sequences follow one another across idle posts', () => {
    const t = live()
    t.results.push(typed, typed)
    t.es.schedule()
    vi.advanceTimersByTime(250)
    t.es.schedule()
    vi.advanceTimersByTime(250)
    expect(t.deltas().map((c) => c[0].sequence)).toEqual([1, 2])
  })

  it('an idle with nothing new posts nothing', () => {
    const t = live()
    t.es.schedule()
    vi.advanceTimersByTime(250)
    expect(
      t.post.mock.calls.filter((c) => c[0]?.command !== 'docMode'),
    ).toEqual([])
  })

  it('flush posts a delta for pending typing', () => {
    const t = live()
    t.results.push(typed)
    t.es.markUserInput()
    t.es.schedule()
    t.es.flush()
    expect(t.deltas()).toHaveLength(1)
    expect(t.edits()).toHaveLength(0)
  })

  it('a model fallback posts one whole-text edit with rebind, counts the reason and awaits the answer', () => {
    const t = live()
    t.results.push({ kind: 'fallback', reason: 'unproven-unit' })
    t.es.schedule()
    vi.advanceTimersByTime(250)
    expect(t.deltas()).toHaveLength(0)
    expect(t.edits()).toHaveLength(1)
    expect(t.edits()[0][0]).toMatchObject({
      command: 'edit',
      content: 'FULL',
      rebind: true,
      sequence: expect.any(Number),
    })
    expect(t.session.recordFallback).toHaveBeenCalledWith('unproven-unit')
    expect(t.session.onWholeTextPublished).toHaveBeenCalledWith(
      t.edits()[0][0].sequence,
    )
    expect(t.port.markPublishedWhole).toHaveBeenCalled()
    // The shadow prediction is not repeated for a fallback publication.
    expect(t.session.beforeWholeTextPost).not.toHaveBeenCalled()
  })

  it('while an answer is awaited idle posts nothing and re-arms, and flush posts whole-text', () => {
    const t = live()
    t.state.awaiting = true
    t.state.dirty = true
    t.es.schedule()
    vi.advanceTimersByTime(250)
    expect(t.post.mock.calls.some((c) => c[0]?.command === 'edit')).toBe(false)
    expect(t.port.prepareDelta).not.toHaveBeenCalled()
    // The pending-edit timer ran again for the dirty unit.
    vi.advanceTimersByTime(250)
    t.es.markUserInput()
    t.es.schedule()
    t.es.flush()
    expect(t.edits()).toHaveLength(1)
    expect(t.session.recordFallback).toHaveBeenCalledWith('awaiting-rebind')
  })

  it("a model that cannot publish keeps today's whole-text post and its shadow call", () => {
    const t = live({ canPublish: false })
    t.es.schedule()
    vi.advanceTimersByTime(250)
    expect(t.edits()).toHaveLength(1)
    expect(t.deltas()).toHaveLength(0)
    expect(t.session.beforeWholeTextPost).toHaveBeenCalled()
    expect(t.port.prepareDelta).not.toHaveBeenCalled()
  })

  it('a throwing publisher turns the model off and the edit goes out as before', () => {
    const t = live()
    ;(t.port.prepareDelta as ReturnType<typeof vi.fn>).mockImplementation(
      () => {
        throw new Error('boom')
      },
    )
    t.es.schedule()
    vi.advanceTimersByTime(250)
    expect(t.session.turnOff).toHaveBeenCalledWith('sync-error')
    expect(t.edits()).toHaveLength(1)
  })

  it('the explicit-edit mark reaches the model before the publication', () => {
    const t = live()
    ;(window as unknown as Record<string, unknown>).__vmdeExplicitEditPending =
      Date.now()
    t.results.push(typed)
    t.es.schedule()
    vi.advanceTimersByTime(250)
    expect(t.session.markExplicitAtCaret).toHaveBeenCalledOnce()
    expect(t.deltas()).toHaveLength(1)
  })

  it('a composition publishes nothing until the flush', () => {
    let composing = true
    const results: PrepareResult[] = [typed]
    const { es, post } = boot({
      isComposing: () => composing,
      modelSession: {
        beforeWholeTextPost: vi.fn(),
        onModeChange: vi.fn(),
        turnOff: vi.fn(),
        deltaPort: () => ({
          prepareDelta: (): PrepareResult =>
            results.shift() ?? { kind: 'nothing' },
          epoch: () => 3,
          awaiting: () => false,
          hasDirty: () => false,
          modelText: () => 'alpha\n',
          rebind: vi.fn(),
          markPublishedWhole: vi.fn(),
          clearForms: vi.fn(),
        }),
        canPublishDelta: () => true,
        ownsText: () => true,
        onWholeTextPublished: vi.fn(),
        recordFallback: vi.fn(),
        markExplicitAtCaret: vi.fn(),
      },
    })
    es.schedule()
    vi.advanceTimersByTime(250)
    expect(post.mock.calls.some((c) => c[0]?.command === 'edit-delta')).toBe(
      false,
    )
    composing = false
    es.flush()
    expect(post.mock.calls.some((c) => c[0]?.command === 'edit-delta')).toBe(
      true,
    )
  })

  it('exact readers answer from the model text without a full read while it owns the text', () => {
    const t = live()
    expect(t.es.snapshotExactMarkdown()).toBe('alpha\n')
    expect(t.es.ownsExact()).toBe(true)
    expect(t.getValue).not.toHaveBeenCalled()
  })

  it('exact readers publish pending typing first', () => {
    const t = live()
    t.results.push(typed)
    t.state.text = 'alphaX\n'
    expect(t.es.snapshotExactMarkdown()).toBe('alphaX\n')
    expect(t.deltas()).toHaveLength(1)
  })

  it('acquireExactAuthority resolves from the model text with no host request', async () => {
    const t = live()
    const pair = await t.es.acquireExactAuthority({ publish: true })
    expect(pair?.exact).toBe('alpha\n')
    expect(
      t.post.mock.calls.some(
        (c) => c[0]?.command === 'request-exact-authority',
      ),
    ).toBe(false)
  })

  it('acquireExactAuthority pins the acquire-time rendering for its callers (DR2)', async () => {
    const t = live()
    t.getValue.mockReturnValue('FIRST')
    const pair = await t.es.acquireExactAuthority({ publish: true })
    // The DOM changes after the acquire (a refusal rollback): the pair keeps what it was acquired on.
    t.getValue.mockReturnValue('LATER')
    document.body.append(document.createElement('p'))
    expect(pair?.rendered).toBe('FIRST')
  })

  it('acquireExactAuthority reads the rendering only on first use with lazyRendering (DR1)', async () => {
    const t = live()
    const pair = await t.es.acquireExactAuthority({
      publish: true,
      lazyRendering: true,
    })
    expect(pair?.exact).toBe('alpha\n')
    expect(t.getValue).not.toHaveBeenCalled()
    expect(typeof pair?.rendered).toBe('string')
  })

  it('exact readers fall back to the existing code while the text is awaited or untrusted', () => {
    const t = live()
    t.state.owns = false
    t.es.snapshotExactMarkdown()
    expect(t.port.prepareDelta).not.toHaveBeenCalled()
  })

  it('rewrap after a delta asks the host to rewrap the document', () => {
    const t = live()
    t.results.push(typed)
    t.es.markUserInput()
    t.es.schedule()
    t.es.prepareRewrap()
    expect(t.deltas()).toHaveLength(1)
    expect(
      t.post.mock.calls.some(
        (c) => c[0]?.command === 'request-rewrap-document',
      ),
    ).toBe(true)
  })

  it('exact readers return the model text without publishing while an action applies (review M3)', () => {
    const t = live()
    t.results.push(typed)
    t.es.setActionApplying(true)
    expect(t.es.snapshotExactMarkdown()).toBe('alpha\n')
    expect(t.port.prepareDelta).not.toHaveBeenCalled()
    t.es.setActionApplying(false)
  })

  // DR1: a caller that ran its own setValue keeps the whole-text exact post, named against the model
  // text (Task 607's `before` guard refuses it on a host the editor never saw).
  it('an exact action after typing names the model text as the bytes it expects the host to hold', () => {
    const t = live()
    t.results.push(typed)
    t.state.text = 'alphaX\n'
    expect(t.es.snapshotExactMarkdown()).toBe('alphaX\n')
    t.post.mockClear()
    t.es.postExact('ALPHA\n')
    expect(t.deltas()).toHaveLength(0)
    const exact = t.post.mock.calls.find((c) => c[0]?.command === 'edit')
    expect(exact?.[0]).toMatchObject({
      exact: true,
      before: 'alphaX\n',
      content: 'ALPHA\n',
    })
    expect(t.session.rebuildAfterExact).not.toHaveBeenCalled()
  })

  it('a history replay keeps the whole-text exact post', () => {
    const t = live()
    t.post.mockClear()
    t.es.postExact('ALPHA\n', { history: 'undo', rollback: false })
    expect(t.deltas()).toHaveLength(0)
    expect(t.edits()).toHaveLength(1)
    expect(t.edits()[0][0]).toMatchObject({
      exact: true,
      content: 'ALPHA\n',
      history: 'undo',
    })
    expect(t.session.rebuildAfterExact).not.toHaveBeenCalled()
  })

  // Task 733 / 036 (E, fix design 3.5): a refused history post ends an active replay; the host text renders
  // through the session's bounded writer, not by setValue, and the edit names the host bytes from then on.
  it('a refused history post during a replay hands the host text to the replay recovery', () => {
    const t = live()
    const recoverReplay = vi.fn(() => 'recovering' as const)
    ;(t.session as Record<string, unknown>).recoverReplay = recoverReplay
    const setValue = vi.fn()
    ;(window.vditor as unknown as { setValue: unknown }).setValue = setValue
    const requestId = t.es.postExact('ALPHA\n', {
      history: 'undo',
      rollback: false,
    })
    t.es.receiveExactRefusal({ requestId, content: 'host\n' })
    expect(recoverReplay).toHaveBeenCalledOnce()
    expect(recoverReplay.mock.calls[0]).toEqual([
      'host\n',
      undefined,
      undefined,
      expect.any(Function),
    ])
    expect(setValue).not.toHaveBeenCalled()
    expect(t.getValue).not.toHaveBeenCalled()
    // A recovery that cannot render by units renders the host text whole and rebuilds the model.
    recoverReplay.mockReturnValueOnce('fallback' as never)
    const second = t.es.postExact('BETA\n', {
      history: 'redo',
      rollback: false,
    })
    t.es.receiveExactRefusal({ requestId: second, content: 'host2\n' })
    expect(setValue).toHaveBeenCalledExactlyOnceWith('host2\n')
    expect(t.session.rebuildAfterExact).toHaveBeenCalledWith('host2\n')
  })

  it('a refused history post with no replay active keeps today behaviour (DOM kept, no setValue)', () => {
    const t = live()
    const recoverReplay = vi.fn(() => 'none' as const)
    ;(t.session as Record<string, unknown>).recoverReplay = recoverReplay
    const setValue = vi.fn()
    ;(window.vditor as unknown as { setValue: unknown }).setValue = setValue
    const requestId = t.es.postExact('ALPHA\n', {
      history: 'undo',
      rollback: false,
    })
    t.es.receiveExactRefusal({ requestId, content: 'host\n' })
    expect(recoverReplay).toHaveBeenCalledOnce()
    expect(setValue).not.toHaveBeenCalled()
    // A refused post that is no history post never reaches the recovery.
    const plain = t.es.postExact('GAMMA\n', { rollback: false })
    t.es.receiveExactRefusal({ requestId: plain, content: 'host\n' })
    expect(recoverReplay).toHaveBeenCalledOnce()
  })

  it('applyExactText applies by units and posts one delta, reading no full document', () => {
    const t = live()
    t.post.mockClear()
    expect(t.es.applyExactText('ALPHA\n')).toBe('applied')
    expect(t.session.applyText).toHaveBeenCalledExactlyOnceWith(
      [{ from: 0, to: 5, insert: 'ALPHA' }],
      'exact',
    )
    expect(t.deltas()).toHaveLength(1)
    expect(t.deltas()[0][0]).toMatchObject({
      command: 'edit-delta',
      epoch: 3,
      sequence: 1,
      changes: [{ oldText: 'alpha', text: 'ALPHA' }],
    })
    expect(t.edits()).toHaveLength(0)
    expect(t.getValue).not.toHaveBeenCalled()
    expect(t.session.rebuildAfterExact).not.toHaveBeenCalled()
  })

  it('applyExactText returns fallback and posts nothing when the model falls back', () => {
    const t = live()
    t.session.applyText.mockReturnValueOnce({
      kind: 'fallback',
      reason: 'dependent-construct',
    })
    t.post.mockClear()
    expect(t.es.applyExactText('ALPHA\n')).toBe('fallback')
    expect(t.deltas()).toHaveLength(0)
    expect(t.edits()).toHaveLength(0)
  })

  it('applyExactText falls back without applying when the model does not own the text or an answer is awaited', () => {
    const notOwned = live()
    notOwned.state.owns = false
    expect(notOwned.es.applyExactText('ALPHA\n')).toBe('fallback')
    expect(notOwned.session.applyText).not.toHaveBeenCalled()
    const awaiting = live()
    awaiting.state.awaiting = true
    expect(awaiting.es.applyExactText('ALPHA\n')).toBe('fallback')
    expect(awaiting.session.applyText).not.toHaveBeenCalled()
  })

  // Q-79 OQ-5: the apply wrote the DOM, then the publisher refused the delta (an answer became
  // awaited): the whole text goes as today's exact edit and no caller setValue follows.
  it('applyExactText posts the whole-text exact edit and returns applied when the delta falls back after the apply', () => {
    const t = live()
    t.session.applyText.mockImplementationOnce((): ApplyOutcome => {
      t.state.awaiting = true
      return { kind: 'applied' }
    })
    t.post.mockClear()
    expect(t.es.applyExactText('ALPHA\n')).toBe('applied')
    expect(t.deltas()).toHaveLength(0)
    expect(t.edits()).toHaveLength(1)
    expect(t.edits()[0][0]).toMatchObject({
      exact: true,
      content: 'ALPHA\n',
      before: 'alpha\n',
    })
  })

  it('postExact keeps the guarded whole post when the caller names other host bytes (010-R F5)', () => {
    const t = live()
    t.post.mockClear()
    t.es.postExact('ALPHA\n', { before: 'older host bytes\n' })
    expect(t.deltas()).toHaveLength(0)
    expect(t.edits()).toHaveLength(1)
    expect(t.edits()[0][0]).toMatchObject({
      exact: true,
      before: 'older host bytes\n',
    })
    expect(t.session.rebuildAfterExact).not.toHaveBeenCalled()
  })

  it('postExact posts no delta while suppressed (010-R F13)', () => {
    const t = live({ suppressed: true })
    t.post.mockClear()
    t.es.postExact('ALPHA\n')
    expect(t.deltas()).toHaveLength(0)
    expect(t.session.rebuildAfterExact).not.toHaveBeenCalled()
  })

  it('applyExactText leaves typing outside the action pending and publishes it (010-R F7)', () => {
    const t = live()
    t.post.mockClear()
    t.state.dirty = true
    t.es.markUserInput()
    t.es.schedule()
    expect(t.es.applyExactText('ALPHA\n')).toBe('applied')
    expect(t.deltas()).toHaveLength(1)
    t.state.text = 'ALPHA\n'
    t.results.push({
      kind: 'changes',
      before: 'ALPHA\n',
      changes: [{ from: 5, to: 5, insert: 'X' }],
    })
    vi.advanceTimersByTime(1000)
    expect(t.deltas()).toHaveLength(2)
  })

  it('postExact after a setValue cancels the pending typing (010-R N5)', () => {
    const t = live()
    t.post.mockClear()
    t.state.dirty = true
    t.es.markUserInput()
    t.es.schedule()
    t.es.postExact('ALPHA\n')
    expect(t.edits()).toHaveLength(1)
    t.results.push({
      kind: 'changes',
      before: 'alpha\n',
      changes: [{ from: 5, to: 5, insert: 'X' }],
    })
    vi.advanceTimersByTime(1000)
    expect(t.deltas()).toHaveLength(0)
  })

  it('applyExactText keeps the whole-text path for a history replay', () => {
    const t = live()
    expect(
      t.es.applyExactText('ALPHA\n', { history: 'redo', rollback: false }),
    ).toBe('fallback')
    expect(t.session.applyText).not.toHaveBeenCalled()
  })

  it('equivalentToHost is true when the model has nothing left to publish and false after a delta', () => {
    const t = live()
    expect(t.es.equivalentToHost('anything')).toBe(true)
    t.results.push(typed)
    expect(t.es.equivalentToHost('anything')).toBe(false)
    expect(t.deltas()).toHaveLength(1)
  })

  it('a recorded undo entry with nothing new posts nothing and with typing posts a delta', () => {
    const t = live()
    t.es.schedule()
    expect(t.es.flushHistoryInput({ recordedEntry: true })).toBe(true)
    expect(t.deltas()).toHaveLength(0)
    t.results.push(typed)
    t.es.schedule()
    t.es.flushHistoryInput({ recordedEntry: true })
    expect(t.deltas()).toHaveLength(1)
    expect(t.edits()).toHaveLength(0)
  })

  it('the source revision advances on a delta and stays on nothing', () => {
    const t = live()
    const before = t.es.snapshotRevision()
    t.es.schedule()
    vi.advanceTimersByTime(250)
    expect(t.es.snapshotRevision()).toBe(before)
    t.results.push(typed)
    t.es.schedule()
    vi.advanceTimersByTime(250)
    expect(t.es.snapshotRevision()).not.toBe(before)
  })

  it('a host-originated rebind that left typing schedules a publication and the next post is whole-text (review M1)', () => {
    const t = live()
    t.results.push(typed)
    t.es.schedule()
    vi.advanceTimersByTime(250)
    expect(t.deltas()).toHaveLength(1)
    // The host wrote by itself and its rebind lacks the typing; the model now sees nothing to publish.
    t.es.deltaSync?.onRebind({
      epoch: 4,
      afterSequence: 0,
      content: 'host text\n',
    })
    ;(t.port as { epoch: () => number }).epoch = () => 4
    vi.advanceTimersByTime(250)
    expect(t.edits()).toHaveLength(1)
    expect(t.session.recordFallback).toHaveBeenCalledWith('host-write')
  })

  it('input from a mode switch after deltas posts nothing in WYSIWYG', () => {
    const t = live()
    t.results.push(typed)
    t.es.schedule()
    vi.advanceTimersByTime(250)
    ;(window.vditor as { getCurrentMode: () => string }).getCurrentMode = () =>
      'wysiwyg'
    t.post.mockClear()
    t.es.schedule()
    vi.advanceTimersByTime(250)
    expect(
      t.post.mock.calls.filter(
        (c) => c[0]?.command === 'edit' || c[0]?.command === 'edit-delta',
      ),
    ).toHaveLength(0)
  })

  it("an Undo or Redo transition keeps today's unsequenced text pair", () => {
    const t = live()
    t.es.markUserInput()
    expect(typeof t.es.historyText).toBe('function')
    expect(t.es.historyText()).toBe('FULL')
  })
})

// Task 733 / 019 (C3 Q-155, C4 Q-156, 019-A1): Source with a live Source model. The Source DOM is split
// per chunk, so its text is not the host bytes: while the session owns the text, the whole-DOM readers
// return the model text (after publishing a pending key). After a Source delta, a post without user input
// (the post after Undo, a Rewrap) publishes instead of being taken for a mode switch.
describe('019 Source with a live model', () => {
  beforeEach(() => {
    vi.useFakeTimers()
  })
  afterEach(() => {
    vi.useRealTimers()
    vi.unstubAllGlobals()
    vi.clearAllMocks()
  })

  function liveSv() {
    const results: PrepareResult[] = []
    const state = { owns: true, dirty: false, text: 'alpha\n' }
    const port: DeltaSessionPort = {
      prepareDelta: vi.fn((): PrepareResult => {
        const next = results.shift()
        if (next?.kind === 'changes') {
          state.text = 'alphaX\n'
          state.dirty = false
        }
        return next ?? { kind: 'nothing' }
      }),
      epoch: () => 3,
      awaiting: () => false,
      hasDirty: () => state.dirty,
      modelText: () => state.text,
      rebind: vi.fn(),
      markPublishedWhole: vi.fn(),
      clearForms: vi.fn(),
    }
    const session = {
      beforeWholeTextPost: vi.fn(() => undefined),
      onModeChange: vi.fn(),
      turnOff: vi.fn(),
      deltaPort: () => port,
      canPublishDelta: () => true,
      ownsText: () => state.owns,
      modeSwitchText: () => (state.dirty ? undefined : state.text),
      onWholeTextPublished: vi.fn(),
      recordFallback: vi.fn(),
      markExplicitAtCaret: vi.fn(),
      applyText: vi.fn((): ApplyOutcome => ({ kind: 'applied' })),
      rebuildAfterExact: vi.fn(),
    }
    const rig = boot({
      mode: 'sv',
      getValue: () => 'FULL',
      modelSession: session,
    })
    // The Source root as the per-chunk spin leaves it: its text differs from the host bytes.
    const root = document.createElement('pre')
    root.innerHTML = '<div data-block="0">DOM TEXT\n</div>'
    h.activeEl = root as unknown as { textContent: string }
    const deltas = () =>
      rig.post.mock.calls.filter((c) => c[0]?.command === 'edit-delta')
    return { ...rig, results, state, port, session, deltas }
  }
  const typed = {
    kind: 'changes' as const,
    before: 'alpha\n',
    changes: [{ from: 5, to: 5, insert: 'X' }],
  }

  /** One key typed and published as a delta. */
  const typeAndPublish = (t: ReturnType<typeof liveSv>) => {
    t.results.push(typed)
    t.es.markUserInput()
    t.es.schedule()
    vi.advanceTimersByTime(250)
    expect(t.deltas()).toHaveLength(1)
  }

  it('the post after an Undo, with no user input, publishes after a Source delta (C4)', () => {
    const t = liveSv()
    typeAndPublish(t)
    t.results.push({ ...typed, before: 'alphaX\n' })
    t.es.schedule()
    vi.advanceTimersByTime(250)
    expect(t.deltas()).toHaveLength(2)
  })

  it('a Rewrap post (invalidate, then schedule) publishes after a Source delta (C4)', () => {
    const t = liveSv()
    typeAndPublish(t)
    t.results.push({ ...typed, before: 'alphaX\n' })
    t.es.invalidate()
    t.es.schedule()
    vi.advanceTimersByTime(250)
    expect(t.deltas()).toHaveLength(2)
  })

  it('historyText and the rendered snapshot are the model text while the session owns it (C3)', () => {
    const t = liveSv()
    expect(t.es.historyText()).toBe('alpha\n')
    expect(t.es.snapshotPair().rendered).toBe('alpha\n')
  })

  it('a key typed without a sync is published first and is in the Source text (019-A1)', () => {
    const t = liveSv()
    t.state.dirty = true
    t.results.push(typed)
    t.es.markUserInput()
    expect(t.es.historyText()).toBe('alphaX\n')
    expect(t.deltas()).toHaveLength(1)
  })
})

// Task 733 / 020 (W-E, Q-168): the post after an Undo (no user input) that follows a WYSIWYG delta
// publishes. A delta recorded as 'ir' made it look like a switch into WYSIWYG, and `postEdit` returned
// without publishing (020-E `probe-z.log`). 019's C4 fix (Q-156) records the editor's current mode.
describe('020 WYSIWYG delta then a post without user input', () => {
  beforeEach(() => {
    vi.useFakeTimers()
  })
  afterEach(() => {
    vi.useRealTimers()
    vi.unstubAllGlobals()
    vi.clearAllMocks()
  })

  it('the post after an Undo publishes after a WYSIWYG delta (W-E)', () => {
    const results: PrepareResult[] = []
    const port: DeltaSessionPort = {
      prepareDelta: vi.fn(
        (): PrepareResult => results.shift() ?? { kind: 'nothing' },
      ),
      epoch: () => 3,
      awaiting: () => false,
      hasDirty: () => false,
      modelText: () => 'alphaX\n',
      rebind: vi.fn(),
      markPublishedWhole: vi.fn(),
      clearForms: vi.fn(),
    }
    const session = {
      beforeWholeTextPost: vi.fn(() => undefined),
      onModeChange: vi.fn(),
      turnOff: vi.fn(),
      deltaPort: () => port,
      canPublishDelta: () => true,
      ownsText: () => true,
      onWholeTextPublished: vi.fn(),
      recordFallback: vi.fn(),
      markExplicitAtCaret: vi.fn(),
      applyText: vi.fn((): ApplyOutcome => ({ kind: 'applied' })),
      rebuildAfterExact: vi.fn(),
    }
    const rig = boot({
      mode: 'wysiwyg',
      getValue: () => 'FULL',
      modelSession: session,
    })
    const deltas = () =>
      rig.post.mock.calls.filter((c) => c[0]?.command === 'edit-delta')
    const key = {
      kind: 'changes' as const,
      before: 'alpha\n',
      changes: [{ from: 5, to: 5, insert: 'X' }],
    }
    results.push(key)
    rig.es.markUserInput()
    rig.es.schedule()
    vi.advanceTimersByTime(250)
    expect(deltas()).toHaveLength(1)
    // The Undo's post: no user input, the DOM changed back.
    results.push({ ...key, before: 'alphaX\n' })
    rig.es.schedule()
    vi.advanceTimersByTime(250)
    expect(deltas(), 'the post after Undo').toHaveLength(2)
    expect(session.onModeChange).not.toHaveBeenCalled()
  })
})

// Task 733 / 022 (Q-183): while the model session holds a history transition (a whole post awaits its
// rebind answer), the whole-text post sites serialize nothing and post nothing: Vditor's restore
// would otherwise go out as the normalized whole text before the answer.
describe('022 whole-text posts while a history transition is held', () => {
  beforeEach(() => {
    vi.useFakeTimers()
  })
  afterEach(() => {
    vi.useRealTimers()
    vi.unstubAllGlobals()
    vi.clearAllMocks()
  })

  function heldBoot(held: { value: boolean }) {
    const getValue = vi.fn(() => 'RESTORED')
    const beforeWholeTextPost = vi.fn(() => ({ rebind: true as const }))
    const booted = boot({
      getValue,
      modelSession: {
        beforeWholeTextPost,
        onModeChange: vi.fn(),
        turnOff: vi.fn(),
        publicationHeld: () => held.value,
      } as any,
    })
    return { ...booted, getValue, beforeWholeTextPost }
  }

  it('an idle post serializes nothing and posts nothing while held', () => {
    const held = { value: true }
    const t = heldBoot(held)
    t.es.markUserInput()
    t.es.schedule()
    vi.advanceTimersByTime(250)
    expect(t.edits()).toHaveLength(0)
    expect(t.getValue).not.toHaveBeenCalled()
    expect(t.beforeWholeTextPost).not.toHaveBeenCalled()
  })

  it('a flush and an exact post post nothing while held', () => {
    const held = { value: true }
    const t = heldBoot(held)
    t.es.markUserInput()
    t.es.flush()
    t.es.postExact('exact text', { before: 'host' })
    expect(t.edits()).toHaveLength(0)
    expect(t.beforeWholeTextPost).not.toHaveBeenCalled()
  })

  // Q-191: the unit engine's Undo publishes through `publishHistory`, whose awaiting fallback is
  // `publishWhole` (the fifth post site).
  it('a history publication that falls back to the whole text posts nothing while held', () => {
    const held = { value: true }
    const port = {
      prepareDelta: vi.fn(() => ({ kind: 'nothing' as const })),
      epoch: () => 3,
      awaiting: () => true,
      hasDirty: () => false,
      modelText: () => 'kept\n',
      rebind: vi.fn(),
      markPublishedWhole: vi.fn(),
      clearForms: vi.fn(),
    }
    const getValue = vi.fn(() => 'RESTORED')
    const onWholeTextPublished = vi.fn()
    const rig = boot({
      getValue,
      modelSession: {
        beforeWholeTextPost: vi.fn(() => ({ rebind: true as const })),
        onModeChange: vi.fn(),
        turnOff: vi.fn(),
        deltaPort: () => port,
        canPublishDelta: () => true,
        ownsText: () => false,
        onWholeTextPublished,
        recordFallback: vi.fn(),
        publicationHeld: () => held.value,
      } as any,
    })
    rig.es.deltaSync?.publishHistory('undo', 1)
    expect(rig.edits()).toHaveLength(0)
    expect(getValue).not.toHaveBeenCalled()
    expect(onWholeTextPublished).not.toHaveBeenCalled()
  })

  // H2 fix design rev2 (D6.3): while a replay is live, abandoned or recovering the session holds whole
  // posts only (`publicationHeld(true)`); `publishWhole` then serializes nothing and posts nothing.
  it('D6.3: publishWhole posts nothing and serializes nothing while the session holds whole posts', () => {
    const port = {
      prepareDelta: vi.fn(() => ({ kind: 'nothing' as const })),
      epoch: () => 3,
      awaiting: () => true,
      hasDirty: () => false,
      modelText: () => 'kept\n',
      rebind: vi.fn(),
      markPublishedWhole: vi.fn(),
      clearForms: vi.fn(),
    }
    const getValue = vi.fn(() => 'HALF RENDERED')
    const onWholeTextPublished = vi.fn()
    const asked: Array<boolean | undefined> = []
    const rig = boot({
      getValue,
      modelSession: {
        beforeWholeTextPost: vi.fn(() => ({ rebind: true as const })),
        onModeChange: vi.fn(),
        turnOff: vi.fn(),
        deltaPort: () => port,
        canPublishDelta: () => true,
        ownsText: () => false,
        onWholeTextPublished,
        recordFallback: vi.fn(),
        publicationHeld: (whole?: boolean) => {
          asked.push(whole)
          return whole === true
        },
      } as any,
    })
    rig.es.deltaSync?.publishHistory('undo', 1)
    expect(rig.edits()).toHaveLength(0)
    expect(getValue).not.toHaveBeenCalled()
    expect(onWholeTextPublished).not.toHaveBeenCalled()
    expect(asked).toContain(true)
  })

  it('reserveSequence takes the next whole-text sequence', () => {
    const held = { value: false }
    const t = heldBoot(held)
    const reserved = (t.es as any).reserveSequence() as number
    t.es.schedule()
    vi.advanceTimersByTime(250)
    expect(t.edits()[0][0].sequence).toBe(reserved + 1)
  })
})

// ---- 036 core C6 (S1, S2, R33.3, R34.3): Save during a replay ----
describe('036 core C6 Save', () => {
  beforeEach(() => {
    vi.useFakeTimers()
  })
  afterEach(() => {
    vi.useRealTimers()
    vi.unstubAllGlobals()
    vi.clearAllMocks()
  })

  function saving() {
    const results: PrepareResult[] = []
    const port: DeltaSessionPort = {
      prepareDelta: vi.fn(
        (): PrepareResult => results.shift() ?? { kind: 'nothing' },
      ),
      epoch: () => 3,
      awaiting: () => false,
      hasDirty: () => false,
      modelText: () => 'alpha\n',
      rebind: vi.fn(),
      markPublishedWhole: vi.fn(),
      clearForms: vi.fn(),
    }
    const state = { owns: true, blocked: false, busy: false, mark: 0 }
    const wakes = new Set<() => void>()
    const session = {
      beforeWholeTextPost: vi.fn(() => undefined),
      onModeChange: vi.fn(),
      turnOff: vi.fn(),
      deltaPort: () => port,
      canPublishDelta: () => true,
      ownsText: () => true,
      onWholeTextPublished: vi.fn(),
      recordFallback: vi.fn(),
      markExplicitAtCaret: vi.fn(),
      ownsHostForSave: () => state.owns,
      saveBlocked: () => state.blocked,
      saveProofMark: () => state.mark,
      countSaveUnproven: vi.fn(),
      exactBusy: () => state.busy,
      onSaveWake: (listener: () => void) => {
        wakes.add(listener)
        return () => wakes.delete(listener)
      },
    }
    const getValue = vi.fn(() => 'FULL')
    const rig = boot({ getValue, modelSession: session })
    const replies: string[] = []
    const save = () => rig.es.flushForSave((outcome) => replies.push(outcome))
    const wake = () => {
      for (const listener of [...wakes]) listener()
    }
    const deltas = () =>
      rig.post.mock.calls.filter((c) => c[0]?.command === 'edit-delta')
    return {
      ...rig,
      results,
      state,
      session,
      getValue,
      replies,
      save,
      wake,
      deltas,
    }
  }
  const typed = {
    kind: 'changes' as const,
    before: 'alpha\n',
    changes: [{ from: 5, to: 5, insert: 'X' }],
  }

  it('S1 clean: under the token a clean model answers clean with zero getValue and no post', () => {
    const t = saving()
    t.save()
    expect(t.replies).toEqual(['clean'])
    expect(t.getValue).not.toHaveBeenCalled()
    expect(t.post).not.toHaveBeenCalled()
  })

  it('S1 dirty: under the token the typing goes out as one delta, then the reply is published', () => {
    const t = saving()
    t.results.push(typed)
    t.save()
    expect(t.deltas()).toHaveLength(1)
    expect(t.replies).toEqual(['published'])
    expect(t.getValue).not.toHaveBeenCalled()
  })

  it('S2: a held Save waits, a wake while held settles nothing, the first free wake replies once', () => {
    const t = saving()
    t.state.blocked = true
    t.save()
    expect(t.replies).toEqual([])
    t.wake()
    expect(t.replies).toEqual([])
    t.state.blocked = false
    t.wake()
    t.wake()
    expect(t.replies).toEqual(['clean'])
  })

  it('S2 unproven: a failed absorb, an abandon or a resync after the request never counts clean', () => {
    const t = saving()
    t.state.blocked = true
    t.save()
    t.state.mark++
    t.state.blocked = false
    t.wake()
    expect(t.replies).toEqual(['unproven'])
    expect(t.session.countSaveUnproven).toHaveBeenCalledOnce()
  })

  it('S2 overlapping Saves settle independently and once each', () => {
    const t = saving()
    t.state.blocked = true
    const first: string[] = []
    const second: string[] = []
    t.es.flushForSave((o) => first.push(o))
    t.state.blocked = false
    t.wake()
    t.state.blocked = true
    t.es.flushForSave((o) => second.push(o))
    t.wake()
    expect(first).toEqual(['clean'])
    expect(second).toEqual([])
    t.state.blocked = false
    t.wake()
    t.wake()
    expect(first).toEqual(['clean'])
    expect(second).toEqual(['clean'])
  })

  it('S2 action release: the end of the action window during a replay wakes and settles the waiter', async () => {
    const t = saving()
    t.state.busy = true
    t.es.setActionApplying(true)
    t.save()
    expect(t.replies).toEqual([])
    t.es.setActionApplying(false)
    await Promise.resolve()
    expect(t.replies).toEqual(['clean'])
  })

  it('S2 disposal: every waiting Save replies disposed, once', () => {
    const t = saving()
    t.state.blocked = true
    t.save()
    t.save()
    t.es.dispose()
    t.wake()
    expect(t.replies).toEqual(['disposed', 'disposed'])
  })

  it('outside the token and with nothing held: today path, one reply at once', () => {
    const t = saving()
    t.state.owns = false
    t.save()
    expect(t.replies).toEqual(['clean'])
  })
})

// Task 733 / 045 (F2): an edit-driven Source render reads the preview before VMDE's document `input`
// bubble listener. The render-boundary signal (`noteSourceEdit`, called by the patched Source
// `processAfterRender`) and the capture-phase user-input mark must keep the first Source read from
// pairing an edited rendering with the pre-edit bytes, without losing those bytes for one trusted edit.
describe('045 Source edit before the first preview read', () => {
  beforeEach(() => {
    vi.useFakeTimers()
    vi.stubGlobal('requestAnimationFrame', (callback: FrameRequestCallback) =>
      window.setTimeout(() => callback(performance.now()), 0),
    )
    vi.stubGlobal('cancelAnimationFrame', (id: number) => clearTimeout(id))
  })
  afterEach(() => {
    vi.useRealTimers()
    vi.unstubAllGlobals()
    vi.clearAllMocks()
  })

  // The design calls `es.noteSourceEdit()`; the optional call keeps the counterfactual run on the
  // candidate (where the boundary has no signal) meaningful instead of a TypeError.
  const signal = (es: unknown) =>
    (es as { noteSourceEdit?: () => void }).noteSourceEdit?.()

  // Source mode with the host bytes `opened` and the Source text `source` (what Vditor shows).
  const bootSource = (opened: string, source: string) => {
    const text = document.createTextNode(source)
    const editor = document.createElement('div')
    editor.append(text)
    const booted = boot({
      mode: 'sv',
      getValue: () => editor.textContent ?? '',
      initialMarkdown: opened,
    })
    h.activeEl = editor as unknown as { textContent: string }
    return { ...booted, text, editor }
  }

  it('an eventless first edit (toolbar, Enter, Paste Plain) is never paired with the pre-edit bytes', () => {
    const { es, text, edits } = bootSource('a\r\nb', 'a\nb')
    const revision = es.snapshotRevision()
    text.nodeValue = 'Za\nb'
    // Patched `processAfterRender`, before `preview.render`; no `input` event follows.
    signal(es)
    expect(es.snapshotPair()).toEqual({ exact: null, rendered: 'Za\nb' })
    expect(es.snapshotRevision()).not.toBe(revision)
    // `options.input` schedules the post; Save must publish it, not cancel it as already held.
    es.schedule()
    es.flush()
    expect(edits().at(-1)?.[0].content).toBe('Za\nb')
  })

  it('a trusted first edit marked before the preview read rebases one CRLF span, once', () => {
    const { es, text } = bootSource('a\r\nb', 'a\nb')
    text.nodeValue = 'Za\nb'
    // Capture-phase mark, then the render-boundary signal and the synchronous preview read.
    es.markUserInput(true)
    signal(es)
    expect(es.snapshotExactMarkdown()).toBe('Za\r\nb')
    // `options.input`; the bubble listener does not mark the same event again.
    es.schedule()
    expect(es.snapshotPair()).toEqual({ exact: 'Za\r\nb', rendered: 'Za\nb' })
  })

  it('a mark after the preview read (the candidate order) never yields the pre-edit bytes', () => {
    const { es, text } = bootSource('a\r\nb', 'a\nb')
    text.nodeValue = 'Za\nb'
    signal(es)
    expect(es.snapshotExactMarkdown()).not.toBe('a\r\nb')
    es.markUserInput(true)
    expect(es.snapshotExactMarkdown()).not.toBe('a\r\nb')
  })

  describe('CRLF first trusted edit (Task 607 one-span mapper, unchanged)', () => {
    const opened = '# T\r\n\r\nalpha beta\r\n'
    const source = '# T\n\nalpha beta\n'
    it.each([
      [
        'an insertion at the document start is provable',
        'Z# T\n\nalpha beta\n',
        'Z# T\r\n\r\nalpha beta\r\n',
      ],
      [
        'an interior insertion declines (no identical raw prefix or suffix)',
        '# T\n\nZalpha beta\n',
        null,
      ],
    ])('%s', (_name, edited, expected) => {
      const { es, text } = bootSource(opened, source)
      text.nodeValue = edited
      es.markUserInput(true)
      signal(es)
      // Read synchronously after bubble, before the 250 ms plain post retires the remembered pair.
      es.schedule()
      expect(es.snapshotPair()).toEqual({ exact: expected, rendered: edited })
    })
  })

  it.each([
    ['CRLF', 'a\r\nb\r\n', 'a\nb\n'],
    ['lone CR', 'a\rb', 'a\nb'],
    ['LF', 'a\nb', 'a\nb'],
  ])(
    'an edit-driven render that changed nothing keeps the %s exact bytes',
    (_name, opened, source) => {
      const { es } = bootSource(opened, source)
      const revision = es.snapshotRevision()
      // An IME cancel without an observed input, or a keyup re-render: the boundary still signals.
      signal(es)
      expect(es.snapshotPair()).toEqual({ exact: opened, rendered: source })
      expect(es.snapshotRevision()).toBe(revision)
    },
  )

  it.each([
    ['one more line break', 'a\r\nb', 'a\n\nb'],
    ['a lost terminal CR', 'a\r', 'a'],
    ['a longer rendering', 'ab', 'ab\n'],
  ])(
    'the Source proof refuses %s after an edit signal',
    (_name, opened, source) => {
      const { es } = bootSource(opened, source)
      signal(es)
      expect(es.snapshotPair().exact).toBeNull()
    },
  )

  describe('IME composition', () => {
    // compositionstart has no edit-sync effect. Each composing input is marked in capture (trusted),
    // and Vditor's target handler returns on its composing lock: no render, no schedule.
    it('start and drafts post nothing and keep the pre-edit base', () => {
      const { es, text, edits } = bootSource('a\r\nb', 'a\nb')
      text.nodeValue = 'かa\nb'
      es.markUserInput(true)
      text.nodeValue = 'かなa\nb'
      es.markUserInput(true)
      vi.advanceTimersByTime(300)
      expect(edits()).toHaveLength(0)
    })

    it('a cancel after drafts gives the exact bytes back and settles to the unchanged text', () => {
      const { es, text, edits } = bootSource('a\r\nb', 'a\nb')
      text.nodeValue = 'かa\nb'
      es.markUserInput(true)
      text.nodeValue = 'a\nb'
      es.markUserInput(true)
      // compositionend: Vditor calls `inputEvent` directly; the DOM changed during the composition.
      signal(es)
      expect(es.snapshotPair()).toEqual({ exact: 'a\r\nb', rendered: 'a\nb' })
      es.schedule()
      expect(es.snapshotExactMarkdown()).toBe('a\r\nb')
      // The trusted drafts leave typing pending: settle publishes the rendering, whose text is
      // the host's (the host keeps its bytes for a semantic no-op, Task 628).
      es.flush()
      expect(edits().map((call) => call[0].content)).toEqual(['a\nb'])
    })

    it('a true no-op cancel on canonicalized Source keeps the pair through settle (no signal)', () => {
      // The installer ignores the compositionend render when no editor DOM changed (finish-init case).
      const { es, edits } = bootSource('|a|\r\n|-|\r\n', '| a |\n| - |\n')
      // Vditor's order: the preview read, then `options.input`.
      expect(es.snapshotPair()).toEqual({
        exact: '|a|\r\n|-|\r\n',
        rendered: '| a |\n| - |\n',
      })
      es.schedule()
      es.flush()
      expect(edits()).toHaveLength(0)
    })

    it('a commit after drafts rebases onto the exact bytes and publishes once', () => {
      const { es, text, edits } = bootSource('a\r\nb', 'a\nb')
      text.nodeValue = 'かa\nb'
      es.markUserInput(true)
      text.nodeValue = '仮a\nb'
      es.markUserInput(true)
      signal(es)
      expect(es.snapshotExactMarkdown()).toBe('仮a\r\nb')
      es.schedule()
      vi.advanceTimersByTime(300)
      expect(edits()).toHaveLength(1)
    })

    it('a commit with no observed input is never paired with the pre-edit bytes and posts the text', () => {
      const { es, text, edits } = bootSource('a\r\nb', 'a\nb')
      text.nodeValue = '仮a\nb'
      signal(es)
      expect(es.snapshotPair()).toEqual({ exact: null, rendered: '仮a\nb' })
      es.schedule()
      es.flush()
      expect(edits().at(-1)?.[0].content).toBe('仮a\nb')
    })
  })

  describe('an existing anchor from another mode (Task 196)', () => {
    const exact = '|A|B|\n|---|---|\n'
    const irRendered = '| A | B |\n| --- | --- |\n'
    const svSource = '| A | B |\n| --- | --- |\n'
    // Anchored in IR, then switched to Source. The hidden IR DOM still serializes to the anchor.
    const anchoredThenSource = () => {
      let mode = 'ir'
      const text = document.createTextNode(svSource)
      const editor = document.createElement('div')
      editor.append(text)
      const booted = boot({
        getValue: () => irRendered,
        serialize: () => irRendered,
        initialMarkdown: exact,
      })
      ;(window.vditor as any).getCurrentMode = () => mode
      expect(booted.es.snapshotPair()).toEqual({ exact, rendered: irRendered })
      mode = 'sv'
      h.activeEl = editor as unknown as { textContent: string }
      return { ...booted, text }
    }

    it('a clean switch still reanchors the exact bytes (render-only entry, no signal)', () => {
      const { es } = anchoredThenSource()
      expect(es.snapshotPair()).toEqual({ exact, rendered: svSource })
    })

    it('an eventless first Source edit does not reanchor to the hidden IR DOM', () => {
      const { es, text } = anchoredThenSource()
      text.nodeValue = `Z${svSource}`
      signal(es)
      expect(es.snapshotPair()).toEqual({
        exact: null,
        rendered: `Z${svSource}`,
      })
    })

    it('a trusted first Source edit marked in capture does not reanchor either', () => {
      const { es, text } = anchoredThenSource()
      text.nodeValue = `Z${svSource}`
      es.markUserInput(true)
      signal(es)
      expect(es.snapshotPair().exact).not.toBe(exact)
    })

    it('a clean Source read equal to the anchor does not lift the guard for a later edit', () => {
      const { es, text } = anchoredThenSource()
      expect(es.snapshotPair()).toEqual({ exact, rendered: svSource })
      text.nodeValue = `Z${svSource}`
      signal(es)
      expect(es.snapshotPair().exact).toBeNull()
    })
  })

  it('an edited Source read equal to a different-mode anchor is proved again (task marker)', () => {
    // Opened `- [x] task`; IR anchors `- [X]  task`; the Source entry took the model text, so no
    // Source read anchored. Adding a space in the Source marker gives the IR anchor's string.
    let mode = 'ir'
    const opened = '- [x] task\n'
    const irRendered = '- [X]  task\n'
    const text = document.createTextNode('- [X] task\n')
    const editor = document.createElement('div')
    editor.append(text)
    const { es, edits } = boot({
      getValue: () => (mode === 'ir' ? irRendered : (editor.textContent ?? '')),
      serialize: () => irRendered,
      initialMarkdown: opened,
    })
    ;(window.vditor as any).getCurrentMode = () => mode
    expect(es.snapshotPair()).toEqual({ exact: opened, rendered: irRendered })
    mode = 'sv'
    h.activeEl = editor as unknown as { textContent: string }
    es.noteModeSwitch()
    text.nodeValue = irRendered
    signal(es)
    expect(es.snapshotPair()).toEqual({ exact: null, rendered: irRendered })
    es.schedule()
    es.flush()
    expect(edits().at(-1)?.[0].content).toBe(irRendered)
  })

  describe('a host seed pending at a switch to Source (binding 2)', () => {
    // An admitted seed whose next frame the switch cancels: `exactSeedOwned` stays true.
    const pendingSeedThenSource = () => {
      let mode = 'ir'
      const text = document.createTextNode('MD\n')
      const editor = document.createElement('div')
      editor.append(text)
      const booted = boot({
        mode: 'ir',
        seed: true,
        getValue: () => (mode === 'ir' ? 'MD\n' : (editor.textContent ?? '')),
        initialMarkdown: 'MD\n',
      })
      ;(window.vditor as any).getCurrentMode = () => mode
      booted.es.startIncrementalSeed()
      mode = 'sv'
      h.activeEl = editor as unknown as { textContent: string }
      vi.advanceTimersByTime(20)
      // The mode-switch notice (next task after `setEditMode`).
      booted.es.noteModeSwitch()
      text.nodeValue = 'ZMD\n'
      signal(booted.es)
      booted.es.schedule()
      return booted
    }

    it('the idle post publishes the eventless edit', () => {
      const { edits } = pendingSeedThenSource()
      vi.advanceTimersByTime(300)
      expect(edits().map((call) => call[0].content)).toEqual(['ZMD\n'])
    })

    it('flushHistoryInput publishes it before the history move', () => {
      const { es, edits } = pendingSeedThenSource()
      expect(es.flushHistoryInput()).toBe(true)
      expect(edits().map((call) => call[0].content)).toEqual(['ZMD\n'])
    })
  })

  it('a clean canonicalized Source entry keeps the exact bytes through the first read and settle', () => {
    // Mode entry renders with `enableInput: false`: no signal.
    const { es, edits } = bootSource('|a|\r\n|-|\r\n', '| a |\n| - |\n')
    expect(es.snapshotPair()).toEqual({
      exact: '|a|\r\n|-|\r\n',
      rendered: '| a |\n| - |\n',
    })
    es.flush()
    expect(edits()).toHaveLength(0)
  })

  it('a host replacement through setValue, reseed and the visible refresh owns the new bytes', () => {
    const { es, text, edits } = bootSource('a\r\nb', 'a\nb')
    // `setValue` renders with `enableInput: false` (no signal); the router reseeds, then refreshes.
    text.nodeValue = '| x |\n| - |\n'
    es.reseed(undefined, '|x|\r\n|-|\r\n')
    expect(es.snapshotPair()).toEqual({
      exact: '|x|\r\n|-|\r\n',
      rendered: '| x |\n| - |\n',
    })
    es.flush()
    expect(edits()).toHaveLength(0)
  })

  it('an exact action applying its own rendering is not an edit', () => {
    // The Source text pads the table, so only the unconditional first-read anchor keeps the bytes.
    const { es, text } = bootSource('a\r\nb', 'a\nb')
    es.setActionApplying(true)
    text.nodeValue = '| a |\n| - |\n'
    es.postExact('|a|\r\n|-|\r\n')
    signal(es)
    es.setActionApplying(false)
    expect(es.snapshotPair()).toEqual({
      exact: '|a|\r\n|-|\r\n',
      rendered: '| a |\n| - |\n',
    })
  })

  // Rev 4 (binding 1): a trusted Source edit remembers the pair it revokes. When that pair's rendering
  // is an IR anchor (Task 196 keeps it until the first Source pair read), an edited Source text equal
  // to it proves nothing; the Source projection of the exact bytes stands in. Real Lute and Vditor's
  // own Source input handler; the inner `preview.render` plays the patched order (signal, then read).
  describe('a trusted Source edit and a remembered rendering from another mode', () => {
    const sourceAfterIrAnchor = async (opened: string) => {
      const { svFixture } = await import('../testing/real-lute')
      vi.stubGlobal('Lute', { Caret: '\u2038' })
      const ir = createRealLute('ir')
      const irText = ir.serialize(ir.render(opened))
      let mode = 'ir'
      let editor: HTMLElement | null = null
      const booted = boot({
        initialMarkdown: opened,
        getValue: () =>
          mode === 'ir' ? irText : serializeSource(editor as HTMLElement),
        serialize: ir.serialize,
      })
      ;(window.vditor as any).getCurrentMode = () => mode
      h.inner!.ir!.element!.innerHTML = ir.render(opened)
      // An IR read anchors the pair (`anchorMode` 'ir').
      expect(booted.es.snapshotPair()).toEqual({
        exact: opened,
        rendered: irText,
      })
      mode = 'sv'
      editor = svFixture(irText)
      h.activeEl = editor as unknown as { textContent: string }
      // The switch notice; the Source entry took the model text, so no Source pair read anchored it.
      booted.es.noteModeSwitch()
      return { ...booted, editor, irText }
    }
    // Vditor's Source DOM minus its editable terminal newline span, as `serializeSvForHost` reads it.
    const serializeSource = (root: HTMLElement): string => {
      const clone = root.cloneNode(true) as HTMLElement
      clone
        .querySelector(
          ':scope > [data-block]:last-child > [data-type="newline"]:last-child',
        )
        ?.remove()
      return clone.textContent ?? ''
    }
    const typeInSource = async (
      t: Awaited<ReturnType<typeof sourceAfterIrAnchor>>,
      place: (editor: HTMLElement) => { node: Text; offset: number },
      data: string,
    ) => {
      const { inputEvent } = await import('vditor/src/ts/sv/inputEvent')
      const { node, offset } = place(t.editor)
      node.insertData(offset, data)
      const range = document.createRange()
      range.setStart(node, offset + data.length)
      range.collapse(true)
      getSelection()!.removeAllRanges()
      getSelection()!.addRange(range)
      const reads: { exact: string | null; rendered: string }[] = []
      const inner = {
        currentMode: 'sv',
        sv: { element: t.editor },
        lute: createRealLute('sv').lute,
        hint: { render: () => undefined },
        preview: {
          render: () => {
            signal(t.es)
            reads.push(t.es.snapshotPair())
          },
        },
        options: {
          counter: { enable: false },
          cache: { enable: false },
          input: t.es.schedule,
          undoDelay: 800,
        },
      }
      // The capture-phase mark of a trusted input (jsdom has no trusted events).
      t.es.markUserInput(true)
      inputEvent(
        inner as never,
        new InputEvent('input', { data, inputType: 'insertText' }),
      )
      return reads
    }
    afterEach(() => {
      getSelection()?.removeAllRanges()
      document.body.replaceChildren()
    })

    it('a space added to the task marker is not paired with the opened bytes (the IR anchor string)', async () => {
      const t = await sourceAfterIrAnchor('- [x] task\n')
      expect(t.irText).toBe('- [X]  task\n')
      expect(serializeSource(t.editor)).toBe('- [X] task\n')
      const reads = await typeInSource(
        t,
        (editor) => {
          const marker = Array.from(
            editor.querySelectorAll('[data-type="task-marker"]'),
          ).at(-1)!.firstChild as Text
          return { node: marker, offset: marker.length }
        },
        ' ',
      )
      // The Source projection of the opened bytes is `- [x] task`; the one-span rebase proves the
      // edited text against it, so the pair names the Source text itself.
      expect(reads).toEqual([
        { exact: '- [X]  task\n', rendered: '- [X]  task\n' },
      ])
      t.es.flush()
      expect(t.edits().at(-1)?.[0].content).toBe('- [X]  task\n')
    })

    it('keeps the valid CRLF rebase of an insertion at the document start', async () => {
      const t = await sourceAfterIrAnchor('# T\r\n\r\nalpha beta\r\n')
      const reads = await typeInSource(
        t,
        (editor) => ({
          node: editor.querySelector('[data-type="heading-marker"]')!
            .firstChild as Text,
          offset: 0,
        }),
        'Z',
      )
      expect(reads.at(-1)).toEqual({
        exact: 'Z# T\r\n\r\nalpha beta\r\n',
        rendered: 'Z# T\n\nalpha beta\n',
      })
    })

    it('keeps the same-mode Undo recall of a Source anchor', () => {
      const { es, text } = bootSource('a\r\nb', 'a\nb')
      // A Source read anchors the pair in Source.
      expect(es.snapshotPair()).toEqual({ exact: 'a\r\nb', rendered: 'a\nb' })
      text.nodeValue = 'Za\nb'
      es.markUserInput(true)
      signal(es)
      expect(es.snapshotPair()).toEqual({ exact: 'Za\r\nb', rendered: 'Za\nb' })
      // Vditor's Source Undo re-renders with `enableInput` on: the edit signal, then the read.
      text.nodeValue = 'a\nb'
      signal(es)
      expect(es.snapshotPair()).toEqual({ exact: 'a\r\nb', rendered: 'a\nb' })
    })

    it('keeps the IR anchor for a return to IR before publication (typed and erased in Source)', async () => {
      const { svFixture } = await import('../testing/real-lute')
      const ir = createRealLute('ir')
      const opened = '- [x] task\n'
      let mode = 'ir'
      let irHtml = ir.render(opened)
      let irText = ir.serialize(irHtml)
      const editor = svFixture(irText)
      const source0 = serializeSource(editor)
      const { es, edits } = boot({
        initialMarkdown: opened,
        getValue: () => (mode === 'sv' ? serializeSource(editor) : irText),
        serialize: ir.serialize,
      })
      ;(window.vditor as any).getCurrentMode = () => mode
      h.inner!.ir!.element!.innerHTML = irHtml
      expect(es.snapshotPair()).toEqual({ exact: opened, rendered: irText })
      h.activeEl = editor as unknown as { textContent: string }
      mode = 'sv'
      es.noteModeSwitch()
      const node = Array.from(editor.querySelectorAll('[data-type="text"]')).at(
        -1,
      )!.firstChild as Text
      // A trusted edit and its erasure, each with the capture mark, the render signal and the read.
      node.appendData('!')
      es.markUserInput(true)
      signal(es)
      expect(es.snapshotPair().exact).not.toBe(opened)
      es.schedule()
      node.deleteData(node.length - 1, 1)
      es.markUserInput(true)
      signal(es)
      const restored = es.snapshotPair()
      es.schedule()
      expect(restored.rendered).toBe(source0)
      // Back to IR before the 250 ms post: the IR DOM renders like the IR anchor again.
      const originalIr = irText
      irHtml = ir.render(restored.rendered)
      irText = ir.serialize(irHtml)
      h.inner!.ir!.element!.innerHTML = irHtml
      h.activeEl = h.inner!.ir!.element as unknown as { textContent: string }
      mode = 'ir'
      es.noteModeSwitch()
      expect(es.snapshotPair()).toEqual({ exact: opened, rendered: originalIr })
      expect(edits()).toEqual([])
    })

    // Rev 5 review binding 1: a rebase is proved by one mode; the cache must not hand it to another.
    it('does not reuse an IR rebase in Source for an equal rendering (IR to Source)', async () => {
      const { svFixture } = await import('../testing/real-lute')
      const ir = createRealLute('ir')
      const opened = '- [x] task\n'
      let mode = 'ir'
      let irHtml = ir.render(opened)
      const { es } = boot({
        initialMarkdown: opened,
        getValue: () => ir.serialize(irHtml),
        serialize: ir.serialize,
      })
      ;(window.vditor as any).getCurrentMode = () => mode
      // The IR proof is Lute's render and serialize of the exact bytes.
      h.inner!.lute = ir.lute
      h.inner!.ir!.element!.innerHTML = irHtml
      expect(es.snapshotPair().exact).toBe(opened)
      // A trusted IR edit, proved by IR: `!` after the task text.
      irHtml = ir.render('- [x] task!\n')
      h.inner!.ir!.element!.innerHTML = irHtml
      es.markUserInput(true)
      expect(es.snapshotPair()).toEqual({
        exact: '- [x] task!\n',
        rendered: '- [X]  task!\n',
      })
      // Source before publication shows `- [X] task!`; a synthetic edit adds a space to the closing
      // marker, which gives the same rendering string as IR's.
      const editor = svFixture('- [X] task!\n')
      h.activeEl = editor as unknown as { textContent: string }
      mode = 'sv'
      es.noteModeSwitch()
      const marker = Array.from(
        editor.querySelectorAll('[data-type="task-marker"]'),
      ).at(-1)!.firstChild as Text
      marker.appendData(' ')
      expect(serializeSource(editor)).toBe('- [X]  task!\n')
      es.markUserInput(false)
      signal(es)
      expect(es.snapshotPair()).toEqual({
        exact: '- [X]  task!\n',
        rendered: '- [X]  task!\n',
      })
    })

    it('does not reuse a Source decline in IR for an equal rendering (Source to IR)', async () => {
      const { svFixture } = await import('../testing/real-lute')
      const ir = createRealLute('ir')
      const opened = 'alpha\r\n\r\n##   head\r\n'
      let mode = 'ir'
      let irHtml = ir.render(opened)
      const irText = ir.serialize(irHtml)
      const editor = svFixture(irText)
      const { es, edits } = boot({
        initialMarkdown: opened,
        getValue: () =>
          mode === 'sv' ? serializeSource(editor) : ir.serialize(irHtml),
        serialize: ir.serialize,
      })
      ;(window.vditor as any).getCurrentMode = () => mode
      h.inner!.lute = ir.lute
      h.inner!.ir!.element!.innerHTML = irHtml
      expect(es.snapshotPair()).toEqual({ exact: opened, rendered: irText })
      h.activeEl = editor as unknown as { textContent: string }
      mode = 'sv'
      es.noteModeSwitch()
      const first = editor.querySelector('[data-block]')!.firstElementChild!
        .firstChild as Text
      first.insertData(0, 'Z')
      es.markUserInput(true)
      signal(es)
      const declined = es.snapshotPair()
      // Source declines: the spelling and line-ending differences span the whole text.
      expect(declined.exact).toBeNull()
      // Back to IR before publication, rendering the same string; IR proves the insertion.
      irHtml = ir.render(declined.rendered)
      h.inner!.ir!.element!.innerHTML = irHtml
      h.activeEl = h.inner!.ir!.element as unknown as { textContent: string }
      mode = 'ir'
      es.noteModeSwitch()
      expect(es.snapshotPair()).toEqual({
        exact: 'Zalpha\r\n\r\n##   head\r\n',
        rendered: declined.rendered,
      })
      expect(edits()).toEqual([])
    })

    // Owner option A (rev 9): the history flush of a pending auto-wrap never reuses a rebase of another
    // mode and proves nothing again. After a Source rebase and a return to IR, the typing goes out by the
    // plain path, the same whether or not an IR pair read happened in between, and never as a wrong exact.
    describe.each([
      ['typing in Source', false, 'sv'],
      ['typing in Source', true, 'sv'],
      ['typing in IR and a Source read', false, 'ir'],
      ['typing in IR and a Source read', true, 'ir'],
    ])(
      '%s, a return to IR, incidental IR pair read %s',
      (_name, incidentalRead, typedIn) => {
        const sourceRebaseThenIr = async (): Promise<{
          es: ReturnType<typeof boot>['es']
          post: ReturnType<typeof boot>['post']
        }> => {
          const { svFixture } = await import('../testing/real-lute')
          const ir = createRealLute('ir')
          const opened = '##   alpha\n'
          let mode = 'ir'
          let irHtml = ir.render(opened)
          const irText = ir.serialize(irHtml)
          let editor = svFixture(irText)
          const { es, post } = boot({
            initialMarkdown: opened,
            getValue: () =>
              mode === 'sv' ? serializeSource(editor) : ir.serialize(irHtml),
            serialize: ir.serialize,
            deferTypingPost: () => true,
          })
          ;(window.vditor as any).getCurrentMode = () => mode
          h.inner!.lute = ir.lute
          h.inner!.ir!.element!.innerHTML = irHtml
          expect(es.snapshotPair()).toEqual({ exact: opened, rendered: irText })
          if (typedIn === 'ir') {
            // Typing in IR, proved there; then a visit to Source whose read rebases it in Source.
            irHtml = ir.render('##   alpha!\n')
            h.inner!.ir!.element!.innerHTML = irHtml
            es.markUserInput(true)
            es.schedule()
            expect(es.snapshotPair().exact).toBe('##   alpha!\n')
            editor = svFixture('## alpha!\n')
            h.activeEl = editor as unknown as { textContent: string }
            mode = 'sv'
            es.noteModeSwitch()
            expect(es.snapshotPair().rendered).toBe('## alpha!\n')
          } else {
            h.activeEl = editor as unknown as { textContent: string }
            mode = 'sv'
            es.noteModeSwitch()
            const node = editor.querySelector('[data-type="text"]')!
              .firstChild as Text
            node.appendData('!')
            es.markUserInput(true)
            signal(es)
            // The Source rebase.
            expect(es.snapshotPair()).toEqual({
              exact: '## alpha!\n',
              rendered: '## alpha!\n',
            })
            es.schedule()
          }
          // Back to IR before publication; the IR DOM renders the same string.
          irHtml = ir.render('## alpha!\n')
          h.inner!.ir!.element!.innerHTML = irHtml
          h.activeEl = h.inner!.ir!.element as unknown as {
            textContent: string
          }
          mode = 'ir'
          es.noteModeSwitch()
          // The incidental read proves the typing in IR (a pair read keeps its rule).
          if (incidentalRead)
            expect(es.snapshotPair().exact).toBe('##   alpha!\n')
          return { es, post }
        }
        const edits = (post: ReturnType<typeof boot>['post']) =>
          post.mock.calls
            .map((call) => call[0])
            .filter((message) => message?.command === 'edit')

        it('publishes the typing by the plain path (no exact edit)', async () => {
          const { es, post } = await sourceRebaseThenIr()
          expect(es.flushHistoryInput()).toBe(true)
          const sent = edits(post)
          expect(sent).toHaveLength(1)
          expect(sent[0].exact).toBeFalsy()
          expect(sent[0].content).toBe('## alpha!\n')
        })

        it('keeps the typing deferred for a recorded entry (no edit posted)', async () => {
          const { es, post } = await sourceRebaseThenIr()
          expect(es.flushHistoryInput({ recordedEntry: true })).toBe('deferred')
          expect(edits(post)).toEqual([])
        })
      },
    )

    it('still flushes IR typing exactly with its own IR proof (no other mode involved)', () => {
      const ir = createRealLute('ir')
      const opened = '##   alpha\n'
      let irHtml = ir.render(opened)
      const { es, post } = boot({
        initialMarkdown: opened,
        getValue: () => ir.serialize(irHtml),
        serialize: ir.serialize,
        deferTypingPost: () => true,
      })
      ;(window.vditor as any).getCurrentMode = () => 'ir'
      h.inner!.lute = ir.lute
      h.inner!.ir!.element!.innerHTML = irHtml
      es.snapshotPair()
      irHtml = ir.render('##   alpha!\n')
      h.inner!.ir!.element!.innerHTML = irHtml
      es.markUserInput(true)
      es.schedule()
      expect(es.snapshotPair().exact).toBe('##   alpha!\n')
      expect(es.flushHistoryInput()).toBe(true)
      const sent = post.mock.calls
        .map((call) => call[0])
        .filter((message) => message?.command === 'edit')
      expect(sent).toEqual([
        expect.objectContaining({
          content: '##   alpha!\n',
          exact: true,
          before: opened,
        }),
      ])
    })

    // Rev 7 review binding 1: a proven empty result is a result.
    it.each([true, false])(
      'flushes a proven empty exact result at a pending auto-wrap (recorded entry %s)',
      async (recordedEntry) => {
        const { createAutoWrapController } = await import(
          '../editing/auto-wrap'
        )
        const ir = createRealLute('ir')
        let pending = false
        const wrap = createAutoWrapController({
          captureTarget: () => ({}),
          isTargetCurrent: () => true,
          apply: () => undefined,
          onError: () => undefined,
          pendingChanged: (value) => {
            pending = value
          },
        })
        wrap.updateConfig({ enabled: true, column: 80, delayMs: 500 })
        const { es, post } = boot({
          initialMarkdown: 'x',
          deferTypingPost: () => pending,
          serialize: ir.serialize,
          getValue: () => ir.serialize(h.inner!.ir!.element!.innerHTML),
        })
        try {
          const root = h.inner!.ir!.element! as HTMLElement
          h.inner!.lute = ir.lute
          root.innerHTML = ir.render('x')
          es.snapshotPair()
          root.innerHTML = ir.render('xy')
          es.markUserInput(true)
          es.schedule()
          wrap.handleInput({ inputType: 'insertText', isComposing: false })
          expect(pending).toBe(true)
          es.snapshotPair()
          // An eventless removal of the text (the IR cut hook marks before its Range delete).
          es.markUserInput(true)
          const range = document.createRange()
          range.selectNodeContents(root.querySelector('[data-block]')!)
          range.deleteContents()
          es.schedule()
          expect(es.snapshotPair().exact).toBe('')
          es.flushHistoryInput(
            recordedEntry ? { recordedEntry: true } : undefined,
          )
          const sent = post.mock.calls
            .map((call) => call[0])
            .filter((message) => message?.command === 'edit')
          expect(sent).toEqual([
            expect.objectContaining({ content: '', exact: true, before: 'x' }),
          ])
        } finally {
          wrap.dispose()
        }
      },
    )

    it('returns a same-mode known decline at a pending auto-wrap without a new snapshot', () => {
      const win = window as unknown as Record<string, unknown>
      win.__vmdeE2EReadiness = {}
      const ir = createRealLute('ir')
      const opened = 'alpha\r\n\r\nbeta\r\n'
      const { es } = boot({
        initialMarkdown: opened,
        deferTypingPost: () => true,
        serialize: ir.serialize,
        getValue: () => ir.serialize(h.inner!.ir!.element!.innerHTML),
      })
      const root = h.inner!.ir!.element! as HTMLElement
      document.body.append(root)
      h.activeEl = root as unknown as { textContent: string }
      h.inner!.lute = ir.lute
      try {
        root.innerHTML = ir.render(opened)
        es.snapshotPair()
        // An interior insertion in CRLF text: the one-span rebase declines.
        root.innerHTML = ir.render('alpha\n\nZbeta\n')
        es.markUserInput(true)
        es.schedule()
        expect(es.snapshotPair().exact).toBeNull()
        // Any DOM change dirties the rendered memo, so a snapshot would serialize.
        root.setAttribute('data-probe', 'memo-dirty')
        const stats = win.__vmdeIncrementalSeedStats as {
          snapshotCalls: number
        }
        const before = stats.snapshotCalls
        expect(es.flushHistoryInput({ recordedEntry: true })).toBe('deferred')
        expect(stats.snapshotCalls - before).toBe(0)
      } finally {
        root.remove()
        delete win.__vmdeE2EReadiness
      }
    })

    it('keeps the Task 607 host-base guard: a plain post ends the remembered pair', async () => {
      const t = await sourceAfterIrAnchor('- [x] task\n')
      const marker = Array.from(
        t.editor.querySelectorAll('[data-type="task-marker"]'),
      ).at(-1)!.firstChild as Text
      await typeInSource(
        t,
        () => ({ node: marker, offset: marker.length }),
        ' ',
      )
      t.es.flush()
      // The host minimized the post; nothing the webview remembers names its bytes now.
      marker.deleteData(marker.length - 1, 1)
      signal(t.es)
      expect(t.es.snapshotPair()).toEqual({
        exact: null,
        rendered: '- [X] task\n',
      })
    })
  })

  it('counts every user-input mark, the trusted ones, and the anchor mode a trusted mark remembered (e2e)', () => {
    const win = window as unknown as Record<string, unknown>
    win.__vmdeE2EReadiness = {}
    try {
      const { es } = bootSource('a\r\nb', 'a\nb')
      const stats = win.__vmdeIncrementalSeedStats as Record<string, unknown>
      expect(es.snapshotPair().exact).toBe('a\r\nb')
      es.markUserInput(true)
      es.markUserInput(false)
      es.markUserInput(true)
      expect(stats).toMatchObject({
        userInputMarks: 3,
        trustedInputMarks: 2,
        // The first trusted mark remembered the Source pair; the last had nothing to remember.
        lastRememberedAnchorMode: null,
      })
    } finally {
      delete win.__vmdeE2EReadiness
    }
  })

  it('records the anchor mode of the pair a trusted mark remembers (e2e)', () => {
    const win = window as unknown as Record<string, unknown>
    win.__vmdeE2EReadiness = {}
    try {
      const { es } = bootSource('a\r\nb', 'a\nb')
      expect(es.snapshotPair().exact).toBe('a\r\nb')
      es.markUserInput(true)
      expect(
        (win.__vmdeIncrementalSeedStats as Record<string, unknown>)
          .lastRememberedAnchorMode,
      ).toBe('sv')
    } finally {
      delete win.__vmdeE2EReadiness
    }
  })

  describe('late host seed (Task 641)', () => {
    const seedFor = (markdown: string) => ({
      markdown,
      source: {
        chars: 94_533,
        lines: 2_253,
        blockHints: 585,
        listItems: 0,
        tableRows: 0,
        inlineRich: 585 * 4,
        fencedBlocks: 0,
      },
      reason: 'source-structure' as const,
      hostMs: 966,
    })
    const bootUnseeded = () =>
      boot({
        mode: 'ir',
        blocks: 585,
        nested: true,
        getValue: () => 'FULL SERIALIZATION',
        serialize: (html: string) => html,
        initialMarkdown: 'INIT BYTES',
      })

    it.each([
      ['accepts it while untouched', false, true],
      ['rejects it after an edit-driven Source render', true, false],
    ])('%s', async (_name, edited, seeded) => {
      const { es } = bootUnseeded()
      es.startIncrementalSeed()
      if (edited) signal(es)
      const ir = h.inner!.ir!.element!
      es.receiveDeferredSeed(seedFor(ir.innerHTML), 'INIT BYTES')
      await vi.runAllTimersAsync()
      expect(es.snapshotMarkdown()).toBe(
        seeded ? ir.innerHTML : 'FULL SERIALIZATION',
      )
    })
  })
})

// Task 735: the text of a sliced IR <-> WYSIWYG switch comes from a source that needs no whole
// serialization of the old surface; null leaves the whole `getValue` to the caller.
describe('switchText (Task 735)', () => {
  beforeEach(() => {
    vi.useFakeTimers()
  })
  afterEach(() => {
    vi.useRealTimers()
    vi.clearAllMocks()
  })

  /** A live root as the active mode element, so the proof observer can watch it. */
  const liveRoot = (): HTMLElement => {
    const root = document.createElement('pre')
    root.innerHTML = '<p data-block="0">alpha</p>'
    document.body.append(root)
    h.activeEl = root as unknown as { textContent: string }
    return root
  }

  it('returns the surface text while nothing changed the root, without a serialization', () => {
    const getValue = vi.fn(() => 'SERIALIZED')
    const { es } = boot({ mode: 'wysiwyg', getValue })
    liveRoot()
    es.noteSurfaceText('alpha\n')
    expect(es.switchText()).toEqual({ text: 'alpha\n', source: 'proof' })
    expect(getValue).not.toHaveBeenCalled()
  })

  it('knownSurfaceText reads the proof and posts nothing while typing is pending', () => {
    const { es, edits } = boot({ mode: 'wysiwyg' })
    liveRoot()
    expect(es.knownSurfaceText()).toBeNull()
    es.noteSurfaceText('alpha\n')
    expect(es.knownSurfaceText()).toBe('alpha\n')
    es.schedule()
    expect(es.knownSurfaceText()).toBeNull()
    expect(edits()).toHaveLength(0)
  })

  it('drops the proof at a content mutation, an input mark or another root', () => {
    const { es } = boot({ mode: 'wysiwyg' })
    const root = liveRoot()
    es.noteSurfaceText('alpha\n')
    root.querySelector('p')!.textContent = 'beta'
    expect(es.switchText()).toBeNull()

    es.noteSurfaceText('beta\n')
    es.schedule()
    expect(es.switchText()).toBeNull()

    es.noteSurfaceText('beta\n')
    liveRoot()
    expect(es.switchText()).toBeNull()
  })

  it('keeps the proof across a write inside a rendered decoration (data-render)', () => {
    const { es } = boot({ mode: 'wysiwyg' })
    const root = liveRoot()
    const overlay = document.createElement('span')
    overlay.setAttribute('data-render', '1')
    root.querySelector('p')!.append(overlay)
    es.noteSurfaceText('alpha\n')
    overlay.textContent = 'decoration'
    expect(es.switchText()).toEqual({ text: 'alpha\n', source: 'proof' })
  })

  it('posts pending WYSIWYG typing once and takes the post as the proof', () => {
    const getValue = vi.fn(() => 'typed\n')
    const { es, edits } = boot({ mode: 'wysiwyg', getValue })
    liveRoot()
    es.markUserInput()
    es.schedule()
    expect(es.switchText()).toEqual({ text: 'typed\n', source: 'proof' })
    expect(getValue).toHaveBeenCalledOnce()
    expect(edits()).toHaveLength(1)
  })

  it('falls back to the IR incremental cache, and to null without one', () => {
    const { es } = boot({
      mode: 'ir',
      blocks: 700,
      serialize: (html) => html,
    })
    liveRoot()
    expect(es.switchText()).toBeNull()
    es.snapshotMarkdown()
    expect(es.switchText()?.source).toBe('cache')
  })

  it('takes the model text in IR while the model owns it', () => {
    const getValue = vi.fn(() => 'SERIALIZED')
    const { es } = boot({
      mode: 'ir',
      getValue,
      modelSession: {
        beforeWholeTextPost: vi.fn(),
        onModeChange: vi.fn(),
        turnOff: vi.fn(),
        deltaPort: () => ({
          prepareDelta: (): PrepareResult => ({ kind: 'nothing' }),
          epoch: () => 3,
          awaiting: () => false,
          hasDirty: () => false,
          modelText: () => 'model\n',
          rebind: vi.fn(),
          markPublishedWhole: vi.fn(),
          clearForms: vi.fn(),
        }),
        canPublishDelta: () => true,
        ownsText: () => true,
        onWholeTextPublished: vi.fn(),
        recordFallback: vi.fn(),
        markExplicitAtCaret: vi.fn(),
      },
    })
    expect(es.switchText()).toEqual({ text: 'model\n', source: 'model' })
    expect(getValue).not.toHaveBeenCalled()
  })

  it('declines during a composition and while suppressed', () => {
    const composing = boot({ mode: 'wysiwyg', isComposing: () => true })
    liveRoot()
    composing.es.noteSurfaceText('alpha\n')
    expect(composing.es.switchText()).toBeNull()
    const suppressed = boot({ mode: 'wysiwyg', suppressed: true })
    liveRoot()
    suppressed.es.noteSurfaceText('alpha\n')
    expect(suppressed.es.switchText()).toBeNull()
  })

  it('the mode-switch rebaseline serializes nothing and the next IR read rebaselines the cache', () => {
    let mode = 'wysiwyg'
    const getValue = vi.fn(() => 'MD')
    const serialize = vi.fn((html: string) => html)
    const { es, edits } = boot({
      mode: 'wysiwyg',
      blocks: 700,
      getValue,
      serialize,
    })
    ;(window.vditor as any).getCurrentMode = () => mode
    es.schedule()
    vi.advanceTimersByTime(250)
    expect(edits()).toHaveLength(1)
    getValue.mockClear()
    mode = 'ir'
    es.noteModeSwitch()
    expect(getValue).not.toHaveBeenCalled()
    expect(serialize).not.toHaveBeenCalled()
    // No cache baseline yet, so the history reader takes the whole read once.
    expect(es.switchText()).toBeNull()
    es.snapshotMarkdown()
    expect(es.switchText()?.source).toBe('cache')
  })
})

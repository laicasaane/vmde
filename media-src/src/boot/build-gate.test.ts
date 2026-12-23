// @vitest-environment jsdom
import { readFileSync } from 'node:fs'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import {
  abandonBuildLock,
  acquireBuildLock,
  buildLocked,
  installBuildGate,
} from './build-gate'
import { sessionState } from './editor-session-state'

// Task 735: the input gate of the sliced build (review findings L1-L3).

let uninstall: () => void
let root: HTMLElement
let later: ReturnType<typeof vi.fn<(event: Event) => void>>

const key = (init: KeyboardEventInit, target: EventTarget = document.body) => {
  const event = new KeyboardEvent('keydown', {
    bubbles: true,
    cancelable: true,
    ...init,
  })
  target.dispatchEvent(event)
  return event
}

beforeEach(() => {
  document.body.innerHTML =
    '<div class="vditor-toolbar"><button data-mode="wysiwyg">W</button></div><pre class="vditor-ir"><p data-block="0">x</p></pre><input id="find">'
  root = document.querySelector('pre') as HTMLElement
  uninstall = installBuildGate(window)
  // A later window-capture listener, as undo-boundaries registers during finish-init.
  later = vi.fn<(event: Event) => void>()
  window.addEventListener('keydown', later, true)
  window.addEventListener('paste', later, true)
  sessionState.streaming = false
})

afterEach(() => {
  window.removeEventListener('keydown', later, true)
  window.removeEventListener('paste', later, true)
  uninstall()
  acquireBuildLock(null).abandon()
})

describe('build gate wiring in boot/main.ts (review L2)', () => {
  it('is installed before every window or document listener main.ts registers itself', () => {
    const main = readFileSync('media-src/src/boot/main.ts', 'utf8')
    const gate = main.indexOf('installBuildGate(window)')
    expect(gate).toBeGreaterThan(0)
    expect(gate).toBeLessThan(main.indexOf('.addEventListener('))
    // Only the Source edit signals (input and composition listeners) come first.
    expect(main.slice(0, gate)).not.toMatch(
      /^install(?!SourceEditSignals)\w+\(/m,
    )
  })
})

describe('build gate', () => {
  it('does nothing while no build holds the editor', () => {
    const event = key({ key: 'a' })
    expect(event.defaultPrevented).toBe(false)
    expect(later).toHaveBeenCalledTimes(1)
  })

  it('locks the root and suppresses streaming while held', () => {
    const lock = acquireBuildLock(root)
    expect(buildLocked()).toBe(true)
    expect(sessionState.streaming).toBe(true)
    expect(root.getAttribute('aria-busy')).toBe('true')
    lock.abandon()
    expect(buildLocked()).toBe(false)
    expect(sessionState.streaming).toBe(false)
  })

  it('records printable keys and refuses them before later capture listeners run', () => {
    acquireBuildLock(root)
    const event = key({ key: 'a' })
    key({ key: '𝒳' })
    expect(event.defaultPrevented).toBe(true)
    expect(later).not.toHaveBeenCalled()
  })

  it('lets navigation keys and workbench chords through', () => {
    acquireBuildLock(root)
    for (const init of [
      { key: 'ArrowDown' },
      { key: 'PageDown' },
      { key: 'F1' },
      { key: 's', ctrlKey: true },
      { key: 'P', ctrlKey: true, shiftKey: true },
      { key: 'c', metaKey: true },
    ])
      expect(key(init).defaultPrevented).toBe(false)
    expect(later).toHaveBeenCalledTimes(6)
  })

  it('refuses editing keys, editing chords and composition', () => {
    acquireBuildLock(root)
    for (const init of [
      { key: 'Enter' },
      { key: 'Backspace' },
      { key: 'z', ctrlKey: true },
      { key: 'v', metaKey: true },
      { key: 'é', altKey: true },
      { key: 'Process' },
    ])
      expect(key(init).defaultPrevented).toBe(true)
    expect(later).not.toHaveBeenCalled()
  })

  it('refuses paste and toolbar clicks, but not keys typed in a field of its own', () => {
    acquireBuildLock(root)
    const paste = new Event('paste', { bubbles: true, cancelable: true })
    root.dispatchEvent(paste)
    expect(paste.defaultPrevented).toBe(true)
    const click = new MouseEvent('click', { bubbles: true, cancelable: true })
    document.querySelector('button')?.dispatchEvent(click)
    expect(click.defaultPrevented).toBe(true)
    const typed = key(
      { key: 'q' },
      document.getElementById('find') as HTMLElement,
    )
    expect(typed.defaultPrevented).toBe(false)
  })

  /** A press on the overlay's copy of `html` that hits `offset` of the text of block `index`. */
  const pressOverlay = (html: string, index: number, offset: number) => {
    const overlay = document.createElement('div')
    overlay.id = 'vmde-prerender'
    overlay.innerHTML = `<pre class="vditor-reset">${html}</pre>`
    document.body.append(overlay)
    const hit = document.createRange()
    const block = overlay.querySelectorAll('.vditor-reset > *')[index]
    hit.setStart(block.lastChild as Node, offset)
    document.caretRangeFromPoint = () => hit
    block.dispatchEvent(new MouseEvent('mousedown', { bubbles: true }))
    overlay.remove()
  }
  const typeAfterPress = (live: string, index: number, offset: number) => {
    const execCommand = vi.fn(() => true)
    document.execCommand = execCommand as typeof document.execCommand
    document.getSelection()?.removeAllRanges()
    const lock = acquireBuildLock(root)
    pressOverlay('<h1>Head</h1><p><b>bo</b>ld text</p>', index, offset)
    root.innerHTML = live
    key({ key: 'h' })
    key({ key: 'i' })
    lock.endStreaming()
    expect(sessionState.streaming).toBe(false)
    expect(buildLocked()).toBe(true)
    lock.release()
    lock.release()
    return execCommand
  }

  it('replays the typed text once at the text the user clicked on the overlay', () => {
    const stopKeys = vi.fn()
    const w = window as unknown as { __vmdeScroll?: object }
    w.__vmdeScroll = { stopKeys }
    const typed = typeAfterPress(
      '<h1>Head</h1><p><b>bo</b>l\u200bd<wbr> text</p>',
      1,
      2,
    )
    w.__vmdeScroll = undefined
    expect(stopKeys).toHaveBeenCalled()
    expect(typed).toHaveBeenCalledTimes(1)
    expect(typed).toHaveBeenCalledWith('insertText', false, 'hi')
    const range = document.getSelection()?.getRangeAt(0)
    expect(range?.startContainer.textContent).toBe('l\u200bd')
    expect(range?.startOffset).toBe(3)
  })

  /** The text replayed after `keys` were pressed at a click on the overlay. */
  const replayed = (...keys: KeyboardEventInit[]) => {
    const execCommand = vi.fn((..._args: unknown[]) => true)
    document.execCommand = execCommand as typeof document.execCommand
    const lock = acquireBuildLock(root)
    pressOverlay('<p>text</p>', 0, 2)
    root.innerHTML = '<p>text</p>'
    for (const init of keys) key(init)
    lock.release()
    return execCommand.mock.calls[0]?.[2]
  }
  const typed = (text: string) => Array.from(text, (k) => ({ key: k }))

  it('applies Backspace and stops at the first edit it cannot replay', () => {
    expect(replayed(...typed('ab'), { key: 'Backspace' }, { key: 'c' })).toBe(
      'ac',
    )
    expect(replayed(...typed('one'), { key: 'Enter' }, ...typed('two'))).toBe(
      'one',
    )
    expect(
      replayed(...typed('a'), { key: 'v', ctrlKey: true }, ...typed('b')),
    ).toBe('a')
    expect(replayed(...typed('a'), { key: 'ArrowLeft' }, ...typed('b'))).toBe(
      'a',
    )
    expect(replayed({ key: 'Dead' }, ...typed('e'))).toBeUndefined()
  })

  it('announces the replay with one beforeinput, as typing does', () => {
    const seen: Array<string | null> = []
    root.addEventListener('beforeinput', (event) => {
      seen.push((event as InputEvent).data)
    })
    expect(replayed(...typed('ab'))).toBe('ab')
    expect(seen).toEqual(['ab'])
  })

  it('records a character typed with AltGr', () => {
    const altGraph = {
      key: '@',
      ctrlKey: true,
      altKey: true,
      modifierAltGraph: true,
    }
    expect(replayed(...typed('a'), altGraph, ...typed('b'))).toBe('a@b')
  })

  it('refuses presses, Tab and moving chords in the partial surface', () => {
    acquireBuildLock(root)
    document.caretRangeFromPoint = () => null
    const inner = root.querySelector('p') as HTMLElement
    for (const type of ['pointerdown', 'mousedown', 'click']) {
      const event = new MouseEvent(type, { bubbles: true, cancelable: true })
      inner.dispatchEvent(event)
      expect(event.defaultPrevented).toBe(true)
    }
    expect(key({ key: 'Tab' }, inner).defaultPrevented).toBe(true)
    expect(key({ key: 'Tab' }).defaultPrevented).toBe(false)
    expect(key({ key: 'ArrowUp', altKey: true }, inner).defaultPrevented).toBe(
      true,
    )
    expect(key({ key: 'ArrowUp' }, inner).defaultPrevented).toBe(false)
  })

  it('keeps host updates waiting until the release, and a new init abandons any lock', () => {
    const lock = acquireBuildLock(root)
    lock.endStreaming()
    expect(sessionState.surfaceBuilding).toBe(true)
    abandonBuildLock()
    expect(lock.current).toBe(false)
    expect(sessionState.surfaceBuilding).toBe(false)
    expect(root.classList.contains('vmde-streaming')).toBe(false)
  })

  it('drops typed text when the clicked block shows other text in the editor', () => {
    const typed = typeAfterPress('<h1>Head</h1><p>other</p>', 1, 2)
    expect(typed).not.toHaveBeenCalled()
  })

  it('drops typed text when the user set no caret', () => {
    const execCommand = vi.fn(() => true)
    document.execCommand = execCommand as typeof document.execCommand
    document.getSelection()?.removeAllRanges()
    const lock = acquireBuildLock(root)
    key({ key: 'h' })
    lock.release()
    expect(execCommand).not.toHaveBeenCalled()
    expect(document.getSelection()?.rangeCount).toBe(0)
  })

  it('never writes the inherited contenteditable, and ends a composition in the root', () => {
    root.setAttribute('contenteditable', 'true')
    const write = vi.spyOn(root, 'setAttribute')
    const blur = vi.spyOn(root, 'blur')
    const lock = acquireBuildLock(root)
    root.dispatchEvent(
      new CompositionEvent('compositionstart', { bubbles: true }),
    )
    lock.release()
    expect(blur).toHaveBeenCalledTimes(1)
    expect(write.mock.calls.map(([name]) => name)).toEqual(['aria-busy'])
  })

  it('keeps the user caret inside the root for the replay', () => {
    const execCommand = vi.fn(() => true)
    document.execCommand = execCommand as typeof document.execCommand
    const lock = acquireBuildLock(root)
    const text = root.querySelector('p')?.firstChild as Text
    const range = document.createRange()
    range.setStart(text, 1)
    range.collapse(true)
    document.getSelection()?.removeAllRanges()
    document.getSelection()?.addRange(range)
    key({ key: 'y' })
    lock.release()
    expect(document.getSelection()?.getRangeAt(0).startContainer).toBe(text)
    expect(execCommand).toHaveBeenCalledWith('insertText', false, 'y')
  })

  it('places no caret and replays nothing when nothing was typed', () => {
    const execCommand = vi.fn(() => true)
    document.execCommand = execCommand as typeof document.execCommand
    document.getSelection()?.removeAllRanges()
    acquireBuildLock(root).release()
    expect(execCommand).not.toHaveBeenCalled()
    expect(document.getSelection()?.rangeCount).toBe(0)
  })

  it('a superseded lock releases nothing of the newer owner (review L3)', () => {
    const execCommand = vi.fn(() => true)
    document.execCommand = execCommand as typeof document.execCommand
    const older = acquireBuildLock(root)
    key({ key: 'a' })
    const newer = acquireBuildLock(root)
    expect(older.current).toBe(false)
    older.release()
    older.endStreaming()
    expect(execCommand).not.toHaveBeenCalled()
    expect(buildLocked()).toBe(true)
    expect(sessionState.streaming).toBe(true)
    newer.abandon()
    expect(execCommand).not.toHaveBeenCalled()
    expect(sessionState.streaming).toBe(false)
  })
})

// Task 735: the lock of a mode switch holds the old surface while the new one is built under it.
describe('build gate of a mode switch', () => {
  const press = (target: Element, type = 'mousedown') => {
    const event = new MouseEvent(type, { bubbles: true, cancelable: true })
    target.dispatchEvent(event)
    return event
  }

  it('lets the toolbar mode choice through, and refuses other toolbar presses', () => {
    document
      .querySelector('.vditor-toolbar')
      ?.insertAdjacentHTML(
        'beforeend',
        '<button data-type="edit-mode">M</button><button data-type="bold">B</button>',
      )
    acquireBuildLock(root, { modeSwitch: true })
    expect(
      press(document.querySelector('[data-mode]')!, 'click').defaultPrevented,
    ).toBe(false)
    expect(
      press(document.querySelector('[data-type="edit-mode"]')!, 'click')
        .defaultPrevented,
    ).toBe(false)
    expect(
      press(document.querySelector('[data-type="bold"]')!, 'click')
        .defaultPrevented,
    ).toBe(true)
  })

  it('a plain lock still refuses the mode choice', () => {
    acquireBuildLock(root)
    expect(
      press(document.querySelector('[data-mode]')!, 'click').defaultPrevented,
    ).toBe(true)
  })

  it('a press on the old surface ends the recording; text typed before it replays in the new root', () => {
    const execCommand = vi.fn(() => true)
    document.execCommand = execCommand as typeof document.execCommand
    const lock = acquireBuildLock(root, { modeSwitch: true })
    key({ key: 'a' })
    expect(press(root.querySelector('p')!).defaultPrevented).toBe(true)
    key({ key: 'b' })
    const next = document.createElement('pre')
    next.innerHTML = '<p data-block="0">y</p>'
    document.body.append(next)
    lock.retarget(next)
    expect(root.classList.contains('vmde-streaming')).toBe(false)
    expect(next.classList.contains('vmde-streaming')).toBe(true)
    // The commit's focus() leaves the caret in the new root.
    const range = document.createRange()
    range.setStart(next.querySelector('p')!.firstChild!, 0)
    document.getSelection()?.removeAllRanges()
    document.getSelection()?.addRange(range)
    lock.release()
    expect(execCommand).toHaveBeenCalledExactlyOnceWith(
      'insertText',
      false,
      'a',
    )
    expect(next.classList.contains('vmde-streaming')).toBe(false)
    expect(lock.refused).toBe(3)
  })

  it('a superseded switch lock retargets nothing', () => {
    const older = acquireBuildLock(root, { modeSwitch: true })
    const newer = acquireBuildLock(root)
    const next = document.createElement('pre')
    older.retarget(next)
    expect(next.classList.contains('vmde-streaming')).toBe(false)
    newer.abandon()
  })
})

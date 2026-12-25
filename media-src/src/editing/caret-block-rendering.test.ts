// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { installCaretBlockRendering } from './caret-block-rendering'

let frames: Array<() => void> = []
let root: HTMLElement
let uninstall: () => void
const frame = () => {
  for (const run of frames.splice(0)) run()
}
const caretIn = (index: number) =>
  document.getSelection()?.collapse(root.children[index].firstChild, 1)
const press = (type = 'keydown') => {
  const event = new Event(type, { bubbles: true, cancelable: true })
  root.dispatchEvent(event)
  return event
}
const style = (index: number) => root.children[index].getAttribute('style')

beforeEach(() => {
  frames = []
  document.body.className = 'vmde-large-doc'
  document.body.innerHTML = '<div><p>one</p><p style="color: red">two</p></div>'
  root = document.body.firstElementChild as HTMLElement
  window.requestAnimationFrame = (run) => frames.push(() => run(0))
  uninstall = installCaretBlockRendering(window, () => ({
    vditor: { currentMode: 'wysiwyg', wysiwyg: { element: root } },
  }))
  caretIn(0)
})
afterEach(() => uninstall())

describe('the block of the caret before a key acts', () => {
  it.each(['keydown', 'beforeinput'])(
    'is rendered on %s for two frames',
    (type) => {
      press(type)
      expect(style(0)).toBe('content-visibility: visible;')
      frame()
      expect(style(0)).toBe('content-visibility: visible;')
      frame()
      expect(style(0)).toBeNull()
    },
  )

  it('keeps a style of its own', () => {
    caretIn(1)
    press()
    frame()
    frame()
    expect(style(1)).toBe('color: red;')
  })

  it('is written once while the block stays the same, and again for a new block', () => {
    press()
    frame()
    frame()
    press()
    expect(style(0)).toBeNull()
    root.children[0].replaceWith(
      Object.assign(document.createElement('p'), { textContent: 'new' }),
    )
    caretIn(0)
    press()
    expect(style(0)).toBe('content-visibility: visible;')
  })

  it('is left alone in a small document, outside the editor and after the uninstall', () => {
    document.body.className = ''
    press()
    document.body.className = 'vmde-large-doc'
    document.getSelection()?.removeAllRanges()
    press()
    caretIn(0)
    uninstall()
    press()
    expect(style(0)).toBeNull()
  })
})

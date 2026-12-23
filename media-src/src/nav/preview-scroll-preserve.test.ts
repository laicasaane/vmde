// @vitest-environment jsdom
import { afterEach, describe, expect, it } from 'vitest'
import {
  captureEditScrollTransfer,
  pinFramesAfterTick,
} from './preview-scroll-preserve'

// Task 643: the pin that holds the reading position while a streamed Preview or a freshly built edit
// view settles stays on for as long as the content keeps growing.
describe('pinFramesAfterTick', () => {
  it('leaves the remaining frames alone when the content did not grow', () => {
    expect(pinFramesAfterTick(5, 100, false)).toBe(5)
  })

  it('keeps at least the quiet window while the content is growing', () => {
    expect(pinFramesAfterTick(2, 100, true)).toBe(30)
    expect(pinFramesAfterTick(200, 100, true)).toBe(200)
  })

  it('never runs past the overall cap', () => {
    expect(pinFramesAfterTick(2, 3740, true)).toBe(10)
    expect(pinFramesAfterTick(2, 3750, true)).toBe(0)
  })
})

// Task 735: the sliced switch anchors on the old surface inside its commit and writes the mapped
// scroll right after `setEditMode`, before the paint.
describe('captureEditScrollTransfer', () => {
  const surface = (count: number) => {
    const root = document.createElement('pre')
    for (let i = 0; i < count; i++) {
      const block = document.createElement('p')
      block.textContent = `block ${i}`
      root.append(block)
    }
    document.body.append(root)
    return root
  }
  const install = (mode: string, previewDisplay = 'none') => {
    const preview = document.createElement('div')
    preview.style.display = previewDisplay
    const state = { mode }
    ;(window as unknown as { vditor: unknown }).vditor = {
      getCurrentMode: () => state.mode,
      vditor: {
        ir: { element: surface(3) },
        wysiwyg: { element: surface(3) },
        preview: { element: preview },
      },
    }
    return state
  }
  afterEach(() => {
    delete (window as unknown as { vditor?: unknown }).vditor
    document.body.innerHTML = ''
  })

  it('does not apply to the same mode, Source, or while Preview shows', () => {
    install('ir')
    expect(captureEditScrollTransfer('ir')).toBeNull()
    install('sv')
    expect(captureEditScrollTransfer('ir')).toBeNull()
    install('ir', 'block')
    expect(captureEditScrollTransfer('wysiwyg')).toBeNull()
  })

  it('anchors on the old surface and transfers once the target mode is applied', () => {
    const state = install('ir')
    const apply = captureEditScrollTransfer('wysiwyg')
    expect(apply).toBeTypeOf('function')
    state.mode = 'wysiwyg'
    expect(() => apply?.()).not.toThrow()
  })
})

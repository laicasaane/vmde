// @vitest-environment jsdom
//
// ADR-0007 / task 446 — the caret authority's state machine is pure logic (resolve a declarative
// intent against the DOM, decide whether to re-try), so it is exhaustively covered here without a
// webview. Paintability itself (jsdom has no layout engine — Range.getBoundingClientRect doesn't
// even exist there) and the animation-frame loop are both driven through injectable seams:
// setCaretPaintabilityProbeForTests and a stubbed requestAnimationFrame/cancelAnimationFrame (the
// same deterministic-rAF pattern as observe-coalesce.test.ts).
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import {
  installCaretInvalidation,
  installCaretWindowBridge,
  invalidateCaret,
  liveCaretIntentForTests,
  requestCaret,
  resetCaretAuthorityForTests,
  resolveCaretIntent,
  restoreUndoSnapshotCaret,
  setCaretPaintabilityProbeForTests,
  writeSelection,
  writeSelectionKeepingIntent,
} from './caret'
import { tableHeavyMarkdown } from '../../../test/vscode-e2e/table-heavy-markdown'
import {
  countBudget,
  type Factor,
  irFixture,
  wysiwygFixture,
} from '../testing/budget-harness'
import { tagCodeSource } from './code-source'

// Deterministic rAF: capture callbacks, fire them explicitly as "the next frame" instead of
// waiting on a real timer.
let frameCallbacks: FrameRequestCallback[]
function fireFrame() {
  const cbs = frameCallbacks
  frameCallbacks = []
  for (const cb of cbs) cb(0)
}
function fireFrames(n: number) {
  for (let i = 0; i < n; i++) fireFrame()
}

function mountEditor(html: string): HTMLElement {
  document.body.innerHTML = `<div id="ed" contenteditable="true">${html}</div>`
  const editor = document.getElementById('ed') as HTMLElement
  ;(window as unknown as Record<string, unknown>).vditor = {
    vditor: { currentMode: 'ir', ir: { element: editor } },
  }
  return editor
}

beforeEach(() => {
  document.body.innerHTML = ''
  window.getSelection()?.removeAllRanges()
  ;(window as unknown as Record<string, unknown>).vditor = undefined
  resetCaretAuthorityForTests()
  frameCallbacks = []
  vi.stubGlobal('requestAnimationFrame', (cb: FrameRequestCallback) => {
    frameCallbacks.push(cb)
    return frameCallbacks.length
  })
  vi.stubGlobal('cancelAnimationFrame', (id: number) => {
    // Mark the slot cancelled so a later flush of frameCallbacks can't
    // re-invoke a callback the code under test already cancelled.
    frameCallbacks[id - 1] = () => {
      /* cancelled */
    }
  })
})
afterEach(() => {
  resetCaretAuthorityForTests() // also resets the paintability probe (see caret.ts)
  vi.unstubAllGlobals()
})

// ---------------------------------------------------------------------------------------
describe('resolveCaretIntent — pure resolution, never touches the selection', () => {
  it('document-start: lands after the first text node when one exists', () => {
    const editor = mountEditor('<p data-block="0">hello</p>')
    const target = resolveCaretIntent('document-start', editor)
    expect(target?.node).toBe(editor.firstElementChild!.firstChild)
    expect(target?.offset).toBe(5) // end of "hello" — see initial-caret's former behaviour
    expect(window.getSelection()?.rangeCount ?? 0).toBe(0) // pure — no write
  })

  it('document-start: falls back to (block, 0) when the first block has no text node', () => {
    const editor = mountEditor('<p data-block="0"><br></p>')
    const target = resolveCaretIntent('document-start', editor)
    expect(target?.node).toBe(editor.firstElementChild)
    expect(target?.offset).toBe(0)
  })

  it('document-start: null when the editor has no first block at all (fails open)', () => {
    const editor = mountEditor('')
    expect(resolveCaretIntent('document-start', editor)).toBeNull()
  })

  it('document-end: resolves into a freshly-created trailing paragraph', () => {
    const editor = mountEditor(
      '<blockquote data-block="0"><p>a quote</p></blockquote>',
    )
    const target = resolveCaretIntent('document-end', editor)
    const trailing = editor.lastElementChild as HTMLElement
    expect(trailing.hasAttribute('data-vmde-trailing')).toBe(true)
    expect(target?.node).toBe(trailing.firstChild)
  })

  it('document-end: null when no trailing paragraph is possible', () => {
    const editor = mountEditor('<p data-block="0">just text</p>')
    expect(resolveCaretIntent('document-end', editor)).toBeNull()
  })

  it('{node, offset}: passes through unchanged when the node is inside the editor', () => {
    const editor = mountEditor('<p data-block="0">hello</p>')
    const node = editor.firstElementChild!.firstChild!
    const target = resolveCaretIntent({ node, offset: 2 }, editor)
    expect(target).toEqual({ node, offset: 2 })
  })

  it('{node, offset}: null when the node is NOT (or no longer) inside the editor — a rebuild ate it', () => {
    const editor = mountEditor('<p data-block="0">hello</p>')
    const detached = document.createTextNode('gone')
    expect(resolveCaretIntent({ node: detached, offset: 0 }, editor)).toBeNull()
  })

  it('{node, offset}: clamps an element offset past its children to the child count (task 613)', () => {
    const editor = mountEditor('<p data-block="0">a</p><p data-block="0">b</p>')
    expect(resolveCaretIntent({ node: editor, offset: 5 }, editor)).toEqual({
      node: editor,
      offset: 2,
    })
    expect(resolveCaretIntent({ node: editor, offset: -1 }, editor)).toEqual({
      node: editor,
      offset: 0,
    })
  })

  // Task 487 — the structural intent exists BECAUSE {textOffset} cannot address an empty block; the
  // first test here is the one a character offset provably cannot pass (see the CaretIntent comment).
  it('{blockPath, offsetInBlock}: lands INSIDE an empty block — the blank line an Enter just made', () => {
    const editor = mountEditor(
      '<p data-block="0">foo</p><p data-block="0"></p>',
    )
    const target = resolveCaretIntent(
      { blockPath: [1], offsetInBlock: 0 },
      editor,
    )
    expect(target).toEqual({ node: editor.children[1], offset: 0 })
    // The same caret position as a character offset is indistinguishable from "end of foo" — proving
    // the two intents genuinely differ rather than the new one just restating the old one.
    expect(resolveCaretIntent({ textOffset: 3 }, editor)?.node).not.toBe(
      editor.children[1].firstChild,
    )
  })

  it('{blockPath, offsetInBlock}: counts characters WITHIN the named block only', () => {
    const editor = mountEditor(
      '<p data-block="0">foo</p><p data-block="0">bar</p>',
    )
    const target = resolveCaretIntent(
      { blockPath: [1], offsetInBlock: 1 },
      editor,
    )
    expect(target?.node).toBe(editor.children[1].firstChild)
    expect(target?.offset).toBe(1)
  })

  it('{blockPath, offsetInBlock}: follows the path INTO a list item, not just the top-level <ul>', () => {
    const editor = mountEditor(
      '<ul data-block="0"><li>one</li><li>two</li></ul>',
    )
    const target = resolveCaretIntent(
      { blockPath: [0, 1], offsetInBlock: 2 },
      editor,
    )
    expect(target?.node).toBe(editor.querySelectorAll('li')[1].firstChild)
    expect(target?.offset).toBe(2)
  })

  // The regression that forced the path: with a single top-level index the <ul> was the block, so an
  // empty <li> shared one character space with its siblings and resolved back onto the previous item
  // — the original snap-back bug, reproduced one level down. Measured in the real webview.
  it('{blockPath, offsetInBlock}: lands in an EMPTY list item rather than the end of the one before', () => {
    const editor = mountEditor('<ul data-block="0"><li>one</li><li></li></ul>')
    const target = resolveCaretIntent(
      { blockPath: [0, 1], offsetInBlock: 0 },
      editor,
    )
    expect(target).toEqual({
      node: editor.querySelectorAll('li')[1],
      offset: 0,
    })
  })

  it('{blockPath, offsetInBlock}: clamps a block index past the end instead of missing forever', () => {
    const editor = mountEditor('<p data-block="0">foo</p>')
    const target = resolveCaretIntent(
      { blockPath: [9], offsetInBlock: 0 },
      editor,
    )
    expect(target?.node).toBe(editor.children[0].firstChild)
  })

  it('{blockPath, offsetInBlock}: clamps an offset past the block’s text to its end', () => {
    const editor = mountEditor('<p data-block="0">foo</p>')
    const target = resolveCaretIntent(
      { blockPath: [0], offsetInBlock: 99 },
      editor,
    )
    expect(target).toEqual({ node: editor.children[0].firstChild, offset: 3 })
  })

  it('{blockPath, offsetInBlock}: null on an editor with no blocks at all', () => {
    const editor = mountEditor('')
    expect(
      resolveCaretIntent({ blockPath: [0], offsetInBlock: 0 }, editor),
    ).toBeNull()
  })

  it('{textOffset}: walks text nodes depth-first and lands at the right one', () => {
    const editor = mountEditor(
      '<p data-block="0">foo</p><p data-block="0">bar</p>',
    )
    // "foo" (3 chars) + "bar" — offset 4 is 1 char into "bar".
    const target = resolveCaretIntent({ textOffset: 4 }, editor)
    expect(target?.node).toBe(editor.children[1].firstChild)
    expect(target?.offset).toBe(1)
  })

  it('{textOffset}: clamps beyond the end to the last text node’s end', () => {
    const editor = mountEditor('<p data-block="0">foo</p>')
    const target = resolveCaretIntent({ textOffset: 999 }, editor)
    expect(target?.node).toBe(editor.firstElementChild!.firstChild)
    expect(target?.offset).toBe(3)
  })

  it('{textOffset}: null when the editor has no text nodes at all', () => {
    const editor = mountEditor('<p data-block="0"><br></p>')
    expect(resolveCaretIntent({ textOffset: 0 }, editor)).toBeNull()
  })

  // Task 445: Range.insertNode splitting a Text boundary (Vditor's undo-snapshot wbr marker) can
  // leave an EMPTY leftover text node exactly where a captured offset of 0 lands — reproduced live
  // by patchUndoCaretSplitRestore's e2e (caret-click-during-init.spec.ts). Without the skip, offset
  // 0 lands ON the empty node (a caret nothing can paint); with it, offset 0 lands at the START of
  // the next REAL text, which is the position the split was supposed to preserve.
  it('{textOffset}: skips an empty leftover text node at the target offset (the split-marker case)', () => {
    const editor = mountEditor('')
    const p = document.createElement('p')
    p.setAttribute('data-block', '0')
    // Exact shape insertNode + remove() leaves behind: an empty text node where the split
    // happened, followed by the real content that was "after" the split point.
    p.appendChild(document.createTextNode(''))
    p.appendChild(document.createTextNode('real content'))
    editor.appendChild(p)

    const target = resolveCaretIntent({ textOffset: 0 }, editor)
    expect(target?.node).toBe(p.childNodes[1]) // the REAL text node, not the empty leftover
    expect(target?.offset).toBe(0)
  })

  it('{textOffset}: an editor with ONLY empty text nodes still resolves null, not onto one of them', () => {
    const editor = mountEditor('')
    const p = document.createElement('p')
    p.setAttribute('data-block', '0')
    p.appendChild(document.createTextNode(''))
    p.appendChild(document.createTextNode(''))
    editor.appendChild(p)
    expect(resolveCaretIntent({ textOffset: 0 }, editor)).toBeNull()
  })
})

// ---------------------------------------------------------------------------------------
// Task 609 — a tie between a hidden Markdown marker and the content after it restores to the
// visible content start; a capture that sat INSIDE the marker carries backward affinity and keeps it.
describe('resolveCaretIntent — marker/content ties (task 609)', () => {
  const HEADING_MARKER =
    '<span class="vditor-ir__marker vditor-ir__marker--heading" data-type="heading-marker"># </span>'
  const heading = (text = 'Title') =>
    `<h1 data-block="0" class="vditor-ir__node">${HEADING_MARKER}${text}</h1>`
  const FENCE_OPEN = '<span class="vditor-ir__marker">```</span>'
  const fence = (info: string, code: string) =>
    '<div data-block="0" data-type="code-block" class="vditor-ir__node">' +
    FENCE_OPEN +
    `<span class="vditor-ir__marker vditor-ir__marker--info" data-type="code-block-info">${info}</span>` +
    `<pre class="vditor-ir__marker vditor-ir__marker--pre"><code>${code}</code></pre>` +
    '<span class="vditor-ir__marker">```</span></div>'
  const inline = (before: string, after: string) =>
    `<p data-block="0" class="vditor-ir__node">${before}` +
    '<span data-type="strong" class="vditor-ir__node">' +
    '<span class="vditor-ir__marker vditor-ir__marker--bi">**</span>' +
    '<strong data-newline="1">bold</strong>' +
    '<span class="vditor-ir__marker vditor-ir__marker--bi">**</span></span>' +
    `${after}</p>`

  // Acceptance 1: the opening-checkpoint route (blockPath) and the flat route (textOffset) both
  // restore a tie at the end of the heading marker to the first content character.
  it('{blockPath}: `# `|`Title` lands at the start of the content, not the marker end', () => {
    const editor = mountEditor(heading())
    const h = editor.firstElementChild as HTMLElement
    expect(
      resolveCaretIntent({ blockPath: [0], offsetInBlock: 2 }, editor),
    ).toEqual({ node: h.lastChild, offset: 0 })
  })

  it('{textOffset}: `# `|`Title` lands at the start of the content, not the marker end', () => {
    const editor = mountEditor(heading())
    const h = editor.firstElementChild as HTMLElement
    expect(resolveCaretIntent({ textOffset: 2 }, editor)).toEqual({
      node: h.lastChild,
      offset: 0,
    })
  })

  // Contract 3: the same-block marker tie runs BEFORE the empty-block preference.
  it('{textOffset}: a heading followed by an empty gap paragraph still resolves into the heading content', () => {
    const editor = mountEditor(`${heading()}<p data-block="0"></p>`)
    const h = editor.firstElementChild as HTMLElement
    expect(resolveCaretIntent({ textOffset: 2 }, editor)).toEqual({
      node: h.lastChild,
      offset: 0,
    })
  })

  it('{textOffset}: the end of the content text still prefers the following empty block', () => {
    const editor = mountEditor(`${heading()}<p data-block="0"></p>`)
    expect(resolveCaretIntent({ textOffset: 7 }, editor)).toEqual({
      node: editor.children[1],
      offset: 0,
    })
  })

  // Turn Into route: flat offset 4 = fence open (3) + info ZWSP (1) = start of the code.
  it('{textOffset}: fence open + info ZWSP + code lands at the code start', () => {
    const editor = mountEditor(fence('​', 'alpha'))
    const code = editor.querySelector('code')!
    expect(resolveCaretIntent({ textOffset: 4 }, editor)).toEqual({
      node: code.firstChild,
      offset: 0,
    })
  })

  // Acceptance 2: backward affinity keeps the marker landing (fence-info typing, visible marker).
  it('{blockPath} with backward affinity: `# `|`Title` stays at the marker end', () => {
    const editor = mountEditor(heading())
    const marker = editor.querySelector('.vditor-ir__marker')!
    expect(
      resolveCaretIntent(
        { blockPath: [0], offsetInBlock: 2, affinity: 'backward' },
        editor,
      ),
    ).toEqual({ node: marker.firstChild, offset: 2 })
  })

  it('{textOffset} with backward affinity: `# `|`Title` stays at the marker end', () => {
    const editor = mountEditor(heading())
    const marker = editor.querySelector('.vditor-ir__marker')!
    expect(
      resolveCaretIntent({ textOffset: 2, affinity: 'backward' }, editor),
    ).toEqual({ node: marker.firstChild, offset: 2 })
  })

  it('{textOffset} with backward affinity: fence info `js` keeps the info end', () => {
    const editor = mountEditor(fence('​js', 'alpha'))
    const info = editor.querySelector('.vditor-ir__marker--info')!
    expect(
      resolveCaretIntent({ textOffset: 6, affinity: 'backward' }, editor),
    ).toEqual({ node: info.firstChild, offset: 3 })
    // Without affinity the same offset is a content-first tie.
    expect(resolveCaretIntent({ textOffset: 6 }, editor)).toEqual({
      node: editor.querySelector('code')!.firstChild,
      offset: 0,
    })
  })

  it('backward affinity changes nothing off a tie (mid-text and content-end landings)', () => {
    const editor = mountEditor(heading())
    const h = editor.firstElementChild as HTMLElement
    expect(
      resolveCaretIntent(
        { blockPath: [0], offsetInBlock: 4, affinity: 'backward' },
        editor,
      ),
    ).toEqual({ node: h.lastChild, offset: 2 })
    expect(
      resolveCaretIntent({ textOffset: 7, affinity: 'backward' }, editor),
    ).toEqual({ node: h.lastChild, offset: 5 })
  })

  // Inline markers (unmeasured in a real webview): the rule moves only OUT of a marker INTO content.
  it('inline: `foo `|`**` stays at the end of the plain text before the opening marker', () => {
    const editor = mountEditor(inline('foo ', ' after'))
    const p = editor.firstElementChild as HTMLElement
    expect(resolveCaretIntent({ textOffset: 4 }, editor)).toEqual({
      node: p.firstChild,
      offset: 4,
    })
    expect(
      resolveCaretIntent({ blockPath: [0], offsetInBlock: 4 }, editor),
    ).toEqual({ node: p.firstChild, offset: 4 })
  })

  it('inline: `bold`|`**` stays at the end of the bold text, never inside the closing marker', () => {
    const editor = mountEditor(inline('foo ', ' after'))
    const bold = editor.querySelector('strong')!.firstChild
    expect(resolveCaretIntent({ textOffset: 10 }, editor)).toEqual({
      node: bold,
      offset: 4,
    })
  })

  it('inline: `**`|` after` moves out of the closing marker to the start of the following text', () => {
    const editor = mountEditor(inline('foo ', ' after'))
    const p = editor.firstElementChild as HTMLElement
    const after = p.lastChild
    expect(resolveCaretIntent({ textOffset: 12 }, editor)).toEqual({
      node: after,
      offset: 0,
    })
    expect(
      resolveCaretIntent({ blockPath: [0], offsetInBlock: 12 }, editor),
    ).toEqual({ node: after, offset: 0 })
  })

  it('a marker followed only by preview text keeps the marker end', () => {
    const editor = mountEditor(
      '<div data-block="0" data-type="math-block" class="vditor-ir__node">' +
        '<span class="vditor-ir__marker">$$</span>' +
        '<span class="vditor-ir__preview" data-render="2">rendered</span></div>',
    )
    const marker = editor.querySelector('.vditor-ir__marker')!
    expect(resolveCaretIntent({ textOffset: 2 }, editor)).toEqual({
      node: marker.firstChild,
      offset: 2,
    })
    expect(
      resolveCaretIntent({ blockPath: [0], offsetInBlock: 2 }, editor),
    ).toEqual({ node: marker.firstChild, offset: 2 })
  })

  it('a marker followed by another marker keeps the marker end (the next text is not content)', () => {
    const editor = mountEditor(
      '<p data-block="0"><span class="vditor-ir__marker">ab</span><span class="vditor-ir__marker">cd</span></p>',
    )
    const first = editor.querySelector('.vditor-ir__marker')!
    expect(resolveCaretIntent({ textOffset: 2 }, editor)).toEqual({
      node: first.firstChild,
      offset: 2,
    })
  })

  it('the following content in ANOTHER block does not attract a marker tie', () => {
    const editor = mountEditor(
      `<h1 data-block="0" class="vditor-ir__node">${HEADING_MARKER}</h1><p data-block="0">next</p>`,
    )
    const marker = editor.querySelector('.vditor-ir__marker')!
    expect(resolveCaretIntent({ textOffset: 2 }, editor)).toEqual({
      node: marker.firstChild,
      offset: 2,
    })
  })

  it('empty split leftovers between the marker and the content are skipped', () => {
    const editor = mountEditor(heading(''))
    const h = editor.firstElementChild as HTMLElement
    h.appendChild(document.createTextNode(''))
    h.appendChild(document.createTextNode('Title'))
    const content = h.lastChild
    expect(resolveCaretIntent({ textOffset: 2 }, editor)).toEqual({
      node: content,
      offset: 0,
    })
    expect(
      resolveCaretIntent({ blockPath: [0], offsetInBlock: 2 }, editor),
    ).toEqual({ node: content, offset: 0 })
  })

  it('final text end, clamps and deep block paths keep their landing', () => {
    const editor = mountEditor(
      `${heading()}<ul data-block="0"><li>one</li><li>${'two'}</li></ul>`,
    )
    const h = editor.firstElementChild as HTMLElement
    // end of the final text: no next text node, nothing to prefer
    expect(resolveCaretIntent({ textOffset: 999 }, editor)).toEqual({
      node: editor.querySelectorAll('li')[1].firstChild,
      offset: 3,
    })
    expect(
      resolveCaretIntent({ blockPath: [0], offsetInBlock: 99 }, editor),
    ).toEqual({ node: h.lastChild, offset: 5 })
    expect(
      resolveCaretIntent({ blockPath: [1, 1], offsetInBlock: 2 }, editor),
    ).toEqual({ node: editor.querySelectorAll('li')[1].firstChild, offset: 2 })
    expect(
      resolveCaretIntent({ blockPath: [9, 9], offsetInBlock: 1 }, editor),
    ).toEqual({ node: editor.querySelectorAll('li')[1].firstChild, offset: 1 })
  })

  it('selection anchor and focus each follow the same rule', () => {
    const editor = mountEditor(
      heading() +
        '<h2 data-block="0" class="vditor-ir__node">' +
        '<span class="vditor-ir__marker vditor-ir__marker--heading" data-type="heading-marker">## </span>Sub</h2>',
    )
    const [first, second] = Array.from(editor.children) as HTMLElement[]
    const sel = window.getSelection()!
    requestCaret({
      anchor: { blockPath: [0], offsetInBlock: 2 },
      focus: { blockPath: [1], offsetInBlock: 3, affinity: 'backward' },
    })
    expect(sel.anchorNode).toBe(first.lastChild)
    expect(sel.anchorOffset).toBe(0)
    expect(sel.focusNode).toBe(
      second.querySelector('.vditor-ir__marker')!.firstChild,
    )
    expect(sel.focusOffset).toBe(3)
  })
})

// ---------------------------------------------------------------------------------------
describe('requestCaret — resolve, write, and the "skip a redundant write" optimisation', () => {
  it('writes a collapsed Range at the resolved position and returns true', () => {
    const editor = mountEditor('<p data-block="0">hello</p>')
    expect(requestCaret('document-start')).toBe(true)
    const range = window.getSelection()!.getRangeAt(0)
    expect(range.collapsed).toBe(true)
    expect(range.startContainer).toBe(editor.firstElementChild!.firstChild)
    expect(range.startOffset).toBe(5)
  })

  it('keeps both structural endpoints and their backward direction through the authority', () => {
    const editor = mountEditor('<p data-block="0">H2O</p>')
    setCaretPaintabilityProbeForTests(() => true)
    expect(
      requestCaret({
        anchor: { blockPath: [0], offsetInBlock: 2 },
        focus: { blockPath: [0], offsetInBlock: 1 },
      }),
    ).toBe(true)
    const selection = window.getSelection()!
    expect(selection.toString()).toBe('2')
    expect(selection.anchorOffset).toBeGreaterThan(selection.focusOffset)
    expect(liveCaretIntentForTests()).toEqual({
      anchor: { blockPath: [0], offsetInBlock: 2 },
      focus: { blockPath: [0], offsetInBlock: 1 },
    })
    void editor
  })

  // Task 613 — the undo snapshot's whole-document capture: both endpoints on the editable root.
  it('restores a whole-document selection from root node intents with setBaseAndExtent', () => {
    const editor = mountEditor(
      '<p data-block="0">one</p><table data-block="0"><tbody><tr><td>c</td></tr></tbody></table>',
    )
    setCaretPaintabilityProbeForTests(() => true)
    const extent = vi.spyOn(window.getSelection()!, 'setBaseAndExtent')
    expect(
      requestCaret({
        anchor: { node: editor, offset: 0 },
        focus: { node: editor, offset: 9 }, // clamped to the two children
      }),
    ).toBe(true)
    expect(extent).toHaveBeenCalledWith(editor, 0, editor, 2)
    const range = window.getSelection()!.getRangeAt(0)
    expect([range.startContainer, range.startOffset]).toEqual([editor, 0])
    expect([range.endContainer, range.endOffset]).toEqual([editor, 2])
    extent.mockRestore()
  })

  // Task 613 — Chromium can report the same root Range after Vditor's wbr marker split while its
  // own selection has shrunk, so a request writes even matching endpoints; later frames do not.
  it('a selection request rewrites matching endpoints once, and its retries skip them', () => {
    const editor = mountEditor(
      '<p data-block="0">one</p><p data-block="0">two</p>',
    )
    setCaretPaintabilityProbeForTests(() => true)
    const selection = window.getSelection()!
    selection.setBaseAndExtent(editor, 0, editor, 2)
    const extent = vi.spyOn(selection, 'setBaseAndExtent')
    requestCaret({
      anchor: { node: editor, offset: 0 },
      focus: { node: editor, offset: 2 },
    })
    expect(extent).toHaveBeenCalledTimes(1)
    fireFrames(3)
    expect(extent).toHaveBeenCalledTimes(1)
    extent.mockRestore()
  })

  it('returns false and touches nothing when the intent cannot be resolved', () => {
    mountEditor('') // no first block, no leading invariant run — resolution fails
    expect(requestCaret('document-start')).toBe(false)
    expect(window.getSelection()!.rangeCount).toBe(0)
  })

  it('returns false when there is no active editor at all', () => {
    ;(window as unknown as Record<string, unknown>).vditor = undefined
    expect(requestCaret('document-start')).toBe(false)
  })

  it('a stale offset that makes the Range write throw is treated as a miss, not an uncaught error', () => {
    // A {node, offset} intent resolved against a node that mutated between resolve and write (e.g.
    // a concurrent edit shortened the text) — range.setStart throws IndexSizeError; must degrade to
    // "unresolved" rather than escape a rAF callback uncaught.
    mountEditor('<p data-block="0">hi</p>')
    const node = document.querySelector('p')!.firstChild!
    expect(() => requestCaret({ node, offset: 999 })).not.toThrow()
    expect(requestCaret({ node, offset: 999 })).toBe(false)
    expect(window.getSelection()!.rangeCount).toBe(0)
  })

  it('does not re-write the selection when the Range is already exactly at the target', () => {
    const editor = mountEditor('<p data-block="0">hello</p>')
    setCaretPaintabilityProbeForTests(() => true)
    requestCaret('document-start')
    const before = window.getSelection()!.getRangeAt(0)
    // Spy on the Selection instance actually used, not a fresh window.getSelection() call.
    const sel = window.getSelection()!
    const addSpy = vi.spyOn(sel, 'addRange')
    const removeSpy = vi.spyOn(sel, 'removeAllRanges')
    expect(requestCaret('document-start')).toBe(true) // same intent, same resolved target
    expect(addSpy).not.toHaveBeenCalled()
    expect(removeSpy).not.toHaveBeenCalled()
    expect(window.getSelection()!.getRangeAt(0)).toBe(before) // literally the same Range object
    void editor
  })

  it('a new request REPLACES the previously-live intent', () => {
    mountEditor('<p data-block="0">hello</p><p data-block="0">world</p>')
    requestCaret('document-start')
    expect(liveCaretIntentForTests()).toBe('document-start')
    requestCaret('document-end')
    expect(liveCaretIntentForTests()).toBe('document-end')
  })
})

// ---------------------------------------------------------------------------------------
describe('the re-assert loop — armed until painted, consumed, or given up on', () => {
  it('re-tries on the next frame while unpaintable, and resets the miss counter once painted', () => {
    mountEditor('<p data-block="0">hello</p>')
    setCaretPaintabilityProbeForTests(() => false)
    requestCaret('document-start')
    expect(frameCallbacks.length).toBe(1) // armed for a retry

    fireFrame()
    expect(liveCaretIntentForTests()).toBe('document-start') // still armed
    expect(frameCallbacks.length).toBe(1) // re-scheduled for the next frame

    setCaretPaintabilityProbeForTests(() => true)
    fireFrame()
    expect(liveCaretIntentForTests()).toBe('document-start') // stays armed even once painted…
    expect(frameCallbacks.length).toBe(1) // …the whole point being it can survive a LATER rebuild
  })

  it('recreates an unpaintable Range even when its node and offset still match the intent', () => {
    mountEditor('<p data-block="0">hello</p>')
    const sel = window.getSelection()!
    const addSpy = vi.spyOn(sel, 'addRange')
    setCaretPaintabilityProbeForTests(() => false)
    requestCaret('document-start')
    addSpy.mockClear()

    fireFrame()
    expect(addSpy).toHaveBeenCalledTimes(1)
    expect(liveCaretIntentForTests()).toBe('document-start')
  })

  it('reproduces 439 structurally: unresolvable at first (no first block yet), then a block appears', () => {
    // The exact shape of the 439 bug: an empty editor has ZERO element children at first (Vditor
    // creates the placeholder lazily) — 'document-start' has nothing to resolve to YET.
    const editor = mountEditor('')
    setCaretPaintabilityProbeForTests(() => true)
    expect(requestCaret('document-start')).toBe(false) // nothing to resolve to, this frame
    expect(liveCaretIntentForTests()).toBe('document-start') // stays armed rather than giving up

    // The lazy placeholder shows up (simulating Vditor's own splice, or gap-paragraph.ts's
    // leading invariant running on a later mutation pass).
    const p = document.createElement('p')
    p.setAttribute('data-block', '0')
    p.textContent = 'x'
    editor.appendChild(p)

    fireFrame()
    const range = window.getSelection()!.getRangeAt(0)
    expect(range.startContainer).toBe(p.firstChild) // resolved and painted once it existed
    expect(liveCaretIntentForTests()).toBe('document-start')
  })

  it('gives up after MAX_MISSES consecutive failures instead of retrying forever (fails open)', () => {
    mountEditor('') // never resolves — no first block ever appears
    requestCaret('document-start')
    expect(liveCaretIntentForTests()).toBe('document-start')
    fireFrames(200) // MAX_MISSES (90) plus headroom
    expect(liveCaretIntentForTests()).toBeNull()
    expect(frameCallbacks.length).toBe(0) // no more frames scheduled
  })
})

// ---------------------------------------------------------------------------------------
// Adversarial-review finding 1 (CONFIRMED, demonstrated): installCaretInvalidation only observes
// keydown/pointerdown/beforeinput/compositionstart on THIS webview's document. A full re-init
// (`initVditor`'s `window.vditor = null; window.vditor = new Vditor(...)`, e.g. from a
// constructor-only config change) or a mode switch (IR/WYSIWYG/SV each have their own `.element`)
// swaps out the editor an intent was armed against with NO gesture involved, and neither path is
// observed by those listeners — decision 3 says a stale intent must never win regardless, so the
// defence has to live where the WRITE happens (tick()'s identity check), not depend on every
// present-or-future re-init path remembering to call invalidateCaret().
describe('editor-instance binding — a stale intent never resolves against a swapped editor', () => {
  function mountSecondEditor(html: string): HTMLElement {
    const div = document.createElement('div')
    div.id = 'ed2'
    div.setAttribute('contenteditable', 'true')
    div.innerHTML = html
    document.body.appendChild(div)
    return div
  }

  it('a full re-init (window.vditor swapped) with ZERO gestures drops the intent instead of writing into the new editor', () => {
    const editorA = mountEditor('<p data-block="0">hello</p>')
    requestCaret('document-start') // arms against editorA
    expect(liveCaretIntentForTests()).toBe('document-start')

    // initVditor's own shape: `window.vditor = null; window.vditor = new Vditor(...)` — a brand
    // new instance and DOM, no keydown/pointerdown/beforeinput/compositionstart anywhere.
    const editorB = mountSecondEditor('<p data-block="0">world</p>')
    ;(window as unknown as Record<string, unknown>).vditor = undefined
    ;(window as unknown as Record<string, unknown>).vditor = {
      vditor: { currentMode: 'ir', ir: { element: editorB } },
    }

    fireFrame() // the pending tick from requestCaret's own schedule() call
    expect(
      liveCaretIntentForTests(),
      'the stale intent was dropped, not carried over to the new editor',
    ).toBeNull()
    // The ORIGINAL write (into editorA, from requestCaret's own synchronous call before the swap)
    // is still sitting in the single global Selection — that write is not undone, and is not the
    // thing under test here. What matters is that NOTHING was subsequently written into editor B.
    const sel = window.getSelection()!
    const stillInB =
      sel.rangeCount > 0 && editorB.contains(sel.getRangeAt(0).startContainer)
    expect(stillInB, 'editor B was never written into').toBe(false)
    void editorA
  })

  it('a mode switch (same vditor instance, a DIFFERENT .element) is caught the same way', () => {
    const editorIr = mountEditor('<p data-block="0">hello</p>')
    requestCaret('document-start')
    expect(liveCaretIntentForTests()).toBe('document-start')

    // Same window.vditor OBJECT, but currentMode/element now point at a different DOM tree — the
    // shape a real IR→WYSIWYG switch produces (each mode owns its own `.element`).
    const editorWysiwyg = mountSecondEditor('<p data-block="0">hello</p>')
    const v = (
      window as unknown as { vditor: { vditor: Record<string, unknown> } }
    ).vditor
    v.vditor.currentMode = 'wysiwyg'
    v.vditor.wysiwyg = { element: editorWysiwyg }

    fireFrame()
    expect(liveCaretIntentForTests()).toBeNull()
    const sel = window.getSelection()!
    const stillInWysiwyg =
      sel.rangeCount > 0 &&
      editorWysiwyg.contains(sel.getRangeAt(0).startContainer)
    expect(stillInWysiwyg, 'the wysiwyg editor was never written into').toBe(
      false,
    )
    void editorIr
  })

  it('locks in the first editor seen when armed before any editor existed, THEN still catches a later swap', () => {
    // requestCaret with no window.vditor at all — the defensive "editor: null until first seen"
    // path (production never actually hits this; a future caller might).
    ;(window as unknown as Record<string, unknown>).vditor = undefined
    setCaretPaintabilityProbeForTests(() => true)
    expect(requestCaret('document-start')).toBe(false)
    expect(liveCaretIntentForTests()).toBe('document-start') // stays armed, nothing to bind yet

    const editorA = mountEditor('<p data-block="0">hello</p>')
    fireFrame() // locks in editorA as the bound editor and resolves against it
    expect(window.getSelection()!.getRangeAt(0).startContainer).toBe(
      editorA.firstElementChild!.firstChild,
    )

    // NOW swap it out — the lock-in must hold from here just like the normal case.
    const editorB = mountSecondEditor('<p data-block="0">world</p>')
    ;(window as unknown as Record<string, unknown>).vditor = {
      vditor: { currentMode: 'ir', ir: { element: editorB } },
    }
    fireFrame()
    expect(liveCaretIntentForTests()).toBeNull()
  })

  it('does NOT interfere with the normal case: the same editor across many ticks resolves every time', () => {
    const editor = mountEditor('<p data-block="0">hello</p>')
    setCaretPaintabilityProbeForTests(() => true)
    requestCaret('document-start')
    fireFrames(10)
    expect(liveCaretIntentForTests()).toBe('document-start')
    expect(window.getSelection()!.getRangeAt(0).startContainer).toBe(
      editor.firstElementChild!.firstChild,
    )
  })
})

// ---------------------------------------------------------------------------------------
// Adversarial-review finding 2: tick() rescheduled unconditionally on every successful paint, so a
// live intent left alone (arrow-nav to EOF, then nothing — scrolling is not an invalidation
// trigger) drove a PERPETUAL 60fps loop for the rest of the webview's life, contradicting ADR-0007's
// Cost section calling the machine "cheap". MAX_TOTAL_TICKS bounds the loop's TOTAL lifetime.
describe('MAX_TOTAL_TICKS — the loop is bounded, not perpetual (adversarial-review finding 2)', () => {
  it('a continuously-painted intent retires after MAX_TOTAL_TICKS frames instead of polling forever', () => {
    const editor = mountEditor('<p data-block="0">hello</p>')
    setCaretPaintabilityProbeForTests(() => true)
    requestCaret('document-start')
    fireFrames(320) // MAX_TOTAL_TICKS (300) plus headroom, matching the MAX_MISSES test's style
    expect(liveCaretIntentForTests()).toBeNull()
    expect(frameCallbacks.length).toBe(0) // no more frames scheduled — the loop actually stopped
    // Retiring is NOT un-placing: the Range this module already wrote stays exactly where it is.
    expect(window.getSelection()!.getRangeAt(0).startContainer).toBe(
      editor.firstElementChild!.firstChild,
    )
  })

  it('an intent alternating painted/unpainted every frame ALSO retires — MAX_MISSES alone cannot catch this', () => {
    // Neither counter this alternation resets to 0 ever crosses ITS OWN threshold: `misses` is
    // cleared by every painted frame, `stableFrames`-style bookkeeping would be cleared by every
    // unpainted one. Only a TOTAL, unconditional counter closes this loophole.
    const editor = mountEditor('<p data-block="0">hello</p>')
    let painted = true
    setCaretPaintabilityProbeForTests(() => {
      painted = !painted
      return painted
    })
    requestCaret('document-start')
    fireFrames(320)
    expect(liveCaretIntentForTests()).toBeNull()
    expect(frameCallbacks.length).toBe(0)
    void editor
  })
})

// ---------------------------------------------------------------------------------------
describe('installCaretInvalidation — a real user gesture always wins (decision 3)', () => {
  it('keydown drops the live intent unconditionally', () => {
    mountEditor('<p data-block="0">hello</p>')
    const dispose = installCaretInvalidation()
    requestCaret('document-start')
    expect(liveCaretIntentForTests()).toBe('document-start')
    document.dispatchEvent(new KeyboardEvent('keydown', { key: 'a' }))
    expect(liveCaretIntentForTests()).toBeNull()
    dispose()
  })

  it('pointerdown drops the live intent unconditionally', () => {
    mountEditor('<p data-block="0">hello</p>')
    const dispose = installCaretInvalidation()
    requestCaret('document-start')
    document.dispatchEvent(new Event('pointerdown'))
    expect(liveCaretIntentForTests()).toBeNull()
    dispose()
  })

  it('beforeinput drops the live intent unconditionally', () => {
    mountEditor('<p data-block="0">hello</p>')
    const dispose = installCaretInvalidation()
    requestCaret('document-start')
    document.dispatchEvent(new Event('beforeinput'))
    expect(liveCaretIntentForTests()).toBeNull()
    dispose()
  })

  // IME composition (e.g. CJK input) — see installCaretInvalidation's doc comment: Chromium fires
  // beforeinput for composition too, so this is likely redundant with it, but that is UNVERIFIED
  // (no IME in this project's test harness) — kept as an explicit second trigger rather than
  // assumed covered.
  it('compositionstart drops the live intent unconditionally', () => {
    mountEditor('<p data-block="0">hello</p>')
    const dispose = installCaretInvalidation()
    requestCaret('document-start')
    document.dispatchEvent(new Event('compositionstart'))
    expect(liveCaretIntentForTests()).toBeNull()
    dispose()
  })

  it('the disposer stops future invalidation', () => {
    mountEditor('<p data-block="0">hello</p>')
    const dispose = installCaretInvalidation()
    dispose()
    requestCaret('document-start')
    document.dispatchEvent(new KeyboardEvent('keydown', { key: 'a' }))
    expect(liveCaretIntentForTests()).toBe('document-start') // no listener left to clear it
  })

  // THE ordering guarantee documented on installCaretInvalidation: a keydown handler that sets a
  // FRESH intent (gap-nav.ts / gap-paragraph.ts's trailing-nav shape) must not have that intent
  // wiped out by the SAME keydown's invalidation, as long as invalidation is registered first —
  // same-target capture-phase listeners fire in registration order.
  it('registered FIRST: an intent set by a LATER capture-phase keydown handler survives the same event', () => {
    mountEditor('<p data-block="0">hello</p><p data-block="0">world</p>')
    const disposeAuthority = installCaretInvalidation() // registered first, as main.ts requires
    const onKeydown = () => requestCaret('document-end')
    document.addEventListener('keydown', onKeydown, true) // registered second, e.g. gap-nav.ts

    document.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowDown' }))
    expect(liveCaretIntentForTests()).toBe('document-end') // survived — set AFTER invalidation ran

    document.removeEventListener('keydown', onKeydown, true)
    disposeAuthority()
  })

  it('misordered (for contrast): registered SECOND, invalidation wipes the intent the other handler just set', () => {
    mountEditor('<p data-block="0">hello</p><p data-block="0">world</p>')
    const onKeydown = () => requestCaret('document-end') // registered first this time
    document.addEventListener('keydown', onKeydown, true)
    const disposeAuthority = installCaretInvalidation() // registered second — the wrong order

    document.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowDown' }))
    expect(liveCaretIntentForTests()).toBeNull() // wiped in the SAME event — the bug ordering avoids

    document.removeEventListener('keydown', onKeydown, true)
    disposeAuthority()
  })

  it('a SUBSEQUENT keydown (a later event) invalidates an intent armed after the first one', () => {
    mountEditor('<p data-block="0">hello</p><p data-block="0">world</p>')
    const dispose = installCaretInvalidation()
    // Only reacts to ArrowDown — matches gap-nav.ts / gap-paragraph.ts's own handlers, which are
    // keyed to specific keys, not every keydown (a handler that armed on EVERY key could never be
    // observed as invalidated, which is not what any real caller does).
    const onKeydown = (e: KeyboardEvent) => {
      if (e.key === 'ArrowDown') requestCaret('document-end')
    }
    document.addEventListener('keydown', onKeydown, true)

    document.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowDown' }))
    expect(liveCaretIntentForTests()).toBe('document-end')

    document.dispatchEvent(new KeyboardEvent('keydown', { key: 'x' })) // the user types next
    expect(liveCaretIntentForTests()).toBeNull()

    document.removeEventListener('keydown', onKeydown, true)
    dispose()
  })
})

// ---------------------------------------------------------------------------------------
describe('invalidateCaret — direct drop, cancels the pending frame too', () => {
  it('clears the live intent and cancels the scheduled retry', () => {
    mountEditor('<p data-block="0">hello</p>')
    setCaretPaintabilityProbeForTests(() => false) // stays armed → schedules a frame
    requestCaret('document-start')
    expect(frameCallbacks.length).toBe(1)
    invalidateCaret()
    expect(liveCaretIntentForTests()).toBeNull()
    fireFrame() // the cancelled callback is a no-op (observe-coalesce's stub pattern)
    expect(window.getSelection()!.rangeCount).toBeGreaterThanOrEqual(0) // does not throw
  })
})

describe('held primary pointer', () => {
  let dispose: () => void
  let text: Text
  const pointer = (type: string, button = 0, buttons = 1, primary = true) => {
    const event = new MouseEvent(type, { button, buttons })
    Object.defineProperty(event, 'isPrimary', { value: primary })
    document.dispatchEvent(event)
  }

  beforeEach(() => {
    const editor = mountEditor('<p data-block="0">native selection grows</p>')
    text = editor.firstElementChild!.firstChild as Text
    setCaretPaintabilityProbeForTests(() => true)
    dispose = installCaretInvalidation()
  })
  afterEach(() => {
    dispose()
    vi.restoreAllMocks()
  })

  it('repairs once without re-arming or overwriting the next native extension', () => {
    requestCaret({ node: text, offset: 0 })
    pointer('pointerdown')
    expect(liveCaretIntentForTests()).toBeNull()
    const selection = getSelection()!
    const write = vi.spyOn(selection, 'addRange').mockClear()
    expect(requestCaret({ node: text, offset: 2 })).toBe(true)
    expect(write).toHaveBeenCalledTimes(1)
    expect(selection.anchorOffset).toBe(2)
    expect(liveCaretIntentForTests()).toBeNull()
    selection.setBaseAndExtent(text, 2, text, 12)
    const writesAfterNativeExtension = write.mock.calls.length
    fireFrames(3)
    expect(selection.anchorOffset).toBe(2)
    expect(selection.focusOffset).toBe(12)
    expect(write).toHaveBeenCalledTimes(writesAfterNativeExtension)
    write.mockRestore()
  })

  it('repairs backward endpoints once and does not retry an unpaintable selection', () => {
    pointer('pointerdown')
    setCaretPaintabilityProbeForTests(() => false)
    expect(
      requestCaret({
        anchor: { node: text, offset: 12 },
        focus: { node: text, offset: 2 },
      }),
    ).toBe(true)
    expect(getSelection()!.anchorOffset).toBe(12)
    expect(getSelection()!.focusOffset).toBe(2)
    expect(liveCaretIntentForTests()).toBeNull()
    getSelection()!.setBaseAndExtent(text, 15, text, 1)
    fireFrames(3)
    expect(getSelection()!.anchorOffset).toBe(15)
    expect(getSelection()!.focusOffset).toBe(1)
  })

  it('returns false without arming when the immediate repair cannot resolve', () => {
    pointer('pointerdown')
    expect(
      requestCaret({ node: document.createTextNode('detached'), offset: 0 }),
    ).toBe(false)
    expect(liveCaretIntentForTests()).toBeNull()
    expect(frameCallbacks).toHaveLength(0)
  })

  it.each(['pointerup', 'pointercancel', 'pointermove', 'blur', 'hidden'])(
    '%s ends the hold so new intents arm again',
    (reason) => {
      pointer('pointerdown')
      expect(requestCaret({ node: text, offset: 1 })).toBe(true)
      expect(liveCaretIntentForTests()).toBeNull()
      if (reason === 'blur') window.dispatchEvent(new Event('blur'))
      else if (reason === 'hidden') {
        const visibility = vi
          .spyOn(document, 'visibilityState', 'get')
          .mockReturnValue('hidden')
        document.dispatchEvent(new Event('visibilitychange'))
        visibility.mockRestore()
      } else pointer(reason, 0, 0)
      const intent = { node: text, offset: 3 }
      expect(requestCaret(intent)).toBe(true)
      expect(liveCaretIntentForTests()).toBe(intent)
    },
  )

  it.each([1, 2])(
    'button %s invalidates the old intent without starting a primary hold',
    (button) => {
      requestCaret('document-start')
      pointer('pointerdown', button, button === 1 ? 4 : 2)
      expect(liveCaretIntentForTests()).toBeNull()
      requestCaret({ node: text, offset: 2 })
      expect(liveCaretIntentForTests()).not.toBeNull()
    },
  )

  it('non-primary and untyped pointerdown do not start a hold', () => {
    pointer('pointerdown', 0, 1, false)
    requestCaret('document-start')
    expect(liveCaretIntentForTests()).toBe('document-start')
    document.dispatchEvent(new Event('pointerdown'))
    expect(liveCaretIntentForTests()).toBeNull()
    requestCaret('document-start')
    expect(liveCaretIntentForTests()).toBe('document-start')
  })

  it('keydown, held movement and visible-document events do not end the press', () => {
    pointer('pointerdown')
    document.dispatchEvent(
      new KeyboardEvent('keydown', { key: 'z', ctrlKey: true }),
    )
    pointer('pointermove')
    document.dispatchEvent(new Event('pointermove'))
    const visibility = vi
      .spyOn(document, 'visibilityState', 'get')
      .mockReturnValue('visible')
    document.dispatchEvent(new Event('visibilitychange'))
    visibility.mockRestore()
    requestCaret('document-start')
    expect(liveCaretIntentForTests()).toBeNull()
    pointer('pointerup', 0, 0)
    requestCaret('document-start')
    expect(liveCaretIntentForTests()).toBe('document-start')
  })

  it('disposal clears the hold and removes pointer tracking and invalidation', () => {
    pointer('pointerdown')
    dispose()
    requestCaret('document-start')
    expect(liveCaretIntentForTests()).toBe('document-start')
    pointer('pointerdown')
    expect(liveCaretIntentForTests()).toBe('document-start')
    requestCaret({ node: text, offset: 2 })
    expect(liveCaretIntentForTests()).not.toBeNull()
  })

  it('test reset clears held state', () => {
    pointer('pointerdown')
    resetCaretAuthorityForTests()
    requestCaret('document-start')
    expect(liveCaretIntentForTests()).toBe('document-start')
  })
})

// ---------------------------------------------------------------------------------------
// Task 664 — a deliberate VMDE selection write retires a stale intent; unmarked writes (Vditor undo
// and spin churn) are still overridden. Measured in Chromium: while an intent is live, a foreign
// addRange is rewritten on the next animation frame, for up to MAX_TOTAL_TICKS frames.
describe('Task 664: marked selection writes', () => {
  let text: Text
  beforeEach(() => {
    const editor = mountEditor('<p data-block="0">native selection grows</p>')
    text = editor.firstElementChild!.firstChild as Text
    setCaretPaintabilityProbeForTests(() => true)
  })

  const rangeAt = (start: number, end: number): Range => {
    const range = document.createRange()
    range.setStart(text, start)
    range.setEnd(text, end)
    return range
  }

  // Acceptance 3 control: an unmarked write is Vditor-like churn and must stay overridden.
  it('an unmarked addRange while an intent is live is overwritten on the next frame', () => {
    requestCaret({ node: text, offset: 1 })
    const selection = getSelection()!
    selection.removeAllRanges()
    selection.addRange(rangeAt(4, 9))
    fireFrame()
    expect(selection.isCollapsed).toBe(true)
    expect(selection.anchorOffset).toBe(1)
    expect(liveCaretIntentForTests()).toEqual({ node: text, offset: 1 })
  })

  // Acceptance 2: the stale collapsed intent is retired, so the written range survives the frames.
  it('writeSelection retires a live collapsed intent and the written range survives later frames', () => {
    requestCaret({ node: text, offset: 1 })
    expect(writeSelection(rangeAt(4, 9))).toBe(true)
    expect(liveCaretIntentForTests()).toBeNull()
    fireFrames(5)
    const selection = getSelection()!
    expect(selection.isCollapsed).toBe(false)
    expect([selection.anchorOffset, selection.focusOffset]).toEqual([4, 9])
  })

  // Acceptance 2, directional form: a stale selection intent is retired and a backward selection
  // keeps its direction (anchor after focus).
  it('writeSelection retires a live selection intent and keeps a backward selection direction', () => {
    requestCaret({
      anchor: { node: text, offset: 1 },
      focus: { node: text, offset: 3 },
    })
    expect(
      writeSelection({
        anchorNode: text,
        anchorOffset: 12,
        focusNode: text,
        focusOffset: 2,
      }),
    ).toBe(true)
    expect(liveCaretIntentForTests()).toBeNull()
    fireFrames(5)
    const selection = getSelection()!
    expect([selection.anchorOffset, selection.focusOffset]).toEqual([12, 2])
  })

  it('writeSelection with no live intent just writes the selection', () => {
    expect(liveCaretIntentForTests()).toBeNull()
    expect(writeSelection(rangeAt(2, 5))).toBe(true)
    expect(liveCaretIntentForTests()).toBeNull()
    fireFrames(2)
    expect([getSelection()!.anchorOffset, getSelection()!.focusOffset]).toEqual(
      [2, 5],
    )
  })

  // Acceptance 3: a transparent save-and-restore must not weaken the churn override.
  it('writeSelectionKeepingIntent writes the selection and leaves the live intent armed', () => {
    requestCaret({ node: text, offset: 1 })
    expect(writeSelectionKeepingIntent(rangeAt(4, 9))).toBe(true)
    expect(liveCaretIntentForTests()).toEqual({ node: text, offset: 1 })
    fireFrame()
    expect(getSelection()!.isCollapsed).toBe(true)
    expect(getSelection()!.anchorOffset).toBe(1)
  })

  it('writeSelection with a detached endpoint returns false and still retires the intent', () => {
    requestCaret({ node: text, offset: 1 })
    expect(
      writeSelection({
        anchorNode: text,
        anchorOffset: 999, // past the text length: setBaseAndExtent throws IndexSizeError
        focusNode: text,
        focusOffset: 999,
      }),
    ).toBe(false)
    expect(liveCaretIntentForTests()).toBeNull()
  })

  it('writeSelection during a held primary press writes once and leaves no intent', () => {
    const dispose = installCaretInvalidation()
    try {
      requestCaret({ node: text, offset: 1 })
      const down = new MouseEvent('pointerdown', { button: 0, buttons: 1 })
      Object.defineProperty(down, 'isPrimary', { value: true })
      document.dispatchEvent(down)
      expect(writeSelection(rangeAt(3, 6))).toBe(true)
      expect(liveCaretIntentForTests()).toBeNull()
      fireFrames(3)
      expect([
        getSelection()!.anchorOffset,
        getSelection()!.focusOffset,
      ]).toEqual([3, 6])
    } finally {
      dispose()
    }
  })

  it('installCaretWindowBridge exposes __vmdeWriteSelection', () => {
    installCaretWindowBridge()
    const bridge = (
      window as unknown as { __vmdeWriteSelection?: typeof writeSelection }
    ).__vmdeWriteSelection
    expect(bridge).toBe(writeSelection)
    requestCaret({ node: text, offset: 1 })
    expect(bridge?.(rangeAt(4, 9))).toBe(true)
    expect(liveCaretIntentForTests()).toBeNull()
  })
})

describe('Task 708: restoreUndoSnapshotCaret', () => {
  beforeEach(() => {
    setCaretPaintabilityProbeForTests(() => true)
  })

  it('writes a collapsed element endpoint and arms no intent', () => {
    const editor = mountEditor('<p>one <b>two</b> three</p>')
    const p = editor.firstElementChild as HTMLElement
    expect(restoreUndoSnapshotCaret({ node: p, offset: 2 })).toBe(true)
    expect(getSelection()!.anchorNode).toBe(p)
    expect(getSelection()!.anchorOffset).toBe(2)
    expect(getSelection()!.isCollapsed).toBe(true)
    expect(liveCaretIntentForTests()).toBeNull()
  })

  it('returns false and keeps the selection for a Text node', () => {
    const editor = mountEditor('<p>one two</p>')
    const text = editor.firstElementChild!.firstChild as Text
    const range = document.createRange()
    range.setStart(text, 1)
    range.collapse(true)
    getSelection()!.addRange(range)
    expect(restoreUndoSnapshotCaret({ node: text, offset: 3 })).toBe(false)
    expect(getSelection()!.anchorNode).toBe(text)
    expect(getSelection()!.anchorOffset).toBe(1)
  })

  it('returns false and keeps the selection for a disconnected element', () => {
    const editor = mountEditor('<p>one two</p>')
    const text = editor.firstElementChild!.firstChild as Text
    const range = document.createRange()
    range.setStart(text, 2)
    range.collapse(true)
    getSelection()!.addRange(range)
    const detached = document.createElement('p')
    expect(restoreUndoSnapshotCaret({ node: detached, offset: 0 })).toBe(false)
    expect(getSelection()!.anchorNode).toBe(text)
    expect(getSelection()!.anchorOffset).toBe(2)
  })

  it('returns false and keeps the selection for an element outside the editor', () => {
    const editor = mountEditor('<p>one two</p>')
    const outside = document.createElement('div')
    outside.textContent = 'outside'
    document.body.append(outside)
    const text = editor.firstElementChild!.firstChild as Text
    const range = document.createRange()
    range.setStart(text, 2)
    range.collapse(true)
    getSelection()!.addRange(range)
    expect(restoreUndoSnapshotCaret({ node: outside, offset: 0 })).toBe(false)
    expect(getSelection()!.anchorNode).toBe(text)
  })

  it('clamps an offset past childNodes.length', () => {
    const editor = mountEditor('<p>one <b>two</b></p>')
    const p = editor.firstElementChild as HTMLElement
    expect(restoreUndoSnapshotCaret({ node: p, offset: 99 })).toBe(true)
    expect(getSelection()!.anchorNode).toBe(p)
    expect(getSelection()!.anchorOffset).toBe(p.childNodes.length)
  })

  it('keeps a live intent unchanged', () => {
    const editor = mountEditor('<p>alpha beta</p><p>other</p>')
    requestCaret({ textOffset: 3 })
    const before = liveCaretIntentForTests()
    expect(before).toEqual({ textOffset: 3 })
    expect(restoreUndoSnapshotCaret({ node: editor, offset: 0 })).toBe(true)
    expect(liveCaretIntentForTests()).toBe(before)
  })

  it('installCaretWindowBridge exposes __vmdeRestoreUndoSnapshotCaret', () => {
    installCaretWindowBridge()
    expect(
      (
        window as unknown as {
          __vmdeRestoreUndoSnapshotCaret?: typeof restoreUndoSnapshotCaret
        }
      ).__vmdeRestoreUndoSnapshotCaret,
    ).toBe(restoreUndoSnapshotCaret)
  })
})

// ---------------------------------------------------------------------------------------
// Task 733 / 012-16 B-14 (D-13 design sections 5.2, 11.3 and 12.2): one placement after a DOM write
// costs at most one flush (a layout-dependent call after the write) and one paint check, whatever
// the document size. The write stands for a restored unit; the placement is the Undo or Redo caret.
// jsdom has no layout, so the real paint check (`measureHeight`) would always answer "not paintable"
// and every placement would take the unpainted branch, which reads twice (D-13 design section 13.3).
// The block installs a counting paintability probe instead: it reads the Range's rectangle (a stub
// defined for this block only, which the harness counts as a layout read) and answers from `painted`.
describe('B-14: one flush and one paint check per placement', () => {
  const FACTORS: Factor[] = [1, 4, 16]
  // The probe's tagging of the code block (as 012-11's `probeCodeBlock`).
  const prepare = (root: HTMLElement): void => {
    tagCodeSource(root)
    root
      .querySelector('[data-type="code-block"]')
      ?.classList.add('vditor-ir__node--expand')
  }
  let painted = true
  let paintChecks = 0
  beforeEach(() => {
    painted = true
    paintChecks = 0
    Object.defineProperty(Range.prototype, 'getBoundingClientRect', {
      configurable: true,
      value: () => ({ height: painted ? 16 : 0 }) as DOMRect,
    })
    setCaretPaintabilityProbeForTests((range) => {
      paintChecks++
      return range.getBoundingClientRect().height > 0
    })
  })
  afterEach(() => {
    delete (Range.prototype as { getBoundingClientRect?: unknown })
      .getBoundingClientRect
  })

  /** The fixture root, attached again (this file's beforeEach clears the body) and made current. */
  function fixtureAt(factor: Factor): HTMLElement {
    const { root } = irFixture(tableHeavyMarkdown(factor), prepare)
    if (!root.isConnected) document.body.append(root.parentElement as Element)
    ;(window as unknown as Record<string, unknown>).vditor = {
      vditor: { currentMode: 'ir', ir: { element: root } },
    }
    return root
  }

  /** The first text node of each unit the probe edits: a body cell, a list item, a paragraph, the code. */
  function unitText(
    root: HTMLElement,
    unit: 'cell' | 'item' | 'paragraph' | 'code block',
  ): Text {
    const selector = {
      cell: 'tbody td',
      item: 'li',
      paragraph: ':scope > p',
      'code block': '[data-type="code-block"] .vditor-ir__marker--pre > code',
    }[unit]
    const element = root.querySelector(selector) as HTMLElement
    const walker = document.createTreeWalker(element, NodeFilter.SHOW_TEXT)
    for (let node = walker.nextNode(); node; node = walker.nextNode())
      if ((node as Text).data.trim().length > 1) return node as Text
    throw new Error(`no text in the ${unit}`)
  }

  /**
   * The DOM write of a restore, standing in for the restored unit: an empty text node appended to
   * the unit element (it moves no selection endpoint) and removed after the test.
   */
  const written: Text[] = []
  function restoreWrite(text: Text): void {
    const extra = document.createTextNode('')
    written.push(extra)
    text.parentNode?.appendChild(extra)
  }
  afterEach(() => {
    for (const extra of written.splice(0)) extra.remove()
  })

  function collapseAt(node: Node, offset: number): void {
    const range = document.createRange()
    range.setStart(node, offset)
    range.collapse(true)
    window.getSelection()?.removeAllRanges()
    window.getSelection()?.addRange(range)
  }

  describe.each(FACTORS)('factor %i', (factor) => {
    // Warm and cache the Lute + jsdom fixture outside the 5 s per-test timeout so heavy parallel
    // CI load on factor 16 does not time out the first case.
    beforeAll(() => {
      fixtureAt(factor)
    }, 30_000)

    it.each(['cell', 'item', 'paragraph', 'code block'] as const)(
      'a %s placement after a write: flushes <= 1, layoutReads <= 1',
      (unit) => {
        const root = fixtureAt(factor)
        const text = unitText(root, unit)
        collapseAt(root, 0)
        const { result, counts } = countBudget(root, () => {
          restoreWrite(text)
          return requestCaret({ node: text, offset: 1 })
        })
        const live = window.getSelection()?.getRangeAt(0)
        expect([live?.startContainer, live?.startOffset]).toEqual([text, 1])
        expect(result).toBe(true)
        expect(paintChecks).toBeGreaterThan(0)
        expect(counts.flushes).toBeLessThanOrEqual(1)
        expect(counts.layoutReads).toBeLessThanOrEqual(1)
      },
    )

    it.each(['cell', 'item', 'paragraph', 'code block'] as const)(
      'a %s placement at a painted same target: flushes <= 1, layoutReads <= 1',
      (unit) => {
        const root = fixtureAt(factor)
        const text = unitText(root, unit)
        collapseAt(text, 1)
        const { result, counts } = countBudget(root, () => {
          restoreWrite(text)
          return requestCaret({ node: text, offset: 1 })
        })
        const live = window.getSelection()?.getRangeAt(0)
        expect([live?.startContainer, live?.startOffset]).toEqual([text, 1])
        expect(result).toBe(true)
        expect(paintChecks).toBeGreaterThan(0)
        expect(counts.flushes).toBeLessThanOrEqual(1)
        expect(counts.layoutReads).toBeLessThanOrEqual(1)
      },
    )

    // The selection already sits at the target but does not paint (in a browser: after Vditor split
    // and rejoined the text around its undo marker). The placement recreates the Range and checks the
    // paint again; the second read follows no DOM write, so it is no second flush.
    it.each(['cell', 'item', 'paragraph', 'code block'] as const)(
      'a %s placement at an unpainted same target: layoutReads <= 2, flushes <= 1',
      (unit) => {
        const root = fixtureAt(factor)
        const text = unitText(root, unit)
        collapseAt(text, 1)
        painted = false
        const { result, counts } = countBudget(root, () => {
          restoreWrite(text)
          return requestCaret({ node: text, offset: 1 })
        })
        const live = window.getSelection()?.getRangeAt(0)
        expect([live?.startContainer, live?.startOffset]).toEqual([text, 1])
        expect(result).toBe(true)
        expect(counts.flushes).toBeLessThanOrEqual(1)
        expect(counts.layoutReads).toBeLessThanOrEqual(2)
      },
    )
  })
})

// ---- Task 733 / 013-T4: B-14 caret cases on the WYSIWYG fixture (D-13 design section 5.2; technical task 013) ----
//
// A caret placement into Lute's WYSIWYG DOM (the editor in WYSIWYG) lands in the WYSIWYG root with one
// selection write, at most one layout read and at most one layout flush, in a paragraph, a table cell,
// a list item and a code block.
describe('013 B-14 caret placement on the WYSIWYG fixture', () => {
  function mountWysiwyg(factor: Factor): HTMLElement {
    const holder = document.createElement('div')
    holder.className = 'vditor-wysiwyg'
    const root = document.createElement('pre')
    root.className = 'vditor-reset'
    root.setAttribute('contenteditable', 'true')
    root.innerHTML = wysiwygFixture(tableHeavyMarkdown(factor)).root.innerHTML
    holder.append(root)
    document.body.append(holder)
    ;(window as unknown as Record<string, unknown>).vditor = {
      vditor: { currentMode: 'wysiwyg', wysiwyg: { element: root } },
    }
    return root
  }
  const topIndex = (root: HTMLElement, selector: string): number =>
    Array.prototype.indexOf.call(root.children, root.querySelector(selector))

  describe.each([1, 4, 16] as const)('at factor %i', (factor) => {
    it.each([
      ['paragraph', ':scope > p', 2],
      ['table cell', ':scope > table', 3],
      ['list item', ':scope > ul', 3],
      ['code block', ':scope > [data-type="code-block"]', 5],
    ])(
      'a placement in a %s',
      (_place, selector, offset) => {
        const root = mountWysiwyg(factor)
        setCaretPaintabilityProbeForTests(() => true)
        const block = topIndex(root, selector)
        expect(block).toBeGreaterThanOrEqual(0)
        let placed = false
        const { counts } = countBudget(root, () => {
          placed = requestCaret({ blockPath: [block], offsetInBlock: offset })
        })
        expect(placed, 'placed').toBe(true)
        const selection = window.getSelection() as Selection
        expect(
          root.contains(selection.anchorNode),
          'caret in the WYSIWYG root',
        ).toBe(true)
        expect(
          root.children[block].contains(selection.anchorNode),
          'caret in its block',
        ).toBe(true)
        // D-13 design 13.16 (Q-123): the selection writes of a placement are recorded, not asserted;
        // the bounds stay on the layout reads and the flushes.
        // biome-ignore lint/suspicious/noConsole: counts only, no document text
        console.log(
          `WYSIWYG-CARET ${JSON.stringify({ factor, selectionWrites: counts.selectionWrites })}`,
        )
        expect(counts.layoutReads, 'layout reads').toBeLessThanOrEqual(1)
        expect(counts.flushes, 'flushes').toBeLessThanOrEqual(1)
      },
      60_000,
    )
  })
})

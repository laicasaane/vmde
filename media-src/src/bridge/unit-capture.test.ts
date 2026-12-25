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
import { patchLuteGapRepair } from '../../../src/shared/lute-gap-repair'
import { patchLuteTableCodePipes } from '../../../src/shared/table-code-pipes'
import { tableHeavyMarkdown } from '../../../test/vscode-e2e/table-heavy-markdown'
import { countBudget, wysiwygFixture } from '../testing/budget-harness'
import { createRealLute } from '../testing/real-lute'
import { writeQuietly } from '../util/mutation-impact'
import type { HistoryCapture, RestoredCaret } from '../util/unit-changes'
import { insertWrapHint } from '../util/wrap-hint-mark'
import { createModelSession, type ModelSession } from './model-session'
const renderSpy = vi.hoisted(() => vi.fn())
vi.mock('vditor/src/ts/util/processCode', () => ({
  processCodeRender: renderSpy,
}))
import type { UnitLute } from './unit-lute'

// Task 733 (task 004): the history capture of the model session (`historyPort()`), over a real text
// model, real Lute and a jsdom IR root. `capture()` returns the windows of units whose HTML changed
// since the previous capture, `restore(capture, side)` puts one side back, and the model must see
// the restore as ordinary edits so that the next sync computes the text change. The port does not
// exist before task 004's implementation segment, so these tests fail on `historyPort`.

let lute: UnitLute
beforeAll(() => {
  const real = createRealLute('ir')
  patchLuteTableCodePipes(real.lute)
  patchLuteGapRepair(real.lute)
  lute = real.lute
})

interface Port {
  claimable(): boolean
  ready(): boolean
  capture(): HistoryCapture | undefined
  restore(
    capture: HistoryCapture,
    side: 'before' | 'after',
    caret?: RestoredCaret,
  ): boolean
  replayOnto?(
    root: HTMLElement,
    capture: HistoryCapture,
    side: 'before' | 'after',
  ): boolean
  changeSite?(
    capture: HistoryCapture,
    side: 'before' | 'after',
  ): RestoredCaret['endpoint']
}
type WithPort = ModelSession & { historyPort(): Port }

const live: ModelSession[] = []
/** Animation frames of the current rig; `runFrames` runs them (a model rebuild waits for one). */
const frames: Array<() => void> = []

function open(markdown: string) {
  const root = document.createElement('div')
  root.className = 'vditor-reset vditor-ir'
  document.body.appendChild(root)
  const session = createModelSession({
    win: window,
    getRoot: () => root,
    getLute: () => lute,
    getMode: () => 'ir',
    isPreviewShowing: () => false,
    isStreaming: () => false,
    isComposing: () => false,
    e2e: true,
    countFallbackPublication: () => undefined,
    requestAnimationFrame: (cb) => frames.push(cb),
    cancelAnimationFrame: () => undefined,
    now: () => 0,
    setTimeout: () => 0,
    clearTimeout: () => undefined,
    inViewport: () => false,
  })
  live.push(session)
  frames.length = 0
  root.innerHTML = lute.Md2VditorIRDOM(markdown)
  session.onHostText(markdown, 1)
  session.onEditDomComplete()
  const port = (session as WithPort).historyPort()
  const delta = session.deltaPort()
  let sequence = 0
  return {
    root,
    session,
    port,
    /** Sync the model with the DOM, as a publication does; returns the model text. */
    sync(): string | undefined {
      sequence += 1
      const result = delta.prepareDelta(sequence)
      expect(result.kind).not.toBe('fallback')
      return delta.modelText()
    },
    runFrames() {
      for (const cb of frames.splice(0)) cb()
    },
    /** The state a checkpoint stands for: the DOM and the model text. */
    state() {
      return { html: root.innerHTML, text: delta.modelText() }
    },
  }
}
type Rig = ReturnType<typeof open>

const parseHtml = (html: string): Node[] => {
  const template = document.createElement('template')
  template.innerHTML = html
  return Array.from(template.content.children)
}

/** Types into a block the way the editor does: the pre-touch proof runs before the DOM changes. */
function typeInto(target: HTMLElement, text: string): void {
  target.dispatchEvent(new Event('beforeinput', { bubbles: true }))
  ;(target.firstChild as Text).data = text
}

afterEach(() => {
  for (const session of live.splice(0)) session.dispose()
  document.body.replaceChildren()
  vi.restoreAllMocks()
})

const DOC = 'alpha\n\nbeta\n\n| a | b |\n| - | - |\n| c | d |\n| e | f |\n'

/** Edit, capture, sync; then both restores must return the two checkpoint states exactly. */
function roundTrip(r: Rig, edit: () => void) {
  const first = r.state()
  expect(r.port.capture()).toBeUndefined()
  edit()
  const capture = r.port.capture()
  expect(capture).toBeDefined()
  r.sync()
  const second = r.state()
  expect(second).not.toEqual(first)
  expect(r.port.restore(capture as HistoryCapture, 'before')).toBe(true)
  r.sync()
  expect(r.state()).toEqual(first)
  expect(r.port.restore(capture as HistoryCapture, 'after')).toBe(true)
  r.sync()
  expect(r.state()).toEqual(second)
  return capture as HistoryCapture
}

describe('capture and restore', () => {
  it('a cell edit: restore before then after returns the DOM and the model text', () => {
    const r = open(DOC)
    roundTrip(r, () => typeInto(r.root.querySelectorAll('td')[3], 'fX'))
  })

  it('a paragraph edit', () => {
    const r = open(DOC)
    roundTrip(r, () => typeInto(r.root.querySelectorAll('p')[1], 'beta!'))
  })

  it('an inserted paragraph (Enter)', () => {
    const r = open(DOC)
    roundTrip(r, () => {
      const added = document.createElement('p')
      added.setAttribute('data-block', '0')
      added.textContent = '​'
      r.root.querySelectorAll('p')[0].after(added)
      typeInto(added, 'new')
    })
  })

  it('a removed table row', () => {
    const r = open(DOC)
    roundTrip(r, () => r.root.querySelectorAll('tbody tr')[1].remove())
  })

  it('two separate edits in one interval are two windows of one capture', () => {
    const r = open(DOC)
    roundTrip(r, () => {
      typeInto(r.root.querySelectorAll('p')[0], 'alpha1')
      typeInto(r.root.querySelectorAll('td')[0], 'c1')
    })
  })

  it('captures are consecutive: the next capture holds only the change since the previous one', () => {
    const r = open(DOC)
    typeInto(r.root.querySelectorAll('p')[0], 'one')
    const first = r.port.capture() as HistoryCapture
    r.sync()
    expect(r.port.capture()).toBeUndefined()
    typeInto(r.root.querySelectorAll('p')[1], 'two')
    const second = r.port.capture() as HistoryCapture
    r.sync()
    const afterBoth = r.state()
    // Last in, first out: the second capture goes back first and leaves the first edit in place.
    expect(r.port.restore(second, 'before')).toBe(true)
    r.sync()
    expect(r.root.querySelectorAll('p')[0].textContent).toBe('one')
    expect(r.root.querySelectorAll('p')[1].textContent).toBe('beta')
    expect(r.port.restore(first, 'before')).toBe(true)
    r.sync()
    expect(r.root.querySelectorAll('p')[0].textContent).toBe('alpha')
    expect(r.port.restore(first, 'after')).toBe(true)
    expect(r.port.restore(second, 'after')).toBe(true)
    r.sync()
    expect(r.state()).toEqual(afterBoth)
  })
})

// DR (outline move): Vditor adds an empty paragraph when a click lands below the last block. It has no
// Markdown bytes, so it must not become an entry that the next Undo spends with no text change.
describe('replay on a detached copy', () => {
  it('puts either side back in the copy and leaves the edit root alone', () => {
    const r = open(DOC)
    r.port.capture()
    const before = r.root.innerHTML
    typeInto(r.root.children[1] as HTMLElement, 'beta2')
    const change = r.port.capture() as HistoryCapture
    r.sync()
    const after = r.root.innerHTML
    const copy = document.implementation
      .createHTMLDocument('')
      .createElement('div')
    copy.innerHTML = after
    expect(r.port.replayOnto?.(copy, change, 'before')).toBe(true)
    expect(copy.innerHTML).toBe(before)
    expect(r.port.replayOnto?.(copy, change, 'before')).toBe(false)
    expect(r.port.replayOnto?.(copy, change, 'after')).toBe(true)
    expect(copy.innerHTML).toBe(after)
    expect(r.root.innerHTML).toBe(after)
  })
})

describe('the change site of a sliced restore', () => {
  const BEFORE = 'one\n\ntwo old end\n\nthree\n\nfour old end\n\nfive\n'
  const AFTER = BEFORE.replaceAll('old', 'fresh')
  const replaced = () => {
    const r = open(BEFORE)
    r.port.capture()
    r.root.innerHTML = lute.Md2VditorIRDOM(AFTER)
    return { r, change: r.port.capture() as HistoryCapture }
  }
  const at = (site: { node: Node; offset: number } | undefined) =>
    site && [site.node.textContent, site.offset]

  it('is the start of the first change for Undo and the end of the last for Redo', () => {
    const { r, change } = replaced()
    expect(r.port.restore(change, 'before')).toBe(true)
    expect(at(r.port.changeSite?.(change, 'before'))).toEqual([
      'two old end',
      'two '.length,
    ])
    expect(r.port.restore(change, 'after')).toBe(true)
    expect(at(r.port.changeSite?.(change, 'after'))).toEqual([
      'four fresh end',
      'four fresh'.length,
    ])
  })

  it('is nothing for a capture of an earlier model', () => {
    const { r, change } = replaced()
    r.session.onModeChange('sv')
    expect(r.port.changeSite?.(change, 'before')).toBeUndefined()
  })
})

describe('an empty paragraph added or removed is no change', () => {
  it('captures nothing for an appended empty paragraph, and the earlier edit still restores', () => {
    const r = open(DOC)
    typeInto(r.root.querySelectorAll('p')[0], 'alpha!')
    const edit = r.port.capture() as HistoryCapture
    expect(edit).toBeDefined()
    r.sync()
    // Vditor's click handler on the IR root appends the paragraph (a zero-width space and a caret mark).
    r.root.addEventListener(
      'click',
      () => {
        const empty = document.createElement('p')
        empty.setAttribute('data-block', '0')
        empty.append('\u200b', document.createElement('wbr'))
        r.root.appendChild(empty)
      },
      { once: true },
    )
    r.root.dispatchEvent(new MouseEvent('click', { bubbles: true }))
    expect(r.port.capture()).toBeUndefined()
    expect(r.port.restore(edit, 'before')).toBe(true)
    expect(r.sync()).toBe(DOC)
  })

  // DR3: only the paragraph a click below the last block appends is no change. An Enter or a
  // Backspace that adds or removes an empty paragraph between blocks is an Undo step, as in Vditor.
  it('Enter at the end of a paragraph adds an empty paragraph, and Undo removes it', () => {
    const r = open(DOC)
    const empty = document.createElement('p')
    empty.setAttribute('data-block', '0')
    empty.append(document.createElement('wbr'))
    r.root.querySelectorAll('p')[0].after(empty)
    const enter = r.port.capture() as HistoryCapture
    expect(enter).toBeDefined()
    r.sync()
    expect(r.port.restore(enter, 'before')).toBe(true)
    expect(r.root.querySelectorAll(':scope > p').length).toBe(2)
    expect(r.sync()).toBe(DOC)
  })

  // DR4: an Enter at the end of the last paragraph appends an empty paragraph at the root end; no click
  // made it, so it is an Undo step.
  it('Enter at the end of the last paragraph adds an empty paragraph, and Undo removes it', () => {
    const r = open('alpha\n\nbeta\n')
    const empty = document.createElement('p')
    empty.setAttribute('data-block', '0')
    empty.append(document.createElement('wbr'))
    r.root.appendChild(empty)
    const enter = r.port.capture() as HistoryCapture
    expect(enter).toBeDefined()
    r.sync()
    expect(r.port.restore(enter, 'before')).toBe(true)
    expect(r.root.querySelectorAll(':scope > p').length).toBe(2)
    expect(r.sync()).toBe('alpha\n\nbeta\n')
  })

  it('Backspace removes an empty paragraph, and Undo restores it', () => {
    const r = open('alpha\n\nbeta\n')
    const empty = document.createElement('p')
    empty.setAttribute('data-block', '0')
    r.root.querySelectorAll('p')[0].after(empty)
    // The empty paragraph is part of the state the next change starts from.
    r.port.capture()
    r.sync()
    const before = r.root.querySelectorAll(':scope > p').length
    empty.remove()
    const backspace = r.port.capture() as HistoryCapture
    expect(backspace).toBeDefined()
    r.sync()
    expect(r.port.restore(backspace, 'before')).toBe(true)
    expect(r.root.querySelectorAll(':scope > p').length).toBe(before)
  })

  it('an empty paragraph added together with a real change keeps the change', () => {
    const r = open(DOC)
    const empty = document.createElement('p')
    empty.setAttribute('data-block', '0')
    empty.append(document.createElement('wbr'))
    r.root.querySelectorAll('p')[0].after(empty)
    typeInto(r.root.querySelectorAll('p')[0], 'alpha!')
    expect(r.port.capture()).toBeDefined()
  })
})

// DR4 (front matter commit, then remove): two whole-root rewrites (`setValue`) in a row, each closed by a
// checkpoint, with no sync between them (the first one's exact post is still unanswered). The model's
// units still name the elements from before the first rewrite; the second entry's `before` must be the
// state the first capture left, not the one before it.
describe('two whole-root rewrites with no sync between them', () => {
  it("the second entry's Undo restores the first rewrite's state", () => {
    const r = open('alpha\n\nbeta\n')
    const first = 'alpha one\n\nbeta\n'
    const second = 'alpha two\n\nbeta\n'
    r.root.innerHTML = lute.Md2VditorIRDOM(first)
    const c1 = r.port.capture() as HistoryCapture
    expect(c1).toBeDefined()
    const afterFirst = r.root.innerHTML
    r.root.innerHTML = lute.Md2VditorIRDOM(second)
    const c2 = r.port.capture() as HistoryCapture
    expect(c2).toBeDefined()
    expect(r.port.restore(c2, 'before')).toBe(true)
    expect(r.root.innerHTML).toBe(afterFirst)
    expect(r.sync()).toBe(first)
  })
})

// DR8 (block handle drag across a list): a block move rewrites the whole root, so the old and the live
// elements meet by position, and a list's old element meets a block of another kind. A second capture
// before the model syncs must see the state the first capture left at each position, the list's
// position included, or it records a change that never happened and Undo restores the list there.
describe('a block move across a list with no sync before the next capture', () => {
  const DOC = '# Heading\n\nbody\n\n- parent\n- sibling\n\n> quote\n\nend\n'
  const MOVED = '# Heading\n\n- parent\n- sibling\n\n> quote\n\nbody\n\nend\n'

  it('the next capture makes no entry, and Undo of the move restores the document', () => {
    const r = open(DOC)
    r.root.innerHTML = lute.Md2VditorIRDOM(MOVED)
    const move = r.port.capture() as HistoryCapture
    expect(move).toBeDefined()
    // A second spin of the same text replaces every element again.
    r.root.innerHTML = lute.Md2VditorIRDOM(MOVED)
    expect(r.port.capture()).toBeUndefined()
    expect(r.port.restore(move, 'before')).toBe(true)
    expect(r.sync()).toBe(DOC)
  })
})

// DR11 (table row insert): Enter at the end of a cell runs Vditor's `fixTable`, whose
// `range.insertNode(br)` leaves an empty Text node in the cell (`d`, BR, "", BR). The window's
// `after` HTML parses back without it, so the restore's check of the live cell against `after`
// must not count a Text node that holds nothing.
describe('a cell with an empty text node after Enter', () => {
  it("restore('before') accepts the live cell and restores its text", () => {
    const r = open(DOC)
    const cell = Array.from(r.root.querySelectorAll('td')).find(
      (td) => td.textContent === 'd',
    ) as HTMLElement
    cell.dispatchEvent(new Event('beforeinput', { bubbles: true }))
    cell.append(
      document.createElement('br'),
      document.createTextNode(''),
      document.createElement('br'),
    )
    const enter = r.port.capture() as HistoryCapture
    expect(enter).toBeDefined()
    r.sync()
    expect(r.port.restore(enter, 'before')).toBe(true)
    const restored = Array.from(r.root.querySelectorAll('td')).find(
      (td) => td.textContent === 'd',
    ) as HTMLElement
    expect(restored.querySelector('br')).toBeNull()
    expect(r.sync()).toBe(DOC)
  })
})

// Task 733 / 012-2 (P1 cause 1): the wrap-hint engine puts a `span.vmde-wrap-hint` into an edited
// cell after its capture, which splits one Text node into two. The window's sides are taken without
// hints and parse back to one Text node, so the restore check must project split text the same as
// the unsplit text (the rule of `historySourceProjection`). A refusal here clears the whole history.
describe('a cell split by a wrap hint after its capture', () => {
  const WIDE = 'alpha\n\n| a | b |\n| - | - |\n| c | longword |\n'
  const cellWith = (r: Rig, text: string) =>
    Array.from(r.root.querySelectorAll('td')).find(
      (td) => td.textContent === text,
    ) as HTMLElement

  it("restore('before') accepts the hinted live cell and restores its text", () => {
    const r = open(WIDE)
    const cell = cellWith(r, 'longword')
    typeInto(cell, 'longwordXYZ')
    const edit = r.port.capture() as HistoryCapture
    expect(edit).toBeDefined()
    r.sync()
    insertWrapHint(cell.firstChild as Text, 4)
    expect(cell.childNodes.length).toBe(3)

    expect(r.port.restore(edit, 'before')).toBe(true)
    expect(cellWith(r, 'longword')).toBeDefined()
    expect(r.sync()).toBe(WIDE)
  })

  it("restore('after') accepts a hinted cell restored to its before side", () => {
    const r = open(WIDE)
    const cell = cellWith(r, 'longword')
    typeInto(cell, 'longwordXYZ')
    const edit = r.port.capture() as HistoryCapture
    r.sync()
    expect(r.port.restore(edit, 'before')).toBe(true)
    r.sync()
    const restored = cellWith(r, 'longword')
    insertWrapHint(restored.firstChild as Text, 4)

    expect(r.port.restore(edit, 'after')).toBe(true)
    expect(cellWith(r, 'longwordXYZ')).toBeDefined()
    expect(r.sync()).toBe(WIDE.replace('longword', 'longwordXYZ'))
  })
})

// DR (Details toolbar): a source enclosure (`<details>` HTML blocks around blocks) is one unit whose
// members include the items of a list inside it. Its window must hold root children (the list, not
// its items) on both sides, or the restore refuses and the history is lost.
describe('a multi-member enclosure unit', () => {
  const BODY = 'Toolbar body **exact**.\n\n- toolbar item'
  const CONTENT = `# Toolbar details\n\n<details>\n<summary>Outer</summary>\n\nOuter first.\n\nOuter second.\n\n</details>\n\n${BODY}\n\nTail.\n`
  const DETAILS = CONTENT.replace(
    BODY,
    `<details>\n<summary>Details</summary>\n\n${BODY}\n\n</details>`,
  )

  it('a rebuild of the root that removes the pair restores it, list included', () => {
    const r = open(DETAILS)
    r.session.deltaPort().rebind(DETAILS)
    // Unwrap with `setValue`: every root child is replaced, the members of the pair are detached.
    r.root.innerHTML = lute.Md2VditorIRDOM(CONTENT)
    const unwrap = r.port.capture() as HistoryCapture
    expect(r.sync()).toBe(CONTENT)
    expect(r.port.restore(unwrap, 'before')).toBe(true)
    expect(r.sync()).toBe(DETAILS)
    expect(r.root.querySelector(':scope > li')).toBeNull()
    expect(r.port.restore(unwrap, 'after')).toBe(true)
    expect(r.sync()).toBe(CONTENT)
  })

  // Task 733 / 012-2 (R2): the history key skips only wrap hints and caret markers. A wrap adds
  // HTML blocks around the body; if the key also dropped elements whose source projection is empty,
  // the wrap read as no change and its Redo did nothing.
  it('a rebuild of the root that adds the pair is a change that Undo and Redo restore', () => {
    const r = open(CONTENT)
    r.session.deltaPort().rebind(CONTENT)
    r.root.innerHTML = lute.Md2VditorIRDOM(DETAILS)
    const wrap = r.port.capture() as HistoryCapture
    expect(wrap).toBeDefined()
    expect(r.sync()).toBe(DETAILS)
    expect(r.port.restore(wrap, 'before')).toBe(true)
    expect(r.sync()).toBe(CONTENT)
    expect(r.port.restore(wrap, 'after')).toBe(true)
    expect(r.sync()).toBe(DETAILS)
  })

  it('its window holds root children, and a later view-state change is no change', () => {
    const r = open(DETAILS)
    // The host's answer to the action's exact post rebinds the model: the pair becomes one unit
    // whose members are the opening block, the paragraph, the list item and the closing block.
    r.session.deltaPort().rebind(DETAILS)
    const group = r.session
      .confirmedUnits()
      ?.find((unit) => unit.members.some((m) => m.localName === 'li'))
    expect(group?.members.map((m) => m.localName)).toEqual([
      'div',
      'p',
      'li',
      'div',
    ])
    const body = group?.members[1] as HTMLElement
    body.dispatchEvent(new Event('beforeinput', { bubbles: true }))
    ;(body.lastChild as Text).data = '. More.'
    const edit = r.port.capture() as unknown as {
      steps: Array<{ windows: Array<{ afterCount: number; after: string }> }>
    }
    const window = edit.steps[0].windows[0]
    // The list, not its item, is the third root child of the window.
    expect(window.afterCount).toBe(4)
    const tops = parseHtml(window.after).map((n) => (n as Element).localName)
    expect(tops).toEqual(['div', 'p', 'ul', 'div'])
    // The Details decoration marks the pair while it is edited and adds its toggle button (a
    // rendered child with no source) to the opening block.
    const [opening, , , closing] = group?.members ?? []
    opening.setAttribute('data-vmde-details-editing', '')
    closing.setAttribute('data-vmde-details-editing', '')
    const toggle = document.createElement('button')
    toggle.setAttribute('data-render', '1')
    toggle.setAttribute('contenteditable', 'false')
    opening.append(toggle)
    expect(r.port.capture()).toBeUndefined()
  })
})

// DR (HTML superscript): the inline-HTML presentation wraps an authored `<sup>` body in a semantic
// element while the caret is elsewhere, and unwraps it when the caret enters. That is view state:
// a window captured in one presentation must restore in the other.
describe('the inline-HTML presentation wrapper is no source', () => {
  it('a window captured undecorated restores while its body is decorated', () => {
    const r = open('Action x<sup>2</sup>y.\n\nother\n')
    const p = r.root.querySelector('p') as HTMLElement
    typeInto(p, 'Action z')
    const edit = r.port.capture() as HistoryCapture
    r.sync()
    const markers = p.querySelectorAll('[data-type="html-inline"]')
    expect(markers.length).toBe(2)
    const owned = document.createElement('sup')
    owned.setAttribute('data-vmde-html-superscript', '1')
    owned.setAttribute('data-vmde-html-superscript-owner', 'x:1')
    for (
      let node = markers[0].nextSibling;
      node && node !== markers[1];
      node = markers[0].nextSibling
    )
      owned.append(node)
    markers[0].after(owned)
    expect(r.port.restore(edit, 'before')).toBe(true)
    expect(r.sync()).toBe('Action x<sup>2</sup>y.\n\nother\n')
  })
})

// DR (callout apply): a block re-spin gives a blockquote the callout type and title Lute derives
// from its `[!NOTE] Title` text. A window captured before the re-spin must still restore.
describe('derived callout attributes are no source', () => {
  it('a window captured before the re-spin restores after it', () => {
    const r = open('> [!NOTE] Proof\n> body\n\nother\n')
    const quote = r.root.querySelector('blockquote') as HTMLElement
    const p = quote.querySelector('p') as HTMLElement
    const text = p.lastChild as Text
    p.dispatchEvent(new Event('beforeinput', { bubbles: true }))
    text.data = `${text.data}!`
    const edit = r.port.capture() as HistoryCapture
    r.sync()
    // The derived form, as a re-spin writes it on a blockquote written without it.
    for (const name of ['data-callout', 'data-callout-title', 'class'])
      quote.removeAttribute(name)
    quote.setAttribute('data-callout', 'note')
    quote.setAttribute('data-callout-title', 'Proof')
    quote.classList.add('vditor-ir__node')
    expect(r.port.restore(edit, 'before')).toBe(true)
    expect(r.sync()).toBe('> [!NOTE] Proof\n> body\n\nother\n')
  })

  // Task 733 / 034 (first-action-history `callout-apply`): an Undo whose step has no usable caret puts the
  // caret at the change site, inside the callout source, and callouts.ts flags the blockquote
  // `data-callout-editing`. The flag is view state: the Redo must not read it as a foreign change.
  it('the editing flag a caret inside writes is no source for Undo or Redo', () => {
    const r = open('> [!NOTE]\n> alpha body\n\nother\n')
    const quote = () => r.root.querySelector('blockquote') as HTMLElement
    const p = quote().querySelector('p') as HTMLElement
    p.dispatchEvent(new Event('beforeinput', { bubbles: true }))
    const text = p.firstChild as Text
    text.data = text.data.replace('NOTE', 'WARNING')
    const edit = r.port.capture() as HistoryCapture
    expect(r.sync()).toBe('> [!WARNING]\n> alpha body\n\nother\n')
    quote().setAttribute('data-callout-editing', '')
    expect(r.port.restore(edit, 'before')).toBe(true)
    expect(r.sync()).toBe('> [!NOTE]\n> alpha body\n\nother\n')
    quote().setAttribute('data-callout-editing', '')
    expect(r.port.restore(edit, 'after')).toBe(true)
    expect(r.sync()).toBe('> [!WARNING]\n> alpha body\n\nother\n')
  })
})

// Task 733 / 034 (row 7): a step without a usable caret asks the restore for the change's own caret: Undo
// lands at the start of the restored change and Redo at its end, inside the element the window wrote.
describe('034 the restore supplies the change site when asked', () => {
  it('Undo gives the start of the change and Redo its end; no request, no endpoint', () => {
    const r = open(DOC)
    const beta = r.root.querySelectorAll('p')[1] as HTMLElement
    typeInto(beta, 'bexta')
    const capture = r.port.capture() as HistoryCapture
    r.sync()
    const undo: RestoredCaret = { endpoint: undefined }
    expect(r.port.restore(capture, 'before', undo)).toBe(true)
    r.sync()
    const restored = r.root.querySelectorAll('p')[1] as HTMLElement
    expect(undo.endpoint?.node.isConnected).toBe(true)
    expect(restored.contains(undo.endpoint?.node as Node)).toBe(true)
    expect(undo.endpoint?.offset).toBe(2)
    const redo: RestoredCaret = { endpoint: undefined }
    expect(r.port.restore(capture, 'after', redo)).toBe(true)
    r.sync()
    expect(
      r.root.querySelectorAll('p')[1].contains(redo.endpoint?.node as Node),
    ).toBe(true)
    expect(redo.endpoint?.offset).toBe(3)
    expect(r.port.restore(capture, 'before')).toBe(true)
    expect(r.sync()).toBe(DOC)
  })

  it('a refused restore leaves the endpoint unset', () => {
    const r = open(DOC)
    const beta = r.root.querySelectorAll('p')[1] as HTMLElement
    typeInto(beta, 'bexta')
    const capture = r.port.capture() as HistoryCapture
    r.sync()
    typeInto(r.root.querySelectorAll('p')[1] as HTMLElement, 'foreign')
    const undo: RestoredCaret = { endpoint: undefined }
    expect(r.port.restore(capture, 'before', undo)).toBe(false)
    expect(undo.endpoint).toBeUndefined()
  })
})

// Task 733 / 034 (row 8): Vditor's column alignment sets `align` on the column's cells. A cell window holds
// the cell's inner HTML only, so both sides were equal and the alignment made no step; the next Undo
// then failed its verification on the aligned table (real VS Code `table-operations.spec.ts`, IR). The
// table command's keydown snapshot records the cells' `align`, and a changed one gives a table window.
describe('034 table alignment is one step', () => {
  beforeEach(() => window.getSelection()?.removeAllRanges())
  // A caret left in a removed cell makes the syncs of later cases fall back.
  afterEach(() => window.getSelection()?.removeAllRanges())

  /** The caret in body cell `index`, as the editor has it when a table command runs. */
  function caretInCell(r: Rig, index: number): HTMLElement {
    const cell = r.root.querySelectorAll('td')[index] as HTMLElement
    const range = document.createRange()
    range.setStart(cell.firstChild as Text, 0)
    range.collapse(true)
    window.getSelection()?.addRange(range)
    return cell
  }

  /** The `align` of every cell of column `column`, header first. */
  const aligns = (r: Rig, column: number) =>
    Array.from(r.root.querySelectorAll('tr'), (tr) =>
      tr.children[column]?.getAttribute('align'),
    )

  /** Vditor's align command: an untrusted keydown on the editor (dispatchContainedKeydown), then the writes. */
  function alignRight(r: Rig, cell: HTMLElement, column: number): void {
    cell.dispatchEvent(
      new KeyboardEvent('keydown', {
        key: 'r',
        ctrlKey: true,
        shiftKey: true,
        bubbles: true,
        cancelable: true,
      }),
    )
    for (const tr of r.root.querySelectorAll('tr'))
      tr.children[column]?.setAttribute('align', 'right')
  }

  it('a table command keydown, then align on a column: one step whose Undo removes it and Redo puts it back', () => {
    const r = open(DOC)
    expect(r.sync()).toBe(DOC)
    const cell = caretInCell(r, 0)
    alignRight(r, cell, 0)
    const aligned = r.sync()
    expect(aligned).not.toBe(DOC)
    const capture = r.port.capture() as HistoryCapture
    expect(capture, 'the alignment makes a step').toBeDefined()
    expect(r.port.restore(capture, 'before')).toBe(true)
    expect(aligns(r, 0)).toEqual([null, null, null])
    expect(r.sync()).toBe(DOC)
    expect(r.port.restore(capture, 'after')).toBe(true)
    expect(aligns(r, 0)).toEqual(['right', 'right', 'right'])
    expect(r.sync()).toBe(aligned)
  })

  it('a trusted key in a cell records no attributes', () => {
    const r = open(DOC)
    const cell = caretInCell(r, 0)
    const read = vi.spyOn(Element.prototype, 'getAttribute')
    // jsdom cannot make a trusted keydown; the typing path's `beforeinput` stands for the trusted key.
    cell.dispatchEvent(new Event('beforeinput', { bubbles: true }))
    expect(read.mock.calls.filter(([name]) => name === 'align')).toEqual([])
  })
})

describe('restore refusals', () => {
  it('a foreign change of the window block returns false and writes nothing', () => {
    const r = open(DOC)
    typeInto(r.root.querySelectorAll('p')[1], 'beta!')
    const capture = r.port.capture() as HistoryCapture
    r.sync()
    typeInto(r.root.querySelectorAll('p')[1], 'foreign')
    const html = r.root.innerHTML
    expect(r.port.restore(capture, 'before')).toBe(false)
    expect(r.root.innerHTML).toBe(html)
  })

  it('a removed anchor returns false and writes nothing', () => {
    const r = open(DOC)
    typeInto(r.root.querySelectorAll('td')[3], 'fX')
    const capture = r.port.capture() as HistoryCapture
    r.sync()
    r.root.querySelector('table')?.remove()
    const html = r.root.innerHTML
    expect(r.port.restore(capture, 'before')).toBe(false)
    expect(r.root.innerHTML).toBe(html)
  })

  it('a capture from before a mode change cannot be restored', () => {
    const r = open(DOC)
    typeInto(r.root.querySelectorAll('p')[0], 'alpha!')
    const capture = r.port.capture() as HistoryCapture
    r.sync()
    r.session.onModeChange('wysiwyg')
    r.session.onModeChange('ir')
    const html = r.root.innerHTML
    expect(r.port.restore(capture, 'before')).toBe(false)
    expect(r.root.innerHTML).toBe(html)
  })

  it('an edit the pre-touch could not prove has no restorable before side', () => {
    const r = open(DOC)
    // No beforeinput: the model never saw the block's HTML before this edit.
    ;(r.root.querySelectorAll('p')[0].firstChild as Text).data = 'alpha?'
    const capture = r.port.capture()
    expect(capture).toBeDefined()
    // The model would answer a whole-text fallback for this edit, so there is no sync here.
    const html = r.root.innerHTML
    expect(r.port.restore(capture as HistoryCapture, 'before')).toBe(false)
    expect(r.root.innerHTML).toBe(html)
  })
})

describe('cost rules', () => {
  it('capture with nothing pending allocates no capture and reads no deep clone', () => {
    const r = open(DOC)
    const clone = vi.spyOn(Element.prototype, 'cloneNode')
    expect(r.port.capture()).toBeUndefined()
    expect(r.port.capture()).toBeUndefined()
    expect(clone).not.toHaveBeenCalled()
  })

  it('capture and restore take no deep clone of the root or of a table (rootClone, tableClone 0)', () => {
    const r = open(DOC)
    const clone = vi.spyOn(Element.prototype, 'cloneNode')
    const capture = roundTrip(r, () =>
      typeInto(r.root.querySelectorAll('td')[3], 'fX'),
    )
    expect(capture).toBeDefined()
    const deepOfTableOrRoot = clone.mock.contexts.filter(
      (el, index) =>
        clone.mock.calls[index][0] === true &&
        (el === r.root || (el as Element).localName === 'table'),
    )
    expect(deepOfTableOrRoot).toEqual([])
  })

  it('a restore is an ordinary edit: the next sync reports the text change', () => {
    const r = open(DOC)
    typeInto(r.root.querySelectorAll('p')[0], 'alpha!')
    const capture = r.port.capture() as HistoryCapture
    r.sync()
    expect(r.port.restore(capture, 'before')).toBe(true)
    const result = r.session.deltaPort().prepareDelta(9)
    expect(result.kind).toBe('changes')
    expect(r.session.deltaPort().modelText()).toBe(DOC)
  })
})

describe('SR-2: restore HTML comes only from the live DOM and runs no markup', () => {
  const HOSTILE = [
    'safe',
    '<script>globalThis.__sr2()</script>',
    '<img src="x" onerror="globalThis.__sr2()">',
    '[js](javascript:globalThis.__sr2())',
    '[data](data:text/html,<script>globalThis.__sr2()</script>)',
    '<svg onload="globalThis.__sr2()"><script>globalThis.__sr2()</script></svg>',
  ].join('\n\n')
  const count = (root: ParentNode) => ({
    scripts: root.querySelectorAll('script').length,
    handlers: Array.from(root.querySelectorAll('*')).filter((el) =>
      el.getAttributeNames().some((name) => name.startsWith('on')),
    ).length,
    scriptLinks: Array.from(root.querySelectorAll('a')).filter((a) =>
      /^(javascript|data):/iu.test(a.getAttribute('href') ?? ''),
    ).length,
  })

  it('edit, capture and restore keep the DOM equal to the full render and call no handler', () => {
    const spy = vi.fn()
    ;(globalThis as Record<string, unknown>).__sr2 = spy
    const r = open(HOSTILE)
    const full = document.createElement('div')
    full.innerHTML = lute.Md2VditorIRDOM(HOSTILE)
    const expected = count(full)
    typeInto(r.root.querySelectorAll('p')[0], 'safe!')
    const capture = r.port.capture() as HistoryCapture
    r.sync()
    expect(r.port.restore(capture, 'before')).toBe(true)
    expect(r.port.restore(capture, 'after')).toBe(true)
    expect(r.port.restore(capture, 'before')).toBe(true)
    expect(count(r.root)).toEqual(expected)
    expect(spy).not.toHaveBeenCalled()
    delete (globalThis as Record<string, unknown>).__sr2
  })
})

// Review repair (F2): in ordinary use a publication syncs the model between the edit and the
// checkpoint, and a sync replaces the table rows and rebinds list items in place. The "before" side
// must still describe the state before the edit.
describe('capture after a sync (structure edits)', () => {
  const LIST_DOC =
    'alpha\n\nbeta\n\n| a | b |\n| - | - |\n| c | d |\n| e | f |\n\n- one\n- two\n- three\n'

  /** Edit, sync, capture; both restores must return the two checkpoint states exactly. */
  function syncedRoundTrip(r: Rig, edit: () => void) {
    const first = r.state()
    edit()
    r.sync()
    const capture = r.port.capture() as HistoryCapture
    expect(capture).toBeDefined()
    const second = r.state()
    expect(second).not.toEqual(first)
    expect(r.port.restore(capture, 'before')).toBe(true)
    r.sync()
    expect(r.state()).toEqual(first)
    expect(r.port.restore(capture, 'after')).toBe(true)
    r.sync()
    expect(r.state()).toEqual(second)
  }
  const touch = (el: Element) =>
    el.dispatchEvent(new Event('beforeinput', { bubbles: true }))

  it('a table row added', () => {
    const r = open(LIST_DOC)
    syncedRoundTrip(r, () => {
      const rows = r.root.querySelectorAll('tbody tr')
      touch(rows[0])
      const added = rows[1].cloneNode(true) as HTMLElement
      for (const cell of Array.from(added.children)) cell.textContent = 'new'
      rows[1].after(added)
    })
  })

  it('a table row removed', () => {
    const r = open(LIST_DOC)
    syncedRoundTrip(r, () => r.root.querySelectorAll('tbody tr')[0].remove())
  })

  it('Enter in a list item', () => {
    const r = open(LIST_DOC)
    syncedRoundTrip(r, () => {
      const items = r.root.querySelectorAll('li')
      touch(items[1])
      const added = items[1].cloneNode(false) as HTMLElement
      added.textContent = 'inserted'
      items[1].after(added)
    })
  })

  it('Backspace that merges two list items', () => {
    const r = open(LIST_DOC)
    syncedRoundTrip(r, () => {
      const items = r.root.querySelectorAll('li')
      touch(items[0])
      touch(items[1])
      items[0].textContent = `${items[0].textContent}${items[1].textContent}`
      items[1].remove()
    })
  })

  it('removal of the first list item', () => {
    const r = open(LIST_DOC)
    syncedRoundTrip(r, () => r.root.querySelectorAll('li')[0].remove())
  })

  it('Enter in a paragraph', () => {
    const r = open(LIST_DOC)
    syncedRoundTrip(r, () => {
      const first = r.root.querySelectorAll(':scope > p')[0]
      touch(first)
      const added = document.createElement('p')
      added.setAttribute('data-block', '0')
      added.textContent = 'new'
      first.after(added)
    })
  })
})

describe('restore post-render (F3)', () => {
  const ECHARTS = 'alpha\n\n```echarts\n{"series":[]}\n```\n\nomega\n'
  const MERMAID = 'alpha\n\n```mermaid\ngraph TD\nA-->B\n```\n\nomega\n'

  /** Replaces the block at `index` by a changed copy, the way a spin replaces an element. */
  function replaceBlock(
    r: Rig,
    index: number,
    mark: (clone: HTMLElement) => void,
  ) {
    const block = r.root.children[index] as HTMLElement
    const clone = block.cloneNode(true) as HTMLElement
    mark(clone)
    block.replaceWith(clone)
  }

  it('a rendered ECharts block is restored as pending: no dead instance, source copied back', () => {
    const r = open(ECHARTS)
    const block = r.root.children[1] as HTMLElement
    const preview = block.querySelector('.vditor-ir__preview') as HTMLElement
    preview.setAttribute('data-render', '1')
    const chart = document.createElement('div')
    chart.className = 'language-echarts'
    chart.setAttribute('_echarts_instance_', 'ec_1')
    chart.setAttribute('data-processed', 'true')
    chart.innerHTML = '<canvas></canvas>'
    preview.replaceChildren(chart)
    r.port.capture()
    replaceBlock(r, 1, (clone) => {
      const code = clone.querySelector('code') as HTMLElement
      code.textContent = '{"series":[1]}'
    })
    const capture = r.port.capture() as HistoryCapture
    expect(capture).toBeDefined()
    expect(r.port.restore(capture, 'before')).toBe(true)
    const restored = r.root.querySelector('.vditor-ir__preview') as HTMLElement
    expect(restored.getAttribute('data-render')).toBe('2')
    const target = restored.firstElementChild as HTMLElement
    expect(target.hasAttribute('_echarts_instance_')).toBe(false)
    expect(target.hasAttribute('data-processed')).toBe(false)
    expect(target.innerHTML).not.toContain('canvas')
  })

  it('a pending diagram is restored with its reserve attributes removed and queued to render', () => {
    const r = open(MERMAID)
    const block = r.root.children[1] as HTMLElement
    const preview = block.querySelector('.vditor-ir__preview') as HTMLElement
    preview.setAttribute('data-render', '1')
    const target = document.createElement('div')
    target.className = 'language-mermaid'
    target.setAttribute('data-processed', 'true')
    target.setAttribute('data-vmde-cache-reserve', 'x')
    target.textContent = 'stale'
    preview.replaceChildren(target)
    r.port.capture()
    replaceBlock(r, 1, (clone) => {
      ;(clone.querySelector('code') as HTMLElement).textContent =
        'graph TD\nA-->C'
    })
    const capture = r.port.capture() as HistoryCapture
    expect(capture).toBeDefined()
    expect(r.port.restore(capture, 'before')).toBe(true)
    const restored = r.root.querySelector('.vditor-ir__preview') as HTMLElement
    expect(restored.getAttribute('data-render')).toBe('2')
    const diagram = restored.firstElementChild as HTMLElement
    expect(diagram.hasAttribute('data-processed')).toBe(false)
    expect(diagram.hasAttribute('data-vmde-cache-reserve')).toBe(false)
    expect(diagram.textContent).toBe('graph TD\nA-->B\n')
  })
})

describe('a multi-step restore (F4)', () => {
  it('puts back the written steps when a later step no longer matches', () => {
    const r = open(DOC)
    // Step 1: an edit that the model keeps across a rebuild over the same DOM.
    typeInto(r.root.querySelectorAll('p')[0], 'alpha1')
    r.sync()
    r.session.onHostWriteOutcome({
      status: 'applied',
      epoch: 2,
      content: r.session.deltaPort().modelText(),
    })
    r.runFrames()
    // Step 2: an edit in the rebuilt model.
    typeInto(r.root.querySelectorAll('p')[1], 'beta1')
    const capture = r.port.capture() as HistoryCapture
    expect(capture).toBeDefined()
    // A foreign change inside the window of the first step, which a 'before' restore reaches last.
    ;(r.root.querySelectorAll('p')[0].firstChild as Text).data = 'foreign'
    const html = r.root.innerHTML
    expect(r.port.restore(capture, 'before')).toBe(false)
    expect(r.root.innerHTML).toBe(html)
  })
})

describe('claimable (F1)', () => {
  // DR (IR re-entry, deferred edit view): a model that is off for any reason observes nothing, so
  // edits recorded then were lost to Undo. Only a rebuild over the same DOM keeps the unit engine.
  it('is true while live and during a rebuild over the same DOM, false while the model is off', () => {
    const r = open(DOC)
    expect(r.port.claimable()).toBe(true)
    // A host text rebuilds the model on the next frame: what is pending is held meanwhile.
    r.session.onHostText(DOC, 2)
    expect(r.session.isLive()).toBe(false)
    expect(r.port.claimable()).toBe(true)
    r.runFrames()
    expect(r.session.isLive()).toBe(true)
    r.session.turnOff('not-mounted')
    expect(r.port.claimable()).toBe(false)
    r.session.turnOff('mode')
    expect(r.port.claimable()).toBe(false)
    for (const reason of [
      'scan-declined',
      'pairing-failed',
      'unit-without-kind',
      'sync-error',
    ] as const) {
      r.session.turnOff(reason)
      expect(r.port.claimable(), reason).toBe(false)
    }
  })

  it('a document the model declines (a reference definition) is not claimable', () => {
    // Task 733 / 017: a multi-paragraph footnote is a construct the model still declines.
    const r = open('See [^1].\n\n[^1]: First.\n\n    Second.\n')
    expect(r.session.isLive()).toBe(false)
    expect(r.port.claimable()).toBe(false)
  })
})

// Q-56: Lute serializes a task item as `- [ ]  one` (two spaces), so a restore that leaves the bytes to
// the canon would change the original `- [ ] one`. The capture hands the model the bytes it had.
describe('Undo restores the original bytes of a non-canonical unit', () => {
  const TASK = 'alpha\n\n- [ ] one\n- [ ] two\n\nomega\n'

  it('a task item toggled and restored keeps `- [ ] one`', () => {
    const r = open(TASK)
    expect(r.state().text).toBe(TASK)
    const first = r.state()
    const item = r.root.querySelectorAll('li')[0]
    item.dispatchEvent(new Event('beforeinput', { bubbles: true }))
    ;(item.querySelector('input') as HTMLInputElement).setAttribute(
      'checked',
      '',
    )
    r.sync()
    const second = r.state()
    expect(second.text).not.toBe(TASK)
    const capture = r.port.capture() as HistoryCapture
    expect(capture).toBeDefined()
    expect(r.port.restore(capture, 'before')).toBe(true)
    r.sync()
    expect(r.state()).toEqual(first)
  })

  it('a table cell restored in place keeps the bytes it had', () => {
    const r = open('| a | b |\n| - | - |\n| `x\\|y` | d |\n')
    const first = r.state()
    const cell = r.root.querySelectorAll('td')[0]
    cell.dispatchEvent(new Event('beforeinput', { bubbles: true }))
    cell.textContent = 'changed'
    r.sync()
    const capture = r.port.capture() as HistoryCapture
    expect(r.port.restore(capture, 'before')).toBe(true)
    r.sync()
    expect(r.state()).toEqual(first)
  })
})

// Re-review N1: the render step must run on the live element, not on the one a re-spin replaced.
describe('restore render of a top-level ECharts block (N1)', () => {
  const ECHARTS = 'alpha\n\n```echarts\n{"series":[]}\n```\n\nomega\n'

  it('processCodeRender gets a connected, fresh preview after the block is re-spun', () => {
    const r = open(ECHARTS)
    const seen: Array<{ connected: boolean; render: string | null }> = []
    renderSpy.mockImplementation((preview: HTMLElement) => {
      seen.push({
        connected: preview.isConnected,
        render: preview.getAttribute('data-render'),
      })
    })
    ;(window as unknown as { vditor: unknown }).vditor = {
      vditor: { lute: { SpinVditorIRDOM: (html: string) => html } },
    }
    const block = r.root.children[1] as HTMLElement
    const preview = block.querySelector('.vditor-ir__preview') as HTMLElement
    preview.setAttribute('data-render', '1')
    r.port.capture()
    const clone = block.cloneNode(true) as HTMLElement
    ;(clone.querySelector('code') as HTMLElement).textContent = '{"series":[1]}'
    block.replaceWith(clone)
    const capture = r.port.capture() as HistoryCapture
    expect(r.port.restore(capture, 'before')).toBe(true)
    expect(seen).toEqual([{ connected: true, render: '2' }])
    delete (window as unknown as { vditor?: unknown }).vditor
    renderSpy.mockReset()
  })
})

// Re-review N3: a clean, never-proven unit that is edited later in the interval keeps its earlier HTML.
describe('a later edit inside a structure interval (N3)', () => {
  it('a list Enter and then an edit of another, unproven item restore to the first state', () => {
    const r = open('alpha\n\n- one\n- two\n- three\n')
    const first = r.state()
    const items = r.root.querySelectorAll('li')
    items[0].dispatchEvent(new Event('beforeinput', { bubbles: true }))
    const added = items[0].cloneNode(false) as HTMLElement
    added.textContent = 'inserted'
    items[0].after(added)
    // The second edit comes before any proof ran for item three.
    ;(items[2].firstChild as Text).data = 'three!'
    const capture = r.port.capture() as HistoryCapture
    expect(capture).toBeDefined()
    const html = r.root.innerHTML
    // Either the whole state is restored, or the restore is refused with the DOM untouched.
    const restored = r.port.restore(capture, 'before')
    if (restored) {
      r.sync()
      expect(r.state()).toEqual(first)
    } else {
      expect(r.root.innerHTML).toBe(html)
    }
  })
})

// Re-review N2: a cell form stays with its unit and does not enter the index of top-level bytes.
describe('a cell form does not become the bytes of a new block (N2)', () => {
  it('a paragraph with the canon of a restored cell is written in its canon', () => {
    const r = open('| a | b |\n| - | - |\n| `x\\|y` | d |\n\nomega\n')
    const cell = r.root.querySelectorAll('td')[0]
    cell.dispatchEvent(new Event('beforeinput', { bubbles: true }))
    cell.textContent = 'changed'
    r.sync()
    const capture = r.port.capture() as HistoryCapture
    expect(r.port.restore(capture, 'before')).toBe(true)
    r.sync()
    const holder = document.createElement('div')
    holder.innerHTML = lute.Md2VditorIRDOM('`x|y`\n')
    const paragraph = holder.firstElementChild as HTMLElement
    r.root.lastElementChild?.before(paragraph)
    r.sync()
    expect(r.state().text).toContain('\n`x|y`\n')
    expect(r.state().text).not.toContain('\n`x\\|y`\n')
  })
})

// A block spin replaces the whole table on every key, after the browser typed into the old cell.
describe('a cell typed into before its table is replaced (block spin)', () => {
  it('Undo returns the state before the first key', () => {
    const r = open(DOC)
    const first = r.state()
    const cell = r.root.querySelectorAll('td')[3]
    const range = document.createRange()
    range.setStart(cell.firstChild as Text, 1)
    range.collapse(true)
    window.getSelection()?.removeAllRanges()
    window.getSelection()?.addRange(range)
    cell.dispatchEvent(new Event('beforeinput', { bubbles: true }))
    ;(cell.firstChild as Text).data = 'fx'
    const table = r.root.querySelector('table') as HTMLElement
    table.replaceWith(table.cloneNode(true))
    ;(r.root.querySelectorAll('td')[3].firstChild as Text).data = 'fxy'
    const second = r.state()
    const capture = r.port.capture() as HistoryCapture
    expect(capture).toBeDefined()
    // The DOM is the observable here: the model may answer a whole-text fallback after such a restore.
    expect(r.port.restore(capture, 'before')).toBe(true)
    expect(r.state().html).toBe(first.html)
    expect(r.port.restore(capture, 'after')).toBe(true)
    expect(r.state().html).toBe(second.html)
  })
})

// Lute numbers an ordered list 1, 2, 3 (and spaces it by its looseness): a restored list must give the
// bytes the document had (`1.` on every item), also when it is restored as part of a larger window.
describe('Undo of a replaced ordered list keeps its original bytes', () => {
  const LIST = 'alpha\n\n1. one\n1. two\n1. three\n\nomega\n'

  it('restore before returns `1.` on every item, and restore after the bytes of the edit', () => {
    const r = open(LIST)
    const first = r.state()
    expect(first.text).toBe(LIST)
    const list = r.root.querySelector('ol') as HTMLElement
    list.children[1].dispatchEvent(new Event('beforeinput', { bubbles: true }))
    const clone = list.cloneNode(true) as HTMLElement
    clone.children[1].textContent = 'two!'
    list.replaceWith(clone)
    r.sync()
    const second = r.state()
    const capture = r.port.capture() as HistoryCapture
    expect(capture).toBeDefined()
    expect(r.port.restore(capture, 'before')).toBe(true)
    r.sync()
    expect(r.state().text).toBe(first.text)
    expect(r.port.restore(capture, 'after')).toBe(true)
    r.sync()
    expect(r.state().text).toBe(second.text)
  })
})

// An exact action rebuilds the whole root: only the blocks whose source changed are one window, and
// the rest keep the bytes the document had (a table that Lute would space differently, for one).
describe('a rebuilt root restores only the changed blocks', () => {
  const MIXED =
    '| a | b |\n| - | - |\n| c|d |\n\nalpha\n\n1. one\n1. two\n\nomega\n'

  it('the window covers the changed paragraph, and Undo keeps the table and list bytes', () => {
    const r = open(MIXED)
    const first = r.state()
    expect(first.text).toBe(MIXED)
    r.root.innerHTML = r.root.innerHTML.replace('alpha', 'alpha!')
    // The observer reports the rebuild before the host's answer arrives.
    expect(r.port.pending()).toBe(true)
    // An exact action posts its text and the model takes the host's bytes (no sync of the new DOM).
    r.session.deltaPort().rebind(MIXED.replace('alpha', 'alpha!'))
    const second = r.state()
    // The caret is in the paragraph: the pre-touch proof of the next key proves its unit.
    const paragraph = Array.from(r.root.querySelectorAll('p')).find(
      (p) => p.textContent === 'alpha!',
    ) as HTMLElement
    const range = document.createRange()
    range.setStart(paragraph.firstChild as Text, 1)
    range.collapse(true)
    window.getSelection()?.removeAllRanges()
    window.getSelection()?.addRange(range)
    paragraph.dispatchEvent(new Event('beforeinput', { bubbles: true }))
    const capture = r.port.capture() as HistoryCapture
    expect(capture).toBeDefined()
    const steps = (
      capture as unknown as { steps: Array<{ windows: unknown[] }> }
    ).steps
    expect(steps[0].windows).toHaveLength(1)
    expect(r.port.restore(capture, 'before')).toBe(true)
    r.sync()
    expect(r.state().text).toBe(first.text)
    expect(r.port.restore(capture, 'after')).toBe(true)
    r.sync()
    expect(r.state().text).toBe(second.text)
  })
})

// A table action (a column move) rebuilds the root through `setValue`: Undo and Redo of the table must
// give back the bytes it had, not Lute's canon (padding and short delimiters stay as authored).
describe('Undo and Redo of a table action keep the table bytes', () => {
  const TABLE =
    'before\n\n|  Left  | Right   |\n| :--- | ---: |\n| *one* | `two` |\n\nafter\n'
  const MOVED = TABLE.replace(
    '|  Left  | Right   |\n| :--- | ---: |\n| *one* | `two` |',
    '| Right   |  Left  |\n| ---: | :--- |\n| `two` | *one* |',
  )

  it('restore before gives the original table bytes, restore after the moved ones', () => {
    const r = open(TABLE)
    expect(r.state().text).toBe(TABLE)
    // The action writes the moved document as the exact text and rebuilds the root from it.
    r.root.innerHTML = lute.Md2VditorIRDOM(MOVED)
    expect(r.port.pending()).toBe(true)
    r.session.deltaPort().rebind(MOVED)
    const capture = r.port.capture() as HistoryCapture
    expect(capture).toBeDefined()
    const table = r.root.querySelector('table') as HTMLElement
    const cell = table.querySelector('td') as HTMLElement
    const range = document.createRange()
    range.setStart(cell.firstChild as Node, 0)
    range.collapse(true)
    window.getSelection()?.removeAllRanges()
    window.getSelection()?.addRange(range)
    // Proof of the table's cells before the Undo, as the idle proofs give it in the editor.
    cell.dispatchEvent(new Event('beforeinput', { bubbles: true }))
    expect(r.port.restore(capture, 'before')).toBe(true)
    r.session.deltaPort().prepareDelta(40)
    expect(r.session.deltaPort().modelText()).toBe(TABLE)
    expect(r.port.restore(capture, 'after')).toBe(true)
    r.session.deltaPort().prepareDelta(41)
    expect(r.session.deltaPort().modelText()).toBe(MOVED)
  })
})

// A view-only attribute written after the capture (the webview context menu of a code block) is no
// change of source: the restore verifies the window and proceeds.
describe('a view-only attribute added after the capture', () => {
  it('data-vscode-context does not refuse the restore', () => {
    const r = open('alpha\n\n```ts\nconst x = 1\n```\n\nomega\n')
    const first = r.state()
    const [a] = Array.from(r.root.querySelectorAll(':scope > p'))
    const code = r.root.querySelector('[data-type="code-block"]') as HTMLElement
    code.after(a)
    const capture = r.port.capture() as HistoryCapture
    expect(capture).toBeDefined()
    for (const block of Array.from(
      r.root.querySelectorAll('[data-type="code-block"]'),
    )) {
      block.setAttribute('data-vscode-context', '{"webviewSection":"code"}')
    }
    expect(r.port.restore(capture, 'before')).toBe(true)
    expect(r.root.querySelectorAll(':scope > p')[0].textContent).toBe('alpha')
    expect(first.html).toContain('alpha')
  })
})

// The outline writes an `id` on each heading. After a whole-text rebind no unit is proven, so a
// change seen there would be an entry with no `before` side, which Undo can only refuse.
describe('an id written on a heading is no change', () => {
  it('makes no entry after a whole-text rebind', () => {
    const r = open('# Title\n\nalpha\n')
    r.session.deltaPort().rebind('# Title\n\nalpha\n')
    ;(r.root.querySelector('h1') as HTMLElement).id = 'vditorAnchor-0'
    expect(r.port.pending()).toBe(false)
    expect(r.port.capture()).toBeUndefined()
  })
})

// A host write this webview asked for (a Preview checkbox toggle) rewrites the root with the host's
// text, and the checkpoint after it captures that rewrite. The host text that follows describes the
// same DOM, so the capture stays valid and its Undo is one exact unit step.
describe('the answer to a requested host write keeps the matching capture', () => {
  const TASKS = 'alpha\n\n- [ ] one\n- [ ] two\n\nomega\n'
  const TOGGLED = TASKS.replace('- [ ] one', '- [x] one')

  it('Undo restores the bytes of the toggled block', () => {
    const r = open(TASKS)
    r.session.onHostWriteRequested()
    expect(r.port.capture()).toBeUndefined()
    // `setValue` with the host's text, then the checkpoint.
    r.root.innerHTML = lute.Md2VditorIRDOM(TOGGLED)
    const capture = r.port.capture() as HistoryCapture
    expect(capture).toBeDefined()
    r.session.onHostText(TOGGLED, 2)
    r.runFrames()
    expect(r.session.deltaPort().modelText()).toBe(TOGGLED)
    expect(r.port.restore(capture, 'before')).toBe(true)
    expect(r.sync()).toBe(TASKS)
    expect(r.port.restore(capture, 'after')).toBe(true)
    expect(r.sync()).toBe(TOGGLED)
  })

  it('an update with changes no checkpoint took still drops every capture', () => {
    const r = open(TASKS)
    typeInto(r.root.querySelector('p') as HTMLElement, 'alpha!')
    const capture = r.port.capture() as HistoryCapture
    expect(capture).toBeDefined()
    r.session.onHostWriteRequested()
    // An outside update lands in place of the answer: its rebuild is pending, not captured.
    r.root.innerHTML = lute.Md2VditorIRDOM(TOGGLED)
    r.session.onHostText(TOGGLED, 2)
    r.runFrames()
    expect(r.port.restore(capture, 'before')).toBe(false)
  })
})

// ---- Task 733 / 012-11: a list item Undo serializes the changed item, not the whole list ----
//
// The probe's list: `- list item N`, typing at the end of item 3, then Undo. The whole-list form is
// the one the `luteList` counter counts (`testing/edit-counters.ts`): a Lute input that starts with
// the list's opening tag and holds 3 or more items.
describe('a list item Undo makes no whole-list Lute call (012-11)', () => {
  const items = Array.from({ length: 40 }, (_, k) => `- list item ${k + 1}`)
  const LIST = `Intro paragraph.\n\n${items.join('\n')}\n\nAfter paragraph.\n`
  // An earlier test can leave the selection in a removed table cell; these edits start without one.
  beforeEach(() => window.getSelection()?.removeAllRanges())

  /**
   * Spies on `VditorIRDOM2Md` before `open` (the model binds its Lute at build); the returned function runs
   * `run` and counts the whole-list inputs among the calls it made (3 or more items in a list shell).
   */
  function spyWholeList(): (run: () => void) => number {
    const spy = vi.spyOn(lute, 'VditorIRDOM2Md')
    return (run) => {
      spy.mockClear()
      run()
      return spy.mock.calls.filter(([html]) => {
        const input = String(html)
        return (
          (input.startsWith('<ul') || input.startsWith('<ol')) &&
          (input.match(/<li/gu)?.length ?? 0) >= 3
        )
      }).length
    }
  }

  /** Types at the end of item `index` as the item's unit spin leaves it: a new `li` in its place. */
  function typeIntoItemSpun(r: Rig, index: number, letters: string): void {
    const item = r.root.querySelectorAll('li')[index] as HTMLElement
    item.dispatchEvent(new Event('beforeinput', { bubbles: true }))
    const spun = item.cloneNode(true) as HTMLElement
    const text = document
      .createTreeWalker(spun, NodeFilter.SHOW_TEXT)
      .nextNode() as Text
    text.data = `${text.data}${letters}`
    item.replaceWith(spun)
  }

  /** Types at the end of item `index` as Vditor's block spin leaves it: the whole list re-rendered. */
  function typeIntoListSpun(r: Rig, index: number, letters: string): void {
    const list = r.root.querySelector(':scope > ul') as HTMLElement
    // The idle proof has proven every item by the time the probe types (a pre-touch per item here).
    for (const li of Array.from(list.children))
      li.dispatchEvent(new Event('beforeinput', { bubbles: true }))
    const source = items
      .map((line, k) => (k === index ? `${line}${letters}` : line))
      .join('\n')
    const holder = document.createElement('div')
    holder.innerHTML = lute.Md2VditorIRDOM(source)
    list.replaceWith(holder.firstElementChild as HTMLElement)
  }

  /** Enter in item `index` at `at` as the browser and the 011 spin leave it: the item split in two. */
  function enterInItem(r: Rig, index: number, at: number): void {
    const item = r.root.querySelectorAll('li')[index] as HTMLElement
    item.dispatchEvent(new Event('beforeinput', { bubbles: true }))
    const text = document
      .createTreeWalker(item, NodeFilter.SHOW_TEXT)
      .nextNode() as Text
    const added = item.cloneNode(false) as HTMLElement
    added.textContent = text.data.slice(at)
    text.data = text.data.slice(0, at)
    item.after(added)
  }

  const typed = LIST.replace('- list item 3\n', '- list item 3ab\n')
  it.each<[string, (r: Rig) => void, string]>([
    [
      'typed in place',
      (r) =>
        typeInto(
          r.root.querySelectorAll('li')[2] as HTMLElement,
          'list item 3ab',
        ),
      typed,
    ],
    ['typed through an item spin', (r) => typeIntoItemSpun(r, 2, 'ab'), typed],
    [
      'typed through a block spin of the list',
      (r) => typeIntoListSpun(r, 2, 'ab'),
      typed,
    ],
    [
      'Enter at the end of the item',
      (r) => enterInItem(r, 2, 'list item 3'.length),
      LIST.replace('- list item 3\n', '- list item 3\n-\n'),
    ],
    [
      'Enter inside the item (a split)',
      (r) => enterInItem(r, 2, 'list item'.length),
      LIST.replace('- list item 3\n', '- list item\n-  3\n'),
    ],
  ])(
    '%s: Undo and Redo restore without a whole-list call',
    (_name, edit, after) => {
      const countWholeList = spyWholeList()
      const r = open(LIST)
      const first = r.state()
      expect(first.text).toBe(LIST)
      edit(r)
      r.sync()
      const second = r.state()
      expect(second.text).toBe(after)
      const capture = r.port.capture() as HistoryCapture
      expect(capture).toBeDefined()
      const undo = countWholeList(() => {
        expect(r.port.restore(capture, 'before')).toBe(true)
        r.sync()
      })
      expect(r.state()).toEqual(first)
      expect(undo, 'Undo').toBe(0)
      const redo = countWholeList(() => {
        expect(r.port.restore(capture, 'after')).toBe(true)
        r.sync()
      })
      expect(r.state()).toEqual(second)
      expect(redo, 'Redo').toBe(0)
    },
  )
})

// ---- Task 733 / 013-T1: B-17 on the WYSIWYG fixture (D-13 design section 5.2; technical task 013) ----
//
// A WYSIWYG session (`wysiwygUnits: true`, the WYSIWYG root and Lute) captures a list item edit and
// restores it by units: Undo and Redo give back both checkpoint states with no whole-list Lute call.
describe('013 B-17 WYSIWYG list item Undo and Redo', () => {
  let wysiwyg: UnitLute & Record<string, (value: string) => string>
  beforeAll(() => {
    const real = createRealLute('wysiwyg')
    patchLuteTableCodePipes(real.lute)
    patchLuteGapRepair(real.lute)
    wysiwyg = real.lute
  })
  beforeEach(() => window.getSelection()?.removeAllRanges())

  function openWysiwyg(markdown: string) {
    const root = document.createElement('div')
    root.className = 'vditor-reset vditor-wysiwyg'
    document.body.appendChild(root)
    const session = createModelSession({
      wysiwygUnits: true,
      win: window,
      getRoot: () => root,
      getLute: () => wysiwyg,
      getMode: () => 'wysiwyg',
      isPreviewShowing: () => false,
      isStreaming: () => false,
      isComposing: () => false,
      e2e: true,
      countFallbackPublication: () => undefined,
      requestAnimationFrame: (cb: () => void) => frames.push(cb),
      cancelAnimationFrame: () => undefined,
      now: () => 0,
      setTimeout: () => 0,
      clearTimeout: () => undefined,
      inViewport: () => false,
    } as Parameters<typeof createModelSession>[0])
    live.push(session)
    frames.length = 0
    root.innerHTML = wysiwygFixture(markdown).root.innerHTML
    session.onHostText(markdown, 1)
    session.onEditDomComplete()
    const port = (session as WithPort).historyPort()
    const delta = session.deltaPort()
    let sequence = 0
    return {
      root,
      port,
      sync(): void {
        sequence += 1
        const result = delta.prepareDelta(sequence)
        expect(result.kind, 'model off: WYSIWYG units not served').not.toBe(
          'fallback',
        )
      },
      state() {
        return { html: root.innerHTML, text: delta.modelText() }
      },
    }
  }

  function countWholeList(run: () => void): number {
    const spy = vi.spyOn(wysiwyg, 'VditorDOM2Md')
    try {
      run()
      return spy.mock.calls.filter(([html]) => {
        const input = String(html)
        return (
          (input.startsWith('<ul') || input.startsWith('<ol')) &&
          (input.match(/<li/gu)?.length ?? 0) >= 3
        )
      }).length
    } finally {
      spy.mockRestore()
    }
  }

  describe.each([1, 4, 16] as const)('at factor %i', (factor) => {
    const markdown = tableHeavyMarkdown(factor)
    const typed = markdown.replace('- list item 3\n', '- list item 3ab\n')

    it('restores a typed item without a whole-list call', () => {
      const r = openWysiwyg(markdown)
      const first = r.state()
      expect(first.text).toBe(markdown)
      typeInto(r.root.querySelectorAll('li')[2] as HTMLElement, 'list item 3ab')
      r.sync()
      const second = r.state()
      expect(second.text).toBe(typed)
      const capture = r.port.capture() as HistoryCapture
      expect(capture).toBeDefined()
      const undo = countWholeList(() => {
        expect(r.port.restore(capture, 'before')).toBe(true)
        r.sync()
      })
      expect(r.state()).toEqual(first)
      expect(undo, 'Undo').toBe(0)
      const redo = countWholeList(() => {
        expect(r.port.restore(capture, 'after')).toBe(true)
        r.sync()
      })
      expect(r.state()).toEqual(second)
      expect(redo, 'Redo').toBe(0)
    }, 120_000)
  })
})

// ---- Task 733 / 029-T: F-5, the row of a cell window is found without a whole-table query ----
//
// `leafWindow` (capture) and `remember` and `current` (capture and restore) find the row of a cell window
// with `querySelectorAll(TABLE_ROWS)` on its table, which visits every element of the table. For a table of
// the plain Lute shape (`thead` then `tbody`) the row comes from `HTMLTableElement.rows` instead, so the
// counted capture and restore make no table query and their `queriedNodes` do not grow with the table.
// A table of any other shape (a `tfoot`, a `tbody` before its `thead`) keeps the query as its fallback.
describe('cell capture and restore make no whole-table query (029, F-5)', () => {
  beforeEach(() => window.getSelection()?.removeAllRanges())

  /** The first body cell whose text is `text`. */
  const cellOf = (r: Rig, text: string) =>
    Array.from(r.root.querySelectorAll('table td')).find(
      (td) => td.textContent === text,
    ) as HTMLElement | undefined

  /** `queriedNodes` of the capture plus the restore, per factor; compared by the last case. */
  const queried = new Map<number, number>()

  describe.each([1, 4, 16] as const)('at factor %i', (factor) => {
    it('a cell edit is captured and restored with no table query', () => {
      const markdown = tableHeavyMarkdown(factor)
      const r = open(markdown)
      expect(r.sync()).toBe(markdown)
      const cell = cellOf(r, 'plain 5') as HTMLElement
      // The caret in the cell, as the editor has it, keeps the pre-touch proof local to that cell.
      const caret = document.createRange()
      caret.setStart(cell.firstChild as Node, 0)
      window.getSelection()?.addRange(caret)
      typeInto(cell, 'plain 5X')
      const captured = countBudget(r.root, () => r.port.capture())
      const capture = captured.result as HistoryCapture
      expect(capture).toBeDefined()
      expect(r.sync()).toBe(markdown.replace('| plain 5 |', '| plain 5X |'))
      const restored = countBudget(r.root, () =>
        r.port.restore(capture, 'before'),
      )
      expect(restored.result).toBe(true)
      expect(r.sync()).toBe(markdown)
      queried.set(
        factor,
        captured.counts.queriedNodes + restored.counts.queriedNodes,
      )
      expect(captured.counts.tableQueries, 'capture').toBe(0)
      expect(restored.counts.tableQueries, 'restore').toBe(0)
    }, 120_000)
  })

  it('queriedNodes of the capture and restore are the same at factors 1, 4 and 16', () => {
    expect(queried.size).toBe(3)
    expect(queried.get(4), 'factor 4').toBe(queried.get(1))
    expect(queried.get(16), 'factor 16').toBe(queried.get(1))
  })

  /** Opens `markdown` with its table reshaped by `reshape` before the session reads the root. */
  function openReshaped(
    markdown: string,
    reshape: (table: HTMLTableElement) => void,
  ): Rig {
    const render = lute.Md2VditorIRDOM.bind(lute)
    vi.spyOn(lute, 'Md2VditorIRDOM').mockImplementationOnce((source) => {
      const holder = document.createElement('div')
      holder.innerHTML = render(source)
      reshape(holder.querySelector('table') as HTMLTableElement)
      return holder.innerHTML
    })
    return open(markdown)
  }

  /**
   * Types into the body cell `d`, captures, and restores the before side: the cell `d` is back in its
   * row and the DOM equals the DOM before the edit. Both counted runs take the query (the fallback).
   * With `publish`, a publication follows the capture and the restore, and the model text comes back.
   */
  function restoresCell(r: Rig, publish: boolean): void {
    const first = r.state()
    typeInto(cellOf(r, 'd') as HTMLElement, 'dX')
    const captured = countBudget(r.root, () => r.port.capture())
    const capture = captured.result as HistoryCapture
    expect(capture).toBeDefined()
    if (publish) expect(r.sync()).toBe(DOC.replace('| d |', '| dX |'))
    const restored = countBudget(r.root, () =>
      r.port.restore(capture, 'before'),
    )
    expect(restored.result).toBe(true)
    expect(cellOf(r, 'dX')).toBeUndefined()
    const cell = cellOf(r, 'd') as HTMLElement
    expect(cell.previousElementSibling?.textContent).toBe('c')
    expect(r.root.innerHTML).toBe(first.html)
    if (publish) expect(r.sync()).toBe(DOC)
    expect(captured.counts.tableQueries, 'capture').toBeGreaterThanOrEqual(1)
    expect(restored.counts.tableQueries, 'restore').toBeGreaterThanOrEqual(1)
  }

  it('a table with a tfoot row takes the query and restores the right cell', () => {
    const r = openReshaped(DOC, (table) => {
      const foot = document.createElement('tfoot')
      const row = document.createElement('tr')
      const cell = document.createElement('td')
      cell.textContent = 'foot'
      row.append(cell)
      foot.append(row)
      table.append(foot)
    })
    expect(r.root.querySelector('table > tfoot')).not.toBeNull()
    expect(r.sync()).toBe(DOC)
    restoresCell(r, true)
  })

  it('a table whose tbody precedes its thead takes the query and restores the right cell', () => {
    const r = openReshaped(DOC, (table) => {
      table.append(table.querySelector(':scope > thead') as HTMLElement)
    })
    expect(
      Array.from(
        (r.root.querySelector('table') as HTMLElement).children,
        (child) => child.localName,
      ),
    ).toEqual(['tbody', 'thead'])
    // The text model publishes an edit of this shape as a fallback (the cell has no proof), so no
    // publication runs here: the case proves the restored DOM, which is the part `current` owns.
    restoresCell(r, false)
  })
})

// Task 733 / 020 (Q-172, cause 1): the hljs token spans of a WYSIWYG code source are view state. A
// capture compares the code unit without them, so a highlight that lands quietly between a capture
// and its Undo does not make `restore` refuse, and the restore writes the span-free HTML.
describe('020 WYSIWYG code highlight spans are no source', () => {
  let wysiwyg: UnitLute
  beforeAll(() => {
    const real = createRealLute('wysiwyg')
    patchLuteTableCodePipes(real.lute)
    patchLuteGapRepair(real.lute)
    wysiwyg = real.lute
  })
  const CODE_DOC = 'intro\n\n```js\nconst a = 1\n```\n\nTail.\n'

  function openCode() {
    const root = document.createElement('div')
    root.className = 'vditor-reset vditor-wysiwyg'
    document.body.appendChild(root)
    const session = createModelSession({
      wysiwygUnits: true,
      win: window,
      getRoot: () => root,
      getLute: () => wysiwyg,
      getMode: () => 'wysiwyg',
      isPreviewShowing: () => false,
      isStreaming: () => false,
      isComposing: () => false,
      e2e: true,
      countFallbackPublication: () => undefined,
      requestAnimationFrame: (cb: () => void) => frames.push(cb),
      cancelAnimationFrame: () => undefined,
      now: () => 0,
      setTimeout: () => 0,
      clearTimeout: () => undefined,
      inViewport: () => false,
    } as Parameters<typeof createModelSession>[0])
    live.push(session)
    frames.length = 0
    root.innerHTML = wysiwygFixture(CODE_DOC).root.innerHTML
    session.onHostText(CODE_DOC, 1)
    session.onEditDomComplete()
    return {
      root,
      port: (session as WithPort).historyPort(),
      delta: session.deltaPort(),
    }
  }

  it("restore('before') accepts a code unit highlighted after its capture and writes no span", () => {
    const r = openCode()
    const code = r.root.querySelector(
      'pre.vditor-wysiwyg__pre > code',
    ) as HTMLElement
    expect(code).not.toBeNull()
    typeInto(code, 'const a = 12\n')
    const edit = r.port.capture() as HistoryCapture
    expect(edit).toBeDefined()
    expect(r.delta.prepareDelta(1).kind).toBe('changes')
    // The highlight pass lands quietly: token spans over the same text.
    writeQuietly(() => {
      code.innerHTML =
        '<span class="hljs-keyword">const</span> a = <span class="hljs-number">12</span>\n'
    })
    expect(r.port.restore(edit, 'before')).toBe(true)
    const restored = r.root.querySelector(
      'pre.vditor-wysiwyg__pre > code',
    ) as HTMLElement
    expect(restored.querySelector('span'), 'no token span').toBeNull()
    expect(restored.textContent).toBe('const a = 1\n')
  })
})

// Task 733 / 021 (Q-187, D-3a): after an Undo the bare-URL decorator (links/bare-url-decorate.ts) wraps
// a URL of the restored block in `span.vmde-bare-url`. Lute serializes through that span, so the
// history key reads through it as it does through a wrap-hint span, and the Redo is not refused.
// Fails before the repair: the Redo restore answers false.
describe('021: a bare-URL decoration written after the Undo', () => {
  it('Redo restores the block whose URL was decorated', () => {
    const doc = 'See https://example.com/x here.\n\nbeta\n'
    const r = open(doc)
    expect(r.port.capture()).toBeUndefined()
    const p = r.root.querySelector('p') as HTMLElement
    typeInto(p, 'Saw https://example.com/x here.')
    const capture = r.port.capture() as HistoryCapture
    expect(capture).toBeDefined()
    const edited = r.sync()
    expect(edited).toContain('Saw https://example.com/x')
    expect(r.port.restore(capture, 'before')).toBe(true)
    expect(r.sync()).toBe(doc)
    // The decorator's write: the URL text split out into its own span.
    writeQuietly(() => {
      const block = r.root.querySelector('p') as HTMLElement
      const text = block.firstChild as Text
      const url = text.splitText('See '.length)
      url.splitText('https://example.com/x'.length)
      const span = document.createElement('span')
      span.className = 'vmde-bare-url'
      span.setAttribute('data-bare-url', '1')
      span.setAttribute('data-bare-url-href', 'https://example.com/x')
      url.replaceWith(span)
      span.append(url)
    })
    expect(r.port.restore(capture, 'after')).toBe(true)
    expect(r.sync()).toBe(edited)
  })
})

// Task 733 / 036 (F8 bounded restore). A tagged Replace All entry is restored by
// `restoreSliced(capture, side, budgetMs = 8)`: prepared element chunks of at most 16 KB of HTML (a table
// as its shell plus row chunks), one slice per animation frame, today's step order. The model session
// joins the matching `history-exact` reply and the final slice in either order before it rebinds, and
// clears the restore-generated dirty and structure flags after the final drain. A mid-slice anchor
// mismatch abandons the sequence; a late reply after the 5 s watchdog is ignored. `restoreSliced` and the
// session's `awaitExactHistory` do not exist before step 7 (their shape here is provisional where the
// design leaves it open: `restoreSliced` resolves true after the final slice and false on a failure).
describe('036 sliced restore', () => {
  type SlicedPort = Port & {
    restoreSliced(
      capture: HistoryCapture,
      side: 'before' | 'after',
      budgetMs?: number,
    ): Promise<boolean>
  }
  type ExactSession = ModelSession & {
    awaitExactHistory(sequence: number): void
    publicationHeld(): boolean
  }
  const CHUNK_LIMIT = 16 * 1024
  const row = (index: number) =>
    `| row ${index} ${'x'.repeat(60)} | cell ${index} ${'y'.repeat(60)} |`
  const bigTable = (rows: number, tag: string) =>
    [
      `intro ${tag}`,
      '',
      '| head a | head b |',
      '| --- | --- |',
      ...Array.from({ length: rows }, (_, index) => row(index)),
      '',
      `outro ${tag}`,
      '',
    ].join('\n')
  const ORIGINAL = bigTable(400, 'one')
  const REPLACED = ORIGINAL.replaceAll('x', 'z')

  /** Replace All: the root is rewritten and the model takes the posted exact bytes. */
  const replaceAll = () => {
    const r = open(ORIGINAL)
    const first = r.state()
    r.root.innerHTML = lute.Md2VditorIRDOM(REPLACED)
    // The observer reports the rewrite before the host's answer arrives (as `a rebuilt root` above).
    expect(r.port.pending()).toBe(true)
    r.session.deltaPort().rebind(REPLACED)
    const capture = r.port.capture() as HistoryCapture
    expect(capture).toBeDefined()
    return { r, first, capture, port: r.port as unknown as SlicedPort }
  }
  const tableHtml = (r: Rig) => r.root.querySelector('table')?.outerHTML ?? ''

  // biome-ignore lint/complexity/noExcessiveCognitiveComplexity: one frame loop with its per-slice checks
  it('the table over 16 KB is written in row chunks, one slice per frame, and ends exact', async () => {
    const { r, first, capture, port } = replaceAll()
    expect(tableHtml(r).length).toBeGreaterThan(CHUNK_LIMIT)
    const replacedHtml = r.root.innerHTML
    const done = port.restoreSliced(capture, 'before', 8)
    // Nothing is written before the first frame: the exact post goes out first (the post itself is
    // proven in the harness block "036", which sees the messages).
    expect(r.root.innerHTML).toBe(replacedHtml)
    let slices = 0
    let finished = false
    void done.then(() => {
      finished = true
    })
    while (frames.length > 0 && slices < 1000) {
      const before = r.root.innerHTML
      r.runFrames()
      for (let tick = 0; tick < 5; tick++) await Promise.resolve()
      if (r.root.innerHTML !== before) slices++
      // Every intermediate slice leaves the DOM between the two states (other frames may still be queued
      // after the final slice; edited after step 1).
      if (!finished && r.root.innerHTML !== first.html)
        expect(r.root.innerHTML).not.toBe(first.html)
      else if (!finished) expect(frames.length).toBe(0)
    }
    await expect(done).resolves.toBe(true)
    expect(slices).toBeGreaterThanOrEqual(
      Math.ceil(tableHtml(r).length / CHUNK_LIMIT),
    )
    expect(r.root.innerHTML).toBe(first.html)
    // No forms are handed over on this path: the model takes the host bytes at the answer (the join
    // cases below), so no local sync is asserted (edited after step 1).
  })

  it('each slice stays within the 8 ms budget', async () => {
    const { r, first, capture, port } = replaceAll()
    // Deterministic clock: each check advances past the 4 ms (budgetMs / 2) half-budget so the
    // slice loop must yield after a single chunk rather than racing jsdom wall-clock time under CI load.
    let nowMs = 0
    const nowSpy = vi.spyOn(performance, 'now').mockImplementation(() => {
      nowMs += 5
      return nowMs
    })
    try {
      const done = port.restoreSliced(capture, 'before', 8)
      let sliceCount = 0
      while (frames.length > 0 && sliceCount < 1000) {
        const before = nowMs
        r.runFrames()
        sliceCount++
        // At most one chunk per frame: one start read + one post-step check = 2 reads (10 ms).
        expect(nowMs - before).toBeLessThanOrEqual(10)
      }
      await expect(done).resolves.toBe(true)
      expect(sliceCount).toBeGreaterThanOrEqual(
        Math.ceil(tableHtml(r).length / CHUNK_LIMIT),
      )
      expect(r.root.innerHTML).toBe(first.html)
    } finally {
      nowSpy.mockRestore()
    }
  })

  it('a mid-slice anchor mismatch fails the restore and writes nothing more', async () => {
    const { r, capture, port } = replaceAll()
    const done = port.restoreSliced(capture, 'before', 8)
    r.runFrames()
    // A foreign change of a block the later slices anchor on.
    const outro = Array.from(r.root.querySelectorAll('p')).at(-1) as HTMLElement
    typeInto(outro, 'foreign outro')
    const html = r.root.innerHTML
    for (let index = 0; index < 1000 && frames.length > 0; index++)
      r.runFrames()
    await expect(done).resolves.toBe(false)
    expect(r.root.innerHTML).toBe(html)
  })

  it.each(['reply first', 'final slice first'] as const)(
    'the reply and the final slice join (%s): the rebind runs only after both, with the flags cleared',
    async (order) => {
      const { r, capture, port } = replaceAll()
      const session = r.session as ExactSession
      session.awaitExactHistory(5)
      const done = port.restoreSliced(capture, 'before', 8)
      const reply = () =>
        session.onRebind({
          command: 'rebind',
          epoch: 1,
          afterSequence: 0,
          content: ORIGINAL,
          editSequence: 5,
        })
      const finish = async () => {
        for (let index = 0; index < 1000 && frames.length > 0; index++)
          r.runFrames()
        await done
      }
      if (order === 'reply first') {
        reply()
        expect(session.publicationHeld()).toBe(true)
        await finish()
      } else {
        await finish()
        expect(session.publicationHeld()).toBe(true)
        reply()
      }
      expect(session.publicationHeld()).toBe(false)
      r.runFrames()
      const stats = (window as unknown as Record<string, any>)
        .__vmdeModelShadowStats
      expect(stats.dirtyNow).toBe(0)
      expect(stats.structureDirty).toBe(0)
      expect(session.confirmedSnapshot()).toEqual({ text: ORIGINAL, epoch: 1 })
    },
  )

  it('a late reply after the 5 s watchdog is ignored', async () => {
    vi.useFakeTimers()
    try {
      const { r, capture, port } = replaceAll()
      const session = r.session as ExactSession
      session.awaitExactHistory(5)
      void port.restoreSliced(capture, 'before', 8)
      vi.advanceTimersByTime(5000)
      expect(session.publicationHeld()).toBe(false)
      const snapshot = session.confirmedSnapshot()

      session.onRebind({
        command: 'rebind',
        epoch: 1,
        afterSequence: 0,
        content: ORIGINAL,
        editSequence: 5,
      })

      expect(session.confirmedSnapshot()).toEqual(snapshot)
    } finally {
      vi.useRealTimers()
    }
  })
})

// 036 core C4 (restore fix, R1.3 and the review's cross-cell case): a sync inside the interval must not
// move the restore's byte basis; a form recorded stale (an unsynced checkpoint) is never used. Real
// capture and restore (`applyForms`); after Undo and one publication, host === model === restored DOM.
describe('restore after a sync inside the interval (036 core C4)', () => {
  /** The host: each delta the rig's publication prepares, applied to the host text. */
  const hostOf = (r: Rig, start: string) => {
    let host = start
    let seq = 1000
    return () => {
      seq += 1
      const result = r.session.deltaPort().prepareDelta(seq) as {
        kind: string
        changes?: Array<{ from: number; to: number; insert: string }>
      }
      if (result.kind === 'changes' && result.changes)
        for (const c of [...result.changes].reverse())
          host = host.slice(0, c.from) + c.insert + host.slice(c.to)
      return { host, model: r.session.deltaPort().modelText() }
    }
  }
  const undo = (r: Rig) => {
    const capture = r.port.capture()
    expect(capture).toBeDefined()
    expect(r.port.restore(capture as HistoryCapture, 'before')).toBe(true)
  }

  it('restore-after-sync-paragraph', () => {
    const start = 'alpha\n\nbeta\n'
    const r = open(start)
    const publish = hostOf(r, start)
    r.port.capture()
    typeInto(r.root.children[1] as HTMLElement, 'betak')
    expect(publish().host).toBe('alpha\n\nbetak\n')
    const block = r.root.children[1] as HTMLElement
    block.replaceWith(block.cloneNode(true))
    undo(r)
    expect(publish()).toEqual({ host: start, model: start })
    expect(r.root.children[1].textContent).toBe('beta')
  })

  it('restore-after-sync-table-whole', () => {
    const r = open(DOC)
    const publish = hostOf(r, DOC)
    r.port.capture()
    typeInto(r.root.querySelectorAll('td')[3] as HTMLElement, 'fX')
    expect(publish().host).toContain('fX')
    const table = r.root.querySelector('table') as HTMLElement
    table.replaceWith(table.cloneNode(true))
    undo(r)
    expect(publish()).toEqual({ host: DOC, model: DOC })
  })

  it('restore-after-sync-table-row', () => {
    const r = open(DOC)
    const publish = hostOf(r, DOC)
    r.port.capture()
    typeInto(r.root.querySelectorAll('td')[3] as HTMLElement, 'fX')
    expect(publish().host).toContain('fX')
    r.root.querySelectorAll('tbody tr')[0].remove()
    undo(r)
    expect(publish()).toEqual({ host: DOC, model: DOC })
  })

  /** An unsynced checkpoint of `betaA`, then a split edit, a sync and (optionally) the block replaced. */
  function staleForm(replace: boolean) {
    const start = 'alpha\n\nbeta\n'
    const r = open(start)
    const publish = hostOf(r, start)
    r.port.capture()
    const p = r.root.children[1] as HTMLElement
    typeInto(p, 'betaA')
    expect(r.port.capture()).toBeDefined()
    p.dispatchEvent(new Event('beforeinput', { bubbles: true }))
    const tail = (p.firstChild as Text).splitText(2)
    tail.data = `${tail.data}B`
    publish()
    if (replace) p.replaceWith(p.cloneNode(true))
    undo(r)
    const kept = 'alpha\n\nbetaA\n'
    expect(publish()).toEqual({ host: kept, model: kept })
    expect(r.root.children[1].textContent).toBe('betaA')
  }

  it('stale-form-after-unsynced-checkpoint', () => staleForm(true))

  it('stale-form-leaf-window', () => staleForm(false))

  it('stale-table-across-unsynced-checkpoint: cell A checkpointed unsynced, cell B split, sync, table replaced, Undo keeps A', () => {
    const r = open(DOC)
    const publish = hostOf(r, DOC)
    r.port.capture()
    const cells = () => r.root.querySelectorAll('td')
    typeInto(cells()[0] as HTMLElement, 'cA')
    expect(r.port.capture()).toBeDefined()
    const b = cells()[3] as HTMLElement
    b.dispatchEvent(new Event('beforeinput', { bubbles: true }))
    const tail = (b.firstChild as Text).splitText(1)
    tail.data = `${tail.data}B`
    publish()
    const table = r.root.querySelector('table') as HTMLElement
    table.replaceWith(table.cloneNode(true))
    undo(r)
    const kept = DOC.replace('| c | d |', '| cA | d |')
    expect(publish()).toEqual({ host: kept, model: kept })
    expect(cells()[0].textContent).toBe('cA')
    expect(cells()[3].textContent).toBe('f')
  })
})

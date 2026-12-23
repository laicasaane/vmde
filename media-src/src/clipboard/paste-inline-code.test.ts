// @vitest-environment jsdom
import { beforeEach, describe, expect, it } from 'vitest'
import {
  codeDelimiter,
  finishInlineCodePaste,
  installInlineCodePaste,
} from './paste-inline-code'

const ir = (marker: string, text: string) => {
  // The editor root is a `<pre>`, as in Vditor.
  document.body.innerHTML = `<pre class="vditor-reset"><p>a <span data-type="code"><span class="vditor-ir__marker">${marker}</span><code>${text}</code><span class="vditor-ir__marker">${marker}</span></span> b</p></pre>`
  return document.querySelector('code') as HTMLElement
}
const markers = () =>
  Array.from(
    document.querySelectorAll('.vditor-ir__marker'),
    (el) => el.textContent,
  )

beforeEach(() => document.body.replaceChildren())

describe('codeDelimiter', () => {
  it('is the shortest backtick run the text does not hold', () => {
    expect(codeDelimiter('x')).toBe('`')
    expect(codeDelimiter('x`y')).toBe('``')
    expect(codeDelimiter('x``y')).toBe('`')
    expect(codeDelimiter('x``y`z')).toBe('```')
  })
})

describe('finishInlineCodePaste (Task 726)', () => {
  it('widens the IR markers and puts the caret in the code text', () => {
    const code = ir('`', 'alphax`y beta\u200b')
    expect(finishInlineCodePaste(code, 8)).toBe(true)
    expect(markers()).toEqual(['``', '``'])
    const selection = window.getSelection()
    expect(selection?.anchorNode).toBe(code.firstChild)
    expect(selection?.anchorOffset).toBe(8)
  })

  it('keeps the markers of a text without backticks', () => {
    finishInlineCodePaste(ir('`', 'a|b'), 2)
    expect(markers()).toEqual(['`', '`'])
  })

  it('never delimits a text ending in backticks with a single one', () => {
    finishInlineCodePaste(ir('`', 'a``'), 3)
    expect(markers()).toEqual(['```', '```'])
  })

  it('sets data-marker in WYSIWYG', () => {
    document.body.innerHTML = '<p>a <code data-marker="`">\u200bx`y</code></p>'
    const code = document.querySelector('code') as HTMLElement
    expect(finishInlineCodePaste(code, 3)).toBe(true)
    expect(code.dataset.marker).toBe('``')
  })

  it('leaves a code block to Vditor', () => {
    document.body.innerHTML = '<pre><code>x`y</code></pre>'
    const code = document.querySelector('code') as HTMLElement
    expect(finishInlineCodePaste(code, 1)).toBe(false)
  })

  it('installs the hook the paste patch calls', () => {
    installInlineCodePaste(window)
    expect(
      (window as unknown as Record<string, unknown>)
        .__vmdeFinishInlineCodePaste,
    ).toBe(finishInlineCodePaste)
  })
})

// Task 726 — finish a paste into an INLINE code element (Vditor's paste() has just rewritten its
// text). Two things Vditor leaves wrong:
//
// 1. A pasted backtick ends the span at the next re-spin, because the delimiter keeps its length.
//    The delimiter becomes the shortest run that the text does not hold (CommonMark's rule). IR
//    keeps it as marker text, WYSIWYG in `data-marker`; Lute serializes from those.
// 2. Vditor places the caret at an offset counted in the code but applied to its PARENT. In IR that
//    is right only for a one-character marker, in WYSIWYG it is off by the text before the span.
import { writeSelection } from '../util/selection-write'

const ZWSP = /\u200b/g

/** Shortest backtick run usable as the delimiter of `code`. */
export function codeDelimiter(code: string): string {
  const runs = new Set((code.match(/`+/g) ?? []).map((run) => run.length))
  let size = 1
  while (runs.has(size)) size++
  return '`'.repeat(size)
}

function widenDelimiter(code: HTMLElement): void {
  const text = (code.textContent ?? '').replace(ZWSP, '')
  if (!text.includes('`')) return
  let delimiter = codeDelimiter(text)
  const open = code.previousElementSibling
  const close = code.nextElementSibling
  if (
    open?.classList.contains('vditor-ir__marker') &&
    close?.classList.contains('vditor-ir__marker')
  ) {
    // The edge padding (code-span-edges.ts) is only defined for two or more backticks.
    if (delimiter.length === 1 && /^`|`$/.test(text))
      delimiter = codeDelimiter(`${text} \` `)
    open.textContent = delimiter
    close.textContent = delimiter
  } else {
    // Lute's WYSIWYG serializer writes at most two backticks, so a text that holds runs of one AND
    // of two cannot be delimited there and splits as before.
    code.setAttribute('data-marker', delimiter)
  }
}

/** `caret` counts characters of the code's text. Returns false for a code block (Vditor's own path). */
export function finishInlineCodePaste(
  code: HTMLElement,
  caret: number,
): boolean {
  const text = code.firstChild
  // The direct parent only: the editor root is itself a `<pre>`.
  if (code.parentElement?.tagName === 'PRE' || !(text instanceof Text))
    return false
  widenDelimiter(code)
  const range = document.createRange()
  range.setStart(text, Math.min(caret, text.length))
  range.collapse(true)
  return writeSelection(range)
}

/** Expose the hook to the patched paste handler, which calls it defensively (`?.()`). */
export function installInlineCodePaste(win: Window): void {
  ;(win as unknown as Record<string, unknown>).__vmdeFinishInlineCodePaste =
    finishInlineCodePaste
}

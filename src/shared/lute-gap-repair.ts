// Task 370 — Lute rewrites whitespace around inline elements when it builds an editable DOM, so
// merely opening or switching modes changes the user's document. One defect of this shape is left,
// in WYSIWYG.
//
// ## WYSIWYG: an invented space in front of glued inline code
//
// `Md2VditorDOM('a`b`')` returns `<p>a <code data-marker="`">​b</code>​</p>` — a LITERAL space
// between the text and the code element that the source never had. `VditorDOM2Md` then writes it
// back out, so merely switching IR → WYSIWYG turns `a`b`` into `a `b`` in the user's file. That is
// a content change, not a reflow: Lute renders `post-processing<code>` for one and
// `post-processing <code>` for the other. `Md2VditorIRDOM` has no such quirk — the IR path
// round-trips every construct we tested unchanged — and no Lute option toggles it (all 60-odd
// `Set*` flags probed, none moves it), so it has to be undone outside the Go code.
//
// The DOM can express BOTH forms: a ZWSP separator serializes back to `a`b``, a space to `a `b``.
// Only the md → DOM direction is lossy (it maps both sources onto the space form). So the repair is
// to put back the separator the SOURCE implies — and the source is available at every call site:
// `Md2VditorDOM` gets the markdown, `SpinVditorDOM`'s output is built from `VditorDOM2Md(input)`.
// `Md2HTML` of that markdown is the oracle: its inline code is a bare `<code>` and its gaps are
// faithful (verified across every .md in this repo — 784 files, 0 count mismatches, 0 regressions).
//
// We substitute a ZWSP rather than DELETING the space so the repair is length-preserving: the
// caret/offset arithmetic in wysiwyg-code-highlight.ts, caret-preserve.ts and the preview anchors
// all count that character, and a ZWSP keeps every text-node length identical (it is also the
// separator Lute itself emits before a leading code element, and `VditorDOM2Md` strips it).
//
// Pure string transforms, no DOM — the extension host (lute-host.ts, prerender overlay) and the
// webview (patchLuteGapRepair, via the setLute build patch) share this module.

import {
  repairIrBlocks,
  repairSvBlocks,
  repairWysiwygBlocks,
  ZWSP,
} from './lute-block-repair'

const INLINE_CODE_TAG = '<code data-marker='

/**
 * Per inline code span in `Md2HTML` output, in document order: does the SOURCE separate it from
 * what precedes it with whitespace? Inline code renders as a bare `<code>`; a fenced block renders
 * as `<pre><code…` (with or without a language class), which is what the `<pre>` test drops.
 * Whitespace, not "a space", because a soft line break is a separator too — removing one would
 * join two lines.
 */
export function inlineCodeGaps(md2html: string): boolean[] {
  const gaps: boolean[] = []
  for (
    let i = md2html.indexOf('<code>');
    i !== -1;
    i = md2html.indexOf('<code>', i + 1)
  ) {
    if (md2html.startsWith('<pre>', i - 5)) continue
    gaps.push(/\s/.test(md2html.charAt(i - 1)))
  }
  return gaps
}

/**
 * Replace every space Lute invented in front of an inline code element in `wysiwygHtml` with a
 * ZWSP, leaving the ones the source really has. `oracle` returns `Md2HTML` of the markdown this
 * HTML was rendered from; it is called LAZILY — a document with no space-before-inline-code (the
 * common keystroke) never pays for it. Bails out unchanged whenever the oracle can't be trusted,
 * including a code-span count mismatch, so the worst case is the un-repaired output we ship today.
 */
export function dropInsertedCodeGaps(
  wysiwygHtml: string,
  oracle: () => string | undefined,
): string {
  if (
    typeof wysiwygHtml !== 'string' ||
    !wysiwygHtml.includes(` ${INLINE_CODE_TAG}`)
  )
    return wysiwygHtml
  const positions: number[] = []
  for (
    let i = wysiwygHtml.indexOf(INLINE_CODE_TAG);
    i !== -1;
    i = wysiwygHtml.indexOf(INLINE_CODE_TAG, i + 1)
  ) {
    positions.push(i)
  }
  let source: string | undefined
  try {
    source = oracle()
  } catch {
    return wysiwygHtml
  }
  if (typeof source !== 'string') return wysiwygHtml
  const spaced = inlineCodeGaps(source)
  // Different counts mean the oracle and the render disagree about the document (a renderer we
  // don't know about, a sanitize pass, a future Lute). Repairing by index would then move the
  // WRONG space, so we do nothing at all.
  if (spaced.length !== positions.length) return wysiwygHtml
  let out = ''
  let cursor = 0
  for (let k = 0; k < positions.length; k++) {
    const p = positions[k]
    if (spaced[k] || wysiwygHtml.charAt(p - 1) !== ' ') continue
    out += `${wysiwygHtml.slice(cursor, p - 1)}${ZWSP}`
    cursor = p
  }
  return cursor === 0 ? wysiwygHtml : out + wysiwygHtml.slice(cursor)
}

// Task 735: this module also put back the whitespace an older Lute dropped in front of the first
// inline element of a table cell. The pinned Lute keeps it, so that repair changed nothing and cost a
// second render of the whole document on every open and mode switch. It is gone;
// lute-gap-repair.test.ts holds the raw Lute output to the source's whitespace, so a Lute update that
// brings the defect back fails there.

/** Call `fn` at most once and reuse its answer — one oracle render per repaired render. */
function once(fn: () => string | undefined): () => string | undefined {
  let called = false
  let value: string | undefined
  return () => {
    if (!called) {
      called = true
      try {
        value = fn()
      } catch {
        value = undefined
      }
    }
    return value
  }
}

interface LuteLike {
  Md2VditorDOM?(md: string): string
  SpinVditorDOM?(html: string): string
  Md2VditorIRDOM?(md: string): string
  SpinVditorIRDOM?(html: string): string
  // Both sv entry points take MARKDOWN, not HTML — see the sv section of lute-block-repair.ts.
  Md2VditorSVDOM?(md: string): string
  SpinVditorSVDOM?(md: string): string
  VditorDOM2Md(html: string): string
  VditorIRDOM2Md(html: string): string
  Md2HTML(md: string): string
  __vmdeGapRepair?: boolean
}

/**
 * Wrap the Lute entry points that BUILD an editable DOM so none of them can smuggle a
 * whitespace change into the document. Installed from `setLute` (build patch) so it is in force for
 * the very first render — Vditor renders the initial value from `initUI`, before `options.after`.
 *
 * Each wrapper's oracle is `Md2HTML` of the markdown ITS output was built from: the argument for the
 * md → DOM pair, and `VditorDOM2Md`/`VditorIRDOM2Md` of the input for the spins (spin is md-mediated
 * — DOM → markdown → DOM — which is also why the WYSIWYG spin stays right when the keystroke CREATED
 * the code span, where matching against the input DOM would have nothing to match).
 *
 * Those readers are looked up on the instance at CALL time, not at wrap time, so they go through the
 * wrappers wiki-serialize.ts and wysiwyg-code-highlight.ts add later (chips → `[[source]]`, hljs
 * spans flattened). Those also run before us on the spin input; both are idempotent and neither adds
 * nor removes a character next to an inline element, so seeing the already-processed HTML changes
 * nothing here.
 */
export function patchLuteGapRepair(lute: LuteLike | undefined): void {
  if (!lute || lute.__vmdeGapRepair) return
  lute.__vmdeGapRepair = true
  // Both oracles are derived from the SAME markdown, and each is computed at most once per call —
  // the block repairs need the source itself, the gap repair its `Md2HTML` rendering. Every one is
  // behind a cheap syntactic pre-check in its repair, so an ordinary keystroke on a document with no
  // glued code span, no indented block and no reference definition renders neither.
  const oracles = (md: () => string) => {
    const source = once(md)
    return {
      source,
      html: once(() => {
        const s = source()
        return s === undefined ? undefined : lute.Md2HTML(s)
      }),
    }
  }
  const md2dom = lute.Md2VditorDOM?.bind(lute)
  if (md2dom) {
    lute.Md2VditorDOM = (md: string) => {
      const o = oracles(() => md)
      return repairWysiwygBlocks(
        dropInsertedCodeGaps(md2dom(md), o.html),
        o.source,
      )
    }
  }
  const spin = lute.SpinVditorDOM?.bind(lute)
  if (spin) {
    lute.SpinVditorDOM = (html: string) => {
      const o = oracles(() => lute.VditorDOM2Md(html))
      return repairWysiwygBlocks(
        dropInsertedCodeGaps(spin(html), o.html),
        o.source,
      )
    }
  }
  const md2ir = lute.Md2VditorIRDOM?.bind(lute)
  if (md2ir) {
    lute.Md2VditorIRDOM = (md: string) => repairIrBlocks(md2ir(md), () => md)
  }
  const spinIr = lute.SpinVditorIRDOM?.bind(lute)
  if (spinIr) {
    lute.SpinVditorIRDOM = (html: string) =>
      repairIrBlocks(
        spinIr(html),
        once(() => lute.VditorIRDOM2Md(html)),
      )
  }
  // The sv pair takes MARKDOWN in both cases (the "spin" is fed `blockElement.textContent`), so the
  // argument IS the source oracle and no `Md2HTML` rendering is needed — the two sv repairs read the
  // markdown itself. Only the block repairs apply here: the gap repair pre-checks for
  // `<code data-marker=`, which sv's span soup never contains.
  const md2sv = lute.Md2VditorSVDOM?.bind(lute)
  if (md2sv) {
    lute.Md2VditorSVDOM = (md: string) => repairSvBlocks(md2sv(md), () => md)
  }
  const spinSv = lute.SpinVditorSVDOM?.bind(lute)
  if (spinSv) {
    lute.SpinVditorSVDOM = (md: string) => repairSvBlocks(spinSv(md), () => md)
  }
}

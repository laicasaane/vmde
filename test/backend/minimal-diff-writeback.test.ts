import fs from 'node:fs'
import { fileURLToPath } from 'node:url'
import vm from 'node:vm'
import { beforeAll, describe, it, expect, vi } from 'vitest'
import { prewarmLute, reserializeMarkdown } from '../../src/lute/lute-host'
import {
  isLuteArtifactBuilt,
  waitForLuteWarm,
  warnLuteArtifactMissing,
} from './lute-artifact'
import {
  applyExplicitBlock,
  isSemanticNoop,
  keepFrontMatter,
  mergeTableBlock,
  minimalDiffWriteback,
  splitBlocks,
} from '../../src/markdown/minimal-diff-writeback'

interface PinnedLute {
  Md2VditorIRDOM(markdown: string): string
  VditorIRDOM2Md(html: string): string
  SetVditorIR(enabled: boolean): void
  SetSpin(enabled: boolean): void
  SetSanitize(enabled: boolean): void
}

let pinnedLute: PinnedLute

beforeAll(() => {
  const sandbox: Record<string, unknown> = {
    TextEncoder,
    TextDecoder,
    setTimeout,
    clearTimeout,
    setInterval,
    clearInterval,
    console,
  }
  vm.createContext(sandbox)
  vm.runInContext(
    fs.readFileSync('media-src/vendor/lute/lute.min.js', 'utf8'),
    sandbox,
    { filename: 'lute.min.js' },
  )
  pinnedLute = (sandbox as { Lute: { New(): PinnedLute } }).Lute.New()
  pinnedLute.SetVditorIR(true)
  pinnedLute.SetSpin(true)
  pinnedLute.SetSanitize(true)
})

function pinnedIrReserialize(markdown: string): string {
  return pinnedLute.VditorIRDOM2Md(pinnedLute.Md2VditorIRDOM(markdown))
}

// A toy "reserialize" that mimics Vditor/Lute reflow: normalizes table-cell padding
// AND reproduces the task-60 bug — a space immediately before an inline marker
// (`**`, `*`, `` ` ``, `[`, `~~`) inside a cell is trimmed. Enough to exercise the
// unchanged-block + cell-level detection without loading Lute.
function fakeReserialize(block: string): string {
  const lines = block.split('\n')
  if (lines.length && lines.every((l) => l.trim().startsWith('|'))) {
    return lines
      .map((l) => {
        const cells = l
          .trim()
          .replace(/^\|/, '')
          .replace(/\|$/, '')
          .split('|')
          // single-space padding + the task-60 marker-space trim
          .map((c) => c.trim().replace(/ (?=\*\*|\*|`|\[|~~)/g, ''))
        return `| ${cells.join(' | ')} |`
      })
      .join('\n')
  }
  return block
}

describe('splitBlocks', () => {
  it('splits on blank lines', () => {
    expect(splitBlocks('a\n\nb\n\nc')).toEqual(['a', 'b', 'c'])
  })

  it('collapses runs of blank lines', () => {
    expect(splitBlocks('a\n\n\n\nb')).toEqual(['a', 'b'])
  })

  it('keeps a fenced code block with internal blank lines intact', () => {
    const md = 'para\n\n```js\nconst a = 1\n\nconst b = 2\n```\n\nafter'
    expect(splitBlocks(md)).toEqual([
      'para',
      '```js\nconst a = 1\n\nconst b = 2\n```',
      'after',
    ])
  })

  it('returns [] for whitespace-only input', () => {
    expect(splitBlocks('\n\n  \n')).toEqual([])
  })

  it('keeps leading front matter as one block of its own (Task 742)', () => {
    const front = '---\ntitle: x\n\ntags: [a]\n---'
    expect(splitBlocks(`${front}\n# Title\n\nBody`)).toEqual([
      front,
      '# Title',
      'Body',
    ])
    expect(splitBlocks(`${front}\n\n# Title`)).toEqual([front, '# Title'])
    expect(splitBlocks(front)).toEqual([front])
  })

  it('reads an unclosed or later dash line as ordinary text', () => {
    expect(splitBlocks('---\na\n\nb')).toEqual(['---\na', 'b'])
    expect(splitBlocks('a\n\n---\nb\n---\nc')).toEqual(['a', '---\nb\n---\nc'])
  })
})

describe('minimalDiffWriteback', () => {
  it('keeps original bytes for blocks that only reflow (unchanged tables)', () => {
    // Original has a hand-written unpadded table; the editor reflows it to padded.
    const original =
      'Intro paragraph.\n\n|a|b|\n|-|-|\n|1|2|\n\nOutro paragraph.\n'
    const reflowed =
      'Intro paragraph.\n\n| a | b |\n| - | - |\n| 1 | 2 |\n\nOutro paragraph.\n'
    const out = minimalDiffWriteback(original, reflowed, fakeReserialize)
    // The padded table must NOT be written — the original unpadded bytes win.
    expect(out).toContain('|a|b|')
    expect(out).not.toContain('| a | b |')
    expect(out).toBe(original)
  })

  it('writes the editor form for a genuinely changed block, keeps the rest verbatim', () => {
    const original =
      'First paragraph stays.\n\n|a|b|\n|-|-|\n|1|2|\n\nThird paragraph stays.\n'
    // user edited the middle table cell 1→9; editor reflows (pads) it
    const next =
      'First paragraph stays.\n\n| a | b |\n| - | - |\n| 9 | 2 |\n\nThird paragraph stays.\n'
    const out = minimalDiffWriteback(original, next, fakeReserialize)
    expect(out).toContain('First paragraph stays.')
    expect(out).toContain('Third paragraph stays.')
    expect(out).toContain('|9|2|') // only the changed cell content takes the editor form
    // unchanged prose blocks kept verbatim (no churn)
    const lines = out.split('\n')
    expect(lines[0]).toBe('First paragraph stays.')
  })

  it('keeps an edited prose paragraph (editor form) but not the untouched ones', () => {
    const original =
      'Para A long enough to matter.\n\nPara B unchanged here.\n\nPara C unchanged here.\n'
    const next =
      'Para A long enough to matter EDITED.\n\nPara B unchanged here.\n\nPara C unchanged here.\n'
    const out = minimalDiffWriteback(original, next, fakeReserialize)
    expect(out).toBe(next) // prose doesn't reflow → equals editor output anyway
    expect(out).toContain('EDITED.')
  })

  it('falls back to the editor output when reserialize is unavailable', () => {
    const original = '|a|b|\n|-|-|\n|1|2|\n'
    const next = '| a | b |\n| - | - |\n| 1 | 2 |\n'
    const out = minimalDiffWriteback(original, next, () => undefined)
    expect(out).toBe(next)
  })

  it('preserves the original trailing-newline shape', () => {
    const original = 'one\n\ntwo' // no trailing newline
    const next = 'one\n\ntwo\n' // editor added one
    const out = minimalDiffWriteback(original, next, fakeReserialize)
    expect(out.endsWith('two')).toBe(true)
    expect(out.endsWith('two\n')).toBe(false)
  })
})

// Cell-level table merge (task 60). The space-before-marker trim lives in Lute's
// parser, so an EDIT to one cell reflows the WHOLE table block and silently drops
// `x **y**` → `x**y**` in cells the user never touched. Block-level matching can't
// help (the block legitimately changed), so we recurse one level: keep the ORIGINAL
// bytes of rows/cells that are semantically unchanged, take the editor form only for
// the cells that actually changed.
describe('mergeTableBlock (task 60 — cell-level preservation)', () => {
  it('preserves the space before a marker in an UNCHANGED row when another row is edited', () => {
    const original = '| a | b |\n| - | - |\n| x **y** | keep |\n| p | q |'
    // user edits the last row p→P; the editor trims ` **` everywhere on save
    const next = '| a | b |\n| - | - |\n| x**y** | keep |\n| P | q |'
    const out = mergeTableBlock(original, next, fakeReserialize)
    expect(out).toContain('x **y**') // untouched row keeps its space verbatim
    expect(out).toContain('| P | q |') // edited row takes the editor form
  })

  it('preserves an unchanged CELL even when a SIBLING cell in the same row is edited', () => {
    const original = '| a | b |\n| - | - |\n| x **y** | keep |'
    // user edits cell-1 keep→KEEP (same row as the marker-space cell-0)
    const next = '| a | b |\n| - | - |\n| x**y** | KEEP |'
    const out = mergeTableBlock(original, next, fakeReserialize)
    expect(out).toContain('x **y**') // cell-0 space preserved (cell-level, not row)
    expect(out).toContain('KEEP') // cell-1 takes the edit
  })

  it('keeps uneven row padding when a reflowed sibling is equivalent and its neighbor changes', () => {
    const original = '|  x **y**  |    keep   |'
    const next = '| x**y** | KEEP |'

    expect(mergeTableBlock(original, next, fakeReserialize)).toBe(
      '|  x **y**  |    KEEP   |',
    )
  })

  it('takes the editor form for a cell whose CONTENT genuinely changed', () => {
    const original = '| a |\n| - |\n| x **y** |'
    const next = '| a |\n| - |\n| x **z** |' // y→z is a real change (post-trim it differs)
    const reflowed = fakeReserialize(next) // what the editor actually emits
    const out = mergeTableBlock(original, reflowed, fakeReserialize)
    expect(out).toContain('x**z**') // genuinely-changed cell keeps the editor form
    expect(out).not.toContain('**y**')
  })

  it('preserves the diagnostic SUB row padding while replacing only its changed tag content', () => {
    const open = `<SUB data-note="a > b" title='Q'>`
    const close = '</SUB>'
    const original = [
      '| A | B |',
      '| --- | --- |',
      `|  ${open}**2** &amp;${close}     |    keep   |`,
      '| untouched  |  row |',
    ].join('\n')
    const expected = [
      '| A | B |',
      '| --- | --- |',
      '|  **2** &amp;     |    keep   |',
      '| untouched  |  row |',
    ].join('\n')
    const changedSource = original.replace(open, '').replace(close, '')
    const canonical = pinnedIrReserialize(changedSource)

    expect(minimalDiffWriteback(original, canonical, pinnedIrReserialize)).toBe(
      expected,
    )
  })

  it.each([
    [
      'optional borders and indentation',
      '  alpha  |  beta  ',
      '  alpha  |  BETA  ',
    ],
    ['tabs and an empty cell', '|\told\t|\t \t|', '|\tNEW\t|\t \t|'],
    ['repeated contents with two edits', '| x | x | x |', '| y | x | y |'],
    ['one escaped pipe', '|  a\\|b  |  c  |', '|  z\\|q  |  c  |'],
  ] as const)(
    'preserves raw row boundaries for %s',
    (_name, original, next) => {
      expect(mergeTableBlock(original, next, (block) => block)).toBe(next)
    },
  )

  it.each([
    [
      'multiple backslashes before a pipe',
      '| a\\\\|b | c |',
      '| z\\\\|q | c |',
    ],
    ['a terminal escaped pipe', '| a\\|', '| b |'],
  ] as const)(
    'falls back for ambiguous raw row boundaries: %s',
    (_name, original, next) => {
      expect(mergeTableBlock(original, next, (block) => block)).toBe(next)
    },
  )

  it('falls back to the editor output when the table shape changes (row added)', () => {
    const original = '| a |\n| - |\n| x **y** |'
    const next = '| a |\n| - |\n| x**y** |\n| new |'
    const out = mergeTableBlock(original, next, fakeReserialize)
    expect(out).toBe(next) // differing row counts → no safe cell mapping
  })

  it('falls back when the column count differs', () => {
    const original = '| a | b |\n| - | - |\n| x **y** | z |'
    const next = '| a |\n| - |\n| x**y** |'
    const out = mergeTableBlock(original, next, fakeReserialize)
    expect(out).toBe(next)
  })

  it('is wired into minimalDiffWriteback: editing one cell keeps sibling rows intact', () => {
    const original =
      'Intro.\n\n| a | b |\n| - | - |\n| x **y** | keep |\n| p | q |\n\nOutro.\n'
    const next =
      'Intro.\n\n| a | b |\n| - | - |\n| x**y** | keep |\n| P | q |\n\nOutro.\n'
    const out = minimalDiffWriteback(original, next, fakeReserialize)
    expect(out).toContain('Intro.')
    expect(out).toContain('Outro.')
    expect(out).toContain('x **y**') // table block recursed: untouched row kept
    expect(out).toContain('| P | q |') // edited row reflowed
  })
})

describe('isSemanticNoop (task 61 v2 Layer 1)', () => {
  // Fake WHOLE-DOC reserialize: collapses a loose bullet list to tight (models the IR
  // round-trip's lossy loose→tight, proven on the real Lute blob) and trims trailing
  // newlines. Idempotent, so reserialize(reserialize(x)) === reserialize(x).
  const rt = (md: string): string => {
    let prev = ''
    let s = md
    while (s !== prev) {
      prev = s
      s = s.replace(/^(- .*)\n\n(?=- )/gm, '$1\n')
    }
    return s.replace(/\n+$/, '')
  }

  it('detects an identical document as a no-op', () => {
    const d = '# H\n\ntext\n'
    expect(isSemanticNoop(d, d, rt)).toBe(true)
  })

  it('detects a reverted LOOSE list as a no-op despite the lossy round-trip', () => {
    // The dirty-after-undo case: disk has a hand-written loose list; the editor's
    // output after undo is the tight canonical form. Bytes differ, but both sides
    // collapse identically under reserialize → still a no-op → baseline restored.
    const baseline = '- a\n\n- b\n\n- c\n'
    const next = rt(baseline) // editor output (tight canonical)
    expect(next).not.toEqual(baseline) // bytes genuinely differ
    expect(isSemanticNoop(baseline, next, rt)).toBe(true)
  })

  it('returns false for a genuine edit', () => {
    expect(isSemanticNoop('- a\n\n- b\n', '- a\n\n- B\n', rt)).toBe(false)
  })

  it('ignores trailing-newline-only differences', () => {
    expect(isSemanticNoop('text', 'text\n\n', rt)).toBe(true)
  })

  it('returns false (safe fallback) when reserialize is unavailable (cold Lute)', () => {
    expect(isSemanticNoop('a', 'a', () => undefined)).toBe(false)
  })
})

describe('applyExplicitBlock (task 390 — forcing one deliberate block)', () => {
  // A "reserialize" that mimics the one property this feature turns on: GFM autolinks a bare URL,
  // so `https://x` and `[https://x](https://x)` are the SAME document. Proven against our pinned
  // Lute (both round-trip to the bracketed form); modelled here so the unit test needs no Lute.
  const autolink = (block: string) =>
    block.replace(
      /(^|[^([])(https:\/\/\S+)/g,
      (_m, pre, url) => `${pre}[${url}](${url})`,
    )

  const doc =
    '# Links\n\nSee https://example.com/a for details.\n\nUntouched *text* here.\n'

  it('writes the explicit form even though it is semantically a no-op', () => {
    const out = applyExplicitBlock(
      doc,
      'See [https://example.com/a](https://example.com/a) for details.',
      autolink,
    )
    expect(out).toContain(
      'See [https://example.com/a](https://example.com/a) for details.',
    )
  })

  it('leaves every other byte of the document alone', () => {
    // The whole reason this is a one-block operation rather than "write the editor's output":
    // blocks the user never touched must keep their exact bytes, blank lines included.
    const out = applyExplicitBlock(
      doc,
      'See [https://example.com/a](https://example.com/a) for details.',
      autolink,
    )
    expect(out.startsWith('# Links\n\n')).toBe(true)
    expect(out).toContain('\n\nUntouched *text* here.\n')
    expect(out.split('\n\n').length).toBe(doc.split('\n\n').length)
  })

  it('is a no-op when the block is already in the explicit form', () => {
    const already = '# Links\n\nSee [https://x](https://x) now.\n'
    expect(
      applyExplicitBlock(already, 'See [https://x](https://x) now.', autolink),
    ).toBe(already)
  })

  it('replaces only the FIRST canonical match', () => {
    // Two paragraphs can mean the same thing; only the one the user acted on may change, and
    // without position information the first match is the only defensible choice.
    const twice =
      'See https://example.com/a here.\n\nSee https://example.com/a here.\n'
    const out = applyExplicitBlock(
      twice,
      'See [https://example.com/a](https://example.com/a) here.',
      autolink,
    )
    expect(out.match(/\[https:\/\/example\.com\/a\]/g)?.length).toBe(1)
    expect(out).toContain('\n\nSee https://example.com/a here.\n')
  })

  it('does nothing when no block matches', () => {
    expect(
      applyExplicitBlock(doc, 'A block from another document.', autolink),
    ).toBe(doc)
  })

  it('does nothing when reserialization is unavailable (cold Lute)', () => {
    // Same contract as the rest of the write-back: undefined means "cannot decide", and the
    // safe answer is to leave the document as the normal minimization produced it.
    expect(
      applyExplicitBlock(
        doc,
        'See [https://example.com/a](https://example.com/a) for details.',
        () => undefined,
      ),
    ).toBe(doc)
  })
})

// Task 673: after an exact action (for example Format Table) the document holds bytes that the
// clean baseline does not. The current host text is passed as `preferred` so that those bytes
// win over the baseline's, wherever the editor output still matches them.
describe('minimalDiffWriteback preferred host source (Task 673)', () => {
  const unformattedTable =
    '| Name | Value |\n|:--|--:|\n| cellone |   2 |\n| celltwo| 30 |'
  const baseline = `editword paragraph before the table\n\n${unformattedTable}\n\nturnword paragraph after the table\n`

  it('keeps the host bytes of a neutral exact result when typing elsewhere (pinned Lute)', () => {
    const formatted = pinnedIrReserialize(unformattedTable).replace(/\n+$/, '')
    // Guard: the instrument only means something when the two table forms differ in bytes but
    // reserialize to the same editor output.
    expect(formatted).not.toBe(unformattedTable)
    expect(pinnedIrReserialize(formatted).replace(/\n+$/, '')).toBe(formatted)
    const host = `editword paragraph before the table\n\n${formatted}\n\nturnword paragraph after the table\n`
    const typed = host.replace('editword', 'edixtword')
    const out = minimalDiffWriteback(baseline, typed, pinnedIrReserialize, host)
    expect(out).toBe(typed)
  })

  it('without a preferred source the baseline bytes still win (today)', () => {
    const formatted = pinnedIrReserialize(unformattedTable).replace(/\n+$/, '')
    const typed = `edixtword paragraph before the table\n\n${formatted}\n\nturnword paragraph after the table\n`
    const out = minimalDiffWriteback(baseline, typed, pinnedIrReserialize)
    expect(out).toBe(
      `edixtword paragraph before the table\n\n${unformattedTable}\n\nturnword paragraph after the table\n`,
    )
  })

  it('keeps the host padding of unchanged rows when one table cell is edited', () => {
    const formatted = pinnedIrReserialize(unformattedTable).replace(/\n+$/, '')
    const host = `intro\n\n${formatted}\n\noutro\n`
    const editedTable = formatted.replace('cellone', 'celloneX')
    const typed = `intro\n\n${editedTable}\n\noutro\n`
    const out = minimalDiffWriteback(
      `intro\n\n${unformattedTable}\n\noutro\n`,
      typed,
      pinnedIrReserialize,
      host,
    )
    // The untouched row keeps the formatted padding from the host, not the baseline's.
    const keptRow = formatted.split('\n').find((row) => row.includes('celltwo'))
    expect(keptRow).toBeDefined()
    expect(out).toContain(keptRow as string)
  })

  it('does not bring back padding that a native Undo removed from the host', () => {
    const formatted = pinnedIrReserialize(unformattedTable).replace(/\n+$/, '')
    // The host holds the unpadded table again; the editor still shows the formatted one.
    const host = baseline
    const typed = `edixtword paragraph before the table\n\n${formatted}\n\nturnword paragraph after the table\n`
    const out = minimalDiffWriteback(baseline, typed, pinnedIrReserialize, host)
    expect(out).toContain(unformattedTable)
    expect(out).not.toContain(formatted)
  })

  it('pairs repeated identical blocks left to right in each source', () => {
    const host = 'same\n\nsame\n\nSAME\n'
    const baselineText = 'same\n\nsame\n\nsame\n'
    const out = minimalDiffWriteback(
      baselineText,
      'same\n\nsame\n\nSAME\n',
      (block) => (block.toLowerCase() === 'same' ? 'same' : undefined),
      host,
    )
    expect(out).toBe('same\n\nsame\n\nSAME\n')
  })

  it('takes the trailing-newline shape of the preferred source', () => {
    const out = minimalDiffWriteback(
      'one\n\ntwo\n',
      'one\n\ntwo!\n',
      (b) => b,
      'one\n\ntwo',
    )
    expect(out.endsWith('two!')).toBe(true)
    expect(out.endsWith('\n')).toBe(false)
  })
})

// Task 704, Decision D1 and Decisions Q1 and Q3: a `|` between the backticks of a code span in a
// table row is part of the code span. The write-back must keep the SOURCE bytes of every row and
// every code span the user did not change (a bare `|` stays bare, `\|` stays `\|`), and write a
// code span the user typed or changed with a bare `|`.
//
// The reserialize callback is the host's own `reserializeMarkdown` (pre-escape and the Lute patch
// included), the callback production passes to `minimalDiffWriteback`, so these cases do not change
// when the implementation moves the patch. It needs the built Lute artifact (`node build.mjs`).
describe('minimalDiffWriteback keeps code-span pipe bytes (task 704)', () => {
  const ROOT = fileURLToPath(new URL('../..', import.meta.url))
  const LUTE_BUILT = isLuteArtifactBuilt(ROOT)
  if (!LUTE_BUILT) warnLuteArtifactMissing('minimal-diff code-span pipes', ROOT)

  const ORIGINAL = fs.readFileSync(
    'test/vscode-e2e/fixtures/table-code-pipes.md',
    'utf8',
  )
  const CODE_BARE = '`Add | Enter | EnterAt | Leave | LeaveActive | LeaveAll`'
  const CODE_ESCAPED =
    '`Add \\| Enter \\| EnterAt \\| Leave \\| LeaveActive \\| LeaveAll`'
  // One warm-up for both groups below; the groups are skipped when the artifact is missing.
  beforeAll(async () => {
    if (!LUTE_BUILT) return
    prewarmLute(ROOT)
    await waitForLuteWarm()
  })
  const hostReserialize = (block: string) => reserializeMarkdown(ROOT, block)
  // What the editor reports after the user edited `source`: the host's canonical rendering of it.
  const editorOutput = (source: string) => {
    const out = reserializeMarkdown(ROOT, source)
    if (out === undefined) throw new Error('Lute is not warm')
    return out
  }

  describe.skipIf(!LUTE_BUILT)('with the host Lute', () => {
    it('keeps the I57 and E1 bytes when a cell of another row is edited', () => {
      const edited = ORIGINAL.replace('| I56 |', '| QI56 |')
      const written = minimalDiffWriteback(
        ORIGINAL,
        editorOutput(edited),
        hostReserialize,
      )
      expect(written).toBe(edited)
    })

    // T4 wysiwyg (task 704): the WYSIWYG serializer pads the table differently from the IR one, so the
    // table block has no whole-block match; the edited paragraph before it must not stop the cell merge.
    it('merges a re-padded table after an edited block before it, keeping the source bytes', () => {
      const edited = ORIGINAL.replace(
        'TYPE-HERE anchor paragraph.',
        'TYPE-HERE anchor paragraph.Q',
      )
      const next = editorOutput(edited).replace('| Id  |', '| Id      |')
      expect(next).not.toBe(editorOutput(edited))
      const written = minimalDiffWriteback(ORIGINAL, next, hostReserialize)
      expect(written).toBe(edited)
    })

    it('keeps the I57 bytes when a block outside the table is edited', () => {
      const edited = ORIGINAL.replace(
        'TYPE-HERE anchor paragraph.',
        'TYPE-HERE anchor paragraph.Q',
      )
      const written = minimalDiffWriteback(
        ORIGINAL,
        editorOutput(edited),
        hostReserialize,
      )
      expect(written).toBe(edited)
    })

    // Decision Q1: Source mode shows the host's pre-escaped text (code-span pipes as `\|`) and
    // posts it back as it is; the write-back restores the source form of the spans it did not change.
    // The edit is AFTER the table: the table-cell merge only runs when every block before the table
    // matched its source block (an existing limit of the next-unconsumed-slot pairing).
    it('keeps the original bytes when the next text is the Source-mode (escaped) form', () => {
      const edited = ORIGINAL.replace(
        'Closing paragraph.',
        'Closing paragraph.Q',
      )
      const svShaped = edited.replace(CODE_BARE, CODE_ESCAPED)
      expect(svShaped).not.toBe(edited)
      expect(minimalDiffWriteback(ORIGINAL, svShaped, hostReserialize)).toBe(
        edited,
      )
    })

    it('keeps the bare pipes of an unchanged code span when another cell of its row is edited', () => {
      const edited = ORIGINAL.replace('| I57 |', '| QI57 |')
      const written = minimalDiffWriteback(
        ORIGINAL,
        editorOutput(edited),
        hostReserialize,
      )
      expect(written).toBe(edited)
    })

    it('keeps the escaped pipe of an unchanged code span when another cell of its row is edited', () => {
      const edited = ORIGINAL.replace('| E1 |', '| QE1 |')
      const written = minimalDiffWriteback(
        ORIGINAL,
        editorOutput(edited),
        hostReserialize,
      )
      expect(written).toBe(edited)
    })

    // Decision Q3: a changed code span goes on with the bare `|` its source cell uses.
    it('writes a changed code span of the I57 row with bare pipes and keeps its other cells', () => {
      const edited = ORIGINAL.replace(
        CODE_BARE,
        `${CODE_BARE.slice(0, -1)} | X\``,
      )
      const written = minimalDiffWriteback(
        ORIGINAL,
        editorOutput(edited),
        hostReserialize,
      )
      expect(written).toBe(edited)
    })

    it('writes a code span typed into a cell with an escaped pipe (Task 726)', () => {
      const original = '| a | b |\n|---|---|\n| x | y |\n'
      const typed = '| a | b |\n|---|---|\n| `p | q` | y |\n'
      const written = minimalDiffWriteback(
        original,
        editorOutput(typed),
        hostReserialize,
      )
      expect(written).toBe(typed.replace('p | q', 'p \\| q'))
    })
  })

  // `cellRT` reserializes one cell inside a one-column table to compare two cells by meaning. It used
  // to turn every `|` of the cell into `\|`, which doubled the backslash of a cell that already held
  // `\|`. Under D1 the cell text goes in as the source wrote it.
  describe.skipIf(!LUTE_BUILT)('cellRT input', () => {
    it('does not double-escape a cell that already holds a backslash-pipe', () => {
      const original = '| a | b |\n|---|---|\n| ` x \\| y ` | c |'
      const next = '| a | b |\n|---|---|\n| `x \\| y` | c |'
      const spy = vi.fn(hostReserialize)
      const merged = mergeTableBlock(original, next, spy)
      expect(spy).toHaveBeenCalled()
      for (const [arg] of spy.mock.calls) expect(arg).not.toContain('\\\\|')
      // Lute strips the padding space of a code span, so the two cells mean the same: the row keeps its source bytes.
      expect(merged).toBe(original)
    })

    it('passes a bare code-span pipe to the one-column table as written', () => {
      const original = '| a | b |\n|---|---|\n| ` x | y ` | c |'
      const next = '| a | b |\n|---|---|\n| `x \\| y` | c |'
      const spy = vi.fn(hostReserialize)
      const merged = mergeTableBlock(original, next, spy)
      expect(merged).toBe(original)
      const cellCalls = spy.mock.calls
        .map(([arg]) => arg)
        .filter((arg) => arg.startsWith('| `'))
      expect(cellCalls.length).toBeGreaterThan(0)
      for (const arg of cellCalls) expect(arg).not.toContain('\\\\|')
    })
  })
})

describe('front-matter separator (Task 742)', () => {
  const ROOT = fileURLToPath(new URL('../..', import.meta.url))
  const LUTE_BUILT = isLuteArtifactBuilt(ROOT)
  if (!LUTE_BUILT) warnLuteArtifactMissing('front-matter separator', ROOT)
  beforeAll(async () => {
    if (!LUTE_BUILT) return
    prewarmLute(ROOT)
    await waitForLuteWarm()
  })
  const lute = (block: string) => reserializeMarkdown(ROOT, block)
  const FRONT = '---\ntitle: x # kept\n\ntags: [a]\n---'
  const NEXT_BLOCKS = {
    heading: '# Title\n\nBody.',
    paragraph: 'Body.',
    table: '| a | b |\n|---|---|\n| 1 | 2 |\n\nBody.',
    list: '- one\n- two\n\nBody.',
    fence: '```js\na\n\nb\n```\n\nBody.',
  }
  const GAPS = ['\n', '\n\n', '\n\n\n\n']
  // What the editor posts after `Body.` became `Body.Q`.
  const posted = (source: string) => {
    const out = lute(source.replace('Body.', 'Body.Q'))
    if (out === undefined) throw new Error('Lute is not warm')
    return out
  }

  describe.skipIf(!LUTE_BUILT)('with the host Lute', () => {
    for (const [name, body] of Object.entries(NEXT_BLOCKS)) {
      for (const gap of GAPS) {
        for (const eol of ['\n', '\r\n']) {
          it(`keeps the source gap ${JSON.stringify(gap)} before a ${name} (${JSON.stringify(eol)})`, () => {
            const source = `${FRONT}${gap}${body}\n`.replace(/\n/g, eol)
            const edited = source.replace('Body.', 'Body.Q')
            // VS Code writes one line ending per document, so the comparison ignores `\r`.
            const written = minimalDiffWriteback(source, posted(source), lute)
            const lf = (s: string) => s.replace(/\r\n/g, '\n')
            expect(lf(written)).toBe(lf(edited))
            expect(lf(keepFrontMatter(source, posted(source), lute))).toMatch(
              lf(`${FRONT}${gap}`),
            )
          })
        }
      }
    }

    it('keeps a blank line added or changed in the Source pane', () => {
      const tight = `${FRONT}\n# Title\n\nBody.\n`
      const added = `${FRONT}\n\n# Title\n\nBody.Q\n`
      expect(minimalDiffWriteback(tight, added, lute)).toBe(added)
      expect(minimalDiffWriteback(added, `${FRONT}\n\n\n# Title\n`, lute)).toBe(
        `${FRONT}\n\n\n# Title\n`,
      )
    })

    it('restores a blank line removed in the Source pane, which reads like Lute output', () => {
      const source = `${FRONT}\n\n# Title\n\nBody.\n`
      const removed = `${FRONT}\n# Title\n\nBody.Q\n`
      expect(minimalDiffWriteback(source, removed, lute)).toBe(
        source.replace('Body.', 'Body.Q'),
      )
    })

    it('keeps the front-matter gap next to an exact host source (Task 673)', () => {
      const source = `${FRONT}\n\n| a |\n|---|\n| 1 |\n\nBody.\n`
      const formatted = source.replace('|---|', '| - |')
      expect(
        minimalDiffWriteback(source, posted(source), lute, formatted),
      ).toBe(formatted.replace('Body.', 'Body.Q'))
    })

    it('writes edited front matter and keeps the gap after it', () => {
      const source = `${FRONT}\n\n# Title\n`
      const next = `${FRONT.replace('title: x', 'title: y')}\n# Title\n`
      expect(minimalDiffWriteback(source, next, lute)).toBe(
        source.replace('title: x', 'title: y'),
      )
    })

    it('does not read thematic breaks that Lute writes as `---` as front matter', () => {
      const source = '***\n\n1. alpha\n2. beta\n\n***\n\nBody.\n'
      const next = posted(source)
      expect(next.startsWith('---\n')).toBe(true)
      expect(minimalDiffWriteback(source, next, lute)).toBe(
        source.replace('Body.', 'Body.Q'),
      )
      expect(keepFrontMatter(source, next, lute)).toBe(next)
    })

    it('keeps the editor text when front matter was added or removed', () => {
      const added = `${FRONT}\n# Title\n`
      expect(minimalDiffWriteback('# Title\n', added, lute)).toBe(added)
      expect(minimalDiffWriteback(added, '# Title\n', lute)).toBe('# Title\n')
    })
  })

  it('restores the source gap for a single line break without asking Lute', () => {
    // The WYSIWYG serializer writes one line break before a table too, unlike the IR one.
    const cold = vi.fn(() => undefined)
    const source = `${FRONT}\n\n| a |\n|---|\n| 1 |\n`
    const next = `${FRONT}\n| a |\n|---|\n| 2 |\n`
    const expected = source.replace('| 1 |', '| 2 |')
    expect(keepFrontMatter(source, next, cold)).toBe(expected)
    expect(cold).not.toHaveBeenCalled()
    expect(minimalDiffWriteback(source, next, cold)).toBe(expected)
  })

  it('keeps a longer editor gap when Lute cannot answer', () => {
    const next = `${FRONT}\n\n# Title!\n`
    expect(keepFrontMatter(`${FRONT}\n# Title\n`, next, () => undefined)).toBe(
      next,
    )
  })
})

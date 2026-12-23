// Task 735 — the pure slice plan of the sliced open (diagrams/sliced-render.ts renders it).
//
// The plan cuts the markdown into top-level units whose renders, joined, equal the render of the
// whole text (proven with the real Lute in test/backend/slice-plan-lute.test.ts). A cut is placed
// only before the first non-blank line after blank lines, and only where no construct continues
// across that blank: fenced code, math blocks, HTML blocks 1-5, list runs, indented code and front
// matter are never cut, and a line that may belong to the block above (a setext or thematic line)
// stays with it. Merging is always safe (the same text renders the same); only a wrong cut can change
// the DOM, so every doubtful case merges, and a text with link-reference or footnote definitions
// (`]:` or `[^`) or a `[toc]` block is not sliced at all: their renders depend on the whole text.
//
// Large tables are split into row groups. Each group renders as header, delimiter and its rows; the
// builder keeps the first group's table and moves only the later groups' body rows into it.

/** A unit of top-level blocks, rendered as one Lute call. */
interface BlockUnit {
  kind: 'blocks'
  text: string
}

/** A table split into row groups; `head + rows.join('') + tail === text`. */
export interface TableUnit {
  kind: 'table'
  text: string
  /** The header and delimiter lines, with their line ends. */
  head: string
  /** Consecutive runs of whole body-row lines. */
  rows: string[]
  /** Blank lines after the last row. */
  tail: string
}

export type SliceUnit = BlockUnit | TableUnit

export type SlicePlan =
  | { kind: 'whole'; reason: 'defs' | 'toc' | 'ambiguous' }
  | { kind: 'sliced'; units: SliceUnit[] }

export interface SlicePlanOptions {
  /** Pack blocks into units up to this many characters (one block may be larger). */
  maxUnitChars?: number
  /** A table above `maxUnitChars` is split into row groups of at most this many characters... */
  rowGroupChars?: number
  /** ...and at most this many rows. */
  rowGroupRows?: number
}

// About 4 KB per Lute call: 11 to 18 ms warm (util/stream-chunk.ts bench).
export const SLICE_UNIT_CHARS = 4_000
// The first calls of an open run before the engine has optimized Lute: 4,000 characters of table rows
// took 75 to 110 ms there. Units are half as large over the first part of the text.
const WARM_UP_CHARS = 12_000
// Appending 50 table rows to a laid-out table cost 9-26 ms with layout forced (Task 735).
const ROW_GROUP_ROWS = 50

// CommonMark's blank line: only space, tab (and the CR of a CRLF line end). JS `trim()` would also
// accept U+00A0 or U+2003, which CommonMark treats as text (review finding C2).
const BLANK = /^[ \t\r]*$/
const LIST_MARKER = /^(?: {0,3}> ?)* {0,3}(?:[-+*]|\d{1,9}[.)])(?:[ \t]|\r?$)/
// A line that continues a list item or a quote after a blank line.
const LIST_CONTINUATION = /^(?: {2,}|\t| {0,3}>)/
// Four columns of indent: indented code, or the continuation of something above.
const INDENTED = /^(?: {4}| {0,3}\t)/
// A setext underline or a thematic break may close or follow the block above; never cut before it.
const MERGES_UP =
  /^ {0,3}(?:(?:-[ \t]*){3,}|(?:\*[ \t]*){3,}|(?:_[ \t]*){3,}|=+[ \t]*)\r?$/
const FENCE_OPEN = /^ {0,3}(`{3,}|~{3,})/
const MATH_OPEN = /^ {0,3}\$\$/
const MATH_ONE_LINE = /^ {0,3}\$\$.*\$\$[ \t\r]*$/
const MATH_CLOSE = /\$\$[ \t\r]*$/
// HTML blocks 1-5 end at their own closer, not at a blank line.
const HTML_BLOCKS: ReadonlyArray<readonly [RegExp, RegExp]> = [
  [
    /^ {0,3}<(?:script|pre|style|textarea)(?:[ \t>]|\r?$)/i,
    /<\/(?:script|pre|style|textarea)>/i,
  ],
  [/^ {0,3}<!--/, /-->/],
  [/^ {0,3}<\?/, /\?>/],
  [/^ {0,3}<![A-Za-z]/, />/],
  [/^ {0,3}<!\[CDATA\[/, /\]\]>/],
]
const FRONT_MATTER = /^(---|\+\+\+)[ \t]*\r?\n/
const TOC = /^ {0,3}\[toc\][ \t\r]*$/im
const TABLE_ROW = /^ {0,3}\|/
const TABLE_DELIMITER =
  /^ {0,3}\|?[ \t]*:?-+:?[ \t]*(?:\|[ \t]*:?-+:?[ \t]*)*\|?[ \t]*\r?$/

/** The text split into lines, each keeping its `\n`; joins back to the text exactly. */
function splitLines(text: string): string[] {
  return text.match(/[^\n]*\n|[^\n]+$/g) ?? []
}

const content = (raw: string): string => raw.replace(/\n$/, '')

/** The end of the front matter block (line index after its closer), or 0 when there is none. */
function frontMatterEnd(text: string, lines: string[]): number {
  const open = FRONT_MATTER.exec(text)
  if (!open) return 0
  const closer = new RegExp(`^\\${open[1][0]}{3}[ \\t\\r]*$`)
  let index = 1
  while (index < lines.length && !closer.test(content(lines[index]))) index++
  return Math.min(index + 1, lines.length)
}

interface ScanState {
  fence: string | null
  math: boolean
  html: RegExp | null
  inList: boolean
  /** The content column of the open top-level list item; null outside one. Every line indented at
   *  least that far belongs to the item, with its fences, math and HTML. */
  itemColumn: number | null
  /** Whether the line above is a paragraph's, so that a marker line may be its continuation. */
  afterText: boolean
  /** It is unknown whether the item above is still open, so an indented opener is ambiguous. */
  doubt: boolean
}

/** The plan cannot tell where a block ends; the document renders whole. */
class AmbiguousBlocks extends Error {}

const LIST_ITEM = /^( {0,3})([-+*]|\d{1,9}[.)])([ \t]*)([^\n]*)$/

/** The column after `text`, with tab stops of four. */
function columnAfter(text: string): number {
  let column = 0
  for (const char of text) column += char === '\t' ? 4 - (column % 4) : 1
  return column
}

const indentOf = (line: string): number =>
  columnAfter(/^[ \t]*/.exec(line)?.[0] ?? '')

/** The content column of the item that `line` opens, or null when it opens none. */
function itemColumnOf(line: string): number | null {
  const match = MERGES_UP.test(line) ? null : LIST_ITEM.exec(line)
  if (!match) return null
  const [, indent, marker, gap, rest] = match
  if (gap === '' && BLANK.test(rest) === false) return null
  const markerEnd = columnAfter(indent + marker)
  const width = columnAfter(indent + marker + gap) - markerEnd
  // An empty item, or content that starts as indented code: one column after the marker.
  return BLANK.test(rest) || width > 4 ? markerEnd + 1 : markerEnd + width
}

const opensConstruct = (line: string): boolean =>
  FENCE_OPEN.test(line) ||
  MATH_OPEN.test(line) ||
  HTML_BLOCKS.some(([open]) => open.test(line))

/** Track the list item around `line`; true when the line is inside one and needs no other scan. */
function scanItem(
  line: string,
  state: ScanState,
  afterBlank: boolean,
): boolean {
  if (state.itemColumn !== null && indentOf(line) >= state.itemColumn)
    return true
  const column = itemColumnOf(line)
  if (column !== null) {
    // Only a bullet or `1.` with content may interrupt a paragraph.
    const interrupts = /^ {0,3}(?:[-+*]|1[.)])[ \t]+[^ \t\r]/.test(line)
    state.doubt =
      state.itemColumn === null && state.afterText && !afterBlank && !interrupts
    state.itemColumn = state.doubt ? null : column
    state.afterText = state.doubt
    return !state.doubt || !opensConstruct(line)
  }
  const wasInItem = state.itemColumn !== null
  state.itemColumn = null
  const opener = opensConstruct(line)
  const indented = /^[ \t]/.test(line)
  if (opener && indented && state.doubt) throw new AmbiguousBlocks()
  if (opener || (afterBlank && !indented)) state.doubt = false
  // Without a blank line this line may lazily continue the item's paragraph, which stays open then.
  else if (wasInItem && !afterBlank) state.doubt = true
  state.afterText = true
  return false
}

/** Continue an open fence, math or HTML block over `line`; false when none is open. */
function continueOpen(line: string, state: ScanState): boolean {
  if (state.fence) {
    const close = /^ {0,3}(`{3,}|~{3,})[ \t\r]*$/.exec(line)
    const fence = state.fence
    if (close && close[1][0] === fence[0] && close[1].length >= fence.length)
      state.fence = null
    return true
  }
  if (state.math) {
    if (MATH_CLOSE.test(line)) state.math = false
    return true
  }
  if (state.html) {
    if (state.html.test(line)) state.html = null
    return true
  }
  return false
}

/** Advance the open-construct state over one non-blank line of the current block. */
function scanLine(line: string, state: ScanState, afterBlank: boolean): void {
  if (continueOpen(line, state)) return
  if (LIST_MARKER.test(line)) state.inList = true
  if (scanItem(line, state, afterBlank)) return
  const fence = FENCE_OPEN.exec(line)
  if (fence) {
    state.fence = fence[1]
    return
  }
  if (MATH_OPEN.test(line)) {
    if (!MATH_ONE_LINE.test(line)) state.math = true
    return
  }
  for (const [open, close] of HTML_BLOCKS) {
    if (!open.test(line)) continue
    if (!close.test(line.replace(open, ''))) state.html = close
    return
  }
}

/** Whether a blank-line gap before `line` may end the current block. */
function mayCutBefore(line: string, state: ScanState): boolean {
  if (INDENTED.test(line) || MERGES_UP.test(line)) return false
  if (state.inList && (LIST_MARKER.test(line) || LIST_CONTINUATION.test(line)))
    return false
  return true
}

/** Top-level blocks of `text`; they join back to `text` exactly. */
export function topLevelBlocks(text: string): string[] {
  const lines = splitLines(text)
  const blocks: string[] = []
  const start = frontMatterEnd(text, lines)
  let current = lines.slice(0, start).join('')
  const state: ScanState = {
    fence: null,
    math: false,
    html: null,
    inList: false,
    itemColumn: null,
    afterText: false,
    doubt: false,
  }
  let afterBlank = false
  for (let index = start; index < lines.length; index++) {
    const raw = lines[index]
    const line = content(raw)
    const open = state.fence !== null || state.math || state.html !== null
    if (!open && BLANK.test(line)) {
      current += raw
      afterBlank = true
      continue
    }
    if (!open && afterBlank && current !== '' && mayCutBefore(line, state)) {
      blocks.push(current)
      current = ''
      state.inList = false
      state.itemColumn = null
      state.doubt = false
    }
    scanLine(line, state, afterBlank)
    afterBlank = false
    current += raw
  }
  if (current !== '') blocks.push(current)
  return blocks
}

/** The table split of one block, or null when the block is not a plain top-level table. */
function tableUnit(
  block: string,
  groupCharsAt: (offset: number) => number,
  groupRows: number,
): TableUnit | null {
  const lines = splitLines(block)
  if (lines.length < 3) return null
  const [header, delimiter] = lines
  if (
    !TABLE_ROW.test(header) ||
    !TABLE_DELIMITER.test(content(delimiter)) ||
    !delimiter.includes('|')
  )
    return null
  let last = lines.length
  while (last > 2 && BLANK.test(content(lines[last - 1]))) last--
  const body = lines.slice(2, last)
  // Every body line must be a row in isolation: a line starting with `|` can never start another block.
  if (body.length < 2 || !body.every((line) => TABLE_ROW.test(line)))
    return null
  const rows: string[] = []
  let group = ''
  let count = 0
  let offset = 0
  for (const line of body) {
    group += line
    offset += line.length
    count++
    if (group.length >= groupCharsAt(offset) || count >= groupRows) {
      rows.push(group)
      group = ''
      count = 0
    }
  }
  if (group !== '') rows.push(group)
  if (rows.length < 2) return null
  return {
    kind: 'table',
    text: block,
    head: header + delimiter,
    rows,
    tail: lines.slice(last).join(''),
  }
}

function blocksOrNull(text: string): string[] | null {
  try {
    return topLevelBlocks(text)
  } catch (error) {
    if (error instanceof AmbiguousBlocks) return null
    throw error
  }
}

/** The plan for `text` (see the file comment). */
export function planSlices(
  text: string,
  options: SlicePlanOptions = {},
): SlicePlan {
  if (text.includes(']:') || text.includes('[^'))
    return { kind: 'whole', reason: 'defs' }
  if (TOC.test(text)) return { kind: 'whole', reason: 'toc' }
  const sizeAt = (offset: number) =>
    offset < WARM_UP_CHARS ? SLICE_UNIT_CHARS / 2 : SLICE_UNIT_CHARS
  const groupRows = options.rowGroupRows ?? ROW_GROUP_ROWS
  const units: SliceUnit[] = []
  let pending = ''
  let start = 0
  const flush = () => {
    if (pending !== '') units.push({ kind: 'blocks', text: pending })
    pending = ''
  }
  const blocks = blocksOrNull(text)
  if (!blocks) return { kind: 'whole', reason: 'ambiguous' }
  for (const block of blocks) {
    const blockStart = start
    start += block.length
    const maxChars = options.maxUnitChars ?? sizeAt(blockStart)
    const table =
      block.length > maxChars
        ? tableUnit(
            block,
            (offset) =>
              options.rowGroupChars ??
              options.maxUnitChars ??
              sizeAt(blockStart + offset),
            groupRows,
          )
        : null
    if (table) {
      flush()
      units.push(table)
      continue
    }
    if (pending !== '' && pending.length + block.length > maxChars) flush()
    pending += block
  }
  flush()
  return { kind: 'sliced', units }
}

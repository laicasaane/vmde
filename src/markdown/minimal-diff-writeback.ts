// Minimal-diff write-back (task 61).
//
// When the visual editor saves, the webview sends the full reserialized markdown
// (`vditor.getValue()`). Vditor's serialization reflows constructs the user never
// touched — table column padding, blank-line normalization, `>`-prefix spacing, … —
// so a single edit rewrites the whole file and produces a noisy git diff.
//
// This rebuilds the text to write so that every block the user did NOT actually change
// keeps its ORIGINAL bytes; only genuinely-changed blocks take Vditor's reserialized
// form. A block counts as "unchanged" iff it RESERIALIZES to the corresponding new
// block (`reserialize(originalBlock) === newBlock`): the two mean the same thing, only
// the surface bytes differ, so swapping in the original bytes is a semantic no-op and
// always safe. Any block that doesn't match — a real edit, or a context-sensitive
// block (list item, ref-using paragraph) whose isolated reserialization legitimately
// differs — falls back to the editor's output. Matching is greedy and in-order with
// consumption, so repeated identical blocks pair left-to-right.
//
// Cost note: `reserialize` is a Lute round-trip; callers should memoize it per source
// block (the original blocks don't change between edits) and gate by document size.

import { FENCE } from '../shared/md-scan'
import { restoreCodeSpanPipeForm } from '../shared/table-code-pipes'
import {
  cellsEqual,
  spliceChangedRow,
  splitRow,
} from '../shared/table-row-splice'

// Leading YAML front matter as Lute reads it: a `---` first line through the next `---` line.
// Group 1 = the block without its last line break, group 2 = the line breaks up to the next text.
const FRONT_MATTER =
  /^(---[ \t]*\r?\n(?:[^\n]*\n)*?---[ \t]*)(?:\r?(\n(?:[ \t\r]*\n)*)|$)/

interface FrontMatterSplit {
  front: string
  /** Line breaks between the front matter and the body, without `\r` or blank-line spaces. */
  gap: string
  body: string
}

function splitFrontMatter(md: string): FrontMatterSplit | null {
  const m = FRONT_MATTER.exec(md)
  if (!m) return null
  return {
    front: m[1],
    gap: (m[2] ?? '').replace(/[^\n]/g, ''),
    body: md.slice(m[0].length),
  }
}

// Task 742 — the line breaks to write between front matter and the next block. Lute drops the
// source's blank line there: both serializers join the two with ONE line break, except the IR one
// before a table, which writes a blank line. So a single line break always stands for the source
// gap, and a longer one does iff the source gap reserializes to it. Any other gap was typed in the
// Source pane and stays. Removing the blank line there looks the same as Lute's output and is
// restored, as the whole-document no-op check does when it is the only edit. Two lines of the next
// block decide its kind (a table needs its delimiter row), which keeps the round trip small for any
// block size.
function frontMatterGap(
  source: FrontMatterSplit,
  next: FrontMatterSplit,
  reserialize: (block: string) => string | undefined,
): string {
  if (!source.body || !next.body || source.gap === next.gap) return next.gap
  if (next.gap === '\n') return source.gap
  const head = next.body.split('\n', 2).join('\n')
  const probe = reserialize(`---\n---${source.gap}${head}`)
  const written = probe === undefined ? null : splitFrontMatter(probe)
  return written?.gap === next.gap ? source.gap : next.gap
}

/**
 * Task 742 — `next` with the source's front-matter bytes and the gap after them, everything else as
 * the editor sent it. For documents over the write-back's size cap, which skip block matching.
 */
export function keepFrontMatter(
  original: string,
  next: string,
  reserialize: (block: string) => string | undefined,
): string {
  const n = splitFrontMatter(next)
  const o = n && splitFrontMatter(original)
  if (!n || !o) return next
  const lf = (s: string) => s.replace(/\r/g, '')
  const front = lf(o.front) === lf(n.front) ? o.front : n.front
  return front + frontMatterGap(o, n, reserialize) + n.body
}

// Split markdown into blocks on blank lines, keeping fenced code blocks (``` / ~~~) and leading
// front matter intact even when they contain blank lines. Front matter is always a block of its
// own, also when no blank line follows it (Task 742). Separators (blank-line runs) are dropped;
// callers rejoin with a single blank line. Returns [] for whitespace-only input.
// `frontMatter: false` reads a leading `---` as text: Lute writes a thematic break `***` as `---`,
// so an editor text can look like front matter when its source has none.
export function splitBlocks(md: string, frontMatter = true): string[] {
  const leading = frontMatter ? splitFrontMatter(md) : null
  const lines = (leading ? leading.body : md).split('\n')
  const blocks: string[] = leading ? [leading.front] : []
  let cur: string[] = []
  let fence: string | null = null
  const flush = () => {
    if (cur.length) blocks.push(cur.join('\n'))
    cur = []
  }
  for (const line of lines) {
    const m = line.match(FENCE)
    if (fence) {
      cur.push(line)
      // close on a fence of the same kind (>= length is fine for our purposes)
      if (m && line.trim().startsWith(fence[0])) fence = null
      continue
    }
    if (m) {
      // opening fence — enter fenced state; the block continues until it closes
      fence = m[1][0]
      cur.push(line)
      continue
    }
    if (line.trim() === '') {
      flush()
      continue
    }
    cur.push(line)
  }
  flush()
  return blocks
}

// One text the write-back may take unchanged bytes from: its blocks, their reserialized forms
// and an in-order cursor with consumption (repeated identical blocks pair left to right).
interface ByteSource {
  blocks: string[]
  ser: (string | undefined)[]
  used: boolean[]
  from: number
}

// Build the text to write: original bytes for unchanged blocks, editor output for the
// rest. `reserialize(b)` returns the markdown `b` serializes to, or undefined if it
// can't (Lute not warm) — undefined disables matching for that block (safe: falls back
// to the new block).
//
// Task 673: `preferred` is the text the document holds right now, passed only after an exact
// action (for example Format Table) wrote bytes that `original` (the clean baseline) does not
// have. A block that matches in both takes the `preferred` bytes, so a neutral exact result
// survives later typing; a block that matches only in `original` still takes the baseline bytes.
// Without `preferred` this is the plain baseline minimization.
// biome-ignore lint/complexity/noExcessiveCognitiveComplexity: block-level diff matching for minimal on-save edits, with the Lute-unwarm fallback; pre-existing (task 469 baseline)
export function minimalDiffWriteback(
  original: string,
  next: string,
  reserialize: (block: string) => string | undefined,
  preferred?: string,
): string {
  const sourceFront = splitFrontMatter(preferred ?? original)
  const nb = splitBlocks(next, sourceFront !== null)
  const ob = splitBlocks(original)
  if (!ob.length || !nb.length) return next

  // Reserialized form of each source block (trailing newlines trimmed for compare).
  const trim = (s: string) => s.replace(/\n+$/, '')
  const source = (blocks: string[]): ByteSource => ({
    blocks,
    ser: blocks.map((b) => {
      const r = reserialize(b)
      return r === undefined ? undefined : trim(r)
    }),
    used: new Array(blocks.length).fill(false),
    from: 0,
  })
  // The preferred source goes first: it wins wherever both sources match.
  const sources: ByteSource[] = []
  if (preferred !== undefined) {
    const pb = splitBlocks(preferred)
    if (pb.length) sources.push(source(pb))
  }
  sources.push(source(ob))

  const out: string[] = []
  for (const blk of nb) {
    const key = trim(blk)
    let kept: string | undefined
    for (const src of sources) {
      let found = -1
      for (let k = src.from; k < src.blocks.length; k++) {
        if (!src.used[k] && src.ser[k] !== undefined && src.ser[k] === key) {
          found = k
          break
        }
      }
      if (found >= 0) {
        kept = src.blocks[found]
        src.used[found] = true
        src.from = found + 1
        break
      }
    }
    if (kept === undefined) {
      // No whole-block match. If this is an edited table whose source sits in the next
      // unconsumed slot, recurse one level (task 60): keep the source bytes of rows/cells
      // that are semantically unchanged so a one-cell edit can't reflow the spacing of cells
      // the user never touched.
      for (const src of sources) {
        // The source table is the first unconsumed table at or after the cursor. An edited block
        // before it (a paragraph the user typed in) matches nothing and leaves the cursor on its
        // own source slot, so requiring the table to sit exactly at the cursor made every edit
        // above a re-padded table (WYSIWYG, Task 704 T4) rewrite the whole table canonically.
        let slot = src.from
        while (
          slot < src.blocks.length &&
          (src.used[slot] || !isTableBlock(src.blocks[slot]))
        )
          slot++
        if (
          slot < src.blocks.length &&
          !src.used[slot] &&
          src.ser[slot] !== undefined &&
          isTableBlock(blk) &&
          isTableBlock(src.blocks[slot])
        ) {
          kept = mergeTableBlock(src.blocks[slot], blk, reserialize)
          src.used[slot] = true
          src.from = slot + 1
          break
        }
      }
    }
    out.push(kept ?? blk)
  }

  // Preserve the source's trailing-newline shape so the final line never churns.
  const trailing = ((preferred ?? original).match(/\n*$/) || [''])[0]
  const nextFront = sourceFront && splitFrontMatter(next)
  const written =
    nextFront && out.length > 1
      ? out[0] +
        frontMatterGap(sourceFront, nextFront, reserialize) +
        out.slice(1).join('\n\n')
      : out.join('\n\n')
  return written.replace(/\n*$/, '') + trailing
}

// Whole-document no-op test (task 61 v2, Layer 1). The user's NET edit is zero iff the
// editor's reserialized output `next` is semantically identical to the clean baseline
// (disk bytes at open / last save). Both operands go through the SAME whole-document
// reserialize, so the comparison is robust to constructs the block splitter can't handle:
// the IR round-trip is lossy for loose lists (they collapse to tight) — but BOTH sides
// collapse identically, so a reverted loose-list doc is still detected as a no-op. When
// detected, the caller restores the baseline bytes VERBATIM, so the document returns to
// disk exactly and the tab goes clean (fixes the dirty-after-undo bug). Returns false if
// reserialize is unavailable (cold Lute) — safe: the caller falls through to block-level
// minimization, which is what shipped before this layer existed.
export function isSemanticNoop(
  baseline: string,
  next: string,
  reserializeWhole: (md: string) => string | undefined,
): boolean {
  const a = reserializeWhole(baseline)
  if (a === undefined) return false
  const b = reserializeWhole(next)
  if (b === undefined) return false
  const norm = (s: string) => s.replace(/\r\n/g, '\n').replace(/\n+$/, '')
  return norm(a) === norm(b)
}

// A GFM table block: a `|`-bearing header line followed by a delimiter line whose
// cells are only `-`, `:` and spaces (e.g. `| --- | :-: |`).
function isTableBlock(block: string): boolean {
  const lines = block.split('\n')
  if (lines.length < 2) return false
  if (!lines[0].includes('|')) return false
  const delimCells = splitRow(lines[1])
  return (
    delimCells.length > 0 && delimCells.every((c) => /^:?-+:?$/.test(c.trim()))
  )
}

// The alignment flags of a delimiter row (`:` left/right presence per column),
// used to decide whether the original delimiter row can be kept verbatim.
function alignKey(cells: string[]): string {
  return cells
    .map((c) => `${c.startsWith(':') ? 'l' : ''}${c.endsWith(':') ? 'r' : ''}`)
    .join(',')
}

// Merge an edited table against its original, preserving the ORIGINAL bytes of any
// row/cell that is semantically unchanged. Returns `next` unchanged when the tables
// don't line up (different row or column counts) — the safe fallback (= today's
// behavior). A cell is "unchanged" iff it reserializes (inside a table) to the same
// thing as the editor's cell, so swapping the original text back is a semantic no-op.
export function mergeTableBlock(
  original: string,
  next: string,
  reserialize: (block: string) => string | undefined,
): string {
  const oLines = original.split('\n')
  const nLines = next.split('\n')
  if (oLines.length !== nLines.length) return next

  // Memoized per call: the cell round trip asks the reserializer for the same one-cell table
  // block repeatedly.
  const cellCache = new Map<string, string | undefined>()
  const cachedReserialize = (block: string): string | undefined => {
    if (cellCache.has(block)) return cellCache.get(block)
    const r = reserialize(block)
    cellCache.set(block, r)
    return r
  }
  const cellEq = (a: string, b: string): boolean =>
    cellsEqual(a, b, cachedReserialize)

  const mergedLines: string[] = []
  for (let r = 0; r < oLines.length; r++) {
    const oRaw = oLines[r]
    const nRaw = nLines[r]
    if (oRaw === nRaw) {
      mergedLines.push(oRaw)
      continue
    }
    const oCells = splitRow(oRaw)
    const nCells = splitRow(nRaw)
    if (oCells.length !== nCells.length) return next

    // Delimiter row (always row index 1): structural — keep the original bytes when
    // the alignment is unchanged, else take the editor's.
    if (r === 1) {
      mergedLines.push(alignKey(oCells) === alignKey(nCells) ? oRaw : nRaw)
      continue
    }

    let allKept = true
    const changed: boolean[] = []
    const cells = nCells.map((nCell, c) => {
      if (cellEq(oCells[c], nCell)) {
        changed.push(false)
        return oCells[c]
      }
      allKept = false
      changed.push(true)
      // An unchanged code span keeps its source `|` / `\|`; a changed or new one gets `\|` unless the
      // source cell writes bare pipes (Task 704 Q3, Task 726).
      return restoreCodeSpanPipeForm(oCells[c], nCell)
    })
    // Whole rows retain their original bytes. Changed rows replace only proven content spans;
    // the established canonical form remains the safe fallback for ambiguous raw boundaries.
    mergedLines.push(
      allKept
        ? oRaw
        : (spliceChangedRow(oRaw, oCells, cells, changed) ??
            `| ${cells.join(' | ')} |`),
    )
  }
  return mergedLines.join('\n')
}

// Task 390 — force ONE explicitly-changed block into the write-back.
//
// The link button turning a selected URL into `[url](url)` produces a document that is SEMANTICALLY
// IDENTICAL to what is on disk: GFM autolinks a bare `https://x`, so both sides reserialize to the
// same canonical markdown (measured against our pinned Lute). The minimal-diff write-back therefore
// classifies the edit as a no-op and keeps the original bytes — correct as a general rule, and the
// reason an edit never reflows blocks the user did not touch, but it also means a deliberate button
// press would leave the file unchanged.
//
// So the webview names the single block it changed, and only that block's bytes are replaced. Every
// other block keeps its original bytes, which is what makes this safe to apply on top of the normal
// minimization rather than instead of it.
export function applyExplicitBlock(
  text: string,
  explicitBlock: string,
  reserialize: (block: string) => string | undefined,
): string {
  const trim = (s: string) => s.replace(/\n+$/, '')
  const wanted = reserialize(explicitBlock)
  if (wanted === undefined) return text
  const target = trim(explicitBlock)
  // Walk the blocks by OFFSET rather than rejoining them: splitBlocks drops the blank-line
  // separators, so reassembling would normalise spacing the user never touched — the exact thing
  // the minimal diff exists to avoid. Replacing one slice in place leaves every byte around it.
  let cursor = 0
  for (const block of splitBlocks(text, false)) {
    const at = text.indexOf(block, cursor)
    if (at < 0) continue
    cursor = at + block.length
    // Already written in the explicit form — nothing to force.
    if (trim(block) === target) return text
    const canonical = reserialize(block)
    if (canonical === undefined || trim(canonical) !== trim(wanted)) continue
    // The FIRST canonical match only: the block is identified by meaning, and an identical
    // paragraph elsewhere in the document is not the one the user just acted on.
    return text.slice(0, at) + target + text.slice(at + block.length)
  }
  return text
}

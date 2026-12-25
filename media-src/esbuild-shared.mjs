// Shared esbuild config for importing Vditor from *source* (task 20), used by
// both the production bundle (build.mjs) and the e2e harness server (e2e/serve.mjs).
// The harnesses import main.ts's modules, so they need the exact same treatment.
//
//  - define VDITOR_VERSION   : source uses it as a `declare const` → else throws.
//  - useDefineForClassFields : false → Vditor MenuItem class-field init works.
//  - loader '.less': 'empty' : `vditor/src/index.ts` imports `index.less`; the
//                              compiled `vditor/dist/index.css` is shipped instead.
//  - stubUnusedVditorButtons : redirect 4 unused toolbar buttons to empty stubs
//                              (toolbar/index.ts imports them statically).
import { readFileSync } from 'node:fs'
import { readFile } from 'node:fs/promises'
import { fileURLToPath } from 'node:url'
import path from 'node:path'

const vditorVersion = JSON.parse(
  readFileSync(
    new URL('./node_modules/vditor/package.json', import.meta.url),
    'utf8',
  ),
).version

// The vendored Lute pin (commit + date), surfaced in the About dialogs. Read once
// here so both the fixInfoDialog patch and the build-time `define` (used by the
// VMDE About dialog in toolbar.ts) share one source of truth. null if unpinned.
let lutePin = null
try {
  lutePin = JSON.parse(
    readFileSync(new URL('./vendor/lute/source.json', import.meta.url), 'utf8'),
  )
} catch {
  lutePin = null
}

// The vendored Mermaid pin (build.mjs `syncMermaid` overwrites Vditor's bundled
// mermaid.min.js with this version — task 86). null if unpinned.
let mermaidPin = null
try {
  mermaidPin = JSON.parse(
    readFileSync(
      new URL('./vendor/mermaid/source.json', import.meta.url),
      'utf8',
    ),
  )
} catch {
  mermaidPin = null
}

// The explicit KaTeX tree replaces Vditor's bundled copy; keep all loader cache-busters on the pin.
let katexPin = null
try {
  katexPin = JSON.parse(
    readFileSync(
      new URL('./vendor/katex/source.json', import.meta.url),
      'utf8',
    ),
  )
} catch {
  katexPin = null
}

// The vendored ECharts pin (build.mjs `syncEcharts` overwrites Vditor's bundled
// echarts.min.js with this version — task 89). null if unpinned.
let echartsPin = null
try {
  echartsPin = JSON.parse(
    readFileSync(
      new URL('./vendor/echarts/source.json', import.meta.url),
      'utf8',
    ),
  )
} catch {
  echartsPin = null
}

// The vendored abcjs pin (build.mjs `syncAbcjs` overwrites Vditor's bundled
// abcjs_basic.min.js with this version — task 92). null if unpinned.
let markmapPin = null
try {
  markmapPin = JSON.parse(
    readFileSync(
      new URL('./vendor/markmap/source.json', import.meta.url),
      'utf8',
    ),
  )
} catch {
  markmapPin = null
}

let smilesDrawerPin = null
try {
  smilesDrawerPin = JSON.parse(
    readFileSync(
      new URL('./vendor/smiles-drawer/source.json', import.meta.url),
      'utf8',
    ),
  )
} catch {
  smilesDrawerPin = null
}

let abcjsPin = null
try {
  abcjsPin = JSON.parse(
    readFileSync(
      new URL('./vendor/abcjs/source.json', import.meta.url),
      'utf8',
    ),
  )
} catch {
  abcjsPin = null
}

let flowchartPin = null
try {
  flowchartPin = JSON.parse(
    readFileSync(
      new URL('./vendor/flowchart.js/source.json', import.meta.url),
      'utf8',
    ),
  )
} catch {
  flowchartPin = null
}

const stubPath = fileURLToPath(
  new URL('./src/chrome/stubs/vditor-toolbar-stubs.ts', import.meta.url),
)

export const stubUnusedVditorButtons = {
  name: 'stub-vditor-buttons',
  setup(build) {
    build.onResolve(
      { filter: /^\.\/(Br|Fullscreen|Record|Export|Help)$/ },
      (args) => {
        if (
          args.importer.replace(/\\/g, '/').includes('vditor/src/ts/toolbar')
        ) {
          return { path: stubPath }
        }
        return null
      },
    )
    build.onResolve(
      { filter: /(?:imageCaptionRender|wavedromRender)$/ },
      (args) => {
        if (args.importer.replace(/\\/g, '/').includes('vditor/src/')) {
          return { path: stubPath }
        }
        return null
      },
    )
  },
}

// Vditor's undo/index.ts does `import * as DiffMatchPatch from "diff-match-patch"`
// then `new DiffMatchPatch()`. diff-match-patch is a CommonJS module whose
// `module.exports` IS the constructor, so the ES-namespace object esbuild builds
// is NOT callable → `new` throws "is not a constructor" at runtime (undo breaks).
// The prebuilt vditor/dist hid this via its own bundler's esModuleInterop; bundling
// from source (task 20) re-exposes it. Rewrite that single import to a *default*
// import, which esbuild resolves to the CJS function-with-statics — so both
// `new DiffMatchPatch()` and `DiffMatchPatch.patch_obj`/static access work.
const DMP_IMPORT_ANCHOR = 'import * as DiffMatchPatch from "diff-match-patch";'
export function patchDmpInterop(code) {
  // Fail loud on drift like every other patch (audit 185/1a): a silent no-op here means undo
  // throws "is not a constructor" at runtime — the exact bug this patch exists to fix.
  if (!code.includes(DMP_IMPORT_ANCHOR)) {
    throw new Error(
      'patchDmpInterop: anchor not found in vditor undo/index.ts (version drift?)',
    )
  }
  return code.replace(
    DMP_IMPORT_ANCHOR,
    'import DiffMatchPatch from "diff-match-patch";',
  )
}

// Task 445 — the first click into a freshly-opened document sometimes drops the caret (present,
// collapsed, but PAINTS with zero height — task 439's exact failure mode). Root-caused by call-stack
// trace (task 445 "Round 6", 4/4 reproductions, identical every time):
// `Range.insertNode ← Undo.addCaret ← Undo.addToUndoStack ← setTimeout`. `addCaret(vditor, true)`
// serialises the caret into the ONE-TIME initial undo-stack snapshot: it clones the live Range
// (`cloneRange`), inserts a `<span class="vditor-wbr">` marker via `range.insertNode()` to bake the
// caret's position into the snapshot HTML, clones+diffs the editor, strips the marker again, then
// calls `setSelectionFocus(cloneRange)` to put the "original" caret back.
//
// The bug: `range.insertNode` on a Range anchored in a Text node SPLITS that node (DOM spec). DOM
// Ranges are LIVE, so `cloneRange`'s boundary auto-adjusts to the split, per spec, regardless of
// which Range performed the mutation — landing on the (possibly now-EMPTY) pre-split half whenever
// the original offset was AT or BEFORE the split point. Clicking near the top of a fresh document
// (offset 0 of a text run — the common case) leaves the ENTIRE original text in the second half, so
// `cloneRange` points at an empty text node. `setSelectionFocus` restores onto it: a Range that is
// validly placed and collapsed, and has a ZERO-HEIGHT client rect — a caret nothing can paint. This
// is upstream Vditor's own undo-snapshot machinery, not VMDE's init code (task 445's own probes
// ruled that out first).
//
// Fix: a stale node-and-offset pair CANNOT be made correct after the node it names has been split
// out from under it — but a character OFFSET can be re-derived against the fresh DOM regardless of
// which node the split touched, because character counts don't care where node boundaries fall. So
// capture a character offset within the editable BEFORE `insertNode` runs (this patch's first
// anchor), and after the wbr markers are stripped, restore via that offset INSTEAD of the
// stale `cloneRange` (the second anchor) — routed through the webview's own caret AUTHORITY
// (`window.__vmdeRequestCaret`, media-src/src/caret.ts's `{textOffset}` intent, ADR-0007 /
// task 446 — the exact mechanism `caret-preserve.ts` already uses for the same "every node is gone,
// only a character count survived" situation after a full `setValue()` rebuild) so a still-settling
// block gets the same re-assert-until-PAINTABLE retry as every other programmatic placement, not
// another one-shot write. Falls back to Vditor's original stale-range restore if the bridge isn't
// installed (a standalone harness loading this bundle without VMDE's own main.ts wiring),
// matching this file's other `window.__vmde*` bridges (see `LINK_GATE` below).
//
// Task 708 (same patch): a text offset is blind to element-boundary positions. After the
// marker-reveal ejection the caret sits at `(p, index + 1)`; the offset restore re-landed it in the
// closing marker text, and a `(root, k)` caret was moved into a paragraph's text and replaced any
// live intent. `Range.insertNode` splits no Text node when the container is an Element, so the raw
// endpoint stays exact. A collapsed Element-container caret is therefore captured as-is
// (`vmdeCaretElement`) and written back by `restoreUndoSnapshotCaret` (media-src/src/editing/
// caret.ts, via `window.__vmdeRestoreUndoSnapshotCaret`), which arms no intent and keeps any live one.
// Exception: a caret at or before the end of a block's leading hidden marker (IR heading `(h1, 0|1)`
// beside the `# ` marker span) is not captured; the block path keeps landing it at the content start.
//
// Task 733 / 012-21 (same patch): `insertNode` on a collapsed live Range moves the Range end past the
// marker, and removing the marker does not collapse it again. The first-key snapshot runs without
// `setFocus`, so nothing restored it: a table cell Enter then inserted its `br` into that open range,
// and the next checkpoint stored both ends as the same block offset and wrote the caret back before
// the `br`. A caret capture (`cloneRange.collapsed`) therefore collapses the live Range to its start
// right after the insert; a selection keeps its range.
const UNDO_CARET_OFFSET_DECL_ANCHOR = 'let cloneRange: Range;'
const UNDO_CARET_OFFSET_CAPTURE_ANCHOR =
  '                cloneRange = range.cloneRange();\n' +
  '                const wbrElement = document.createElement("span");\n' +
  '                wbrElement.className = "vditor-wbr";\n' +
  '                range.insertNode(wbrElement);'
const UNDO_CARET_OFFSET_RESTORE_ANCHOR =
  '        if (setFocus && cloneRange) {\n' +
  '            setSelectionFocus(cloneRange);\n' +
  '        }'
const UNDO_CLASS_ANCHOR = 'class Undo {'
export function patchUndoCaretSplitRestore(code) {
  for (const [label, anchor] of [
    ['class', UNDO_CLASS_ANCHOR],
    ['decl', UNDO_CARET_OFFSET_DECL_ANCHOR],
    ['capture', UNDO_CARET_OFFSET_CAPTURE_ANCHOR],
    ['restore', UNDO_CARET_OFFSET_RESTORE_ANCHOR],
  ]) {
    if (!code.includes(anchor)) {
      throw new Error(
        `patchUndoCaretSplitRestore: ${label} anchor not found in vditor undo/index.ts (version drift?)`,
      )
    }
  }
  return code
    .replace(
      UNDO_CLASS_ANCHOR,
      // Free function (not a class member): kept outside Undo so the class body's diff against
      // upstream stays minimal, and so it's reachable from both the decl/capture/restore anchors
      // without threading it through `this`.
      'function vmdeCaretTextOffset(root: HTMLElement, node: Node, offset: number): number {\n' +
        '    if (!root.contains(node)) {\n' +
        '        return -1;\n' +
        '    }\n' +
        '    const pre = document.createRange();\n' +
        '    pre.selectNodeContents(root);\n' +
        '    pre.setEnd(node, offset);\n' +
        '    return pre.toString().length;\n' +
        '}\n\n' +
        // Task 487 (VMDE patch): the STRUCTURAL capture that supersedes the flat offset above for
        // this call site. A document-wide character count cannot address an empty block — an empty
        // <p>/<li> contributes zero characters, so this very function computed the SAME number for
        // "caret in the blank line the user just made with Enter" as for "caret at the end of the
        // line before it", and the restore below could then only ever land on the latter (task 486's
        // user-visible "caret snaps back ~800ms after every Enter"). Naming the top-level block and
        // counting only WITHIN it is unambiguous, and it survives the `insertNode` split the same way
        // the character offset does: the wbr marker is spliced inside a block, never between blocks.
        // Consumed by media-src/src/editing/caret.ts's `{blockIndex, offsetInBlock}` intent.
        // The address is a PATH of child indices down to the caret's OWN element, not a single
        // top-level block index: inside a list the top-level block is the <ul>, so a top-level index
        // puts every <li> back into one shared character space and reproduces the very ambiguity this
        // replaces, one level down (measured — the caret still snapped back on Enter inside a list).
        // Task 609: `affinity: "backward"` marks a position INSIDE a hidden Markdown marker (the fence
        // info line, a shown marker); the resolver then keeps the marker end at a marker/content tie,
        // and every other position restores to the visible content start. A pre marker (the editable
        // code of a fence) is content, so it records none.
        'type VmdeCaretBlock = {blockPath: number[], offsetInBlock: number, affinity?: "backward"};\n\n' +
        'function vmdeCaretBlockOffset(root: HTMLElement, node: Node, offset: number): VmdeCaretBlock | null {\n' +
        '    if (!root.contains(node)) {\n' +
        '        return null;\n' +
        '    }\n' +
        '    const host = node.nodeType === Node.TEXT_NODE ? node.parentElement : (node as Element);\n' +
        '    // Do not capture an inline marker/span path: the undo snapshot re-spin may remove\n' +
        '    // that wrapper while preserving its semantic block, turning a clamped restore into\n' +
        '    // an unpaintable Range on the editable root. The nearest editable block remains\n' +
        '    // specific enough to distinguish empty paragraphs and nested list items.\n' +
        '    const block = host?.closest("p, h1, h2, h3, h4, h5, h6, li, blockquote, tr, pre, [data-block]");\n' +
        '    if (!block || block === root || !root.contains(block)) {\n' +
        '        return null;\n' +
        '    }\n' +
        '    const blockPath: number[] = [];\n' +
        '    let walk: Element | null = block;\n' +
        '    while (walk && walk !== root) {\n' +
        '        const parent: Element | null = walk.parentElement;\n' +
        '        if (!parent) {\n' +
        '            return null;\n' +
        '        }\n' +
        '        blockPath.unshift(Array.prototype.indexOf.call(parent.children, walk));\n' +
        '        walk = parent;\n' +
        '    }\n' +
        '    const pre = document.createRange();\n' +
        '    pre.selectNodeContents(block);\n' +
        '    pre.setEnd(node, offset);\n' +
        '    const result: VmdeCaretBlock = { blockPath: blockPath, offsetInBlock: pre.toString().length };\n' +
        '    const marker = host?.closest(".vditor-ir__marker");\n' +
        '    if (marker && !marker.classList.contains("vditor-ir__marker--pre")) {\n' +
        '        result.affinity = "backward";\n' +
        '    }\n' +
        '    return result;\n' +
        '}\n\n' +
        // Task 553: Undo.addCaret previously captured range.start only, silently reducing a
        // command's backward/noncollapsed selection to a caret through __vmdeRequestCaret.
        // Capture structural endpoints before the wbr split, just as the collapsed path does.
        'type VmdeCaretEndpoint = VmdeCaretBlock | {node: Node, offset: number};\n\n' +
        // Task 613: a whole-document Range (Select All's document stage) and the table block stage
        // (`selectNode(table)`) put an endpoint on the editable root itself. vmdeCaretBlockOffset
        // has no block to name there and returns null, so the whole selection capture was dropped
        // and the restore collapsed to the document start. The root survives the wbr split (the
        // marker is inserted and removed again before the restore), so its raw child offset is
        // exact; caret.ts resolves this `{node, offset}` intent and clamps the offset.
        // Task 619 (merged Task 618): an SV selection endpoint ON a newline span (Select All leaves the
        // focus at the last line's `(span, 1)`, after its `<br>`) has no block-relative text offset that
        // names it: the span's hidden `\n` is counted only past the `<br>`, so the offset resolves to
        // the end of the line text, one character short, and the restored selection drops the line break.
        // The span survives the wbr marker insert/remove (the marker is spliced beside it), so its raw
        // child offset is exact. Only the SV editable root qualifies; IR/WYSIWYG map as before.
        'function vmdeCaretSelectionEndpoint(root: HTMLElement, node: Node, offset: number): VmdeCaretEndpoint | null {\n' +
        '    if (node !== root && node.nodeType === Node.ELEMENT_NODE && (node as Element).matches(\'span[data-type="newline"]\') && root.classList.contains("vditor-sv") && root.contains(node)) {\n' +
        '        return { node: node, offset: offset };\n' +
        '    }\n' +
        '    return node === root ? { node: root, offset: offset } : vmdeCaretBlockOffset(root, node, offset);\n' +
        '}\n\n' +
        'function vmdeCaretSelectionOffsets(root: HTMLElement): {anchor: VmdeCaretEndpoint, focus: VmdeCaretEndpoint} | null {\n' +
        '    const selection = window.getSelection();\n' +
        '    if (!selection || selection.isCollapsed || !selection.anchorNode || !selection.focusNode) {\n' +
        '        return null;\n' +
        '    }\n' +
        '    const anchor = vmdeCaretSelectionEndpoint(root, selection.anchorNode, selection.anchorOffset);\n' +
        '    const focus = vmdeCaretSelectionEndpoint(root, selection.focusNode, selection.focusOffset);\n' +
        '    return anchor && focus ? {anchor: anchor, focus: focus} : null;\n' +
        '}\n\n' +
        UNDO_CLASS_ANCHOR,
    )
    .replace(
      UNDO_CARET_OFFSET_DECL_ANCHOR,
      `${UNDO_CARET_OFFSET_DECL_ANCHOR}\n        let vmdeToolbarOwnsFocus = false; // task 553 More keyboard focus\n        let vmdeCaretOffset = -1; // task 445 (VMDE patch)\n        let vmdeCaretBlock: VmdeCaretBlock | null = null; // tasks 487, 609\n        let vmdeCaretSelection: {anchor: VmdeCaretEndpoint, focus: VmdeCaretEndpoint} | null = null; // tasks 553, 613\n        let vmdeCaretElement: {node: Node, offset: number} | null = null; // task 708`,
    )
    .replace(
      UNDO_CARET_OFFSET_CAPTURE_ANCHOR,
      '                cloneRange = range.cloneRange();\n' +
        '                vmdeToolbarOwnsFocus = !!(vditor.toolbar?.element?.contains(document.activeElement));\n' +
        '                // Task 445 (VMDE patch): capture a character offset BEFORE insertNode\n' +
        '                // (below) splits range.startContainer — see the restore branch below for why.\n' +
        '                vmdeCaretOffset = vmdeCaretTextOffset(vditor[vditor.currentMode].element, range.startContainer, range.startOffset);\n' +
        '                // Task 487 (VMDE patch): the structural capture, preferred on restore.\n' +
        '                vmdeCaretBlock = vmdeCaretBlockOffset(vditor[vditor.currentMode].element, range.startContainer, range.startOffset);\n' +
        '                // Task 553: preserve both ordered endpoints before insertNode splits text.\n' +
        '                vmdeCaretSelection = vmdeCaretSelectionOffsets(vditor[vditor.currentMode].element);\n' +
        '                // Task 708: a collapsed Element-container caret is exact after insertNode. A caret at or\n' +
        "                // before the end of a block's leading hidden marker (an IR heading `(h1, 0|1)`) stays\n" +
        '                // on the block path, which lands it at the content start (task 609).\n' +
        '                vmdeCaretElement = range.collapsed && range.startContainer.nodeType === Node.ELEMENT_NODE && !(range.startOffset <= 1 && (range.startContainer.firstChild as Element | null)?.classList?.contains("vditor-ir__marker")) ? { node: range.startContainer, offset: range.startOffset } : null;\n' +
        '                const wbrElement = document.createElement("span");\n' +
        '                wbrElement.className = "vditor-wbr";\n' +
        '                range.insertNode(wbrElement);\n' +
        '                if (cloneRange.collapsed) range.collapse(true);',
    )
    .replace(
      UNDO_CARET_OFFSET_RESTORE_ANCHOR,
      '        if (setFocus && cloneRange && !vmdeToolbarOwnsFocus) {\n' +
        '            // Task 445 (VMDE patch) — restore via the offset captured above through the\n' +
        '            // caret authority; fall back to the original stale-range restore if the bridge\n' +
        "            // isn't installed. See the file-level comment above for the full mechanism.\n" +
        '            if (vmdeCaretSelection && window.__vmdeRequestCaret) {\n' +
        '                window.__vmdeRequestCaret(vmdeCaretSelection);\n' +
        '            } else if (vmdeCaretElement && window.__vmdeRestoreUndoSnapshotCaret) {\n' +
        '                if (!window.__vmdeRestoreUndoSnapshotCaret(vmdeCaretElement)) {\n' +
        '                    setSelectionFocus(cloneRange);\n' +
        '                }\n' +
        '            } else if (vmdeCaretBlock && window.__vmdeRequestCaret) {\n' +
        '                // Task 487 (VMDE patch): structural first — it is the only form that can\n' +
        '                // name an EMPTY block, i.e. the blank line an Enter just created.\n' +
        '                window.__vmdeRequestCaret(vmdeCaretBlock);\n' +
        '            } else if (vmdeCaretOffset >= 0 && window.__vmdeRequestCaret) {\n' +
        '                window.__vmdeRequestCaret({ textOffset: vmdeCaretOffset });\n' +
        '            } else {\n' +
        '                setSelectionFocus(cloneRange);\n' +
        '            }\n' +
        '        }',
    )
}

// Task 597 — Undo/Redo must keep the caret inside the editor when the restored snapshot has no
// usable caret marker. `addCaret` writes a `<wbr>` only when the live range starts inside the
// editor, so a snapshot recorded while focus sat in another input (the Find widget, a popover) has
// none, and a range an innerHTML rebuild collapsed to `(root, 0)` records a marker at the root.
// `renderDiff` then collapsed the selection before the editable root (no marker) or put it at
// `(root, 0)` (root marker): the next key was dropped and highlightToolbar's `selectIsEditor`
// guard left the toolbar stale. A selection with no range at all threw from `getRangeAt(0)` and
// skipped `execAfterRender`.
//
// `renderDiff` is shared by Undo and Redo in every mode, so three anchors in it cover every snapshot
// writer, including stacks already in memory. They route the no-marker branch through
// `window.__vmdeUndoRestoreCaret` (media-src/src/editing/undo-restore-caret.ts, installed by
// boot/main.ts next to the caret authority bridge):
// - R1 captures the previous and restored HTML, the direction and the live focus endpoint before
//   `lastText` and the editor DOM are replaced.
// - R2 asks the bridge whether a usable marker remains; it removes markers at the root or inside a
//   preview or non-editable subtree. Without the bridge the original `querySelector("wbr")` test
//   stays.
// - R3 lets the bridge place the caret at the change site (falling back to the pre-Undo caret, then
//   the document start). The upstream collapse runs only when the bridge did not handle the restore
//   and a range exists.
// The usable-marker branch (`setRangeByWbr`/`scrollCenter`), `addCaret` and the Tasks 445/487/553
// snapshot capture (`patchUndoCaretSplitRestore`) are unchanged.
const UNDO_RESTORE_R1_ANCHOR =
  '        this[vditor.currentMode].lastText = text;\n' +
  '        vditor[vditor.currentMode].element.innerHTML = text;'
const UNDO_RESTORE_R2_ANCHOR =
  '        if (!vditor[vditor.currentMode].element.querySelector("wbr")) {'
const UNDO_RESTORE_R3_ANCHOR =
  '            const range = getSelection().getRangeAt(0);\n' +
  '            range.setEndBefore(vditor[vditor.currentMode].element);\n' +
  '            range.collapse(false);'
const UNDO_RESTORE_SENTINEL = 'window.__vmdeUndoRestoreCaret'
export function patchUndoRestoreCaretFallback(code) {
  if (code.includes(UNDO_RESTORE_SENTINEL)) {
    throw new Error(
      'patchUndoRestoreCaretFallback: vditor undo/index.ts is already patched (applied twice?)',
    )
  }
  for (const [label, anchor] of [
    ['R1', UNDO_RESTORE_R1_ANCHOR],
    ['R2', UNDO_RESTORE_R2_ANCHOR],
    ['R3', UNDO_RESTORE_R3_ANCHOR],
  ]) {
    const count = code.split(anchor).length - 1
    if (count !== 1) {
      throw new Error(
        `patchUndoRestoreCaretFallback: expected 1 ${label} anchor in vditor undo/index.ts, found ${count} (version drift?)`,
      )
    }
  }
  return code
    .replace(
      UNDO_RESTORE_R1_ANCHOR,
      '        // Task 597 (VMDE patch): capture before the old DOM, selection and lastText are replaced.\n' +
        `        const vmdeRestoreBridge = ${UNDO_RESTORE_SENTINEL};\n` +
        '        const vmdeRestoreCapture = vmdeRestoreBridge?.capture(\n' +
        '            vditor[vditor.currentMode].element,\n' +
        '            this[vditor.currentMode].lastText,\n' +
        '            text,\n' +
        '            isRedo,\n' +
        '        );\n' +
        UNDO_RESTORE_R1_ANCHOR,
    )
    .replace(
      UNDO_RESTORE_R2_ANCHOR,
      '        // Task 597 (VMDE patch): a marker at the root or inside a preview is not usable.\n' +
        '        if (!(vmdeRestoreBridge\n' +
        '            ? vmdeRestoreBridge.usableMarker(vditor[vditor.currentMode].element)\n' +
        '            : vditor[vditor.currentMode].element.querySelector("wbr"))) {',
    )
    .replace(
      UNDO_RESTORE_R3_ANCHOR,
      '            // Task 597 (VMDE patch): the bridge places the caret; the guarded upstream collapse\n' +
        '            // remains only for a missing bridge and never throws on a selection without a range.\n' +
        '            if (!(vmdeRestoreCapture && vmdeRestoreBridge.restore(vmdeRestoreCapture)) &&\n' +
        '                (getSelection()?.rangeCount ?? 0) > 0) {\n' +
        '                const range = getSelection().getRangeAt(0);\n' +
        '                range.setEndBefore(vditor[vditor.currentMode].element);\n' +
        '                range.collapse(false);\n' +
        '            }',
    )
}

// Task 598 — the first edit after opening a document could never be undone. Every mode starts with
// an empty undo stack and only schedules its first snapshot (`undoDelay` after a render). An edit
// before that timer replaces it, so the first snapshot already contains the edit; `undo()` needs
// two entries, and the first edit stayed in the baseline for good.
//
// `vmdeSeedBaseline` takes that first snapshot at the user's first action, before it changes
// anything. Seeding at init was rejected: a diagram whose first render finishes after the seed was
// not re-rendered by Undo. It runs only while both of the active mode's stacks are empty; then the
// only pending timer is a render timer (setEditMode, setValue, a stream or wiki re-render), and it
// is cancelled so it cannot push a second, render-only entry. The snapshot is the marker-bearing
// `addCaret` text with no caret restore (as `recordFirstPosition` does), pushed as the same patch
// `addToUndoStack` would push onto an empty stack, and it becomes `lastText`. When a selection
// endpoint is an element rather than text (Select All's document stage on the root, a triple-clicked
// paragraph), the live endpoints are written again after `addCaret`: Chromium otherwise keeps the
// Range but shrinks its internal selection (the Task 613/617 mechanism). Measured: a whole-document
// Delete as the first key removed one character, and a triple-click type-over kept the bold run. It publishes nothing, enables no toolbar button and leaves the other
// modes, redo state and `hasUndo` alone.
//
// One pending timer is not render-only: an IME first edit is never seeded, and its compositionend
// schedules the timer that publishes it (`options.input`) in IR and WYSIWYG. Cancelling that timer
// from a later seed (an arrow key, a toolbar no-op, a command) dropped the edit's publication, so
// the host stayed clean (measured in the Chromium harness). VMDE records that timer in
// `vmdeHeldTimer` after the composition while the history is empty, and the seed refuses while it
// is still the pending timer; that timer then takes the first snapshot itself, as before.
//
// The method is called from VMDE's capture listeners (media-src/src/editing/undo-boundaries.ts:
// keydown, beforeinput, cut, drop and every undo boundary) and from `recordFirstPosition`, right
// after its zero-range return, which covers every Vditor keydown path. It records the event it
// seeded for; when VMDE's capture listener already seeded this keydown, `recordFirstPosition`
// returns too. Its upstream rewrite would only re-capture the same caret, and its second marker
// insert desynchronized a root-level selection again (a first whole-document Delete kept the last
// paragraph, the Task 617 symptom, which HEAD did not show in this window because the stack was
// still empty). That call is skipped during
// IME composition (`isComposing`, keyCode 229, or VMDE's `data-vmde-composing` flag): an IME first
// edit stays a known residual (Task 598 ruling Q2). The rest of `recordFirstPosition`, `addCaret`
// and the Tasks 445/487/553/597 changes are unchanged.
const UNDO_SEED_ADD_ANCHOR = '    public addToUndoStack(vditor: IVditor) {'
const UNDO_SEED_FIRST_POSITION_ANCHOR =
  '    public recordFirstPosition(vditor: IVditor, event: KeyboardEvent) {\n' +
  '        if (getSelection().rangeCount === 0) {\n' +
  '            return;\n' +
  '        }'
const UNDO_SEED_SENTINEL = 'vmdeSeedBaseline'
export function patchUndoSeedBaseline(code) {
  if (code.includes(UNDO_SEED_SENTINEL)) {
    throw new Error(
      'patchUndoSeedBaseline: vditor undo/index.ts is already patched (applied twice?)',
    )
  }
  for (const [label, anchor] of [
    ['addToUndoStack', UNDO_SEED_ADD_ANCHOR],
    ['recordFirstPosition', UNDO_SEED_FIRST_POSITION_ANCHOR],
  ]) {
    const count = code.split(anchor).length - 1
    if (count !== 1) {
      throw new Error(
        `patchUndoSeedBaseline: expected 1 ${label} anchor in vditor undo/index.ts, found ${count} (version drift?)`,
      )
    }
  }
  return code
    .replace(
      UNDO_SEED_ADD_ANCHOR,
      '    // Task 598 (VMDE patch): a pending timer that publishes an unseeded IME edit (set by VMDE).\n' +
        '    public vmdeHeldTimer: number | undefined;\n' +
        '    // Task 598 (VMDE patch): the event the last seed served, so its own keydown skips the rewrite.\n' +
        '    public vmdeSeedEvent: Event | undefined;\n\n' +
        '    // Task 598 (VMDE patch): the first snapshot, taken before the first action changes anything.\n' +
        '    public vmdeSeedBaseline(vditor: IVditor, event?: Event): boolean {\n' +
        '        const mode = vditor.currentMode;\n' +
        '        const state = this[mode];\n' +
        '        if (state.undoStack.length > 0 || state.redoStack.length > 0) {\n' +
        '            return false;\n' +
        '        }\n' +
        '        const timer = mode === "wysiwyg" ? vditor.wysiwyg.afterRenderTimeoutId : vditor[mode].processTimeoutId;\n' +
        '        if (timer !== undefined && timer === this.vmdeHeldTimer) {\n' +
        '            return false;\n' +
        '        }\n' +
        '        clearTimeout(timer);\n' +
        '        // Task 601 (VMDE patch): the cancelled callback can no longer be drained before history.\n' +
        '        vditor[mode].vmdeAfterRender = undefined;\n' +
        '        const selection = getSelection();\n' +
        '        const elementEndpoint = selection.rangeCount > 0 &&\n' +
        '            (selection.anchorNode.nodeType !== Node.TEXT_NODE || selection.focusNode.nodeType !== Node.TEXT_NODE);\n' +
        '        const text = this.addCaret(vditor);\n' +
        '        // Task 598 (VMDE patch): after the marker insert and removal, Chromium keeps reporting a\n' +
        '        // Range with an element endpoint (Select All, a triple-clicked block) while its internal\n' +
        '        // selection shrank (Tasks 613/617), so the first key edited part of the selection. Writing\n' +
        '        // the same live endpoints again re-syncs it.\n' +
        '        if (elementEndpoint) {\n' +
        '            selection.setBaseAndExtent(selection.anchorNode, selection.anchorOffset,\n' +
        '                selection.focusNode, selection.focusOffset);\n' +
        '        }\n' +
        '        const diff = this.dmp.diff_main(text, "", true);\n' +
        '        state.undoStack.push(this.dmp.patch_make(text, "", diff));\n' +
        '        state.lastText = text;\n' +
        '        this.vmdeSeedEvent = event;\n' +
        '        return true;\n' +
        '    }\n\n' +
        UNDO_SEED_ADD_ANCHOR,
    )
    .replace(
      UNDO_SEED_FIRST_POSITION_ANCHOR,
      `${UNDO_SEED_FIRST_POSITION_ANCHOR}\n` +
        '        // Task 598 (VMDE patch): seed an empty history before this key edits; never mid-IME. A\n' +
        "        // seed already taken for this same keydown (VMDE's capture listener) holds this caret, so\n" +
        '        // the rewrite below, and its second marker insert, is skipped too.\n' +
        '        if (!(event.isComposing || event.keyCode === 229 ||\n' +
        '            document.documentElement.hasAttribute("data-vmde-composing")) &&\n' +
        '            (this.vmdeSeedBaseline(vditor, event) || this.vmdeSeedEvent === event)) {\n' +
        '            return;\n' +
        '        }',
    )
}

// Task 623: a Mermaid, abc or flowchart preview whose render is still pending keeps `data-render="1"`
// in the snapshot, so Undo/Redo (which re-renders only `data-render="2"`) restores it unrendered
// for good; the VMDE render-cache reserve attributes would also block a later render. Upstream's
// `addCaret` already resets echarts, plantuml, mindmap and math previews to "2" on the cloned DOM
// only; this adds the same reset for those three engines, immediately before the snapshot is read.
// Rendered (svg), error and hoist-deferred targets are left as they are. The source comes from
// `textContent`, so a caret `span.vditor-wbr` inside the marker is not duplicated.
const UNDO_PENDING_DIAGRAM_ANCHOR =
  '        const text = cloneElement.innerHTML;'
const UNDO_PENDING_DIAGRAM_SENTINEL = 'vmdePendingDiagramReset'
export function patchUndoPendingDiagramReset(code) {
  if (code.includes(UNDO_PENDING_DIAGRAM_SENTINEL)) {
    throw new Error(
      'patchUndoPendingDiagramReset: vditor undo/index.ts is already patched (applied twice?)',
    )
  }
  const count = code.split(UNDO_PENDING_DIAGRAM_ANCHOR).length - 1
  if (count !== 1) {
    throw new Error(
      `patchUndoPendingDiagramReset: expected 1 snapshot-read anchor in vditor undo/index.ts, found ${count} (version drift?)`,
    )
  }
  return code.replace(
    UNDO_PENDING_DIAGRAM_ANCHOR,
    '        // Task 623 (VMDE patch): reset pending mermaid/abc/flowchart previews in the cloned snapshot.\n' +
      `        const ${UNDO_PENDING_DIAGRAM_SENTINEL} = ".language-mermaid, .language-abc, .language-flowchart";\n` +
      `        cloneElement.querySelectorAll(\`.vditor-\${vditor.currentMode}__preview[data-render='1']\`)\n` +
      '            .forEach((item: HTMLElement) => {\n' +
      '                const target = item.firstElementChild as HTMLElement | null;\n' +
      `                if (!target || !target.matches(${UNDO_PENDING_DIAGRAM_SENTINEL}) ||\n` +
      '                    item.querySelector("svg, .vmde-diagram-error") ||\n' +
      '                    target.hasAttribute("data-vmde-hoist-deferred") ||\n' +
      '                    !item.previousElementSibling?.firstElementChild) {\n' +
      '                    return;\n' +
      '                }\n' +
      '                target.removeAttribute("data-processed");\n' +
      '                target.removeAttribute("data-vmde-cache-reserve");\n' +
      '                target.removeAttribute("data-vmde-cache-hit");\n' +
      '                target.removeAttribute("data-vmde-render-key");\n' +
      '                target.textContent = item.previousElementSibling.firstElementChild.textContent;\n' +
      '                item.setAttribute("data-render", "2");\n' +
      '            });\n' +
      UNDO_PENDING_DIAGRAM_ANCHOR,
  )
}

// Task 617 — a Select All (document stage) followed by Delete or a typed character as the first
// keydown of a one-entry history kept part of the document. `recordFirstPosition` runs while the
// opening snapshot is the only undo entry and nothing was redone (the Task 598 seed returns false
// there, the stack is not empty), and its `addCaret` inserts and removes a `vditor-wbr` marker at
// the range start with no restore. For a selection with an element endpoint (Select All's root
// Range `(root, 0)-(root, N)`, a triple-clicked block) Chromium keeps reporting the Range while its
// internal selection shrinks, so the key edited only part of it (measured in the Chromium harness:
// `final paragraph` left after Delete, `Xfinal paragraph` after type-over). The same live endpoints
// are written again with `setBaseAndExtent` right after `addCaret`, as `vmdeSeedBaseline` does.
// Only a non-collapsed selection with an element endpoint is rewritten: a caret or a text-only
// selection keeps the upstream behavior (upstream notes that restoring the cloned Range there breaks
// the first input on Windows Chrome). The rest of `recordFirstPosition` is unchanged.
const UNDO_FIRST_POSITION_ADDCARET_ANCHOR =
  '        const text = this.addCaret(vditor);\n' +
  '        if (text.replace("<wbr>", "").replace(" vditor-ir__node--expand", "")'
const UNDO_FIRST_POSITION_SENTINEL = 'vmdeFirstPositionElementEndpoint'
export function patchUndoFirstPositionResync(code) {
  if (code.includes(UNDO_FIRST_POSITION_SENTINEL)) {
    throw new Error(
      'patchUndoFirstPositionResync: vditor undo/index.ts is already patched (applied twice?)',
    )
  }
  const count = code.split(UNDO_FIRST_POSITION_ADDCARET_ANCHOR).length - 1
  if (count !== 1) {
    throw new Error(
      `patchUndoFirstPositionResync: expected 1 recordFirstPosition addCaret anchor in vditor undo/index.ts, found ${count} (version drift?)`,
    )
  }
  return code.replace(
    UNDO_FIRST_POSITION_ADDCARET_ANCHOR,
    '        // Task 617 (VMDE patch): a non-collapsed selection with an element endpoint is written again\n' +
      '        // after the marker insert and removal (Chromium otherwise shrinks its internal selection).\n' +
      '        const vmdeFirstPositionSelection = getSelection();\n' +
      `        const ${UNDO_FIRST_POSITION_SENTINEL} = !vmdeFirstPositionSelection.isCollapsed &&\n` +
      '            (vmdeFirstPositionSelection.anchorNode.nodeType !== Node.TEXT_NODE ||\n' +
      '                vmdeFirstPositionSelection.focusNode.nodeType !== Node.TEXT_NODE);\n' +
      '        const text = this.addCaret(vditor);\n' +
      `        if (${UNDO_FIRST_POSITION_SENTINEL}) {\n` +
      '            vmdeFirstPositionSelection.setBaseAndExtent(vmdeFirstPositionSelection.anchorNode,\n' +
      '                vmdeFirstPositionSelection.anchorOffset, vmdeFirstPositionSelection.focusNode,\n' +
      '                vmdeFirstPositionSelection.focusOffset);\n' +
      '        }\n' +
      '        if (text.replace("<wbr>", "").replace(" vditor-ir__node--expand", "")',
  )
}

// Task 720 — Undo and Redo rebuilt the whole editor. `renderDiff` (shared by both directions and
// every mode) applied the restored snapshot with `element.innerHTML = text`, so every top-level
// block became a new node (measured in real VS Code: 0 of 30 and 0 of 1,330 kept), then re-spun
// every ECharts block and re-rendered every `data-render="2"` preview, and every VMDE decorator ran
// a full pass. The visible jumps (scroll reveal against placeholder sizes, table column resets)
// came from those reactions. The Owner rule: Undo removes only the recent input.
//
// The assignment is replaced by `restoreSnapshotBlocks` (media-src/src/editing/undo-block-restore.ts,
// imported by relative path like `patchMathRender`'s helper, because the patched Vditor module is
// outside the webview module graph). It replaces only the contiguous run of top-level nodes that
// differ between the previous snapshot (`lastText`, read before it is overwritten) and the restored
// one, plus, on its own, a block whose restored copy holds the caret marker, and falls back to the
// whole-root assignment when the live root cannot be aligned with the previous snapshot. `lastText = text` is kept, so the string history is unchanged. The three
// preview passes that follow (the ECharts re-spin and both `processCodeRender` loops) query only
// the replaced nodes (the whole root after a fallback): a kept block keeps its rendered preview.
// The caret marker of the restored snapshot is always in a replaced block, so the
// `setRangeByWbr` branch and the Task 597 bridge (`patchUndoRestoreCaretFallback`, chained before
// this patch: its R1 anchor is the same two-line pair) see the same DOM as before.
const UNDO_BLOCK_IMPORT_ANCHOR = 'import {renderToc} from "../util/toc";'
const UNDO_BLOCK_RESTORE_ANCHOR =
  '        this[vditor.currentMode].lastText = text;\n' +
  '        vditor[vditor.currentMode].element.innerHTML = text;'
const UNDO_BLOCK_ECHARTS_ANCHOR =
  '            vditor[vditor.currentMode].element.querySelectorAll(`.vditor-${vditor.currentMode}__preview`)\n' +
  '                .forEach((blockElement: HTMLElement) => {\n' +
  '                    if (blockElement.parentElement.querySelector(".language-echarts")) {'
const UNDO_BLOCK_RENDER_ANCHOR =
  "            vditor[vditor.currentMode].element.querySelectorAll(`.vditor-${vditor.currentMode}__preview[data-render='2']`)\n" +
  '                .forEach((blockElement: HTMLElement) => {\n' +
  '                    processCodeRender(blockElement, vditor);'
const UNDO_BLOCK_LATE_RENDER_ANCHOR =
  "        vditor[vditor.currentMode].element.querySelectorAll(`.vditor-${vditor.currentMode}__preview[data-render='2']`)\n" +
  '            .forEach((item: HTMLElement) => {\n' +
  '                processCodeRender(item, vditor);'
const UNDO_BLOCK_SENTINEL = 'vmdeRestoreSnapshotBlocks'
// The live root query each preview pass started with; after the patch it reads the replaced range.
const UNDO_BLOCK_ROOT_QUERY =
  'vditor[vditor.currentMode].element.querySelectorAll('
export function patchUndoBlockScopedRestore(code) {
  if (code.includes(UNDO_BLOCK_SENTINEL)) {
    throw new Error(
      'patchUndoBlockScopedRestore: vditor undo/index.ts is already patched (applied twice?)',
    )
  }
  for (const [label, anchor] of [
    ['import', UNDO_BLOCK_IMPORT_ANCHOR],
    ['restore', UNDO_BLOCK_RESTORE_ANCHOR],
    ['echarts', UNDO_BLOCK_ECHARTS_ANCHOR],
    ['render', UNDO_BLOCK_RENDER_ANCHOR],
    ['late-render', UNDO_BLOCK_LATE_RENDER_ANCHOR],
  ]) {
    const count = code.split(anchor).length - 1
    if (count !== 1) {
      throw new Error(
        `patchUndoBlockScopedRestore: expected 1 ${label} anchor in vditor undo/index.ts, found ${count} (version drift?)`,
      )
    }
  }
  const scoped = (anchor) =>
    anchor.replace(
      UNDO_BLOCK_ROOT_QUERY,
      `${UNDO_BLOCK_SENTINEL}Range.querySelectorAll(`,
    )
  return code
    .replace(
      UNDO_BLOCK_IMPORT_ANCHOR,
      `${UNDO_BLOCK_IMPORT_ANCHOR}\n` +
        '// Task 720 (VMDE patch): block-scoped snapshot restore (see renderDiff).\n' +
        `import {restoreSnapshotBlocks as ${UNDO_BLOCK_SENTINEL}} from "../../../../../src/editing/undo-block-restore";`,
    )
    .replace(
      UNDO_BLOCK_RESTORE_ANCHOR,
      '        // Task 720 (VMDE patch): replace only the changed top-level blocks, not the whole root.\n' +
        '        // The previous snapshot is read before `lastText` is overwritten; the string history is unchanged.\n' +
        '        const vmdePreviousSnapshot = this[vditor.currentMode].lastText;\n' +
        '        this[vditor.currentMode].lastText = text;\n' +
        `        const ${UNDO_BLOCK_SENTINEL}Range = ${UNDO_BLOCK_SENTINEL}(\n` +
        '            vditor[vditor.currentMode].element, vmdePreviousSnapshot, text);',
    )
    .replace(
      UNDO_BLOCK_ECHARTS_ANCHOR,
      '            // Task 720 (VMDE patch): re-spin only replaced ECharts blocks; kept ones stay rendered.\n' +
        scoped(UNDO_BLOCK_ECHARTS_ANCHOR),
    )
    .replace(
      UNDO_BLOCK_RENDER_ANCHOR,
      '            // Task 720 (VMDE patch): render only the replaced previews.\n' +
        scoped(UNDO_BLOCK_RENDER_ANCHOR),
    )
    .replace(
      UNDO_BLOCK_LATE_RENDER_ANCHOR,
      '        // Task 720 (VMDE patch): render only the replaced previews.\n' +
        scoped(UNDO_BLOCK_LATE_RENDER_ANCHOR),
    )
}

// Task 62 — link-click UX, gated on our runtime policy. Vditor's IR and WYSIWYG
// click handlers open a link on ANY click (`if (linkEl) { …open…; return; }`),
// which our window.open override / fixLinkClick route to the host. We gate that
// open branch on `window.__vmdeShouldOpenLink(event)` (installed from
// link-open-policy.ts) so behaviour follows the `linkOpenWithModifier` setting:
// in the default 'modifier' mode a plain click falls through to editing and only
// Ctrl/Cmd+click follows the link; in 'click' mode it opens on any click. Falls
// back to true (legacy open) if the gate isn't installed. Anchored single-line
// rewrites of each outer condition; throw if the anchor drifts on a Vditor bump.
const LINK_GATE =
  '(window.__vmdeShouldOpenLink ? window.__vmdeShouldOpenLink(event) : true)'

const IR_LINK_ANCHOR =
  'if (aElement && (!aElement.classList.contains("vditor-ir__node--expand"))) {'
export function patchIrLinkClick(code) {
  if (!code.includes(IR_LINK_ANCHOR)) {
    throw new Error(
      'fixIrLinkClick: anchor not found in vditor ir/index.ts (version drift?)',
    )
  }
  return code.replace(
    IR_LINK_ANCHOR,
    'if (aElement && (!aElement.classList.contains("vditor-ir__node--expand")) && ' +
      `${LINK_GATE}) {`,
  )
}

const WYSIWYG_LINK_ANCHOR =
  'const a = hasClosestByMatchTag(event.target, "A");\n            if (a) {'
export function patchWysiwygLinkClick(code) {
  if (!code.includes(WYSIWYG_LINK_ANCHOR)) {
    throw new Error(
      'fixWysiwygLinkClick: anchor not found in vditor wysiwyg/index.ts (version drift?)',
    )
  }
  return code.replace(
    WYSIWYG_LINK_ANCHOR,
    'const a = hasClosestByMatchTag(event.target, "A");\n' +
      `            if (a && ${LINK_GATE}) {`,
  )
}

// Clicking a rendered WYSIWYG code block opens its source but Vditor's `showCode` collapses the
// caret to the block START (`first=true` → `range.collapse(true)`), so clicking a specific line
// jumps to the top. Land the caret at the CLICKED position instead. We capture the clicked character
// offset from the PREVIEW's `<code>` text BEFORE `showCode` runs (text-based, so it's immune to the
// `scrollCenter` that `showCode` does), then map that offset into the now-visible source's text
// nodes. Falls back to Vditor's start if anything doesn't line up (caretRangeFromPoint missing, click
// outside the code, etc.). Scoped to `data-type="code-block"` so other previews are untouched.
const WYSIWYG_CODE_CLICK_ANCHOR =
  'if (previewElement) {\n                showCode(previewElement, vditor);\n            }'
export function patchWysiwygCodeClickCaret(code) {
  if (!code.includes(WYSIWYG_CODE_CLICK_ANCHOR)) {
    throw new Error(
      'fixWysiwygCodeClickCaret: anchor not found in vditor wysiwyg/index.ts (version drift?)',
    )
  }
  const replacement = `if (previewElement) {
                let vmCkOffset = -1;
                const vmCkBlock = previewElement.parentElement;
                if (vmCkBlock && vmCkBlock.getAttribute("data-type") === "code-block"
                    && typeof event.clientX === "number" && event.clientX > 0) {
                    const vmCkDoc = previewElement.ownerDocument;
                    const vmCkPt = vmCkDoc.caretRangeFromPoint
                        ? vmCkDoc.caretRangeFromPoint(event.clientX, event.clientY) : null;
                    const vmCkPvCode = previewElement.querySelector("code") || previewElement;
                    if (vmCkPt && vmCkPvCode.contains(vmCkPt.startContainer)) {
                        const vmCkM = vmCkDoc.createRange();
                        vmCkM.setStart(vmCkPvCode, 0);
                        vmCkM.setEnd(vmCkPt.startContainer, vmCkPt.startOffset);
                        vmCkOffset = vmCkM.toString().length;
                    }
                }
                showCode(previewElement, vditor);
                if (vmCkOffset >= 0) {
                    const vmCkPre = previewElement.previousElementSibling;
                    const vmCkSrc = vmCkPre && vmCkPre.tagName === "PRE"
                        ? (vmCkPre.querySelector("code") || vmCkPre) : vmCkPre;
                    if (vmCkSrc) {
                        const vmCkDoc2 = previewElement.ownerDocument;
                        const vmCkW = vmCkDoc2.createTreeWalker(vmCkSrc, NodeFilter.SHOW_TEXT);
                        let vmCkRem = vmCkOffset, vmCkN = vmCkW.nextNode(), vmCkT = null, vmCkTo = 0;
                        while (vmCkN) {
                            const vmCkL = vmCkN.nodeValue.length;
                            if (vmCkRem <= vmCkL) { vmCkT = vmCkN; vmCkTo = vmCkRem; break; }
                            vmCkRem -= vmCkL; vmCkN = vmCkW.nextNode();
                        }
                        if (vmCkT) {
                            const vmCkR = vmCkDoc2.createRange();
                            vmCkR.setStart(vmCkT, vmCkTo); vmCkR.collapse(true);
                            const vmCkS = vmCkDoc2.getSelection();
                            vmCkS.removeAllRanges(); vmCkS.addRange(vmCkR);
                        }
                    }
                }
            }`
  return code.replace(WYSIWYG_CODE_CLICK_ANCHOR, replacement)
}

// Task 56 — listToggle null-deref crash. In fixBrowserBehavior.ts `listToggle`,
// the uncheck branch guards only the clicked <li> for an <input> then iterates
// ALL sibling <li>; a sibling without a checkbox throws on `.remove()` of null.
// Add optional chaining so the toggle never crashes on a mixed list. (The wider
// "mutates all siblings" scoping is a separate, runtime-repro-first change.)
const LIST_TOGGLE_ANCHOR = 'item.querySelector("input").remove()'
export function patchListToggle(code) {
  if (!code.includes(LIST_TOGGLE_ANCHOR)) {
    throw new Error(
      'fixListToggle: anchor not found in vditor fixBrowserBehavior.ts (version drift?)',
    )
  }
  return code.replaceAll(
    LIST_TOGGLE_ANCHOR,
    'item.querySelector("input")?.remove()',
  )
}
// Task 719 (D2) — paste() into inline code throws `TypeError: Cannot read properties of null
// (reading 'classList')`. After rewriting the code element's text, paste() asks whether the code's
// parent has a following `vditor-<mode>__preview` sibling, but guards only `parentElement?.`, not the
// next sibling. Inline code has no next sibling, so the throw skipped the rest of paste() (wbr
// re-spin, execAfterRender, scrollCenter). Optional chaining on the sibling makes the lookup
// null-safe; a code block still finds its preview and re-renders it as before.
const PASTE_INLINE_CODE_PREVIEW_ANCHOR =
  'codeElement.parentElement?.nextElementSibling.classList'
export function patchPasteInlineCodePreview(code) {
  assertAnchorCount(
    code,
    PASTE_INLINE_CODE_PREVIEW_ANCHOR,
    'patchPasteInlineCodePreview',
    'util/fixBrowserBehavior.ts',
  )
  return code.replace(
    PASTE_INLINE_CODE_PREVIEW_ANCHOR,
    'codeElement.parentElement?.nextElementSibling?.classList',
  )
}
// Task 726 — hand the end of a paste into inline code to `finishInlineCodePaste`
// (clipboard/paste-inline-code.ts): it widens the code delimiter for a pasted backtick and puts the
// caret after the pasted text. Vditor counts that offset in the code element but applies it to the
// parent. `textPlain` ends with the ZWSP Vditor just appended, so the caret goes one before its end.
// A code block, or a page without the hook, keeps Vditor's own call.
const PASTE_INLINE_CODE_CARET_ANCHOR =
  '            setSelectionByPosition(position.start + textPlain.length, position.start + textPlain.length,\n' +
  '                codeElement.parentElement);'
export function patchPasteInlineCodeCaret(code) {
  assertAnchorCount(
    code,
    PASTE_INLINE_CODE_CARET_ANCHOR,
    'patchPasteInlineCodeCaret',
    'util/fixBrowserBehavior.ts',
  )
  return code.replace(
    PASTE_INLINE_CODE_CARET_ANCHOR,
    () =>
      '            if (!(codeElement.parentElement.tagName !== "PRE" &&\n' +
      '                (window as any).__vmdeFinishInlineCodePaste?.(codeElement, position.start + textPlain.length - 1))) {\n' +
      `${PASTE_INLINE_CODE_CARET_ANCHOR}\n            }`,
  )
}
// Task 733 / 012-16 V-3a (D-13 design sections 2, 11.3, 12.2 and 13.2): one layout flush per IR code
// block Enter. Vditor's `fixCodeBlock` Enter branch mutates the live Range (`extractContents`,
// `insertNode`, `collapse`), writes it with `setSelectionFocus`, and then `IRInput` inserts its `wbr`,
// spins the block and writes the selection again in `setRangeByWbr`. Each live-range mutation or
// selection write after a DOM write forces a whole-document layout (measured: about four per Enter,
// 79 ms against 20 ms at factor 16 in the Chromium harness). In IR, with the guard constant on and
// outside Firefox (where Vditor skips `IRInput`, so its own write is the only one), the branch works
// on a clone and leaves the one selection write to `setRangeByWbr`. With the guard off, in WYSIWYG
// and in Firefox, Vditor's branch runs unchanged. The guard is imported from
// `src/util/selection-write.ts` (`VDITOR_SINGLE_SELECTION_WRITE`).
const CODE_ENTER_IMPORT_ANCHOR = 'import {input as IRInput} from "../ir/input";'
const CODE_ENTER_ANCHOR =
  '        range.extractContents();\n' +
  '        range.insertNode(document.createTextNode("\\n"));\n' +
  '        range.collapse(false);\n' +
  '        setSelectionFocus(range);\n' +
  '        if (!isFirefox()) {\n' +
  '            if (vditor.currentMode === "wysiwyg") {\n' +
  '                input(vditor, range);\n' +
  '            } else {\n' +
  '                IRInput(vditor, range);\n' +
  '            }\n' +
  '        }\n'
export function patchIrCodeEnterDetachedRange(code) {
  for (const anchor of [CODE_ENTER_IMPORT_ANCHOR, CODE_ENTER_ANCHOR])
    assertAnchorCount(
      code,
      anchor,
      'patchIrCodeEnterDetachedRange',
      'util/fixBrowserBehavior.ts',
    )
  return code
    .replace(
      CODE_ENTER_IMPORT_ANCHOR,
      `${CODE_ENTER_IMPORT_ANCHOR}\n` +
        '// Task 733 / 012-16 V-3a (VMDE patch): the guard of the detached IR code block Enter.\n' +
        'import {VDITOR_SINGLE_SELECTION_WRITE as vmdeDetachedEnter} from "../../../../../src/util/selection-write";',
    )
    .replace(
      CODE_ENTER_ANCHOR,
      '        // Task 733 / 012-16 V-3a (VMDE patch): in IR the Enter works on a clone and IRInput makes\n' +
        "        // the operation's one selection write (setRangeByWbr); the live Range is never mutated.\n" +
        '        // Guard: VDITOR_SINGLE_SELECTION_WRITE (imported as vmdeDetachedEnter).\n' +
        '        if (vmdeDetachedEnter && vditor.currentMode === "ir" && !isFirefox()) {\n' +
        '            const vmdeEnterRange = range.cloneRange();\n' +
        '            vmdeEnterRange.extractContents();\n' +
        '            vmdeEnterRange.insertNode(document.createTextNode("\\n"));\n' +
        '            vmdeEnterRange.collapse(false);\n' +
        '            IRInput(vditor, vmdeEnterRange);\n' +
        '        } else {\n' +
        CODE_ENTER_ANCHOR +
        '        }\n',
    )
}

// Tasks 428/461/462 — `fixList`'s own Backspace-at-start handling is wrong in two ways:
//   1. Its "first item → paragraph" branch (:474 below) is gated only on
//      `!liElement.previousElementSibling`, NOT on top-level-ness, so it also fires for a NESTED
//      first item — where it inserts the lifted content as a stray `<p>` SIBLING inside the PARENT
//      `<li>` (via `liElement.parentElement.insertAdjacentHTML("beforebegin", …)`, and for a nested
//      item `parentElement` is the nested `<ul>`) instead of promoting it. That corrupts a still
//      `data-tight="true"` list — task 391's ORIGINAL bug. RE-MEASURED 2026-07-31 (tasks 461/462,
//      `media-src/e2e/list.spec.ts`'s "stock Vditor fixList" probe): Backspace on a nested first item
//      against UNMODIFIED Vditor reproduces `list-tight.test.ts`'s `CORRUPTED` fixture exactly.
//   2. A NON-first item WITH text has no branch at all and falls through to the browser's default
//      merge (task 428 probe, 2026-07-30: "1. otwo" + Backspace → "1. ooneotwo").
// Fix: gate the first-item branch to top-level-only, and route every remaining Backspace-at-start
// case (any nested item, or a top-level non-first item) through `list-backspace.ts`'s
// `outdentOrLiftListItemOnBackspace`, called via the `window.__vmdeListBackspaceOutdent` seam (the
// patched Vditor source cannot import from our bundle — matches this file's other `window.__vmde*`
// bridges). This REPLACES `list-backspace.ts`'s former document CAPTURE-phase keydown listener: an
// override left Vditor's wrong branches in place plus a second listener racing them (ADR-0004's
// argument) — a Vditor bump that changed those branches' guard conditions would make the interceptor
// silently stop matching; this patch's anchor-assert fails the build loudly instead.
const FIX_LIST_FIRST_ITEM_ANCHOR =
  '!liElement.previousElementSibling && range.toString() === "" &&'
const FIX_LIST_TAB_BRANCH_ANCHOR =
  '        if (!isCtrl(event) && !event.altKey && event.key === "Tab") {'
const FIX_LIST_TOP_LEVEL_EXIT =
  '        if (vditor.currentMode === "ir" && !isCtrl(event) && !event.shiftKey && !event.altKey && event.key === "Enter" && range.collapsed &&\n' +
  '            !liElement.nextElementSibling && liElement.parentElement.parentElement.tagName !== "LI" &&\n' +
  '            isEmptyListItem(liElement)) {\n' +
  '            const paragraphElement = exitEmptyListItem(liElement);\n' +
  // Keep the new top-level paragraph paintable after setRangeByWbr removes its <wbr>. A genuinely
  // empty block makes Chromium redirect the next insertion into the following list; Vditor uses
  // the same serializer-invisible ZWSP seed for its other editable gap paragraphs.
  '            paragraphElement.insertAdjacentText("afterbegin", Constants.ZWSP);\n' +
  '            setRangeByWbr(paragraphElement, range);\n' +
  '            execAfterRender(vditor);\n' +
  '            event.preventDefault();\n' +
  '            return true;\n' +
  '        }\n\n'
export function patchFixListOutdent(code) {
  for (const anchor of [
    FIX_LIST_FIRST_ITEM_ANCHOR,
    FIX_LIST_TAB_BRANCH_ANCHOR,
  ]) {
    if (!code.includes(anchor)) {
      throw new Error(
        'patchFixListOutdent: anchor not found in vditor fixBrowserBehavior.ts (version drift?)',
      )
    }
  }
  return code
    .replace(
      FIX_LIST_FIRST_ITEM_ANCHOR,
      '!liElement.previousElementSibling && !hasClosestByMatchTag(liElement.parentElement, "LI") && range.toString() === "" &&',
    )
    .replace(
      FIX_LIST_TAB_BRANCH_ANCHOR,
      FIX_LIST_TOP_LEVEL_EXIT +
        '        if (!isCtrl(event) && !event.shiftKey && !event.altKey && event.key === "Backspace" &&\n' +
        '            range.toString() === "" &&\n' +
        '            (window as any).__vmdeListBackspaceOutdent?.(vditor, liElement, range, vditor[vditor.currentMode].element)) {\n' +
        '            event.preventDefault();\n' +
        '            return true;\n' +
        '        }\n\n' +
        FIX_LIST_TAB_BRANCH_ANCHOR,
    )
}
// Callout arrow navigation. Two defects around our callout dual-node (callouts.ts):
// 1. The injected `.vmde-callout__preview` (contenteditable=false, LAST child) duplicates
//    the callout's text inside `element.textContent`, so insertAfterBlock's "caret is on the
//    last line" check (`substr(position.start).indexOf("\n") === -1`) never passes — arrowing
//    down out of a callout (incl. at end-of-file, where Vditor would splice the trailing
//    paragraph you type into) silently did nothing. Compare against the EDITABLE text
//    (preview stripped); the preview is the LAST child so `position.start` itself is sound.
// 2. insertAfterBlock/insertBeforeBlock splice the in-between paragraph only for TABLE /
//    `data-type` neighbours; otherwise they do `selectNodeContents(neighbour)` INTO it. Two
//    problems that fix:
//    a. adjacent callouts are plain BLOCKQUOTEs, so there was NO way to insert a line between
//       two callouts → add `data-callout` neighbours to the splice set.
//    b. our floating table-edit panel (`#fix-table-ir-wrapper`, fix-table-ir.ts) is a
//       `contenteditable=false` 0×0 box pinned at top:0 appended as the editor's LAST child —
//       so it is a table's `nextElementSibling`. Vditor's selectNodeContents drops the caret
//       INTO it and the page scrolls to the top ("jump to top" at end-of-file). Treat any
//       `contenteditable=false` neighbour as a splice boundary → Vditor inserts a paragraph
//       between instead of entering the helper. (The gap-paragraph observer reclaims it when
//       left empty, exactly like the code-block gap.)
const CALLOUT_TEXT_HELPER = `const vmdeEditableText = (el: HTMLElement): string => {
    if (!el.querySelector(":scope > .vmde-callout__preview")) {
        return el.textContent;
    }
    const clone = el.cloneNode(true) as HTMLElement;
    clone.querySelectorAll(".vmde-callout__preview").forEach((p) => p.remove());
    return clone.textContent;
};
`
const ARROW_DOWN_ANCHOR =
  'if ((event.key === "ArrowDown" && element.textContent.trimRight().substr(position.start).indexOf("\\n") === -1) ||\n' +
  '        (event.key === "ArrowRight" && position.start >= element.textContent.trimRight().length)) {'
const ARROW_AFTER_SPLICE_ANCHOR =
  '(nextElement && (nextElement.tagName === "TABLE" || nextElement.getAttribute("data-type")))'
const ARROW_BEFORE_SPLICE_ANCHOR =
  '(previousElement && (previousElement.tagName === "TABLE" || previousElement.getAttribute("data-type")))'
const INSERT_AFTER_EXPORT_ANCHOR = 'export const insertAfterBlock = '
export function patchCalloutArrowNav(code) {
  for (const anchor of [
    ARROW_DOWN_ANCHOR,
    ARROW_AFTER_SPLICE_ANCHOR,
    ARROW_BEFORE_SPLICE_ANCHOR,
    INSERT_AFTER_EXPORT_ANCHOR,
  ]) {
    if (!code.includes(anchor)) {
      throw new Error(
        'fixCalloutArrowNav: anchor not found in vditor fixBrowserBehavior.ts (version drift?)',
      )
    }
  }
  return code
    .replace(
      INSERT_AFTER_EXPORT_ANCHOR,
      CALLOUT_TEXT_HELPER + INSERT_AFTER_EXPORT_ANCHOR,
    )
    .replace(
      ARROW_DOWN_ANCHOR,
      'if ((event.key === "ArrowDown" && vmdeEditableText(element).trimRight().substr(position.start).indexOf("\\n") === -1) ||\n' +
        '        (event.key === "ArrowRight" && position.start >= vmdeEditableText(element).trimRight().length)) {',
    )
    .replace(
      ARROW_AFTER_SPLICE_ANCHOR,
      '(nextElement && (nextElement.tagName === "TABLE" || nextElement.getAttribute("data-type") || nextElement.hasAttribute("data-callout") || nextElement.getAttribute("contenteditable") === "false"))',
    )
    .replace(
      ARROW_BEFORE_SPLICE_ANCHOR,
      '(previousElement && (previousElement.tagName === "TABLE" || previousElement.getAttribute("data-type") || previousElement.hasAttribute("data-callout") || previousElement.getAttribute("contenteditable") === "false"))',
    )
}
// patchOutlineCurrent: Vditor's Outline toolbar item marks itself "current" (the
// accent/blue active highlight) with `if (vditor.options.outline)` — but
// options.outline is an OBJECT ({enable, position}), always truthy, so the button
// is highlighted on init even when the outline panel is closed (enable:false). The
// instant-paint toolbar clone then freezes that blue, and the live editor clears it
// a beat later via outline.toggle → a blue→white flash on the closed outline button.
// Gate the highlight on `.enable` so it matches the actual panel state.
const OUTLINE_CURRENT_ANCHOR = 'if (vditor.options.outline) {'
export function patchOutlineCurrent(code) {
  if (!code.includes(OUTLINE_CURRENT_ANCHOR)) {
    throw new Error(
      'fixOutlineCurrent: anchor not found in vditor toolbar/Outline.ts (version drift?)',
    )
  }
  return code.replace(
    OUTLINE_CURRENT_ANCHOR,
    'if (vditor.options.outline.enable) {',
  )
}
// Task 492 Phase 5: `upload` is the ONE toolbar item MenuItem.ts builds as a `<div>` instead of a
// `<button>` (the `menuItem.name === "upload"` special case) — no native keyboard activation
// (Enter/Space don't synthesize a click on a plain div), no button semantics for AT. Drop the
// exception so `upload`'s trigger is a real `<button>` like every other toolbar item; nothing else
// in MenuItem.ts branches on tagName, so this is safe for the one caller (Upload.ts) that overrides
// its contents afterward — see patchUploadHiddenInput below, which relies on this being a button.
const UPLOAD_TAGNAME_ANCHOR =
  'const tagName = menuItem.name === "upload" ? "div" : "button";'
export function patchUploadTagName(code) {
  if (!code.includes(UPLOAD_TAGNAME_ANCHOR)) {
    throw new Error(
      'patchUploadTagName: anchor not found in vditor toolbar/MenuItem.ts (version drift?)',
    )
  }
  return code.replace(UPLOAD_TAGNAME_ANCHOR, 'const tagName = "button";')
}
// Task 492 Phase 5, other half of the upload fix: Upload.ts (unchanged by the patch above) still
// nests the real `<input type="file">` INSIDE that trigger — now a `<button>` — via
// `this.element.children[0].innerHTML = icon + inputHTML`. A `<button>` containing an `<input>` is
// invalid content (interactive-in-interactive) and, worse, `input.click()` on activation would
// dispatch a bubbling click that re-enters the button's OWN listener (input is button's descendant)
// — an infinite loop. Move the input OUT to be a hidden, tab-inert SIBLING of the button (still a
// child of `this.element`, so `this.element.querySelector("input")` below keeps finding it) and have
// the button's own click explicitly open it — the standard "hidden file input + visible trigger"
// pattern, and the only way to keep both a semantic button AND a working file picker.
const UPLOAD_INNER_HTML_ANCHOR =
  'this.element.children[0].innerHTML = `${(menuItem.icon || \'<svg><use xlink:href="#vditor-icon-upload"></use></svg>\')}${inputHTML}>`;'
const UPLOAD_CLICK_GUARD_ANCHOR =
  'this.element.children[0].addEventListener(getEventName(), (event) => {\n' +
  '            if (this.element.firstElementChild.classList.contains(Constants.CLASS_MENU_DISABLED)) {\n' +
  '                event.stopPropagation();\n' +
  '                event.preventDefault();\n' +
  '                return;\n' +
  '            }\n' +
  '        });'
export function patchUploadHiddenInput(code) {
  if (
    !code.includes(UPLOAD_INNER_HTML_ANCHOR) ||
    !code.includes(UPLOAD_CLICK_GUARD_ANCHOR)
  ) {
    throw new Error(
      'patchUploadHiddenInput: anchor not found in vditor toolbar/Upload.ts (version drift?)',
    )
  }
  return code
    .replace(
      UPLOAD_INNER_HTML_ANCHOR,
      `${UPLOAD_INNER_HTML_ANCHOR}\n` +
        '        const vmdeUploadInput = this.element.children[0].querySelector("input");\n' +
        '        vmdeUploadInput.tabIndex = -1;\n' +
        '        vmdeUploadInput.style.display = "none";\n' +
        '        this.element.appendChild(vmdeUploadInput);',
    )
    .replace(
      UPLOAD_CLICK_GUARD_ANCHOR,
      UPLOAD_CLICK_GUARD_ANCHOR.replace(
        '        });',
        '            this.element.querySelector("input").click();\n' +
          '        });',
      ),
    )
}
// Task 580 CP3-2 — tooltips and accessible labels show the action name only, with no key (task
// record Policy 6): an extension cannot read a user's remapped keys, so a shown key could be wrong.
// `toolbar.ts`'s `hotkey: ''` already empties the hint of every generic `MenuItem.ts` button, but
// Vditor builds three other surfaces from raw strings that embed a key through `updateHotkeyTip`:
//   - the H1-H6 rows of `toolbar/Headings.ts` (`<Alt+Ctrl+1>` …);
//   - the WYSIWYG/IR/SplitView rows of `toolbar/EditMode.ts` (`<Alt+Ctrl+7>` …);
//   - the WYSIWYG popovers of `wysiwyg/highlightToolbarWYSIWYG.ts`: the table buttons
//     (`<Shift+Ctrl+L>` …), the popover move/remove buttons (`<Shift+Ctrl+U/D/X>`) and the
//     footnote, code-language and heading-ID inputs (`<Alt+Enter>`, label and placeholder).
// Each patch below removes those key fragments and nothing else. Every anchor is count-asserted
// (`assertAnchorCount`, below), so a Vditor bump that moves or duplicates one fails the build. The
// chords themselves are handled elsewhere: `patchDigitChordsUntrusted` and
// `patchHotKeyTrustedEvents` (CP2-10); the Alt+Enter popover hops are widget-local and stay.
const HEADINGS_KEY_HINT_ANCHORS = [
  ' ${updateHotkeyTip("&lt;⌥⌘1>")}',
  ...[2, 3, 4, 5, 6].map((n) => ` &lt;${'$'}{updateHotkeyTip("⌥⌘${n}")}>`),
]
export function patchHeadingsKeyHints(code) {
  let out = code
  for (const anchor of HEADINGS_KEY_HINT_ANCHORS) {
    assertAnchorCount(
      out,
      anchor,
      'patchHeadingsKeyHints',
      'toolbar/Headings.ts',
    )
    out = out.replace(anchor, '')
  }
  return out
}
const EDIT_MODE_KEY_HINT_ANCHORS = [7, 8, 9].map(
  (n) => ` &lt;${'$'}{updateHotkeyTip("⌥⌘${n}")}>`,
)
export function patchEditModeKeyHints(code) {
  let out = code
  for (const anchor of EDIT_MODE_KEY_HINT_ANCHORS) {
    assertAnchorCount(
      out,
      anchor,
      'patchEditModeKeyHints',
      'toolbar/EditMode.ts',
    )
    out = out.replace(anchor, '')
  }
  return out
}
// The WYSIWYG fragments, each ` + "<" + updateHotkeyTip("<key>") + ">"`, with its expected count.
// The six Alt+Enter fragments are the footnote, code-language and heading-ID label and placeholder.
const WYSIWYG_POPOVER_KEY_HINTS = [
  ['⇧⌘L', 1],
  ['⇧⌘C', 1],
  ['⇧⌘R', 1],
  ['⌘=', 1],
  ['⇧⌘F', 1],
  ['⇧⌘=', 1],
  ['⇧⌘G', 1],
  ['⌘-', 1],
  ['⇧⌘-', 1],
  ['⌥Enter', 6],
  ['⇧⌘U', 1],
  ['⇧⌘D', 1],
  ['⇧⌘X', 1],
]
export function patchWysiwygPopoverKeyHints(code) {
  let out = code
  for (const [key, expected] of WYSIWYG_POPOVER_KEY_HINTS) {
    const anchor = ` + "<" + updateHotkeyTip("${key}") + ">"`
    const count = out.split(anchor).length - 1
    if (count !== expected)
      throw new Error(
        `patchWysiwygPopoverKeyHints: expected ${expected} "${key}" anchor(s) in vditor wysiwyg/highlightToolbarWYSIWYG.ts, found ${count} (version drift?)`,
      )
    out = out.replaceAll(anchor, '')
  }
  if (out.includes('updateHotkeyTip('))
    throw new Error(
      'patchWysiwygPopoverKeyHints: an unlisted updateHotkeyTip( call remains in vditor wysiwyg/highlightToolbarWYSIWYG.ts (version drift?)',
    )
  return out
}

// Task 580 CP2-10 — Vditor's hard-coded chords become VMDE commands (task record, Owner answer
// Q4). A trusted keydown is the user's real key, which VS Code now resolves to the user's
// binding; an untrusted one is VMDE's own synthetic chord (`dispatchContainedKeydown`,
// media-src/src/editing/table-hotkey.ts), which the table, heading, mode and task commands send so
// that Vditor's per-mode logic runs unchanged. Each patch below therefore lets only untrusted
// events through. Every anchor is count-asserted, so a Vditor bump that moves one fails the build.
function assertAnchorCount(code, anchor, name, file) {
  const count = code.split(anchor).length - 1
  if (count !== 1)
    throw new Error(
      `${name}: expected 1 anchor in vditor ${file}, found ${count} (version drift?)`,
    )
}

// util/hotKey.ts: every `matchHotKey` caller (V3 heading size, V4 table chords, V5 Ctrl/Cmd+A in a
// code PRE, V6 task toggle, V7 blockquote nest, V8 popover move/remove, plus the already-inactive
// toolbar, comment, Ctrl+Enter and undo/redo matches) stops matching real keys. No fixed
// widget-local key goes through `matchHotKey`: the V9 Alt+Enter popover hops and the hint keys
// test `event.key` directly, so they keep working.
const MATCH_HOTKEY_SIGNATURE =
  'export const matchHotKey = (hotKey: string, event: KeyboardEvent) => {\n'
export function patchHotKeyTrustedEvents(code) {
  assertAnchorCount(
    code,
    MATCH_HOTKEY_SIGNATURE,
    'patchHotKeyTrustedEvents',
    'util/hotKey.ts',
  )
  return code.replace(
    MATCH_HOTKEY_SIGNATURE,
    MATCH_HOTKEY_SIGNATURE +
      "    // Task 580 CP2-10 (VMDE patch): real keys belong to VS Code keybindings; only VMDE's\n" +
      '    // untrusted synthetic chords may still run a Vditor hotkey.\n' +
      '    if (event.isTrusted) {\n' +
      '        return false;\n' +
      '    }\n',
  )
}

// util/editorCommonEvent.ts: the V1 heading (Ctrl/Cmd+Alt+1..6) and V2 edit-mode (Ctrl/Cmd+Alt+7..9)
// blocks test the modifiers themselves rather than calling `matchHotKey`. Chained into that file's
// registry entry with its three other patches.
const DIGIT_HEADING_ANCHOR =
  '        if (isCtrl(event) && event.altKey && !event.shiftKey && /^Digit[1-6]$/.test(event.code)) {'
const DIGIT_MODE_ANCHOR =
  '        if (isCtrl(event) && event.altKey && !event.shiftKey && /^Digit[7-9]$/.test(event.code)) {'
export function patchDigitChordsUntrusted(code) {
  for (const anchor of [DIGIT_HEADING_ANCHOR, DIGIT_MODE_ANCHOR])
    assertAnchorCount(
      code,
      anchor,
      'patchDigitChordsUntrusted',
      'util/editorCommonEvent.ts',
    )
  return code
    .replace(
      DIGIT_HEADING_ANCHOR,
      '        // Task 580 CP2-10 (VMDE patch): only the untrusted chord vmde.format.heading1..6 sends.\n' +
        DIGIT_HEADING_ANCHOR.replace(
          'if (isCtrl(event)',
          'if (!event.isTrusted && isCtrl(event)',
        ),
    )
    .replace(
      DIGIT_MODE_ANCHOR,
      '        // Task 580 CP2-10 (VMDE patch): only the untrusted chord vmde.switchTo* sends.\n' +
        DIGIT_MODE_ANCHOR.replace(
          'if (isCtrl(event)',
          'if (!event.isTrusted && isCtrl(event)',
        ),
    )
}

// util/editorCommonEvent.ts: the editor's keydown listener hands every Tab, whatever its modifiers, to
// the per-mode Tab handling (indent / tab character). Ctrl/Cmd+Tab and Alt+Tab are VS Code chords
// (editor switching) and must not edit the document, so they return before that handling. No
// preventDefault: VS Code still receives the chord. Task 659.
const EDITOR_KEYDOWN_ANCHOR =
  'editorElement.addEventListener("keydown", (event: KeyboardEvent & { target: HTMLElement }) => {'
export function patchModifiedTabInert(code) {
  assertAnchorCount(
    code,
    EDITOR_KEYDOWN_ANCHOR,
    'patchModifiedTabInert',
    'util/editorCommonEvent.ts',
  )
  return code.replace(
    EDITOR_KEYDOWN_ANCHOR,
    `${EDITOR_KEYDOWN_ANCHOR}\n` +
      '            // Task 659 (VMDE patch): a modified Tab is a VS Code chord, not an indent; leave it unhandled.\n' +
      '            if (event.key === "Tab" && (isCtrl(event) || event.altKey)) {\n' +
      '                return;\n' +
      '            }',
  )
}

// wysiwyg/processKeydown.ts: V10, the WYSIWYG blockquote exits (Alt+Enter inserts a paragraph after
// the top blockquote, Ctrl/Cmd+Alt+Enter before it), is removed outright (Owner answer Q4). With
// the Find widget open, Ctrl/Cmd+Alt+Enter is also Replace All, so the chord did both. Removing the
// block also lets an Alt+Enter inside a quoted link or heading reach the V9 popover hop below it.
// The block is cut between its first statement and its closing braces; the cut is asserted to hold
// both exits and nothing longer than the block itself.
const BLOCKQUOTE_EXIT_START =
  '    const topBQElement = hasTopClosestByTag(startContainer, "BLOCKQUOTE");\n'
const BLOCKQUOTE_EXIT_END =
  '            afterRenderEvent(vditor);\n' +
  '            scrollCenter(vditor);\n' +
  '            event.preventDefault();\n' +
  '            return true;\n' +
  '        }\n' +
  '    }\n'
export function patchWysiwygBlockquoteExits(code) {
  assertAnchorCount(
    code,
    BLOCKQUOTE_EXIT_START,
    'patchWysiwygBlockquoteExits',
    'wysiwyg/processKeydown.ts',
  )
  const start = code.indexOf(BLOCKQUOTE_EXIT_START)
  const endAt = code.indexOf(BLOCKQUOTE_EXIT_END, start)
  const block =
    endAt === -1 ? '' : code.slice(start, endAt + BLOCKQUOTE_EXIT_END.length)
  if (
    !block.includes('range.setStartAfter(topBQElement);') ||
    !block.includes('range.setStartBefore(topBQElement);') ||
    block.split('\n').length > 26
  )
    throw new Error(
      'patchWysiwygBlockquoteExits: blockquote exit block not found in vditor wysiwyg/processKeydown.ts (version drift?)',
    )
  return (
    code.slice(0, start) +
    '    // Task 580 CP2-10 (VMDE patch): the Alt+Enter / Ctrl+Alt+Enter blockquote exits are removed.\n' +
    code.slice(start + block.length)
  )
}
// util/fixBrowserBehavior.ts: Vditor's block-escape arrows (Task 580 CP2-14). `insertAfterBlock` /
// `insertBeforeBlock` (called for IR and WYSIWYG code blocks, tables, blockquotes and the ToC) and
// `fixTable`'s ArrowUp/ArrowDown branches move the caret out of a table or code block, inserting an
// empty paragraph when the neighbor is another table or block. None of them checks modifiers, so
// Alt+Up/Down (Move Block), Shift+Alt+Left/Right (Expand/Shrink Selection) and any other modified
// arrow also inserted that paragraph, before VS Code ran the key's bound command. The negative
// sweep (media-src/e2e/shortcut-negative.spec.ts) found it. A bound default key must not also run a
// Vditor action, so these paths now ignore an arrow held with Alt, Ctrl or Meta; plain and
// Shift-only arrows, and insertBeforeBlock's Backspace branch, are unchanged.
// Task 714 (D2): Shift+ArrowUp/Down is a text-selection key, so it joins the modified arrows that
// skip the block escape. Shift+ArrowLeft/Right keep Vditor's path (outside D2).
const MODIFIED_ARROW_GUARD =
  '((event.altKey || event.ctrlKey || event.metaKey) && event.key.indexOf("Arrow") === 0) || ' +
  '(event.shiftKey && (event.key === "ArrowUp" || event.key === "ArrowDown"))'
const INSERT_AFTER_SIGNATURE =
  'export const insertAfterBlock = (vditor: IVditor, event: KeyboardEvent, range: Range, element: HTMLElement,\n' +
  '                                 blockElement: HTMLElement) => {\n'
const INSERT_BEFORE_SIGNATURE =
  'export const insertBeforeBlock = (vditor: IVditor, event: KeyboardEvent, range: Range, element: HTMLElement,\n' +
  '                                  blockElement: HTMLElement) => {\n'
const TABLE_ARROW_UP_ANCHOR =
  '        if (event.key === "ArrowUp") {\n            event.preventDefault();\n'
const TABLE_ARROW_DOWN_ANCHOR =
  '        if (event.key === "ArrowDown") {\n            event.preventDefault();\n'
export function patchModifiedArrowBlockEscape(code) {
  for (const anchor of [
    INSERT_AFTER_SIGNATURE,
    INSERT_BEFORE_SIGNATURE,
    TABLE_ARROW_UP_ANCHOR,
    TABLE_ARROW_DOWN_ANCHOR,
  ])
    assertAnchorCount(
      code,
      anchor,
      'patchModifiedArrowBlockEscape',
      'util/fixBrowserBehavior.ts',
    )
  const guard =
    '    // Task 580 CP2-14 (VMDE patch): a modified arrow is a VS Code keybinding, not a block escape.\n' +
    '    // Task 714 (VMDE patch): Shift+ArrowUp/Down extends the text selection, it never escapes or inserts a block.\n' +
    `    if (${MODIFIED_ARROW_GUARD}) {\n` +
    '        return false;\n' +
    '    }\n'
  const tableBranch = (anchor) =>
    '        // Task 580 CP2-14 (VMDE patch): a modified arrow is a VS Code keybinding, not a row move.\n' +
    '        // Task 714 (VMDE patch): Shift+ArrowUp/Down extends the text selection, it never moves the caret out.\n' +
    anchor.replace(
      ') {\n',
      ' && !event.shiftKey && !event.altKey && !event.ctrlKey && !event.metaKey) {\n',
    )
  return code
    .replace(INSERT_AFTER_SIGNATURE, INSERT_AFTER_SIGNATURE + guard)
    .replace(INSERT_BEFORE_SIGNATURE, INSERT_BEFORE_SIGNATURE + guard)
    .replace(TABLE_ARROW_UP_ANCHOR, tableBranch(TABLE_ARROW_UP_ANCHOR))
    .replace(TABLE_ARROW_DOWN_ANCHOR, tableBranch(TABLE_ARROW_DOWN_ANCHOR))
}

// Task 714 (D2, D5): a Shift+Arrow selection key keeps the selection anchor where the user started.
// Measured in the real webview (stack of each live Range write during the key):
// - `fixCursorDownInlineMath` (util/fixBrowserBehavior.ts, called from IR and WYSIWYG
//   processKeydown) moves the live range start before / after an inline math or inline HTML node
//   on ArrowUp/Down, so Shift+ArrowUp/Down from inside the node lost the anchor.
// - The IR and WYSIWYG keyup listeners reveal a code block's source when the range start sits in its
//   rendered preview and collapse the range into that source. Shift+ArrowUp extends the focus into
//   the previous block's preview, so the selection collapsed. These guards read the selection, not
//   the Shift key: Shift may be released before the arrow, so the arrow's keyup can lack shiftKey.
// - The hint list (hint/index.ts `select`) takes ArrowUp/Down as its own navigation keys while it is
//   open, also with Shift held, so Shift+ArrowUp/Down did nothing in an IR emoji shortcode.
// Each path skips a Shift-held key; plain arrows keep Vditor's behavior.
const INLINE_MATH_CALL = '    fixCursorDownInlineMath(range, event.key);\n'
export function patchShiftArrowInlineMath(code, file) {
  assertAnchorCount(code, INLINE_MATH_CALL, 'patchShiftArrowInlineMath', file)
  return code.replace(
    INLINE_MATH_CALL,
    '    // Task 714 (VMDE patch): Shift+ArrowUp/Down extends the selection from inside the node.\n' +
      '    if (!event.shiftKey) {\n' +
      '        fixCursorDownInlineMath(range, event.key);\n' +
      '    }\n',
  )
}
const IR_KEYUP_PREVIEW_ANCHOR = '            if (previewRenderElement) {\n'
export function patchIrShiftArrowPreview(code) {
  assertAnchorCount(
    code,
    IR_KEYUP_PREVIEW_ANCHOR,
    'patchIrShiftArrowPreview',
    'ir/index.ts',
  )
  return code.replace(
    IR_KEYUP_PREVIEW_ANCHOR,
    '            // Task 714 (VMDE patch): a selection that reaches a preview stays a selection.\n' +
      '            if (previewRenderElement && range.collapsed) {\n',
  )
}
const WYSIWYG_KEYUP_PREVIEW_ANCHOR =
  '            // 上下左右，删除遇到块预览的处理\n'
export function patchWysiwygShiftArrowPreview(code) {
  assertAnchorCount(
    code,
    WYSIWYG_KEYUP_PREVIEW_ANCHOR,
    'patchWysiwygShiftArrowPreview',
    'wysiwyg/index.ts',
  )
  return code.replace(
    WYSIWYG_KEYUP_PREVIEW_ANCHOR,
    '            // Task 714 (VMDE patch): a selection that reaches a preview stays a selection.\n' +
      '            if (!range.collapsed) {\n' +
      '                return;\n' +
      '            }\n' +
      WYSIWYG_KEYUP_PREVIEW_ANCHOR,
  )
}
const HINT_SELECT_ANCHOR =
  '        const currentHintElement: HTMLElement = this.element.querySelector(".vditor-hint--current");\n'
export function patchHintShiftArrow(code) {
  assertAnchorCount(
    code,
    HINT_SELECT_ANCHOR,
    'patchHintShiftArrow',
    'hint/index.ts',
  )
  return code.replace(
    HINT_SELECT_ANCHOR,
    '        // Task 714 (VMDE patch): Shift+ArrowUp/Down extends the text selection, not the hint choice.\n' +
      '        if (event.shiftKey && (event.key === "ArrowUp" || event.key === "ArrowDown")) {\n' +
      '            return false;\n' +
      '        }\n' +
      HINT_SELECT_ANCHOR,
  )
}

// patchIrBlurExpand: Vditor's blurEvent (editorCommonEvent.ts) removes `vditor-ir__node--expand`
// from the edited node on EVERY blur. In the VS Code webview a click inside the editor causes a
// transient blur→refocus, so --expand is dropped mid-click → our CSS stops hiding the rendered
// `.vditor-ir__preview` → the syntax-highlighted render flashes until mouseup re-expands it (very
// visible when clicking to reposition the caret in a code block). Defer the collapse to the next
// frame and skip it if focus has returned to the editor — so a transient blur no longer collapses,
// while a genuine blur (focus truly left) still collapses one frame later.
const IR_BLUR_EXPAND_ANCHOR =
  'expandElement.classList.remove("vditor-ir__node--expand");'
export function patchIrBlurExpand(code) {
  if (!code.includes(IR_BLUR_EXPAND_ANCHOR)) {
    throw new Error(
      'fixIrBlurExpand: anchor not found in vditor util/editorCommonEvent.ts (version drift?)',
    )
  }
  return code.replace(
    IR_BLUR_EXPAND_ANCHOR,
    'requestAnimationFrame(() => { const ae = document.activeElement; ' +
      'if (ae !== editorElement && !editorElement.contains(ae)) { ' +
      'expandElement.classList.remove("vditor-ir__node--expand"); } });',
  )
}

// Task 286 — IR marker expansion is selection-driven in editor-caret.ts. Keeping Vditor's Arrow
// keyup call would synchronously collapse the previous node before the frame-coalesced controller
// can preserve it for the dwell window, recreating the traversal flash on the old whitelist path.
// The Firefox Backspace and unidentified-IME repair calls remain untouched.
const IR_ARROW_EXPAND_ANCHOR = `            } else if (event.key.indexOf("Arrow") > -1) {
                if (event.key === "ArrowLeft" || event.key === "ArrowRight") {
                    processHint(vditor);
                }
                expandMarker(range, vditor);
            } else if (event.keyCode === 229 && event.code === "" && event.key === "Unidentified") {`
export function patchIrSelectionMarkerReveal(code) {
  if (!code.includes(IR_ARROW_EXPAND_ANCHOR)) {
    throw new Error(
      'patchIrSelectionMarkerReveal: Arrow marker anchor not found in vditor ir/index.ts (version drift?)',
    )
  }
  return code.replace(
    IR_ARROW_EXPAND_ANCHOR,
    IR_ARROW_EXPAND_ANCHOR.replace(
      '                expandMarker(range, vditor);\n',
      '                // Task 286 (VMDE patch): selectionchange owns marker reveal + dwell.\n',
    ),
  )
}
// Task 711 — a cancelled IME composition reformats the document. With IBus, Ctrl+Shift+U and then
// Escape cancels the composition: the input method sends an empty composition update, an input
// event and `compositionend` with empty data, and the editor text is as it was at
// `compositionstart`. Vditor's IR and WYSIWYG `compositionend` listeners (ir/index.ts,
// wysiwyg/index.ts) call `input()` on every non-Firefox `compositionend`, so the block is rebuilt and
// the whole-document serialization is posted: a file that does not round-trip byte for byte became
// dirty and was rewritten in Lute's form (measured in Task 698 Part 2c, 174517 to 181855 characters).
//
// "Cancelled" is the SV definition (Task 629 c): empty `compositionend.data` and no text change since
// `compositionstart`. The listener records the editor's `textContent` at `compositionstart` and, at
// `compositionend`, skips only the `input()` call when the data is empty and the text is identical;
// `composingLock` is still released. A committed composition, an empty one that changed the text,
// and a `compositionend` without a recorded start run `input()` exactly as before. A source patch,
// not a VMDE listener: skipping Vditor's own listener from outside would need stopPropagation, which
// also skips the `composingLock = false` reset and every later listener on the element.
//
// WYSIWYG only: its `input` listener calls `afterRenderEvent` for the composition's own input events
// while `composingLock` is set (IR returns before `processAfterRender` there), and that timer (the
// Task 601 `vmdeAfterRender` record, see patchAfterRenderRecord) fires after `compositionend` and
// posts the whole-document serialization (measured: 174517 to 181842 characters with `input()`
// already skipped). At a cancelled `compositionend` the record is retired (timer cleared, record
// dropped, as `retireAfterRenderRecords` in undo-boundaries.ts does), but only when no record was
// pending at `compositionstart`: a pending record carries an earlier real edit and is kept.
const COMPOSITION_SENTINEL = 'vmdeCompositionText'
const COMPOSITION_ANCHORS = {
  ir: {
    file: 'ir/index.ts',
    start:
      '        this.element.addEventListener("compositionstart", (event: InputEvent) => {\n' +
      '            this.composingLock = true;\n' +
      '        });',
    input:
      '            if (!isFirefox()) {\n' +
      '                input(vditor, getSelection().getRangeAt(0).cloneRange());\n' +
      '            }\n' +
      '            this.composingLock = false;',
  },
  wysiwyg: {
    file: 'wysiwyg/index.ts',
    retireRecord: true,
    start:
      '        this.element.addEventListener("compositionstart", () => {\n' +
      '            this.composingLock = true;\n' +
      '        });',
    input:
      '            if (!isFirefox()) {\n' +
      '                input(vditor, getSelection().getRangeAt(0).cloneRange(), event);\n' +
      '            }\n' +
      '            this.composingLock = false;',
  },
}
function patchCancelledComposition(code, mode) {
  const { file, start, input, retireRecord } = COMPOSITION_ANCHORS[mode]
  const name = `patchCancelledComposition(${mode})`
  if (code.includes(COMPOSITION_SENTINEL)) {
    throw new Error(
      `${name}: vditor ${file} is already patched (applied twice?)`,
    )
  }
  for (const [label, anchor] of [
    ['compositionstart', start],
    ['compositionend input()', input],
  ]) {
    const count = code.split(anchor).length - 1
    if (count !== 1) {
      throw new Error(
        `${name}: expected 1 ${label} anchor in vditor ${file}, found ${count} (version drift?)`,
      )
    }
  }
  const recordStart = retireRecord
    ? '        // Task 711 (VMDE patch): the after-render record pending at compositionstart, if any.\n' +
      '        let vmdeCompositionRecord: unknown;\n'
    : ''
  const recordCapture = retireRecord
    ? '            vmdeCompositionRecord = (this as any).vmdeAfterRender;\n'
    : ''
  const recordRetire = retireRecord
    ? '            // Task 711 (VMDE patch): retire the record armed only by the cancelled composition.\n' +
      '            const vmdeRecord = (this as any).vmdeAfterRender;\n' +
      '            if (vmdeCancelled && vmdeRecord && vmdeCompositionRecord === undefined) {\n' +
      '                clearTimeout(vmdeRecord.timer);\n' +
      '                (this as any).vmdeAfterRender = undefined;\n' +
      '            }\n' +
      '            vmdeCompositionRecord = undefined;\n'
    : ''
  return code
    .replace(
      start,
      `        // Task 711 (VMDE patch): the editor text at compositionstart, to recognize a cancel.\n` +
        `        let ${COMPOSITION_SENTINEL}: string | null = null;\n` +
        recordStart +
        start.replace(
          '            this.composingLock = true;\n',
          '            this.composingLock = true;\n' +
            `            ${COMPOSITION_SENTINEL} = this.element.textContent;\n` +
            recordCapture,
        ),
    )
    .replace(
      input,
      '            // Task 711 (VMDE patch): a cancelled composition (empty data, text unchanged) changed\n' +
        '            // nothing; input() would rebuild the block and post the whole-document serialization.\n' +
        `            const vmdeCancelled = !event.data && this.element.textContent === ${COMPOSITION_SENTINEL};\n` +
        `            ${COMPOSITION_SENTINEL} = null;\n` +
        recordRetire +
        input.replace(
          'if (!isFirefox()) {',
          'if (!isFirefox() && !vmdeCancelled) {',
        ),
    )
}
export const patchIrCancelledComposition = (code) =>
  patchCancelledComposition(code, 'ir')
export const patchWysiwygCancelledComposition = (code) =>
  patchCancelledComposition(code, 'wysiwyg')

// Task 385 — the clipboard on a COLLAPSED caret. Both defects were probe-confirmed in task 191
// (`media-src/e2e/copy-cut-probes.spec.ts`, PROBE-14/15) and deliberately left in place then,
// pending a product decision. The decision: a VS Code editor must behave like VS Code.
//
// `cutEvent` calls `copy(...)` and then `document.execCommand("delete")` UNCONDITIONALLY. The
// IR/WYSIWYG `copy` early-returns on an empty selection, so with a collapsed caret nothing reaches
// the clipboard — but the delete still runs, and Ctrl+X becomes a SILENT BACKSPACE that eats the
// character before the caret. VS Code cuts the whole line there; it never eats one character.
//
// Two different remedies, because the two keys need different ones:
//   - COPY expands the collapsed selection to the current block (in the `beforecopy` listener in
//     clipboard-line.ts since Task 580; the call below is the fallback for a copy event that had
//     no before-event), so Vditor's own serializer produces real markdown for the line.
//   - CUT is simply made INERT when the selection is collapsed. Expanding there was tried and
//     rejected: the browser cuts natively AND Vditor's deferred `execCommand("delete")` then fires
//     against a since-collapsed selection, deleting part of the block. A no-op is strictly better
//     than both that and the stealth backspace; line-cut parity is follow-up work, not shipped
//     half-done.
const COPY_EVENT_ANCHOR = `        editorElement.addEventListener("copy", (event: ClipboardEvent) => copy(event, vditor));`
const CUT_EVENT_ANCHOR = `        editorElement.addEventListener("cut", (event: ClipboardEvent) => {
            copy(event, vditor);`
const CUT_DELETE_ANCHOR = `            document.execCommand("delete");`
export function patchClipboardCollapsed(code) {
  if (
    !code.includes(COPY_EVENT_ANCHOR) ||
    !code.includes(CUT_EVENT_ANCHOR) ||
    !code.includes(CUT_DELETE_ANCHOR)
  ) {
    throw new Error(
      'patchClipboardCollapsed: copy/cut anchors not found in vditor util/editorCommonEvent.ts (version drift?)',
    )
  }
  return code
    .replace(
      COPY_EVENT_ANCHOR,
      `        editorElement.addEventListener("copy", (event: ClipboardEvent) => {
            (window as any).__vmdeExpandToLine?.(editorElement);
            copy(event, vditor);
        });`,
    )
    .replace(
      CUT_EVENT_ANCHOR,
      // The live selection CANNOT be trusted here. Measured in a real VS Code: the webview's own
      // clipboard bridge answers Ctrl+X by calling document.execCommand("cut") from a host-message
      // handler, and by the time this listener runs the selection reports collapsed === false — an
      // empty range that is nonetheless not collapsed. Reading it let execCommand("delete") through
      // and the stealth backspace this guard exists to prevent happened anyway, one character every
      // time. So ask clipboard-line.ts what its `beforecut` listener saw (Task 580; it was the
      // Ctrl+X keydown before), and only fall back to the live selection for a cut that had no
      // before-event (a synthetic ClipboardEvent).
      `        editorElement.addEventListener("cut", (event: ClipboardEvent) => {
            const vmdeIntent = (window as any).__vmdeTakeCutIntent?.();
            const vmdeSel = window.getSelection();
            const vmdeCollapsed = typeof vmdeIntent === "boolean" ? vmdeIntent :
                (!vmdeSel || vmdeSel.rangeCount === 0 ||
                vmdeSel.getRangeAt(0).collapsed);
            copy(event, vditor);`,
    )
    .replace(
      CUT_DELETE_ANCHOR,
      `            if (!vmdeCollapsed) { document.execCommand("delete"); }`,
    )
}

// Task 387 — cutting a selected multi-line paragraph left its last line behind (85 of ~96
// characters removed, measured on a real selection in a real VS Code). Same root cause as task
// 393's paste bug, instrumented there: VS Code's webview clipboard bridge answers Ctrl+X by
// calling document.execCommand("cut") from a host-message handler, so the `execCommand("delete")`
// above (task 385's guarded version) runs WITH execCommand already on the call stack — genuinely
// re-entrant. A forced-synchronous probe proved what Chromium does with that: silently REFUSE it
// (`execCommand` returns `false`, nothing deleted, no throw). The old `fixCut()` (utils.ts)
// deferred it into a `setTimeout` instead, which let it eventually fire — but a macrotask later,
// against whatever the selection had collapsed to by then: `deleteContentBackward` against an
// empty range, not the cut range. That is the measured 85-character loss.
//
// The fix mirrors task 393's: `range.deleteContents()` is a plain DOM mutation, not an editing
// command, so the recursion guard never applies and it cannot race a later selection state. Unlike
// `insertHTML`'s delete (task 393), cut has no manual re-spin afterward to fall back on — normally
// `execCommand("delete")`'s native "input" event drives Vditor's OWN `input()` pipeline (spin +
// undo-stack entry), which `deleteContents()` does not fire. So this re-drives it BY HAND, the same
// way `fixCodeBlock`'s Enter handler already does after its own `range.extractContents()` in this
// same vendored file (`IRInput(vditor, range)` / `input(vditor, range)`) — a precedented pattern in
// this exact codebase for "I mutated the DOM programmatically, now make Vditor treat it like a real
// edit" (spin, re-render, ONE undo-stack entry), not a new mechanism.
//
// sv is DELIBERATELY EXCLUDED, the hard way. Measured (real clipboard, real Ctrl+X, both a
// minimal fixture and the full torture.md fixture) that sv's cut was NEVER broken — its
// execCommand("delete") is not refused the way ir/wysiwyg's is. First attempt routed sv through
// the same deleteContents() path anyway (simpler code, one less branch) and that BROKE sv: the
// DOM mutation happened, but sv has no IRInput/wysiwyg-input equivalent to re-drive by hand, so
// nothing told sv's own render/sync pipeline the edit happened and the cut silently no-opped —
// caught by an e2e regression pin, not inspection. sv keeps its original, already-correct call.
//
// Multi-BLOCK selections (task 387 follow-up, measured before writing any code): a selection
// spanning several top-level paragraphs does NOT lose data with the fix above — clipboard, the
// removed range, and undo were all verified correct on a real 3-paragraph cut. The one real
// defect: `Range.deleteContents()` does not merge block-level ancestors the way a native
// contenteditable delete does. Deleting "…start[SELECTED ACROSS PARAGRAPHS]end…" leaves the
// remaining prefix and suffix as TWO separate `<p>` elements (a spurious paragraph break) instead
// of one joined paragraph — `deleteContents()` only removes/splices nodes between the boundary
// points, it never merges the partially-contained ancestors themselves. Fixed by merging them
// back by hand when it's the plain, common shape both sides being ordinary top-level `<p>`
// paragraphs (the parent is the editor root itself) — exactly the single-soft-break-paragraph
// case this bug was originally reported against, generalised to N adjacent paragraphs. Anything
// more structurally exotic (a selection crossing into a list item, blockquote, table, or code
// block) is deliberately left unmerged: `deleteContents()`'s default (no data loss, just two
// fragments instead of one) is safe, and inventing a general block-type-pairwise merge algorithm
// for every combination is the redesign-scale risk this task was scoped to avoid.
const CUT_SELECTION_IMPORT_ANCHOR = `import {getCursorPosition, getEditorRange} from "./selection";`
const CUT_HASCLOSEST_IMPORT_ANCHOR = `import {hasClosestByAttribute, hasClosestByMatchTag} from "./hasClosest";`
const CUT_SYNC_DELETE_ANCHOR = `            if (!vmdeCollapsed) { document.execCommand("delete"); }`
export function patchCutDeleteSync(code) {
  if (
    !code.includes(CUT_SELECTION_IMPORT_ANCHOR) ||
    !code.includes(CUT_HASCLOSEST_IMPORT_ANCHOR) ||
    !code.includes(CUT_SYNC_DELETE_ANCHOR)
  ) {
    throw new Error(
      'patchCutDeleteSync: import/delete anchors not found in vditor util/editorCommonEvent.ts (version drift?)',
    )
  }
  return code
    .replace(
      CUT_SELECTION_IMPORT_ANCHOR,
      `import {getCursorPosition, getEditorRange, setSelectionFocus} from "./selection";
import {input as vmdeIRInput} from "../ir/input";
import {input as vmdeWysiwygInput} from "../wysiwyg/input";`,
    )
    .replace(
      CUT_HASCLOSEST_IMPORT_ANCHOR,
      `import {hasClosestBlock, hasClosestByAttribute, hasClosestByMatchTag} from "./hasClosest";`,
    )
    .replace(
      CUT_SYNC_DELETE_ANCHOR,
      // sv is deliberately excluded — measured that sv's execCommand("delete") is NOT re-entrant
      // (it works, unlike ir/wysiwyg's) and, the harder way, that routing it through
      // deleteContents() anyway breaks it: sv has no equivalent of IRInput/wysiwyg input to
      // re-drive by hand, so the DOM mutation never reaches its own render/sync pipeline and the
      // cut silently no-ops. sv keeps the original (already-correct-for-sv) call.
      // Task 614: for a collapsed line cut, clipboard-line.ts first moves the selection from the
      // copied line to a range that deletes the same text, because Chromium's delete of a range
      // starting at an SV line start also eats the previous line's hidden newline.
      // Task 619: the same Chromium delete eats that newline for a real selection that starts at a
      // line start. sv-selection-edit-dom.ts owns that delete (DOM-exact, then Vditor's own SV input
      // path) and returns true when it performed it, synchronously, so no execCommand runs. A
      // line cut (selection moved above) and every selection it does not own keep execCommand.
      `            if (!vmdeCollapsed) {
                if (vditor.currentMode === "sv") {
                    const vmdeSvLineCut = (window as any).__vmdeSelectSvLineDelete?.();
                    if (vmdeSvLineCut || !(window as any).__vmdeSvOwnedDelete?.()) {
                        document.execCommand("delete");
                    }
                } else {
                    const vmdeCutRange = getEditorRange(vditor);
                    if (vmdeCutRange.toString() !== "") {
                        const vmdeEditorEl = vditor[vditor.currentMode].element;
                        const vmdeStartBlock = hasClosestBlock(vmdeCutRange.startContainer);
                        const vmdeEndBlock = hasClosestBlock(vmdeCutRange.endContainer);
                        // Task 534: Range.deleteContents() + hand-driven Vditor input emits no
                        // trusted DOM input. Mark the real cut gesture before mutating so an edit
                        // made during Task 537's initial seed revokes the host-owned snapshot.
                        (window as any).__vmdeMarkCutInput?.();
                        vmdeCutRange.deleteContents();
                        if (vmdeStartBlock && vmdeEndBlock && vmdeStartBlock !== vmdeEndBlock &&
                            vmdeStartBlock.tagName === "P" && vmdeEndBlock.tagName === "P" &&
                            vmdeStartBlock.parentElement === vmdeEditorEl &&
                            vmdeEndBlock.parentElement === vmdeEditorEl &&
                            vmdeEndBlock.isConnected) {
                            const vmdeMergePoint = document.createTextNode("");
                            vmdeStartBlock.appendChild(vmdeMergePoint);
                            while (vmdeEndBlock.firstChild) {
                                vmdeStartBlock.appendChild(vmdeEndBlock.firstChild);
                            }
                            vmdeEndBlock.remove();
                            vmdeCutRange.setStart(vmdeMergePoint, 0);
                        }
                        vmdeCutRange.collapse(true);
                        setSelectionFocus(vmdeCutRange);
                        if (vditor.currentMode === "wysiwyg") {
                            vmdeWysiwygInput(vditor, vmdeCutRange);
                        } else if (vditor.currentMode === "ir") {
                            vmdeIRInput(vditor, vmdeCutRange);
                        }
                    }
                }
            }`,
    )
}

// Task 393 — pasting plain text (or HTML, or a drop) over a non-collapsed selection inserted the
// new content BEFORE the selection instead of replacing it, and ate the selection's last
// character. Measured in a real VS Code with instrumented execCommand: VS Code's webview
// clipboard bridge answers Ctrl+V by calling `document.execCommand("paste")` from a
// host-message handler, so `insertHTML`'s own `document.execCommand("delete", false, "")` below
// runs WITH execCommand already on the call stack — genuinely re-entrant. Chromium's recursion
// guard SILENTLY REFUSES it there (`execCommand` returns `false`, no throw, nothing deleted) —
// confirmed by forcing the call synchronous and diffing the DOM before/after (unchanged). The
// OLD workaround (`fixCut()` in media-src/src/utils.ts, applied globally) deferred every
// `execCommand("delete")` into a `setTimeout` to dodge that guard — which let this one fire, but
// a macrotask later, against whatever the selection had collapsed to by then: a stealth
// backspace, one character short. `range.deleteContents()` is a plain DOM mutation, not an
// editing command, so the recursion guard never applies and it can never race a later selection
// state — it runs at the exact moment the still-valid `range` describes the selection.
//
// It fires no native `input` event, unlike `execCommand("delete")` — so `preventInput` (which
// exists only so the IR/WYSIWYG `input` listener can swallow THAT event once and call
// `processAfterRender` itself, see ir/index.ts and wysiwyg/index.ts) must NOT be set here: with
// nothing to swallow, the flag would stay `true` and wrongly intercept the very next real
// keystroke's `input` event.
const INSERT_HTML_DELETE_ANCHOR = `    const range = getEditorRange(vditor);
    if (range.toString() !== "") {
        vditor[vditor.currentMode].preventInput = true;
        document.execCommand("delete", false, "");
    }`
export function patchInsertHtmlDelete(code) {
  if (!code.includes(INSERT_HTML_DELETE_ANCHOR)) {
    throw new Error(
      'patchInsertHtmlDelete: delete anchor not found in vditor util/selection.ts (version drift?)',
    )
  }
  return code.replace(
    INSERT_HTML_DELETE_ANCHOR,
    `    const range = getEditorRange(vditor);
    if (range.toString() !== "") {
        range.deleteContents();
    }`,
  )
}

// The same collapsed-caret story on the COPY side, in split mode only. `sv`'s copy handler writes
// `getSelectText(...)` to text/plain with no empty-selection guard (IR and WYSIWYG both have one),
// so a Ctrl+C with nothing selected sets text/plain to "" — it does not merely fail to copy, it
// WIPES whatever was on the clipboard. That is the user-visible "copy/paste doesn't work": copy,
// then paste, and nothing comes back. Expand to the line first, exactly as the cut path does, and
// bail out entirely if there is nothing to copy rather than clobbering the clipboard.
const SV_COPY_ANCHOR = `    private copy(event: ClipboardEvent, vditor: IVditor) {
        event.stopPropagation();
        event.preventDefault();
        event.clipboardData.setData("text/plain", getSelectText(vditor[vditor.currentMode].element));`
// Task 733 / 045 (F2): Vditor's Source `compositionend` handler (`sv/index.ts`) rebuilds the caret block
// (or the whole root, for a caret on the root) through `inputEvent` after every composition, so a
// composition that changed nothing still re-spins the Source, renders, publishes (`options.input`) and
// replaces the pending Task 601 checkpoint of an earlier edit with its own. The handler now asks
// `window.__vmdeSourceCompositionEnd(event)` (boot/finish-init.ts `installSourceEditSignals`) first; `false`
// (nothing changed) skips that rebuild. The composing lock is still released. Without the hook, or for
// any other answer, the handler runs as upstream. Chained after `patchSvCopyGuard`.
const SV_COMPOSITION_END_ANCHOR =
  '        this.element.addEventListener("compositionend", (event: InputEvent) => {\n' +
  '            if (!isFirefox()) {\n' +
  '                inputEvent(vditor, event);\n'
export function patchSvCompositionEndRebuild(code) {
  if (code.includes('__vmdeSourceCompositionEnd')) {
    throw new Error(
      'patchSvCompositionEndRebuild: vditor sv/index.ts is already patched (applied twice?)',
    )
  }
  assertOneAnchor(
    code,
    SV_COMPOSITION_END_ANCHOR,
    'patchSvCompositionEndRebuild',
    'sv/index.ts',
  )
  return code.replace(
    SV_COMPOSITION_END_ANCHOR,
    '        this.element.addEventListener("compositionend", (event: InputEvent) => {\n' +
      '            // Task 733 / 045 (VMDE patch): a composition that changed nothing is not rebuilt.\n' +
      '            if (!isFirefox() && (window as any).__vmdeSourceCompositionEnd?.(event) !== false) {\n' +
      '                inputEvent(vditor, event);\n',
  )
}

export function patchSvCopyGuard(code) {
  if (!code.includes(SV_COPY_ANCHOR)) {
    throw new Error(
      'patchSvCopyGuard: copy anchor not found in vditor sv/index.ts (version drift?)',
    )
  }
  return code.replace(
    SV_COPY_ANCHOR,
    `    private copy(event: ClipboardEvent, vditor: IVditor) {
        (window as any).__vmdeExpandToLine?.(vditor[vditor.currentMode].element);
        const vmdeText = getSelectText(vditor[vditor.currentMode].element);
        if (vmdeText === "") {
            return;
        }
        event.stopPropagation();
        event.preventDefault();
        event.clipboardData.setData("text/plain", vmdeText);`,
  )
}

// Task 57 — KaTeX error resilience. Vditor's `katex.renderToString` (mathRender.ts)
// passes no `throwOnError`/`strict`, so one malformed formula can throw and break
// the render instead of showing KaTeX's inline red error. Inject the resilient
// options into the (single) katex call. Anchored on the call open so the MathJax
// branch that shares `macros: options.math.macros` is left untouched.
const MATH_ANCHOR = 'katex.renderToString(math, {'
const MATH_IMPORT_ANCHOR = 'import {mathRenderAdapter} from "./adapterRender";'
const MATH_SOURCE_ANCHOR =
  '                    const math = code160to32(mathRenderAdapter.getCode(mathElement));\n' +
  '                    mathElement.setAttribute("data-math", math);'
const MATH_DISPLAY_ANCHOR =
  '                            displayMode: mathElement.tagName === "DIV",'
const MATHJAX_DISPLAY_ANCHOR =
  '            mathOptions.display = mathElement.tagName === "DIV";'
export function patchMathRender(code) {
  if (
    !code.includes(MATH_ANCHOR) ||
    !code.includes(MATH_IMPORT_ANCHOR) ||
    !code.includes(MATH_SOURCE_ANCHOR) ||
    !code.includes(MATH_DISPLAY_ANCHOR) ||
    !code.includes(MATHJAX_DISPLAY_ANCHOR)
  ) {
    throw new Error(
      'fixMathRender: anchor not found in vditor mathRender.ts (version drift?)',
    )
  }
  return (
    code
      .replace(
        MATH_IMPORT_ANCHOR,
        `${MATH_IMPORT_ANCHOR}\nimport { normalizeGithubInlineMathSource } from "../../../../../src/util/math-source";`,
      )
      .replace(
        MATH_SOURCE_ANCHOR,
        '                    const source = code160to32(mathRenderAdapter.getCode(mathElement));\n' +
          '                    const math = normalizeGithubInlineMathSource(source, mathElement.tagName === "SPAN");\n' +
          '                    mathElement.setAttribute("data-math", source);',
      )
      .replace(
        MATH_ANCHOR,
        `${MATH_ANCHOR}\n                            strict: false,\n                            throwOnError: false,`,
      )
      // Lute emits GitHub's ```math form as PRE > CODE.language-math. Vditor
      // already finds that node, but its DIV-only predicate asks KaTeX for inline
      // layout; keep inline SPAN nodes inline while making the fenced block display.
      .replace(
        MATH_DISPLAY_ANCHOR,
        '                            displayMode: mathElement.tagName === "DIV" || (mathElement.tagName === "CODE" && mathElement.parentElement?.tagName === "PRE"),',
      )
      .replace(
        MATHJAX_DISPLAY_ANCHOR,
        '            mathOptions.display = mathElement.tagName === "DIV" || (mathElement.tagName === "CODE" && mathElement.parentElement?.tagName === "PRE");',
      )
  )
}

export function patchKatexVersion(code, version) {
  const matches =
    code.match(
      /dist\/js\/katex\/(?:katex\.min\.(?:css|js)|mhchem\.min\.js)\?v=0\.16\.9/g,
    ) ?? []
  if (matches.length !== 3) {
    throw new Error(
      'patchKatexVersion: expected three KaTeX 0.16.9 URLs (version drift?)',
    )
  }
  return code.replace(
    /(dist\/js\/katex\/(?:katex\.min\.(?:css|js)|mhchem\.min\.js)\?v=)0\.16\.9/g,
    `$1${version}`,
  )
}
// preview/index.ts shows a hardcoded Chinese toast on Ctrl+C in preview mode
// (`vditor.tip.show(`已复制到剪切板`)` — NOT routed through VditorI18n), so an
// English-locale user copying from the preview sees "已复制到剪切板". VMDE only ever
// calls copyToX with type "default", so the zhihu/wechat branch is dead here — just
// translate the literal the user actually hits to English.
const COPY_TIP_ANCHOR = '已复制到剪切板'
export function patchPreviewCopyTip(code) {
  if (!code.includes(COPY_TIP_ANCHOR)) {
    throw new Error(
      'fixPreviewCopyTip: anchor not found in vditor preview/index.ts (version drift?)',
    )
  }
  return code.replaceAll(COPY_TIP_ANCHOR, 'Copied to clipboard')
}

// Task 386 — copying from the SPLIT-VIEW PREVIEW pane silently did nothing.
//
// `preview/index.ts` handles its own `copy` event by cloning the selection into a temp element and
// calling `copyToX`, which ends in `document.execCommand("copy")` — RE-ENTRANT, because it runs
// inside that very `copy` handler — and then `preventDefault()`s the original event. In a VS Code
// webview (a doubly-nested OOPIF) Chromium refuses the re-entrant clipboard write but STILL RETURNS
// TRUE, so the native copy was cancelled and nothing ever reached the clipboard.
//
// Measured, not deduced: the copy event fired on the pane (`target: P`, clipboardData present),
// `execCommand("copy")` returned `true`, and the system clipboard kept its previous sentinel value —
// while the identical keystroke in the sv EDIT pane, which uses `clipboardData.setData`, copied
// correctly in the same run. That control is what rules out focus, keyboard routing and the VS Code
// clipboard bridge.
//
// Fix: write the event's own `clipboardData`, the mechanism every other pane already uses and which
// is proven to work here. The KaTeX fix-up is kept so pasted math renders. copyToX's white
// background and code-background overrides are deliberately NOT carried over — they exist for the
// WeChat/Zhihu export buttons (which still call copyToX and are untouched), and forcing a white
// background on an ordinary Ctrl+C would paste wrongly into a dark document.
const PREVIEW_COPY_EXEC_ANCHOR = `            this.copyToX(vditor, tempElement, "default");
            event.preventDefault();`
export function patchPreviewCopyClipboardData(code) {
  if (!code.includes(PREVIEW_COPY_EXEC_ANCHOR)) {
    throw new Error(
      'patchPreviewCopyClipboardData: copy anchor not found in vditor preview/index.ts (version drift?)',
    )
  }
  return code.replace(
    PREVIEW_COPY_EXEC_ANCHOR,
    `            tempElement.querySelectorAll(".katex-html .base").forEach((item: HTMLElement) => {
                item.style.display = "initial";
            });
            event.clipboardData.setData("text/html", tempElement.outerHTML);
            event.clipboardData.setData("text/plain", tempElement.textContent || "");
            vditor.tip.show("Copied to clipboard");
            event.preventDefault();`,
  )
}
// Task 390: the link toolbar button ignored a selected URL. Vditor treats the selection as label
// text unconditionally, so selecting `https://example.com` and clicking 🔗 produced
// `[https://example.com](https://)` — the URL became the link TEXT and the destination stayed the
// literal placeholder, i.e. the one thing the user had already supplied was the one thing missing.
//
// A URL-shaped selection now fills BOTH halves: `[https://example.com](https://example.com)`.
// Ordinary text is untouched — it stays the label with the caret in the placeholder destination,
// which is the right behaviour for it and the case a false positive would wreck. The detector lives
// in media-src/src/link-url.ts and reaches these patched Vditor sources through the
// `__vmdeSelectedUrl` global (they cannot import from our bundle); `?.` so a harness without it
// falls back to stock behaviour.
const IR_LINK_INSERT_ANCHOR =
  '                html = `${prefix}${range.toString()}${suffix.replace(")", "<wbr>)")}`;'
export function patchIrLinkSelectedUrl(code) {
  if (!code.includes(IR_LINK_INSERT_ANCHOR)) {
    throw new Error(
      'patchIrLinkSelectedUrl: link anchor not found in vditor ir/process.ts (version drift?)',
    )
  }
  // IR builds the link as an HTML string for insertHTML, so both halves are escaped here — a `&` in
  // a query string would otherwise be parsed as an entity. `<wbr>` after the closing paren leaves
  // the caret past the finished link, since there is nothing left to fill in.
  return code.replace(
    IR_LINK_INSERT_ANCHOR,
    `                const vmdeUrl = (window as any).__vmdeSelectedUrl?.(range.toString());
                const vmdeEsc = (s: string) => s.replace(/&/g, "&amp;").replace(/</g, "&lt;");
                if (vmdeUrl) { (window as any).__vmdeExplicitEdit?.(); }
                html = vmdeUrl
                    ? \`\${prefix}\${vmdeEsc(range.toString())}](\${vmdeEsc(vmdeUrl)}<wbr>)\`
                    : \`\${prefix}\${range.toString()}\${suffix.replace(")", "<wbr>)")}\`;`,
  )
}
// Task 600 B2: blockless IR formatting can insert a new top-level block, while list toggles can
// erase the first paragraph. Guard Vditor's shared toolbar handler for mouse clicks, router-
// dispatched hotkeys, and selection-format-actions.ts:63; the router guard alone misses clicks.
const IR_TOOLBAR_BLOCK_ANCHOR =
  '        const blockElement = hasClosestBlock(range.startContainer);\n' +
  '        if (commandName === "line") {'
const IR_LIST_TOGGLE_ANCHOR =
  '            listToggle(vditor, range, commandName);\n'
export function patchIrBlocklessInlineFormat(code) {
  const blockCount = code.split(IR_TOOLBAR_BLOCK_ANCHOR).length - 1
  if (blockCount !== 1)
    throw new Error(
      `patchIrBlocklessInlineFormat: expected 1 IR toolbar block anchor in vditor ir/process.ts, found ${blockCount} (version drift?)`,
    )
  const listCount = code.split(IR_LIST_TOGGLE_ANCHOR).length - 1
  if (listCount !== 1)
    throw new Error(
      `patchIrBlocklessInlineFormat: expected 1 IR list-toggle anchor in vditor ir/process.ts, found ${listCount} (version drift?)`,
    )
  return code
    .replace(
      IR_TOOLBAR_BLOCK_ANCHOR,
      '        const blockElement = hasClosestBlock(range.startContainer);\n' +
        '        if (!blockElement && (commandName === "bold" || commandName === "italic" ||\n' +
        '            commandName === "strike" || commandName === "inline-code" ||\n' +
        '            commandName === "list" || commandName === "ordered-list" || commandName === "check")) {\n' +
        '            return;\n' +
        '        }\n' +
        '        if (commandName === "line") {',
    )
    .replace(
      IR_LIST_TOGGLE_ANCHOR,
      '            if (!hasClosestBlock(range.startContainer)) { return; }\n' +
        IR_LIST_TOGGLE_ANCHOR,
    )
}
// Task 608: the IR toolbar actions Task 600 left alone (Headings, Link, Code block, Table). A blockless IR range is one that starts
// inside the editor but outside every block (the bare editable root, for example after Ctrl+Home on
// a document that begins with a rule), in an editor that has at least one `:scope > [data-block]`
// child. The empty editor has none, so it keeps Vditor's own paths. The same start test covers a
// non-collapsed range that starts at the root (Owner decision, 2026-10-14).
//
// Headings: `processHeading` falls back to `range.startContainer` when there is no block, so it
// either rewrote the first heading anywhere in the document or wrote text at the root and spun the
// whole editor. It now returns before any write, which covers the Headings panel, the current-heading
// toggle and the Format: Heading N chord, and records no history entry.
const IR_HEADING_ANCHOR =
  '    const headingElement = hasClosestBlock(range.startContainer) || range.startContainer as HTMLElement;\n'
const IR_HEADING_MARKER = 'vmdeBlocklessHeading'
export function patchIrBlocklessHeading(code) {
  if (code.includes(IR_HEADING_MARKER)) {
    throw new Error(
      'patchIrBlocklessHeading: vditor ir/process.ts is already patched (applied twice?)',
    )
  }
  const count = code.split(IR_HEADING_ANCHOR).length - 1
  if (count !== 1)
    throw new Error(
      `patchIrBlocklessHeading: expected 1 heading anchor in vditor ir/process.ts, found ${count} (version drift?)`,
    )
  return code.replace(
    IR_HEADING_ANCHOR,
    IR_HEADING_ANCHOR +
      '    // Task 608 (VMDE patch): refuse at a blockless range. ' +
      IR_HEADING_MARKER +
      '\n' +
      '    if (!hasClosestBlock(range.startContainer) && vditor.ir.element.contains(range.startContainer) &&\n' +
      '        vditor.ir.element.querySelector(":scope > [data-block]")) {\n' +
      '        return;\n' +
      '    }\n',
  )
}
// Link: the toolbar's Link item is a built-in Vditor name merged with a custom `click`, and Vditor's
// MenuItem never calls `click` for an item that has a `prefix`, so this `processToolbar` branch (not
// `insertMarkdownLink` in chrome/toolbar.ts) is the route the button takes. At a blockless range it
// would insert `[](https://)` as a new top-level paragraph, so the branch returns first.
const IR_LINK_ADD_ANCHOR =
  '        } else if (commandName === "link") {\n            let html;\n'
const IR_LINK_MARKER = 'vmdeBlocklessLink'
export function patchIrBlocklessLink(code) {
  if (code.includes(IR_LINK_MARKER)) {
    throw new Error(
      'patchIrBlocklessLink: vditor ir/process.ts is already patched (applied twice?)',
    )
  }
  const count = code.split(IR_LINK_ADD_ANCHOR).length - 1
  if (count !== 1)
    throw new Error(
      `patchIrBlocklessLink: expected 1 link add-branch anchor in vditor ir/process.ts, found ${count} (version drift?)`,
    )
  return code.replace(
    IR_LINK_ADD_ANCHOR,
    '        } else if (commandName === "link") {\n' +
      '            // Task 608 (VMDE patch): refuse at a blockless range. ' +
      IR_LINK_MARKER +
      '\n' +
      '            if (!blockElement && vditor.ir.element.contains(range.startContainer) &&\n' +
      '                vditor.ir.element.querySelector(":scope > [data-block]")) {\n' +
      '                return;\n' +
      '            }\n' +
      '            let html;\n',
  )
}
// Code block and Table: Vditor inserts a span at the root range and spins the whole editor, which
// is clean only at root offset 0; at offset 1 (a rule, then a paragraph) the structure is
// corrupted. A collapsed blockless range first gets an empty `<p data-block="0">` holder at the
// range's root offset and the range moves into it, exactly as Vditor's own empty-editor path does,
// so only that block spins and the bytes equal the in-block empty-paragraph control. A
// non-collapsed range refuses: stock Code and Table would replace the selected blocks with rendered
// text. Chained after `patchIrBlocklessInlineFormat`, which already returns for the inline commands
// at a blockless range, so only code and table reach this branch there.
const IR_INSERT_BRANCH_ANCHOR =
  '            || commandName === "inline-code" || commandName === "code" || commandName === "table") {\n'
const IR_INSERT_MARKER = 'vmdeBlocklessInsert'
export function patchIrBlocklessInsertBlock(code) {
  if (code.includes(IR_INSERT_MARKER)) {
    throw new Error(
      'patchIrBlocklessInsertBlock: vditor ir/process.ts is already patched (applied twice?)',
    )
  }
  const count = code.split(IR_INSERT_BRANCH_ANCHOR).length - 1
  if (count !== 1)
    throw new Error(
      `patchIrBlocklessInsertBlock: expected 1 code/table branch anchor in vditor ir/process.ts, found ${count} (version drift?)`,
    )
  return code.replace(
    IR_INSERT_BRANCH_ANCHOR,
    IR_INSERT_BRANCH_ANCHOR +
      '            // Task 608 (VMDE patch): ' +
      IR_INSERT_MARKER +
      '\n' +
      '            if ((commandName === "code" || commandName === "table") && !blockElement &&\n' +
      '                vditor.ir.element.contains(range.startContainer) &&\n' +
      '                vditor.ir.element.querySelector(":scope > [data-block]")) {\n' +
      '                if (!range.collapsed) {\n' +
      '                    return;\n' +
      '                }\n' +
      '                const vmdeRoot = vditor.ir.element;\n' +
      '                let vmdeBefore: Node = null;\n' +
      '                if (range.startContainer === vmdeRoot) {\n' +
      '                    vmdeBefore = vmdeRoot.childNodes[range.startOffset] || null;\n' +
      '                } else {\n' +
      '                    vmdeBefore = range.startContainer;\n' +
      '                    while (vmdeBefore.parentNode !== vmdeRoot) {\n' +
      '                        vmdeBefore = vmdeBefore.parentNode;\n' +
      '                    }\n' +
      '                }\n' +
      '                const vmdeHolder = document.createElement("p");\n' +
      '                vmdeHolder.setAttribute("data-block", "0");\n' +
      '                vmdeHolder.innerHTML = "<wbr>";\n' +
      '                vmdeRoot.insertBefore(vmdeHolder, vmdeBefore);\n' +
      '                setRangeByWbr(vmdeRoot, range);\n' +
      '            }\n',
  )
}
// The WYSIWYG twin. It builds a real <a> node rather than an HTML string (so no escaping is needed)
// and then opens the link popover; setting href BEFORE genAPopover is what makes the popover show
// the destination already filled in.
const WYSIWYG_LINK_HREF_ANCHOR =
  '                node.setAttribute("href", "");'
// Task 707: the explicit-edit mark moves to right after this line, so a throwing surroundContents
// leaves no stale mark that could attach `explicitBlock` to a later edit within its 5 s TTL.
const WYSIWYG_LINK_SURROUND_ANCHOR =
  '                node.innerHTML = range.toString();\n' +
  '                range.surroundContents(node);'
export function patchWysiwygLinkSelectedUrl(code) {
  if (!code.includes(WYSIWYG_LINK_HREF_ANCHOR)) {
    throw new Error(
      'patchWysiwygLinkSelectedUrl: link anchor not found in vditor wysiwyg/toolbarEvent.ts (version drift?)',
    )
  }
  if (!code.includes(WYSIWYG_LINK_SURROUND_ANCHOR)) {
    throw new Error(
      'patchWysiwygLinkSelectedUrl: surroundContents anchor not found in vditor wysiwyg/toolbarEvent.ts (version drift?)',
    )
  }
  // Task 707: tighten the range first (a late undo snapshot can leave its start on the end of the
  // previous Text node, which makes surroundContents throw); helper lives in links/link-url.ts.
  return code
    .replace(
      WYSIWYG_LINK_HREF_ANCHOR,
      `                (window as any).__vmdeTightenLinkRange?.(range);
                const vmdeHref = (window as any).__vmdeSelectedUrl?.(range.toString());
                node.setAttribute("href", vmdeHref || "");`,
    )
    .replace(
      WYSIWYG_LINK_SURROUND_ANCHOR,
      `                node.innerHTML = range.toString();
                range.surroundContents(node);
                if (vmdeHref) { (window as any).__vmdeExplicitEdit?.(); }`,
    )
}
// Task 392: pasting a URL should produce a markdown link.
//
// Vditor already handles HALF of this — with text selected it wraps the selection:
// `range.toString() !== "" && IsValidLinkDest(textPlain)` → `[selection](url)`. What it does not do
// is the case the user actually reported: paste a URL with NOTHING selected and you get the bare
// URL as text. This adds only that branch, immediately after Vditor's, so the selected-text
// behaviour is left exactly as it is.
//
// Two guards ride along. The caret must not be inside an existing link — pasting into a
// destination has to stay literal — and code is already excluded, because this branch only runs
// after the `codeElement` (fenced + inline code) branch has been ruled out upstream.
//
// The result is flagged as an EXPLICIT edit for the same reason as the link button (task 390):
// `[https://x](https://x)` and the bare URL are the same document under GFM, so the minimal-diff
// write-back would keep the original bytes and the paste would appear to do nothing.
//
// Task 224 residual gap (2026-07-30): Vditor's OWN selection-wrap branch was ungated — turning
// `vmde.editor.pasteUrlAsLink` off silently kept wrapping a pasted URL over a SELECTION, because
// only the no-selection branch below consulted the setting. It is now gated too, via
// `__vmdePasteUrlEnabled` (link-url.ts) — a separate, minimal boolean, NOT `__vmdePasteUrlMd`:
// that helper also runs OUR url-validity detector (selectedUrl), which disagrees with Lute's
// IsValidLinkDest tested in this branch (measured: Lute rejects `mailto:me@example.com` where ours
// accepts it) — reusing it here would change WHICH pastes wrap, not just whether the setting is
// honoured.
// Task 242 (and the shared hook 218 will build on) — rewrite pasted `text/plain` at the ONE point
// vditor reads it, before any branch decides what to do with it. A capture-phase listener cannot do
// this: a paste event's clipboardData is read-only, so intercepting would mean preventDefault +
// inserting ourselves, bypassing the code-fence handling, the HTML-vs-plain decision, undo grouping
// and the edit post. One line here leaves all of that untouched and only cleans the input.
//
// Anchored on the clipboardData branch specifically; the dataTransfer branch below it (drag-drop)
// has the identical statement and is deliberately NOT patched — a dropped file/text is a different
// gesture with its own handling, and widening the anchor would silently cover it.
const PASTE_TRANSFORM_ANCHOR = `        textHTML = event.clipboardData.getData("text/html");
        textPlain = event.clipboardData.getData("text/plain");`
export function patchPasteTransform(code) {
  if (!code.includes(PASTE_TRANSFORM_ANCHOR)) {
    throw new Error(
      'patchPasteTransform: clipboardData anchor not found in vditor util/fixBrowserBehavior.ts (version drift?)',
    )
  }
  return code.replace(
    PASTE_TRANSFORM_ANCHOR,
    `${PASTE_TRANSFORM_ANCHOR}
        // The code context is computed HERE, with the same two expressions vditor's own codeElement
        // branch uses further down, and passed in — the transform runs before that branch exists, and
        // pasting into a fence must stay LITERAL (the task-191 P0-9 contract). Without this a TSV
        // paste would become a markdown table inside a code block.
        const vmdeInCode = vditor.currentMode === "sv" ?
            !!hasClosestByAttribute(event.target as Element, "data-type", "code-block") :
            !!hasClosestByMatchTag(event.target as Element, "CODE");
        textPlain = (window as any).__vmdePasteTransform?.(textPlain, vmdeInCode) ?? textPlain;`,
  )
}
const PASTE_LINK_ANCHOR = `            if (range.toString() !== "" && vditor.lute.IsValidLinkDest(textPlain)) {
                textPlain = \`[\${range.toString()}](\${textPlain})\`;
            }`
export function patchPasteUrlAsLink(code) {
  if (!code.includes(PASTE_LINK_ANCHOR)) {
    throw new Error(
      'patchPasteUrlAsLink: paste anchor not found in vditor util/fixBrowserBehavior.ts (version drift?)',
    )
  }
  return code.replace(
    PASTE_LINK_ANCHOR,
    `            if (range.toString() !== "" && vditor.lute.IsValidLinkDest(textPlain)) {
                // Gate on the SAME setting as the no-selection branch below — see the task-224
                // comment above this function for why this is a separate accessor, not
                // __vmdePasteUrlMd. \`!== false\` keeps stock (always-wrap) behaviour when no
                // accessor is installed (a harness without link-url.ts).
                const vmdeStartElement = range.startContainer.nodeType === 1 ?
                    range.startContainer as HTMLElement : range.startContainer.parentElement;
                const vmdeEndElement = range.endContainer.nodeType === 1 ?
                    range.endContainer as HTMLElement : range.endContainer.parentElement;
                const vmdeStartLink = vmdeStartElement && vmdeStartElement.closest("a, [data-type='a']");
                const vmdeEndLink = vmdeEndElement && vmdeEndElement.closest("a, [data-type='a']");
                if ((window as any).__vmdePasteUrlEnabled?.() !== false) {
                    if (vmdeStartLink && vmdeStartLink === vmdeEndLink) {
                        const vmdeLabelElement = vmdeStartLink.querySelector(".vditor-ir__link");
                        const vmdeLabel = vmdeLabelElement?.textContent ||
                            vmdeStartLink.textContent || range.toString();
                        range.selectNode(vmdeStartLink);
                        setSelectionFocus(range);
                        textPlain = \`[\${vmdeLabel}](\${textPlain})\`;
                    } else {
                        textPlain = \`[\${range.toString()}](\${textPlain})\`;
                    }
                }
            }
            // NOTHING selected — and the emptiness is tested EXPLICITLY, not inferred from the
            // branch above being false. That condition is also false when something IS selected and
            // Lute's IsValidLinkDest rejects the clipboard, and the two detectors do disagree:
            // measured, Lute rejects \`mailto:me@example.com\` where ours accepts it. Falling into
            // this branch there would rewrite textPlain to a whole link and REPLACE the user's
            // selection instead of wrapping it — silent data loss on an ordinary paste.
            else if (range.toString() === "") {
                const vmdeAnchor = range.startContainer.nodeType === 1 ?
                    range.startContainer as HTMLElement : range.startContainer.parentElement;
                const vmdeInLink = !!(vmdeAnchor && (vmdeAnchor.closest("a") ||
                    vmdeAnchor.closest("[data-type='a']")));
                const vmdeMd = (window as any).__vmdePasteUrlMd?.(textPlain, vmdeInLink);
                if (vmdeMd) {
                    textPlain = vmdeMd;
                    (window as any).__vmdeExplicitEdit?.();
                }
            }`,
  )
}
// Task 187 (sv split polish): preview.render tears the whole pane down via
// `previewElement.innerHTML = html` on every debounced edit settle — leaflet
// re-initialises, STL re-boots three.js, echarts re-instantiates. Route the write
// through window.__vmdeMorphPreview (preview-morph.ts: raw-vs-raw block diff that
// keeps unchanged blocks' live DOM); no hook → stock behaviour. Anchored on the
// NON-url else branch only — the xhr fallback branch has the same statements at a
// DEEPER indent and must stay untouched (VMDE never sets preview.url).
const PREVIEW_MORPH_ANCHOR = `                let html = vditor.lute.Md2HTML(markdownText);
                if (vditor.options.preview.transform) {
                    html = vditor.options.preview.transform(html);
                }
                this.previewElement.innerHTML = html;`
export function patchPreviewMorph(code) {
  if (!code.includes(PREVIEW_MORPH_ANCHOR)) {
    throw new Error(
      'patchPreviewMorph: anchor not found in vditor preview/index.ts (version drift?)',
    )
  }
  return code.replace(
    PREVIEW_MORPH_ANCHOR,
    `                let html = vditor.lute.Md2HTML(markdownText);
                if (vditor.options.preview.transform) {
                    html = vditor.options.preview.transform(html);
                }
                const vmMorph = (window as any).__vmdeMorphPreview;
                if (vmMorph) { vmMorph(this.previewElement, html); } else { this.previewElement.innerHTML = html; }`,
  )
}
// Task 63 (paste) — content-based code-block detection on paste. Vditor's
// `processPasteCode` (util/processCode.ts) forced pasted content into a code block
// from IDE-source MARKERS (VS Code monospace font, any single <pre>, Xcode `p1`,
// web-source table), so pasting markdown-with-HTML (#1917) or math (#1914) became a
// code block. Port upstream PR #1921: drop the marker heuristics and decide from
// the CONTENT — a <pre> is code only if it has a <code> child or the text looks
// like code (multi-line + ≥2 of: braces/semicolons, code keywords, html tags,
// indentation). The titular tab-indent case is separate (CommonMark indented-code
// in Lute's SpinVditorDOM) and intentionally not changed here.
const looksLikeCodeContentSrc = `const looksLikeCodeContent = (content: string) => {
    const text = content.trim();
    if (!text) {
        return false;
    }
    const lines = text.split("\\n");
    if (lines.length < 2) {
        return false;
    }
    let score = 0;
    if (/[{};]/.test(text)) {
        score++;
    }
    if (/\\b(const|let|var|function|class|interface|if|else|for|while|return)\\b/.test(text)) {
        score++;
    }
    if (/<\\/?[a-z][^>]*>/.test(text)) {
        score++;
    }
    if (/^\\s{2,}|\\t/m.test(text)) {
        score++;
    }
    return score >= 2;
};
`
const PC_DETECT_START = 'let isCode = false;'
const PC_DETECT_END = '\n    if (isCode) {'
const PC_FN_ANCHOR =
  'export const processPasteCode = (html: string, text: string, type = "sv") => {'
const PC_NEW_DETECT = `let isCode = false;
    const pres = tempElement.querySelectorAll("pre");
    if (tempElement.childElementCount === 1 && pres.length === 1
        && pres[0].className !== "vditor-wysiwyg"
        && pres[0].className !== "vditor-sv") {
        const preElement = pres[0] as HTMLElement;
        const hasCodeChild = !!preElement.querySelector("code");
        const preText = text || preElement.textContent || "";
        isCode = hasCodeChild || looksLikeCodeContent(preText);
    }`
export function patchProcessCode(code) {
  const start = code.indexOf(PC_DETECT_START)
  const end = code.indexOf(PC_DETECT_END)
  if (start === -1 || end === -1 || !code.includes(PC_FN_ANCHOR)) {
    throw new Error(
      'fixProcessCode: anchors not found in vditor processCode.ts (version drift?)',
    )
  }
  // Replace the marker-based detection block with the content-based one…
  const withDetect = code.slice(0, start) + PC_NEW_DETECT + code.slice(end)
  // …and prepend the looksLikeCodeContent helper before the function.
  return withDetect.replace(
    PC_FN_ANCHOR,
    `${looksLikeCodeContentSrc}\n${PC_FN_ANCHOR}`,
  )
}
// Perf (task 68 C2-takeover): IR reserializes the whole document to markdown on
// every input — `ir/process.ts` computes `getMarkdown(vditor)` (super-linear Lute)
// and hands it to `options.input(text)`. That's the only consumer on the hot path
// (counter/cache are off, undo diffs innerHTML not markdown). Stop Vditor serializing
// per input: call `options.input()` as a cheap *signal*, and the webview owns the
// (single, debounced, busy-cursor-wrapped) serialize itself. `text` is still declared
// for the gated counter/cache blocks (no serialize when both are off).
const IR_INPUT_START = 'const text = getMarkdown(vditor);'
const IR_INPUT_END = 'vditor.options.input(text);\n        }'
export function patchIrInputSerialize(code) {
  const start = code.indexOf(IR_INPUT_START)
  const endTok = code.indexOf(IR_INPUT_END)
  if (start === -1 || endTok === -1) {
    throw new Error(
      'fixIrInputSerialize: anchors not found in vditor ir/process.ts (version drift?)',
    )
  }
  const end = endTok + IR_INPUT_END.length
  const replacement =
    'if (typeof vditor.options.input === "function" && options.enableInput) {\n' +
    '            vditor.options.input();\n' +
    '        }\n' +
    '        const text = (vditor.options.counter.enable || vditor.options.cache.enable) ? getMarkdown(vditor) : "";'
  return code.slice(0, start) + replacement + code.slice(end)
}
// Task 532 — editor-caret.ts owns expanded-marker identity, previous-node dwell, and local class
// reconciliation. Vditor's input() otherwise sweeps the entire editor on every keystroke before
// its block-local spin, defeating that authority and adding document-sized work to Backspace.
// The edited block is rebuilt by SpinVditorIRDOM below; nodes outside it remain owned by the local
// controller, so removing only this sweep preserves the input pipeline without a second owner.
const IR_GLOBAL_MARKER_COLLAPSE =
  `    vditor.ir.element.querySelectorAll(".vditor-ir__node--expand").forEach((item) => {\n` +
  `        item.classList.remove("vditor-ir__node--expand");\n` +
  `    });`
export function patchIrLocalMarkerReconcile(code) {
  const count = code.split(IR_GLOBAL_MARKER_COLLAPSE).length - 1
  if (count !== 1) {
    throw new Error(
      `patchIrLocalMarkerReconcile: expected 1 global marker collapse in vditor ir/input.ts, found ${count} (version drift?)`,
    )
  }
  return code.replace(
    IR_GLOBAL_MARKER_COLLAPSE,
    '    // Task 532 (VMDE patch): editor-caret owns local marker reconciliation.',
  )
}
// Perf (task 161 step 1): IR re-renders EVERY diagram preview through processCodeRender on every input
// (mermaid ~670 ms/keystroke, graphviz, d2 WASM, …) → the main thread freezes while you type in a
// diagram's source. Route the per-input render loop through our edit-activity gate, which defers the
// heavy engines until the user pauses + keeps the last render visible (window.__vmdeDeferIrDiagramRender,
// installed by main.ts). Falls back to the stock loop if the hook isn't installed (e.g. the harness).
const IR_DIAGRAM_LOOP =
  `vditor.ir.element.querySelectorAll(".vditor-ir__preview[data-render='2']").forEach((item: HTMLElement) => {\n` +
  `        processCodeRender(item, vditor);\n` +
  `    });`
export function patchIrDeferDiagramRender(code) {
  if (!code.includes(IR_DIAGRAM_LOOP)) {
    throw new Error(
      'patchIrDeferDiagramRender: processCodeRender loop anchor not found in vditor ir/input.ts (version drift?)',
    )
  }
  const replacement =
    `if ((window as any).__vmdeDeferIrDiagramRender) {\n` +
    `        (window as any).__vmdeDeferIrDiagramRender(vditor, processCodeRender);\n` +
    `    } else {\n` +
    `        ${IR_DIAGRAM_LOOP}\n` +
    `    }`
  return code.replace(IR_DIAGRAM_LOOP, replacement)
}
// Perf (task 171 item 1): the IR space fast-path (ir/input.ts startSpace/endSpace) short-circuits the
// spin but calls `vditor.options.input(getMarkdown(vditor))` SYNCHRONOUSLY — a full-document Lute
// serialize on the keystroke→paint path on essentially EVERY inter-word SPACE while appending prose,
// and the result is thrown away (our options.input ignores its arg; counter/cache are off). Gate the
// serialize: only compute getMarkdown when counter/cache actually consume it; otherwise call input()
// with nothing. Two textually-identical sites → assert EXACTLY 2 so a partial apply can't slip by.
const IR_SPACE_INPUT = 'vditor.options.input(getMarkdown(vditor));'
export function patchIrSpaceSerialize(code) {
  const count = code.split(IR_SPACE_INPUT).length - 1
  if (count !== 2) {
    throw new Error(
      `fixIrSpaceSerialize: expected 2 '${IR_SPACE_INPUT}' sites in vditor ir/input.ts, found ${count} (version drift?)`,
    )
  }
  return code
    .split(IR_SPACE_INPUT)
    .join(
      'vditor.options.input((vditor.options.counter.enable || vditor.options.cache.enable) ? getMarkdown(vditor) : undefined);',
    )
}
// Perf (tasks 171/536): IR and WYSIWYG input call `renderToc(vditor)` on EVERY keystroke; it runs a
// SECOND full GopherJS SpinVditorIRDOM (outlineRender) + rewrites every heading id, regardless of
// whether a ToC block / outline panel even exists — a whole extra spin per keystroke on heading-heavy
// docs. Route both input paths through window.__vmdeDeferRenderToc (edit-activity.ts), which consumes
// mutation impact, skips non-structural edits, and coalesces invalidations to the edit-settle. Falls
// back to the stock call if the hook isn't installed (e.g. the harness).
const IR_RENDER_TOC = 'renderToc(vditor);'
export function patchDeferRenderToc(code, sourceName = 'input.ts') {
  const count = code.split(IR_RENDER_TOC).length - 1
  if (count !== 1) {
    throw new Error(
      `patchDeferRenderToc: expected 1 renderToc(vditor) anchor in vditor ${sourceName}, found ${count} (version drift?)`,
    )
  }
  const replacement =
    `if ((window as any).__vmdeDeferRenderToc) {\n` +
    `        (window as any).__vmdeDeferRenderToc(vditor, renderToc);\n` +
    `    } else {\n` +
    `        renderToc(vditor);\n` +
    `    }`
  return code.replace(IR_RENDER_TOC, replacement)
}
const TOC_SV_RETURN = `if (vditor.currentMode === "sv") {
        return;
    }`
const TOC_RENDER_END = `    });
};`
export function patchTocRenderNotification(code) {
  const svCount = code.split(TOC_SV_RETURN).length - 1
  const endCount = code.split(TOC_RENDER_END).length - 1
  if (svCount !== 1 || endCount !== 1) {
    throw new Error(
      `patchTocRenderNotification: expected one Source return and one render end in vditor util/toc.ts, found ${svCount}/${endCount} (version drift?)`,
    )
  }
  return code
    .replace(
      TOC_SV_RETURN,
      `if (vditor.currentMode === "sv") {
        (window as any).__vmdeTocDidRender?.(vditor, false);
        return;
    }`,
    )
    .replace(
      TOC_RENDER_END,
      `    });
    (window as any).__vmdeTocDidRender?.(vditor);
};`,
    )
}
const VDITOR_OUTLINE_RENDER = '        this.vditor.outline.render(this.vditor);'
const VDITOR_PROCESS_CODE_IMPORT =
  'import {processCodeRender} from "./ts/util/processCode";'
export function patchTocFullSurfaceRender(code) {
  const count = code.split(VDITOR_OUTLINE_RENDER).length - 1
  const importCount = code.split(VDITOR_PROCESS_CODE_IMPORT).length - 1
  if (count !== 2 || importCount !== 1) {
    throw new Error(
      `patchTocFullSurfaceRender: expected 2 outline render anchors and 1 import anchor in vditor src/index.ts, found ${count}/${importCount} (version drift?)`,
    )
  }
  return code
    .replace(
      VDITOR_PROCESS_CODE_IMPORT,
      `${VDITOR_PROCESS_CODE_IMPORT}\nimport {renderToc} from "./ts/util/toc";`,
    )
    .split(VDITOR_OUTLINE_RENDER)
    .join('        renderToc(this.vditor);')
}
// Perf (task 172): the per-keystroke spin input is the edited block's outerHTML, which embeds the
// previously-rendered preview SVG/canvas (+ our task-161 keep-last overlay). SpinVditorIRDOM's ParseHTML
// tokenizes that whole multi-thousand-node subtree EVERY keystroke then the AST walker discards it
// (data-render skip is post-parse) — ~66 ms→0.35 ms for a 2000-node diagram. Empty the preview from a
// COPY before the spin (window.__vmdeStripPreviewForSpin = stripPreviewForSpin, spin-strip.ts); proven
// byte-identical (preview is data-render="2", contributes 0 markdown bytes). Identity fallback if the
// hook isn't installed (e.g. the harness). Unique single anchor → assert exactly 1.
// Task 175 — defer the per-keystroke spin+rebuild while typing inside a fenced diagram/code body. A
// window hook at the TOP of input() early-returns (skips the whole spin + outerHTML rebuild + task-161
// overlay re-layout) for an inert keystroke; the typed char is already native in the source text node so
// the save stays byte-correct, and ONE real spin+render runs on the settle. The hook
// (window.__vmdeTrySkipFenceSpin, edit-activity.ts) decides via the escape-hatch predicate
// (spin-skip-fence.ts) + the user opt-out flag. Identity-safe (no-op) if the hook isn't installed.
const IR_INPUT_OPEN =
  'export const input = (vditor: IVditor, range: Range, ignoreSpace = false, event?: InputEvent) => {'
export function patchIrFenceSpinSkip(code) {
  if (!code.includes(IR_INPUT_OPEN)) {
    throw new Error(
      'patchIrFenceSpinSkip: input() signature anchor not found in vditor ir/input.ts (version drift?)',
    )
  }
  return code.replace(
    IR_INPUT_OPEN,
    `${IR_INPUT_OPEN}\n    if ((window as any).__vmdeTrySkipFenceSpin && (window as any).__vmdeTrySkipFenceSpin(vditor, range, event)) { return; }`,
  )
}
// Task 733 / 004 — unit history. The IR unit engine (editing/unit-history.ts, installed by
// boot/finish-init.ts as `window.__vmdeUnitHistory`) takes the history of an IR editor it claims. Each
// method below starts with a delegation that returns the engine's result while `claims(vditor)` holds;
// otherwise the method body is Vditor's own, with its seven patches above (WYSIWYG, Source, and IR
// with `IR_HISTORY_ENGINE === 'vditor'` or no model session). It is the outermost transform of the
// undo/index.ts chain and must run after `patchUndoSeedBaseline`, which creates `vmdeSeedBaseline`.
const UNDO_UNIT_HOOK = '(window as any).__vmdeUnitHistory'
const UNDO_UNIT_METHODS = [
  ['public clearStack(vditor: IVditor) {', 'clear(vditor)'],
  ['public resetIcon(vditor: IVditor) {', 'resetIcon(vditor)'],
  ['public undo(vditor: IVditor) {', 'undo(vditor)'],
  ['public redo(vditor: IVditor) {', 'redo(vditor)'],
  [
    'public recordFirstPosition(vditor: IVditor, event: KeyboardEvent) {',
    'recordFirstPosition(vditor, event)',
  ],
  [
    'public vmdeSeedBaseline(vditor: IVditor, event?: Event): boolean {',
    'seedBaseline(vditor, event)',
  ],
  ['public addToUndoStack(vditor: IVditor) {', 'record(vditor)'],
]
export function patchUndoUnitEngine(code) {
  if (code.includes('__vmdeUnitHistory')) {
    throw new Error(
      'patchUndoUnitEngine: vditor undo/index.ts is already patched (applied twice?)',
    )
  }
  for (const [anchor] of UNDO_UNIT_METHODS) {
    assertOneAnchor(code, anchor, 'patchUndoUnitEngine', 'undo/index.ts')
  }
  let out = code
  for (const [anchor, call] of UNDO_UNIT_METHODS) {
    out = out.replace(
      anchor,
      `${anchor}\n        if (${UNDO_UNIT_HOOK} && ${UNDO_UNIT_HOOK}.claims(vditor)) { return ${UNDO_UNIT_HOOK}.${call}; }`,
    )
  }
  return out
}
// Task 733 / 002 — unit spin. A key inside one table cell or one top-level list item re-spins that
// unit alone: the block from `isIRElement` to the link-ref merge (widening, collection, the whole-block
// SpinVditorIRDOM and its DOM write) runs only when `window.__vmdeSpinUnit` (editing/unit-spin.ts,
// installed by boot/finish-init.ts) is absent or declines. The hook runs after the caret marker is in
// place and the `[style]` sweep, so it sees the same state the block spin would. It is the outermost
// transform of the ir/input.ts chain. Identity-safe when the hook is not installed.
const IR_UNIT_SPIN_START =
  'const isIRElement = blockElement.isEqualNode(vditor.ir.element);'
const IR_UNIT_SPIN_END = '//  linkref 合并及添加'
function assertOneAnchor(code, anchor, name, where) {
  const count = code.split(anchor).length - 1
  if (count !== 1) {
    throw new Error(
      `${name}: expected 1 anchor in vditor ${where}, found ${count} (version drift?)`,
    )
  }
}
// Task 733 / 015-I2, V-S1 (task 015 section 6.2 D-3): Source input spins only the caret block.
// Upstream `sv/inputEvent.ts` prepends the previous block and gathers every link-ref-defs and
// footnotes block of the document into each spin (`:135-160`), moves the link-ref-defs back with a
// root query and walks the root for footnotes (`:170-177`), and finds the caret marker with a root
// search (`setRangeByWbr`, `:179`). When `window.__vmdeSvLocalSpin` (editing/sv-input-spin.ts) says
// the caret block stands alone, those lines are skipped and `window.__vmdeSvPlaceCaret` writes the caret
// from the elements the spin produced; a declined hook, or no hook, runs the upstream lines unchanged.
const SV_LOCAL_SPIN_SENTINEL = '__vmdeSvLocalSpin'
const SV_LOCAL_SPIN_DECIDE = '    let html = blockElement.textContent;\n'
const SV_LOCAL_SPIN_GATHER = '    } else {\n        // 添加前一个块元素'
const SV_LOCAL_SPIN_AFTER =
  '    vditor.sv.element.querySelectorAll("[data-type=\'link-ref-defs-block\']").forEach((item) => {\n' +
  '        vditor.sv.element.insertAdjacentElement("beforeend", item.parentElement)\n' +
  '    })\n\n' +
  '    // 合并脚注\n' +
  '    combineFootnote(vditor.sv.element, (root: HTMLElement) => {\n' +
  '        vditor.sv.element.insertAdjacentElement("beforeend", root)\n' +
  '    })\n\n' +
  '    setRangeByWbr(vditor.sv.element, range);'
export function patchSvInputCaretBlock(code) {
  if (code.includes(SV_LOCAL_SPIN_SENTINEL)) {
    throw new Error(
      'patchSvInputCaretBlock: vditor sv/inputEvent.ts is already patched (applied twice?)',
    )
  }
  for (const anchor of [
    SV_LOCAL_SPIN_DECIDE,
    SV_LOCAL_SPIN_GATHER,
    SV_LOCAL_SPIN_AFTER,
  ]) {
    assertOneAnchor(code, anchor, 'patchSvInputCaretBlock', 'sv/inputEvent.ts')
  }
  const decide =
    '    // Task 733 / 015 (VMDE patch V-S1): spin the caret block alone when the hook says it stands alone.\n' +
    '    const vmdeLocalSpin = !!(window as any).__vmdeSvLocalSpin?.(vditor, blockElement);\n' +
    '    const vmdeBefore = blockElement.previousElementSibling;\n' +
    '    const vmdeAfter = blockElement.nextElementSibling;\n'
  const after =
    '    if (!vmdeLocalSpin) {\n' +
    SV_LOCAL_SPIN_AFTER.replace(
      '\n\n    setRangeByWbr(vditor.sv.element, range);',
      '',
    )
      .split('\n')
      .map((line) => (line ? `    ${line}` : line))
      .join('\n') +
    '\n    }\n\n' +
    '    if (!(vmdeLocalSpin && (window as any).__vmdeSvPlaceCaret?.(vditor, vmdeBefore, vmdeAfter, range))) {\n' +
    '        setRangeByWbr(vditor.sv.element, range);\n' +
    '    }'
  return code
    .replace(SV_LOCAL_SPIN_DECIDE, decide + SV_LOCAL_SPIN_DECIDE)
    .replace(
      SV_LOCAL_SPIN_GATHER,
      '    } else if (!vmdeLocalSpin) {\n        // 添加前一个块元素',
    )
    .replace(SV_LOCAL_SPIN_AFTER, after)
}

// Task 733 / 015 (run-1 repair R-1), V-S3b: Vditor splits a Source spin into `data-block` divs with a
// regex that matches the two newline spans only as Lute writes them, `<br />` (`sv/process.ts:23` in
// `processPaste`, `:58` in `processSpinVditorSVDOM`). VMDE's Source spin wrapper
// (`editing/live-line-breaks.ts` `renderSvIdentityDom`) re-serializes the spin through `innerHTML`, which
// writes `<br>`, so no split happened: every Source DOM was one div, and each key spun the whole
// document. Both regexes now accept either form of the break while the Source switch is on
// (`window.__vmdeSourceUnitsOn`, editing/sv-input-spin.ts, reads `SOURCE_UNITS` at run time); with it off,
// or without the hook, Vditor's own regex runs (D-14 review A-1).
const SV_SPLIT_SENTINEL = '__vmdeSourceUnitsOn'
const SV_SPLIT_REGEX =
  '/<span data-type="newline"><br \\/><span style="display: none">\\n<\\/span><\\/span><span data-type="newline"><br \\/><span style="display: none">\\n<\\/span><\\/span></g'
const SV_SPLIT_REGEX_ANY_BREAK =
  '/<span data-type="newline"><br(?: \\/)?><span style="display: none">\\n<\\/span><\\/span><span data-type="newline"><br(?: \\/)?><span style="display: none">\\n<\\/span><\\/span></g'
export function patchSvSplitAnyBreak(code) {
  if (code.includes(SV_SPLIT_SENTINEL)) {
    throw new Error(
      'patchSvSplitAnyBreak: vditor sv/process.ts is already patched (applied twice?)',
    )
  }
  const count = code.split(SV_SPLIT_REGEX).length - 1
  if (count !== 2) {
    throw new Error(
      `patchSvSplitAnyBreak: expected 2 split regexes in vditor sv/process.ts, found ${count} (version drift?)`,
    )
  }
  return code
    .split(SV_SPLIT_REGEX)
    .join(
      `((window as any).${SV_SPLIT_SENTINEL}?.() ? ${SV_SPLIT_REGEX_ANY_BREAK} : ${SV_SPLIT_REGEX})`,
    )
}

// Task 733 / 015-I2, V-S2 (task 015 section 6.2 D-5): a switch into or out of Source takes the model
// text from `window.__vmdeModeSwitchText` (editing/sv-input-spin.ts) when the model owns it, instead of
// Lute's whole-document serialization of the old mode (`toolbar/EditMode.ts:28`); undefined keeps
// `getMarkdown`. Chained after `patchEditModeKeyHints` in the same registry entry.
const EDIT_MODE_TEXT_ANCHOR = '        markdownText = getMarkdown(vditor);'
export function patchEditModeModelText(code) {
  if (code.includes('__vmdeModeSwitchText')) {
    throw new Error(
      'patchEditModeModelText: vditor toolbar/EditMode.ts is already patched (applied twice?)',
    )
  }
  assertOneAnchor(
    code,
    EDIT_MODE_TEXT_ANCHOR,
    'patchEditModeModelText',
    'toolbar/EditMode.ts',
  )
  return code.replace(
    EDIT_MODE_TEXT_ANCHOR,
    '        // Task 733 / 015 (VMDE patch V-S2): the model text of a Source switch, else getMarkdown.\n' +
      '        markdownText = (window as any).__vmdeModeSwitchText?.(vditor, type) ?? getMarkdown(vditor);',
  )
}

// Task 735: Vditor builds the editor in the promise reaction of the Lute script, so evaluating Lute
// (70 to 150 ms) and the whole `setLute` / `initUI` / `after()` work ran as one task. A macrotask
// between them lets the browser paint and take input. A promise reaction alone would not end the task.
const LUTE_LOADED_ANCHOR = `            "vditorLuteScript",
        ).then(() => {`
export function patchLuteLoadTask(code) {
  if (code.includes('VMDE patch, Task 735')) {
    throw new Error(
      'patchLuteLoadTask: vditor index.ts is already patched (applied twice?)',
    )
  }
  assertOneAnchor(code, LUTE_LOADED_ANCHOR, 'patchLuteLoadTask', 'index.ts')
  return code.replace(
    LUTE_LOADED_ANCHOR,
    `            "vditorLuteScript",
        // VMDE patch, Task 735: the editor is built in its own task, not in the one that loads Lute.
        ).then(() => new Promise<void>((resolve) => {
            const channel = new MessageChannel();
            channel.port1.onmessage = () => { channel.port1.close(); resolve(); };
            channel.port2.postMessage(null);
        })).then(() => {`,
  )
}

// 036 core C2 (R4.3): Vditor's `setEditMode` (`toolbar/EditMode.ts:23`) changes the surface before VMDE
// learns of the switch (the toolbar notice is deferred), so a visible IR edit made in the same task was
// never posted. The patch calls `window.__vmdeBeforeEditMode` (boot/finish-init.ts) as the first statement,
// before `getMarkdown`, `hidePanel` and the surface change; the third argument is true for a user switch
// (toolbar click, chord, command) and false for a programmatic switch with given Markdown. Chained after
// `patchEditModeModelText` in the same registry entry.
const BEFORE_EDIT_MODE_ANCHOR =
  'export const setEditMode = (vditor: IVditor, type: string, event: Event | string) => {'
export function patchBeforeEditMode(code) {
  if (code.includes('__vmdeBeforeEditMode')) {
    throw new Error(
      'patchBeforeEditMode: vditor toolbar/EditMode.ts is already patched (applied twice?)',
    )
  }
  assertOneAnchor(
    code,
    BEFORE_EDIT_MODE_ANCHOR,
    'patchBeforeEditMode',
    'toolbar/EditMode.ts',
  )
  return code.replace(
    BEFORE_EDIT_MODE_ANCHOR,
    `${BEFORE_EDIT_MODE_ANCHOR}\n` +
      '    // 036 core C2 (VMDE patch R4.3): the user edits are posted before the surface changes.\n' +
      '    (window as any).__vmdeBeforeEditMode?.(vditor, type, typeof event !== "string");',
  )
}

// Task 735: the sliced IR <-> WYSIWYG switch (boot/sliced-switch.ts). Today the click task serializes the
// old surface, renders the whole new one and lays it out (0.5 to 3.7 s on the measured documents). The
// patch lets `window.__vmdeSlicedSwitch` take the switch at the text line, after `hidePanel` and
// `preventDefault`: `true` means it builds the new surface itself over later tasks; a string is the
// switch text for this whole path (no second serialization); undefined keeps the upstream text. The
// sliced commit then calls `setEditMode` again with `vditor.vmdePrebuilt = type`: the flush hook, the
// text read, the IR `innerHTML` and its preview loop, and WYSIWYG's `renderDomByMd` (innerHTML, previews,
// then `afterRenderEvent`) are skipped, because the root already holds that DOM; every other line (mode
// flags, wrappers, after-render pass with its Undo entry, `setPadding`, focus, toolbar, ToC, outline) runs
// as today. The tail calls `window.__vmdeSwitchCommitted` (editing/switch-events.ts) once the mode is
// applied, on both paths. Chained after `patchBeforeEditMode` in the same registry entry.
const SLICED_EDIT_MODE_SENTINEL = '__vmdeSlicedSwitch'
const SLICED_EDIT_MODE_ANCHORS = {
  before:
    '    (window as any).__vmdeBeforeEditMode?.(vditor, type, typeof event !== "string");',
  text: '        markdownText = (window as any).__vmdeModeSwitchText?.(vditor, type) ?? getMarkdown(vditor);',
  irRender:
    '        vditor.ir.element.innerHTML = vditor.lute.Md2VditorIRDOM(markdownText);',
  irPreviews: `        vditor.ir.element.querySelectorAll(".vditor-ir__preview[data-render='2']").forEach((item: HTMLElement) => {
            processCodeRender(item, vditor);
        });`,
  wysiwygRender: `        renderDomByMd(vditor, markdownText, {
            enableAddUndoStack: true,
            enableHint: false,
            enableInput: false,
        });`,
  tail: `    vditor.outline.toggle(vditor, vditor.currentMode !== "sv" && vditor.options.outline.enable, typeof event !== "string");
};`,
  import: 'import {renderDomByMd} from "../wysiwyg/renderDomByMd";',
}
export function patchEditModeSliced(code) {
  if (code.includes(SLICED_EDIT_MODE_SENTINEL)) {
    throw new Error(
      'patchEditModeSliced: vditor toolbar/EditMode.ts is already patched (applied twice?)',
    )
  }
  for (const anchor of Object.values(SLICED_EDIT_MODE_ANCHORS))
    assertOneAnchor(code, anchor, 'patchEditModeSliced', 'toolbar/EditMode.ts')
  const a = SLICED_EDIT_MODE_ANCHORS
  return code
    .replace(
      a.import,
      `${a.import}\nimport {afterRenderEvent} from "../wysiwyg/afterRenderEvent";`,
    )
    .replace(
      a.before,
      '    // Task 735 (VMDE patch): the commit of a sliced switch; its root already holds the new DOM.\n' +
        '    const vmdePrebuilt = (vditor as any).vmdePrebuilt === type;\n' +
        '    (vditor as any).vmdePrebuilt = undefined;\n' +
        '    if (!vmdePrebuilt) {\n' +
        `    ${a.before}\n` +
        '    }',
    )
    .replace(
      a.text,
      '        // Task 735 (VMDE patch): true: the sliced switch took over; a string: the text of this switch.\n' +
        '        const vmdeSliced = vmdePrebuilt ? undefined : (window as any).__vmdeSlicedSwitch?.(vditor, type, event);\n' +
        '        if (vmdeSliced === true) {\n' +
        '            return;\n' +
        '        }\n' +
        '        markdownText = vmdePrebuilt ? "" : typeof vmdeSliced === "string" ? vmdeSliced :\n' +
        `    ${a.text.trimStart().replace('markdownText = ', '        ')}`,
    )
    .replace(
      a.irRender,
      `        if (!vmdePrebuilt) {\n    ${a.irRender}\n        }`,
    )
    .replace(
      a.irPreviews,
      `        if (!vmdePrebuilt) {\n${a.irPreviews
        .split('\n')
        .map((line) => `    ${line}`)
        .join('\n')}\n        }`,
    )
    .replace(
      a.wysiwygRender,
      '        const vmdeRenderOptions = {\n' +
        '            enableAddUndoStack: true,\n' +
        '            enableHint: false,\n' +
        '            enableInput: false,\n' +
        '        };\n' +
        '        if (vmdePrebuilt) {\n' +
        '            afterRenderEvent(vditor, vmdeRenderOptions);\n' +
        '        } else {\n' +
        '            renderDomByMd(vditor, markdownText, vmdeRenderOptions);\n' +
        '        }',
    )
    .replace(
      a.tail,
      `${a.tail.slice(0, -'\n};'.length)}\n` +
        '    // Task 735 (VMDE patch): the switch is applied (whole path here, sliced path at its commit).\n' +
        '    (window as any).__vmdeSwitchCommitted?.(vditor, typeof event !== "string");\n' +
        '};',
    )
}

// Task 733 / 045 (F2): Source `processAfterRender` renders the preview synchronously, before VMDE's
// document `input` bubble listener and before `options.input`. Every edit-driven Source render (DOM input,
// toolbar list/check/quote `inputEvent`, Enter, Paste Plain `insertValue`, `compositionend`, Undo) passes
// `enableInput: true`; mode entry, Source `setValue` and the streamed build pass `enableInput: false` and
// stay render-only. The patch calls `window.__vmdeSourceRenderEdit` (boot/finish-init.ts) for the first
// kind only, just before `preview.render`, so edit-sync hears of the edit before the preview reads the
// exact source. Chained after `patchSvSplitAnyBreak` in the same registry entry.
const SV_RENDER_EDIT_ANCHOR = '    vditor.preview.render(vditor);'
export function patchSvRenderEditSignal(code) {
  if (code.includes('__vmdeSourceRenderEdit')) {
    throw new Error(
      'patchSvRenderEditSignal: vditor sv/process.ts is already patched (applied twice?)',
    )
  }
  assertOneAnchor(
    code,
    SV_RENDER_EDIT_ANCHOR,
    'patchSvRenderEditSignal',
    'sv/process.ts',
  )
  return code.replace(
    SV_RENDER_EDIT_ANCHOR,
    '    // Task 733 / 045 (VMDE patch): an edit-driven render tells edit-sync before the preview reads it.\n' +
      '    if (options.enableInput) {\n' +
      '        (window as any).__vmdeSourceRenderEdit?.();\n' +
      '    }\n' +
      SV_RENDER_EDIT_ANCHOR,
  )
}

// Task 733 / 015-I2, V-S3 (task 015 section 6.2 D-5): Source `setValue` (`src/index.ts:317`) wraps the
// whole spin in one `data-block` div, so the first key after a host update spins the whole document.
// It now builds with `processSpinVditorSVDOM`, the split the mode switch uses (`EditMode.ts:120`), so
// the Source DOM has one div per source chunk, while the Source switch is on (`window.__vmdeSourceUnitsOn`);
// with it off, or without the hook, Vditor's one-div build runs (D-14 review A-1). Chained after
// `patchTocFullSurfaceRender`.
const SV_SET_VALUE_IMPORT =
  'import {processAfterRender as processSVAfterRender, processPaste} from "./ts/sv/process";'
const SV_SET_VALUE_ANCHOR =
  "            this.vditor.sv.element.innerHTML = `<div data-block='0'>${this.vditor.lute.SpinVditorSVDOM(markdown)}</div>`;"
export function patchSvSetValueSplit(code) {
  if (code.includes('processSpinVditorSVDOM(markdown, this.vditor)')) {
    throw new Error(
      'patchSvSetValueSplit: vditor src/index.ts is already patched (applied twice?)',
    )
  }
  for (const anchor of [SV_SET_VALUE_IMPORT, SV_SET_VALUE_ANCHOR]) {
    assertOneAnchor(code, anchor, 'patchSvSetValueSplit', 'src/index.ts')
  }
  return code
    .replace(
      SV_SET_VALUE_IMPORT,
      'import {processAfterRender as processSVAfterRender, processPaste, processSpinVditorSVDOM} from "./ts/sv/process";',
    )
    .replace(
      SV_SET_VALUE_ANCHOR,
      '            // Task 733 / 015 (VMDE patch V-S3): one data-block div per source chunk, as the mode switch builds,\n' +
        "            // while the Source switch is on; otherwise Vditor's one-div build.\n" +
        '            this.vditor.sv.element.innerHTML = (window as any).__vmdeSourceUnitsOn?.()\n' +
        '                ? processSpinVditorSVDOM(markdown, this.vditor)\n' +
        `                : \`<div data-block='0'>\${this.vditor.lute.SpinVditorSVDOM(markdown)}</div>\`;`,
    )
}

export function patchIrUnitSpin(code) {
  assertOneAnchor(code, IR_UNIT_SPIN_START, 'patchIrUnitSpin', 'ir/input.ts')
  assertOneAnchor(code, IR_UNIT_SPIN_END, 'patchIrUnitSpin', 'ir/input.ts')
  return code
    .replace(
      IR_UNIT_SPIN_START,
      `if (!((window as any).__vmdeSpinUnit && (window as any).__vmdeSpinUnit(vditor, range, blockElement, event))) {\n    ${IR_UNIT_SPIN_START}`,
    )
    .replace(IR_UNIT_SPIN_END, `}\n\n    ${IR_UNIT_SPIN_END}`)
}
// Task 733 / 009 (shared rules 3.9) — trailing definitions and footnotes lookups. Vditor's IR input
// queries the whole root for both block types twice per keystroke (before the spin, to re-spin them
// with the block; after it, to merge them and move them last). `window.__vmdeTrailingBlocks`
// (editing/edit-activity.ts) answers from the root's tail while the model is live, or `undefined`,
// and then the original query runs. After the spin the hook is used only when the spun HTML holds
// no such block (`vmdeSpunTrailing`, function-scoped so it is visible after the unit-spin guard and
// unset after a unit spin, which never produces one): a block typed in the middle of the document
// must still be found and moved to the end.
const IR_TRAILING_DEFS_SEL = "[data-type='link-ref-defs-block']"
const IR_TRAILING_NOTES_SEL = "[data-type='footnotes-block']"
const IR_TRAILING_BEFORE = [
  [
    'link-ref-defs-block',
    `vditor.ir.element.querySelectorAll("${IR_TRAILING_DEFS_SEL}").forEach((item) => {`,
  ],
  [
    'footnotes-block',
    `vditor.ir.element.querySelectorAll("${IR_TRAILING_NOTES_SEL}").forEach((item) => {`,
  ],
]
const IR_TRAILING_AFTER = [
  [
    'link-ref-defs-block',
    'const allLinkRefDefsElement = ',
    `vditor.ir.element.querySelectorAll("${IR_TRAILING_DEFS_SEL}");`,
  ],
  [
    'footnotes-block',
    'const allFootnoteElement = ',
    `vditor.ir.element.querySelectorAll("${IR_TRAILING_NOTES_SEL}");`,
  ],
]
const IR_TRAILING_SPUN =
  'log("SpinVditorIRDOM", html, "result", vditor.options.debugger);'
// Task 733 / 017 (task 017 section 6.4, patch V-D1) — definition context for the IR block spin. Vditor's
// IR input appends every definitions and footnotes block to the spin input and removes the live ones
// (so a spun block resolves its references), then merges them and moves them to the end. While the
// definition units are live, `window.__vmdeDefinitionContext` (editing/edit-activity.ts) answers the
// referenced definitions as a context string (possibly empty) instead: the live definition elements
// stay where they are. Before the result log, `window.__vmdeStripDefinitionContext` removes the
// context from the spin result; when it refuses, the original input is spun again without one.
// `undefined` from the context hook keeps Vditor's code. Both anchors are asserted once; the result-log
// anchor is shared with patchIrTrailingBlockLookups, which runs after this patch and appends after it.
const IR_DEFINITION_CONTEXT_ANCHOR =
  'if (!blockElement.innerText.startsWith("```")) {'
const IR_DEFINITION_STRIP_ANCHOR =
  'log("SpinVditorIRDOM", html, "result", vditor.options.debugger);'
export function patchIrDefinitionContext(code) {
  const name = 'patchIrDefinitionContext'
  assertOneAnchor(code, IR_DEFINITION_CONTEXT_ANCHOR, name, 'ir/input.ts')
  assertOneAnchor(code, IR_DEFINITION_STRIP_ANCHOR, name, 'ir/input.ts')
  return code
    .replace(
      IR_DEFINITION_CONTEXT_ANCHOR,
      'var vmdeContext = (window as any).__vmdeDefinitionContext ? (window as any).__vmdeDefinitionContext(vditor.ir.element, blockElement, html) : undefined;\n' +
        '        var vmdeOriginalHtml = html;\n' +
        `        if (vmdeContext !== undefined) {\n            html += vmdeContext;\n        } else ${IR_DEFINITION_CONTEXT_ANCHOR}`,
    )
    .replace(
      IR_DEFINITION_STRIP_ANCHOR,
      'if (vmdeContext !== undefined) {\n' +
        '        html = ((window as any).__vmdeStripDefinitionContext && (window as any).__vmdeStripDefinitionContext(html)) ?? vditor.lute.SpinVditorIRDOM(vmdeOriginalHtml);\n' +
        `    }\n    ${IR_DEFINITION_STRIP_ANCHOR}`,
    )
}

export function patchIrTrailingBlockLookups(code) {
  const name = 'patchIrTrailingBlockLookups'
  for (const [, anchor] of IR_TRAILING_BEFORE)
    assertOneAnchor(code, anchor, name, 'ir/input.ts')
  for (const [, lead, query] of IR_TRAILING_AFTER)
    assertOneAnchor(code, `${lead}${query}`, name, 'ir/input.ts')
  assertOneAnchor(code, IR_TRAILING_SPUN, name, 'ir/input.ts')
  let out = code
  for (const [type, anchor] of IR_TRAILING_BEFORE) {
    const query = anchor.slice(0, anchor.indexOf('.forEach('))
    out = out.replace(
      anchor,
      `((window as any).__vmdeTrailingBlocks?.(vditor.ir.element, "${type}") ?? ${query}).forEach((item) => {`,
    )
  }
  out = out.replace(
    IR_TRAILING_SPUN,
    // Task 733 / 017 (run 1 R-3): after the definition context path of V-D1 (`vmdeContext` set) a
    // definitions block in the spun HTML is the unit's own block, typed where it stands: it must not send
    // the merge below to the root query, which moved it to the end. `typeof` keeps this patch valid on
    // code without V-D1.
    `${IR_TRAILING_SPUN}\n    var vmdeSpunTrailing = (typeof vmdeContext === 'undefined' || vmdeContext === undefined) && (html.indexOf('data-type="link-ref-defs-block"') !== -1 || html.indexOf('data-type="footnotes-block"') !== -1);`,
  )
  for (const [type, lead, query] of IR_TRAILING_AFTER) {
    out = out.replace(
      `${lead}${query}`,
      `${lead}((!vmdeSpunTrailing && (window as any).__vmdeTrailingBlocks?.(vditor.ir.element, "${type}")) || ${query.slice(0, -1)});`,
    )
  }
  return out
}

// Task 733 / 009 (shared rules 3.9) — the Backspace/Delete keyup tests whether the root is empty and
// read `innerHTML` (a whole-root serialization) first. The operands are reordered so the child count
// is tested first; both are side-effect-free getters, so the condition is unchanged.
const IR_BACKSPACE_ROOT_READ =
  'vditor.ir.element.innerHTML !== "" && vditor.ir.element.childNodes.length === 1 &&'
export function patchIrBackspaceRootRead(code) {
  assertOneAnchor(
    code,
    IR_BACKSPACE_ROOT_READ,
    'patchIrBackspaceRootRead',
    'ir/index.ts',
  )
  return code.replace(
    IR_BACKSPACE_ROOT_READ,
    'vditor.ir.element.childNodes.length === 1 && vditor.ir.element.innerHTML !== "" &&',
  )
}

// Task 733 / 020 (W-D): as patchIrBackspaceRootRead for the WYSIWYG keyup; the operands are reordered so
// the child count is tested first; both are side-effect-free getters, so the condition is unchanged.
const WYSIWYG_BACKSPACE_ROOT_READ =
  'vditor.wysiwyg.element.innerHTML !== "" && vditor.wysiwyg.element.childNodes.length === 1 &&'
export function patchWysiwygBackspaceRootRead(code) {
  assertOneAnchor(
    code,
    WYSIWYG_BACKSPACE_ROOT_READ,
    'patchWysiwygBackspaceRootRead',
    'wysiwyg/index.ts',
  )
  return code.replace(
    WYSIWYG_BACKSPACE_ROOT_READ,
    'vditor.wysiwyg.element.childNodes.length === 1 && vditor.wysiwyg.element.innerHTML !== "" &&',
  )
}

// Task 733 / 002 — the IR paste handler spins the whole block of the caret (the whole table for a
// cell). The same hook handles a paste into a cell (event undefined: cells only) before the block spin.
const IR_PASTE_SPIN =
  'blockElement.outerHTML = vditor.lute.SpinVditorIRDOM(blockElement.outerHTML);'
// Task 733 / 013 (V-W2, shared rules 3.12): the WYSIWYG branch of the same paste handler.
const WYSIWYG_PASTE_SPIN =
  'blockElement.outerHTML = vditor.lute.SpinVditorDOM(blockElement.outerHTML);'
const PASTE_SPIN_GUARD =
  'if (!((window as any).__vmdeSpinUnit && (window as any).__vmdeSpinUnit(vditor, range, blockElement, undefined))) {'
export function patchPasteUnitSpin(code) {
  for (const anchor of [IR_PASTE_SPIN, WYSIWYG_PASTE_SPIN])
    assertOneAnchor(
      code,
      anchor,
      'patchPasteUnitSpin',
      'util/fixBrowserBehavior.ts',
    )
  let out = code
  for (const anchor of [IR_PASTE_SPIN, WYSIWYG_PASTE_SPIN])
    out = out.replace(
      anchor,
      `${PASTE_SPIN_GUARD}\n                    ${anchor}\n                }`,
    )
  return out
}

// ---- Task 733 / 013: WYSIWYG unit patches V-W1, V-W3, V-W4 (shared rules 3.12) ----
//
// V-W1 guards the WYSIWYG block spin with the unit hook, over the same span as `patchIrUnitSpin`: from
// the root check to the definitions merge (list widening, trailing-block collection, SpinVditorDOM and
// the DOM write). The caret marker and the [style] sweep stay before it. Outermost transform of the
// wysiwyg/input.ts chain.
const WYSIWYG_UNIT_SPIN_START =
  'const isWYSIWYGElement = blockElement.isEqualNode(vditor.wysiwyg.element);'
const WYSIWYG_UNIT_SPIN_END = 'let firstLinkRefDefElement: Element;'
export function patchWysiwygUnitSpin(code) {
  const where = 'wysiwyg/input.ts'
  assertOneAnchor(code, WYSIWYG_UNIT_SPIN_START, 'patchWysiwygUnitSpin', where)
  assertOneAnchor(code, WYSIWYG_UNIT_SPIN_END, 'patchWysiwygUnitSpin', where)
  return code
    .replace(
      WYSIWYG_UNIT_SPIN_START,
      `if (!((window as any).__vmdeSpinUnit && (window as any).__vmdeSpinUnit(vditor, range, blockElement, event))) {\n        ${WYSIWYG_UNIT_SPIN_START}`,
    )
    .replace(WYSIWYG_UNIT_SPIN_END, `}\n\n        ${WYSIWYG_UNIT_SPIN_END}`)
}

// V-W3: the four root queries for definitions and footnotes go through `__vmdeTrailingBlocks`
// (editing/edit-activity.ts), which answers from the root's tail while the feed is live, as 009 does
// for IR. After the spin the hook is skipped when the spun HTML holds such a block (`vmdeSpunTrailing`,
// function-scoped, unset after a unit spin): a block typed mid-document must still be found.
const WYSIWYG_TRAILING_BEFORE = [
  [
    'link-ref-defs-block',
    `vditor.wysiwyg.element.querySelectorAll("[data-type='link-ref-defs-block']").forEach((item) => {`,
  ],
  [
    'footnotes-block',
    `vditor.wysiwyg.element.querySelectorAll("[data-type='footnotes-block']").forEach((item) => {`,
  ],
]
const WYSIWYG_TRAILING_AFTER = [
  [
    'link-ref-defs-block',
    'const allLinkRefDefsElement = ',
    `vditor.wysiwyg.element.querySelectorAll("[data-type='link-ref-defs-block']");`,
  ],
  [
    'footnotes-block',
    'const allFootnoteElement = ',
    `vditor.wysiwyg.element.querySelectorAll("[data-type='footnotes-block']");`,
  ],
]
const WYSIWYG_TRAILING_SPUN =
  'log("SpinVditorDOM", html, "result", vditor.options.debugger);'
export function patchWysiwygTrailingBlockLookups(code) {
  const name = 'patchWysiwygTrailingBlockLookups'
  const where = 'wysiwyg/input.ts'
  for (const [, anchor] of WYSIWYG_TRAILING_BEFORE)
    assertOneAnchor(code, anchor, name, where)
  for (const [, lead, query] of WYSIWYG_TRAILING_AFTER)
    assertOneAnchor(code, `${lead}${query}`, name, where)
  assertOneAnchor(code, WYSIWYG_TRAILING_SPUN, name, where)
  let out = code
  for (const [type, anchor] of WYSIWYG_TRAILING_BEFORE) {
    const query = anchor.slice(0, anchor.indexOf('.forEach('))
    out = out.replace(
      anchor,
      `((window as any).__vmdeTrailingBlocks?.(vditor.wysiwyg.element, "${type}") ?? ${query}).forEach((item) => {`,
    )
  }
  out = out.replace(
    WYSIWYG_TRAILING_SPUN,
    `${WYSIWYG_TRAILING_SPUN}\n        var vmdeSpunTrailing = html.indexOf('data-type="link-ref-defs-block"') !== -1 || html.indexOf('data-type="footnotes-block"') !== -1;`,
  )
  for (const [type, lead, query] of WYSIWYG_TRAILING_AFTER) {
    out = out.replace(
      `${lead}${query}`,
      `${lead}((vmdeSpunTrailing ? undefined : (window as any).__vmdeTrailingBlocks?.(vditor.wysiwyg.element, "${type}")) ?? ${query.slice(0, -1)});`,
    )
  }
  return out
}

// V-W4: the caret-marker sweep and the fresh-preview render loop of WYSIWYG input query the root on
// every key. While the feed is live (the trailing-block hook answers for the root) the sweep visits
// the block and its previous sibling, where the marker of the last key sits; otherwise the root query
// runs. The preview loop goes through the diagram render hook only when that hook declares WYSIWYG
// support (`acceptsWysiwyg`); otherwise the stock loop runs.
const WYSIWYG_WBR_SWEEP =
  'vditor.wysiwyg.element.querySelectorAll("wbr").forEach((wbr) => {'
const WYSIWYG_PREVIEW_LOOP =
  `vditor.wysiwyg.element.querySelectorAll(".vditor-wysiwyg__preview[data-render='2']")\n` +
  `            .forEach((item: HTMLElement) => {\n` +
  `                processCodeRender(item, vditor);\n` +
  `            });`
export function patchWysiwygScopedInputQueries(code) {
  const name = 'patchWysiwygScopedInputQueries'
  const where = 'wysiwyg/input.ts'
  assertOneAnchor(code, WYSIWYG_WBR_SWEEP, name, where)
  assertOneAnchor(code, WYSIWYG_PREVIEW_LOOP, name, where)
  const scopedMarkers =
    '((window as any).__vmdeTrailingBlocks?.(vditor.wysiwyg.element, "link-ref-defs-block") !== undefined' +
    ' ? [blockElement, blockElement.previousElementSibling].flatMap((scope) => scope ? Array.from(scope.querySelectorAll("wbr")) : [])' +
    ' : vditor.wysiwyg.element.querySelectorAll("wbr")).forEach((wbr) => {'
  return code
    .replace(WYSIWYG_WBR_SWEEP, scopedMarkers)
    .replace(
      WYSIWYG_PREVIEW_LOOP,
      `if ((window as any).__vmdeDeferIrDiagramRender?.acceptsWysiwyg) {\n` +
        `            (window as any).__vmdeDeferIrDiagramRender(vditor, processCodeRender);\n` +
        `        } else {\n` +
        `            ${WYSIWYG_PREVIEW_LOOP}\n` +
        `        }`,
    )
}
const IR_SPIN_CALL = 'html = vditor.lute.SpinVditorIRDOM(html);'
export function patchIrStripPreviewSpin(code) {
  const count = code.split(IR_SPIN_CALL).length - 1
  if (count !== 1) {
    throw new Error(
      `patchIrStripPreviewSpin: expected 1 '${IR_SPIN_CALL}' in vditor ir/input.ts, found ${count} (version drift?)`,
    )
  }
  return code.replace(
    IR_SPIN_CALL,
    'html = vditor.lute.SpinVditorIRDOM((window as any).__vmdeStripPreviewForSpin ? (window as any).__vmdeStripPreviewForSpin(html) : html);',
  )
}
// Task 441 — a list marker should become a list on the SPACE, not only after a letter. IR input()
// has an `endSpace` fast-path: when the block is only a leading marker + trailing space (nothing
// after the caret) it early-returns WITHOUT running SpinVditorIRDOM, so `9. ` / `- ` stays a plain
// paragraph until a content char re-triggers the spin. Vditor already exempts ATX headings from that
// fast-path (`/^#{1,6} $/`, ir/input.ts:62) so `# ` becomes a heading on the space; we widen the SAME
// exemption to list markers. The spin itself already produces the list for a content-less marker
// (verified: SpinVditorIRDOM("9. ") → <ol><li></li></ol>), so clearing `endSpace` is the whole fix —
// the code then falls through to the spin and the empty item forms with the caret inside it. Matches
// ordered (`\d{1,9}[.)]`) and unordered (`-`/`*`/`+`) markers only at block start (regex is `^…$` on
// the block's full text), so a literal "1. " mid-sentence is untouched.
//
// WYSIWYG needs the SAME patch — see patchWysiwygListMarkerOnSpace. (The original note here claimed
// WYSIWYG "always spins and already forms the list". That was wrong, and the e2e caught it: WYSIWYG
// has an identical endSpace early-return, just in a different file — the `input` LISTENER in
// wysiwyg/index.ts rather than wysiwyg/input.ts — so it never even calls input(). Measured: typing
// `9. ` or `- ` there left a plain paragraph.)
const IR_HEADING_SPACE_ANCHOR =
  'if (endSpace && /^#{1,6} $/.test(blockElement.textContent)) {'
export const IR_MARKER_ON_SPACE_RE = /^(?:#{1,6}|\d{1,9}[.)]|[-*+]) $/
const LIST_MARKER_SPACE_REPLACEMENT =
  'const vmdeListMarker = blockElement.textContent.replace(/[\\u200b\\u00a0]/g, " ").trimStart();\n' +
  '        if (/^(?:#{1,6}|\\d{1,9}[.)]|[-*+]) $/.test(vmdeListMarker)) {\n' +
  '            const vmdeListText = range.startContainer as Text;\n' +
  '            vmdeListText.replaceData(0, vmdeListText.data.length, vmdeListText.data.replace(/\\u200b/g, "").replace(/\\u00a0/g, " "));\n' +
  '            range.setStart(vmdeListText, vmdeListText.data.length);\n' +
  '            range.collapse(true);'
export function patchIrListMarkerOnSpace(code) {
  if (!code.includes(IR_HEADING_SPACE_ANCHOR)) {
    throw new Error(
      'patchIrListMarkerOnSpace: heading endSpace anchor not found in vditor ir/input.ts (version drift?)',
    )
  }
  return code.replace(IR_HEADING_SPACE_ANCHOR, LIST_MARKER_SPACE_REPLACEMENT)
}

// Task 441, WYSIWYG half. Same gesture, same `endSpace` early-return, DIFFERENT file: in WYSIWYG the
// guard lives in the `input` event LISTENER (wysiwyg/index.ts) and returns before `input()` is ever
// called, so Lute never spins the block. Vditor already carves out ATX headings there
// (`/^#{1,6} $/`, its issue #729); widening that same carve-out to list markers is the whole fix —
// measured: Lute's own SpinVditorDOM('<p data-block="0">9. <wbr></p>') already yields
// `<ol start="9"><li><wbr></li></ol>`, so reaching the spin is all that was missing. The anchor text
// is identical to the IR one, hence the shared constant, but the two files are patched separately so
// a version drift in one is reported against the right file.
export function patchWysiwygListMarkerOnSpace(code) {
  if (!code.includes(IR_HEADING_SPACE_ANCHOR)) {
    throw new Error(
      'patchWysiwygListMarkerOnSpace: heading endSpace anchor not found in vditor wysiwyg/index.ts (version drift?)',
    )
  }
  return code.replace(IR_HEADING_SPACE_ANCHOR, LIST_MARKER_SPACE_REPLACEMENT)
}

// Perf (task 171 item 4): WYSIWYG (afterRenderEvent.ts) and SV (sv/process.ts) compute
// `const text = getMarkdown(vditor)` then pass it to options.input(text), which ignores the arg — dead
// super-linear serialize when counter/cache are off (parity cleanup; the IR default path is task 68).
// Gate it; `text` stays declared so the counter/cache blocks below still compile. Same one-line anchor
// in both files → per-file count assert.
const DEFER_GETMD_TEXT = 'const text = getMarkdown(vditor);'
export function patchDeferGetMarkdown(code, fileLabel) {
  const count = code.split(DEFER_GETMD_TEXT).length - 1
  if (count !== 1) {
    throw new Error(
      `patchDeferGetMarkdown: expected 1 '${DEFER_GETMD_TEXT}' in vditor ${fileLabel}, found ${count} (version drift?)`,
    )
  }
  return code.replace(
    DEFER_GETMD_TEXT,
    'const text = (vditor.options.counter.enable || vditor.options.cache.enable) ? getMarkdown(vditor) : "";',
  )
}
// Task 601 — Undo or Redo pressed while the latest edit's undo checkpoint is still pending. Each
// mode schedules its checkpoint in a timer: IR `processAfterRender` and WYSIWYG `afterRenderEvent`
// delay the input signal, counter, cache, devtools and `addToUndoStack` together; SV runs those
// synchronously and delays only `addToUndoStack`. Undo inside that window popped the previous
// entry, removing two edits in the webview while the host's native undo removed one, and the
// pending edit could never be redone.
//
// This patch keeps every callback body and option flag as they are and only names the scheduled
// work: the timer's callback becomes a single-use record on the mode object (`vmdeAfterRender`)
// holding the call's options, its timer and a `run` that executes the original body once. Natural
// expiry runs the same `run`. Re-arming replaces the record (the previous timer is cleared by the
// line above it, so a replaced callback can never run). VMDE drains the record before a history
// transition (media-src/src/editing/undo-boundaries.ts) and retires it wherever it cancels the
// timer. One anchor per file, composed with the existing transforms of the same registry entry.
const AFTER_RENDER_RECORD_SENTINEL = 'vmdeArmAfterRender'
const AFTER_RENDER_RECORD_HELPER =
  '// Task 601 (VMDE patch): the delayed after-render callback as a single-use, drainable record.\n' +
  'const vmdeArmAfterRender = (owner: any, options: {enableAddUndoStack: boolean, enableHint: boolean, enableInput: boolean},\n' +
  '                            body: () => void, delay: number): number => {\n' +
  '    const record = {options: options, timer: 0, run: () => {\n' +
  '        if (owner.vmdeAfterRender === record) {\n' +
  '            owner.vmdeAfterRender = undefined;\n' +
  '        }\n' +
  '        // The unit engine must not take the history over between the edit and its entry (claims).\n' +
  '        owner.vmdeRunningAfterRender = record;\n' +
  '        try {\n' +
  '            body();\n' +
  '        } finally {\n' +
  '            owner.vmdeRunningAfterRender = undefined;\n' +
  '        }\n' +
  '    }};\n' +
  '    record.timer = window.setTimeout(record.run, delay);\n' +
  '    owner.vmdeAfterRender = record;\n' +
  '    return record.timer;\n' +
  '};\n\n'
export function patchAfterRenderRecord(
  code,
  fileLabel,
  exportAnchor,
  timerAnchor,
  owner,
) {
  if (code.includes(AFTER_RENDER_RECORD_SENTINEL)) {
    throw new Error(
      `patchAfterRenderRecord: vditor ${fileLabel} is already patched (applied twice?)`,
    )
  }
  for (const [label, anchor] of [
    ['export', exportAnchor],
    ['timer', timerAnchor],
  ]) {
    const count = code.split(anchor).length - 1
    if (count !== 1) {
      throw new Error(
        `patchAfterRenderRecord: expected 1 ${label} anchor in vditor ${fileLabel}, found ${count} (version drift?)`,
      )
    }
  }
  return code
    .replace(exportAnchor, `${AFTER_RENDER_RECORD_HELPER}${exportAnchor}`)
    .replace(
      timerAnchor,
      timerAnchor.replace(
        'window.setTimeout(() => {',
        `vmdeArmAfterRender(${owner}, options, () => {`,
      ),
    )
}
export const AFTER_RENDER_RECORD_ANCHORS = {
  ir: [
    'ir/process.ts',
    'export const processAfterRender = (vditor: IVditor, options = {',
    '    vditor.ir.processTimeoutId = window.setTimeout(() => {',
    'vditor.ir',
  ],
  wysiwyg: [
    'wysiwyg/afterRenderEvent.ts',
    'export const afterRenderEvent = (vditor: IVditor, options = {',
    '    vditor.wysiwyg.afterRenderTimeoutId = window.setTimeout(() => {',
    'vditor.wysiwyg',
  ],
  sv: [
    'sv/process.ts',
    'export const processAfterRender = (vditor: IVditor, options = {',
    '    vditor.sv.processTimeoutId = window.setTimeout(() => {',
    'vditor.sv',
  ],
}
const patchModeAfterRender = (code, mode) =>
  patchAfterRenderRecord(code, ...AFTER_RENDER_RECORD_ANCHORS[mode])

// About Vditor dialog. Vditor hard-codes it in Chinese (toolbar/Info.ts) — NOT an
// i18n string, so English is only possible by rewriting the tip.show() HTML at build
// time. The TOP half is Vditor's ORIGINAL About content, translated verbatim (tagline,
// description, project/license/version/sponsor). Below a divider we add the (separate,
// also-Chinese) Help dialog's links as their own section, so one window carries both
// (the `help` toolbar item is dropped + stubbed). Every upstream link is kept (incl.
// the ld246 community links), plus two fixes:
//   - logo: Vditor loads it from unpkg (remote https:), now blocked by our hardened
//     img-src CSP (task 67) → repointed to the locally-served copy.
//   - version: Vditor interpolates `Lute.Version`, a stale tag (v1.7.6) on our master
//     pin (task 66) → a GitHub commit link (short sha) + date from source.json.
// `${VDITOR_VERSION}` and `${vditor.options.cdn}` are left literal (single-quoted) so
// they interpolate at runtime inside Vditor's tip.show template literal.
function infoDialogHtml(pin) {
  const luteCell = pin?.commit
    ? `Lute <a href="https://github.com/88250/lute/commit/${pin.commit}" target="_blank">${pin.commit.slice(0, 7)}</a>${pin.committedAt ? ` (${pin.committedAt})` : ''}`
    : // no vendored pin → keep Vditor's runtime version interpolation
      'Lute v${Lute.Version}'
  return (
    '<div style="max-width: 520px;font-size: 14px;line-height: 22px;margin-bottom: 14px;">' +
    // — Original Vditor About (translated) —
    '<p style="text-align: center;margin: 14px 0"><em>The next-generation Markdown editor, built for the future</em></p>' +
    '<div style="display: flex;margin-bottom: 14px;flex-wrap: wrap;align-items: center">' +
    '<img src="${vditor.options.cdn}/dist/images/logo.png" style="margin: 0 auto;height: 68px"/>' +
    '<div>&nbsp;&nbsp;</div>' +
    '<div style="flex: 1;min-width: 250px">Vditor is a browser-based Markdown editor supporting WYSIWYG, instant rendering (Typora-like) and split-preview modes. It is written in TypeScript and works with vanilla JavaScript as well as Vue, React, Angular and Svelte.</div>' +
    '</div>' +
    '<div style="display: flex;flex-wrap: wrap;">' +
    '<ul style="list-style: none;flex: 1;min-width: 148px">' +
    '<li>Project: <a href="https://b3log.org/vditor" target="_blank">b3log.org/vditor</a></li>' +
    '<li>License: MIT</li>' +
    '</ul>' +
    '<ul style="list-style: none;margin-right: 18px">' +
    '<li>Version: Vditor v${VDITOR_VERSION} / ' +
    luteCell +
    '</li>' +
    '<li>Sponsor: <a href="https://ld246.com/sponsor" target="_blank">ld246.com/sponsor</a></li>' +
    '</ul>' +
    '</div>' +
    // — Help section (folded in from the dropped Help dialog) —
    '<hr style="border: none;border-top: 1px solid var(--vscode-widget-border, rgba(128,128,128,.35));margin: 4px 0 12px"/>' +
    '<div style="display: flex;flex-wrap: wrap;">' +
    '<ul style="list-style: none;flex: 1;min-width: 148px;margin-right: 18px">' +
    '<li><strong>Markdown guide</strong></li>' +
    '<li><a href="https://ld246.com/article/1583308420519" target="_blank">Syntax cheatsheet</a></li>' +
    '<li><a href="https://ld246.com/article/1583129520165" target="_blank">Basic syntax</a></li>' +
    '<li><a href="https://ld246.com/article/1583305480675" target="_blank">Extended syntax</a></li>' +
    '<li><a href="https://ld246.com/article/1582778815353" target="_blank">Keyboard shortcuts</a></li>' +
    '</ul>' +
    '<ul style="list-style: none;flex: 1;min-width: 148px">' +
    '<li><strong>Vditor support</strong></li>' +
    '<li><a href="https://github.com/Vanessa219/vditor/issues" target="_blank">Issues</a></li>' +
    '<li><a href="https://ld246.com/tag/vditor" target="_blank">Community forum</a></li>' +
    '<li><a href="https://ld246.com/article/1549638745630" target="_blank">Developer guide</a></li>' +
    '<li><a href="https://ld246.com/guide/markdown" target="_blank">Demo</a></li>' +
    '</ul>' +
    '</div>' +
    '</div>'
  )
}

const INFO_TIP_OPEN = 'vditor.tip.show(`'
const INFO_TIP_CLOSE = '`, 0);'
export function patchInfoDialog(code, pin) {
  const s = code.indexOf(INFO_TIP_OPEN)
  const e =
    s === -1 ? -1 : code.indexOf(INFO_TIP_CLOSE, s + INFO_TIP_OPEN.length)
  // Guard on the tip.show anchor AND a known Chinese marker so the build fails loudly
  // if Vditor's Info dialog drifts on a version bump.
  if (s === -1 || e === -1 || !code.includes('组件版本')) {
    throw new Error(
      'fixInfoDialog: Info.ts tip.show anchor not found (version drift?)',
    )
  }
  return (
    code.slice(0, s + INFO_TIP_OPEN.length) +
    infoDialogHtml(pin) +
    code.slice(e)
  )
}
// Task 86 — we vendor a newer Mermaid than Vditor bundles (syncMermaid). Vditor's
// mermaidRender.ts loads `…/mermaid.min.js?v=11.6.0`; the `?v=` is a cache-buster, so
// bump it to the vendored version or a stale webview could serve the old bytes across
// an extension update. Anchored on the literal; throws if Vditor's URL drifts.
const MERMAID_VER_ANCHOR = /mermaid\.min\.js\?v=[\d.]+/
export function patchMermaidVersion(code, version) {
  if (!MERMAID_VER_ANCHOR.test(code)) {
    throw new Error(
      'fixMermaidVersion: `mermaid.min.js?v=` anchor not found in vditor mermaidRender.ts (version drift?)',
    )
  }
  return code.replace(MERMAID_VER_ANCHOR, `mermaid.min.js?v=${version}`)
}
// Mermaid parse-error UX. Vditor's mermaidRender.ts catch dumps mermaid's "bomb" error SVG
// (errorElement.outerHTML) + the raw e.message into a bare <small>, with `e.message.replace(/\n/,
// "<br>")` — no /g, so only the FIRST newline survives and multi-line parser errors (with the caret
// diagram) mash together; it also crashes if errorElement is null. We (1) set
// `suppressErrorRendering: true` so mermaid never injects the bomb (render() just throws), and (2)
// replace the catch with the shared compact, themed `.vmde-diagram-error` box (task 178 —
// generalised across engines; markup mirrors diagram-error.ts `diagramErrorHtml('mermaid', …)`) whose
// <pre> preserves every newline incl. the caret diagram (escaped so source `<…>` can't inject HTML).
// The box carries data-render="1" and lives in the `data-render="2"` preview half → invisible to the
// Lute round-trip. Styled in media-src/src/main.css. Anchored on the config flag + the catch body;
// throws on drift.
const MERMAID_START_ON_LOAD = 'startOnLoad: false,'
const MERMAID_CATCH_RE =
  /\} catch \(e\) \{[\s\S]*?errorElement\.parentElement\.remove\(\);\s*\}/
const MERMAID_ERROR_CATCH = `} catch (e) {
                // VMDE (patchMermaidErrorRender): suppressErrorRendering (above) stops mermaid
                // injecting its bomb SVG, so render the shared themed box instead. <pre> keeps every
                // newline incl. the caret diagram; escape so source <…> can't inject HTML. data-render="1"
                // + the data-render="2" preview → invisible to the Lute round-trip. Mirrors diagram-error.ts.
                const stray = document.querySelector("#" + id);
                if (stray && stray.parentElement) { stray.parentElement.remove(); }
                const msg = String(e && e.message ? e.message : e)
                    .replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
                item.innerHTML = '<div class="vmde-diagram-error" data-render="1">' +
                    '<div class="vmde-diagram-error__title">Mermaid</div>' +
                    '<pre class="vmde-diagram-error__msg">' + msg + '</pre></div>';
            }`
// Task 705 — report instead of failing silently. All three edits call `window.__vmdeMermaidHooks`
// (media-src/src/diagrams/mermaid/mermaid-report.ts, installed by boot/preload.ts) with optional
// chaining, so a bare Vditor bundle (no hooks) renders exactly as before.
//  F4: addScript rejects when mermaid.min.js fails to load and Vditor ignores it, leaving raw source;
//      turn the rejection into the error box on every pending block.
//  F5: race mermaid.render against the 30 s hook timeout (the catch then renders the timeout message);
//      Mermaid serialises renders in one queue, so one hung render would stall every later one.
//  Fallback: when ELK was requested, ask the hook whether the ELK engine really drew this id.
const MERMAID_ADDSCRIPT_RE = /"vditorMermaidScript"\)\.then\(\(\) => \{/
const MERMAID_ADDSCRIPT_REPLACEMENT = `"vditorMermaidScript").then(() => true).catch(() => false).then((loaded) => {
        if (!loaded) {
            // VMDE (patchMermaidErrorRender, task 705): the renderer script did not load. Show the
            // themed box (markup mirrors diagram-error.ts) instead of leaving the raw source.
            mermaidElements.forEach((item) => {
                const src = mermaidRenderAdapter.getCode(item);
                if (item.getAttribute("data-processed") === "true" || src.trim() === "") {
                    return;
                }
                item.innerHTML = '<div class="vmde-diagram-error" data-render="1">' +
                    '<div class="vmde-diagram-error__title">Mermaid</div>' +
                    '<pre class="vmde-diagram-error__msg">Mermaid renderer dependency failed to load.</pre></div>';
                item.setAttribute("data-processed", "true");
            });
            return;
        }`
const MERMAID_RENDER_CALL =
  'const mermaidData = await mermaid.render(id, item.textContent);'
const MERMAID_RENDER_REPLACEMENT = `const hooks = (window as any).__vmdeMermaidHooks;
                const pre = hooks?.beforeRender(code, cdn);
                const mermaidData = await (hooks ? hooks.timed(mermaid.render(id, item.textContent), "Mermaid did not finish drawing this diagram within 30 seconds.") : mermaid.render(id, item.textContent));
                const fallback = pre?.elkRequested ? await hooks.fallbackAfterRender(id, code) : false;`
const MERMAID_C4_INSERT_ANCHOR_REPORT = 'item.innerHTML = mermaidData.svg;'
export function patchMermaidErrorRender(code) {
  if (
    !code.includes('errorElement.outerHTML') ||
    !MERMAID_CATCH_RE.test(code)
  ) {
    throw new Error(
      'patchMermaidErrorRender: mermaidRender.ts catch-block anchor not found (version drift?)',
    )
  }
  if (!code.includes(MERMAID_START_ON_LOAD)) {
    throw new Error(
      'patchMermaidErrorRender: mermaid config `startOnLoad: false,` anchor not found (version drift?)',
    )
  }
  // Task 705 reporting chain (same function: one patch, one set of anchors, one drift test).
  if (
    !MERMAID_ADDSCRIPT_RE.test(code) ||
    !code.includes(MERMAID_RENDER_CALL) ||
    !code.includes(MERMAID_C4_INSERT_ANCHOR_REPORT)
  ) {
    throw new Error(
      'patchMermaidErrorRender: addScript / mermaid.render / SVG insertion anchor not found (version drift?)',
    )
  }
  return code
    .replace(
      MERMAID_START_ON_LOAD,
      `${MERMAID_START_ON_LOAD}\n            suppressErrorRendering: true,`,
    )
    .replace(MERMAID_CATCH_RE, () => MERMAID_ERROR_CATCH)
    .replace(MERMAID_ADDSCRIPT_RE, () => MERMAID_ADDSCRIPT_REPLACEMENT)
    .replace(MERMAID_RENDER_CALL, () => MERMAID_RENDER_REPLACEMENT)
    .replace(
      MERMAID_C4_INSERT_ANCHOR_REPORT,
      () =>
        `${MERMAID_C4_INSERT_ANCHOR_REPORT}\n                // VMDE (task 705): warnings go in AFTER the SVG (and the C4 recolour hook patched in\n                // right behind this line); the optional call keeps a bare Vditor bundle rendering.\n                hooks?.afterInsert(item, id, code, fallback);`,
    )
}

// Mermaid's C4 renderer does not consume themeVariables for relationship labels, lines, or
// arrowheads: it emits #444444/#000000 inline even in dark palettes. Run a typed, scoped DOM hook
// immediately after Vditor inserts the SVG. The hook itself is installed by mermaid-theme.ts, and
// the optional call keeps a standalone Vditor harness compatible.
const MERMAID_C4_INSERT_ANCHOR = 'item.innerHTML = mermaidData.svg;'
export function patchMermaidC4Colors(code) {
  if (!code.includes(MERMAID_C4_INSERT_ANCHOR)) {
    throw new Error(
      'patchMermaidC4Colors: mermaid SVG insertion anchor not found (version drift?)',
    )
  }
  return code.replace(
    MERMAID_C4_INSERT_ANCHOR,
    `${MERMAID_C4_INSERT_ANCHOR}\n                (window as any).__vmdeStyleMermaidC4?.(item, theme);`,
  )
}
// Task 178 — generalise the mermaid error box to the other NATIVE Vditor renderers (echarts, mindmap,
// flowchart) that can't import diagram-error.ts. Each produces ONE JS statement that builds the shared
// `.vmde-diagram-error` box BYTE-IDENTICAL to diagram-error.ts `diagramErrorHtml(...)` (same class,
// same &/</> escape, same <pre>) — `elVar` is the preview element in scope, `title` the engine label.
// Keep in sync with diagram-error.ts + main.css `.vmde-diagram-error`.
function diagramErrorBoxStmt(elVar, title, errVar = 'error') {
  return (
    `const vmErrMsg = String(${errVar} && ${errVar}.message ? ${errVar}.message : ${errVar}).replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;"); ` +
    `${elVar}.innerHTML = '<div class="vmde-diagram-error" data-render="1">' + '<div class="vmde-diagram-error__title">${title}</div>' + '<pre class="vmde-diagram-error__msg">' + vmErrMsg + '</pre></div>';`
  )
}
// echarts (chartRender.ts) and mindmap (mindmapRender.ts) both dump
// `e.className = "vditor-reset--error"; e.innerHTML = \`<engine> render error: <br>${error}\`;` on a
// parse/setOption failure — unformatted red text. Replace each with the shared themed box (drop the
// vditor-reset--error class; the box is self-styled). One parametrised patch; `rawLiteral`
// ("echarts render error" / "mindmap render error") doubles as the drift anchor. Throws on drift.
function patchNativeDiagramError(code, rawLiteral, title) {
  const anchor =
    '} catch (error) {\n' +
    '                    e.className = "vditor-reset--error";\n' +
    '                    e.innerHTML = `' +
    rawLiteral +
    ': <br>${error}`;\n' +
    '                }'
  if (!code.includes(anchor)) {
    throw new Error(
      `patchNativeDiagramError: "${rawLiteral}" catch anchor not found in vditor renderer (version drift?)`,
    )
  }
  const box =
    '} catch (error) {\n                    ' +
    diagramErrorBoxStmt('e', title) +
    '\n                }'
  return code.replace(anchor, box)
}
// flowchart (flowchartRender.ts) has NO catch — a `flowchart.parse` syntax error (or a drawSVG throw)
// propagates uncaught and leaves a blank/broken block. Wrap the parse+render body in try/catch so a bad
// flowchart shows the shared themed box (task 178). Runs BEFORE patchFlowchartTheme (which rewrites the
// `flowchartObj.drawSVG(item);` line kept verbatim inside the try), so the order in the registry is
// patchFlowchartTheme(patchFlowchartError(code)). Anchored on the contiguous body; throws on drift.
const FLOWCHART_BODY_ANCHOR =
  '            const flowchartObj = flowchart.parse(flowchartRenderAdapter.getCode(item));\n' +
  '            item.innerHTML = "";\n' +
  '            flowchartObj.drawSVG(item);\n' +
  '            item.setAttribute("data-processed", "true");'
export function patchFlowchartError(code) {
  if (!code.includes(FLOWCHART_BODY_ANCHOR)) {
    throw new Error(
      'fixFlowchartError: render-body anchor not found in vditor flowchartRender.ts (version drift?)',
    )
  }
  const wrapped =
    '            try {\n' +
    FLOWCHART_BODY_ANCHOR +
    '\n            } catch (error) {\n                ' +
    diagramErrorBoxStmt('item', 'Flowchart') +
    '\n            }'
  return code.replace(FLOWCHART_BODY_ANCHOR, wrapped)
}
export function patchEchartsErrorBox(code) {
  return patchNativeDiagramError(code, 'echarts render error', 'ECharts')
}
export function patchMindmapErrorBox(code) {
  return patchNativeDiagramError(code, 'mindmap render error', 'Mindmap')
}
// Task 89 — we vendor a newer ECharts than Vditor bundles (syncEcharts). Three vditor modules
// load `…/echarts.min.js?v=5.5.1` under the SAME script id (`vditorEchartsScript`): chartRender
// (charts), mindmapRender (mind maps), devtools. addScript dedupes by id, so whichever loads
// first pins the URL — bump the `?v=` cache-buster in ALL of them to the vendored version, or a
// stale webview could serve old bytes across an update. Anchored on the literal (one per file);
// throws if Vditor's URL drifts. (Replaces every occurrence in case a file gains more.)
export function patchEchartsVersion(code, version) {
  if (!code.includes('echarts.min.js?v=')) {
    throw new Error(
      'fixEchartsVersion: `echarts.min.js?v=` anchor not found in a vditor echarts loader (version drift?)',
    )
  }
  return code.replace(
    /echarts\.min\.js\?v=[\d.]+/g,
    `echarts.min.js?v=${version}`,
  )
}

// Task 90 — Vditor's chartRender hardcodes the ECharts theme: `init(e, theme === "dark" ?
// "dark" : undefined)`. Rewrite that single call to consult `window.__vmdeEchartsResolve`
// (installed by echarts-apply.ts) so charts follow the content-theme palette; falls back to
// Vditor's original dark/light when the resolver isn't installed. Anchored on the literal init
// call; throws if it drifts.
const ECHARTS_INIT_ANCHOR =
  /echarts\.init\(e,\s*theme === "dark" \? "dark" : undefined\)/
// Task 418: which vendored file we're looking at, named rather than re-derived inline, since the
// animation-disable below must apply to exactly one of the two files this transform is chained
// over (see the registry entry for `markdown/(chartRender|mindmapRender)`).
const CHART_RENDER_FILE_RE = /[/\\]chartRender\.ts$/
const ECHARTS_ANIMATION_ANCHOR = '.setOption(option)'
export function patchEchartsThemeInit(code, path) {
  // Task 418 follow-up: `path` decides whether the animation-disable half below applies at all —
  // silently falling back to "skip it" when `path` is missing would be the SAME silent-no-op class
  // this task exists to close, just moved from the anchor up to the argument. There is exactly one
  // caller (the registry entry for chartRender.ts/mindmapRender.ts), and it always supplies `path`,
  // so requiring it is a no-op in practice and a loud failure if that ever regresses.
  if (!path) {
    throw new Error(
      'fixEcharts: patchEchartsThemeInit called without a path — cannot decide whether to gate the animation-disable rewrite for chartRender.ts vs mindmapRender.ts (caller regression?)',
    )
  }
  if (!ECHARTS_INIT_ANCHOR.test(code)) {
    throw new Error(
      'fixEcharts: `echarts.init(e, theme === "dark" ? "dark" : undefined)` anchor not found in vditor chartRender.ts (version drift?)',
    )
  }
  let out = code.replace(
    ECHARTS_INIT_ANCHOR,
    'echarts.init(e, window.__vmdeEchartsResolve ? window.__vmdeEchartsResolve(echarts) : (theme === "dark" ? "dark" : undefined))',
  )
  // Disable the chart entry animation ("przy włączaniu") — force `animation:false` over the user
  // option. ONLY for chartRender.ts: mindmapRender.ts must KEEP its entry animation — ECharts `tree`
  // gates the entry animation AND the click-collapse re-render on the SAME flag, so disabling it
  // there would break collapse (see patchMindmapThemeColors's own note; user-confirmed regression).
  // This used to be an incidental string mismatch (mindmapRender.ts's `.setOption({…})` object
  // literal never matched the `.setOption(option)` identifier form, so the `.replace` silently
  // no-op'd there) — now an EXPLICIT per-file branch (task 418), asserted for chartRender.ts so a
  // Vditor reformat of that call fails the build instead of silently dropping the fix, while
  // mindmapRender.ts is deliberately skipped outright rather than left to a coincidental non-match.
  if (CHART_RENDER_FILE_RE.test(path)) {
    if (!out.includes(ECHARTS_ANIMATION_ANCHOR)) {
      throw new Error(
        'fixEcharts: `.setOption(option)` animation anchor not found in vditor chartRender.ts (version drift?)',
      )
    }
    out = out.replace(
      ECHARTS_ANIMATION_ANCHOR,
      '.setOption(Object.assign({}, option, { animation: false }))',
    )
  }
  return out
}

// Task 454 — stamp `data-code` on the chart container AS chartRender.ts reads its source, mirroring
// the established idiom `patchAbcRender` already uses for abcjs (and the mermaid/plantuml/wavedrom/D2
// renderers stamp themselves). Why echarts alone needed this: `chartRenderAdapter.getCode` is
// `el.innerText` (adapterRender.ts) — a live read of the DOM text — and `echarts.init(e, …)` a few
// lines below REPLACES `e`'s contents with the rendered canvas, so the JSON source is recoverable
// from `e` ONLY on this element's first pass through here. `echarts-retheme.ts`'s `reRenderEcharts`
// (a live theme-flip redraw) used to recover the source via a sibling editable `<code
// class="language-echarts">` OUTSIDE the preview pane — which exists in the IR/WYSIWYG dual-node
// surface, but NOT in the single shared `.vditor-preview` pane (sv split / full Preview), which has
// no 1:1 editable-block pairing at all (see `native-offscreen.ts`'s `nativeSourceForPane`, which
// already documents and works around the identical gap for OTHER purposes). Without a stamp, a
// chart re-themed inside `.vditor-preview` silently never redrew.
//
// Read any EXISTING `data-code` first (idempotent, same shape as `patchAbcRender`) so a re-entrant
// call — after the first has already clobbered `innerText` with rendered output — reads back the
// good stamped value instead of stamping garbage over it.
//
// Encoding contract: RAW text, no `encodeURIComponent`/`decodeURIComponent` — unlike mindmap's
// `data-code`, which Lute itself URI-encodes (`reconstructMindmaps` decodes it). The echarts read
// side (`echarts-retheme.ts`) reads this attribute back RAW to match; asserted together in
// `echarts-retheme.test.ts` so the two sides can't drift apart silently.
const CHART_TEXT_ANCHOR =
  '                const text = chartRenderAdapter.getCode(e).trim();\n' +
  '                if (!text) {\n' +
  '                    return;\n' +
  '                }'
export function patchEchartsDataCode(code) {
  if (!code.includes(CHART_TEXT_ANCHOR)) {
    throw new Error(
      'fixEchartsDataCode: `const text = chartRenderAdapter.getCode(e).trim()` anchor not found in vditor chartRender.ts (version drift?)',
    )
  }
  return code.replace(
    CHART_TEXT_ANCHOR,
    '                const text = (e.getAttribute("data-code") || chartRenderAdapter.getCode(e) || "").trim();\n' +
      '                if (!text) {\n' +
      '                    return;\n' +
      '                }\n' +
      '                e.setAttribute("data-code", text); // task 454 — see file-level comment above',
  )
}

// mindmapRender (an ECharts `tree`) hardcodes GitHub-LIGHT colours into its setOption — node
// `#4285f4`, label bg `#f6f8fa` / border `#d1d5da` / text `#586069`, line `#d1d5da` — so it ignores
// the content theme (wrong on dark). chartRender already follows the theme via the resolver
// (patchEchartsThemeInit, applied to mindmapRender too in fixEcharts). For a `tree` series, though,
// ECharts does NOT apply the registered theme's categorical `color` palette to node symbols (unlike
// bar/line), so merely stripping these hardcoded colours left the nodes ECharts-default GREY — the
// mindmap still ignored the content theme. So we instead DRIVE the colours from the resolved theme
// at render time via `window.__vmdeMindmapStyle` (installed by echarts-apply.ts): node → series
// colour 0, label text → theme foreground, label surface/border + line → theme tooltip surface/line.
// Falls back to Vditor's GitHub-light defaults when the resolver isn't installed (bare harness).
// Geometry (radius/padding/offset/width) is kept. Anchored on the exact colour block; throws on drift.
const MINDMAP_COLORS_ANCHOR = `itemStyle: {
                                    borderWidth: 0,
                                    color: "#4285f4",
                                },
                                label: {
                                    backgroundColor: "#f6f8fa",
                                    borderColor: "#d1d5da",
                                    borderRadius: 5,
                                    borderWidth: 0.5,
                                    color: "#586069",
                                    lineHeight: 20,
                                    offset: [-5, 0],
                                    padding: [0, 5],
                                    position: "insideRight",
                                },
                                lineStyle: {
                                    color: "#d1d5da",
                                    width: 1,
                                },`
// NOTE: we intentionally do NOT patch the mindmap's entry "grow" animation here. ECharts `tree`
// gates the entry animation AND the click-collapse re-render on the same `animation` flag, so the
// only thing that stops the entry grow (`animation: false`) also breaks collapse (tangled re-render,
// user-confirmed), and `animationDuration: 0` doesn't suppress the entry anyway. So the brief grow is
// accepted; this patch only re-themes the colours + tightens the vertical layout box.
export function patchMindmapThemeColors(code) {
  if (!code.includes(MINDMAP_COLORS_ANCHOR)) {
    throw new Error(
      'fixMindmapTheme: itemStyle/label/lineStyle colour block not found in vditor mindmapRender.ts (version drift?)',
    )
  }
  return code.replace(
    MINDMAP_COLORS_ANCHOR,
    `itemStyle: {
                                    borderWidth: 0,
                                    color: (window.__vmdeMindmapStyle ? window.__vmdeMindmapStyle.node : "#4285f4"),
                                },
                                label: {
                                    backgroundColor: (window.__vmdeMindmapStyle ? window.__vmdeMindmapStyle.labelBg : "#f6f8fa"),
                                    borderColor: (window.__vmdeMindmapStyle ? window.__vmdeMindmapStyle.labelBorder : "#d1d5da"),
                                    borderRadius: 5,
                                    borderWidth: 0.5,
                                    color: (window.__vmdeMindmapStyle ? window.__vmdeMindmapStyle.label : "#586069"),
                                    lineHeight: 20,
                                    offset: [-5, 0],
                                    padding: [0, 5],
                                    position: "insideRight",
                                },
                                lineStyle: {
                                    color: (window.__vmdeMindmapStyle ? window.__vmdeMindmapStyle.line : "#d1d5da"),
                                    width: 1,
                                },
                                top: 14,
                                bottom: 14,`,
  )
}

// setContentTheme content-theme flicker. Vditor's `setContentTheme` (ui/setContentTheme.ts)
// reloads the `#vditorContentTheme` stylesheet whenever `getAttribute("href") !== cssPath`
// — it does `link.remove(); addStyle(cssPath)`, an ASYNC re-fetch. On init the instant-paint
// overlay already shipped that link, but its href is the host's `toUri(...)` STRING while the
// runtime cssPath is the `${cdn}/…` STRING — different strings, SAME file. So Vditor needlessly
// tears the stylesheet down and re-fetches it; for the ~100 ms until it reloads, the content
// theme isn't applied and the editor flashes wrong colours (hr, inline-code, text — whatever the
// theme drives) before snapping back. Compare RESOLVED absolute URLs instead, so the same file
// is never reloaded. A genuine theme switch (different file) still reloads. Anchored single-line
// rewrite; throws on drift.
const SET_CONTENT_THEME_ANCHOR =
  'vditorContentTheme.getAttribute("href") !== cssPath'
export function patchSetContentTheme(code) {
  if (!code.includes(SET_CONTENT_THEME_ANCHOR)) {
    throw new Error(
      'fixSetContentTheme: anchor not found in vditor ui/setContentTheme.ts (version drift?)',
    )
  }
  return code.replace(
    SET_CONTENT_THEME_ANCHOR,
    'new URL(vditorContentTheme.getAttribute("href"), document.baseURI).href !== new URL(cssPath, document.baseURI).href',
  )
}

// Task 189: codeRender decorates EVERY fresh `pre > code` with a copy button. A d2
// |md| label (task 154) can contain a code block INSIDE the rendered svg's
// foreignObject — it renders async, so a LATER afterRender pass (kept alive by the
// task-187 preview morph) found it fresh and injected the button INTO the diagram
// (the cross-diagram-edit net catches it as a phantom svg). Diagram output is not a
// copyable code panel — skip pres inside any rendered svg / md label.
// Task 573: textContent avoids synchronous style/layout work while Vditor extracts code-copy text.
// The codeRender registry below applies this to both the source node and its highlight-chroma clone.
const CODE_RENDER_TEXT_CONTENT_REWRITES = [
  ['let codeText = e.innerText;', 'let codeText = e.textContent || "";'],
  [
    'codeText = codeElement.innerText;',
    'codeText = codeElement.textContent || "";',
  ],
]

export function patchCodeRenderTextContent(code) {
  for (const [anchor] of CODE_RENDER_TEXT_CONTENT_REWRITES) {
    if (!code.includes(anchor)) {
      throw new Error(
        'patchCodeRenderTextContent: text-read anchor not found in vditor codeRender.ts (version drift?)',
      )
    }
  }
  return CODE_RENDER_TEXT_CONTENT_REWRITES.reduce(
    (patched, [anchor, replacement]) => patched.replace(anchor, replacement),
    code,
  )
}

const CODE_RENDER_FILTER_ANCHOR = `        if (e.parentElement.classList.contains("vditor-wysiwyg__pre") ||
            e.parentElement.classList.contains("vditor-ir__marker--pre")) {
            return false;
        }`
export function patchCodeRenderSkipDiagram(code) {
  if (!code.includes(CODE_RENDER_FILTER_ANCHOR)) {
    throw new Error(
      'patchCodeRenderSkipDiagram: filter anchor not found in vditor codeRender.ts (version drift?)',
    )
  }
  return code.replace(
    CODE_RENDER_FILTER_ANCHOR,
    `${CODE_RENDER_FILTER_ANCHOR}
        if (e.closest("svg, .vmde-d2-md")) {
            return false;
        }`,
  )
}

// Task 212: Vditor's code-copy button is wired solely through an inline onclick attribute.
// The webview CSP intentionally blocks inline scripts, so leave an inert marker and let our
// document-level listener send the already-normalised textarea value through VS Code's clipboard.
const CODE_RENDER_COPY_ONCLICK = `onclick="event.stopPropagation();this.previousElementSibling.select();document.execCommand('copy');this.setAttribute('aria-label', '\${window.VditorI18n?.copied || "已复制"}');this.previousElementSibling.blur()"`
export function patchCodeRenderCopyButton(code) {
  if (!code.includes(CODE_RENDER_COPY_ONCLICK)) {
    throw new Error(
      'patchCodeRenderCopyButton: copy-button anchor not found in vditor codeRender.ts (version drift?)',
    )
  }
  return code.replace(CODE_RENDER_COPY_ONCLICK, 'data-vmde-copy-code="true"')
}

// markmap renders an INTERACTIVE, ANIMATED SVG: markmap-view attaches d3-zoom (a non-passive
// `wheel` handler that preventDefaults and zooms the map → scrolling the document with the pointer
// over a markmap zooms the mindmap instead of scrolling the page, "przechwytuje kursor"), and it
// animates the tree on init with a d3 transition (`duration`, default 500ms). Vditor calls
// `Markmap.create(svg, null)`. Two rewrites:
//   1. CREATE: pass `{ duration: 0 }` (instant render + fit, no init animation) and override
//      d3-zoom's filter to `e => e.ctrlKey && !e.button` — the Ctrl-to-interact model the user
//      asked for. d3-zoom checks the filter at the TOP of every gesture handler and returns early
//      (BEFORE preventDefault) when it rejects, so a plain wheel scrolls the PAGE and a plain click
//      still works, while Ctrl+wheel zooms and Ctrl+drag pans. NB: simply disabling zoom (the old
//      `{ zoom:false }`) left the wheel handler bound — it still preventDefaulted, "capturing" the
//      scroll without scrolling OR zooming; the filter is the correct gate. (ECharts mindmaps have
//      no such filter → gated in the DOM by diagram-zoom-gate.ts instead.)
//   2. SETDATA: force duration:0 as the LAST merge so the zoom-to-fit is instant too (setData
//      re-applies deriveOptions(frontmatter), which carries a non-zero default duration that would
//      otherwise re-animate the fit). markmap's `transition()` skips the d3 transition when
//      duration <= 0.
// Anchored single-line rewrites; throw on drift.
const MARKMAP_CREATE_ANCHOR = 'const mm = Markmap.create(svg, null);'
// Task 189: markmapRender CHECKS data-processed but never SETS it, and after the first
// render the original code node is removed — so the selector re-matches the RENDER div
// itself on every later pass and re-renders its own output (duplicate .language-markmap
// divs, growing svg, stray nodes; harmless pre-morph only because the whole preview
// pane was rebuilt each settle). Mark the render div processed so the guard holds.
const MARKMAP_RENDER_DIV_ANCHOR = 'render.className = "language-markmap"'
const MARKMAP_SETDATA_ANCHOR = 'mm.setData(root, frontmatterOptions)'
const MARKMAP_SCRIPT_ANCHOR = 'markmap.min.js`, "vditorMarkerScript"'
export function patchMarkmapStatic(code, version) {
  if (
    !code.includes(MARKMAP_CREATE_ANCHOR) ||
    !code.includes(MARKMAP_SETDATA_ANCHOR)
  ) {
    throw new Error(
      'fixMarkmapStatic: create/setData anchor not found in vditor markmapRender.ts (version drift?)',
    )
  }
  if (!code.includes(MARKMAP_RENDER_DIV_ANCHOR)) {
    throw new Error(
      'fixMarkmapStatic: render-div anchor not found in vditor markmapRender.ts (version drift?) — idempotence guard not applied',
    )
  }
  let out = code.replace(
    MARKMAP_RENDER_DIV_ANCHOR,
    `render.className = "language-markmap"
            render.setAttribute("data-processed", "true")`,
  )
  if (version) {
    // The ?v= bump must not fail silently (audit 185/3c): a drifted script anchor would let a
    // stale webview serve OLD markmap bytes across an update — the exact bug ?v= prevents.
    if (!out.includes(MARKMAP_SCRIPT_ANCHOR)) {
      throw new Error(
        'fixMarkmapStatic: markmap.min.js script anchor not found in markmapRender.ts (version drift?) — ?v= cache-buster not applied',
      )
    }
    out = out.replace(
      MARKMAP_SCRIPT_ANCHOR,
      `markmap.min.js?v=${version}\`, "vditorMarkerScript"`,
    )
  }
  return out
    .replace(
      MARKMAP_CREATE_ANCHOR,
      // fitRatio:0.88 (default .95) — markmap fits content to the svg then clips overflow, but it
      // slightly UNDER-measures the bottom of the tree (label descenders / node markers), so the
      // default 2.5%-per-side margin let the lowest branch clip at the bottom ("obcina trochę
      // wykres"). 0.88 = 6% per side, absorbing the under-measure. Re-asserted in setData below.
      'const mm = Markmap.create(svg, { duration: 0, fitRatio: 0.80, autoFit: true });' +
        ' try { mm.zoom.filter((e) => (e.ctrlKey || e.metaKey || window.__vmdeDiagramPanEnabled?.(svg)) && !e.button); } catch (_e) {}' +
        // Gate fold/unfold on Ctrl — plain click enters edit mode (expands the IR code block);
        // Ctrl+click toggles node collapse. handleClick receives the DOM event as first arg.
        ' try { const _origClick = mm.handleClick.bind(mm);' +
        ' mm.handleClick = (e, d) => { if (e.ctrlKey) _origClick(e, d); }; } catch (_e) {}' +
        // Expose the instance on its svg so markmap-fit.ts can re-fit it when the column is resized
        // (markmap doesn\'t auto-refit; the svg shrinks but content clips). See markmap-fit.ts.
        ' try { svg.__vmdeMm = mm; } catch (_e) {}',
    )
    .replace(
      MARKMAP_SETDATA_ANCHOR,
      // setData re-derives options from frontmatter (default fitRatio .95, duration), which would
      // overwrite our create-time values — re-assert both as the LAST merge so they stick.
      'mm.setData(root, Object.assign({}, frontmatterOptions, { duration: 0, fitRatio: 0.80 }));' +
        // Size SVG to tree content: default 150px is too short for multi-branch trees → clipping.
        // Read the <g> bounding box (tree in local coords) and set SVG height to fit at scale 1.
        // autoFit then re-runs fit() and centers within the correctly-sized viewport.
        ' try { const b = mm.g.node().getBBox();' +
        ' svg.style.height = Math.max(b.height * 1.5, 120) + "px"; mm.fit(); } catch(_e) {}',
    )
}
// graphvizRender: Vditor ships the OLD mdaines viz.js + full.render.js (Web Worker via
// blob-importScripts that hangs in the VS Code webview cross-origin). We replaced that with
// a fetch+inline-blob fix, but now we vendor the modern `@viz-js/viz` 3.x `viz-global.js`
// (shared with PlantUML TeaVM — task 87). Rewrite the entire render to use the modern API:
// `Viz.instance().then(viz => viz.renderSVGElement(dot))` — no manual Worker construction,
// no old viz.js/full.render.js. The script tag loads `viz-global.js` from the plantuml dir.
// Theme fix (same as before): strip bg polygon, recolour #000000/black → currentColor.
const GRAPHVIZ_ANCHOR = 'addScript(`${cdn}/dist/js/graphviz/viz.js`'
export function patchGraphvizRender(code) {
  if (!code.includes(GRAPHVIZ_ANCHOR)) {
    throw new Error(
      'fixGraphvizRender: addScript anchor not found in vditor graphvizRender.ts (version drift?)',
    )
  }
  // Task 144 item 1: render + theme-agnostic post-processing moved to a real, typed, unit-tested
  // module (media-src/src/diagrams/graphviz-render.ts). This shim re-exports graphvizRender so
  // Vditor's previewRender (and our plantuml-retheme.ts) keep importing it from here. Relative
  // path climbs out of node_modules/vditor/src/ts/markdown/ to media-src/src/ (build-time
  // resolved; the anchor assert above still guards version drift) — NOT a real import statement
  // the module-move codemod can see (task 460): it's text baked into a patch string, so a module
  // move needs this depth/subpath edited by hand, same as the two siblings below.
  return `import {Constants} from "../constants";
import {graphvizRender as vmGraphvizRender} from "../../../../../src/diagrams/graphviz-render";
export const graphvizRender = (element: HTMLElement, cdn = Constants.CDN) => vmGraphvizRender(element, cdn);
`
}

// highlightRender walks EVERY `pre > code` under the element it is given and rewrites it with hljs
// markup + a `.hljs` class. Diagram engines that support markdown labels (d2's `|md ... |`) emit
// real `<pre><code>` inside a `<foreignObject>`, so the highlighter descends INTO a rendered diagram
// and restyles its labels — hljs colours plus the code-panel background, neither of which belongs on
// a diagram label. Surfaced by task 365: once the Preview pane started reusing the IR render, the
// diagram existed early enough for this pass to reach it, and the two panes' markup diverged by
// exactly `class="hljs"`. Skip anything inside an <svg>; highlight.js has no business in there.
// Placed before Vditor's own marker-pre skips so it costs one closest() on the blocks it rejects.
const HIGHLIGHT_SKIP_ANCHOR =
  'if (block.parentElement.classList.contains("vditor-ir__marker--pre") ||'
export function patchHighlightSkipDiagrams(code) {
  if (!code.includes(HIGHLIGHT_SKIP_ANCHOR)) {
    throw new Error(
      'patchHighlightSkipDiagrams: marker--pre skip anchor not found in vditor highlightRender.ts (version drift?)',
    )
  }
  return code.replace(
    HIGHLIGHT_SKIP_ANCHOR,
    '// vmde (task 365): never highlight a code block that is part of a rendered diagram label.\n' +
      '                if (block.closest("svg")) {\n' +
      '                    return;\n' +
      '                }\n' +
      '                ' +
      HIGHLIGHT_SKIP_ANCHOR,
  )
}

// Read the language from the `language-*` CLASS, not from the whole className string.
// Vditor does `block.className.replace("language-", "")`, which assumes the element carries exactly
// one class. It does on the FIRST pass — but the same pass then appends `hljs`, so a SECOND pass over
// the same element computes `"language-js hljs".replace("language-", "")` = `"js hljs"`, which is not
// a known language, so it falls back to `plaintext` and re-renders the block with ZERO token spans:
// the code silently loses its colouring (task 371).
// A second pass over the SAME element only became reachable with the task-187 preview morph: before
// it, every preview render replaced the pane via `innerHTML`, so highlightRender always met a fresh
// `<code class="language-js">`. The morph keeps unchanged blocks' live DOM — which is the point — so
// the element it meets on the second render already carries `hljs`. Reproduced as IR → Preview →
// IR → Preview: the first Preview is coloured, every one after it is not.
const HIGHLIGHT_LANG_ANCHOR =
  'let language = block.className.replace("language-", "");'
export function patchHighlightLanguageClass(code) {
  if (!code.includes(HIGHLIGHT_LANG_ANCHOR)) {
    throw new Error(
      'patchHighlightLanguageClass: language anchor not found in vditor highlightRender.ts (version drift?)',
    )
  }
  return code.replace(
    HIGHLIGHT_LANG_ANCHOR,
    // Falls back to the original expression when no `language-` class is present, so a block that
    // only ever had a bare class keeps Vditor's behaviour.
    'let language = (block.className.match(/(?:^|\\s)language-(\\S+)/) || [])[1] ||' +
      ' block.className.replace("language-", "");',
  )
}

// The Preview pane renders through Lute with `sanitize: true`, and Lute's sanitiser DROPS HTML
// comments outright — measured (task 367): an authored `<!-- … -->` was absent from the pane's DOM
// entirely, while the IR pane (SpinVditorIRDOM, unsanitised) showed it. So the two panes disagreed
// about whether a whole block exists. Disabling sanitising is the wrong lever (it is what strips
// <script>/onclick from a hostile document); instead pre-rewrite each block comment into a
// `<div class="vmde-comment">`, which the sanitiser keeps intact. Anchored on the single
// `markdownText` binding both render branches read (the XHR preview-server branch included, so a
// server-rendered preview gets the same text).
// Task 660: the same Preview-only chain also marks raw `<hN` tags (nav/preview-raw-headings.ts) so
// section indentation can skip raw headings, and (Task 713) every raw HTML open tag so wide raw HTML
// can be contained. Both run after the comment mask so an escaped comment is
// never touched; patchPreviewInstanceSoftBreak below matches the same expression text.
const PREVIEW_MD_ANCHOR = 'const markdownText = getMarkdown(vditor);'
export function patchPreviewComments(code) {
  if (!code.includes(PREVIEW_MD_ANCHOR)) {
    throw new Error(
      'patchPreviewComments: markdownText anchor not found in vditor preview/index.ts (version drift?)',
    )
  }
  // Relative path climbs out of node_modules/vditor/src/ts/preview/ to media-src/src/. Text
  // patch, not a real import statement — the module-move codemod (task 460) can't see this;
  // edited by hand when html-comment.ts moved to media-src/src/editing/.
  return code
    .replace(
      PREVIEW_MD_ANCHOR,
      'const markdownText = vmMaskSvgDataImagesForPreview(vmMarkRawHtmlForPreview(vmMarkRawHeadingsForPreview(vmMaskCommentsForPreview(getMarkdown(vditor)))));',
    )
    .replace(
      'import {getMarkdown} from "../markdown/getMarkdown";',
      'import {getMarkdown} from "../markdown/getMarkdown";\nimport {maskCommentsForPreview as vmMaskCommentsForPreview} from "../../../../../src/editing/html-comment";\nimport {markRawHeadingsForPreview as vmMarkRawHeadingsForPreview, markRawHtmlForPreview as vmMarkRawHtmlForPreview} from "../../../../../src/nav/preview-raw-headings";\nimport {maskSvgDataImagesForPreview as vmMaskSvgDataImagesForPreview} from "../../../../../src/editing/svg-data-image-adapter";',
    )
}

// flowchartRender (flowchart.js) bakes #000 lines/borders/text + #fff box fill and ignores the
// content theme → black-on-dark is invisible (task 91). flowchart.js DOES take a style-options
// object as drawSVG's 2nd arg, so pair it with the theme: drive line/element/font colours from the
// THEMED foreground (`getComputedStyle(item).color` — an rgb() string, which flowchart.js's Raphael
// parses fine) and `fill:"none"` so box interiors are transparent (the page background shows
// through, like graphviz). Verified in the real editor: `currentColor` does NOT work (Raphael
// normalises it to a garbage #6688cc — unlike graphviz's CSS path) and `fill:"transparent"` renders
// BLACK; an explicit colour + `"none"` are the working values. Anchored on the bare drawSVG call.
const FLOWCHART_DRAW_ANCHOR = 'flowchartObj.drawSVG(item);'
const FLOWCHART_VERSION_ANCHOR = '${cdn}/dist/js/flowchart.js/flowchart.min.js`'
export function patchFlowchartVersion(code, version) {
  if (!code.includes(FLOWCHART_VERSION_ANCHOR)) {
    throw new Error(
      'patchFlowchartVersion: loader anchor not found in vditor flowchartRender.ts (version drift?)',
    )
  }
  return code.replace(
    FLOWCHART_VERSION_ANCHOR,
    `\${cdn}/dist/js/flowchart.js/flowchart.min.js?v=${version}\``,
  )
}

export function patchFlowchartTheme(code) {
  if (!code.includes(FLOWCHART_DRAW_ANCHOR)) {
    throw new Error(
      'fixFlowchartTheme: drawSVG anchor not found in vditor flowchartRender.ts (version drift?)',
    )
  }
  return code.replace(
    FLOWCHART_DRAW_ANCHOR,
    // Task 376: the colours come from ONE definition, flowchartDrawOptions (flowchart-retheme.ts),
    // reached through the window global main.ts installs — the same one the live re-theme calls, so
    // first render and flip can no longer drift. Lines/borders take the palette's `muted`, labels
    // keep `fg` (all-foreground made the diagram as loud as the body text). The inline fallback
    // stays for the case where the global is not installed yet: single foreground colour, i.e. the
    // pre-376 look, which beats flowchart.js's own default of BLACK on a dark page.
    'var vmFcColor = (typeof getComputedStyle === "function" && getComputedStyle(item).color) || "#000";\n' +
      '            var vmFcOpts = (typeof window !== "undefined" && window.__vmdeFlowchartOpts && window.__vmdeFlowchartOpts(item)) || { "line-color": vmFcColor, "element-color": vmFcColor, "font-color": vmFcColor, "fill": "none" };\n' +
      '            flowchartObj.drawSVG(item, vmFcOpts);\n' +
      // Task 378 — halo the edge labels after the draw (the routed line runs through them).
      '            if (typeof window !== "undefined" && window.__vmdeFlowchartAfterDraw) window.__vmdeFlowchartAfterDraw(item);',
  )
}

// Task 92/93 — bump abcjs 5→6 cache-buster + foreground color theming.
// abcRender.ts loads `abcjs_basic.min.js` with no `?v=` → stale webview serves old bytes.
// Also, `renderAbc(item, code)` passes no params → black ink, unreadable on dark. abcjs 6 has
// `foregroundColor` → pass the themed foreground (getComputedStyle(item).color). Save `data-code`
// for re-render on theme flip (the rendered SVG clobbers textContent).
// NOTE the backtick: the source line is addScript(`${cdn}/…/abcjs_basic.min.js`, "vditorAbcjsScript").
// The original anchor expected a double quote here and NEVER matched — the abc ?v= bump was
// silently dead until the 185/3c hardening turned that skip into this loud assert.
const ABC_SCRIPT_ANCHOR = 'abcjs_basic.min.js`, "vditorAbcjsScript"'
const ABC_RENDER_ANCHOR =
  'ABCJS.renderAbc(item, abcRenderAdapter.getCode(item).trim())'
export function patchAbcRender(code, version) {
  if (!code.includes(ABC_RENDER_ANCHOR)) {
    throw new Error(
      'fixAbcRender: renderAbc anchor not found in abcRender.ts (version drift?)',
    )
  }
  let out = code
  if (version) {
    // Same 185/3c hardening as markmap: with a pinned version the anchor MUST match, or a
    // stale webview serves old abcjs bytes across an update.
    if (!out.includes(ABC_SCRIPT_ANCHOR)) {
      throw new Error(
        'fixAbcRender: abcjs script anchor not found in abcRender.ts (version drift?) — ?v= cache-buster not applied',
      )
    }
    out = out.replace(
      ABC_SCRIPT_ANCHOR,
      `abcjs_basic.min.js?v=${version}\`, "vditorAbcjsScript"`,
    )
  }
  out = out.replace(
    ABC_RENDER_ANCHOR,
    `(() => {
                var abcCode = (item.getAttribute("data-code") || abcRenderAdapter.getCode(item) || "").trim();
                if (!abcCode) return;
                item.setAttribute("data-code", abcCode);
                var abcFg = (typeof getComputedStyle === "function" && getComputedStyle(item).color) || "#000";
                ABCJS.renderAbc(item, abcCode, { foregroundColor: abcFg });
                })()`,
  )
  return out
}

// SMILESRender.ts loads smiles-drawer under the id of the abcjs script ("vditorAbcjsScript"). Vditor's
// `addScript` resolves at once when an element with the id exists, so in a document with both, the
// engine whose script came second ran without its global ("ABCJS is not defined") and its diagram
// stayed raw text. Each script needs its own id.
const SMILES_SCRIPT_ID_ANCHOR = '"vditorAbcjsScript"'
export function patchSmilesScriptId(code) {
  assertOneAnchor(
    code,
    SMILES_SCRIPT_ID_ANCHOR,
    'patchSmilesScriptId',
    'SMILESRender.ts',
  )
  return code.replace(SMILES_SCRIPT_ID_ANCHOR, '"vditorSmilesScript"')
}

// SMILESRender.ts hardcodes `smiles-drawer.min.js?v=2.1.7` — bump the `?v=` to the vendored
// version so a stale webview can't serve old bytes across an update. Hardened per 185/3c:
// with a pinned version present, a missing anchor is a build error, not a silent skip.
const SMILES_SCRIPT_ANCHOR = 'smiles-drawer.min.js?v=2.1.7'
export function patchSmilesVersion(code, version) {
  if (!version) return code
  if (!code.includes(SMILES_SCRIPT_ANCHOR)) {
    throw new Error(
      'patchSmilesVersion: smiles-drawer script anchor not found in SMILESRender.ts (version drift?) — ?v= cache-buster not applied',
    )
  }
  return code.replace(SMILES_SCRIPT_ANCHOR, `smiles-drawer.min.js?v=${version}`)
}

// Task 87 — replace Vditor's remote-server `<object>` plantuml renderer with our local TeaVM
// engine. The original loads `plantuml-encoder.min.js` and emits an `<object data="https://
// plantuml.com/…">` tag → blocked by CSP `object-src 'none'` AND a privacy leak. The patch
// rewrites the render function to lazy-load the local TeaVM JS (`plantuml.js` + `viz-global.js`)
// and call `render(lines, targetEl, {dark})` — fully offline, inline SVG. The `{dark}` option
// is read from Vditor's `options.theme` (passed by processCode → previewRender).
const PLANTUML_ANCHOR = 'plantumlEncoder.encode(text)'
export function patchPlantumlRender(code) {
  if (!code.includes(PLANTUML_ANCHOR)) {
    throw new Error(
      'fixPlantumlRender: plantumlEncoder.encode anchor not found in plantumlRender.ts (version drift?)',
    )
  }
  // Task 144 item 1: the render + theme-agnostic post-processing logic moved to a real, typed,
  // unit-tested module (media-src/src/diagrams/plantuml/plantuml-render.ts). This shim just
  // re-exports plantumlRender so Vditor's previewRender (and our plantuml-retheme.ts) keep
  // importing it from here. The relative path climbs out of node_modules/vditor/src/ts/markdown/
  // to media-src/src/ (resolved at bundle time — a wrong path fails the build loudly). The
  // anchor assert above still guards version drift. Text patch, not a real import statement —
  // edited by hand when plantuml-render.ts moved (task 460's codemod can't see this).
  return `import {Constants} from "../constants";
import {plantumlRender as vmPlantumlRender} from "../../../../../src/diagrams/plantuml/plantuml-render";
export const plantumlRender = (element = document, cdn = Constants.CDN) => vmPlantumlRender(element, cdn);
`
}

// Task 370: hand every Lute instance to our code the moment it is created, so the wrappers that
// undo Lute's invented space before glued inline code (src/inline-code-gap.ts, installed by
// main.ts as `window.__vmdePatchLute`) are in force for the FIRST render too. Vditor renders the
// initial value from initUI → setEditMode, which runs BEFORE `options.after` — the only hook we
// otherwise get — so a document opened straight into WYSIWYG would already carry the spaces.
// Optional-call: a harness that never sets the global just gets stock Lute.
//
// Task 243: also flip `SetHeadingID(true)` here, on the SAME anchor — Vditor never sets this
// option itself (setLute.ts has no `headingID` field at all), so a `{#custom-id}` heading marker
// parses (IR shows a `data-type="heading-id"` marker span) but never reaches the rendered `id`
// attribute; Sanitize (already on) keeps a Lute-emitted id, it just never gets one to keep. This
// is the one Lute call site that renders what the user actually edits/clicks (IR + WYSIWYG); the
// host's read-only prerender Lute (src/lute-host.ts) gets the same flag for overlay/live parity.
const SET_LUTE_ANCHOR = '    return lute;'
const SET_LUTE_CALLOUT_ANCHOR = '    lute.SetCallout(options.callout);'
export function patchLuteHook(code) {
  if (
    !code.includes('const lute: Lute = Lute.New();') ||
    !code.includes(SET_LUTE_CALLOUT_ANCHOR) ||
    !code.includes(SET_LUTE_ANCHOR)
  ) {
    throw new Error(
      'patchLuteHook: Lute.New()/SetCallout/return anchor not found in vditor setLute.ts (version drift?)',
    )
  }
  return code
    .replace(
      SET_LUTE_CALLOUT_ANCHOR,
      '    // VMDE owns callout parsing, DOM decoration, serialization, and navigation.\n' +
        '    lute.SetCallout(false);',
    )
    .replace(
      SET_LUTE_ANCHOR,
      `    lute.SetHeadingID(true);\n    (window as any).__vmdePatchLute?.(lute);\n${SET_LUTE_ANCHOR}`,
    )
}

const PREVIEW_SOFT_BREAK_ANCHOR = '        lute.SetHeadingID(true);'
export function patchPreviewSoftBreak(code) {
  if (!code.includes(PREVIEW_SOFT_BREAK_ANCHOR)) {
    throw new Error(
      'patchPreviewSoftBreak: SetHeadingID anchor not found in vditor markdown/previewRender.ts (version drift?)',
    )
  }
  return code.replace(
    PREVIEW_SOFT_BREAK_ANCHOR,
    '        // Task 83 (VMDE patch): preview Lute alone follows the opt-in CommonMark soft-break setting; editor Lutes keep their fidelity-preserving default.\n' +
      '        lute.SetSoftBreak2HardBreak(!(window as any).__vmdeReflowPreview);\n' +
      PREVIEW_SOFT_BREAK_ANCHOR,
  )
}

const PREVIEW_INSTANCE_CLASS_ANCHOR = 'export class Preview {'
const PREVIEW_INSTANCE_MD2HTML_ANCHOR =
  'let html = vditor.lute.Md2HTML(markdownText);'
const PREVIEW_INSTANCE_MARKDOWN_ANCHOR =
  '        const markdownText = vmMaskSvgDataImagesForPreview(vmMarkRawHtmlForPreview(vmMarkRawHeadingsForPreview(vmMaskCommentsForPreview(getMarkdown(vditor)))));'
export function patchPreviewInstanceSoftBreak(code) {
  const callCount = code.split(PREVIEW_INSTANCE_MD2HTML_ANCHOR).length - 1
  if (
    !code.includes(PREVIEW_INSTANCE_CLASS_ANCHOR) ||
    !code.includes(PREVIEW_INSTANCE_MARKDOWN_ANCHOR) ||
    callCount !== 2
  ) {
    throw new Error(
      'patchPreviewInstanceSoftBreak: Preview class or two Md2HTML anchors not found in vditor preview/index.ts (version drift?)',
    )
  }
  const helper =
    '// Task 83 (VMDE patch): Preview.render reuses the editor Lute, so flip the soft-break option only for the synchronous HTML render and restore the editor default immediately.\n' +
    'function vmdePreviewMd2HTML(vditor: IVditor, markdownText: string): string {\n' +
    '    vditor.lute.SetSoftBreak2HardBreak(!(window as any).__vmdeReflowPreview);\n' +
    '    try {\n' +
    '        return vditor.lute.Md2HTML(markdownText);\n' +
    '    } finally {\n' +
    '        vditor.lute.SetSoftBreak2HardBreak(true);\n' +
    '    }\n' +
    '}\n\n'
  return code
    .replace(
      PREVIEW_INSTANCE_CLASS_ANCHOR,
      helper + PREVIEW_INSTANCE_CLASS_ANCHOR,
    )
    .replace(
      PREVIEW_INSTANCE_MARKDOWN_ANCHOR,
      '        // Task 83 (VMDE patch): recover authored hard breaks from the edit DOM before getMarkdown flattens them.\n' +
        '        const vmdeSourceMarkdown = (window as any).__vmdePreviewSnapshot?.() ?? getMarkdown(vditor);\n' +
        '        const vmdeSourceRenderId = (window as any).__vmdeCapturePreviewSource?.(vmdeSourceMarkdown);\n' +
        '        const markdownText = vmMaskSvgDataImagesForPreview(vmMarkRawHtmlForPreview(vmMarkRawHeadingsForPreview(vmMaskCommentsForPreview((window as any).__vmdePreviewMarkdown?.(vditor) ?? vmdeSourceMarkdown))));',
    )
    .split(PREVIEW_INSTANCE_MD2HTML_ANCHOR)
    .join('let html = vmdePreviewMd2HTML(vditor, markdownText);')
}

const PREVIEW_AFTER_RENDER_CALL = 'this.afterRender(vditor, renderStartTime);'
const PREVIEW_AFTER_RENDER_SIGNATURE =
  '    private afterRender(vditor: IVditor, startTime: number) {'
const PREVIEW_EMPTY_RENDER_COMMIT =
  '(window as any).__vmdePreviewRendered?.(vditor, this.previewElement);'

/** Carry the exact Markdown captured before Vditor's debounce into only that render's
 *  completion hook. A newer delayed render supersedes an older one; it cannot reuse the wrong
 *  source snapshot if an async response arrives late. */
export function patchPreviewTaskSourceCapture(code) {
  const afterRenderCalls = code.split(PREVIEW_AFTER_RENDER_CALL).length - 1
  const emptyRenderCommits = code.split(PREVIEW_EMPTY_RENDER_COMMIT).length - 1
  if (
    !code.includes(
      'const vmdeSourceRenderId = (window as any).__vmdeCapturePreviewSource?.(vmdeSourceMarkdown);',
    ) ||
    !code.includes(PREVIEW_AFTER_RENDER_SIGNATURE) ||
    afterRenderCalls !== 3 ||
    emptyRenderCommits !== 1
  ) {
    throw new Error(
      'patchPreviewTaskSourceCapture: preview render source or completion anchors not found (version drift?)',
    )
  }
  return code
    .split(PREVIEW_AFTER_RENDER_CALL)
    .join('this.afterRender(vditor, renderStartTime, vmdeSourceRenderId);')
    .replace(
      PREVIEW_AFTER_RENDER_SIGNATURE,
      '    private afterRender(vditor: IVditor, startTime: number, vmdeSourceRenderId?: number) {',
    )
    .replace(
      PREVIEW_EMPTY_RENDER_COMMIT,
      '(window as any).__vmdePreviewRendered?.(vditor, this.previewElement, vmdeSourceRenderId);',
    )
}

const PREVIEW_DUPLICATE_MARKDOWN_ANCHOR = `        if (getMarkdown(vditor)
            .replace(/^[\\s\\uFEFF\\xA0]+|[\\s\\uFEFF\\xA0]+$/g, "") === "") {
            this.previewElement.innerHTML = "";
            return;
        }

        const renderStartTime = new Date().getTime();
        const markdownText = getMarkdown(vditor);`
export function patchPreviewSingleSnapshot(code) {
  if (!code.includes(PREVIEW_DUPLICATE_MARKDOWN_ANCHOR)) {
    throw new Error(
      'patchPreviewSingleSnapshot: duplicate Markdown acquisition anchor not found in preview/index.ts (version drift?)',
    )
  }
  return code.replace(
    PREVIEW_DUPLICATE_MARKDOWN_ANCHOR,
    `        // Task 530 (VMDE patch): one exact snapshot drives both emptiness and rendering.
        const markdownText = getMarkdown(vditor);
        if (markdownText.replace(/^[\\s\\uFEFF\\xA0]+|[\\s\\uFEFF\\xA0]+$/g, "") === "") {
            this.previewElement.innerHTML = "";
            (window as any).__vmdePreviewRendered?.(vditor, this.previewElement);
            return;
        }

        const renderStartTime = new Date().getTime();`,
  )
}

const PREVIEW_RENDER_SIGNATURE =
  '    public render(vditor: IVditor, value?: string) {'
const PREVIEW_DELAY_ANCHOR = '        }, vditor.options.preview.delay);'
const PREVIEW_AFTER_RENDER_END_ANCHOR = `        mathRender(vditor.preview.previewElement, {
            cdn: vditor.options.cdn,
            math: vditor.options.preview.math,
        });
    }`
export function patchPreviewImmediateAndCommit(code) {
  if (
    !code.includes(PREVIEW_RENDER_SIGNATURE) ||
    !code.includes(PREVIEW_DELAY_ANCHOR) ||
    !code.includes(PREVIEW_AFTER_RENDER_END_ANCHOR)
  ) {
    throw new Error(
      'patchPreviewImmediateAndCommit: render signature/delay/commit anchor not found in preview/index.ts (version drift?)',
    )
  }
  return code
    .replace(
      PREVIEW_RENDER_SIGNATURE,
      '    public render(vditor: IVditor, value?: string, vmdeImmediate = false) {',
    )
    .replace(
      PREVIEW_DELAY_ANCHOR,
      '        }, vmdeImmediate ? 0 : vditor.options.preview.delay);',
    )
    .replace(
      PREVIEW_AFTER_RENDER_END_ANCHOR,
      `        mathRender(vditor.preview.previewElement, {
            cdn: vditor.options.cdn,
            math: vditor.options.preview.math,
        });
        // Task 530: commit reuse only after the synchronous post-render pipeline succeeds.
        (window as any).__vmdePreviewRendered?.(vditor, this.previewElement, vmdeSourceRenderId);
    }`,
    )
}

const PREVIEW_TOOLBAR_RENDER_ANCHOR =
  '                vditor.preview.render(vditor);'
// Vditor re-renders the outline half a second after Preview opens. VMDE's full-Preview renderer
// renders it itself once the content is complete (a streamed document is not complete at that point),
// so the delayed call is redundant there and costs a whole-outline Lute pass (hundreds of ms for a
// heading-heavy document). Split and edit-mode callers of this method are unaffected.
const PREVIEW_TOOLBAR_OUTLINE_ANCHOR = `                setTimeout(() => {
                    vditor.outline.render(vditor);
                }, vditor.options.preview.delay + 10);`
export function patchPreviewToolbarEntry(code) {
  if (
    !code.includes(PREVIEW_TOOLBAR_RENDER_ANCHOR) ||
    !code.includes(PREVIEW_TOOLBAR_OUTLINE_ANCHOR)
  ) {
    throw new Error(
      'patchPreviewToolbarEntry: full Preview toolbar render or outline anchor not found (version drift?)',
    )
  }
  return code
    .replace(
      PREVIEW_TOOLBAR_RENDER_ANCHOR,
      `                // Task 530: explicit full Preview is immediate; a current pane skips render entirely.
                if (!(window as any).__vmdeEnterPreview?.(vditor)) {
                    vditor.preview.render(vditor, undefined, true);
                }`,
    )
    .replace(
      PREVIEW_TOOLBAR_OUTLINE_ANCHOR,
      `                setTimeout(() => {
                    if (!(window as any).__vmdeFullPreviewOwnsOutline?.(vditor)) {
                        vditor.outline.render(vditor);
                    }
                }, vditor.options.preview.delay + 10);`,
    )
}

// Task 643: full Preview is rendered by VMDE (editing/preview-render.ts), not by this method. The
// hook runs after the hidden-pane early return, so a hidden Preview still does nothing, and before the
// explicit-value branch (the hook declines a `value`). `vmdeImmediate` exists only after
// patchPreviewImmediateAndCommit, so apply this one after it. It returns true for full Preview only;
// Split's right pane returns false and keeps this method's own path (and the Task 187 morph).
const PREVIEW_FULL_ROUTE_ANCHOR = `        if (value) {
            this.previewElement.innerHTML = value;`
export function patchPreviewFullRoute(code) {
  if (!code.includes(PREVIEW_FULL_ROUTE_ANCHOR)) {
    throw new Error(
      'patchPreviewFullRoute: explicit-value anchor not found in vditor preview/index.ts (version drift?)',
    )
  }
  return code.replace(
    PREVIEW_FULL_ROUTE_ANCHOR,
    `        if ((window as any).__vmdeRenderFullPreview?.(vditor, value, vmdeImmediate)) {
            return;
        }

${PREVIEW_FULL_ROUTE_ANCHOR}`,
  )
}

// Task 733 / 015-I3, V-S4 (task 015 section 6.2 D-6): after the full-Preview hook, Vditor's
// `Preview.render` asks `window.__vmdeRenderSplitPreview` (editing/split-preview-units.ts), which takes
// the Split pane's render by changed Source units; false keeps Vditor's whole render. Runs after
// `patchPreviewFullRoute`, whose inserted hook is this patch's anchor.
const PREVIEW_SPLIT_UNITS_ANCHOR = `        if ((window as any).__vmdeRenderFullPreview?.(vditor, value, vmdeImmediate)) {
            return;
        }
`
export function patchPreviewSplitUnits(code) {
  if (code.includes('__vmdeRenderSplitPreview')) {
    throw new Error(
      'patchPreviewSplitUnits: vditor preview/index.ts is already patched (applied twice?)',
    )
  }
  assertOneAnchor(
    code,
    PREVIEW_SPLIT_UNITS_ANCHOR,
    'patchPreviewSplitUnits',
    'preview/index.ts (after patchPreviewFullRoute)',
  )
  return code.replace(
    PREVIEW_SPLIT_UNITS_ANCHOR,
    `${PREVIEW_SPLIT_UNITS_ANCHOR}        // Task 733 / 015 (VMDE patch V-S4): the Split pane by changed Source units.
        if ((window as any).__vmdeRenderSplitPreview?.(vditor, value)) {
            return;
        }
`,
  )
}

// Declarative registry of every Vditor *source* (.ts) patch: one entry per file we rewrite at
// bundle time, mapping the file's filter to the transform(s) applied to its contents. Each
// transform is an anchor-asserted `patchXxx` defined above (tests import those directly); the
// assert throws a NAMED error on a Vditor version bump so a drift fails the build loudly. A file
// touched by more than one patch chains them in ONE transform (esbuild runs only the FIRST
// matching onLoad per file). `pin`/`path`-dependent cases (mermaid/echarts version, info dialog)
// close over the relevant value here. CSS is NOT in this list: index.css is no longer bundled —
// the host links the build.mjs-patched media/ copy directly (html-builder.ts), so all index.css
// rewrites live in build.mjs patchVditorIndexCss(), the single copy every surface loads (ADR-0004).
// Exported so the mutation test (test/backend/patch-mutation.test.ts) can iterate every
// entry and assert each transform actually MUTATES its vendored source — the build-time
// coverage assert below only proves a file MATCHED, not that the patch still bites (a
// Vditor bump can shift an anchor so a `.replace()` patch silently no-ops).
export const VDITOR_TS_PATCHES = [
  {
    // Task 536: insertMD/setValue must refresh native and embedded ToCs together; outline.render
    // alone can rewrite heading IDs while leaving embedded data-target-id values stale.
    file: /vditor[/\\]src[/\\]index\.ts$/,
    // Task 733 / 015: then V-S3 (Source setValue split), then the Lute load task (Task 735).
    transform: (code) =>
      patchLuteLoadTask(patchSvSetValueSplit(patchTocFullSurfaceRender(code))),
  },
  {
    // chain the undo/index.ts patches: CJS default-import interop + the split-caret restore
    // (task 445) + the no-usable-marker restore fallback (task 597) + the first-action baseline
    // seed (task 598) + the pending-diagram snapshot reset (task 623) + the first-position selection
    // re-sync (task 617) + the block-scoped restore (task 720) + the unit engine hand-over (task 004, outermost). Distinct anchors, except that Task
    // 720's restore anchor is Task 597's R1 pair, which R1 leaves in place: 720 must run after 597.
    file: /vditor[/\\]src[/\\]ts[/\\]undo[/\\]index\.ts$/,
    transform: (code) =>
      patchUndoUnitEngine(
        patchUndoBlockScopedRestore(
          patchUndoFirstPositionResync(
            patchUndoPendingDiagramReset(
              patchUndoSeedBaseline(
                patchUndoRestoreCaretFallback(
                  patchUndoCaretSplitRestore(patchDmpInterop(code)),
                ),
              ),
            ),
          ),
        ),
      ),
  },
  {
    file: /vditor[/\\]src[/\\]ts[/\\]ir[/\\]index\.ts$/,
    // chain the ir/index.ts patches (link-click gate, Arrow marker reveal, Task 711 cancelled
    // composition, Task 714 Shift-held preview reveal). Distinct anchors, so order is immaterial.
    transform: (code) =>
      patchIrBackspaceRootRead(
        patchIrShiftArrowPreview(
          patchIrCancelledComposition(
            patchIrSelectionMarkerReveal(patchIrLinkClick(code)),
          ),
        ),
      ),
  },
  {
    // Task 714: the inline-math Up/Down fix skips a Shift-held arrow.
    file: /vditor[/\\]src[/\\]ts[/\\]ir[/\\]processKeydown\.ts$/,
    transform: (code) =>
      patchShiftArrowInlineMath(code, 'ir/processKeydown.ts'),
  },
  {
    // Task 714: the hint list leaves Shift+ArrowUp/Down to the text selection.
    file: /vditor[/\\]src[/\\]ts[/\\]hint[/\\]index\.ts$/,
    transform: patchHintShiftArrow,
  },
  {
    // chain the wysiwyg/index.ts patches (link-click gate + clicked-line caret + list marker on
    // space, task 441, + the Task 711 cancelled composition, + the Task 714 Shift-held preview
    // reveal, + the Task 733 / 020 Backspace root read). Distinct anchors, so order is immaterial.
    file: /vditor[/\\]src[/\\]ts[/\\]wysiwyg[/\\]index\.ts$/,
    transform: (code) =>
      patchWysiwygBackspaceRootRead(
        patchWysiwygShiftArrowPreview(
          patchWysiwygCancelledComposition(
            patchWysiwygListMarkerOnSpace(
              patchWysiwygCodeClickCaret(patchWysiwygLinkClick(code)),
            ),
          ),
        ),
      ),
  },
  {
    // chain every fixBrowserBehavior.ts patch (list-toggle null-deref + callout arrow-nav + the two
    // paste ones + the inline-code paste null guard, Task 719, and caret, Task 726, + the
    // list-outdent seam, tasks 428/461/462, + the modified-arrow block-escape guard, Task 580 CP2-14, + the detached IR code block
    // Enter, Task 733 / 012-16 V-3a). patchPasteTransform must be able to run before patchPasteUrlAsLink's anchor
    // is read, but they touch different lines, so composition order here is free.
    file: /vditor[/\\]src[/\\]ts[/\\]util[/\\]fixBrowserBehavior\.ts$/,
    transform: (code) =>
      patchPasteUnitSpin(
        patchModifiedArrowBlockEscape(
          patchFixListOutdent(
            patchPasteTransform(
              patchPasteUrlAsLink(
                patchPasteInlineCodeCaret(
                  patchPasteInlineCodePreview(
                    patchIrCodeEnterDetachedRange(
                      patchCalloutArrowNav(patchListToggle(code)),
                    ),
                  ),
                ),
              ),
            ),
          ),
        ),
      ),
  },
  {
    file: /vditor[/\\]src[/\\]ts[/\\]toolbar[/\\]Outline\.ts$/,
    transform: patchOutlineCurrent,
  },
  {
    file: /vditor[/\\]src[/\\]ts[/\\]toolbar[/\\]MenuItem\.ts$/,
    transform: patchUploadTagName,
  },
  {
    file: /vditor[/\\]src[/\\]ts[/\\]toolbar[/\\]Upload\.ts$/,
    transform: patchUploadHiddenInput,
  },
  {
    // Task 580 CP3-2: the H1-H6 rows show names only.
    file: /vditor[/\\]src[/\\]ts[/\\]toolbar[/\\]Headings\.ts$/,
    transform: patchHeadingsKeyHints,
  },
  {
    // Task 580 CP3-2: the edit-mode rows show names only.
    file: /vditor[/\\]src[/\\]ts[/\\]toolbar[/\\]EditMode\.ts$/,
    // Task 733 / 015: then V-S2 (the model text of a Source switch); 036 core C2: then the flush hook.
    // Task 735: then the sliced switch and its commit notice.
    transform: (code) =>
      patchEditModeSliced(
        patchBeforeEditMode(
          patchEditModeModelText(patchEditModeKeyHints(code)),
        ),
      ),
  },
  {
    // Task 580 CP3-2: the WYSIWYG popover labels and placeholders show names only.
    file: /vditor[/\\]src[/\\]ts[/\\]wysiwyg[/\\]highlightToolbarWYSIWYG\.ts$/,
    transform: patchWysiwygPopoverKeyHints,
  },
  {
    // chain all editorCommonEvent.ts patches: blur-expand (flash fix) + collapsed-caret clipboard
    // guard (task 385) + the synchronous cut delete (task 387) + untrusted-only Ctrl/Cmd+Alt+Digit
    // heading and edit-mode chords (Task 580 CP2-10). ONE entry per file.
    //
    // Task 463 considered ALSO patching the undo/redo toolbar-absence gate here (dropping
    // `!vditor.toolbar.elements.undo/redo` so Vditor binds its own Ctrl/Cmd+Z·Y) to replace
    // `undo-keybind.ts`'s runtime interceptor. Measured (real VS Code, all 3 modes, all 3 chords):
    // it does NOT fully replace it — see undo-keybind.ts's header for the reason. Reverted; no
    // patch here.
    file: /vditor[/\\]src[/\\]ts[/\\]util[/\\]editorCommonEvent\.ts$/,
    transform: (code) =>
      patchModifiedTabInert(
        patchDigitChordsUntrusted(
          patchCutDeleteSync(patchClipboardCollapsed(patchIrBlurExpand(code))),
        ),
      ),
  },
  {
    // Task 580 CP2-10: Vditor's `matchHotKey` chords run only for VMDE's untrusted synthetic events.
    file: /vditor[/\\]src[/\\]ts[/\\]util[/\\]hotKey\.ts$/,
    transform: patchHotKeyTrustedEvents,
  },
  {
    // Task 580 CP2-10: remove the WYSIWYG blockquote Alt+Enter / Ctrl+Alt+Enter exits (V10).
    // Task 714: the inline-math Up/Down fix skips a Shift-held arrow. Distinct anchors.
    file: /vditor[/\\]src[/\\]ts[/\\]wysiwyg[/\\]processKeydown\.ts$/,
    transform: (code) =>
      patchShiftArrowInlineMath(
        patchWysiwygBlockquoteExits(code),
        'wysiwyg/processKeydown.ts',
      ),
  },
  {
    file: /vditor[/\\]src[/\\]ts[/\\]util[/\\]selection\.ts$/,
    transform: patchInsertHtmlDelete,
  },
  {
    file: /vditor[/\\]src[/\\]ts[/\\]sv[/\\]index\.ts$/,
    // Task 733 / 045: then the composition-end rebuild gate.
    transform: (code) => patchSvCompositionEndRebuild(patchSvCopyGuard(code)),
  },
  {
    // Task 733 / 015: V-S1, the Source input spins only the caret block.
    file: /vditor[/\\]src[/\\]ts[/\\]sv[/\\]inputEvent\.ts$/,
    transform: patchSvInputCaretBlock,
  },
  {
    file: /vditor[/\\]src[/\\]ts[/\\]markdown[/\\]mathRender\.ts$/,
    transform: (code) => {
      const resilient = patchMathRender(code)
      return katexPin?.version
        ? patchKatexVersion(resilient, katexPin.version)
        : resilient
    },
  },
  {
    file: /vditor[/\\]src[/\\]ts[/\\]markdown[/\\]setLute\.ts$/,
    transform: patchLuteHook,
  },
  {
    file: /vditor[/\\]src[/\\]ts[/\\]markdown[/\\]previewRender\.ts$/,
    transform: patchPreviewSoftBreak,
  },
  {
    // chain the preview/index.ts patches (copy-tip translation + block-level morph, task 187 +
    // comment masking (task 367), SVG presentation masking (task 47), and Task220's captured render
    // source). ONE entry per file: the registry registers an esbuild onLoad per
    // entry and the FIRST matching handler wins, so a second entry for the same file would silently
    // never run — and then trip the build's own "matched no file" guard.
    file: /vditor[/\\]src[/\\]ts[/\\]preview[/\\]index\.ts$/,
    transform: (code) => {
      const single = patchPreviewSingleSnapshot(code)
      // Task 733 / 015: V-S4 after the full-Preview route.
      return patchPreviewSplitUnits(
        patchPreviewFullRoute(
          patchPreviewImmediateAndCommit(
            patchPreviewTaskSourceCapture(
              patchPreviewInstanceSoftBreak(
                patchPreviewComments(
                  patchPreviewMorph(
                    patchPreviewCopyClipboardData(patchPreviewCopyTip(single)),
                  ),
                ),
              ),
            ),
          ),
        ),
      )
    },
  },
  {
    file: /vditor[/\\]src[/\\]ts[/\\]toolbar[/\\]Preview\.ts$/,
    transform: patchPreviewToolbarEntry,
  },
  {
    file: /vditor[/\\]src[/\\]ts[/\\]markdown[/\\]codeRender\.ts$/,
    transform: (code) =>
      patchCodeRenderCopyButton(
        patchCodeRenderSkipDiagram(patchCodeRenderTextContent(code)),
      ),
  },
  {
    // Task 536: direct mode/undo/toolbar ToC renders commit the revision and drain their own writes,
    // preventing the mutation authority from scheduling a duplicate settle refresh.
    file: /vditor[/\\]src[/\\]ts[/\\]util[/\\]toc\.ts$/,
    transform: patchTocRenderNotification,
  },
  {
    file: /vditor[/\\]src[/\\]ts[/\\]util[/\\]processCode\.ts$/,
    transform: patchProcessCode,
  },
  {
    // chain the ir/process.ts patches: per-input serialize takeover (68 C2), selected-URL link
    // destination (390), blockless inline/list refusal (600), blockless Headings and Link refusal and
    // Code/Table holder (608) and the drainable after-render record (601). ONE entry per file —
    // first wins. The 608 insert patch must follow the 600 patch (its anchor line is shared).
    file: /vditor[/\\]src[/\\]ts[/\\]ir[/\\]process\.ts$/,
    transform: (code) =>
      patchModeAfterRender(
        patchIrBlocklessInsertBlock(
          patchIrBlocklessLink(
            patchIrBlocklessHeading(
              patchIrBlocklessInlineFormat(
                patchIrLinkSelectedUrl(patchIrInputSerialize(code)),
              ),
            ),
          ),
        ),
        'ir',
      ),
  },
  {
    file: /vditor[/\\]src[/\\]ts[/\\]wysiwyg[/\\]toolbarEvent\.ts$/,
    transform: patchWysiwygLinkSelectedUrl,
  },
  {
    // chain ir/input.ts patches: defer diagram render (161) + gate the space fast-path serialize +
    // defer renderToc (171 items 1/2) + strip the preview SVG from the spin input (172) + skip the spin
    // for non-structural fenced-body keystrokes (175) + form the list on the marker's space (441) +
    // keep expanded-marker reconciliation local (532) + trailing block lookups through the hook (733 / 009) + unit spin guard around the block spin (733, outermost).
    // Distinct anchors, so order is immaterial.
    file: /vditor[/\\]src[/\\]ts[/\\]ir[/\\]input\.ts$/,
    transform: (code) =>
      patchIrUnitSpin(
        patchIrTrailingBlockLookups(
          patchIrDefinitionContext(
            patchIrLocalMarkerReconcile(
              patchIrListMarkerOnSpace(
                patchIrFenceSpinSkip(
                  patchIrStripPreviewSpin(
                    patchDeferRenderToc(
                      patchIrSpaceSerialize(patchIrDeferDiagramRender(code)),
                    ),
                  ),
                ),
              ),
            ),
          ),
        ),
      ),
  },
  {
    // Task 536: WYSIWYG input has the same unconditional document-wide ToC refresh as IR input.
    // 013 (shared rules 3.12): + trailing-block lookups (V-W3) + scoped caret-marker sweep and preview
    // loop (V-W4) + the unit spin guard around the block spin (V-W1, outermost).
    file: /vditor[/\\]src[/\\]ts[/\\]wysiwyg[/\\]input\.ts$/,
    transform: (code) =>
      patchWysiwygUnitSpin(
        patchWysiwygScopedInputQueries(
          patchWysiwygTrailingBlockLookups(
            patchDeferRenderToc(code, 'wysiwyg/input.ts'),
          ),
        ),
      ),
  },
  {
    // 171 item 4: skip the discarded full-doc serialize in WYSIWYG + SV (same anchor in both files).
    file: /vditor[/\\]src[/\\]ts[/\\]wysiwyg[/\\]afterRenderEvent\.ts$/,
    // 601: the drainable after-render record, in both files.
    transform: (code) =>
      patchModeAfterRender(
        patchDeferGetMarkdown(code, 'wysiwyg/afterRenderEvent.ts'),
        'wysiwyg',
      ),
  },
  {
    file: /vditor[/\\]src[/\\]ts[/\\]sv[/\\]process\.ts$/,
    // Task 733 / 015 (R-1): then V-S3b, the Source split that also matches a re-serialized `<br>`.
    // Task 733 / 045: then the edit-render signal before the preview.
    transform: (code) =>
      patchSvRenderEditSignal(
        patchSvSplitAnyBreak(
          patchModeAfterRender(
            patchDeferGetMarkdown(code, 'sv/process.ts'),
            'sv',
          ),
        ),
      ),
  },
  {
    file: /vditor[/\\]src[/\\]ts[/\\]toolbar[/\\]Info\.ts$/,
    transform: (code) => patchInfoDialog(code, lutePin),
  },
  {
    // chain: clean parse-error box (suppressErrorRendering + themed catch) THEN the ?v= bump
    file: /vditor[/\\]src[/\\]ts[/\\]markdown[/\\]mermaidRender\.ts$/,
    transform: (code) => {
      const withErr = patchMermaidErrorRender(code)
      const withC4 = patchMermaidC4Colors(withErr)
      return mermaidPin?.version
        ? patchMermaidVersion(withC4, mermaidPin.version)
        : withC4
    },
  },
  {
    file: /vditor[/\\]src[/\\]ts[/\\]markdown[/\\]markmapRender\.ts$/,
    transform: (code) => patchMarkmapStatic(code, markmapPin?.version),
  },
  {
    file: /vditor[/\\]src[/\\]ts[/\\]markdown[/\\]graphvizRender\.ts$/,
    transform: patchGraphvizRender,
  },
  {
    file: /vditor[/\\]src[/\\]ts[/\\]markdown[/\\]highlightRender\.ts$/,
    // chain: skip diagram labels (365) THEN read the language from its own class (371)
    transform: (code) =>
      patchHighlightLanguageClass(patchHighlightSkipDiagrams(code)),
  },
  {
    // chain: wrap the render body in a catch → themed error box (patchFlowchartError) THEN theme the
    // drawSVG call (patchFlowchartTheme finds the verbatim drawSVG line kept inside the new try).
    file: /vditor[/\\]src[/\\]ts[/\\]markdown[/\\]flowchartRender\.ts$/,
    transform: (code) => {
      const themed = patchFlowchartTheme(patchFlowchartError(code))
      return flowchartPin?.version
        ? patchFlowchartVersion(themed, flowchartPin.version)
        : themed
    },
  },
  {
    file: /vditor[/\\]src[/\\]ts[/\\]markdown[/\\]plantumlRender\.ts$/,
    transform: patchPlantumlRender,
  },
  {
    file: /vditor[/\\]src[/\\]ts[/\\]markdown[/\\]abcRender\.ts$/,
    transform: (code) => patchAbcRender(code, abcjsPin?.version),
  },
  {
    file: /vditor[/\\]src[/\\]ts[/\\]markdown[/\\]SMILESRender\.ts$/,
    transform: (code) =>
      patchSmilesVersion(patchSmilesScriptId(code), smilesDrawerPin?.version),
  },
  {
    // 3 echarts loaders share this filter; bump the `?v=` in all, rewrite theme-init in chartRender only,
    // and replace each renderer's raw "render error" dump with the shared themed error box (task 178).
    file: /vditor[/\\]src[/\\]ts[/\\](markdown[/\\](chartRender|mindmapRender)|devtools[/\\]index)\.ts$/,
    transform: (code, path) => {
      let out = echartsPin?.version
        ? patchEchartsVersion(code, echartsPin.version)
        : code
      if (/[/\\](chartRender|mindmapRender)\.ts$/.test(path))
        out = patchEchartsThemeInit(out, path)
      if (/[/\\]chartRender\.ts$/.test(path)) {
        out = patchEchartsDataCode(out) // task 454
        out = patchEchartsErrorBox(out)
      }
      if (/[/\\]mindmapRender\.ts$/.test(path)) {
        out = patchMindmapThemeColors(out)
        out = patchMindmapErrorBox(out)
      }
      return out
    },
  },
  {
    file: /vditor[/\\]src[/\\]ts[/\\]ui[/\\]setContentTheme\.ts$/,
    transform: patchSetContentTheme,
  },
]

// Generic engine: ONE esbuild plugin that applies every registry entry via an onLoad per file.
// esbuild runs the first onLoad whose filter matches a file; each entry targets a DISTINCT file,
// so registration order is irrelevant. Replaces the ~14 near-identical per-patch plugin objects.
const vditorSourcePatches = {
  name: 'vditor-source-patches',
  setup(build) {
    // Rename blind spot (audit 185/1b): onLoad filters match by PATH, so a Vditor file rename
    // makes its filter never fire — the transform (and its anchor assert) simply doesn't run and
    // the bundle ships silently UNPATCHED. Track which entries matched and fail the build if any
    // entry never fired while Vditor source was being bundled. Both sets ACCUMULATE across watch
    // rebuilds (incremental rebuilds only re-fire onLoad for changed files, so resetting per
    // build would false-fail every rebuild).
    const matched = new Set()
    let sawVditorSource = false
    // Observation-only pass — returns undefined so esbuild falls through to the patch onLoads.
    // Lets vditor-free bundles (elk-entry) skip the coverage assert entirely.
    build.onLoad({ filter: /vditor[/\\]src[/\\]/ }, () => {
      sawVditorSource = true
      return undefined
    })
    for (const entry of VDITOR_TS_PATCHES) {
      build.onLoad({ filter: entry.file }, async (args) => {
        matched.add(entry)
        const code = await readFile(args.path, 'utf8')
        return { loader: 'ts', contents: entry.transform(code, args.path) }
      })
    }
    build.onEnd((result) => {
      // A build that already failed may legitimately not have loaded every file — don't pile on.
      if (result.errors.length > 0 || !sawVditorSource) return
      const missing = VDITOR_TS_PATCHES.filter((e) => !matched.has(e))
      if (missing.length === 0) return
      return {
        errors: missing.map((e) => ({
          text: `vditor-source-patches: registry entry ${String(e.file)} matched no file (Vditor file renamed/removed?) — its patch was NOT applied`,
        })),
      }
    })
  },
}

// Task 694: a git worktree links media-src/node_modules to the main checkout's. The generated Vditor
// shims (patchPlantumlRender and the other `../../../../../src/…` imports) are relative to
// node_modules/vditor/src/…; esbuild resolves symbolic links by default, so through the link they
// reached the MAIN checkout's media-src/src and the bundle held a second copy of every shim-imported
// module (two PlantUML engine registries and render queues, a mixed-revision build). Keeping the
// link path makes those imports resolve inside this repository. Shared by build.mjs and the e2e harness.
//
// Guard counterpart: `findInputsOutsideRepo` lets build.mjs fail the build if any bundled input still
// resolves outside the repository. Metafile input keys are relative to the build's working directory.
export function findInputsOutsideRepo(metafile, repoRoot, cwd) {
  const root = path.resolve(repoRoot)
  return Object.keys(metafile.inputs).filter((input) => {
    const rel = path.relative(root, path.resolve(cwd, input))
    return (
      rel === '..' || rel.startsWith(`..${path.sep}`) || path.isAbsolute(rel)
    )
  })
}

export const vditorSourceConfig = {
  preserveSymlinks: true,
  define: {
    VDITOR_VERSION: JSON.stringify(vditorVersion),
    // Surfaced in the VMDE About dialog (toolbar.ts). Empty strings if unpinned.
    __VMDE_VDITOR_VERSION__: JSON.stringify(vditorVersion),
    __VMDE_LUTE_COMMIT__: JSON.stringify(lutePin?.commit || ''),
    __VMDE_LUTE_COMMITTED_AT__: JSON.stringify(lutePin?.committedAt || ''),
  },
  tsconfigRaw: { compilerOptions: { useDefineForClassFields: false } },
  loader: { '.less': 'empty' },
  // main.css @font-face points at media/fonts/* via `url(../fonts/…)` — correct RELATIVE TO
  // THE OUTPUT (media/dist/main.css) but unresolvable from the source dir at bundle time. Mark
  // font files external so esbuild leaves the url untouched. Shared by the prod build (build.mjs) AND
  // the e2e harness server (e2e/serve.mjs), both of which bundle main.css.
  external: ['*.woff2', '*.ttf'],
  // stubUnusedVditorButtons uses onResolve (not onLoad) so it stays standalone; every onLoad
  // source patch is applied by the single registry-driven engine.
  plugins: [stubUnusedVditorButtons, vditorSourcePatches],
}

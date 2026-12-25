import { afterEach, describe, it, expect, vi } from 'vitest'
import { execFileSync } from 'node:child_process'
import { existsSync, readFileSync } from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { transformSync } from 'esbuild'
import {
  patchDmpInterop,
  patchIrLinkClick,
  patchIrSelectionMarkerReveal,
  patchIrLinkSelectedUrl,
  patchIrBlocklessInlineFormat,
  patchIrBlocklessHeading,
  patchIrBlocklessLink,
  patchIrBlocklessInsertBlock,
  patchPasteTransform,
  patchPasteUrlAsLink,
  patchWysiwygLinkSelectedUrl,
  patchWysiwygLinkClick,
  patchWysiwygCodeClickCaret,
  patchListToggle,
  patchPasteInlineCodeCaret,
  patchPasteInlineCodePreview,
  patchFixListOutdent,
  patchOutlineCurrent,
  patchMathRender,
  patchKatexVersion,
  patchProcessCode,
  patchIrInputSerialize,
  patchIrLocalMarkerReconcile,
  patchIrDeferDiagramRender,
  patchIrSpaceSerialize,
  patchDeferRenderToc,
  patchTocRenderNotification,
  patchTocFullSurfaceRender,
  patchIrStripPreviewSpin,
  patchIrFenceSpinSkip,
  patchIrUnitSpin,
  patchPasteUnitSpin,
  patchIrListMarkerOnSpace,
  patchWysiwygListMarkerOnSpace,
  patchDeferGetMarkdown,
  patchInfoDialog,
  patchPreviewCopyClipboardData,
  patchPreviewCopyTip,
  patchPreviewMorph,
  patchCodeRenderSkipDiagram,
  patchCodeRenderCopyButton,
  patchIrBlurExpand,
  patchSetContentTheme,
  patchCalloutArrowNav,
  patchMarkmapStatic,
  patchGraphvizRender,
  patchHighlightSkipDiagrams,
  patchHighlightLanguageClass,
  patchPreviewComments,
  patchFlowchartTheme,
  patchFlowchartVersion,
  patchPlantumlRender,
  patchAbcRender,
  patchMindmapThemeColors,
  patchEchartsThemeInit,
  patchEchartsDataCode,
  patchMermaidVersion,
  patchMermaidC4Colors,
  patchEchartsVersion,
  patchSmilesScriptId,
  patchSmilesVersion,
  patchMermaidErrorRender,
  patchFlowchartError,
  patchEchartsErrorBox,
  patchMindmapErrorBox,
  patchInsertHtmlDelete,
  patchClipboardCollapsed,
  patchCutDeleteSync,
  patchUndoCaretSplitRestore,
  patchUndoRestoreCaretFallback,
  patchUndoSeedBaseline,
  patchUndoPendingDiagramReset,
  patchUndoFirstPositionResync,
  patchUndoBlockScopedRestore,
  patchUndoUnitEngine,
  patchAfterRenderRecord,
  AFTER_RENDER_RECORD_ANCHORS,
  patchPreviewInstanceSoftBreak,
  patchPreviewFullRoute,
  patchPreviewImmediateAndCommit,
  patchPreviewSingleSnapshot,
  patchPreviewToolbarEntry,
  patchPreviewSoftBreak,
  patchLuteHook,
  patchHotKeyTrustedEvents,
  patchDigitChordsUntrusted,
  patchModifiedTabInert,
  patchWysiwygBlockquoteExits,
  patchModifiedArrowBlockEscape,
  patchShiftArrowInlineMath,
  patchIrShiftArrowPreview,
  patchWysiwygShiftArrowPreview,
  patchHintShiftArrow,
  patchHeadingsKeyHints,
  patchEditModeKeyHints,
  patchWysiwygPopoverKeyHints,
  stubUnusedVditorButtons,
  patchIrCancelledComposition,
  patchWysiwygCancelledComposition,
  VDITOR_TS_PATCHES,
} from '../../media-src/esbuild-shared.mjs'
import { restoreSnapshotBlocks } from '../../media-src/src/editing/undo-block-restore'
import * as sourcePatches from '../../media-src/esbuild-shared.mjs'

const read = (rel: string) =>
  readFileSync(fileURLToPath(new URL(rel, import.meta.url)), 'utf8')

const irSource = read('../../media-src/node_modules/vditor/src/ts/ir/index.ts')
const vditorIndexSource = read(
  '../../media-src/node_modules/vditor/src/index.ts',
)
const undoSource = read(
  '../../media-src/node_modules/vditor/src/ts/undo/index.ts',
)
const fixBrowserSource = read(
  '../../media-src/node_modules/vditor/src/ts/util/fixBrowserBehavior.ts',
)
const mathSource = read(
  '../../media-src/node_modules/vditor/src/ts/markdown/mathRender.ts',
)
const wysiwygSource = read(
  '../../media-src/node_modules/vditor/src/ts/wysiwyg/index.ts',
)
const wysiwygInputSource = read(
  '../../media-src/node_modules/vditor/src/ts/wysiwyg/input.ts',
)
const tocSource = read('../../media-src/node_modules/vditor/src/ts/util/toc.ts')
const processCodeSource = read(
  '../../media-src/node_modules/vditor/src/ts/util/processCode.ts',
)
const outlineSource = read(
  '../../media-src/node_modules/vditor/src/ts/toolbar/Outline.ts',
)
const irProcessSource = read(
  '../../media-src/node_modules/vditor/src/ts/ir/process.ts',
)
const irInputSource = read(
  '../../media-src/node_modules/vditor/src/ts/ir/input.ts',
)
const afterRenderEventSource = read(
  '../../media-src/node_modules/vditor/src/ts/wysiwyg/afterRenderEvent.ts',
)
const svProcessSource = read(
  '../../media-src/node_modules/vditor/src/ts/sv/process.ts',
)
const infoSource = read(
  '../../media-src/node_modules/vditor/src/ts/toolbar/Info.ts',
)
const mermaidRenderSource = read(
  '../../media-src/node_modules/vditor/src/ts/markdown/mermaidRender.ts',
)

describe('patchIrSelectionMarkerReveal (task 286)', () => {
  it('removes only the Arrow-key marker expansion from Vditor IR keyup', () => {
    const patched = patchIrSelectionMarkerReveal(irSource)
    const arrowStart = patched.indexOf(
      '} else if (event.key.indexOf("Arrow") > -1) {',
    )
    const unidentifiedStart = patched.indexOf(
      '} else if (event.keyCode === 229',
      arrowStart,
    )
    const arrowBlock = patched.slice(arrowStart, unidentifiedStart)
    expect(arrowBlock).toContain('selectionchange owns marker reveal + dwell')
    expect(arrowBlock).not.toContain('expandMarker(range, vditor)')
    expect(patched.slice(unidentifiedStart)).toContain(
      'expandMarker(range, vditor);',
    )
  })

  it('fails loudly if Vditor moves the Arrow-key anchor', () => {
    expect(() => patchIrSelectionMarkerReveal('// unrelated source')).toThrow(
      /patchIrSelectionMarkerReveal/,
    )
  })
})

describe('IR input marker reconciliation (task 532)', () => {
  it('leaves recurring expanded-node reconciliation to the local selection controller', () => {
    const entry = VDITOR_TS_PATCHES.find(({ file }) =>
      file.test('/vditor/src/ts/ir/input.ts'),
    )
    expect(entry).toBeDefined()

    const patched = entry!.transform(irInputSource)

    expect(patched).toContain(
      'Task 532 (VMDE patch): editor-caret owns local marker reconciliation.',
    )
    expect(patched).not.toContain(
      'vditor.ir.element.querySelectorAll(".vditor-ir__node--expand")',
    )
  })

  it('fails loudly when the global marker-collapse anchor disappears or duplicates', () => {
    expect(() => patchIrLocalMarkerReconcile('// unrelated source')).toThrow(
      /found 0/,
    )
    const start = irInputSource.indexOf(
      '    vditor.ir.element.querySelectorAll(".vditor-ir__node--expand")',
    )
    const end = irInputSource.indexOf('\n\n    if (!blockElement)', start)
    const anchor = irInputSource.slice(start, end)
    expect(start).toBeGreaterThanOrEqual(0)
    expect(end).toBeGreaterThan(start)
    expect(() =>
      patchIrLocalMarkerReconcile(
        irInputSource.replace(anchor, `${anchor}\n${anchor}`),
      ),
    ).toThrow(/found 2/)
  })
})

describe('Vditor unused-feature resolver stubs', () => {
  it('routes optional image captions and duplicate native WaveDrom to the shared stub', () => {
    const handlers: Array<{
      filter: RegExp
      callback: (args: { path: string; importer: string }) => unknown
    }> = []
    stubUnusedVditorButtons.setup({
      onResolve(
        options: { filter: RegExp },
        callback: (args: { path: string; importer: string }) => unknown,
      ) {
        handlers.push({ filter: options.filter, callback })
      },
    })
    const resolve = (importPath: string, importer: string) =>
      handlers
        .filter(({ filter }) => filter.test(importPath))
        .map(({ callback }) => callback({ path: importPath, importer }))
        .find(Boolean)

    expect(
      resolve(
        './imageCaptionRender',
        '/repo/node_modules/vditor/src/ts/markdown/getHTML.ts',
      ),
    ).toMatchObject({
      path: expect.stringContaining('vditor-toolbar-stubs.ts'),
    })
    expect(
      resolve(
        './wavedromRender',
        '/repo/node_modules/vditor/src/ts/markdown/previewRender.ts',
      ),
    ).toMatchObject({
      path: expect.stringContaining('vditor-toolbar-stubs.ts'),
    })
    expect(
      resolve('./wavedromRender', '/repo/media-src/src/own-renderer.ts'),
    ).toBeUndefined()
  })
})
// Reading this path also guards against a file rename: if Vditor moves
// preview/index.ts, this readFileSync throws at load and the suite fails loudly —
// the esbuild onLoad filter would otherwise silently skip the patch (no build error).
const previewSource = read(
  '../../media-src/node_modules/vditor/src/ts/preview/index.ts',
)
const previewRenderSource = read(
  '../../media-src/node_modules/vditor/src/ts/markdown/previewRender.ts',
)
const previewToolbarSource = read(
  '../../media-src/node_modules/vditor/src/ts/toolbar/Preview.ts',
)
const editorCommonEventSource = read(
  '../../media-src/node_modules/vditor/src/ts/util/editorCommonEvent.ts',
)
const setContentThemeSource = read(
  '../../media-src/node_modules/vditor/src/ts/ui/setContentTheme.ts',
)
const chartSource = read(
  '../../media-src/node_modules/vditor/src/ts/markdown/chartRender.ts',
)
const markmapSource = read(
  '../../media-src/node_modules/vditor/src/ts/markdown/markmapRender.ts',
)
const graphvizSource = read(
  '../../media-src/node_modules/vditor/src/ts/markdown/graphvizRender.ts',
)
const flowchartSource = read(
  '../../media-src/node_modules/vditor/src/ts/markdown/flowchartRender.ts',
)
const mindmapSource = read(
  '../../media-src/node_modules/vditor/src/ts/markdown/mindmapRender.ts',
)
const plantumlSource = read(
  '../../media-src/node_modules/vditor/src/ts/markdown/plantumlRender.ts',
)
const abcSource = read(
  '../../media-src/node_modules/vditor/src/ts/markdown/abcRender.ts',
)
const selectionSource = read(
  '../../media-src/node_modules/vditor/src/ts/util/selection.ts',
)
const setLuteSource = read(
  '../../media-src/node_modules/vditor/src/ts/markdown/setLute.ts',
)

// The unguarded link-open condition Vditor ships — plain click follows the link.
const UNGATED =
  'if (aElement && (!aElement.classList.contains("vditor-ir__node--expand"))) {'

describe('patchLuteHook (repository-owned callouts)', () => {
  it('disables Vditor native callouts before exposing the Lute instance', () => {
    const patched = patchLuteHook(setLuteSource)
    expect(setLuteSource).toContain('lute.SetCallout(options.callout);')
    expect(patched).toContain('lute.SetCallout(false);')
    expect(patched).not.toContain('lute.SetCallout(options.callout);')
    expect(patched).toContain('(window as any).__vmdePatchLute?.(lute);')
  })

  it('throws when the native-callout anchor drifts', () => {
    expect(() =>
      patchLuteHook(
        setLuteSource.replace('lute.SetCallout(options.callout);', ''),
      ),
    ).toThrow(/patchLuteHook/)
  })
})

describe('patchPreviewSoftBreak (task 83)', () => {
  it('leaves the shipped preview Lute on its default hard-break behavior before patching', () => {
    expect(previewRenderSource).toContain('lute.SetHeadingID(true);')
    expect(previewRenderSource).not.toContain('SetSoftBreak2HardBreak')
  })

  it('makes only preview md2html read the runtime reflow flag', () => {
    const patched = patchPreviewSoftBreak(previewRenderSource)
    expect(patched).toContain(
      'lute.SetSoftBreak2HardBreak(!(window as any).__vmdeReflowPreview);',
    )
    expect(patched).toContain('lute.SetHeadingID(true);')
  })

  it('throws when the preview anchor drifts', () => {
    expect(() => patchPreviewSoftBreak('// unrelated source')).toThrow(
      /patchPreviewSoftBreak/,
    )
  })
})

describe('patchPreviewInstanceSoftBreak (task 83)', () => {
  it('wraps both full/split Preview Md2HTML calls and restores the editor Lute default', () => {
    const patched = patchPreviewInstanceSoftBreak(
      patchPreviewComments(previewSource),
    )
    expect(patched).toContain('function vmdePreviewMd2HTML')
    expect(
      patched.match(/vmdePreviewMd2HTML\(vditor, markdownText\)/g),
    ).toHaveLength(2)
    expect(patched).toContain(
      'const vmdeSourceMarkdown = (window as any).__vmdePreviewSnapshot?.() ?? getMarkdown(vditor);',
    )
    expect(patched).toContain(
      'const vmdeSourceRenderId = (window as any).__vmdeCapturePreviewSource?.(vmdeSourceMarkdown);',
    )
    expect(patched).toContain(
      '(window as any).__vmdePreviewMarkdown?.(vditor) ?? vmdeSourceMarkdown',
    )
    expect(patched).toContain('SetSoftBreak2HardBreak(true);')
  })

  it('throws when either Preview Md2HTML anchor drifts', () => {
    expect(() => patchPreviewInstanceSoftBreak('// unrelated source')).toThrow(
      /patchPreviewInstanceSoftBreak/,
    )
  })
})

describe('Task 530 Preview performance patches', () => {
  it('acquires one Markdown snapshot and uses it for the empty check and both Md2HTML branches', () => {
    const patched = patchPreviewInstanceSoftBreak(
      patchPreviewComments(patchPreviewSingleSnapshot(previewSource)),
    )
    expect(patched.match(/getMarkdown\(vditor\)/g)).toHaveLength(1)
    expect(patched).toContain('if (markdownText.replace(')
    expect(patched).toContain('(window as any).__vmdePreviewSnapshot?.()')
    expect(
      patched.match(/vmdePreviewMd2HTML\(vditor, markdownText\)/g),
    ).toHaveLength(2)
  })

  it('makes only explicit entry immediate and commits only after afterRender', () => {
    const previewPatch = VDITOR_TS_PATCHES.find(({ file }) =>
      file.test('vditor/src/ts/preview/index.ts'),
    )
    expect(previewPatch).toBeDefined()
    const patched = previewPatch!.transform(previewSource)
    expect(patched).toContain('vmdeImmediate = false')
    expect(patched).toContain(
      'vmdeImmediate ? 0 : vditor.options.preview.delay',
    )
    expect(patched).toContain(
      '__vmdePreviewRendered?.(vditor, this.previewElement, vmdeSourceRenderId)',
    )
  })

  it('routes the full Preview toolbar through reuse or immediate render', () => {
    const patched = patchPreviewToolbarEntry(previewToolbarSource)
    expect(patched).toContain('__vmdeEnterPreview?.(vditor)')
    expect(patched).toContain('preview.render(vditor, undefined, true)')
    // Task 643: the renderer owns the outline while full Preview is up, so Vditor's delayed one is skipped.
    expect(patched).toContain('__vmdeFullPreviewOwnsOutline?.(vditor)')
    expect(patched).toContain('vditor.outline.render(vditor);')
  })

  it('captures the exact source snapshot and carries its token through delayed Preview render completion', () => {
    const previewPatch = VDITOR_TS_PATCHES.find(({ file }) =>
      file.test('vditor/src/ts/preview/index.ts'),
    )
    expect(previewPatch).toBeDefined()
    const patched = previewPatch!.transform(previewSource)

    expect(patched).toContain(
      'const vmdeSourceMarkdown = (window as any).__vmdePreviewSnapshot?.() ?? getMarkdown(vditor);',
    )
    expect(patched).toContain(
      'const vmdeSourceRenderId = (window as any).__vmdeCapturePreviewSource?.(vmdeSourceMarkdown);',
    )
    expect(patched).toContain(
      '(window as any).__vmdePreviewMarkdown?.(vditor) ?? vmdeSourceMarkdown',
    )
    expect(
      patched.match(
        /this\.afterRender\(vditor, renderStartTime, vmdeSourceRenderId\);/g,
      ),
    ).toHaveLength(3)
    expect(
      patched.match(
        /__vmdePreviewRendered\?\.\(vditor, this\.previewElement, vmdeSourceRenderId\)/g,
      ),
    ).toHaveLength(2)
  })

  it('fails loudly when any performance anchor drifts', () => {
    expect(() => patchPreviewSingleSnapshot('// drift')).toThrow(
      /patchPreviewSingleSnapshot/,
    )
    expect(() => patchPreviewImmediateAndCommit('// drift')).toThrow(
      /patchPreviewImmediateAndCommit/,
    )
    expect(() => patchPreviewToolbarEntry('// drift')).toThrow(
      /patchPreviewToolbarEntry/,
    )
  })
})

describe('Task 643 full Preview route patch', () => {
  const previewPatch = () =>
    VDITOR_TS_PATCHES.find(({ file }) =>
      file.test('vditor/src/ts/preview/index.ts'),
    )

  it('asks the full-Preview hook first, after the hidden-pane early return and before the explicit-value branch', () => {
    const patched = patchPreviewFullRoute(
      patchPreviewImmediateAndCommit(patchPreviewSingleSnapshot(previewSource)),
    )
    const hook =
      '(window as any).__vmdeRenderFullPreview?.(vditor, value, vmdeImmediate)'
    expect(patched.match(/__vmdeRenderFullPreview/g)).toHaveLength(1)
    expect(patched).toContain(hook)
    const hidden = patched.indexOf('this.element.style.display === "none"')
    const explicit = patched.indexOf('if (value) {')
    expect(hidden).toBeGreaterThan(-1)
    expect(patched.indexOf(hook)).toBeGreaterThan(hidden)
    expect(patched.indexOf(hook)).toBeLessThan(explicit)
  })

  it('is part of the registered Preview transform chain', () => {
    expect(previewPatch()!.transform(previewSource)).toContain(
      '__vmdeRenderFullPreview?.(vditor, value, vmdeImmediate)',
    )
  })

  it('fails loudly when the anchor drifts', () => {
    expect(() => patchPreviewFullRoute('// drift')).toThrow(
      /patchPreviewFullRoute/,
    )
  })
})

describe('patchIrLinkClick (task 62)', () => {
  // Confirms the behaviour exists in the code we actually ship today: a plain
  // (no-modifier) click on an IR link enters the open branch.
  it('the shipped Vditor IR source opens links on a plain click (pre-patch)', () => {
    expect(irSource).toContain(UNGATED)
    expect(irSource).toContain(
      'window.open(aElement.querySelector(":scope > .vditor-ir__marker--link").textContent);',
    )
  })

  it('gates the open branch behind the runtime link-open policy', () => {
    const patched = patchIrLinkClick(irSource)
    expect(patched).not.toContain(UNGATED)
    expect(patched).toContain('window.__vmdeShouldOpenLink(event)')
    // The marker still feeds link.click/window.open inside the now-gated block.
    expect(patched).toContain(
      'window.open(aElement.querySelector(":scope > .vditor-ir__marker--link").textContent);',
    )
  })

  it('throws (fails the build loudly) if the anchor is gone — version-bump guard', () => {
    expect(() => patchIrLinkClick('// unrelated source')).toThrow(
      /fixIrLinkClick/,
    )
  })

  it('is idempotent-safe: re-running on patched output does not double-gate', () => {
    const once = patchIrLinkClick(irSource)
    // The original anchor is gone after patching, so a second run must throw
    // rather than silently patch again.
    expect(() => patchIrLinkClick(once)).toThrow(/fixIrLinkClick/)
  })
})

describe('patchWysiwygLinkClick (task 62)', () => {
  const WYSIWYG_UNGATED =
    'const a = hasClosestByMatchTag(event.target, "A");\n            if (a) {'

  it('the shipped Vditor WYSIWYG source opens links on a plain click (pre-patch)', () => {
    expect(wysiwygSource).toContain(WYSIWYG_UNGATED)
  })

  it('gates the WYSIWYG open branch behind the runtime link-open policy', () => {
    const patched = patchWysiwygLinkClick(wysiwygSource)
    expect(patched).not.toContain(WYSIWYG_UNGATED)
    expect(patched).toContain(
      'if (a && (window.__vmdeShouldOpenLink ? window.__vmdeShouldOpenLink(event) : true)) {',
    )
  })

  it('throws (fails the build loudly) if the anchor is gone — version-bump guard', () => {
    expect(() => patchWysiwygLinkClick('// unrelated source')).toThrow(
      /fixWysiwygLinkClick/,
    )
  })
})

describe('patchWysiwygCodeClickCaret (click lands caret at the clicked line)', () => {
  const CLICK_ANCHOR =
    'if (previewElement) {\n                showCode(previewElement, vditor);\n            }'

  it('the shipped Vditor WYSIWYG source collapses the caret to the block start (pre-patch)', () => {
    expect(wysiwygSource).toContain(CLICK_ANCHOR)
  })

  it('injects a caretRangeFromPoint reposition after showCode in the click handler', () => {
    const patched = patchWysiwygCodeClickCaret(wysiwygSource)
    expect(patched).toContain('caretRangeFromPoint')
    expect(patched).toContain('data-type") === "code-block"')
    // still calls showCode (we reposition AFTER it, falling back to its start)
    expect(patched).toContain('showCode(previewElement, vditor);')
  })

  it('throws (fails the build loudly) if the anchor is gone — version-bump guard', () => {
    expect(() => patchWysiwygCodeClickCaret('// unrelated source')).toThrow(
      /fixWysiwygCodeClickCaret/,
    )
  })
})

describe('patchCalloutArrowNav (callout dual-node arrow navigation)', () => {
  it('the shipped Vditor source checks last-line against raw textContent and splices only TABLE/data-type (pre-patch)', () => {
    expect(fixBrowserSource).toContain(
      'element.textContent.trimRight().substr(position.start).indexOf("\\n") === -1',
    )
    expect(fixBrowserSource).toContain(
      '(nextElement && (nextElement.tagName === "TABLE" || nextElement.getAttribute("data-type")))',
    )
    expect(fixBrowserSource).toContain(
      '(previousElement && (previousElement.tagName === "TABLE" || previousElement.getAttribute("data-type")))',
    )
  })

  it('compares the EDITABLE text (callout preview stripped) and splices for data-callout neighbours', () => {
    const patched = patchCalloutArrowNav(fixBrowserSource)
    // last-line / at-end checks use the preview-stripped text
    expect(patched).toContain(
      'vmdeEditableText(element).trimRight().substr(position.start).indexOf("\\n") === -1',
    )
    expect(patched).toContain(
      'position.start >= vmdeEditableText(element).trimRight().length',
    )
    // the helper is injected before insertAfterBlock
    expect(patched).toContain('const vmdeEditableText = ')
    // both splice sets gain data-callout; TABLE/data-type behaviour preserved
    expect(patched).toContain(
      'nextElement.getAttribute("data-type") || nextElement.hasAttribute("data-callout")',
    )
    expect(patched).toContain(
      'previousElement.getAttribute("data-type") || previousElement.hasAttribute("data-callout")',
    )
    // …and a contenteditable=false neighbour (our #fix-table-ir-wrapper panel) is a splice
    // boundary too — Vditor inserts a paragraph instead of dropping the caret into the panel
    // (which is pinned at top:0 → the end-of-file "jump to top").
    expect(patched).toContain(
      'nextElement.getAttribute("contenteditable") === "false"',
    )
    expect(patched).toContain(
      'previousElement.getAttribute("contenteditable") === "false"',
    )
  })

  it('throws (fails the build loudly) if any anchor is gone — version-bump guard', () => {
    expect(() => patchCalloutArrowNav('// unrelated source')).toThrow(
      /fixCalloutArrowNav/,
    )
  })
})

describe('patchListToggle (task 56 — null-deref crash fix)', () => {
  // Confirms the crashing call ships today: in listToggle's uncheck branch the
  // guard checks only the clicked <li> for an <input>, then iterates ALL sibling
  // <li>; a sibling without a checkbox throws on `.remove()` of null.
  it('the shipped Vditor source removes an <input> without optional chaining (pre-patch)', () => {
    expect(fixBrowserSource).toContain('item.querySelector("input").remove()')
  })

  it('adds optional chaining so a checkbox-less sibling no longer crashes the toggle', () => {
    const patched = patchListToggle(fixBrowserSource)
    expect(patched).not.toContain('item.querySelector("input").remove()')
    expect(patched).toContain('item.querySelector("input")?.remove()')
  })

  it('throws (fails the build loudly) if the anchor is gone — version-bump guard', () => {
    expect(() => patchListToggle('// unrelated source')).toThrow(
      /fixListToggle/,
    )
  })
})

describe('patchPasteInlineCodeCaret (Task 726 — delimiter and caret after an inline-code paste)', () => {
  it('asks the hook first and keeps the Vditor call as the fallback', () => {
    const patched = patchPasteInlineCodeCaret(fixBrowserSource)
    const hook = patched.indexOf('__vmdeFinishInlineCodePaste?.(codeElement')
    expect(hook).toBeGreaterThan(-1)
    expect(patched.slice(hook)).toMatch(
      /setSelectionByPosition\(position\.start \+ textPlain\.length[^;]*codeElement\.parentElement\);\n\s*\}/,
    )
  })

  it('fails the build when the anchor drifts', () => {
    expect(() => patchPasteInlineCodeCaret('// drift')).toThrow(
      /patchPasteInlineCodeCaret: expected 1 anchor/,
    )
  })
})

describe('patchPasteInlineCodePreview (Task 719 — null-safe inline-code paste)', () => {
  const UNSAFE = 'codeElement.parentElement?.nextElementSibling.classList'
  const SAFE = 'codeElement.parentElement?.nextElementSibling?.classList'

  // Inline code has no next sibling, so the unguarded `.classList` throws a TypeError that skips
  // the rest of paste() (wbr re-spin, execAfterRender, scrollCenter).
  it('the shipped Vditor source reads classList of a possibly-null next sibling (pre-patch)', () => {
    expect(fixBrowserSource.split(UNSAFE)).toHaveLength(2)
  })

  it('rewrites the single anchor to the null-safe form', () => {
    const patched = patchPasteInlineCodePreview(fixBrowserSource)
    expect(patched).not.toContain(UNSAFE)
    expect(patched.split(SAFE)).toHaveLength(2)
  })

  it('fails the build when the anchor drifts, repeats or was already patched', () => {
    expect(() => patchPasteInlineCodePreview('// drift')).toThrow(
      /patchPasteInlineCodePreview: expected 1 anchor in vditor util\/fixBrowserBehavior\.ts, found 0 \(version drift\?\)/,
    )
    expect(() =>
      patchPasteInlineCodePreview(fixBrowserSource + fixBrowserSource),
    ).toThrow(/found 2/)
    expect(() =>
      patchPasteInlineCodePreview(
        patchPasteInlineCodePreview(fixBrowserSource),
      ),
    ).toThrow(/found 0/)
  })

  it('is chained into the fixBrowserBehavior.ts registry entry, so the bundled source is null-safe', () => {
    const entry = VDITOR_TS_PATCHES.find(({ file }) =>
      file.test('/vditor/src/ts/util/fixBrowserBehavior.ts'),
    )
    const chained = entry!.transform(fixBrowserSource)
    expect(chained).toContain(SAFE)
    expect(chained).not.toContain(UNSAFE)
  })
})

describe('patchFixListOutdent (tasks 428/461/462 — list-outdent seam)', () => {
  // Confirms the shipped Vditor source's first-item Backspace branch is gated ONLY on
  // `!previousElementSibling`, not on top-level-ness — the anchor this patch narrows. Measured
  // (media-src/e2e/list.spec.ts): unpatched, this branch corrupts a nested first item's tight list.
  it('the shipped Vditor source gates the first-item branch on !previousElementSibling alone (pre-patch)', () => {
    expect(fixBrowserSource).toContain(
      '!liElement.previousElementSibling && range.toString() === "" &&',
    )
  })

  it('gates the first-item branch to top-level-only and inserts the outdent-seam branch before Tab', () => {
    const patched = patchFixListOutdent(fixBrowserSource)
    expect(patched).toContain(
      '!liElement.previousElementSibling && !hasClosestByMatchTag(liElement.parentElement, "LI") && range.toString() === "" &&',
    )
    expect(patched).toContain('__vmdeListBackspaceOutdent')
    // The seam branch preventDefaults + returns true, same shape as every other fixList branch.
    expect(patched).toMatch(
      /__vmdeListBackspaceOutdent\?\.\(vditor, liElement, range, vditor\[vditor\.currentMode\]\.element\)\) \{\s*event\.preventDefault\(\);\s*return true;/,
    )
    // Inserted BEFORE fixList's own Tab branch, not after — order doesn't change fixList's other
    // branches. (`event.key === "Tab"` alone is not unique in this file — fixTab/fixList's Enter
    // guard also mention it — so match the exact Tab-branch line, confirmed unique.)
    expect(patched.indexOf('__vmdeListBackspaceOutdent')).toBeLessThan(
      patched.indexOf(
        'if (!isCtrl(event) && !event.altKey && event.key === "Tab") {',
      ),
    )
  })

  it('exits an empty final top-level list item to a paragraph on Enter', () => {
    const patched = patchFixListOutdent(fixBrowserSource)
    expect(patched).toContain('vditor.currentMode === "ir" && !isCtrl(event)')
    expect(patched).toContain(
      'liElement.parentElement.parentElement.tagName !== "LI"',
    )
    expect(patched).toContain(
      'const paragraphElement = exitEmptyListItem(liElement);',
    )
    expect(patched).toContain(
      'paragraphElement.insertAdjacentText("afterbegin", Constants.ZWSP);',
    )
  })

  it('throws (fails the build loudly) if either anchor is gone — version-bump guard', () => {
    expect(() => patchFixListOutdent('// unrelated source')).toThrow(
      /patchFixListOutdent/,
    )
  })
})

describe('patchEchartsThemeInit (chart theme + no entry animation, per-file guarded — task 418)', () => {
  // Drift net (mirrors task 147 item 1's smiles fix): asserts the real vendored source still
  // carries the exact literal the animation patch keys on, independent of running the patch.
  it('the real vendored chartRender.ts still contains the `.setOption(option)` animation anchor', () => {
    expect(chartSource).toContain('.setOption(option)')
  })

  // And the mirror-image fact the exclusion depends on: mindmapRender.ts's setOption call is an
  // object literal, so it never matches — this is real vendored source, not a synthetic fixture.
  it('the real vendored mindmapRender.ts does NOT contain that literal (setOption takes an object)', () => {
    expect(mindmapSource).not.toContain('.setOption(option)')
  })

  it('routes init through the theme resolver and forces animation:false on the chart setOption (chartRender.ts)', () => {
    const patched = patchEchartsThemeInit(
      chartSource,
      'vditor/src/ts/markdown/chartRender.ts',
    )
    expect(patched).toContain('window.__vmdeEchartsResolve')
    // chart entry animation disabled ("przy włączaniu") — forced over the user option
    expect(patched).toContain(
      '.setOption(Object.assign({}, option, { animation: false }))',
    )
    expect(patched).not.toContain('.setOption(option)')
  })

  it('throws a named version-drift error when chartRender.ts-shaped source lacks the animation anchor', () => {
    // Simulates a Vditor reformat of the call (rename/wrap/extra arg) — must fail the build loudly,
    // not silently ship with the entry animation back on.
    const reformatted = chartSource.replace(
      '.setOption(option)',
      '.setOption(chartOption)',
    )
    expect(() =>
      patchEchartsThemeInit(
        reformatted,
        'vditor/src/ts/markdown/chartRender.ts',
      ),
    ).toThrow(/fixEcharts.*setOption/)
  })

  it('does NOT throw for mindmapRender.ts-shaped source lacking that anchor — the exclusion is explicit, not incidental', () => {
    // ECharts `tree` gates the entry animation AND the click-collapse re-render on the same flag
    // (see patchMindmapThemeColors), so mindmapRender.ts must NEVER get animation:false forced on
    // it. Uses the real vendored mindmapRender.ts, which genuinely lacks `.setOption(option)`.
    expect(() =>
      patchEchartsThemeInit(
        mindmapSource,
        'vditor/src/ts/markdown/mindmapRender.ts',
      ),
    ).not.toThrow()
    const patched = patchEchartsThemeInit(
      mindmapSource,
      'vditor/src/ts/markdown/mindmapRender.ts',
    )
    expect(patched).not.toContain('animation: false')
  })

  it('still throws if the shared init anchor is missing, regardless of which file', () => {
    expect(() =>
      patchEchartsThemeInit(
        '// unrelated source',
        'vditor/src/ts/markdown/chartRender.ts',
      ),
    ).toThrow(/fixEcharts/)
    expect(() =>
      patchEchartsThemeInit(
        '// unrelated source',
        'vditor/src/ts/markdown/mindmapRender.ts',
      ),
    ).toThrow(/fixEcharts/)
  })

  // Task 418 follow-up: `CHART_RENDER_FILE_RE.test(path || '')` silently falls through to "not
  // chartRender" whenever `path` itself is falsy — same silent-no-op failure mode as the bug this
  // task fixed, just moved from the anchor up to the argument. A caller (the registry entry) that
  // ever dropped `path` would ship with the animation-disable quietly gone and nothing would fail.
  it('throws a named error rather than silently skipping the animation gate when called without a path', () => {
    expect(() => patchEchartsThemeInit(chartSource)).toThrow(/fixEcharts/)
    expect(() => patchEchartsThemeInit(chartSource, '')).toThrow(/fixEcharts/)
    expect(() => patchEchartsThemeInit(chartSource, null)).toThrow(/fixEcharts/)
    expect(() => patchEchartsThemeInit(chartSource, undefined)).toThrow(
      /fixEcharts/,
    )
  })

  // Task 418 follow-up: none of the tests above drive the registry ENTRY itself — they call
  // patchEchartsThemeInit directly, passing `path` by hand. That leaves a real gap: a future edit
  // to the registry entry (entry 28, `markdown/(chartRender|mindmapRender)` + `devtools/index`)
  // that dropped `path` from its own `patchEchartsThemeInit(out, path)` call would still pass every
  // unit test above (they never touch the entry), and `patch-mutation.test.ts`'s "mutates at least
  // one file" check would also stay green (the init-anchor rewrite alone still mutates the file).
  // Only running the actual `entry.transform(code, path)` proves the wire, not just the unit.
  it('the registry entry itself (not just the unit) lands the animation-disable on real chartRender.ts', () => {
    const chartRenderPath = fileURLToPath(
      new URL(
        '../../media-src/node_modules/vditor/src/ts/markdown/chartRender.ts',
        import.meta.url,
      ),
    )
    const entry = VDITOR_TS_PATCHES.find((e) => e.file.test(chartRenderPath))
    expect(entry, 'no registry entry matches chartRender.ts').toBeTruthy()
    const patched = entry.transform(chartSource, chartRenderPath)
    expect(patched).toContain(
      '.setOption(Object.assign({}, option, { animation: false }))',
    )
  })

  it('the registry entry deliberately leaves mindmapRender.ts entry animation alone', () => {
    const mindmapRenderPath = fileURLToPath(
      new URL(
        '../../media-src/node_modules/vditor/src/ts/markdown/mindmapRender.ts',
        import.meta.url,
      ),
    )
    const entry = VDITOR_TS_PATCHES.find((e) => e.file.test(mindmapRenderPath))
    expect(entry, 'no registry entry matches mindmapRender.ts').toBeTruthy()
    const patched = entry.transform(mindmapSource, mindmapRenderPath)
    expect(patched).not.toContain('animation: false')
  })
})

describe('patchEchartsDataCode (stamp data-code so a theme flip can re-find the source — task 454)', () => {
  it('the shipped Vditor source reads the source via getCode with no data-code fallback (pre-patch)', () => {
    expect(chartSource).toContain(
      'const text = chartRenderAdapter.getCode(e).trim();',
    )
  })

  it('prefers an existing data-code, falls back to getCode, and stamps the result', () => {
    const patched = patchEchartsDataCode(chartSource)
    expect(patched).toContain(
      'const text = (e.getAttribute("data-code") || chartRenderAdapter.getCode(e) || "").trim();',
    )
    expect(patched).toContain('e.setAttribute("data-code", text)')
    // The stamp happens right where `text` is computed — BEFORE the `data-processed === "true"`
    // early return a few lines later — so a re-entrant call still has a source to read back.
    expect(patched.indexOf('e.setAttribute("data-code", text)')).toBeLessThan(
      patched.indexOf('data-processed") === "true"'),
    )
  })

  // Encoding contract, asserted at the source-of-truth end: the stamp is the RAW string returned by
  // getCode/data-code — no encodeURIComponent wrapping. echarts-retheme.test.ts asserts the read
  // side matches (no decodeURIComponent); if either side drifted, a value that is valid JSON but
  // invalid percent-encoding (e.g. a bare `%`) would break one side and not the other.
  it('does not URI-encode the stamped value — unlike mindmap, which is Lute-encoded', () => {
    const patched = patchEchartsDataCode(chartSource)
    expect(patched).not.toContain('encodeURIComponent')
  })

  it('throws (fails the build loudly) if the anchor is gone — version-bump guard', () => {
    expect(() => patchEchartsDataCode('// unrelated source')).toThrow(
      /fixEchartsDataCode/,
    )
  })

  it('the registry entry itself lands the stamp on real chartRender.ts (and leaves mindmapRender.ts alone)', () => {
    const chartRenderPath = fileURLToPath(
      new URL(
        '../../media-src/node_modules/vditor/src/ts/markdown/chartRender.ts',
        import.meta.url,
      ),
    )
    const mindmapRenderPath = fileURLToPath(
      new URL(
        '../../media-src/node_modules/vditor/src/ts/markdown/mindmapRender.ts',
        import.meta.url,
      ),
    )
    const chartEntry = VDITOR_TS_PATCHES.find((e) =>
      e.file.test(chartRenderPath),
    )
    expect(chartEntry, 'no registry entry matches chartRender.ts').toBeTruthy()
    expect(chartEntry.transform(chartSource, chartRenderPath)).toContain(
      'e.setAttribute("data-code", text)',
    )
    // mindmapRender.ts gets its OWN data-code from Lute already (reconstructMindmaps reads it) —
    // this patch is chartRender.ts-only, gated the same explicit-per-file way as
    // patchEchartsThemeInit's animation-disable half.
    const mindmapEntry = VDITOR_TS_PATCHES.find((e) =>
      e.file.test(mindmapRenderPath),
    )
    expect(
      mindmapEntry.transform(mindmapSource, mindmapRenderPath),
    ).not.toContain('e.setAttribute("data-code", text)')
  })
})

describe('patchMindmapThemeColors (mindmap follows the content theme)', () => {
  it('Vditor ships hardcoded GitHub-light colours in the tree setOption', () => {
    expect(mindmapSource).toContain('color: "#4285f4"')
    expect(mindmapSource).toContain('backgroundColor: "#f6f8fa"')
    expect(mindmapSource).toContain('color: "#586069"')
    expect(mindmapSource).toContain('color: "#d1d5da"')
  })

  it('drives the tree node/label/line colours from the resolved theme (window.__vmdeMindmapStyle)', () => {
    const patched = patchMindmapThemeColors(mindmapSource)
    // ECharts' `tree` ignores the registered theme palette, so the colours are set EXPLICITLY
    // from the resolved theme each render — not stripped (stripping left the nodes default grey).
    expect(patched).toContain('window.__vmdeMindmapStyle.node')
    expect(patched).toContain('window.__vmdeMindmapStyle.label')
    expect(patched).toContain('window.__vmdeMindmapStyle.labelBg')
    expect(patched).toContain('window.__vmdeMindmapStyle.labelBorder')
    expect(patched).toContain('window.__vmdeMindmapStyle.line')
    // Vditor's GitHub-light colours survive only as the no-resolver fallback (bare harness).
    expect(patched).toContain(
      'window.__vmdeMindmapStyle ? window.__vmdeMindmapStyle.node : "#4285f4"',
    )
    // geometry is kept
    expect(patched).toContain('borderRadius: 5')
    expect(patched).toContain('position: "insideRight"')
    expect(patched).toContain('width: 1')
    // We do NOT touch the entry animation here (ECharts tree gates entry + collapse on one flag —
    // animation:false breaks collapse; animationDuration:0 doesn't suppress entry). So no anim patch.
    expect(patched).not.toContain('animation: false')
  })

  it('throws (fails the build loudly) if the colour block is gone — version-bump guard', () => {
    expect(() => patchMindmapThemeColors('// unrelated source')).toThrow(
      /fixMindmapTheme/,
    )
  })
})

describe('patchMarkmapStatic (markmap wheel/zoom hijack)', () => {
  it('marks the render div data-processed (task 189 — adapter re-entry accumulated duplicates)', () => {
    const src = read(
      '../../media-src/node_modules/vditor/src/ts/markdown/markmapRender.ts',
    )
    const patched = patchMarkmapStatic(src, '0.18.12')
    expect(patched).toContain('render.setAttribute("data-processed", "true")')
  })

  it('Vditor ships the interactive create + plain setData (no options)', () => {
    expect(markmapSource).toContain('const mm = Markmap.create(svg, null);')
    expect(markmapSource).toContain('mm.setData(root, frontmatterOptions)')
  })

  it('overrides the d3-zoom filter to Ctrl-gate, keeps duration:0 at create AND forces duration:0 into setData (no init animation)', () => {
    const patched = patchMarkmapStatic(markmapSource, '0.18.12')
    expect(patched).toContain(
      'const mm = Markmap.create(svg, { duration: 0, fitRatio: 0.80, autoFit: true });',
    )
    expect(patched).toContain(
      'mm.zoom.filter((e) => (e.ctrlKey || e.metaKey || window.__vmdeDiagramPanEnabled?.(svg)) && !e.button)',
    )
    // fold/unfold gated on Ctrl — plain click enters edit mode
    expect(patched).toContain('if (e.ctrlKey) _origClick(e, d)')
    expect(patched).toContain('svg.__vmdeMm = mm')
    expect(patched).toContain(
      'mm.setData(root, Object.assign({}, frontmatterOptions, { duration: 0, fitRatio: 0.80 }))',
    )
    expect(patched).not.toContain('const mm = Markmap.create(svg, null);')
    expect(patched).not.toContain('mm.setData(root, frontmatterOptions)')
  })

  it('injects ?v= cache-buster on the markmap script load', () => {
    const patched = patchMarkmapStatic(markmapSource, '0.18.12')
    expect(patched).toContain('markmap.min.js?v=0.18.12')
    expect(patched).not.toContain('markmap.min.js`, "vditorMarkerScript"')
  })

  it('skips ?v= when no version is provided', () => {
    const patched = patchMarkmapStatic(markmapSource)
    expect(patched).toContain('markmap.min.js`, "vditorMarkerScript"')
  })

  it('throws (fails the build loudly) if a markmap anchor is gone — version-bump guard', () => {
    expect(() => patchMarkmapStatic('// unrelated source')).toThrow(
      /fixMarkmapStatic/,
    )
    expect(() =>
      patchMarkmapStatic('const mm = Markmap.create(svg, null); // no setData'),
    ).toThrow(/fixMarkmapStatic/)
  })
})

describe('patchGraphvizRender (shared viz-global.js + theme)', () => {
  it('the shipped Vditor source loads the old graphviz/viz.js (pre-patch)', () => {
    expect(graphvizSource).toContain('dist/js/graphviz/viz.js')
  })

  // Task 144 item 1: the patch is now a thin shim that re-exports graphvizRender from the real,
  // typed, unit-tested module (media-src/src/graphviz-render.ts) — the render + theming logic lives
  // there (covered by graphviz-render.test.ts), NOT in this string any more.
  it('re-exports graphvizRender from the extracted module + drops the old graphviz/viz.js path', () => {
    const patched = patchGraphvizRender(graphvizSource)
    expect(patched).toContain('graphviz-render')
    expect(patched).toContain('export const graphvizRender')
    expect(patched).not.toContain('dist/js/graphviz/viz.js')
    // no manual Worker construction leaked back in
    expect(patched).not.toContain('new Worker(')
    expect(patched).not.toContain('importScripts(')
  })

  it('throws if the anchor is gone — version-bump guard', () => {
    expect(() => patchGraphvizRender('// unrelated source')).toThrow(
      /fixGraphvizRender/,
    )
  })
})

describe('patchFlowchartTheme (task 91 — pair flowchart.js with the content theme)', () => {
  it('the shipped Vditor source draws with NO style options (pre-patch, baked black)', () => {
    expect(flowchartSource).toContain('flowchartObj.drawSVG(item);')
  })

  it('passes themed colours (foreground + fill:none) to drawSVG', () => {
    const patched = patchFlowchartTheme(flowchartSource)
    // line/element/font colours come from the themed foreground (getComputedStyle(item).color).
    expect(patched).toContain('getComputedStyle(item).color')
    expect(patched).toContain('"line-color": vmFcColor')
    expect(patched).toContain('"element-color": vmFcColor')
    expect(patched).toContain('"font-color": vmFcColor')
    // box interiors transparent (NOT "transparent" — Raphael renders that black; "none" works).
    expect(patched).toContain('"fill": "none"')
    // the bare (baked-black) call is gone
    expect(patched).not.toContain('flowchartObj.drawSVG(item);')
  })

  it('throws (fails the build loudly) if the drawSVG anchor is gone — version-bump guard', () => {
    expect(() => patchFlowchartTheme('// unrelated source')).toThrow(
      /fixFlowchartTheme/,
    )
  })
})

describe('patchFlowchartVersion (vendored flowchart cache-buster)', () => {
  it('pins the Vditor loader URL to the explicit vendor version', () => {
    const patched = patchFlowchartVersion(flowchartSource, '1.18.0')
    expect(patched).toContain('flowchart.min.js?v=1.18.0`')
  })

  it('throws when the loader anchor drifts', () => {
    expect(() =>
      patchFlowchartVersion('// unrelated source', '1.18.0'),
    ).toThrow(/patchFlowchartVersion/)
  })
})

describe('patchPlantumlRender (task 87 — local offline TeaVM render)', () => {
  it('the shipped Vditor source uses the remote plantuml.com encoder (pre-patch)', () => {
    expect(plantumlSource).toContain('plantumlEncoder.encode(text)')
    expect(plantumlSource).toContain('plantuml.com')
  })

  // Task 144 item 1: the patch is now a thin shim re-exporting plantumlRender from the real, typed,
  // unit-tested module (media-src/src/plantuml-render.ts). The remote encoder is gone (kept assert);
  // the render + theming logic moved to the module (covered by plantuml-render.test.ts), not here.
  it('drops the remote encoder and re-exports plantumlRender from the extracted module', () => {
    const patched = patchPlantumlRender(plantumlSource)
    expect(patched).not.toContain('plantumlEncoder.encode')
    expect(patched).not.toContain('plantuml.com')
    expect(patched).toContain('plantuml-render')
    expect(patched).toContain('export const plantumlRender')
  })

  it('throws if the encoder anchor is gone — version-bump guard', () => {
    expect(() => patchPlantumlRender('// unrelated source')).toThrow(
      /fixPlantumlRender/,
    )
  })
})

describe('patchAbcRender (task 92/93 — abcjs bump + foreground color)', () => {
  it('the shipped Vditor source calls renderAbc with no params (pre-patch)', () => {
    expect(abcSource).toContain(
      'ABCJS.renderAbc(item, abcRenderAdapter.getCode(item).trim())',
    )
  })

  it('passes foregroundColor from the themed foreground', () => {
    const patched = patchAbcRender(abcSource)
    expect(patched).toContain('foregroundColor: abcFg')
    expect(patched).toContain('getComputedStyle(item).color')
    expect(patched).toContain('data-code')
  })

  it('throws if the renderAbc anchor is gone — version-bump guard', () => {
    expect(() => patchAbcRender('// unrelated source')).toThrow(/fixAbcRender/)
  })
})

describe('patchSetContentTheme (content-theme stylesheet reload flicker)', () => {
  it('the shipped Vditor source reloads on a raw-string href mismatch (pre-patch)', () => {
    expect(setContentThemeSource).toContain(
      'vditorContentTheme.getAttribute("href") !== cssPath',
    )
  })

  it('compares RESOLVED urls so the same file is not reloaded', () => {
    const patched = patchSetContentTheme(setContentThemeSource)
    expect(patched).not.toContain(
      'vditorContentTheme.getAttribute("href") !== cssPath',
    )
    expect(patched).toContain(
      'new URL(vditorContentTheme.getAttribute("href"), document.baseURI).href !== new URL(cssPath, document.baseURI).href',
    )
  })

  it('throws (fails the build loudly) if the anchor is gone — version-bump guard', () => {
    expect(() => patchSetContentTheme('// unrelated source')).toThrow(
      /fixSetContentTheme/,
    )
  })
})

describe('patchOutlineCurrent (outline toolbar button blue-flash on init)', () => {
  // The shipped Outline item highlights itself with `if (vditor.options.outline)`,
  // an always-truthy object check — so the button is marked active on init even
  // when the outline panel is closed.
  it('the shipped Vditor source checks the truthy object (pre-patch)', () => {
    expect(outlineSource).toContain('if (vditor.options.outline) {')
  })

  it('gates the active highlight on .enable so it matches the panel state', () => {
    const patched = patchOutlineCurrent(outlineSource)
    expect(patched).not.toContain('if (vditor.options.outline) {')
    expect(patched).toContain('if (vditor.options.outline.enable) {')
  })

  it('throws (fails the build loudly) if the anchor is gone — version-bump guard', () => {
    expect(() => patchOutlineCurrent('// unrelated source')).toThrow(
      /fixOutlineCurrent/,
    )
  })
})

describe('patchMathRender (task 57 — KaTeX error resilience)', () => {
  // Confirms the shipped katex call lacks the resilience options today, so a single
  // malformed formula can throw out of renderToString instead of rendering KaTeX's
  // inline red error.
  it('the shipped katex.renderToString has no throwOnError/strict options (pre-patch)', () => {
    expect(mathSource).toContain('katex.renderToString(math, {')
    const call = mathSource.slice(
      mathSource.indexOf('katex.renderToString(math, {'),
    )
    const optionsBlock = call.slice(0, call.indexOf('});'))
    expect(optionsBlock).not.toContain('throwOnError')
    expect(optionsBlock).not.toContain('strict')
  })

  it('normalizes only inline GitHub math for KaTeX while retaining raw data-math', () => {
    const patched = patchMathRender(mathSource)
    expect(patched).toContain(
      'import { normalizeGithubInlineMathSource } from "../../../../../src/util/math-source";',
    )
    expect(patched).toContain(
      'const source = code160to32(mathRenderAdapter.getCode(mathElement));',
    )
    expect(patched).toContain(
      'normalizeGithubInlineMathSource(source, mathElement.tagName === "SPAN")',
    )
    expect(patched).toContain('mathElement.setAttribute("data-math", source);')
  })

  it('classifies a fenced math CODE under PRE as display math without changing inline nodes', () => {
    const patched = patchMathRender(mathSource)
    expect(patched).toContain(
      'mathElement.tagName === "DIV" || (mathElement.tagName === "CODE" && mathElement.parentElement?.tagName === "PRE")',
    )
    expect(patched).toContain(
      'mathOptions.display = mathElement.tagName === "DIV" || (mathElement.tagName === "CODE" && mathElement.parentElement?.tagName === "PRE");',
    )
  })

  it('adds strict:false + throwOnError:false to the katex call', () => {
    const patched = patchMathRender(mathSource)
    const call = patched.slice(patched.indexOf('katex.renderToString(math, {'))
    const optionsBlock = call.slice(0, call.indexOf('});'))
    expect(optionsBlock).toContain('throwOnError: false')
    expect(optionsBlock).toContain('strict: false')
  })

  it('the real math-render registry entry points all three KaTeX assets at 0.18.11', () => {
    const path = '/repo/node_modules/vditor/src/ts/markdown/mathRender.ts'
    const entry = VDITOR_TS_PATCHES.find((candidate) =>
      candidate.file.test(path),
    )
    expect(entry).toBeTruthy()
    const patched = entry!.transform(mathSource, path)
    expect(
      patched.match(
        /dist\/js\/katex\/(?:katex\.min\.(?:css|js)|mhchem\.min\.js)\?v=0\.18\.11/g,
      ),
    ).toHaveLength(3)
  })

  it('rewrites exactly the CSS, core script, and mhchem cache-busters', () => {
    const patched = patchKatexVersion(mathSource, '0.18.11')
    expect(patched).toContain('katex/katex.min.css?v=0.18.11')
    expect(patched).toContain('katex/katex.min.js?v=0.18.11')
    expect(patched).toContain('katex/mhchem.min.js?v=0.18.11')
    expect(patched).not.toContain('?v=0.16.9')
  })

  it('fails loudly when the three 0.16.9 loader anchors drift', () => {
    expect(() => patchKatexVersion('// unrelated source', '0.18.11')).toThrow(
      /expected three KaTeX 0\.16\.9 URLs/,
    )
  })

  it('leaves the (MathJax) tex.macros config untouched — only the katex call changes', () => {
    const patched = patchMathRender(mathSource)
    // throwOnError must appear exactly once (the katex call), not leak into the
    // MathJax branch that shares `macros: options.math.macros`.
    expect(patched.split('throwOnError').length - 1).toBe(1)
  })

  it('throws (fails the build loudly) if the anchor is gone — version-bump guard', () => {
    expect(() => patchMathRender('// unrelated source')).toThrow(
      /fixMathRender/,
    )
  })
})

describe('patchProcessCode (task 63 — content-based paste code detection, PR #1921)', () => {
  // Confirms the marker-based heuristics ship today (they cause #1917/#1914).
  it('the shipped source detects code by IDE markers (pre-patch)', () => {
    expect(processCodeSource).toContain('monospace') // VS Code marker
    expect(processCodeSource).toContain('\\n<p class="p1">') // Xcode marker
  })

  it('replaces marker heuristics with content-based detection', () => {
    const patched = patchProcessCode(processCodeSource)
    expect(patched).toContain('const looksLikeCodeContent =')
    expect(patched).toContain('isCode = hasCodeChild || looksLikeCodeContent(')
    // The brittle IDE/Xcode markers are gone.
    expect(patched).not.toContain('monospace')
    expect(patched).not.toContain('\\n<p class="p1">')
    // The output half (isCode → code block) is preserved.
    expect(patched).toContain('data-type="code-block"')
    expect(patched).toContain('export const processPasteCode =')
  })

  it('throws (fails the build loudly) if the anchors are gone — version-bump guard', () => {
    expect(() => patchProcessCode('// unrelated source')).toThrow(
      /fixProcessCode/,
    )
  })
})

describe('patchIrInputSerialize (task 68 — webview owns the serialize)', () => {
  it('the shipped IR process serialises on every input (pre-patch)', () => {
    expect(irProcessSource).toContain('const text = getMarkdown(vditor);')
    expect(irProcessSource).toContain('vditor.options.input(text);')
  })

  it('turns options.input into a cheap signal; serialises only for counter/cache', () => {
    const patched = patchIrInputSerialize(irProcessSource)
    expect(patched).toContain('vditor.options.input();') // signal, no markdown
    expect(patched).not.toContain('vditor.options.input(text);')
    // getMarkdown is now gated behind counter/cache (both off → no serialize).
    expect(patched).toContain(
      '(vditor.options.counter.enable || vditor.options.cache.enable) ? getMarkdown(vditor) : ""',
    )
  })

  it('throws (fails the build loudly) if the anchors are gone — version-bump guard', () => {
    expect(() => patchIrInputSerialize('// unrelated source')).toThrow(
      /fixIrInputSerialize/,
    )
  })
})

describe('patchIrDeferDiagramRender (task 161 — debounce diagram render while typing)', () => {
  it('the shipped IR input re-renders every diagram preview on each input (pre-patch)', () => {
    expect(irInputSource).toContain(
      `vditor.ir.element.querySelectorAll(".vditor-ir__preview[data-render='2']").forEach((item: HTMLElement) => {`,
    )
    expect(irInputSource).toContain('processCodeRender(item, vditor);')
  })

  it('routes the per-input render loop through the edit-activity gate (with a stock fallback)', () => {
    const patched = patchIrDeferDiagramRender(irInputSource)
    // gate hook is preferred when installed…
    expect(patched).toContain('(window as any).__vmdeDeferIrDiagramRender')
    expect(patched).toContain(
      '(window as any).__vmdeDeferIrDiagramRender(vditor, processCodeRender);',
    )
    // …and the original loop is kept as the else-branch fallback (harness / hook absent).
    expect(patched).toContain('processCodeRender(item, vditor);')
    expect(patched).toContain('} else {')
  })

  it('throws (fails the build loudly) if the loop anchor is gone — version-bump guard', () => {
    expect(() => patchIrDeferDiagramRender('// unrelated source')).toThrow(
      /patchIrDeferDiagramRender/,
    )
  })
})

describe('patchIrSpaceSerialize (task 171 item 1 — gate the space fast-path serialize)', () => {
  it('the shipped IR input serialises the whole doc on both space fast-paths (pre-patch)', () => {
    // startSpace + endSpace each call input(getMarkdown(...)) — exactly two sites.
    expect(
      irInputSource.split('vditor.options.input(getMarkdown(vditor));').length -
        1,
    ).toBe(2)
  })

  it('gates getMarkdown behind counter/cache at BOTH sites (no serialize when off)', () => {
    const patched = patchIrSpaceSerialize(irInputSource)
    expect(patched).not.toContain('vditor.options.input(getMarkdown(vditor));')
    expect(
      patched.split(
        'vditor.options.input((vditor.options.counter.enable || vditor.options.cache.enable) ? getMarkdown(vditor) : undefined);',
      ).length - 1,
    ).toBe(2) // both sites rewritten
  })

  it('throws if the site count drifts from 2 — version-bump guard', () => {
    expect(() => patchIrSpaceSerialize('// no sites')).toThrow(
      /fixIrSpaceSerialize.*found 0/,
    )
  })
})

describe('patchDeferRenderToc (task 171 item 2 — defer renderToc to settle)', () => {
  it('the shipped IR input calls renderToc on every input (pre-patch)', () => {
    expect(irInputSource).toContain('renderToc(vditor);')
  })

  it('routes renderToc through the settle hook with a stock fallback', () => {
    const patched = patchDeferRenderToc(irInputSource)
    expect(patched).toContain(
      '(window as any).__vmdeDeferRenderToc(vditor, renderToc);',
    )
    expect(patched).toContain('} else {')
    expect(patched).toContain('renderToc(vditor);') // fallback kept
  })

  it('throws if the renderToc anchor is gone — version-bump guard', () => {
    expect(() => patchDeferRenderToc('// no renderToc')).toThrow(
      /patchDeferRenderToc/,
    )
  })

  it('routes WYSIWYG input through the same structural settle hook', () => {
    const patch = VDITOR_TS_PATCHES.find(({ file }) =>
      file.test('/vditor/src/ts/wysiwyg/input.ts'),
    )
    expect(patch).toBeDefined()

    const patched = patch!.transform(wysiwygInputSource, {
      path: '/vditor/src/ts/wysiwyg/input.ts',
    })
    expect(patched).toContain(
      '(window as any).__vmdeDeferRenderToc(vditor, renderToc);',
    )
  })
})

describe('patchTocRenderNotification (task 536 — commit direct ToC refreshes)', () => {
  it('notifies the revision authority after edit-mode and Source-mode render paths', () => {
    const patched = patchTocRenderNotification(tocSource)
    expect(
      patched.split('(window as any).__vmdeTocDidRender?.(vditor').length - 1,
    ).toBe(2)
    expect(patched).toContain(
      '(window as any).__vmdeTocDidRender?.(vditor, false);',
    )
  })

  it('is registered for Vditor util/toc.ts', () => {
    const patch = VDITOR_TS_PATCHES.find(({ file }) =>
      file.test('/vditor/src/ts/util/toc.ts'),
    )
    expect(patch).toBeDefined()
    expect(
      patch!.transform(tocSource, { path: '/vditor/src/ts/util/toc.ts' }),
    ).toContain('(window as any).__vmdeTocDidRender?.(vditor);')
  })
})

describe('patchTocFullSurfaceRender (task 536 — full-surface API ToC refresh)', () => {
  it('routes both insertMD and setValue through the central renderToc path', () => {
    const patched = patchTocFullSurfaceRender(vditorIndexSource)
    expect(patched).toContain('import {renderToc} from "./ts/util/toc";')
    expect(patched.split('        renderToc(this.vditor);').length - 1).toBe(2)
    expect(patched).not.toContain(
      '        this.vditor.outline.render(this.vditor);',
    )
  })

  it('is registered for Vditor src/index.ts', () => {
    const patch = VDITOR_TS_PATCHES.find(({ file }) =>
      file.test('/vditor/src/index.ts'),
    )
    expect(patch).toBeDefined()
    expect(
      patch!.transform(vditorIndexSource, { path: '/vditor/src/index.ts' }),
    ).toContain('        renderToc(this.vditor);')
  })
})

describe('patchIrStripPreviewSpin (task 172 — strip the preview SVG from the spin input)', () => {
  it('the shipped IR input feeds the raw block html straight to the spin (pre-patch)', () => {
    expect(irInputSource).toContain('html = vditor.lute.SpinVditorIRDOM(html);')
  })

  it('routes the spin input through the strip hook with an identity fallback', () => {
    const patched = patchIrStripPreviewSpin(irInputSource)
    expect(patched).not.toContain('html = vditor.lute.SpinVditorIRDOM(html);')
    expect(patched).toContain(
      'vditor.lute.SpinVditorIRDOM((window as any).__vmdeStripPreviewForSpin ? (window as any).__vmdeStripPreviewForSpin(html) : html);',
    )
  })

  it('throws if the spin-call anchor count drifts from 1 — version-bump guard', () => {
    expect(() => patchIrStripPreviewSpin('// no spin call')).toThrow(
      /patchIrStripPreviewSpin.*found 0/,
    )
  })
})

describe('patchIrFenceSpinSkip (task 175 — defer the spin for inert fenced-body keystrokes)', () => {
  it('the shipped IR input has the input() signature anchor (pre-patch)', () => {
    expect(irInputSource).toContain(
      'export const input = (vditor: IVditor, range: Range, ignoreSpace = false, event?: InputEvent) => {',
    )
  })

  it('injects an early-return hook at the top of input()', () => {
    const patched = patchIrFenceSpinSkip(irInputSource)
    expect(patched).toContain(
      '(window as any).__vmdeTrySkipFenceSpin(vditor, range, event)',
    )
    // the hook sits at the very top of the function body (before blockElement is resolved)
    const hookIdx = patched.indexOf('__vmdeTrySkipFenceSpin')
    const blockIdx = patched.indexOf('hasClosestBlock(range.startContainer)')
    expect(hookIdx).toBeGreaterThan(0)
    expect(hookIdx).toBeLessThan(blockIdx)
  })

  it('throws if the input() signature anchor is gone — version-bump guard', () => {
    expect(() => patchIrFenceSpinSkip('// no input fn')).toThrow(
      /patchIrFenceSpinSkip/,
    )
  })
})

describe('patchDeferGetMarkdown (task 171 item 4 — WYSIWYG/SV discarded serialize)', () => {
  it('both WYSIWYG + SV compute a discarded full-doc serialize (pre-patch)', () => {
    expect(afterRenderEventSource).toContain(
      'const text = getMarkdown(vditor);',
    )
    expect(svProcessSource).toContain('const text = getMarkdown(vditor);')
  })

  it('gates the serialize behind counter/cache in both files (text stays declared)', () => {
    for (const [src, label] of [
      [afterRenderEventSource, 'wysiwyg/afterRenderEvent.ts'],
      [svProcessSource, 'sv/process.ts'],
    ] as const) {
      const patched = patchDeferGetMarkdown(src, label)
      expect(patched).not.toContain('const text = getMarkdown(vditor);')
      expect(patched).toContain(
        'const text = (vditor.options.counter.enable || vditor.options.cache.enable) ? getMarkdown(vditor) : "";',
      )
      // the counter/cache consumers below still reference `text`
      expect(patched).toContain('vditor.counter.render(vditor, text);')
    }
  })

  it('throws if the anchor count drifts — version-bump guard', () => {
    expect(() => patchDeferGetMarkdown('// none', 'x.ts')).toThrow(
      /patchDeferGetMarkdown.*found 0/,
    )
  })
})

describe('patchInfoDialog (original Vditor About, English, + Help section)', () => {
  const pin = {
    commit: '36ea9e0966025d7f4f343cdf9a611109bfb29ef6',
    committedAt: '2026-06-03',
  }

  // The shipped Info dialog is Chinese, loads a remote unpkg logo, and interpolates
  // a stale Lute.Version. The Help dialog (its links folded in here) is also Chinese.
  it('the shipped Info.ts is Chinese with a remote unpkg logo (pre-patch)', () => {
    expect(infoSource).toContain('组件版本：')
    expect(infoSource).toContain('unpkg.com')
  })

  it('keeps Vditor’s original About (translated) and appends a Help section', () => {
    const patched = patchInfoDialog(infoSource, pin)
    // top half = Vditor's original About content, in English (no VMDE branding)
    expect(patched).toContain(
      'The next-generation Markdown editor, built for the future',
    )
    expect(patched).toContain('Project: ')
    expect(patched).toContain('License: MIT')
    expect(patched).not.toContain('VMDE —') // not rebranded
    // Help folded in as its own section below
    expect(patched).toContain('<strong>Markdown guide</strong>')
    expect(patched).toContain('<strong>Vditor support</strong>')
    expect(patched).toContain('Syntax cheatsheet')
    expect(patched).toContain('Keyboard shortcuts')
    // no Chinese left (Info or the folded-in Help)
    expect(patched).not.toContain('组件版本')
    expect(patched).not.toContain('Markdown 使用指南')
    // Lute commit link (short sha) + date; Vditor version still interpolated
    expect(patched).toContain(
      `https://github.com/88250/lute/commit/${pin.commit}`,
    )
    expect(patched).toContain('>36ea9e0<')
    expect(patched).toContain('2026-06-03')
    // eslint-disable-next-line no-template-curly-in-string
    expect(patched).toContain('Vditor v${VDITOR_VERSION}')
    // logo repointed off unpkg to the locally-served asset (CSP task 67)
    expect(patched).not.toContain('unpkg.com')
    // eslint-disable-next-line no-template-curly-in-string
    expect(patched).toContain('${vditor.options.cdn}/dist/images/logo.png')
    // upstream links kept (Vditor project + ld246 help/community + sponsor)
    expect(patched).toContain('https://b3log.org/vditor')
    expect(patched).toContain('https://ld246.com/article/1583308420519')
    expect(patched).toContain('https://github.com/Vanessa219/vditor/issues')
    expect(patched).toContain('https://ld246.com/sponsor')
  })

  it('without a vendored pin, keeps Vditor’s runtime version interpolation', () => {
    const patched = patchInfoDialog(infoSource, null)
    // eslint-disable-next-line no-template-curly-in-string
    expect(patched).toContain('Lute v${Lute.Version}')
  })

  it('throws (fails the build loudly) if the dialog anchor is gone — version-bump guard', () => {
    expect(() => patchInfoDialog('// unrelated source', pin)).toThrow(
      /fixInfoDialog/,
    )
  })
})

describe('patchCodeRenderSkipDiagram (task 189 — no copy button inside rendered diagrams)', () => {
  const codeRenderSource = read(
    '../../media-src/node_modules/vditor/src/ts/markdown/codeRender.ts',
  )
  it('adds the svg/.vmde-d2-md skip to the filter', () => {
    const patched = patchCodeRenderSkipDiagram(codeRenderSource)
    expect(patched).toContain('e.closest("svg, .vmde-d2-md")')
  })
  it('throws on drift', () => {
    expect(() => patchCodeRenderSkipDiagram('// x')).toThrow(
      /patchCodeRenderSkipDiagram/,
    )
  })
})

describe('patchCodeRenderCopyButton (task 212 — CSP-safe code copy)', () => {
  const codeRenderSource = read(
    '../../media-src/node_modules/vditor/src/ts/markdown/codeRender.ts',
  )

  it('replaces Vditor inline handlers with a delegated-listener marker', () => {
    const patched = patchCodeRenderCopyButton(codeRenderSource)
    expect(patched).toContain('data-vmde-copy-code="true"')
    expect(patched).not.toContain('onclick="event.stopPropagation()')
  })

  it('throws on Vditor source drift', () => {
    expect(() => patchCodeRenderCopyButton('// x')).toThrow(
      /patchCodeRenderCopyButton/,
    )
  })
})

describe('codeRender text-content patch (task 573)', () => {
  const codeRenderSource = read(
    '../../media-src/node_modules/vditor/src/ts/markdown/codeRender.ts',
  )
  const codeRenderPatch = VDITOR_TS_PATCHES.find((entry) =>
    String(entry.file).includes('codeRender'),
  )

  it('uses layout-free text reads and preserves the diagram/copy patches', () => {
    expect(codeRenderPatch).toBeDefined()
    const patched = codeRenderPatch!.transform(codeRenderSource)
    expect(patched).toContain('let codeText = e.textContent || "";')
    expect(patched).toContain('codeText = codeElement.textContent || "";')
    expect(patched).not.toContain('let codeText = e.innerText;')
    expect(patched).not.toContain('codeText = codeElement.innerText;')
    expect(patched).toContain('e.closest("svg, .vmde-d2-md")')
    expect(patched).toContain('data-vmde-copy-code="true"')
  })

  it('fails loudly if either text-read anchor drifts', () => {
    expect(codeRenderPatch).toBeDefined()
    for (const anchor of [
      'let codeText = e.innerText;',
      'codeText = codeElement.innerText;',
    ]) {
      expect(() =>
        codeRenderPatch!.transform(codeRenderSource.replace(anchor, '')),
      ).toThrow(/patchCodeRenderTextContent/)
    }
  })
})

describe('patchPreviewMorph (task 187 — block-level preview morph hook)', () => {
  it('routes the non-url innerHTML write through the morph hook, with a stock fallback', () => {
    const patched = patchPreviewMorph(previewSource)
    expect(patched).toContain('window as any).__vmdeMorphPreview')
    expect(patched).toContain(
      'vmMorph(this.previewElement, html); } else { this.previewElement.innerHTML = html; }',
    )
  })

  it('leaves the xhr fallback branch (deeper indent) untouched', () => {
    const patched = patchPreviewMorph(previewSource)
    // The xhr branch keeps its plain innerHTML assignment at 28-space indent.
    expect(patched).toContain(
      '                            this.previewElement.innerHTML = html;',
    )
    // Exactly ONE morph hook was inserted.
    expect(patched.match(/__vmdeMorphPreview/g)).toHaveLength(1)
  })

  it('throws (fails the build loudly) if the anchor is gone — version-bump guard', () => {
    expect(() => patchPreviewMorph('// unrelated source')).toThrow(
      /patchPreviewMorph/,
    )
  })
})

describe('patchPreviewCopyTip (Ctrl+C in preview shows a hardcoded Chinese toast)', () => {
  const CHINESE_TIP = '已复制到剪切板'

  // The shipped preview shows a hardcoded Chinese "copied to clipboard" toast on
  // Ctrl+C, NOT routed through VditorI18n, so an English-locale user sees Chinese.
  it('the shipped preview/index.ts shows the Chinese tip (pre-patch)', () => {
    expect(previewSource).toContain(`\`${CHINESE_TIP}\``)
  })

  it('translates the copy toast to English', () => {
    const patched = patchPreviewCopyTip(previewSource)
    expect(patched).not.toContain(CHINESE_TIP)
    expect(patched).toContain('Copied to clipboard')
  })

  it('throws (fails the build loudly) if the anchor is gone — version-bump guard', () => {
    expect(() => patchPreviewCopyTip('// unrelated source')).toThrow(
      /fixPreviewCopyTip/,
    )
  })
})

describe('patchPreviewCopyClipboardData (split-preview Ctrl+C copied nothing)', () => {
  // The shipped handler copies via a RE-ENTRANT document.execCommand("copy") from inside its own
  // `copy` listener, then preventDefault()s the original event. In a VS Code webview Chromium
  // refuses that write and returns true anyway, so the clipboard was never written at all.
  it('the shipped preview/index.ts copies through copyToX/execCommand (pre-patch)', () => {
    expect(previewSource).toContain(
      'this.copyToX(vditor, tempElement, "default");',
    )
    expect(previewSource).toContain('document.execCommand("copy");')
  })

  it('writes the event clipboardData instead, the mechanism every other pane uses', () => {
    const patched = patchPreviewCopyClipboardData(previewSource)
    expect(patched).not.toContain(
      'this.copyToX(vditor, tempElement, "default");',
    )
    expect(patched).toContain(
      'event.clipboardData.setData("text/html", tempElement.outerHTML);',
    )
    expect(patched).toContain('event.clipboardData.setData("text/plain"')
    // The original event must still be cancelled — the clipboard is ours now.
    expect(patched).toContain('event.preventDefault();')
  })

  it('leaves copyToX in place for the WeChat/Zhihu export buttons', () => {
    const patched = patchPreviewCopyClipboardData(previewSource)
    expect(patched, 'the method itself survives').toContain('private copyToX(')
    expect(patched, 'its own execCommand path is untouched').toContain(
      'document.execCommand("copy");',
    )
  })

  it('keeps the KaTeX fix-up so pasted math still renders', () => {
    expect(patchPreviewCopyClipboardData(previewSource)).toContain(
      'tempElement.querySelectorAll(".katex-html .base")',
    )
  })

  it('throws (fails the build loudly) if the anchor is gone — version-bump guard', () => {
    expect(() => patchPreviewCopyClipboardData('// unrelated source')).toThrow(
      /patchPreviewCopyClipboardData/,
    )
  })
})

describe('patchIrBlurExpand (code-block edit click flash)', () => {
  const ANCHOR = 'expandElement.classList.remove("vditor-ir__node--expand");'

  it('Vditor ships the unguarded synchronous collapse-on-blur', () => {
    expect(editorCommonEventSource).toContain(ANCHOR)
  })

  it('defers the collapse and skips it when focus returns to the editor', () => {
    const patched = patchIrBlurExpand(editorCommonEventSource)
    // wrapped in a deferred, focus-rechecked callback
    expect(patched).toContain('requestAnimationFrame(')
    expect(patched).toContain('document.activeElement')
    expect(patched).toContain('editorElement.contains(ae)')
    // the removal still happens — but only inside the guard
    expect(patched).toContain(ANCHOR)
  })

  it('throws (fails the build loudly) if the anchor is gone — version-bump guard', () => {
    expect(() => patchIrBlurExpand('// unrelated source')).toThrow(
      /fixIrBlurExpand/,
    )
  })
})

describe('patchMermaidErrorRender (mermaidRender.ts)', () => {
  it('suppresses the bomb + renders the shared themed escaped error box, drops the raw dump', () => {
    const patched = patchMermaidErrorRender(mermaidRenderSource)
    // mermaid no longer injects its bomb error graphic (render() just throws) …
    expect(patched).toContain('suppressErrorRendering: true')
    // … and the catch renders the SHARED box (task 178 — same class for every engine), not
    // errorElement.outerHTML + a <small> dump. data-render="1" → Lute-invisible.
    expect(patched).toContain('vmde-diagram-error')
    expect(patched).toContain('vmde-diagram-error__msg')
    expect(patched).toContain('data-render="1"')
    expect(patched).toContain('vmde-diagram-error__title">Mermaid')
    expect(patched).toContain('&amp;') // message is HTML-escaped (source <…> can't inject)
    expect(patched).not.toContain('errorElement.outerHTML')
    expect(patched).not.toContain('errorElement.parentElement.remove()')
    expect(patched).not.toContain('vmde-mermaid-error') // old per-engine class is gone
  })

  it('throws (fails the build loudly) if the config or catch anchor drifts', () => {
    expect(() => patchMermaidErrorRender('// unrelated source')).toThrow(
      /patchMermaidErrorRender/,
    )
    // config flag present but the catch body gone → still throws (both anchors required)
    expect(() =>
      patchMermaidErrorRender('const c = { startOnLoad: false, };'),
    ).toThrow(/patchMermaidErrorRender/)
  })
})

// Task 705 — reporting additions to the mermaid render patch. The handoff leaves open whether this
// extends patchMermaidErrorRender or adds a chained patchMermaidReporting; these cases pin the
// OUTPUT of patchMermaidErrorRender (the patch already registered at the transform), so either
// layout must keep them green only if the chain is folded into that function — see the Part 2a
// design question. Acceptance: "Errors" (F3/F4/F5), "survives without hooks".
describe('mermaid reporting patch (task 705)', () => {
  it('routes the render through the hooks with optional chaining (bare Vditor still works)', () => {
    const patched = patchMermaidErrorRender(mermaidRenderSource)
    expect(patched).toContain('__vmdeMermaidHooks')
    expect(patched).toContain('beforeRender')
    expect(patched).toContain('afterInsert')
    expect(patched).toContain('fallbackAfterRender')
    expect(patched).toMatch(/hooks\?\.(timed|beforeRender|afterInsert)/)
  })

  it('races mermaid.render against the 30 s timeout and uses the exact timeout message', () => {
    const patched = patchMermaidErrorRender(mermaidRenderSource)
    expect(patched).toContain('.timed(')
    expect(patched).toContain(
      'Mermaid did not finish drawing this diagram within 30 seconds.',
    )
  })

  it('adds a rejection handler to addScript and renders the dependency-failed box', () => {
    const patched = patchMermaidErrorRender(mermaidRenderSource)
    expect(patched).toContain('Mermaid renderer dependency failed to load.')
    // The failure handler hangs off the addScript promise, so its message sits after the script id.
    expect(
      patched.indexOf('Mermaid renderer dependency failed to load.'),
    ).toBeGreaterThan(patched.indexOf('vditorMermaidScript'))
    expect(patched).toMatch(/\.catch\(|\}\s*,\s*\(?\w*\)?\s*=>\s*\{/)
  })

  it('inserts the warning hook right after the SVG insertion and before the catch', () => {
    const patched = patchMermaidErrorRender(mermaidRenderSource)
    const insert = patched.indexOf('item.innerHTML = mermaidData.svg;')
    const after = patched.indexOf('afterInsert')
    const catchAt = patched.indexOf('} catch (e) {')
    expect(insert).toBeGreaterThan(-1)
    expect(after).toBeGreaterThan(insert)
    expect(after).toBeLessThan(catchAt)
  })

  it('uses the same timeout text as the hook constant (two copies, one string)', async () => {
    const { MERMAID_TIMEOUT_MESSAGE } = await import(
      '../../media-src/src/diagrams/mermaid/mermaid-report'
    )
    expect(patchMermaidErrorRender(mermaidRenderSource)).toContain(
      MERMAID_TIMEOUT_MESSAGE,
    )
  })

  it('still throws on anchor drift', () => {
    expect(() => patchMermaidErrorRender('// unrelated source')).toThrow(
      /patchMermaidErrorRender/,
    )
  })
})

describe('patchMermaidC4Colors (mermaidRender.ts)', () => {
  it('runs the scoped C4 recolour hook after Mermaid inserts the SVG', () => {
    const patched = patchMermaidC4Colors(mermaidRenderSource)
    expect(patched).toContain('item.innerHTML = mermaidData.svg;')
    expect(patched).toContain(
      '(window as any).__vmdeStyleMermaidC4?.(item, theme);',
    )
    expect(patched.indexOf('__vmdeStyleMermaidC4')).toBeGreaterThan(
      patched.indexOf('item.innerHTML = mermaidData.svg;'),
    )
  })

  it('throws when the render insertion anchor drifts', () => {
    expect(() => patchMermaidC4Colors('// unrelated source')).toThrow(
      /patchMermaidC4Colors/,
    )
  })
})

describe('patchEchartsErrorBox / patchMindmapErrorBox (task 178 — native render-error box)', () => {
  it('Vditor ships the raw "render error" dump in chart + mindmap (pre-patch)', () => {
    expect(chartSource).toContain('echarts render error: <br>')
    expect(chartSource).toContain('e.className = "vditor-reset--error";')
    expect(mindmapSource).toContain('mindmap render error: <br>')
  })

  it('echarts: replaces the raw dump with the shared themed box (escaped, titled)', () => {
    const patched = patchEchartsErrorBox(chartSource)
    expect(patched).toContain('vmde-diagram-error" data-render="1"')
    expect(patched).toContain('vmde-diagram-error__title">ECharts')
    expect(patched).toContain('vmde-diagram-error__msg')
    expect(patched).toContain('&amp;') // escaped message
    // raw dump + the unwanted reset class are gone (the box is self-styled)
    expect(patched).not.toContain('echarts render error')
    expect(patched).not.toContain('e.className = "vditor-reset--error"')
  })

  it('mindmap: replaces the raw dump with the shared themed box (titled Mindmap)', () => {
    const patched = patchMindmapErrorBox(mindmapSource)
    expect(patched).toContain('vmde-diagram-error__title">Mindmap')
    expect(patched).toContain('vmde-diagram-error__msg')
    expect(patched).not.toContain('mindmap render error')
  })

  it('composes with patchMindmapThemeColors (both apply, independent anchors)', () => {
    const patched = patchMindmapErrorBox(patchMindmapThemeColors(mindmapSource))
    expect(patched).toContain('window.__vmdeMindmapStyle.node') // theme patch survived
    expect(patched).toContain('vmde-diagram-error__title">Mindmap') // error patch applied
  })

  it('throws (fails the build loudly) if the catch anchor drifts', () => {
    expect(() => patchEchartsErrorBox('// unrelated source')).toThrow(
      /patchNativeDiagramError/,
    )
    expect(() => patchMindmapErrorBox('// unrelated source')).toThrow(
      /patchNativeDiagramError/,
    )
  })
})

describe('patchFlowchartError (task 178 — wrap flowchart render in a catch → box)', () => {
  it('Vditor ships the render body with NO catch (pre-patch, uncaught parse error)', () => {
    expect(flowchartSource).toContain(
      'const flowchartObj = flowchart.parse(flowchartRenderAdapter.getCode(item));',
    )
    expect(flowchartSource).not.toContain('vmde-diagram-error')
  })

  it('wraps parse+draw in a try/catch that renders the shared themed box', () => {
    const patched = patchFlowchartError(flowchartSource)
    expect(patched).toContain('try {')
    expect(patched).toContain('} catch (error) {')
    expect(patched).toContain('vmde-diagram-error" data-render="1"')
    expect(patched).toContain('vmde-diagram-error__title">Flowchart')
    expect(patched).toContain('&amp;') // escaped message
    // the drawSVG line is kept verbatim INSIDE the try so patchFlowchartTheme can still theme it
    expect(patched).toContain('flowchartObj.drawSVG(item);')
  })

  it('composes with patchFlowchartTheme (error wrap inner, theme outer)', () => {
    const patched = patchFlowchartTheme(patchFlowchartError(flowchartSource))
    // themed drawSVG present (theme patch found the verbatim line inside the try)…
    expect(patched).toContain('"line-color": vmFcColor')
    expect(patched).toContain('"fill": "none"')
    // …and the error box is present, and the bare baked-black call is gone
    expect(patched).toContain('vmde-diagram-error__title">Flowchart')
    expect(patched).not.toContain('flowchartObj.drawSVG(item);')
  })

  it('throws (fails the build loudly) if the render-body anchor is gone — version-bump guard', () => {
    expect(() => patchFlowchartError('// unrelated source')).toThrow(
      /fixFlowchartError/,
    )
  })
})

describe('patchDmpInterop (undo CJS default-import interop)', () => {
  // diff-match-patch is CJS whose module.exports IS the constructor; the ES
  // namespace object esbuild builds for `import * as` is not callable, so
  // `new DiffMatchPatch()` throws at runtime and undo breaks (task 20).
  it('the shipped Vditor undo source uses the namespace import + `new` (pre-patch)', () => {
    expect(undoSource).toContain(
      'import * as DiffMatchPatch from "diff-match-patch";',
    )
    expect(undoSource).toContain('new DiffMatchPatch()')
  })

  it('rewrites the namespace import to a default import (constructor callable)', () => {
    const patched = patchDmpInterop(undoSource)
    expect(patched).toContain('import DiffMatchPatch from "diff-match-patch";')
    expect(patched).not.toContain(
      'import * as DiffMatchPatch from "diff-match-patch";',
    )
    // The constructor call site is untouched — only the import shape changes.
    expect(patched).toContain('new DiffMatchPatch()')
  })

  it('throws (fails the build loudly) if the anchor is gone — version-bump guard', () => {
    expect(() => patchDmpInterop('// unrelated source')).toThrow(
      /patchDmpInterop/,
    )
  })

  it('is idempotent-safe: re-running on patched output throws rather than no-oping', () => {
    const once = patchDmpInterop(undoSource)
    expect(() => patchDmpInterop(once)).toThrow(/patchDmpInterop/)
  })
})

describe('patchUndoCaretSplitRestore (task 445 — undo-snapshot caret restore survives the text-node split)', () => {
  // Task 445 "Round 6": Range.insertNode (Undo.addCaret's own wbr-marker insert, called from the
  // ONE-TIME initial undo snapshot) splits a Text startContainer; the pre-cloned `cloneRange` is a
  // LIVE Range, so its boundary auto-adjusts onto the (possibly now-empty) pre-split half — restoring
  // onto it produces a caret with a zero-height client rect (task 439's exact failure, this time
  // caused by Vditor's own undo machinery). See esbuild-shared.mjs's patch comment for the full trace.
  it('the shipped Vditor undo source restores via the stale cloneRange (pre-patch)', () => {
    expect(undoSource).toContain('cloneRange = range.cloneRange();')
    expect(undoSource).toContain('range.insertNode(wbrElement);')
    expect(undoSource).toContain(
      'if (setFocus && cloneRange) {\n            setSelectionFocus(cloneRange);\n        }',
    )
  })

  it('inserts a character-offset capture BEFORE insertNode splits the node', () => {
    const patched = patchUndoCaretSplitRestore(patchDmpInterop(undoSource))
    expect(patched).toContain('function vmdeCaretTextOffset(')
    const captureIdx = patched.indexOf('vmdeCaretOffset = vmdeCaretTextOffset(')
    const insertNodeIdx = patched.indexOf('range.insertNode(wbrElement);')
    expect(captureIdx, 'capture call exists').toBeGreaterThan(-1)
    expect(insertNodeIdx, 'insertNode call exists').toBeGreaterThan(-1)
    // ORDER matters: the offset must be captured against the UNSPLIT DOM, strictly before the
    // mutation that splits it.
    expect(captureIdx).toBeLessThan(insertNodeIdx)
  })

  it('restores via the caret authority bridge, falling back to the original stale-range restore', () => {
    const patched = patchUndoCaretSplitRestore(patchDmpInterop(undoSource))
    expect(patched).toContain(
      'host?.closest("p, h1, h2, h3, h4, h5, h6, li, blockquote, tr, pre, [data-block]")',
    )
    expect(patched).toContain(
      'if (vmdeCaretOffset >= 0 && window.__vmdeRequestCaret) {',
    )
    expect(patched).toContain(
      'window.__vmdeRequestCaret({ textOffset: vmdeCaretOffset });',
    )
    // The original restore is PRESERVED as the fallback (bridge not installed) — not deleted.
    expect(patched).toContain('setSelectionFocus(cloneRange);')
  })

  // Task 708: a collapsed caret whose container is an Element needs no recomputation (insertNode
  // splits no Text node there), so the patch captures the raw endpoint and restores it exactly.
  it('captures a collapsed element-boundary endpoint before insertNode and restores it between the selection and block branches', () => {
    const patched = patchUndoCaretSplitRestore(patchDmpInterop(undoSource))
    const capture = patched.indexOf(
      'vmdeCaretElement = range.collapsed && range.startContainer.nodeType === Node.ELEMENT_NODE && !(range.startOffset <= 1 && (range.startContainer.firstChild as Element | null)?.classList?.contains("vditor-ir__marker")) ? { node: range.startContainer, offset: range.startOffset } : null;',
    )
    const insert = patched.indexOf('range.insertNode(wbrElement);')
    expect(capture, 'element capture line exists').toBeGreaterThan(-1)
    expect(capture).toBeLessThan(insert)
    const selectionRestore = patched.indexOf(
      'window.__vmdeRequestCaret(vmdeCaretSelection);',
    )
    const elementRestore = patched.indexOf(
      '} else if (vmdeCaretElement && window.__vmdeRestoreUndoSnapshotCaret) {',
    )
    const blockRestore = patched.indexOf(
      'window.__vmdeRequestCaret(vmdeCaretBlock);',
    )
    expect(elementRestore, 'element restore branch exists').toBeGreaterThan(-1)
    expect(selectionRestore).toBeLessThan(elementRestore)
    expect(elementRestore).toBeLessThan(blockRestore)
  })

  it('captures a noncollapsed selection before the wbr split and restores both endpoints first', () => {
    const patched = patchUndoCaretSplitRestore(patchDmpInterop(undoSource))
    const capture = patched.indexOf('vmdeCaretSelectionOffsets(')
    const insert = patched.indexOf('range.insertNode(wbrElement);')
    const restore = patched.indexOf(
      'window.__vmdeRequestCaret(vmdeCaretSelection);',
    )
    expect(capture).toBeGreaterThan(-1)
    expect(capture).toBeLessThan(insert)
    expect(restore).toBeGreaterThan(-1)
    expect(restore).toBeLessThan(
      patched.indexOf('window.__vmdeRequestCaret(vmdeCaretBlock);'),
    )
  })

  // Task 613: a whole-document or table-block Range has an endpoint on the editable root, where
  // vmdeCaretBlockOffset has no block to name. That endpoint becomes a raw root `{node, offset}`.
  it('maps an endpoint on the editable root to a raw root node intent', () => {
    const patched = patchUndoCaretSplitRestore(patchDmpInterop(undoSource))
    expect(
      patched.split('vmdeCaretSelectionEndpoint(root, selection.').length - 1,
    ).toBe(2)
    expect(
      patched.split(
        'node === root ? { node: root, offset: offset } : vmdeCaretBlockOffset(root, node, offset)',
      ).length - 1,
    ).toBe(1)
    expect(patched).toContain(
      'let vmdeCaretSelection: {anchor: VmdeCaretEndpoint, focus: VmdeCaretEndpoint} | null = null;',
    )
    // The collapsed captures (tasks 445/487) keep their own unchanged functions.
    expect(patched).toContain(
      'vmdeCaretBlock = vmdeCaretBlockOffset(vditor[vditor.currentMode].element, range.startContainer, range.startOffset);',
    )
  })

  // Task 619 (merged Task 618): the SV newline span keeps its hidden "\n" past the <br>, so a
  // block-relative text offset for an endpoint at (span, 1) falls one character short of it.
  describe('SV newline-span endpoint', () => {
    const captureOffsets = () => {
      const patched = patchUndoCaretSplitRestore(patchDmpInterop(undoSource))
      const prelude = patched.slice(
        patched.indexOf('function vmdeCaretTextOffset('),
        patched.indexOf('class Undo {'),
      )
      const { code } = transformSync(prelude, { loader: 'ts' })
      let selection: Record<string, unknown> = {}
      const capture = new Function(
        'window',
        'document',
        'Node',
        `${code}\nreturn vmdeCaretSelectionOffsets;`,
      )(
        { getSelection: () => selection },
        {
          createRange: () => {
            let end = 0
            return {
              selectNodeContents: () => undefined,
              setEnd: (_node: unknown, offset: number) => {
                end = offset
              },
              // The text before the endpoint stops at the <br>: the hidden "\n" lies past offset 1.
              toString: () => 'x'.repeat(end === 1 ? 11 : end),
            }
          },
        },
        { TEXT_NODE: 3, ELEMENT_NODE: 1 },
      ) as (root: unknown) => unknown
      return (
        root: unknown,
        anchor: [unknown, number],
        focus: [unknown, number],
      ) => {
        selection = {
          isCollapsed: false,
          anchorNode: anchor[0],
          anchorOffset: anchor[1],
          focusNode: focus[0],
          focusOffset: focus[1],
        }
        return capture(root)
      }
    }
    // A root of one block whose last child is the newline span, as in `Select All` of an SV document.
    const build = (rootClass: string) => {
      const root: Record<string, unknown> = {
        classList: { contains: (name: string) => name === rootClass },
      }
      const block: Record<string, unknown> = { parentElement: root }
      block.closest = (selector: string) =>
        selector === '.vditor-ir__marker' ? null : block
      const span = {
        nodeType: 1,
        parentElement: block,
        closest: (selector: string) =>
          selector === '.vditor-ir__marker' ? null : block,
        matches: (selector: string) => selector === 'span[data-type="newline"]',
      }
      Object.assign(root, { contains: () => true, children: [block] })
      return { root, span }
    }

    it('keeps an SV selection focus on the newline span as a raw node endpoint', () => {
      const { root, span } = build('vditor-sv')
      expect(captureOffsets()(root, [root, 0], [span, 1])).toEqual({
        anchor: { node: root, offset: 0 },
        focus: { node: span, offset: 1 },
      })
    })

    it('maps the same span endpoint outside SV exactly as before (block path and text offset)', () => {
      for (const rootClass of ['vditor-ir', 'vditor-wysiwyg']) {
        const { root, span } = build(rootClass)
        expect(captureOffsets()(root, [root, 0], [span, 1])).toEqual({
          anchor: { node: root, offset: 0 },
          focus: { blockPath: [0], offsetInBlock: 11 },
        })
      }
    })
  })

  // Task 609: the capture records which side of a marker/content tie it meant. A DOM position inside
  // a hidden (non-`--pre`) marker carries backward affinity; content and code positions carry none.
  describe('marker affinity (task 609)', () => {
    type Fake = Record<string, unknown>
    const loadCapture = () => {
      const patched = patchUndoCaretSplitRestore(patchDmpInterop(undoSource))
      const prelude = patched.slice(
        patched.indexOf('function vmdeCaretTextOffset('),
        patched.indexOf('class Undo {'),
      )
      const { code } = transformSync(prelude, { loader: 'ts' })
      return new Function(
        'window',
        'document',
        'Node',
        `${code}\nreturn {block: vmdeCaretBlockOffset, selection: vmdeCaretSelectionOffsets};`,
      ) as (
        win: unknown,
        doc: unknown,
        node: unknown,
      ) => {
        block: (root: unknown, node: unknown, offset: number) => unknown
        selection: (root: unknown) => unknown
      }
    }
    const setup = () => {
      let selection: Fake = {}
      const api = loadCapture()(
        { getSelection: () => selection },
        {
          createRange: () => {
            let end = 0
            return {
              selectNodeContents: () => undefined,
              setEnd: (_node: unknown, offset: number) => {
                end = offset
              },
              toString: () => 'x'.repeat(end),
            }
          },
        },
        { TEXT_NODE: 3 },
      )
      const root: Fake = {}
      const block: Fake = { parentElement: root }
      block.closest = () => block
      Object.assign(root, { contains: () => true, children: [block] })
      // A text node whose parent matches `.vditor-ir__marker` carries the given class list.
      const textIn = (markerClasses: string[] | null) => {
        const host: Fake = {
          parentElement: block,
          closest: (selector: string) =>
            selector === '.vditor-ir__marker'
              ? markerClasses
                ? {
                    classList: {
                      contains: (name: string) => markerClasses.includes(name),
                    },
                  }
                : null
              : block,
        }
        return { nodeType: 3, parentElement: host }
      }
      return {
        root,
        textIn,
        block: api.block,
        select: (a: [unknown, number], f: [unknown, number]) => {
          selection = {
            isCollapsed: false,
            anchorNode: a[0],
            anchorOffset: a[1],
            focusNode: f[0],
            focusOffset: f[1],
          }
          return api.selection(root)
        },
      }
    }

    it('records backward affinity for a position inside a non-pre marker', () => {
      const { root, textIn, block } = setup()
      expect(
        block(
          root,
          textIn(['vditor-ir__marker', 'vditor-ir__marker--heading']),
          2,
        ),
      ).toEqual({ blockPath: [0], offsetInBlock: 2, affinity: 'backward' })
      expect(
        block(
          root,
          textIn(['vditor-ir__marker', 'vditor-ir__marker--info']),
          1,
        ),
      ).toEqual({
        blockPath: [0],
        offsetInBlock: 1,
        affinity: 'backward',
      })
    })

    it('records no affinity for content positions and for the editable code in a pre marker', () => {
      const { root, textIn, block } = setup()
      const content = block(root, textIn(null), 2) as Record<string, unknown>
      expect(content).toEqual({ blockPath: [0], offsetInBlock: 2 })
      expect('affinity' in content).toBe(false)
      const code = block(
        root,
        textIn(['vditor-ir__marker', 'vditor-ir__marker--pre']),
        2,
      ) as Record<string, unknown>
      expect(code).toEqual({ blockPath: [0], offsetInBlock: 2 })
      expect('affinity' in code).toBe(false)
    })

    it('selection anchor and focus endpoints each record their own affinity', () => {
      const { textIn, select } = setup()
      const marker = textIn(['vditor-ir__marker', 'vditor-ir__marker--heading'])
      const content = textIn(null)
      expect(select([marker, 2], [content, 4])).toEqual({
        anchor: { blockPath: [0], offsetInBlock: 2, affinity: 'backward' },
        focus: { blockPath: [0], offsetInBlock: 4 },
      })
      expect(select([content, 3], [marker, 1])).toEqual({
        anchor: { blockPath: [0], offsetInBlock: 3 },
        focus: { blockPath: [0], offsetInBlock: 1, affinity: 'backward' },
      })
    })

    it('assigns the affinity in exactly one place, typed on the collapsed capture', () => {
      const patched = patchUndoCaretSplitRestore(patchDmpInterop(undoSource))
      expect(patched.split('.affinity = "backward"').length - 1).toBe(1)
      expect(
        patched.split('let vmdeCaretBlock: VmdeCaretBlock | null = null;')
          .length - 1,
      ).toBe(1)
      expect(patched.split('type VmdeCaretBlock = ').length - 1).toBe(1)
      expect(() => patchUndoCaretSplitRestore(patched)).toThrow(
        /patchUndoCaretSplitRestore/,
      )
    })
  })

  it('every undo anchor the capture patch rewrites matches exactly once in the shipped source', () => {
    const count = (needle: string) => undoSource.split(needle).length - 1
    expect(count('class Undo {')).toBe(1)
    expect(count('let cloneRange: Range;')).toBe(1)
    expect(
      count(
        '                cloneRange = range.cloneRange();\n' +
          '                const wbrElement = document.createElement("span");',
      ),
    ).toBe(1)
    expect(
      count(
        '        if (setFocus && cloneRange) {\n' +
          '            setSelectionFocus(cloneRange);\n' +
          '        }',
      ),
    ).toBe(1)
    const patched = patchUndoCaretSplitRestore(patchDmpInterop(undoSource))
    expect(
      patched.split('function vmdeCaretSelectionEndpoint(').length - 1,
    ).toBe(1)
  })

  it('the patched selection capture keeps root endpoints, mixed endpoints and direction', () => {
    const patched = patchUndoCaretSplitRestore(patchDmpInterop(undoSource))
    const prelude = patched.slice(
      patched.indexOf('function vmdeCaretTextOffset('),
      patched.indexOf('class Undo {'),
    )
    const { code } = transformSync(prelude, { loader: 'ts' })
    const capture = new Function(
      'window',
      'document',
      'Node',
      `${code}\nreturn vmdeCaretSelectionOffsets;`,
    )
    let selection: Record<string, unknown> = {}
    const root: Record<string, unknown> = {}
    const first = { parentElement: root }
    const block: Record<string, unknown> = { parentElement: root }
    block.closest = (selector: string) =>
      selector === '.vditor-ir__marker' ? null : block
    Object.assign(root, { contains: () => true, children: [first, block] })
    const text = { nodeType: 3, parentElement: block }
    const offsets = capture(
      { getSelection: () => selection },
      {
        createRange: () => {
          let end = 0
          return {
            selectNodeContents: () => undefined,
            setEnd: (_node: unknown, offset: number) => {
              end = offset
            },
            toString: () => 'x'.repeat(end),
          }
        },
      },
      { TEXT_NODE: 3 },
    ) as (root: unknown) => unknown
    const select = (
      anchorNode: unknown,
      anchorOffset: number,
      focusNode: unknown,
      focusOffset: number,
    ) => {
      selection = {
        isCollapsed: anchorNode === focusNode && anchorOffset === focusOffset,
        anchorNode,
        anchorOffset,
        focusNode,
        focusOffset,
      }
      return offsets(root)
    }

    expect(select(root, 0, root, 2)).toEqual({
      anchor: { node: root, offset: 0 },
      focus: { node: root, offset: 2 },
    })
    expect(select(root, 2, root, 0)).toEqual({
      anchor: { node: root, offset: 2 },
      focus: { node: root, offset: 0 },
    })
    expect(select(root, 0, text, 3)).toEqual({
      anchor: { node: root, offset: 0 },
      focus: { blockPath: [1], offsetInBlock: 3 },
    })
    expect(select(root, 1, root, 1)).toBeNull()
  })

  it('leaves the rest of addCaret (marker creation, diff/clone, marker removal) untouched', () => {
    const patched = patchUndoCaretSplitRestore(patchDmpInterop(undoSource))
    expect(patched).toContain('wbrElement.className = "vditor-wbr";')
    expect(patched).toContain(
      'const cloneElement = vditor[vditor.currentMode].element.cloneNode(true) as HTMLElement;',
    )
    expect(patched).toContain(
      'vditor[vditor.currentMode].element.querySelectorAll(".vditor-wbr").forEach((item) => {',
    )
  })

  it('does not restore either caret path while a live VMDE toolbar owns focus', () => {
    const patched = patchUndoCaretSplitRestore(patchDmpInterop(undoSource))
    expect(patched).toContain(
      'let vmdeToolbarOwnsFocus = false; // task 553 More keyboard focus',
    )
    expect(patched).toContain(
      'vmdeToolbarOwnsFocus = !!(vditor.toolbar?.element?.contains(document.activeElement));',
    )
    expect(patched).toContain(
      'if (setFocus && cloneRange && !vmdeToolbarOwnsFocus) {',
    )
    expect(patched).toContain('window.__vmdeRequestCaret(vmdeCaretSelection);')
    expect(patched).toContain('setSelectionFocus(cloneRange);')
  })

  it('throws (fails the build loudly) if the source is unrelated — version-bump guard', () => {
    expect(() => patchUndoCaretSplitRestore('// unrelated source')).toThrow(
      /patchUndoCaretSplitRestore/,
    )
  })

  it('names WHICH anchor drifted when only one of the four goes missing', () => {
    // Delete just the restore anchor's exact text (leave the other three intact) — confirms the
    // per-anchor loop attributes the failure precisely instead of one generic message for all four.
    const oneAnchorGone = undoSource.replace(
      'if (setFocus && cloneRange) {\n            setSelectionFocus(cloneRange);\n        }',
      'if (setFocus && cloneRange) { /* anchor removed for this test */ }',
    )
    expect(() => patchUndoCaretSplitRestore(oneAnchorGone)).toThrow(/restore/)
  })

  it('is idempotent-safe: re-running on patched output throws rather than no-oping', () => {
    const once = patchUndoCaretSplitRestore(patchDmpInterop(undoSource))
    expect(() => patchUndoCaretSplitRestore(once)).toThrow(
      /patchUndoCaretSplitRestore/,
    )
  })

  it('is chained with patchDmpInterop in the registry for this one file', () => {
    const entry = VDITOR_TS_PATCHES.find((e) =>
      e.file.test('vditor/src/ts/undo/index.ts'),
    )
    expect(entry, 'a registry entry matches undo/index.ts').toBeDefined()
    const patched = entry!.transform(undoSource, 'vditor/src/ts/undo/index.ts')
    // Both patches bit in the ONE chained transform.
    expect(patched).toContain('import DiffMatchPatch from "diff-match-patch";')
    expect(patched).toContain(
      'window.__vmdeRequestCaret({ textOffset: vmdeCaretOffset });',
    )
  })

  // Task 733 / 012-21 (D-13 design 13.14): `insertNode` on a collapsed live Range moves its end past
  // the marker, and removing the marker does not collapse it again. The first-key snapshot runs
  // without `setFocus`, so nothing restores it: a table cell Enter then inserted its br into that open
  // range and the next checkpoint wrote the caret back before the br. The patch collapses a caret
  // capture right after the marker insert; a selection keeps its range.
  describe('a caret capture leaves the live Range collapsed', () => {
    const COLLAPSE = 'if (cloneRange.collapsed) range.collapse(true)'
    const patched = () =>
      patchUndoCaretSplitRestore(patchDmpInterop(undoSource))
    const addCaretOf = (code: string) => {
      const match = /\n {4}private addCaret\(/.exec(code)
      if (!match) throw new Error('addCaret not found')
      const start = match.index + 1
      const end = code.indexOf('\n    }\n', start)
      return code.slice(start, end + '\n    }\n'.length)
    }
    const { JSDOM } = require('jsdom')
    // Runs the patched addCaret without `setFocus` (the first-key snapshot) on a one-cell table.
    const run = (start: number, end: number) => {
      const dom = new JSDOM(
        '<!doctype html><div id="root"><table><tbody><tr><td>cellA</td></tr></tbody></table></div>',
      )
      const { document, Node } = dom.window
      const root = document.getElementById('root') as HTMLElement
      const text = root.querySelector('td')?.firstChild as Text
      const selection = dom.window.getSelection() as Selection
      const range = document.createRange()
      range.setStart(text, start)
      range.setEnd(text, end)
      selection.removeAllRanges()
      selection.addRange(range)
      const code = patched()
      // The capture helpers the patch adds before the class.
      const prelude = code.slice(
        code.indexOf('function vmdeCaretTextOffset('),
        code.indexOf('class Undo {'),
      )
      const { code: js } = transformSync(
        `${prelude}\nclass T {\n${addCaretOf(code)}}\nreturn T;`,
        { loader: 'ts' },
      )
      const T = new Function(
        'getSelection',
        'setSelectionFocus',
        'document',
        'Node',
        'window',
        js,
      )(
        () => selection,
        () => undefined,
        document,
        Node,
        dom.window,
      )
      new T().addCaret({ currentMode: 'ir', ir: { element: root } })
      return { selection, root }
    }

    it('adds the collapse once, right after the marker insert', () => {
      const code = patched()
      expect(code.split(COLLAPSE).length - 1).toBe(1)
      expect(code).toMatch(
        /range\.insertNode\(wbrElement\);\s*if \(cloneRange\.collapsed\) range\.collapse\(true\)/,
      )
      // The capture anchors are still found once each in the patched source.
      expect(code.split('cloneRange = range.cloneRange();').length - 1).toBe(1)
      expect(code.split('range.insertNode(wbrElement);').length - 1).toBe(1)
    })

    it('keeps a collapsed caret collapsed after the marker insert and removal', () => {
      const { selection, root } = run(3, 3)
      expect(root.querySelector('.vditor-wbr')).toBeNull()
      expect(selection.isCollapsed).toBe(true)
      expect(selection.toString()).toBe('')
    })

    it('leaves a non-collapsed selection as it is', () => {
      const { selection } = run(1, 3)
      expect(selection.isCollapsed).toBe(false)
      expect(selection.toString()).toBe('el')
    })
  })
})

describe('patchUndoRestoreCaretFallback (task 597 — restore without a usable caret marker)', () => {
  const R1 =
    '        this[vditor.currentMode].lastText = text;\n' +
    '        vditor[vditor.currentMode].element.innerHTML = text;'
  const R2 =
    '        if (!vditor[vditor.currentMode].element.querySelector("wbr")) {'
  const R3 =
    '            const range = getSelection().getRangeAt(0);\n' +
    '            range.setEndBefore(vditor[vditor.currentMode].element);\n' +
    '            range.collapse(false);'
  const count = (code: string, needle: string) => code.split(needle).length - 1
  const chained = () =>
    patchUndoRestoreCaretFallback(
      patchUndoCaretSplitRestore(patchDmpInterop(undoSource)),
    )
  const renderDiff = (code: string) =>
    code.slice(
      code.indexOf('private renderDiff('),
      code.indexOf('private resetStack('),
    )

  it('each anchor appears exactly once in the shipped Vditor undo source (pre-patch)', () => {
    expect(count(undoSource, R1)).toBe(1)
    expect(count(undoSource, R2)).toBe(1)
    expect(count(undoSource, R3)).toBe(1)
  })

  it('captures before both destructive assignments, from the pre-Undo lastText and isRedo', () => {
    const body = renderDiff(chained())
    const capture = body.indexOf('vmdeRestoreBridge?.capture(')
    expect(capture).toBeGreaterThan(
      body.indexOf('text = this.dmp.patch_apply(state'),
    )
    expect(capture).toBeLessThan(
      body.indexOf('this[vditor.currentMode].lastText = text;'),
    )
    expect(capture).toBeLessThan(
      body.indexOf('vditor[vditor.currentMode].element.innerHTML = text;'),
    )
    expect(body).toContain(
      '        const vmdeRestoreCapture = vmdeRestoreBridge?.capture(\n' +
        '            vditor[vditor.currentMode].element,\n' +
        '            this[vditor.currentMode].lastText,\n' +
        '            text,\n' +
        '            isRedo,\n' +
        '        );',
    )
  })

  it('admits the marker through the bridge, keeping the original test without it', () => {
    const body = renderDiff(chained())
    expect(body).toContain(
      'vmdeRestoreBridge.usableMarker(vditor[vditor.currentMode].element)',
    )
    expect(body).toContain(
      ': vditor[vditor.currentMode].element.querySelector("wbr"))) {',
    )
    expect(count(body, R2)).toBe(0)
    // The usable-marker branch stays upstream.
    expect(body).toContain(
      'setRangeByWbr(\n                vditor[vditor.currentMode].element, vditor[vditor.currentMode].element.ownerDocument.createRange());\n            scrollCenter(vditor);',
    )
  })

  it('runs the upstream collapse only when the bridge did not restore and a range exists', () => {
    const body = renderDiff(chained())
    const guard = body.indexOf(
      'if (!(vmdeRestoreCapture && vmdeRestoreBridge.restore(vmdeRestoreCapture)) &&\n' +
        '                (getSelection()?.rangeCount ?? 0) > 0) {',
    )
    const getRange = body.indexOf('getSelection().getRangeAt(0)')
    expect(guard).toBeGreaterThan(-1)
    expect(getRange).toBeGreaterThan(guard)
    // No unguarded getRangeAt can throw before execAfterRender.
    expect(count(body, 'getRangeAt(')).toBe(1)
    expect(getRange).toBeLessThan(body.indexOf('execAfterRender(vditor, {'))
    expect(body.indexOf('renderToc(vditor);')).toBeLessThan(
      body.indexOf('execAfterRender(vditor, {'),
    )
    expect(body.indexOf('execAfterRender(vditor, {')).toBeLessThan(
      body.indexOf('highlightToolbar(vditor);'),
    )
  })

  it('the guarded no-range branch completes renderDiff without throwing', () => {
    const body = chained()
    const start = body.indexOf(
      '        // Task 597 (VMDE patch): a marker at the root',
    )
    const end = body.indexOf('        } else {\n            setRangeByWbr(')
    const branch = `${body.slice(start, end)}        }`
    const { code } = transformSync(branch, { loader: 'ts' })
    const run = (bridge: unknown, rangeCount: number) => {
      const calls: string[] = []
      const element = { querySelector: () => null }
      new Function(
        'vditor',
        'vmdeRestoreBridge',
        'vmdeRestoreCapture',
        'getSelection',
        code,
      )(
        { currentMode: 'ir', ir: { element } },
        bridge,
        bridge ? {} : undefined,
        () => ({
          rangeCount,
          getRangeAt: () => {
            calls.push('getRangeAt')
            return {
              setEndBefore: () => calls.push('setEndBefore'),
              collapse: () => calls.push('collapse'),
            }
          },
        }),
      )
      return calls
    }
    expect(run(undefined, 0)).toEqual([])
    expect(run(undefined, 1)).toEqual([
      'getRangeAt',
      'setEndBefore',
      'collapse',
    ])
    const handled = { usableMarker: () => false, restore: () => true }
    expect(run(handled, 1)).toEqual([])
    const unhandled = { usableMarker: () => false, restore: () => false }
    expect(run(unhandled, 0)).toEqual([])
    expect(run(unhandled, 1)).toEqual([
      'getRangeAt',
      'setEndBefore',
      'collapse',
    ])
  })

  it('leaves addCaret and the Tasks 445/487/553 snapshot capture byte-for-byte unchanged', () => {
    const before = patchUndoCaretSplitRestore(patchDmpInterop(undoSource))
    const after = chained()
    const addCaret = (code: string) =>
      code.slice(code.indexOf('private addCaret('))
    expect(addCaret(after)).toBe(addCaret(before))
    const prelude = (code: string) =>
      code.slice(0, code.indexOf('private renderDiff('))
    expect(prelude(after)).toBe(prelude(before))
  })

  it.each([
    ['R1', R1],
    ['R2', R2],
    ['R3', R3],
  ])('throws naming %s when its anchor is missing', (label, anchor) => {
    expect(() =>
      patchUndoRestoreCaretFallback(undoSource.replace(anchor, '/* gone */')),
    ).toThrow(
      new RegExp(
        `patchUndoRestoreCaretFallback: expected 1 ${label} anchor.*found 0`,
      ),
    )
  })

  it.each([
    ['R1', R1],
    ['R2', R2],
    ['R3', R3],
  ])('throws naming %s when its anchor is duplicated', (label, anchor) => {
    expect(() =>
      patchUndoRestoreCaretFallback(`${undoSource}\n${anchor}\n`),
    ).toThrow(
      new RegExp(
        `patchUndoRestoreCaretFallback: expected 1 ${label} anchor.*found 2`,
      ),
    )
  })

  it('throws instead of applying itself twice', () => {
    expect(() => patchUndoRestoreCaretFallback(chained())).toThrow(
      /patchUndoRestoreCaretFallback: .*already patched/,
    )
  })

  it('the registry entry chains DMP interop, the Tasks 445/487/553/613 capture and this fallback', () => {
    const entry = VDITOR_TS_PATCHES.find((e) =>
      e.file.test('vditor/src/ts/undo/index.ts'),
    )
    const patched = entry!.transform(undoSource, 'vditor/src/ts/undo/index.ts')
    // Task 598's seed is chained last (its own describe below pins it).
    // Task 004's unit engine hand-over is the outermost patch (its own describe pins it).
    expect(patched).toBe(
      patchUndoUnitEngine(
        patchUndoBlockScopedRestore(
          patchUndoFirstPositionResync(
            patchUndoPendingDiagramReset(patchUndoSeedBaseline(chained())),
          ),
        ),
      ),
    )
    expect(patched).toContain('import DiffMatchPatch from "diff-match-patch";')
    expect(patched).toContain('window.__vmdeRequestCaret(vmdeCaretSelection);')
    expect(patched).toContain(
      'window.__vmdeRequestCaret({ textOffset: vmdeCaretOffset });',
    )
    expect(patched).toContain('function vmdeCaretSelectionEndpoint(')
    expect(patched).toContain('vmdeRestoreBridge.restore(vmdeRestoreCapture)')
    expect(() => transformSync(patched, { loader: 'ts' })).not.toThrow()
  })
})

describe('patchUndoSeedBaseline (task 598 — the first edit after opening is undoable)', () => {
  const ADD = '    public addToUndoStack(vditor: IVditor) {'
  const FIRST =
    '    public recordFirstPosition(vditor: IVditor, event: KeyboardEvent) {\n' +
    '        if (getSelection().rangeCount === 0) {\n' +
    '            return;\n' +
    '        }'
  const count = (code: string, needle: string) => code.split(needle).length - 1
  const before597 = () =>
    patchUndoRestoreCaretFallback(
      patchUndoCaretSplitRestore(patchDmpInterop(undoSource)),
    )
  const chained = () => patchUndoSeedBaseline(before597())
  const method = (code: string, name: string) => {
    const match = new RegExp(`\\n    (?:public|private) ${name}\\(`).exec(code)
    if (!match) throw new Error(`method ${name} not found`)
    const start = match.index + 1
    const end = code.indexOf('\n    }\n', start)
    return code.slice(start, end + '\n    }\n'.length)
  }
  // Compile the patched method(s) into a bare class so their runtime semantics can be driven with
  // stubs. `clearTimeout`, `getSelection`, `document` and the upstream browser checks are injected.
  const compile = (code: string, names: string[], fields: string[]) => {
    // The patch inserts its fields too; each must be present once in the patched source.
    for (const field of fields) expect(count(code, field)).toBe(1)
    const body = names.map((name) => method(code, name)).join('\n')
    const { code: js } = transformSync(
      `class T {\n${fields.map((f) => `    ${f}`).join('\n')}\n${body}}\nreturn T;`,
      { loader: 'ts' },
    )
    return (deps: Record<string, unknown>) =>
      new Function(...Object.keys(deps), js)(...Object.values(deps))
  }

  it('each anchor appears exactly once in the shipped Vditor undo source (pre-patch)', () => {
    expect(count(undoSource, ADD)).toBe(1)
    expect(count(undoSource, FIRST)).toBe(1)
    // The upstream gap this task closes: the first-position rewrite needs a one-entry stack.
    expect(undoSource).toContain(
      'if (this[vditor.currentMode].undoStack.length !== 1 ||',
    )
  })

  it('inserts the method exactly once, immediately before addToUndoStack', () => {
    const patched = chained()
    expect(
      count(
        patched,
        'public vmdeSeedBaseline(vditor: IVditor, event?: Event): boolean {',
      ),
    ).toBe(1)
    expect(count(patched, 'public vmdeHeldTimer: number | undefined;')).toBe(1)
    expect(count(patched, 'public vmdeSeedEvent: Event | undefined;')).toBe(1)
    const seed = patched.indexOf('public vmdeSeedBaseline(')
    expect(seed).toBeLessThan(patched.indexOf(ADD))
    expect(count(patched.slice(seed, patched.indexOf(ADD)), 'public ')).toBe(1)
  })

  it('refuses a nonempty or held history before it cancels a timer or captures the DOM', () => {
    const body = method(chained(), 'vmdeSeedBaseline')
    const refuse = body.indexOf(
      'if (state.undoStack.length > 0 || state.redoStack.length > 0) {',
    )
    const held = body.indexOf('timer === this.vmdeHeldTimer')
    const cancel = body.indexOf('clearTimeout(timer);')
    const capture = body.indexOf('this.addCaret(vditor);')
    expect(refuse).toBeGreaterThan(-1)
    expect(held).toBeGreaterThan(refuse)
    expect(cancel).toBeGreaterThan(held)
    expect(capture).toBeGreaterThan(cancel)
    expect(body).toContain(
      'mode === "wysiwyg" ? vditor.wysiwyg.afterRenderTimeoutId : vditor[mode].processTimeoutId',
    )
    // One internal snapshot: no checkpoint, publication, serialization, history reset or toolbar.
    for (const forbidden of [
      'addToUndoStack',
      'options.input',
      'getValue',
      'getMarkdown',
      'clearStack',
      'resetStack',
      'hasUndo',
      'Toolbar',
      'this.undo(',
      'this.redo(',
      'setSelectionFocus',
    ])
      expect(body).not.toContain(forbidden)
  })

  it('seeds at the first key right after the zero-range guard, never during composition', () => {
    const body = method(chained(), 'recordFirstPosition')
    const guard = body.indexOf('if (getSelection().rangeCount === 0) {')
    const seed = body.indexOf(
      '(this.vmdeSeedBaseline(vditor, event) || this.vmdeSeedEvent === event)',
    )
    const oneEntry = body.indexOf(
      'if (this[vditor.currentMode].undoStack.length !== 1 ||',
    )
    expect(guard).toBeGreaterThan(-1)
    expect(seed).toBeGreaterThan(guard)
    expect(seed).toBeLessThan(oneEntry)
    const hook = body.slice(guard, oneEntry)
    expect(hook).toContain('event.isComposing')
    expect(hook).toContain('event.keyCode === 229')
    expect(hook).toContain(
      'document.documentElement.hasAttribute("data-vmde-composing")',
    )
  })

  describe('runtime semantics of the patched methods', () => {
    function makeUndo(mode: 'ir' | 'wysiwyg' | 'sv') {
      const calls: string[] = []
      const elements = {
        ir: { id: 'ir', nodeType: 1 },
        wysiwyg: { id: 'wysiwyg', nodeType: 1 },
        sv: { id: 'sv', nodeType: 1 },
      }
      const selection = {
        rangeCount: 1,
        anchorNode: { id: 'text', nodeType: 3 } as unknown,
        anchorOffset: 0,
        focusNode: { id: 'text', nodeType: 3 } as unknown,
        focusOffset: 3,
        setBaseAndExtent: (...args: unknown[]) =>
          calls.push(
            `setBaseAndExtent:${args.map((a: any) => a?.id ?? a).join(',')}`,
          ),
      }
      const T = compile(
        chained(),
        ['vmdeSeedBaseline', 'recordFirstPosition'],
        [
          'public vmdeHeldTimer: number | undefined;',
          'public vmdeSeedEvent: Event | undefined;',
        ],
      )({
        clearTimeout: (id: unknown) => calls.push(`clear:${id}`),
        getSelection: () => selection,
        Node: { TEXT_NODE: 3 },
        document: {
          documentElement: {
            hasAttribute: (name: string) => calls.includes(`flag:${name}`),
          },
        },
        isFirefox: () => false,
        isSafari: () => false,
      })
      const undo = new T()
      undo.dmp = {
        diff_main: (a: string, b: string, lines: boolean) => [
          'diff',
          a,
          b,
          lines,
        ],
        patch_make: (a: string, b: string, diff: unknown) => [
          { diffs: [[-1, a]], made: [b, diff] },
        ],
      }
      undo.addCaret = (_vditor: unknown, setFocus?: boolean) => {
        calls.push(`addCaret:${setFocus ?? 'default'}`)
        return '<p>a<wbr>b</p>'
      }
      for (const m of ['ir', 'wysiwyg', 'sv'])
        undo[m] = { undoStack: [], redoStack: [], lastText: '', hasUndo: false }
      const vditor = {
        currentMode: mode,
        ir: { processTimeoutId: 11, element: elements.ir },
        wysiwyg: { afterRenderTimeoutId: 22, element: elements.wysiwyg },
        sv: { processTimeoutId: 33, element: elements.sv },
      }
      return { undo, vditor, calls, selection, elements }
    }

    it('writes element endpoints again after the marker capture, and only those', () => {
      const { undo, vditor, calls, selection, elements } = makeUndo('ir')
      selection.anchorNode = elements.ir
      selection.focusNode = elements.ir
      selection.focusOffset = 4
      expect(undo.vmdeSeedBaseline(vditor)).toBe(true)
      expect(calls).toEqual([
        'clear:11',
        'addCaret:default',
        'setBaseAndExtent:ir,0,ir,4',
      ])
      // One element endpoint is enough, and the anchor/focus order is kept.
      const other = makeUndo('wysiwyg')
      other.selection.focusNode = other.elements.wysiwyg
      other.undo.vmdeSeedBaseline(other.vditor)
      expect(other.calls.at(-1)).toBe('setBaseAndExtent:text,0,wysiwyg,3')
    })

    it.each([
      ['ir', 11],
      ['wysiwyg', 22],
      ['sv', 33],
    ] as const)(
      '%s: an empty history takes one snapshot and cancels timer %d',
      (mode, timer) => {
        const { undo, vditor, calls } = makeUndo(mode)
        expect(undo.vmdeSeedBaseline(vditor)).toBe(true)
        expect(calls).toEqual([`clear:${timer}`, 'addCaret:default'])
        expect(undo[mode].undoStack).toEqual([
          [
            {
              diffs: [[-1, '<p>a<wbr>b</p>']],
              made: ['', ['diff', '<p>a<wbr>b</p>', '', true]],
            },
          ],
        ])
        expect(undo[mode].lastText).toBe('<p>a<wbr>b</p>')
        expect(undo[mode].hasUndo).toBe(false)
        expect(undo[mode].redoStack).toEqual([])
        for (const other of ['ir', 'wysiwyg', 'sv'].filter((m) => m !== mode))
          expect(undo[other]).toEqual({
            undoStack: [],
            redoStack: [],
            lastText: '',
            hasUndo: false,
          })
        // Once.
        expect(undo.vmdeSeedBaseline(vditor)).toBe(false)
        expect(undo[mode].undoStack).toHaveLength(1)
      },
    )

    it('admits an empty patch list as the snapshot', () => {
      const { undo, vditor } = makeUndo('ir')
      undo.dmp.patch_make = () => []
      expect(undo.vmdeSeedBaseline(vditor)).toBe(true)
      expect(undo.ir.undoStack).toEqual([[]])
    })

    it.each([
      ['undo only', ['undoStack']],
      ['redo only', ['redoStack']],
      ['both', ['undoStack', 'redoStack']],
    ])(
      'refuses a %s history without cancelling or capturing',
      (_label, stacks) => {
        const { undo, vditor, calls } = makeUndo('ir')
        for (const stack of stacks) undo.ir[stack].push([])
        expect(undo.vmdeSeedBaseline(vditor)).toBe(false)
        expect(calls).toEqual([])
      },
    )

    // Task 601: the cancelled render callback can no longer be drained before a history call.
    it.each(['ir', 'wysiwyg', 'sv'] as const)(
      '%s: a seed retires the pending after-render record it cancels',
      (mode) => {
        const { undo, vditor } = makeUndo(mode)
        ;(vditor[mode] as Record<string, unknown>).vmdeAfterRender = {}
        expect(undo.vmdeSeedBaseline(vditor)).toBe(true)
        expect(
          (vditor[mode] as Record<string, unknown>).vmdeAfterRender,
        ).toBeUndefined()
      },
    )

    it('a refused seed keeps the pending after-render record', () => {
      const { undo, vditor } = makeUndo('ir')
      const record = {}
      ;(vditor.ir as Record<string, unknown>).vmdeAfterRender = record
      undo.ir.undoStack.push([])
      expect(undo.vmdeSeedBaseline(vditor)).toBe(false)
      expect((vditor.ir as Record<string, unknown>).vmdeAfterRender).toBe(
        record,
      )
    })

    it('refuses while the pending timer is the held IME publication timer', () => {
      const { undo, vditor, calls } = makeUndo('wysiwyg')
      undo.vmdeHeldTimer = 22
      expect(undo.vmdeSeedBaseline(vditor)).toBe(false)
      expect(calls).toEqual([])
      // A later timer (the held one ran or was replaced) is no longer held.
      vditor.wysiwyg.afterRenderTimeoutId = 23
      expect(undo.vmdeSeedBaseline(vditor)).toBe(true)
    })

    it('recordFirstPosition returns after a successful seed, before the upstream rewrite', () => {
      const { undo, vditor, calls } = makeUndo('ir')
      undo.recordFirstPosition(vditor, { key: 'x', keyCode: 88 })
      expect(calls).toEqual(['clear:11', 'addCaret:default'])
      // The stack now has one entry; the next key takes the upstream first-position path, which
      // re-captures the caret (its own addCaret call) and rewrites only a matching entry.
      undo.recordFirstPosition(vditor, { key: 'y', keyCode: 89 })
      expect(calls).toEqual([
        'clear:11',
        'addCaret:default',
        'addCaret:default',
      ])
    })

    it('recordFirstPosition skips its rewrite for a keydown VMDE already seeded', () => {
      const { undo, vditor, calls } = makeUndo('ir')
      const keydown = { key: 'Delete', keyCode: 46 }
      expect(undo.vmdeSeedBaseline(vditor, keydown)).toBe(true)
      expect(undo.vmdeSeedEvent).toBe(keydown)
      undo.recordFirstPosition(vditor, keydown)
      // One marker capture only: the seed's.
      expect(calls).toEqual(['clear:11', 'addCaret:default'])
      // Another keydown takes the upstream rewrite as before.
      undo.recordFirstPosition(vditor, { key: 'x', keyCode: 88 })
      expect(calls).toEqual([
        'clear:11',
        'addCaret:default',
        'addCaret:default',
      ])
    })

    it.each([
      ['isComposing', { key: 'a', isComposing: true }],
      ['keyCode 229', { key: 'Process', keyCode: 229 }],
    ])(
      'recordFirstPosition takes no seed during composition (%s)',
      (_label, event) => {
        const { undo, vditor, calls } = makeUndo('ir')
        undo.recordFirstPosition(vditor, event)
        expect(undo.ir.undoStack).toEqual([])
        expect(calls).toEqual([])
      },
    )

    it('recordFirstPosition takes no seed while VMDE flags a composition', () => {
      const { undo, vditor, calls } = makeUndo('sv')
      calls.push('flag:data-vmde-composing')
      undo.recordFirstPosition(vditor, { key: 'a', keyCode: 65 })
      expect(undo.sv.undoStack).toEqual([])
    })
  })

  it('throws instead of applying itself twice', () => {
    expect(() => patchUndoSeedBaseline(chained())).toThrow(
      /patchUndoSeedBaseline: .*already patched/,
    )
  })

  it.each([
    ['addToUndoStack', ADD],
    ['recordFirstPosition', FIRST],
  ])('throws naming %s when its anchor is missing', (label, anchor) => {
    expect(() =>
      patchUndoSeedBaseline(undoSource.replace(anchor, '/* gone */')),
    ).toThrow(
      new RegExp(`patchUndoSeedBaseline: expected 1 ${label} anchor.*found 0`),
    )
  })

  it.each([
    ['addToUndoStack', ADD],
    ['recordFirstPosition', FIRST],
  ])('throws naming %s when its anchor is duplicated', (label, anchor) => {
    expect(() => patchUndoSeedBaseline(`${undoSource}\n${anchor}\n`)).toThrow(
      new RegExp(`patchUndoSeedBaseline: expected 1 ${label} anchor.*found 2`),
    )
  })

  it('leaves the DMP, Tasks 445/487/553/613 and 597 changes byte-for-byte unchanged', () => {
    const before = before597()
    const after = chained()
    for (const name of [
      'addToUndoStack',
      'addCaret',
      'renderDiff',
      'undo',
      'redo',
    ])
      expect(method(after, name)).toBe(method(before, name))
    const tail = (code: string) =>
      code.slice(code.indexOf('    public addToUndoStack('))
    expect(tail(after)).toBe(tail(before))
    const head = (code: string) =>
      code.slice(0, code.indexOf('    public recordFirstPosition('))
    expect(head(after)).toBe(head(before))
  })

  it('the registry entry chains DMP interop, Tasks 445/487/553/613, 597 and this seed', () => {
    const entry = VDITOR_TS_PATCHES.find((e) =>
      e.file.test('vditor/src/ts/undo/index.ts'),
    )
    const patched = entry!.transform(undoSource, 'vditor/src/ts/undo/index.ts')
    // Task 623's pending-diagram reset is chained last (its own describe pins it).
    expect(patched).toBe(
      patchUndoUnitEngine(
        patchUndoBlockScopedRestore(
          patchUndoFirstPositionResync(patchUndoPendingDiagramReset(chained())),
        ),
      ),
    )
    expect(patched).toContain('import DiffMatchPatch from "diff-match-patch";')
    expect(patched).toContain('window.__vmdeRequestCaret(vmdeCaretSelection);')
    expect(patched).toContain('vmdeRestoreBridge.restore(vmdeRestoreCapture)')
    expect(patched).toContain('this.vmdeSeedBaseline(vditor, event)')
    expect(() => transformSync(patched, { loader: 'ts' })).not.toThrow()
  })
})

describe('patchAfterRenderRecord (Task 601 — a pending checkpoint can be drained before history)', () => {
  const sources = {
    ir: irProcessSource,
    wysiwyg: afterRenderEventSource,
    sv: svProcessSource,
  } as const
  const files = {
    ir: 'vditor/src/ts/ir/process.ts',
    wysiwyg: 'vditor/src/ts/wysiwyg/afterRenderEvent.ts',
    sv: 'vditor/src/ts/sv/process.ts',
  } as const
  const count = (code: string, needle: string) => code.split(needle).length - 1
  const registry = (mode: keyof typeof files) => {
    const entries = VDITOR_TS_PATCHES.filter((e) => e.file.test(files[mode]))
    expect(entries).toHaveLength(1)
    return entries[0].transform(sources[mode], files[mode])
  }
  // The helper as shipped, compiled on its own: what natural expiry and a VMDE drain call.
  const helper = (code: string) => {
    const start = code.indexOf('const vmdeArmAfterRender =')
    const end = code.indexOf('\n};\n', start) + '\n};\n'.length
    const { code: js } = transformSync(
      `${code.slice(start, end)}\nreturn vmdeArmAfterRender;`,
      { loader: 'ts' },
    )
    return (window: unknown) => new Function('window', js)(window)
  }

  it.each(['ir', 'wysiwyg', 'sv'] as const)(
    '%s: each anchor appears exactly once in the shipped source',
    (mode) => {
      const [, exportAnchor, timerAnchor] = AFTER_RENDER_RECORD_ANCHORS[mode]
      expect(count(sources[mode], exportAnchor)).toBe(1)
      expect(count(sources[mode], timerAnchor)).toBe(1)
    },
  )

  it.each(['ir', 'wysiwyg', 'sv'] as const)(
    '%s: the registry entry names the timer callback and keeps its body, flags and delay',
    (mode) => {
      const patched = registry(mode)
      const owner = AFTER_RENDER_RECORD_ANCHORS[mode][3]
      expect(count(patched, 'const vmdeArmAfterRender =')).toBe(1)
      expect(
        count(patched, `vmdeArmAfterRender(${owner}, options, () => {`),
      ).toBe(1)
      expect(patched).not.toContain(AFTER_RENDER_RECORD_ANCHORS[mode][2].trim())
      expect(patched).toContain('}, vditor.options.undoDelay);')
      // Undoing only this patch gives back exactly the other transforms' output.
      const start = patched.indexOf('// Task 601 (VMDE patch)')
      const end = patched.indexOf('\n};\n\n', start) + '\n};\n\n'.length
      const unpatched = (patched.slice(0, start) + patched.slice(end)).replace(
        `vmdeArmAfterRender(${owner}, options, () => {`,
        'window.setTimeout(() => {',
      )
      expect(unpatched).not.toContain('vmdeArmAfterRender')
      expect(
        patchAfterRenderRecord(unpatched, ...AFTER_RENDER_RECORD_ANCHORS[mode]),
      ).toBe(patched)
      expect(() => transformSync(patched, { loader: 'ts' })).not.toThrow()
    },
  )

  it('throws on a second application, a missing anchor or a duplicated anchor', () => {
    const anchors = AFTER_RENDER_RECORD_ANCHORS.ir
    const once = patchAfterRenderRecord(irProcessSource, ...anchors)
    expect(() => patchAfterRenderRecord(once, ...anchors)).toThrow(
      /already patched/,
    )
    for (const [label, anchor] of [
      ['export', anchors[1]],
      ['timer', anchors[2]],
    ]) {
      expect(() =>
        patchAfterRenderRecord(
          irProcessSource.replace(anchor, '/* gone */'),
          ...anchors,
        ),
      ).toThrow(new RegExp(`expected 1 ${label} anchor.*found 0`))
      expect(() =>
        patchAfterRenderRecord(`${irProcessSource}\n${anchor}\n`, ...anchors),
      ).toThrow(new RegExp(`expected 1 ${label} anchor.*found 2`))
    }
  })

  describe('runtime semantics of the record', () => {
    function fakeWindow() {
      const timers = new Map<number, () => void>()
      let next = 0
      return {
        timers,
        setTimeout: (fn: () => void) => {
          next += 1
          timers.set(next, fn)
          return next
        },
        fire: (id: number) => {
          const fn = timers.get(id)
          timers.delete(id)
          fn?.()
        },
      }
    }
    const arm = helper(registry('ir'))

    it('natural expiry runs the body once and retires the record', () => {
      const win = fakeWindow()
      const owner: Record<string, any> = {}
      const options = {
        enableAddUndoStack: true,
        enableHint: false,
        enableInput: true,
      }
      const body: string[] = []
      const timer = arm(win)(owner, options, () => body.push('body'), 800)
      expect(owner.vmdeAfterRender).toMatchObject({ options, timer })
      win.fire(timer)
      expect(body).toEqual(['body'])
      expect(owner.vmdeAfterRender).toBeUndefined()
    })

    it('a replaced record survives the older callback, and a drained record runs once', () => {
      const win = fakeWindow()
      const owner: Record<string, any> = {}
      const flags = {
        enableAddUndoStack: true,
        enableHint: false,
        enableInput: true,
      }
      const body: string[] = []
      const first = arm(win)(owner, flags, () => body.push('first'), 800)
      const firstRecord = owner.vmdeAfterRender
      arm(win)(owner, flags, () => body.push('second'), 800)
      const second = owner.vmdeAfterRender
      // The older body still runs only if its timer fires (upstream clears it before re-arming).
      firstRecord.run()
      expect(owner.vmdeAfterRender).toBe(second)
      // A drain: retire, cancel, run. The cancelled timer never runs the body again.
      owner.vmdeAfterRender = undefined
      win.timers.delete(second.timer)
      second.run()
      expect(body).toEqual(['first', 'second'])
      expect(win.timers.has(first)).toBe(true)
    })
  })
})

describe('?v= cache-buster patches (185/3c — no silent skips)', () => {
  const smilesSource = read(
    '../../media-src/node_modules/vditor/src/ts/markdown/SMILESRender.ts',
  )

  it('patchMermaidVersion bumps the ?v= and throws when the URL drifts', () => {
    const bumped = patchMermaidVersion(mermaidRenderSource, '99.9.9')
    expect(bumped).toContain('mermaid.min.js?v=99.9.9')
    expect(() => patchMermaidVersion('// unrelated source', '99.9.9')).toThrow(
      /fixMermaidVersion/,
    )
  })

  it('patchEchartsVersion bumps every echarts loader ?v= and throws when the URL drifts', () => {
    const bumped = patchEchartsVersion(chartSource, '88.8.8')
    expect(bumped).toContain('echarts.min.js?v=88.8.8')
    expect(bumped).not.toMatch(/echarts\.min\.js\?v=(?!88\.8\.8)/)
    expect(() => patchEchartsVersion('// unrelated source', '88.8.8')).toThrow(
      /fixEchartsVersion/,
    )
  })

  // Upstream loads smiles-drawer under the id of abcjs. `addScript` resolves at once when the id exists,
  // so the engine that came second drew with a missing global and its diagram stayed raw text.
  it('patchSmilesScriptId gives smiles-drawer a script id of its own', () => {
    const abcSource = read(
      '../../media-src/node_modules/vditor/src/ts/markdown/abcRender.ts',
    )
    const idOf = (code: string) => /`, "(vditor\w+Script)"/.exec(code)?.[1]
    expect(idOf(abcSource)).toBe('vditorAbcjsScript')
    expect(idOf(patchSmilesScriptId(smilesSource))).toBe('vditorSmilesScript')
    expect(() =>
      patchSmilesScriptId(smilesSource.replace('vditorAbcjsScript', 'other')),
    ).toThrow(/patchSmilesScriptId/)
  })

  it('patchSmilesVersion bumps the ?v=, no-ops without a pin, throws on anchor drift', () => {
    expect(patchSmilesVersion(smilesSource, '9.9.9')).toContain(
      'smiles-drawer.min.js?v=9.9.9',
    )
    expect(patchSmilesVersion(smilesSource, undefined)).toBe(smilesSource)
    expect(() =>
      patchSmilesVersion(smilesSource.replace('?v=2.1.7', ''), '9.9.9'),
    ).toThrow(/cache-buster not applied/)
  })

  it('patchAbcRender with a pinned version bumps the ?v= and throws when the script anchor drifts', () => {
    const bumped = patchAbcRender(abcSource, '6.6.6')
    expect(bumped).toContain('abcjs_basic.min.js?v=6.6.6')
    // Script anchor renamed while the render anchor survives → MUST throw, not skip the bump.
    const renamedScript = abcSource.replace(
      'abcjs_basic.min.js',
      'abcjs_RENAMED.min.js',
    )
    expect(() => patchAbcRender(renamedScript, '6.6.6')).toThrow(
      /cache-buster not applied/,
    )
    // Unpinned (no version) legitimately skips the bump but still applies the render patch.
    expect(patchAbcRender(abcSource, undefined)).toContain('foregroundColor')
  })

  it('patchMarkmapStatic with a pinned version bumps the ?v= and throws when the script anchor drifts', () => {
    const bumped = patchMarkmapStatic(markmapSource, '7.7.7')
    expect(bumped).toContain('markmap.min.js?v=7.7.7')
    const renamedScript = markmapSource.replace(
      'markmap.min.js',
      'markmap_RENAMED.min.js',
    )
    expect(() => patchMarkmapStatic(renamedScript, '7.7.7')).toThrow(
      /cache-buster not applied/,
    )
  })
})

describe('error-box titles: esbuild-inlined markup mirrors the engine registry (185/2a)', () => {
  // diagram-error.ts derives its titles from the registry; the NATIVE renderers get the same
  // box inlined at build time by these patches. This pins the two to the SAME source of truth:
  // change a title in engine-registry.ts and this fails until the inlined markup follows.
  it('mermaid / flowchart / echarts / mindmap inline the registry title verbatim', async () => {
    const { engineByLang } = await import(
      '../../media-src/src/diagram-kit/engine-registry'
    )
    const titleMarkup = (lang: string) =>
      `vmde-diagram-error__title">${engineByLang(lang)?.errorTitle}<`
    expect(patchMermaidErrorRender(mermaidRenderSource)).toContain(
      titleMarkup('mermaid'),
    )
    expect(patchFlowchartError(flowchartSource)).toContain(
      titleMarkup('flowchart'),
    )
    expect(patchEchartsErrorBox(chartSource)).toContain(titleMarkup('echarts'))
    expect(patchMindmapErrorBox(mindmapSource)).toContain(
      titleMarkup('mindmap'),
    )
  })
})

// Task 365 — highlightRender must not descend into a rendered diagram. d2 markdown labels emit real
// `<pre><code>` inside a `<foreignObject>`, so without this the highlighter restyles diagram labels
// (hljs colours + the code-panel background) and, worse, does it in only ONE pane — which is how the
// IR and Preview markup diverged once Preview started reusing the IR render.
const highlightSource = read(
  '../../media-src/node_modules/vditor/src/ts/markdown/highlightRender.ts',
)

describe('patchHighlightSkipDiagrams (no hljs inside a rendered diagram)', () => {
  it('the shipped Vditor source highlights every pre > code, diagram labels included (pre-patch)', () => {
    expect(highlightSource).toContain('querySelectorAll("pre > code")')
    expect(highlightSource).not.toContain('closest("svg")')
  })

  it('adds an in-svg skip ahead of the existing marker-pre skip', () => {
    const patched = patchHighlightSkipDiagrams(highlightSource)
    expect(patched).toContain('block.closest("svg")')
    // The guard must come BEFORE the highlight call, not after it.
    expect(patched.indexOf('block.closest("svg")')).toBeLessThan(
      patched.indexOf('window.hljs.highlight'),
    )
    // Vditor's own skips survive untouched.
    expect(patched).toContain('vditor-ir__marker--pre')
  })

  it('throws if Vditor drops the anchor (version drift fails the build loudly)', () => {
    expect(() => patchHighlightSkipDiagrams('nothing to anchor on')).toThrow(
      /anchor not found/,
    )
  })
})

// Task 367 — the Preview render sanitises and Lute's sanitiser drops HTML comments, so an authored
// comment vanished from the pane while IR showed it. Pre-rewrite the markdown instead of turning
// sanitising off.

const previewIndexSource = read(
  '../../media-src/node_modules/vditor/src/ts/preview/index.ts',
)

describe('patchPreviewComments (comments survive the preview sanitiser)', () => {
  it('the shipped Vditor source feeds raw markdown straight to Lute (pre-patch)', () => {
    expect(previewIndexSource).toContain(
      'const markdownText = getMarkdown(vditor);',
    )
    expect(previewIndexSource).not.toContain('maskCommentsForPreview')
  })

  it('routes the markdown through the comment and SVG masks + imports both real modules', () => {
    const patched = patchPreviewComments(previewIndexSource)
    expect(patched).toContain(
      'const markdownText = vmMaskSvgDataImagesForPreview(vmMarkRawHtmlForPreview(vmMarkRawHeadingsForPreview(vmMaskCommentsForPreview(getMarkdown(vditor)))));',
    )
    expect(patched).toContain('html-comment')
    expect(patched).toContain('svg-data-image-adapter')
    expect(patched).toContain('preview-raw-headings')
    // The raw binding must be gone — both render branches read this one variable.
    expect(patched).not.toContain('const markdownText = getMarkdown(vditor);')
  })

  it('throws if Vditor drops the anchor (version drift fails the build loudly)', () => {
    expect(() => patchPreviewComments('nothing to anchor on')).toThrow(
      /anchor not found/,
    )
  })
})

// Task 371 — Vditor reads the language with `className.replace("language-", "")`, which assumes the
// element has exactly one class. True on the FIRST pass — but that pass appends `hljs`, so a SECOND
// pass computes "language-js hljs" -> "js hljs", which is not a language, falls back to plaintext,
// and re-renders the block with ZERO token spans. Reachable since the task-187 preview morph keeps
// unchanged blocks' live DOM across renders.
describe('patchHighlightLanguageClass (re-highlighting a block keeps its language)', () => {
  it('the shipped Vditor source derives the language from the whole className (pre-patch)', () => {
    expect(highlightSource).toContain(
      'let language = block.className.replace("language-", "");',
    )
  })

  it('reads the language from the language-* class only', () => {
    const patched = patchHighlightLanguageClass(highlightSource)
    expect(patched).toContain('block.className.match(')
    // The naive expression survives ONLY as the no-language-class fallback, never on its own line.
    expect(patched).not.toMatch(
      /let language = block\.className\.replace\("language-", ""\);/,
    )
  })

  it('the patched expression picks "js" out of an already-highlighted class list', () => {
    const patched = patchHighlightLanguageClass(highlightSource)
    const expr = /let language = (.*?);\n/.exec(patched)?.[1]
    expect(expr).toBeTruthy()
    const evalFor = (className: string) =>
      // biome-ignore lint/security/noGlobalEval: evaluating the patched expression is the point
      eval(
        `(block => { let language = ${expr}; return language })({ className: ${JSON.stringify(className)} })`,
      )
    expect(evalFor('language-js hljs')).toBe('js') // the bug: was "js hljs"
    expect(evalFor('language-js')).toBe('js')
    expect(evalFor('hljs language-python')).toBe('python') // order-independent
  })

  it('throws if Vditor drops the anchor (version drift fails the build loudly)', () => {
    expect(() => patchHighlightLanguageClass('nothing to anchor on')).toThrow(
      /anchor not found/,
    )
  })
})

// ── Task 390 — the link toolbar button ignored a selected URL ────────────────────────────────────
const wysiwygToolbarEventSource = read(
  '../../media-src/node_modules/vditor/src/ts/wysiwyg/toolbarEvent.ts',
)

describe('patchIrBlocklessInlineFormat (Task 600)', () => {
  const addAnchor =
    '        const blockElement = hasClosestBlock(range.startContainer);\n' +
    '        if (commandName === "line") {'
  const removeAnchor = '            listToggle(vditor, range, commandName);\n'
  const addGuard = 'if (!blockElement && (commandName === "bold"'
  const removeGuard = 'if (!hasClosestBlock(range.startContainer)) { return; }'

  it('finds unguarded add and remove branches in the shipped source', () => {
    expect(irProcessSource.split(addAnchor)).toHaveLength(2)
    expect(irProcessSource.split(removeAnchor)).toHaveLength(2)
    expect(irProcessSource).not.toContain(addGuard)
    expect(irProcessSource).not.toContain(removeGuard)
  })

  it('refuses seven blockless actions before either IR toolbar branch writes', () => {
    const patched = patchIrBlocklessInlineFormat(irProcessSource)
    const emptyEditorSetup = patched.indexOf(
      'if (vditor.ir.element.childNodes.length === 0)',
    )
    const addGuardAt = patched.indexOf(addGuard)
    const lineBranch = patched.indexOf(
      'if (commandName === "line")',
      addGuardAt,
    )
    const removeGuardAt = patched.indexOf(removeGuard)
    const listToggle = patched.indexOf(removeAnchor, removeGuardAt)

    expect(emptyEditorSetup).toBeGreaterThan(-1)
    expect(addGuardAt).toBeGreaterThan(emptyEditorSetup)
    expect(lineBranch).toBeGreaterThan(addGuardAt)
    expect(patched.slice(addGuardAt, lineBranch)).toContain('"italic"')
    expect(patched.slice(addGuardAt, lineBranch)).toContain('"strike"')
    expect(patched.slice(addGuardAt, lineBranch)).toContain('"inline-code"')
    expect(patched.slice(addGuardAt, lineBranch)).toContain('"list"')
    expect(patched.slice(addGuardAt, lineBranch)).toContain('"ordered-list"')
    expect(patched.slice(addGuardAt, lineBranch)).toContain('"check"')
    expect(removeGuardAt).toBeGreaterThan(-1)
    expect(listToggle).toBeGreaterThan(removeGuardAt)
  })

  it('fails loudly if either anchor is missing or duplicated', () => {
    expect(() => patchIrBlocklessInlineFormat('// drift')).toThrow(
      /expected 1 IR toolbar block anchor/,
    )
    expect(() =>
      patchIrBlocklessInlineFormat(irProcessSource + addAnchor),
    ).toThrow(/expected 1 IR toolbar block anchor.*found 2/)
    expect(() =>
      patchIrBlocklessInlineFormat(irProcessSource.replace(removeAnchor, '')),
    ).toThrow(/expected 1 IR list-toggle anchor.*found 0/)
    expect(() =>
      patchIrBlocklessInlineFormat(irProcessSource + removeAnchor),
    ).toThrow(/expected 1 IR list-toggle anchor.*found 2/)
  })

  it('keeps the input and selected-URL patches in the one IR process registry entry', () => {
    const entry = VDITOR_TS_PATCHES.find(({ file }) =>
      file.test('/vditor/src/ts/ir/process.ts'),
    )
    expect(entry).toBeDefined()
    const patched = entry!.transform(irProcessSource)
    expect(patched).toContain('vditor.options.input();')
    expect(patched).toContain('__vmdeSelectedUrl')
    expect(patched).toContain(addGuard)
    expect(patched).toContain(removeGuard)
  })
})

describe('patchIrBlocklessHeading (Task 608)', () => {
  const anchor =
    '    const headingElement = hasClosestBlock(range.startContainer) || range.startContainer as HTMLElement;\n'
  const marker = 'vmdeBlocklessHeading'

  it('finds the unguarded heading line in the shipped source', () => {
    expect(irProcessSource.split(anchor)).toHaveLength(2)
    expect(irProcessSource).not.toContain(marker)
  })

  it('returns before any write when the range is blockless and the editor has blocks', () => {
    const patched = patchIrBlocklessHeading(irProcessSource)
    const fn = patched.indexOf('export const processHeading')
    const guard = patched.indexOf(marker, fn)
    const firstWrite = patched.indexOf('insertAdjacentText', fn)
    const input = patched.indexOf('input(vditor, range.cloneRange())', fn)
    expect(guard).toBeGreaterThan(fn)
    expect(firstWrite).toBeGreaterThan(guard)
    expect(input).toBeGreaterThan(guard)
    const guardText = patched.slice(guard, firstWrite)
    expect(guardText).toContain('return;')
    expect(guardText).toContain(':scope > [data-block]')
    expect(guardText).toContain('hasClosestBlock(range.startContainer)')
  })

  it('fails loudly if the anchor is missing or duplicated', () => {
    expect(() => patchIrBlocklessHeading('// drift')).toThrow(
      /patchIrBlocklessHeading: expected 1 heading anchor.*found 0/,
    )
    expect(() => patchIrBlocklessHeading(irProcessSource + anchor)).toThrow(
      /patchIrBlocklessHeading: expected 1 heading anchor.*found 2/,
    )
  })

  it('throws on a second application', () => {
    expect(() =>
      patchIrBlocklessHeading(patchIrBlocklessHeading(irProcessSource)),
    ).toThrow(/patchIrBlocklessHeading: .*already patched/)
  })
})

describe('patchIrBlocklessLink (Task 608)', () => {
  const anchor =
    '        } else if (commandName === "link") {\n            let html;\n'
  const marker = 'vmdeBlocklessLink'

  it('finds the unguarded link add-branch once in the shipped source', () => {
    expect(irProcessSource.split(anchor)).toHaveLength(2)
    expect(irProcessSource).not.toContain(marker)
  })

  it('returns before the link HTML is built or inserted when the range is blockless', () => {
    const patched = patchIrBlocklessLink(irProcessSource)
    const branch = patched.indexOf(
      'commandName === "link") {\n            // Task 608',
    )
    const guard = patched.indexOf(marker, branch)
    const build = patched.indexOf('let html;', guard)
    const insert = patched.indexOf('execCommand("insertHTML"', guard)
    expect(branch).toBeGreaterThan(-1)
    expect(build).toBeGreaterThan(guard)
    expect(insert).toBeGreaterThan(build)
    const guardText = patched.slice(guard, build)
    expect(guardText).toContain('!blockElement')
    expect(guardText).toContain(':scope > [data-block]')
    expect(guardText).toContain('return;')
  })

  it('fails loudly if the anchor is missing or duplicated', () => {
    expect(() => patchIrBlocklessLink('// drift')).toThrow(
      /patchIrBlocklessLink: expected 1 link add-branch anchor.*found 0/,
    )
    expect(() => patchIrBlocklessLink(irProcessSource + anchor)).toThrow(
      /patchIrBlocklessLink: expected 1 link add-branch anchor.*found 2/,
    )
  })

  it('throws on a second application', () => {
    expect(() =>
      patchIrBlocklessLink(patchIrBlocklessLink(irProcessSource)),
    ).toThrow(/patchIrBlocklessLink: .*already patched/)
  })
})

describe('patchIrBlocklessInsertBlock (Task 608)', () => {
  const anchor =
    '            || commandName === "inline-code" || commandName === "code" || commandName === "table") {\n'
  const marker = 'vmdeBlocklessInsert'

  it('finds the shared inline/code/table branch once in the shipped source', () => {
    expect(irProcessSource.split(anchor)).toHaveLength(2)
    expect(irProcessSource).not.toContain(marker)
  })

  it('adds a holder paragraph before the branch spins, and refuses a non-collapsed range', () => {
    const patched = patchIrBlocklessInsertBlock(irProcessSource)
    const branch = patched.indexOf(anchor)
    const guard = patched.indexOf(marker, branch)
    const spin = patched.indexOf('input(vditor, range);', branch)
    expect(guard).toBeGreaterThan(branch)
    expect(spin).toBeGreaterThan(guard)
    const guardText = patched.slice(guard, spin)
    expect(guardText).toContain('commandName === "code"')
    expect(guardText).toContain('commandName === "table"')
    expect(guardText).toContain(':scope > [data-block]')
    expect(guardText).toContain('!range.collapsed')
    expect(guardText).toContain('return;')
    expect(guardText).toContain('createElement("p")')
    expect(guardText).toContain('setAttribute("data-block", "0")')
    expect(guardText).toContain('innerHTML = "<wbr>"')
    expect(guardText).toContain('setRangeByWbr(')
  })

  it('fails loudly if the anchor is missing or duplicated', () => {
    expect(() => patchIrBlocklessInsertBlock('// drift')).toThrow(
      /patchIrBlocklessInsertBlock: expected 1 code\/table branch anchor.*found 0/,
    )
    expect(() => patchIrBlocklessInsertBlock(irProcessSource + anchor)).toThrow(
      /patchIrBlocklessInsertBlock: expected 1 code\/table branch anchor.*found 2/,
    )
  })

  it('throws on a second application', () => {
    expect(() =>
      patchIrBlocklessInsertBlock(patchIrBlocklessInsertBlock(irProcessSource)),
    ).toThrow(/patchIrBlocklessInsertBlock: .*already patched/)
  })
})

describe('ir/process.ts registry chain (Task 608)', () => {
  it('chains the heading, link and insert patches after Task 600 inside the one registry entry, in order', () => {
    const entry = VDITOR_TS_PATCHES.find(({ file }) =>
      file.test('/vditor/src/ts/ir/process.ts'),
    )
    expect(entry).toBeDefined()
    const expected = patchAfterRenderRecord(
      patchIrBlocklessInsertBlock(
        patchIrBlocklessLink(
          patchIrBlocklessHeading(
            patchIrBlocklessInlineFormat(
              patchIrLinkSelectedUrl(patchIrInputSerialize(irProcessSource)),
            ),
          ),
        ),
      ),
      ...AFTER_RENDER_RECORD_ANCHORS.ir,
    )
    expect(entry!.transform(irProcessSource)).toBe(expected)
  })
})

describe('patchIrLinkSelectedUrl / patchWysiwygLinkSelectedUrl (selected URL → destination)', () => {
  it('the shipped sources drop the selection into the LABEL only (pre-patch)', () => {
    // IR builds `[selection](https://)`: the placeholder destination survives whatever was selected.
    expect(irProcessSource).toContain(
      'html = `${prefix}${range.toString()}${suffix.replace(")", "<wbr>)")}`;',
    )
    // WYSIWYG creates the <a> with an empty href and puts the selection in its text.
    expect(wysiwygToolbarEventSource).toContain(
      'node.setAttribute("href", "");',
    )
    expect(wysiwygToolbarEventSource).toContain(
      'node.innerHTML = range.toString();',
    )
  })

  it('IR routes a URL-shaped selection into BOTH halves of the link', () => {
    const patched = patchIrLinkSelectedUrl(irProcessSource)
    expect(patched).toContain(
      'window as any).__vmdeSelectedUrl?.(range.toString())',
    )
    // Label AND destination come from the selection; the caret lands inside the finished link.
    expect(patched).toContain('](${vmdeEsc(vmdeUrl)}<wbr>)')
    // …and the edit is flagged EXPLICIT, so the host writes it even though `[url](url)` and the
    // bare autolinked URL are the same document under GFM.
    expect(patched).toContain('__vmdeExplicitEdit?.()')
  })

  it('IR keeps the stock behaviour for ordinary text', () => {
    // The branch that makes the selection the label and parks the caret in the placeholder
    // destination must survive intact — that is the right behaviour for non-URL text.
    expect(patchIrLinkSelectedUrl(irProcessSource)).toContain(
      '`${prefix}${range.toString()}${suffix.replace(")", "<wbr>)")}`',
    )
  })

  it('IR escapes both halves, since it inserts an HTML string', () => {
    const patched = patchIrLinkSelectedUrl(irProcessSource)
    expect(patched).toContain('replace(/&/g, "&amp;")')
    expect(patched).toContain('vmdeEsc(range.toString())')
  })

  it('WYSIWYG sets href from the selection before the popover opens', () => {
    const patched = patchWysiwygLinkSelectedUrl(wysiwygToolbarEventSource)
    expect(patched).toContain('node.setAttribute("href", vmdeHref || "");')
    expect(patched).toContain('__vmdeExplicitEdit?.()')
    // Order is load-bearing: genAPopover reads the node, so href must already be set.
    expect(patched.indexOf('__vmdeSelectedUrl')).toBeLessThan(
      patched.indexOf('genAPopover(vditor, node, range);'),
    )
  })

  it('WYSIWYG tightens the range before surroundContents and marks the edit after it (Task 707)', () => {
    const patched = patchWysiwygLinkSelectedUrl(wysiwygToolbarEventSource)
    const tighten = patched.indexOf('__vmdeTightenLinkRange?.(range)')
    // Search from the tighten call: the inline-code branch earlier in the file also surrounds.
    const surround = patched.indexOf('range.surroundContents(node);', tighten)
    const mark = patched.indexOf('__vmdeExplicitEdit?.()')
    expect(tighten).toBeGreaterThan(-1)
    expect(surround).toBeGreaterThan(tighten)
    // A throw in surroundContents must leave no stale explicit-edit mark behind.
    expect(mark).toBeGreaterThan(surround)
  })

  it('WYSIWYG falls back to an empty href when the selection is not a URL', () => {
    expect(patchWysiwygLinkSelectedUrl(wysiwygToolbarEventSource)).toContain(
      '|| "");',
    )
  })

  it('both throw (fail the build loudly) if their anchor drifts on a Vditor bump', () => {
    expect(() => patchIrLinkSelectedUrl('// unrelated source')).toThrow(
      /patchIrLinkSelectedUrl/,
    )
    expect(() => patchWysiwygLinkSelectedUrl('// unrelated source')).toThrow(
      /patchWysiwygLinkSelectedUrl/,
    )
  })
})

// ── Task 392 — pasting a URL produces a markdown link ────────────────────────────────────────────
describe('patchPasteTransform (task 242 — the shared pre-Vditor paste hook)', () => {
  it('the shipped source reads text/plain straight from the clipboard, unfiltered', () => {
    expect(fixBrowserSource).toContain(
      'textPlain = event.clipboardData.getData("text/plain");',
    )
    expect(fixBrowserSource).not.toContain('__vmdePasteTransform')
  })

  it('rewrites textPlain at the single point it is read, before any branch decides', () => {
    const patched = patchPasteTransform(fixBrowserSource)
    const hook = patched.indexOf('__vmdePasteTransform')
    const firstBranch = patched.indexOf('if (files && files.length > 0')
    expect(hook).toBeGreaterThan(-1)
    // Ordering is the whole point: a transform applied after a branch has already inspected the
    // text would leave that branch reading the unfiltered value.
    expect(hook, 'the hook runs before the paste branches').toBeLessThan(
      firstBranch === -1 ? Number.POSITIVE_INFINITY : firstBranch,
    )
  })

  it('leaves the drag-drop (dataTransfer) branch alone', () => {
    const patched = patchPasteTransform(fixBrowserSource)
    // A drop is a different gesture with its own handling; widening the anchor would cover it
    // silently. The dataTransfer read must remain exactly one occurrence, unhooked.
    const dropRead = 'textPlain = event.dataTransfer.getData("text/plain");'
    const after = patched.slice(patched.indexOf(dropRead) + dropRead.length)
    expect(after.slice(0, 80)).not.toContain('__vmdePasteTransform')
  })

  it('falls back to the raw text when the hook is absent (harness without our bundle)', () => {
    expect(patchPasteTransform(fixBrowserSource)).toContain(
      '?.(textPlain, vmdeInCode) ?? textPlain',
    )
  })

  it('hands the transform the code context, using vditor own two expressions', () => {
    // The transform runs BEFORE vditor's codeElement branch exists, and pasting into a fence must
    // stay literal (task 191 P0-9) — so the context has to be computed at the hook site. Using the
    // same two expressions as the branch below keeps the two from disagreeing.
    const patched = patchPasteTransform(fixBrowserSource)
    expect(patched).toContain('const vmdeInCode = vditor.currentMode === "sv"')
    expect(patched).toContain(
      'hasClosestByAttribute(event.target as Element, "data-type", "code-block")',
    )
    expect(patched).toContain(
      'hasClosestByMatchTag(event.target as Element, "CODE")',
    )
    // Both helpers must already be imported by the file, or the patch would not compile.
    expect(fixBrowserSource).toContain('hasClosestByAttribute')
    expect(fixBrowserSource).toContain('hasClosestByMatchTag')
  })

  it('throws on version drift rather than silently not patching', () => {
    expect(() => patchPasteTransform('nothing like the anchor')).toThrow(
      /clipboardData anchor not found/,
    )
  })
})

describe('patchPasteUrlAsLink', () => {
  it('the shipped source only handles the SELECTED-text case (pre-patch)', () => {
    // Vditor already wraps a selection when the clipboard holds a link destination…
    expect(fixBrowserSource).toContain(
      'if (range.toString() !== "" && vditor.lute.IsValidLinkDest(textPlain)) {',
    )
    // …and has no branch at all for pasting a URL with nothing selected.
    expect(fixBrowserSource).not.toContain('__vmdePasteUrlMd')
  })

  it('adds the no-selection branch without touching the selected-text one', () => {
    const patched = patchPasteUrlAsLink(fixBrowserSource)
    expect(patched, "Vditor's own selection wrap survives").toContain(
      'textPlain = `[${range.toString()}](${textPlain})`;',
    )
    expect(patched).toContain('__vmdePasteUrlMd?.(textPlain, vmdeInLink)')
  })

  it('guards against pasting into an existing link', () => {
    const patched = patchPasteUrlAsLink(fixBrowserSource)
    expect(patched).toContain('vmdeAnchor.closest("a")')
    expect(patched).toContain(`vmdeAnchor.closest("[data-type='a']")`)
  })

  it('flags the rewrite as an explicit edit so it reaches the file', () => {
    // `[url](url)` and the bare URL are the same document under GFM; without this the
    // minimal-diff write-back keeps the original bytes and the paste appears to do nothing.
    expect(patchPasteUrlAsLink(fixBrowserSource)).toContain(
      '__vmdeExplicitEdit?.()',
    )
  })

  it('throws (fails the build loudly) if the anchor drifts on a Vditor bump', () => {
    expect(() => patchPasteUrlAsLink('// unrelated source')).toThrow(
      /patchPasteUrlAsLink/,
    )
  })

  // Task 224 residual gap: the STOCK selection-wrap branch was ungated — vmde.editor.pasteUrlAsLink
  // only reached the collapsed-caret branch below it.
  it('gates the SELECTED-text wrap on __vmdePasteUrlEnabled', () => {
    const patched = patchPasteUrlAsLink(fixBrowserSource)
    expect(patched).toContain(
      '(window as any).__vmdePasteUrlEnabled?.() !== false',
    )
    // The gate must sit INSIDE Vditor's own condition, wrapping the same assignment — not replace
    // or duplicate it. Pulled from the PRE-patch source rather than a second hardcoded copy of the
    // anchor text, so this assertion can't silently drift out of sync with PASTE_LINK_ANCHOR itself.
    const stockIfLine = fixBrowserSource
      .split('\n')
      .find((l) => l.includes('vditor.lute.IsValidLinkDest(textPlain)'))
    expect(stockIfLine).toBeTruthy()
    const ifIdx = patched.indexOf(stockIfLine as string)
    const gateIdx = patched.indexOf(
      '__vmdePasteUrlEnabled?.() !== false',
      ifIdx,
    )
    const assignIdx = patched.indexOf(
      'textPlain = `[${range.toString()}](${textPlain})`;',
      gateIdx,
    )
    expect(ifIdx).toBeGreaterThanOrEqual(0)
    expect(gateIdx).toBeGreaterThan(ifIdx)
    expect(assignIdx).toBeGreaterThan(gateIdx)
  })

  it('replaces an existing link as a whole and keeps its visible label', () => {
    const patched = patchPasteUrlAsLink(fixBrowserSource)
    expect(patched).toContain(
      'const vmdeLabelElement = vmdeStartLink.querySelector(".vditor-ir__link")',
    )
    expect(patched).toContain('range.selectNode(vmdeStartLink)')
    expect(patched).toContain('setSelectionFocus(range)')
    expect(patched).toContain(`textPlain = \`[\${vmdeLabel}](\${textPlain})\``)
  })

  it('does NOT gate the no-selection branch through the same accessor (that one keeps using __vmdePasteUrlMd)', () => {
    const patched = patchPasteUrlAsLink(fixBrowserSource)
    const elseIdx = patched.indexOf('else if (range.toString() === "")')
    const mdIdx = patched.indexOf(
      '__vmdePasteUrlMd?.(textPlain, vmdeInLink)',
      elseIdx,
    )
    expect(elseIdx).toBeGreaterThan(0)
    expect(mdIdx).toBeGreaterThan(elseIdx)
  })
})

describe('patchInsertHtmlDelete (task 393 — paste over a selection)', () => {
  it('the shipped source deletes via execCommand before inserting (pre-patch)', () => {
    expect(selectionSource).toContain(
      'vditor[vditor.currentMode].preventInput = true;',
    )
    expect(selectionSource).toContain(
      'document.execCommand("delete", false, "");',
    )
  })

  it('replaces the execCommand delete with a synchronous range.deleteContents()', () => {
    const patched = patchInsertHtmlDelete(selectionSource)
    expect(patched).toContain('range.deleteContents();')
    expect(patched).not.toContain('document.execCommand("delete", false, "");')
  })

  it('does not set preventInput — deleteContents() fires no "input" event to swallow', () => {
    // Leaving the flag set would wrongly intercept the NEXT real keystroke's input event (see
    // ir/index.ts and wysiwyg/index.ts, both reset it only inside the input listener).
    const patched = patchInsertHtmlDelete(selectionSource)
    expect(patched).not.toContain('preventInput = true')
  })

  it('leaves the rest of insertHTML (the block-insert branch) untouched', () => {
    const patched = patchInsertHtmlDelete(selectionSource)
    expect(patched).toContain(
      'pasteElement.firstElementChild.getAttribute("data-block") === "0"',
    )
    expect(patched).toContain(
      'range.insertNode(pasteTemplate.content.cloneNode(true));',
    )
  })

  it('throws (fails the build loudly) if the anchor drifts on a Vditor bump', () => {
    expect(() => patchInsertHtmlDelete('// unrelated source')).toThrow(
      /patchInsertHtmlDelete/,
    )
  })
})

describe('patchCutDeleteSync (task 387 — cutting a real selection)', () => {
  // Runs on the OUTPUT of patchClipboardCollapsed (task 385), exactly as the build composes them
  // — the raw vendored source has no `vmdeCollapsed` guard to anchor on.
  const guarded = () => patchClipboardCollapsed(editorCommonEventSource)

  it('the task-385 guarded delete is still execCommand-based (pre-patch)', () => {
    expect(guarded()).toContain(
      'if (!vmdeCollapsed) { document.execCommand("delete"); }',
    )
  })

  it('replaces it with a synchronous deleteContents() + hand-driven input, gated by mode', () => {
    const patched = patchCutDeleteSync(guarded())
    expect(patched).not.toContain(
      'if (!vmdeCollapsed) { document.execCommand("delete"); }',
    )
    expect(patched).toContain('vmdeCutRange.deleteContents();')
    expect(patched).toContain('vmdeWysiwygInput(vditor, vmdeCutRange);')
    expect(patched).toContain('vmdeIRInput(vditor, vmdeCutRange);')
    const markIdx = patched.indexOf('(window as any).__vmdeMarkCutInput?.();')
    const deleteIdx = patched.indexOf('vmdeCutRange.deleteContents();')
    expect(markIdx).toBeGreaterThan(-1)
    expect(markIdx).toBeLessThan(deleteIdx)
  })

  it('leaves sv on the original execCommand("delete") call — deleteContents() broke it', () => {
    // Measured: sv's execCommand("delete") is not re-entrant (unlike ir/wysiwyg's) and sv has no
    // IRInput/wysiwyg-input equivalent to re-drive by hand, so routing it through deleteContents()
    // anyway silently no-ops the cut (caught by a real-VS-Code regression test, not inspection).
    const patched = patchCutDeleteSync(guarded())
    expect(patched).toContain(
      'if (vditor.currentMode === "sv") {\n                    const vmdeSvLineCut = (window as any).__vmdeSelectSvLineDelete?.();',
    )
    expect(patched).toContain('document.execCommand("delete");')
  })

  it('task 619: runs the owned SV delete only for a selection that is not a line cut', () => {
    // A line cut moved the selection to its remove range, which keeps the Task 614 execCommand
    // delete; otherwise the VMDE-owned DOM-exact delete runs, and execCommand only when it declines.
    const patched = patchCutDeleteSync(guarded())
    expect(patched).toContain(
      'if (vmdeSvLineCut || !(window as any).__vmdeSvOwnedDelete?.()) {\n                        document.execCommand("delete");',
    )
    const lineIdx = patched.indexOf('__vmdeSelectSvLineDelete?.()')
    const ownedIdx = patched.indexOf('__vmdeSvOwnedDelete?.()')
    expect(lineIdx).toBeGreaterThan(-1)
    expect(lineIdx).toBeLessThan(ownedIdx)
  })

  it('imports IRInput and wysiwyg input alongside the existing selection helpers', () => {
    const patched = patchCutDeleteSync(guarded())
    expect(patched).toContain(
      'import {getCursorPosition, getEditorRange, setSelectionFocus} from "./selection";',
    )
    expect(patched).toContain(
      'import {input as vmdeIRInput} from "../ir/input";',
    )
    expect(patched).toContain(
      'import {input as vmdeWysiwygInput} from "../wysiwyg/input";',
    )
  })

  it('imports hasClosestBlock alongside the existing hasClosest helpers', () => {
    const patched = patchCutDeleteSync(guarded())
    expect(patched).toContain(
      'import {hasClosestBlock, hasClosestByAttribute, hasClosestByMatchTag} from "./hasClosest";',
    )
  })

  it('merges two boundary paragraphs when a selection spans several top-level blocks', () => {
    // Range.deleteContents() does not merge block-level ancestors — this is the fix for that,
    // scoped to the plain case (both sides ordinary <p> paragraphs, direct children of the editor).
    const patched = patchCutDeleteSync(guarded())
    expect(patched).toContain(
      'vmdeStartBlock.tagName === "P" && vmdeEndBlock.tagName === "P"',
    )
    expect(patched).toContain('vmdeStartBlock.parentElement === vmdeEditorEl')
    expect(patched).toContain('vmdeEndBlock.parentElement === vmdeEditorEl')
    expect(patched).toContain(
      'vmdeStartBlock.appendChild(vmdeEndBlock.firstChild)',
    )
    expect(patched).toContain('vmdeEndBlock.remove();')
  })

  it('captures the start/end blocks BEFORE deleteContents() collapses the range', () => {
    // hasClosestBlock(startContainer)/(endContainer) must run on the ORIGINAL (non-collapsed)
    // range — after deleteContents() the range is already collapsed and only describes one point.
    const patched = patchCutDeleteSync(guarded())
    const closestIdx = patched.indexOf(
      'hasClosestBlock(vmdeCutRange.startContainer)',
    )
    const deleteIdx = patched.indexOf('vmdeCutRange.deleteContents();')
    expect(closestIdx).toBeGreaterThan(-1)
    expect(deleteIdx).toBeGreaterThan(-1)
    expect(closestIdx).toBeLessThan(deleteIdx)
  })

  it('throws (fails the build loudly) if the anchor drifts on a Vditor bump', () => {
    expect(() => patchCutDeleteSync('// unrelated source')).toThrow(
      /patchCutDeleteSync/,
    )
  })
})

// Task 441 — a list marker must become a list on the SPACE, not only once a content character
// follows. BOTH surfaces ship the same `endSpace` early-return, and both already carve out ATX
// headings from it (Vditor issue #729) so `# ` becomes a heading on the space; these patches widen
// that identical carve-out to ordered/unordered list markers. The two live in DIFFERENT files —
// ir/input.ts (inside input()) vs wysiwyg/index.ts (the input LISTENER, which returns before input()
// is even called) — which is exactly the asymmetry the first cut of this fix missed: it patched IR
// only, and the real-VS-Code e2e caught WYSIWYG still producing a plain paragraph.
describe('list marker forms a list on the space (task 441)', () => {
  const WIDENED = '/^(?:#{1,6}|\\d{1,9}[.)]|[-*+]) $/.test(vmdeListMarker)'

  it('both shipped sources carry the heading-only endSpace carve-out (pre-patch)', () => {
    expect(irInputSource).toContain(
      'if (endSpace && /^#{1,6} $/.test(blockElement.textContent)) {',
    )
    expect(wysiwygSource).toContain(
      'if (endSpace && /^#{1,6} $/.test(blockElement.textContent)) {',
    )
  })

  it('widens the carve-out to list markers in IR', () => {
    const patched = patchIrListMarkerOnSpace(irInputSource)
    expect(patched).toContain(WIDENED)
    expect(patched).toContain('vmdeListText.replaceData(')
  })

  it('widens the carve-out to list markers in WYSIWYG', () => {
    expect(patchWysiwygListMarkerOnSpace(wysiwygSource)).toContain(WIDENED)
  })

  it('each throws on version drift, naming its own file', () => {
    expect(() => patchIrListMarkerOnSpace('// nothing')).toThrow(
      /patchIrListMarkerOnSpace/,
    )
    expect(() => patchWysiwygListMarkerOnSpace('// nothing')).toThrow(
      /patchWysiwygListMarkerOnSpace/,
    )
  })

  it('the widened regex matches every marker form and nothing mid-sentence', () => {
    const re = /^(?:#{1,6}|\d{1,9}[.)]|[-*+]) $/
    for (const ok of [
      '# ',
      '###### ',
      '1. ',
      '9. ',
      '9) ',
      '123456789. ',
      '- ',
      '* ',
      '+ ',
    ]) {
      expect(re.test(ok), ok).toBe(true)
    }
    for (const no of ['text 1. ', '1.', '- x', '1234567890. ', '', ' - ']) {
      expect(re.test(no), no).toBe(false)
    }
  })
})

// Task 580 CP2-10 — Vditor's hard-coded chords answer only VMDE's untrusted synthetic chords
// (table, heading, edit-mode and task commands); the V10 blockquote exits are gone.
describe('Task 580 CP2-10 Vditor chord patches', () => {
  const hotKeySource = read(
    '../../media-src/node_modules/vditor/src/ts/util/hotKey.ts',
  )
  const commonEventSource = read(
    '../../media-src/node_modules/vditor/src/ts/util/editorCommonEvent.ts',
  )
  const wysiwygKeydownSource = read(
    '../../media-src/node_modules/vditor/src/ts/wysiwyg/processKeydown.ts',
  )
  const entryFor = (file: string) => {
    const entry = VDITOR_TS_PATCHES.find(({ file: re }) => re.test(file))
    expect(entry, file).toBeDefined()
    return entry!
  }

  it('matchHotKey rejects trusted events before any hotkey comparison', () => {
    const patched = patchHotKeyTrustedEvents(hotKeySource)
    const signature = patched.indexOf('export const matchHotKey = (')
    const guard = patched.indexOf('if (event.isTrusted) {')
    expect(guard).toBeGreaterThan(signature)
    expect(guard).toBeLessThan(patched.indexOf('if (hotKey === "") {'))
    expect(
      entryFor('/vditor/src/ts/util/hotKey.ts').transform(hotKeySource),
    ).toBe(patched)
  })

  it('the patched matchHotKey still matches an untrusted chord and never a trusted one', () => {
    // Compile the patched function body with its two imports stubbed, as Linux sees them.
    const body = patchHotKeyTrustedEvents(hotKeySource)
      .replace(/^import .*$/m, '')
      .replace(
        'export const matchHotKey = (hotKey: string, event: KeyboardEvent) =>',
        'return (hotKey, event) =>',
      )
    const make = new Function('isCtrl', 'isFirefox', 'navigator', body)
    const matchHotKey = make(
      (e: KeyboardEvent) => !e.metaKey && e.ctrlKey,
      () => false,
      { platform: 'Linux x86_64' },
    ) as (hotKey: string, event: Partial<KeyboardEvent>) => boolean
    const chord = {
      key: 'J',
      ctrlKey: true,
      shiftKey: true,
      altKey: false,
      metaKey: false,
    }
    expect(matchHotKey('⇧⌘J', { ...chord, isTrusted: false })).toBe(true)
    expect(matchHotKey('⇧⌘J', { ...chord, isTrusted: true })).toBe(false)
    expect(
      matchHotKey('⌘=', { key: '=', ctrlKey: true, isTrusted: true }),
    ).toBe(false)
  })

  it('the heading and edit-mode Digit blocks accept only untrusted events, chained after the clipboard patches', () => {
    const patched = patchDigitChordsUntrusted(commonEventSource)
    expect(patched).toContain(
      'if (!event.isTrusted && isCtrl(event) && event.altKey && !event.shiftKey && /^Digit[1-6]$/.test(event.code)) {',
    )
    expect(patched).toContain(
      'if (!event.isTrusted && isCtrl(event) && event.altKey && !event.shiftKey && /^Digit[7-9]$/.test(event.code)) {',
    )
    expect(patched).not.toMatch(
      /if \(isCtrl\(event\) && event\.altKey && !event\.shiftKey && \/\^Digit/,
    )
    const chained = entryFor(
      '/vditor/src/ts/util/editorCommonEvent.ts',
    ).transform(commonEventSource)
    expect(chained).toContain('/^Digit[1-6]$/.test(event.code)')
    expect(chained.split('!event.isTrusted && isCtrl(event)')).toHaveLength(3)
    // The other three editorCommonEvent patches still bite in the same chain.
    expect(chained).not.toBe(patchDigitChordsUntrusted(commonEventSource))
  })

  it('a Ctrl/Cmd or Alt Tab keydown returns before Vditor treats it as a plain Tab, chained in the registry entry', () => {
    const anchor =
      'editorElement.addEventListener("keydown", (event: KeyboardEvent & { target: HTMLElement }) => {'
    expect(commonEventSource.split(anchor)).toHaveLength(2)
    const patched = patchModifiedTabInert(commonEventSource)
    expect(patched).toContain(
      `${anchor}\n            // Task 659 (VMDE patch): a modified Tab is a VS Code chord, not an indent; leave it unhandled.\n            if (event.key === "Tab" && (isCtrl(event) || event.altKey)) {\n                return;\n            }`,
    )
    expect(patched.split('event.key === "Tab" && (isCtrl(event)')).toHaveLength(
      2,
    )
    expect(() => patchModifiedTabInert('// drift')).toThrow(
      /patchModifiedTabInert: expected 1 anchor.*found 0/,
    )
    expect(() =>
      patchModifiedTabInert(commonEventSource + commonEventSource),
    ).toThrow(/found 2/)
    const chained = entryFor(
      '/vditor/src/ts/util/editorCommonEvent.ts',
    ).transform(commonEventSource)
    expect(chained).toContain('if (event.key === "Tab" && (isCtrl(event)')
    expect(chained).toContain('/^Digit[7-9]$/.test(event.code)')
  })

  it('removes the WYSIWYG blockquote exits and keeps the V9 Alt+Enter popover hops', () => {
    const patched = patchWysiwygBlockquoteExits(wysiwygKeydownSource)
    expect(wysiwygKeydownSource).toContain('range.setStartAfter(topBQElement);')
    expect(patched).not.toContain('topBQElement')
    expect(patched).toContain('Task 580 CP2-10 (VMDE patch)')
    // V9: the code-block language hop and the link/heading/footnote popover hop stay.
    expect(patched).toContain(
      'if (!isCtrl(event) && !event.shiftKey && event.altKey && event.key === "Enter" &&',
    )
    expect(patched).toContain(
      'if (event.altKey && event.key === "Enter" && !isCtrl(event) && !event.shiftKey) {',
    )
    // Only the block goes: everything before and after it is unchanged.
    const removed = wysiwygKeydownSource.length - patched.length
    expect(removed).toBeGreaterThan(500)
    expect(removed).toBeLessThan(1200)
    // The registry entry also chains the Task 714 Shift+Arrow inline-math guard.
    expect(
      entryFor('/vditor/src/ts/wysiwyg/processKeydown.ts').transform(
        wysiwygKeydownSource,
      ),
    ).toBe(patchShiftArrowInlineMath(patched, 'wysiwyg/processKeydown.ts'))
  })

  it('each patch fails the build when its anchor drifts or repeats', () => {
    expect(() => patchHotKeyTrustedEvents('// drift')).toThrow(
      /patchHotKeyTrustedEvents: expected 1 anchor in vditor util\/hotKey\.ts, found 0 \(version drift\?\)/,
    )
    expect(() => patchHotKeyTrustedEvents(hotKeySource + hotKeySource)).toThrow(
      /found 2/,
    )
    expect(() =>
      patchDigitChordsUntrusted(
        commonEventSource.replace('/^Digit[1-6]$/', '/^Digit[1-5]$/'),
      ),
    ).toThrow(/patchDigitChordsUntrusted: expected 1 anchor.*found 0/)
    expect(() =>
      patchDigitChordsUntrusted(
        commonEventSource.replace('/^Digit[7-9]$/', '/^Numpad[7-9]$/'),
      ),
    ).toThrow(/patchDigitChordsUntrusted: expected 1 anchor.*found 0/)
    expect(() => patchWysiwygBlockquoteExits('// drift')).toThrow(
      /patchWysiwygBlockquoteExits: expected 1 anchor.*found 0/,
    )
    expect(() =>
      patchWysiwygBlockquoteExits(
        wysiwygKeydownSource.replace('range.setStartBefore(topBQElement);', ''),
      ),
    ).toThrow(/blockquote exit block not found.*version drift/)
    expect(() =>
      patchWysiwygBlockquoteExits(
        wysiwygKeydownSource.replace(
          '            scrollCenter(vditor);\n            event.preventDefault();\n            return true;\n        }\n    }\n',
          '',
        ),
      ),
    ).toThrow(/blockquote exit block not found/)
  })
})

// Task 580 CP2-14 — Vditor's block-escape arrows ignore an arrow held with Alt, Ctrl or Meta, so a
// bound default key (Alt+Up/Down Move Block, Shift+Alt+Left/Right) runs only its VS Code command.
// Task 714 adds Shift+ArrowUp/Down: a selection key never escapes the block or edits the document.
describe('Task 580 CP2-14 modified-arrow block-escape patch', () => {
  const source = read(
    '../../media-src/node_modules/vditor/src/ts/util/fixBrowserBehavior.ts',
  )
  const patched = patchModifiedArrowBlockEscape(source)
  const GUARD =
    'if (((event.altKey || event.ctrlKey || event.metaKey) && event.key.indexOf("Arrow") === 0) || (event.shiftKey && (event.key === "ArrowUp" || event.key === "ArrowDown"))) {'

  it('guards insertAfterBlock and insertBeforeBlock before any position work', () => {
    for (const name of ['insertAfterBlock', 'insertBeforeBlock']) {
      const start = patched.indexOf(`export const ${name} = (`)
      const guard = patched.indexOf(GUARD, start)
      expect(guard, name).toBeGreaterThan(start)
      expect(guard, name).toBeLessThan(
        patched.indexOf('const position = getSelectPosition(', start),
      )
    }
    expect(patched.split(GUARD)).toHaveLength(3)
  })

  // Task 714 (D2): a selection key must not edit, so Shift+ArrowUp/Down joins the modified arrows
  // that skip Vditor's block escape. Shift+ArrowLeft/Right stay on Vditor's path (outside D2).
  it('the guard skips Alt, Ctrl, Meta and Shift+Up/Down arrows; plain and Backspace pass', () => {
    const condition = GUARD.slice('if ('.length, -') {'.length)
    const blocked = new Function('event', `return Boolean(${condition})`) as (
      event: Partial<KeyboardEvent>,
    ) => boolean
    for (const key of ['ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight']) {
      expect(blocked({ key, altKey: true }), key).toBe(true)
      expect(blocked({ key, ctrlKey: true }), key).toBe(true)
      expect(blocked({ key, metaKey: true }), key).toBe(true)
      expect(blocked({ key, shiftKey: true, altKey: true }), key).toBe(true)
      expect(blocked({ key }), key).toBe(false)
    }
    for (const key of ['ArrowUp', 'ArrowDown'])
      expect(blocked({ key, shiftKey: true }), key).toBe(true)
    for (const key of ['ArrowLeft', 'ArrowRight'])
      expect(blocked({ key, shiftKey: true }), key).toBe(false)
    expect(blocked({ key: 'Backspace', ctrlKey: true })).toBe(false)
    expect(blocked({ key: 'Backspace', shiftKey: true })).toBe(false)
  })

  it("leaves fixTable's row moves to plain ArrowUp/ArrowDown only", () => {
    for (const key of ['ArrowUp', 'ArrowDown'])
      expect(patched).toContain(
        `        if (event.key === "${key}" && !event.shiftKey && !event.altKey && !event.ctrlKey && !event.metaKey) {\n            event.preventDefault();\n`,
      )
    expect(patched).not.toContain(
      '        if (event.key === "ArrowUp") {\n            event.preventDefault();\n',
    )
  })

  it('is chained into the fixBrowserBehavior.ts registry entry with the other patches', () => {
    const entry = VDITOR_TS_PATCHES.find(({ file }) =>
      file.test('/vditor/src/ts/util/fixBrowserBehavior.ts'),
    )
    const chained = entry!.transform(source)
    expect(chained.split(GUARD)).toHaveLength(3)
    expect(chained).toContain('vmdeEditableText')
  })

  it('fails the build when an anchor drifts or repeats', () => {
    expect(() => patchModifiedArrowBlockEscape('// drift')).toThrow(
      /patchModifiedArrowBlockEscape: expected 1 anchor in vditor util\/fixBrowserBehavior\.ts, found 0 \(version drift\?\)/,
    )
    expect(() => patchModifiedArrowBlockEscape(source + source)).toThrow(
      /found 2/,
    )
  })
})

// Task 580 CP3-2 (Policy 6) — Vditor's raw-string labels show names only, with no key.
describe('Task 580 CP3-2 key-hint removal patches', () => {
  const KEY_HINT = /updateHotkeyTip\(|&lt;[⌘⇧⌥]|"<" \+/
  const headingsSource = read(
    '../../media-src/node_modules/vditor/src/ts/toolbar/Headings.ts',
  )
  const editModeSource = read(
    '../../media-src/node_modules/vditor/src/ts/toolbar/EditMode.ts',
  )
  const popoverSource = read(
    '../../media-src/node_modules/vditor/src/ts/wysiwyg/highlightToolbarWYSIWYG.ts',
  )
  const entryFor = (file: string) =>
    VDITOR_TS_PATCHES.find(({ file: re }) => re.test(file))!

  it('the Headings rows keep their level names and lose every key', () => {
    const patched = patchHeadingsKeyHints(headingsSource)
    expect(patched).toContain(
      '<button data-tag="h1" data-value="# ">${window.VditorI18n.heading1}</button>',
    )
    expect(patched).toContain(
      '<button data-tag="h6" data-value="###### ">${window.VditorI18n.heading6}</button>`;',
    )
    expect(patched).not.toMatch(KEY_HINT)
    expect(
      entryFor('/vditor/src/ts/toolbar/Headings.ts').transform(headingsSource),
    ).toBe(patched)
  })

  it('the edit-mode rows keep their mode names and lose every key', () => {
    const patched = patchEditModeKeyHints(editModeSource)
    expect(patched).toContain(
      '<button data-mode="wysiwyg">${window.VditorI18n.wysiwyg}</button>',
    )
    expect(patched).toContain(
      '<button data-mode="sv">${window.VditorI18n.splitView}</button>`;',
    )
    expect(patched).not.toMatch(KEY_HINT)
    // The registry entry chains the key-hint patch and V-S2 (task 733 / 015, Q-125).
    expect(
      entryFor('/vditor/src/ts/toolbar/EditMode.ts').transform(editModeSource),
    ).toBe(
      sourcePatches.patchEditModeSliced(
        sourcePatches.patchBeforeEditMode(
          sourcePatches.patchEditModeModelText(patched),
        ),
      ),
    )
  })

  it('the WYSIWYG popover labels and placeholders keep their names and lose every key', () => {
    const patched = patchWysiwygPopoverKeyHints(popoverSource)
    expect(patched).toContain(
      'left.setAttribute("aria-label", window.VditorI18n.alignLeft);',
    )
    expect(patched).toContain(
      'close.setAttribute("aria-label", window.VditorI18n.remove);',
    )
    expect(patched).toContain(
      'input.setAttribute("placeholder", window.VditorI18n.footnoteRef);',
    )
    expect(patched).toContain('inputWrap.setAttribute("aria-label", "ID");')
    expect(patched).not.toMatch(KEY_HINT)
    // Only the hint fragments go: the popover's own Alt+Enter handling stays.
    expect(patched.split('event.altKey').length).toBe(
      popoverSource.split('event.altKey').length,
    )
    expect(
      entryFor('/vditor/src/ts/wysiwyg/highlightToolbarWYSIWYG.ts').transform(
        popoverSource,
      ),
    ).toBe(patched)
  })

  it('fails the build when an anchor drifts or repeats', () => {
    expect(() => patchHeadingsKeyHints('// drift')).toThrow(
      /patchHeadingsKeyHints: expected 1 anchor in vditor toolbar\/Headings\.ts, found 0 \(version drift\?\)/,
    )
    expect(() =>
      patchEditModeKeyHints(editModeSource + editModeSource),
    ).toThrow(/patchEditModeKeyHints: expected 1 anchor.*found 2/)
    expect(() => patchWysiwygPopoverKeyHints('// drift')).toThrow(
      /patchWysiwygPopoverKeyHints: expected 1 "⇧⌘L" anchor\(s\).*found 0/,
    )
    expect(() =>
      patchWysiwygPopoverKeyHints(
        `${popoverSource}\nx.setAttribute("title", "a" + updateHotkeyTip("⌘K"));`,
      ),
    ).toThrow(/an unlisted updateHotkeyTip\( call remains/)
  })
})

describe('patchUndoPendingDiagramReset (task 623 — pending diagram previews are reset in undo snapshots)', () => {
  const ANCHOR = '        const text = cloneElement.innerHTML;'
  const count = (code: string, needle: string) => code.split(needle).length - 1
  const upstream = () =>
    patchUndoSeedBaseline(
      patchUndoRestoreCaretFallback(
        patchUndoCaretSplitRestore(patchDmpInterop(undoSource)),
      ),
    )
  const chained = () => patchUndoPendingDiagramReset(upstream())
  const addCaretOf = (code: string) => {
    const match = /\n {4}private addCaret\(/.exec(code)
    if (!match) throw new Error('addCaret not found')
    const start = match.index + 1
    const end = code.indexOf('\n    }\n', start)
    return code.slice(start, end + '\n    }\n'.length)
  }
  const { JSDOM } = require('jsdom')
  // Run the patched addCaret against a jsdom editor and return the snapshot HTML.
  const snapshot = (html: string, mode = 'ir') => {
    const dom = new JSDOM(`<!doctype html><div id="root">${html}</div>`)
    const { document } = dom.window
    const root = document.getElementById('root') as HTMLElement
    const { code: js } = transformSync(
      `class T {\n${addCaretOf(chained())}}\nreturn T;`,
      { loader: 'ts' },
    )
    const T = new Function('getSelection', 'setSelectionFocus', 'document', js)(
      () => ({ rangeCount: 0 }),
      () => undefined,
      document,
    )
    const vditor = { currentMode: mode, [mode]: { element: root } }
    const text = new T().addCaret(vditor)
    return { text, root, document }
  }
  const pendingBlock = (lang: string, extra = '', source = 'graph TD;A-->B') =>
    `<div class="vditor-ir__node"><pre class="vditor-ir__marker--pre"><code>${source}</code></pre>` +
    `<pre class="vditor-ir__preview" data-render="1"><code class="language-${lang}" data-code="x"${extra}>${source}</code></pre></div>`

  it('the anchor appears exactly once in the shipped undo source chain', () => {
    expect(count(upstream(), ANCHOR)).toBe(1)
  })

  it('throws instead of applying itself twice', () => {
    expect(() => patchUndoPendingDiagramReset(chained())).toThrow(
      /patchUndoPendingDiagramReset: .*already patched/,
    )
  })

  it('throws when the anchor is missing', () => {
    expect(() =>
      patchUndoPendingDiagramReset(upstream().replace(ANCHOR, '/* gone */')),
    ).toThrow(/patchUndoPendingDiagramReset: expected 1 .*anchor.*found 0/)
  })

  it('throws when the anchor is duplicated', () => {
    expect(() =>
      patchUndoPendingDiagramReset(`${upstream()}\n${ANCHOR}\n`),
    ).toThrow(/patchUndoPendingDiagramReset: expected 1 .*anchor.*found 2/)
  })

  it('the registry entry chains the reset after the seed-baseline patch', () => {
    const entry = VDITOR_TS_PATCHES.find((e) =>
      e.file.test('vditor/src/ts/undo/index.ts'),
    )
    // Task 617's first-position re-sync wraps it (its own describe pins it).
    expect(entry!.transform(undoSource, 'vditor/src/ts/undo/index.ts')).toBe(
      patchUndoUnitEngine(
        patchUndoBlockScopedRestore(patchUndoFirstPositionResync(chained())),
      ),
    )
  })

  it.each(['mermaid', 'abc', 'flowchart'])(
    'resets a pending %s preview and strips the reserve attributes',
    (lang) => {
      const { text, root } = snapshot(
        pendingBlock(
          lang,
          ' data-processed="true" data-vmde-cache-reserve="1" data-vmde-cache-hit="1" data-vmde-render-key="k"',
        ),
      )
      const doc = new JSDOM(text).window.document
      const preview = doc.querySelector('.vditor-ir__preview') as HTMLElement
      const target = preview.firstElementChild as HTMLElement
      expect(preview.getAttribute('data-render')).toBe('2')
      for (const attr of [
        'data-processed',
        'data-vmde-cache-reserve',
        'data-vmde-cache-hit',
        'data-vmde-render-key',
      ])
        expect(target.hasAttribute(attr)).toBe(false)
      expect(target.getAttribute('data-code')).toBe('x')
      expect(target.textContent).toBe('graph TD;A-->B')
      // the live DOM is untouched
      const live = root.querySelector('.vditor-ir__preview') as HTMLElement
      expect(live.getAttribute('data-render')).toBe('1')
      expect(live.firstElementChild!.getAttribute('data-processed')).toBe(
        'true',
      )
    },
  )

  it('leaves a rendered (svg) target unchanged', () => {
    const html = pendingBlock('mermaid', ' data-processed="true"').replace(
      '>graph TD;A-->B</code></pre></div>',
      '><svg><g></g></svg></code></pre></div>',
    )
    const { text } = snapshot(html)
    const preview = new JSDOM(text).window.document.querySelector(
      '.vditor-ir__preview',
    ) as HTMLElement
    expect(preview.getAttribute('data-render')).toBe('1')
    expect(preview.firstElementChild!.getAttribute('data-processed')).toBe(
      'true',
    )
    expect(preview.querySelector('svg')).not.toBeNull()
  })

  it('leaves an error target unchanged', () => {
    const html = pendingBlock('mermaid', ' data-processed="true"').replace(
      '>graph TD;A-->B</code></pre></div>',
      '><div class="vmde-diagram-error">bad</div></code></pre></div>',
    )
    const { text } = snapshot(html)
    const preview = new JSDOM(text).window.document.querySelector(
      '.vditor-ir__preview',
    ) as HTMLElement
    expect(preview.getAttribute('data-render')).toBe('1')
    expect(preview.querySelector('.vmde-diagram-error')).not.toBeNull()
  })

  it('leaves a hoist-deferred target unchanged', () => {
    const { text } = snapshot(
      pendingBlock(
        'mermaid',
        ' data-processed="true" data-vmde-hoist-deferred="1" data-vmde-cache-reserve="1"',
      ),
    )
    const preview = new JSDOM(text).window.document.querySelector(
      '.vditor-ir__preview',
    ) as HTMLElement
    expect(preview.getAttribute('data-render')).toBe('1')
    expect(preview.firstElementChild!.getAttribute('data-processed')).toBe(
      'true',
    )
    expect(
      preview.firstElementChild!.getAttribute('data-vmde-cache-reserve'),
    ).toBe('1')
  })

  it('does not copy a caret marker from the source into the target', () => {
    const { text } = snapshot(
      pendingBlock(
        'mermaid',
        ' data-processed="true"',
        'A<span class="vditor-wbr"></span>-->B',
      ),
    )
    const preview = new JSDOM(text).window.document.querySelector(
      '.vditor-ir__preview',
    ) as HTMLElement
    expect(preview.firstElementChild!.innerHTML).toBe('A--&gt;B')
    expect(preview.firstElementChild!.querySelector('.vditor-wbr')).toBeNull()
  })
})

describe('patchUndoFirstPositionResync (task 617 — a first-keydown marker insert must not shrink an element-endpoint selection)', () => {
  const ANCHOR =
    '        const text = this.addCaret(vditor);\n' +
    '        if (text.replace("<wbr>", "").replace(" vditor-ir__node--expand", "")'
  const count = (code: string, needle: string) => code.split(needle).length - 1
  const upstream = () =>
    patchUndoPendingDiagramReset(
      patchUndoSeedBaseline(
        patchUndoRestoreCaretFallback(
          patchUndoCaretSplitRestore(patchDmpInterop(undoSource)),
        ),
      ),
    )
  const chained = () => patchUndoFirstPositionResync(upstream())
  const method = (code: string, name: string) => {
    const match = new RegExp(`\\n    (?:public|private) ${name}\\(`).exec(code)
    if (!match) throw new Error(`method ${name} not found`)
    const start = match.index + 1
    const end = code.indexOf('\n    }\n', start)
    return code.slice(start, end + '\n    }\n'.length)
  }

  it('the anchor appears exactly once in the shipped undo source, and in recordFirstPosition only', () => {
    expect(count(undoSource, ANCHOR)).toBe(1)
    expect(count(upstream(), ANCHOR)).toBe(1)
    expect(upstream().indexOf(ANCHOR)).toBeGreaterThan(
      upstream().indexOf('public recordFirstPosition('),
    )
  })

  it('throws instead of applying itself twice', () => {
    expect(() => patchUndoFirstPositionResync(chained())).toThrow(
      /patchUndoFirstPositionResync: .*already patched/,
    )
  })

  it('throws when the anchor is missing', () => {
    expect(() =>
      patchUndoFirstPositionResync(upstream().replace(ANCHOR, '/* gone */')),
    ).toThrow(/patchUndoFirstPositionResync: expected 1 .*anchor.*found 0/)
  })

  it('throws when the anchor is duplicated', () => {
    expect(() =>
      patchUndoFirstPositionResync(`${upstream()}\n${ANCHOR}\n`),
    ).toThrow(/patchUndoFirstPositionResync: expected 1 .*anchor.*found 2/)
  })

  it('the registry entry chains the re-sync after the diagram reset', () => {
    const entry = VDITOR_TS_PATCHES.find((e) =>
      e.file.test('vditor/src/ts/undo/index.ts'),
    )
    const patched = entry!.transform(undoSource, 'vditor/src/ts/undo/index.ts')
    // Task 720's block-scoped restore wraps it (its own describe pins it).
    expect(patched).toBe(
      patchUndoUnitEngine(patchUndoBlockScopedRestore(chained())),
    )
    expect(() => transformSync(patched, { loader: 'ts' })).not.toThrow()
  })

  it('changes recordFirstPosition only, leaving every other method byte-for-byte unchanged', () => {
    const before = upstream()
    const after = chained()
    for (const name of [
      'addToUndoStack',
      'addCaret',
      'renderDiff',
      'undo',
      'redo',
      'vmdeSeedBaseline',
    ])
      expect(method(after, name)).toBe(method(before, name))
    expect(method(after, 'recordFirstPosition')).not.toBe(
      method(before, 'recordFirstPosition'),
    )
    // The upstream return conditions and the stored-text rewrite stay as they are.
    expect(method(after, 'recordFirstPosition')).toContain(
      'this[vditor.currentMode].undoStack[0][0].diffs[0][1] = text;',
    )
  })

  // Run the patched recordFirstPosition against a stub selection and an addCaret that records order.
  const run = (selectionStub: Record<string, unknown>) => {
    const body = method(chained(), 'recordFirstPosition')
    const { code: js } = transformSync(
      `class T {\n    vmdeSeedBaseline() { return false; }\n    vmdeSeedEvent: unknown;\n    addCaret() { log.push('addCaret'); return 'text'; }\n    ir = {};\n${body}}\nreturn T;`,
      { loader: 'ts' },
    )
    const log: string[] = []
    const selection = {
      rangeCount: 1,
      isCollapsed: false,
      setBaseAndExtent: (...args: unknown[]) =>
        log.push(`setBaseAndExtent:${args.join(',')}`),
      ...selectionStub,
    }
    const T = new Function(
      'getSelection',
      'document',
      'isFirefox',
      'isSafari',
      'Node',
      'log',
      js,
    )(
      () => selection,
      { documentElement: { hasAttribute: () => false } },
      () => false,
      () => false,
      { TEXT_NODE: 3 },
      log,
    )
    const undo = new T()
    undo.ir = { undoStack: [[{ diffs: [[0, 'text']] }]], redoStack: [] }
    undo.sv = undo.ir
    undo.wysiwyg = undo.ir
    undo.recordFirstPosition(
      { currentMode: 'ir' },
      { key: 'Delete', isComposing: false, keyCode: 46 },
    )
    return log
  }
  const root = { nodeType: 1 }
  const textNode = { nodeType: 3 }

  it('writes a non-collapsed element-endpoint selection again right after addCaret', () => {
    expect(
      run({
        anchorNode: root,
        anchorOffset: 0,
        focusNode: root,
        focusOffset: 5,
      }),
    ).toEqual([
      'addCaret',
      'setBaseAndExtent:[object Object],0,[object Object],5',
    ])
  })

  it('also covers a selection with a single element endpoint', () => {
    expect(
      run({
        anchorNode: textNode,
        anchorOffset: 2,
        focusNode: root,
        focusOffset: 3,
      }),
    ).toEqual([
      'addCaret',
      'setBaseAndExtent:[object Object],2,[object Object],3',
    ])
  })

  it('leaves a collapsed caret and a text-only selection to the upstream behavior', () => {
    expect(
      run({
        isCollapsed: true,
        anchorNode: root,
        anchorOffset: 0,
        focusNode: root,
        focusOffset: 0,
      }),
    ).toEqual(['addCaret'])
    expect(
      run({
        anchorNode: textNode,
        anchorOffset: 1,
        focusNode: textNode,
        focusOffset: 4,
      }),
    ).toEqual(['addCaret'])
  })
})

describe('patchUndoBlockScopedRestore (task 720 — Undo/Redo restore only the changed blocks)', () => {
  const IMPORT = 'import {renderToc} from "../util/toc";'
  const RESTORE =
    '        this[vditor.currentMode].lastText = text;\n' +
    '        vditor[vditor.currentMode].element.innerHTML = text;'
  const ECHARTS =
    '            vditor[vditor.currentMode].element.querySelectorAll(`.vditor-${vditor.currentMode}__preview`)\n' +
    '                .forEach((blockElement: HTMLElement) => {\n' +
    '                    if (blockElement.parentElement.querySelector(".language-echarts")) {'
  const RENDER =
    "            vditor[vditor.currentMode].element.querySelectorAll(`.vditor-${vditor.currentMode}__preview[data-render='2']`)\n" +
    '                .forEach((blockElement: HTMLElement) => {\n' +
    '                    processCodeRender(blockElement, vditor);'
  const LATE_RENDER =
    "        vditor[vditor.currentMode].element.querySelectorAll(`.vditor-${vditor.currentMode}__preview[data-render='2']`)\n" +
    '            .forEach((item: HTMLElement) => {\n' +
    '                processCodeRender(item, vditor);'
  const ANCHORS: [string, string][] = [
    ['import', IMPORT],
    ['restore', RESTORE],
    ['echarts', ECHARTS],
    ['render', RENDER],
    ['late-render', LATE_RENDER],
  ]
  const count = (code: string, needle: string) => code.split(needle).length - 1
  const upstream = () =>
    patchUndoFirstPositionResync(
      patchUndoPendingDiagramReset(
        patchUndoSeedBaseline(
          patchUndoRestoreCaretFallback(
            patchUndoCaretSplitRestore(patchDmpInterop(undoSource)),
          ),
        ),
      ),
    )
  const chained = () => patchUndoBlockScopedRestore(upstream())
  const method = (code: string, name: string) => {
    const match = new RegExp(`\\n    (?:public|private) ${name}\\(`).exec(code)
    if (!match) throw new Error(`method ${name} not found`)
    const start = match.index + 1
    const end = code.indexOf('\n    }\n', start)
    return code.slice(start, end + '\n    }\n'.length)
  }

  it('each anchor appears exactly once in the shipped undo source and after the other undo patches', () => {
    for (const [, anchor] of ANCHORS) {
      expect(count(undoSource, anchor)).toBe(1)
      expect(count(upstream(), anchor)).toBe(1)
    }
  })

  it('throws instead of applying itself twice', () => {
    expect(() => patchUndoBlockScopedRestore(chained())).toThrow(
      /patchUndoBlockScopedRestore: .*already patched/,
    )
  })

  it.each(ANCHORS)(
    'throws naming %s when its anchor is missing',
    (label, anchor) => {
      expect(() =>
        patchUndoBlockScopedRestore(upstream().replace(anchor, '/* gone */')),
      ).toThrow(
        new RegExp(
          `patchUndoBlockScopedRestore: expected 1 ${label} anchor.*found 0`,
        ),
      )
    },
  )

  it.each(ANCHORS)(
    'throws naming %s when its anchor is duplicated',
    (label, anchor) => {
      expect(() =>
        patchUndoBlockScopedRestore(`${upstream()}\n${anchor}\n`),
      ).toThrow(
        new RegExp(
          `patchUndoBlockScopedRestore: expected 1 ${label} anchor.*found 2`,
        ),
      )
    },
  )

  it('replaces the whole-root assignment, keeps lastText = text and reads the previous snapshot first', () => {
    const body = method(chained(), 'renderDiff')
    expect(body).not.toContain('element.innerHTML = text')
    const previous = body.indexOf(
      'const vmdePreviousSnapshot = this[vditor.currentMode].lastText;',
    )
    const assign = body.indexOf('this[vditor.currentMode].lastText = text;')
    const restore = body.indexOf(
      'const vmdeRestoreSnapshotBlocksRange = vmdeRestoreSnapshotBlocks(\n' +
        '            vditor[vditor.currentMode].element, vmdePreviousSnapshot, text);',
    )
    // The Task 597 capture still runs first, against the old DOM and lastText.
    const capture = body.indexOf('vmdeRestoreBridge?.capture(')
    expect(capture).toBeGreaterThan(-1)
    expect(previous).toBeGreaterThan(capture)
    expect(assign).toBeGreaterThan(previous)
    expect(restore).toBeGreaterThan(assign)
    expect(count(body, 'this[vditor.currentMode].lastText = text;')).toBe(1)
    expect(restore).toBeLessThan(
      body.indexOf('vmdeRestoreBridge.usableMarker('),
    )
  })

  it('scopes all three preview passes to the replaced range and imports the helper from the webview source', () => {
    const patched = chained()
    const body = method(patched, 'renderDiff')
    expect(
      count(body, 'vditor[vditor.currentMode].element.querySelectorAll('),
    ).toBe(0)
    expect(
      count(body, 'vmdeRestoreSnapshotBlocksRange.querySelectorAll('),
    ).toBe(3)
    expect(patched).toContain(
      'import {restoreSnapshotBlocks as vmdeRestoreSnapshotBlocks} from "../../../../../src/editing/undo-block-restore";',
    )
    // Lexical resolution, like esbuild's `preserveSymlinks` (Task 694): a worktree links
    // media-src/node_modules to the main checkout, and the import must resolve inside this one.
    const undoDir = fileURLToPath(
      new URL(
        '../../media-src/node_modules/vditor/src/ts/undo/',
        import.meta.url,
      ),
    )
    expect(
      existsSync(
        path.resolve(
          undoDir,
          '../../../../../src/editing/undo-block-restore.ts',
        ),
      ),
    ).toBe(true)
  })

  it('changes renderDiff and the imports only, leaving every other method byte-for-byte unchanged', () => {
    const before = upstream()
    const after = chained()
    for (const name of [
      'addToUndoStack',
      'addCaret',
      'undo',
      'redo',
      'recordFirstPosition',
      'vmdeSeedBaseline',
    ])
      expect(method(after, name)).toBe(method(before, name))
    // The marker branch, the bridge restore and the toolbar tail are unchanged.
    const tail = (code: string) => {
      const body = method(code, 'renderDiff')
      return body.slice(
        body.indexOf('        // Task 597 (VMDE patch): a marker at the root'),
      )
    }
    expect(
      tail(after)
        .replace(
          / *\/\/ Task 720 \(VMDE patch\): render only the replaced previews\.\n/,
          '',
        )
        .replace(
          'vmdeRestoreSnapshotBlocksRange.querySelectorAll(',
          'vditor[vditor.currentMode].element.querySelectorAll(',
        ),
    ).toBe(tail(before))
  })

  it('the registry entry chains this patch last, and the result compiles', () => {
    const entry = VDITOR_TS_PATCHES.find((e) =>
      e.file.test('vditor/src/ts/undo/index.ts'),
    )
    const patched = entry!.transform(undoSource, 'vditor/src/ts/undo/index.ts')
    expect(patched).toBe(patchUndoUnitEngine(chained()))
    expect(() => transformSync(patched, { loader: 'ts' })).not.toThrow()
  })

  describe('patched renderDiff against a jsdom editor', () => {
    const { JSDOM } = require('jsdom')
    const p = (text: string) => `<p data-block="0">${text}</p>`
    const preview = (id: string, lang: string, render: string) =>
      `<div class="vditor-ir__node" data-type="code-block" data-block="0" id="${id}"><pre class="vditor-ir__marker--pre vditor-ir__marker"><code class="language-${lang}">${id}</code></pre><pre class="vditor-ir__preview" data-render="${render}"><code class="language-${lang}">${id}</code></pre></div>`
    // Runs the patched renderDiff with the real helper; dependencies are stubs that record calls.
    const run = (
      live: string,
      previous: string,
      restored: string,
      isRedo: boolean,
    ) => {
      const dom = new JSDOM(
        `<!doctype html><div class="vditor-ir"><pre class="vditor-reset">${live}</pre></div>`,
      )
      const { document } = dom.window
      const root = document.querySelector('pre') as HTMLElement
      const before = Array.from(root.childNodes)
      const calls: string[] = []
      const { code: js } = transformSync(
        `class T {\n${method(chained(), 'renderDiff')}}\nreturn T;`,
        { loader: 'ts' },
      )
      const g = globalThis as Record<string, unknown>
      const savedDocument = g.document
      g.document = document
      try {
        const T = new Function(
          'window',
          'getSelection',
          'setRangeByWbr',
          'scrollCenter',
          'renderToc',
          'execAfterRender',
          'highlightToolbar',
          'enableToolbar',
          'disableToolbar',
          'processCodeRender',
          'vmdeRestoreSnapshotBlocks',
          js,
        )(
          {},
          () => ({ rangeCount: 0 }),
          (el: HTMLElement) => {
            calls.push(
              `setRangeByWbr:${el.querySelector('wbr')?.parentElement?.textContent}`,
            )
            el.querySelector('wbr')?.remove()
          },
          () => calls.push('scrollCenter'),
          () => calls.push('renderToc'),
          () => calls.push('execAfterRender'),
          () => calls.push('highlightToolbar'),
          () => undefined,
          () => undefined,
          (el: HTMLElement) =>
            calls.push(`processCodeRender:${el.closest('[id]')?.id}`),
          restoreSnapshotBlocks,
        )
        const undo = new T()
        undo.ir = { lastText: previous, undoStack: [], redoStack: [] }
        undo.dmp = {
          patch_apply: () => [restored],
          patch_deepCopy: (state: unknown[]) => [...state],
        }
        const vditor = {
          currentMode: 'ir',
          ir: { element: root },
          toolbar: { elements: {} },
          lute: {
            SpinVditorIRDOM: (html: string) => {
              calls.push('spin')
              return html.replace('data-render="1"', 'data-render="2"')
            },
          },
        }
        undo.renderDiff([{ diffs: [] }], vditor, isRedo)
        return {
          calls,
          lastText: undo.ir.lastText,
          keptAt: Array.from(root.childNodes).map((n) =>
            before.indexOf(n as never),
          ),
          html: root.innerHTML,
        }
      } finally {
        g.document = savedDocument
      }
    }

    it.each([false, true])(
      'keeps unchanged blocks and renders only replaced previews (isRedo=%s)',
      (isRedo) => {
        // Live: a rendered ECharts block and a still-pending diagram, both unchanged. The restored
        // snapshot changes the paragraph, which holds the caret marker, and inserts a pending one.
        const kept = [
          preview('chart', 'echarts', '1'),
          preview('pending', 'mermaid', '2'),
        ]
        const previous = [...kept, p('b qzx')].join('')
        const restored = [
          ...kept,
          preview('fresh', 'mermaid', '2'),
          p('b<wbr>'),
        ].join('')
        const result = run(previous, previous, restored, isRedo)
        expect(result.lastText).toBe(restored)
        expect(result.keptAt).toEqual([0, 1, -1, -1])
        // Both processCodeRender passes see the replaced preview only; no ECharts re-spin.
        expect(
          result.calls.filter((c) => c.startsWith('processCodeRender')),
        ).toEqual(['processCodeRender:fresh', 'processCodeRender:fresh'])
        expect(result.calls).not.toContain('spin')
        expect(result.calls).toContain('setRangeByWbr:b')
        expect(result.calls.indexOf('setRangeByWbr:b')).toBeLessThan(
          result.calls.indexOf('execAfterRender'),
        )
      },
    )

    it('re-spins a replaced ECharts block and renders it after the spin', () => {
      const previous = [p('a'), preview('chart', 'echarts', '1')].join('')
      const restored = [
        p('a'),
        preview('chart', 'echarts', '1').replace(
          '>chart</code></pre><pre',
          '>chart2</code></pre><pre',
        ),
      ].join('')
      const result = run(previous, previous, restored, false)
      expect(result.keptAt).toEqual([0, -1])
      expect(result.calls.filter((c) => c === 'spin')).toHaveLength(1)
      expect(
        result.calls.filter((c) => c.startsWith('processCodeRender')),
      ).toEqual(['processCodeRender:chart', 'processCodeRender:chart'])
    })

    it('falls back to the whole root, with whole-root preview passes, when the live root is not aligned', () => {
      const previous = [p('a'), p('b qzx')].join('')
      const restored = [preview('x', 'mermaid', '2'), p('a'), p('b')].join('')
      const result = run(
        `${previous}<div>stray</div>`,
        previous,
        restored,
        false,
      )
      expect(result.html).toBe(restored)
      expect(result.keptAt).toEqual([-1, -1, -1])
      expect(
        result.calls.filter((c) => c.startsWith('processCodeRender')),
      ).toEqual(['processCodeRender:x', 'processCodeRender:x'])
    })
  })
})

describe('cancelled composition guard (Task 711)', () => {
  // The composition listeners of a mode's index.ts after the registry transform, run against stubs:
  // `this.element` records the listeners and carries the editor text, `input` records its calls.
  const listeners = (source: string, file: string, start: string) => {
    const entry = VDITOR_TS_PATCHES.find((e) => e.file.test(file))
    const patched = entry!.transform(source, file)
    const from = patched.indexOf(start) + start.length
    const to = patched.indexOf('this.element.addEventListener("input"', from)
    expect(from).toBeGreaterThan(start.length - 1)
    expect(to).toBeGreaterThan(from)
    const { code: js } = transformSync(patched.slice(from, to), {
      loader: 'ts',
    })
    return js
  }
  const harness = (js: string) => {
    const handlers: Record<string, (event: { data: string }) => void> = {}
    const element = {
      textContent: 'Cancel target word here',
      addEventListener: (type: string, handler: (event: never) => void) => {
        handlers[type] = handler
      },
    }
    const self: {
      element: typeof element
      composingLock: boolean
      vmdeAfterRender?: { timer: number }
    } = { element, composingLock: false }
    const inputs: unknown[] = []
    const cleared: unknown[] = []
    new Function(
      'vditor',
      'input',
      'isFirefox',
      'getSelection',
      'hasClosestByHeadings',
      'renderToc',
      'clearTimeout',
      js,
    ).call(
      self,
      {},
      (...args: unknown[]) => inputs.push(args),
      () => false,
      () => ({
        getRangeAt: () => ({ cloneRange: () => 'range', startContainer: {} }),
      }),
      () => false,
      () => undefined,
      (timer: unknown) => cleared.push(timer),
    )
    return { handlers, element, self, inputs, cleared }
  }
  const modes = [
    {
      name: 'IR',
      source: irSource,
      file: 'vditor/src/ts/ir/index.ts',
      start: 'hidePanel(vditor, ["hint"]);\n        });',
    },
    {
      name: 'WYSIWYG',
      source: wysiwygSource,
      file: 'vditor/src/ts/wysiwyg/index.ts',
      start: '// 中文处理',
    },
  ]

  it('fails loudly when an anchor is missing or the patch runs twice', () => {
    for (const [patch, source, name] of [
      [patchIrCancelledComposition, irSource, 'ir'],
      [patchWysiwygCancelledComposition, wysiwygSource, 'wysiwyg'],
    ] as const) {
      expect(() => patch('// unrelated source')).toThrow(
        new RegExp(`patchCancelledComposition\\(${name}\\): expected 1`),
      )
      expect(() => patch(patch(source))).toThrow(/already patched/)
      expect(() => transformSync(patch(source), { loader: 'ts' })).not.toThrow()
    }
  })

  for (const mode of modes) {
    const run = () => harness(listeners(mode.source, mode.file, mode.start))

    it(`${mode.name}: an empty compositionend with unchanged text skips input() and releases the lock`, () => {
      const { handlers, self, inputs } = run()
      handlers.compositionstart({ data: '' })
      expect(self.composingLock).toBe(true)
      handlers.compositionend({ data: '' })
      expect(inputs).toEqual([])
      expect(self.composingLock).toBe(false)
    })

    it(`${mode.name}: a committed composition still runs input() once`, () => {
      const { handlers, element, self, inputs } = run()
      handlers.compositionstart({ data: '' })
      element.textContent = 'Cancel target wordX here'
      handlers.compositionend({ data: 'X' })
      expect(inputs).toHaveLength(1)
      expect(self.composingLock).toBe(false)
    })

    it(`${mode.name}: an empty compositionend that changed the text still runs input()`, () => {
      const { handlers, element, inputs } = run()
      handlers.compositionstart({ data: '' })
      element.textContent = 'Cancel target word here'
      handlers.compositionend({ data: '' })
      expect(inputs).toHaveLength(1)
    })

    it(`${mode.name}: a compositionend without a recorded start still runs input()`, () => {
      const { handlers, inputs } = run()
      handlers.compositionend({ data: '' })
      expect(inputs).toHaveLength(1)
    })

    it(`${mode.name}: each composition is judged from its own start`, () => {
      const { handlers, element, inputs } = run()
      handlers.compositionstart({ data: '' })
      handlers.compositionend({ data: '' })
      element.textContent = 'Cancel target wordY here'
      handlers.compositionend({ data: '' })
      expect(inputs).toHaveLength(1)
    })
  }

  // WYSIWYG's input listener calls afterRenderEvent for the composition's own input events (IR
  // returns before processAfterRender), so its Task 601 record publishes after compositionend.
  describe('WYSIWYG after-render record', () => {
    const run = () =>
      harness(
        listeners(
          wysiwygSource,
          'vditor/src/ts/wysiwyg/index.ts',
          '// 中文处理',
        ),
      )

    it('retires the record armed during a cancelled composition', () => {
      const { handlers, self, cleared } = run()
      handlers.compositionstart({ data: '' })
      self.vmdeAfterRender = { timer: 41 }
      handlers.compositionend({ data: '' })
      expect(cleared).toEqual([41])
      expect(self.vmdeAfterRender).toBeUndefined()
    })

    it('keeps a record that was already pending at compositionstart', () => {
      const { handlers, self, cleared } = run()
      self.vmdeAfterRender = { timer: 7 }
      handlers.compositionstart({ data: '' })
      self.vmdeAfterRender = { timer: 42 }
      handlers.compositionend({ data: '' })
      expect(cleared).toEqual([])
      expect(self.vmdeAfterRender).toEqual({ timer: 42 })
    })

    it('keeps the record of a committed composition', () => {
      const { handlers, element, self, cleared, inputs } = run()
      handlers.compositionstart({ data: '' })
      self.vmdeAfterRender = { timer: 43 }
      element.textContent = 'Cancel target wordX here'
      handlers.compositionend({ data: 'X' })
      expect(cleared).toEqual([])
      expect(self.vmdeAfterRender).toEqual({ timer: 43 })
      expect(inputs).toHaveLength(1)
    })

    it('judges the pending record from each composition start', () => {
      const { handlers, self, cleared } = run()
      self.vmdeAfterRender = { timer: 7 }
      handlers.compositionstart({ data: '' })
      handlers.compositionend({ data: '' })
      self.vmdeAfterRender = undefined
      handlers.compositionstart({ data: '' })
      self.vmdeAfterRender = { timer: 44 }
      handlers.compositionend({ data: '' })
      expect(cleared).toEqual([44])
    })
  })
})

// Task 714 (D2, D5) — a Shift+Arrow selection key keeps the anchor where the user started. Vditor's
// inline-math Up/Down fix moved the range start out of the inline node, its IR and WYSIWYG keyup
// preview reveal collapsed a selection whose focus reached a rendered preview, and the hint list
// took Shift+ArrowUp/Down as its own navigation keys. Each path now skips a Shift-held arrow.
describe('Task 714 Shift+Arrow selection patches', () => {
  const vditorTs = (rel: string) =>
    read(`../../media-src/node_modules/vditor/src/ts/${rel}`)
  const irKeydown = vditorTs('ir/processKeydown.ts')
  const wysiwygKeydown = vditorTs('wysiwyg/processKeydown.ts')
  const wysiwygIndex = vditorTs('wysiwyg/index.ts')
  const hint = vditorTs('hint/index.ts')
  const INLINE_MATH_CALL = '    fixCursorDownInlineMath(range, event.key);\n'
  const INLINE_MATH_GUARDED =
    '    if (!event.shiftKey) {\n        fixCursorDownInlineMath(range, event.key);\n    }\n'
  const registry = (name: string) =>
    VDITOR_TS_PATCHES.find(({ file }) => file.test(`/vditor/src/ts/${name}`))

  it('skips the inline-math Up/Down fix for a Shift-held arrow in IR and WYSIWYG keydown', () => {
    for (const [name, source] of [
      ['ir/processKeydown.ts', irKeydown],
      ['wysiwyg/processKeydown.ts', wysiwygKeydown],
    ] as const) {
      expect(source, name).toContain(INLINE_MATH_CALL)
      const patched = patchShiftArrowInlineMath(source, name)
      expect(patched, name).toContain(INLINE_MATH_GUARDED)
      expect(
        patched.split('fixCursorDownInlineMath(range, event.key)'),
        name,
      ).toHaveLength(2)
      const chained = registry(name)!.transform(source)
      expect(chained, name).toContain(INLINE_MATH_GUARDED)
    }
  })

  // The keyup guards read the selection, not the Shift key: a user (and XTEST) may release Shift
  // before the arrow, so the arrow's keyup can arrive without shiftKey.
  it('IR keyup reveals the code behind a preview only for a collapsed caret', () => {
    const patched = patchIrShiftArrowPreview(irSource)
    expect(patched).toContain(
      '            if (previewRenderElement && range.collapsed) {\n',
    )
    expect(patched).not.toContain('            if (previewRenderElement) {\n')
    expect(registry('ir/index.ts')!.transform(irSource)).toContain(
      'if (previewRenderElement && range.collapsed) {',
    )
  })

  it('WYSIWYG keyup returns before the preview reveal when a selection exists', () => {
    const patched = patchWysiwygShiftArrowPreview(wysiwygIndex)
    const guard = patched.indexOf(
      '            if (!range.collapsed) {\n                return;\n            }\n',
    )
    expect(guard).toBeGreaterThan(
      patched.indexOf('vditor.hint.render(vditor);'),
    )
    expect(guard).toBeLessThan(
      patched.indexOf(
        'let previewElement = hasClosestByClassName(range.startContainer, "vditor-wysiwyg__preview");',
      ),
    )
    expect(registry('wysiwyg/index.ts')!.transform(wysiwygIndex)).toContain(
      '            if (!range.collapsed) {\n                return;\n            }\n            // 上下左右',
    )
  })

  it('the hint list keeps plain ArrowUp/Down and Enter, and lets Shift+ArrowUp/Down through', () => {
    const patched = patchHintShiftArrow(hint)
    const start = patched.indexOf(
      'public select(event: KeyboardEvent, vditor: IVditor) {',
    )
    const guard = patched.indexOf(
      'if (event.shiftKey && (event.key === "ArrowUp" || event.key === "ArrowDown")) {\n            return false;\n        }',
      start,
    )
    expect(guard).toBeGreaterThan(start)
    expect(guard).toBeLessThan(
      patched.indexOf('if (event.key === "ArrowDown") {', start),
    )
    expect(registry('hint/index.ts')!.transform(hint)).toContain(
      'if (event.shiftKey && (event.key === "ArrowUp" || event.key === "ArrowDown")) {',
    )
  })

  it('fails the build when an anchor drifts or repeats', () => {
    for (const patch of [
      (code: string) => patchShiftArrowInlineMath(code, 'ir/processKeydown.ts'),
      patchIrShiftArrowPreview,
      patchWysiwygShiftArrowPreview,
      patchHintShiftArrow,
    ])
      expect(() => patch('// drift')).toThrow(/found 0 \(version drift\?\)/)
    expect(() =>
      patchShiftArrowInlineMath(irKeydown + irKeydown, 'ir/processKeydown.ts'),
    ).toThrow(
      /patchShiftArrowInlineMath: expected 1 anchor in vditor ir\/processKeydown\.ts, found 2/,
    )
    expect(() => patchHintShiftArrow(hint + hint)).toThrow(/found 2/)
  })
})

// Task 733 / 002-T: the unit-spin build patches. They do not exist yet, so these cases fail.
describe('patchIrUnitSpin (task 733 / 002 — guard the IR block spin with the unit hook)', () => {
  const BLOCK_START =
    'const isIRElement = blockElement.isEqualNode(vditor.ir.element);'
  const BLOCK_END = '//  linkref 合并及添加'

  it('the shipped IR input has the block-start and tail anchors exactly once (pre-patch)', () => {
    expect(irInputSource.split(BLOCK_START)).toHaveLength(2)
    expect(irInputSource.split(BLOCK_END)).toHaveLength(2)
  })

  it('wraps the block in the hook guard and leaves the original code inside it', () => {
    const patched = patchIrUnitSpin(irInputSource)
    const guard =
      'if (!((window as any).__vmdeSpinUnit && (window as any).__vmdeSpinUnit(vditor, range, blockElement, event))) {'
    const compact = patched.replace(/\s+/g, ' ')
    expect(compact).toContain(guard.replace(/\s+/g, ' '))
    const guardAt = patched.indexOf('__vmdeSpinUnit')
    expect(guardAt).toBeLessThan(patched.indexOf(BLOCK_START))
    expect(patched.indexOf(BLOCK_START)).toBeLessThan(
      patched.indexOf(BLOCK_END),
    )
    // The block's own spin call is still reachable inside the guard.
    expect(patched).toContain('SpinVditorIRDOM')
    expect(patched).toContain(BLOCK_END)
  })

  it('runs the original block when the hook is absent or declines, and skips it when the hook handles the key', () => {
    const patched = patchIrUnitSpin(irInputSource)
    const guard =
      '!((window as any).__vmdeSpinUnit && (window as any).__vmdeSpinUnit(vditor, range, blockElement, event))'
    expect(patched).toContain(`if (${guard}) {`)
    const decide = (win: { __vmdeSpinUnit?: () => boolean }) =>
      new Function(
        'window',
        'vditor',
        'range',
        'blockElement',
        'event',
        `return ${guard.replace(/\(window as any\)/g, 'window')}`,
      )(win, {}, {}, {}, undefined) as boolean
    // true: the original block runs.
    expect(decide({})).toBe(true)
    expect(decide({ __vmdeSpinUnit: () => false })).toBe(true)
    // false: the hook handled the key and the block is skipped.
    expect(decide({ __vmdeSpinUnit: () => true })).toBe(false)
  })

  it('composes as the outermost transform of the ir/input.ts chain', () => {
    const entry = VDITOR_TS_PATCHES.find(({ file }) =>
      file.test('/vditor/src/ts/ir/input.ts'),
    )
    const chained = entry!.transform(irInputSource, {
      path: '/vditor/src/ts/ir/input.ts',
    })
    expect(chained).toContain(
      '__vmdeSpinUnit(vditor, range, blockElement, event)',
    )
    expect(chained).toContain('__vmdeTrySkipFenceSpin')
    expect(chained).toContain('__vmdeStripPreviewForSpin')
  })

  it('fails the build when an anchor drifts or repeats', () => {
    expect(() => patchIrUnitSpin('// drift')).toThrow(
      /patchIrUnitSpin: expected 1 anchor in vditor ir\/input\.ts, found 0 \(version drift\?\)/,
    )
    expect(() => patchIrUnitSpin(irInputSource + irInputSource)).toThrow(
      /found 2/,
    )
  })
})

describe('patchPasteUnitSpin (task 733 / 002 — guard the IR paste block spin)', () => {
  const IR_PASTE_SPIN =
    'blockElement.outerHTML = vditor.lute.SpinVditorIRDOM(blockElement.outerHTML);'

  it('the shipped paste handler has the IR spin anchor exactly once (pre-patch)', () => {
    expect(fixBrowserSource.split(IR_PASTE_SPIN)).toHaveLength(2)
  })

  it('guards the IR spin with the hook and an undefined event, keeping the original call', () => {
    const patched = patchPasteUnitSpin(fixBrowserSource)
    expect(patched).toContain(
      '__vmdeSpinUnit(vditor, range, blockElement, undefined)',
    )
    expect(patched).toContain(IR_PASTE_SPIN)
    expect(patched.indexOf('__vmdeSpinUnit')).toBeLessThan(
      patched.indexOf(IR_PASTE_SPIN),
    )
    // The WYSIWYG branch keeps its own call untouched.
    expect(patched).toContain(
      'blockElement.outerHTML = vditor.lute.SpinVditorDOM(blockElement.outerHTML);',
    )
  })

  it('composes with the fixBrowserBehavior.ts chain', () => {
    const entry = VDITOR_TS_PATCHES.find(({ file }) =>
      file.test('/vditor/src/ts/util/fixBrowserBehavior.ts'),
    )
    const chained = entry!.transform(fixBrowserSource)
    expect(chained).toContain(
      '__vmdeSpinUnit(vditor, range, blockElement, undefined)',
    )
    expect(chained).toContain('vmdeEditableText')
  })

  it('fails the build when the anchor drifts or repeats', () => {
    expect(() => patchPasteUnitSpin('// drift')).toThrow(
      /patchPasteUnitSpin: expected 1 anchor in vditor util\/fixBrowserBehavior\.ts, found 0 \(version drift\?\)/,
    )
    expect(() =>
      patchPasteUnitSpin(fixBrowserSource + fixBrowserSource),
    ).toThrow(/found 2/)
  })
})

// Task 733 (task 004): the outermost undo patch. Each method that changes or reads the history starts
// with a delegation to `window.__vmdeUnitHistory` when it claims the inner Vditor; the old engine and
// its seven patches stay bundled and run when it does not claim. `patchUndoUnitEngine` does not exist
// before task 004's patch segment, so these tests fail on the missing export.
describe('patchUndoUnitEngine (task 004 — the unit engine claims IR history)', () => {
  const UNDO_PATH = 'vditor/src/ts/undo/index.ts'
  const HOOK = '(window as any).__vmdeUnitHistory'
  // [method, signature anchor, hook call]
  const METHODS: [string, string, string][] = [
    ['clearStack', 'public clearStack(vditor: IVditor) {', 'clear(vditor)'],
    ['resetIcon', 'public resetIcon(vditor: IVditor) {', 'resetIcon(vditor)'],
    ['undo', 'public undo(vditor: IVditor) {', 'undo(vditor)'],
    ['redo', 'public redo(vditor: IVditor) {', 'redo(vditor)'],
    [
      'recordFirstPosition',
      'public recordFirstPosition(vditor: IVditor, event: KeyboardEvent) {',
      'recordFirstPosition(vditor, event)',
    ],
    [
      'vmdeSeedBaseline',
      'public vmdeSeedBaseline(vditor: IVditor, event?: Event): boolean {',
      'seedBaseline(vditor, event)',
    ],
    [
      'addToUndoStack',
      'public addToUndoStack(vditor: IVditor) {',
      'record(vditor)',
    ],
  ]
  const count = (code: string, needle: string) => code.split(needle).length - 1
  // The patches the unit patch wraps: the chain of the registry entry without its last element.
  const beforeUnit = () =>
    patchUndoBlockScopedRestore(
      patchUndoFirstPositionResync(
        patchUndoPendingDiagramReset(
          patchUndoSeedBaseline(
            patchUndoRestoreCaretFallback(
              patchUndoCaretSplitRestore(patchDmpInterop(undoSource)),
            ),
          ),
        ),
      ),
    )
  const method = (code: string, name: string) => {
    const match = new RegExp(`\\n    (?:public|private) ${name}\\(`).exec(code)
    if (!match) throw new Error(`method ${name} not found`)
    const start = match.index + 1
    return code.slice(start, code.indexOf('\n    }\n', start))
  }

  it('each anchor appears exactly once in the patched text before the unit patch', () => {
    for (const [, anchor] of METHODS) {
      expect(count(beforeUnit(), anchor)).toBe(1)
    }
  })

  it.each(METHODS)(
    '%s starts with the claim check and delegates once',
    (name, _anchor, call) => {
      const body = method(patchUndoUnitEngine(beforeUnit()), name)
      const lines = body.split('\n')
      expect(lines[1].trim()).toMatch(
        new RegExp(
          `^if \\(${HOOK.replace(/[().]/gu, '\\$&')} && ${HOOK.replace(/[().]/gu, '\\$&')}\\.claims\\(vditor\\)\\)`,
        ),
      )
      expect(count(body, `${HOOK}.${call}`)).toBe(1)
    },
  )

  it('inserts exactly seven delegations', () => {
    expect(count(patchUndoUnitEngine(beforeUnit()), '.claims(vditor)')).toBe(7)
  })

  it('throws instead of applying itself twice', () => {
    expect(() =>
      patchUndoUnitEngine(patchUndoUnitEngine(beforeUnit())),
    ).toThrow(/patchUndoUnitEngine: .*already patched/)
  })

  it.each(METHODS)('throws when the %s anchor is missing', (_name, anchor) => {
    expect(() =>
      patchUndoUnitEngine(beforeUnit().replace(anchor, '/* gone */')),
    ).toThrow(/patchUndoUnitEngine: expected 1 anchor.*found 0/)
  })

  it.each(METHODS)(
    'throws when the %s anchor is duplicated',
    (_name, anchor) => {
      expect(() => patchUndoUnitEngine(`${beforeUnit()}\n${anchor}\n`)).toThrow(
        /patchUndoUnitEngine: expected 1 anchor.*found 2/,
      )
    },
  )

  it('is the outermost patch of the registry chain and still parses', () => {
    const entry = VDITOR_TS_PATCHES.find((e) => e.file.test(UNDO_PATH))
    const patched = entry!.transform(undoSource, UNDO_PATH)
    expect(patched).toBe(patchUndoUnitEngine(beforeUnit()))
    expect(() => transformSync(patched, { loader: 'ts' })).not.toThrow()
  })

  describe('the bundled class', () => {
    // The class is bundled with the production registry transform in a child Node process (the
    // same approach as editing/undo-snapshot-neutral.test.ts) and run with a stub `window`.
    const BUNDLE_SCRIPT = `
import { build } from 'esbuild'
import { readFile } from 'node:fs/promises'
import path from 'node:path'
import { pathToFileURL } from 'node:url'
const root = process.argv[1]
const shared = await import(pathToFileURL(path.join(root, 'media-src/esbuild-shared.mjs')).href)
const entry = shared.VDITOR_TS_PATCHES.find((candidate) => candidate.file.test('vditor/src/ts/undo/index.ts'))
const { plugins, ...config } = shared.vditorSourceConfig
const result = await build({
  entryPoints: [path.join(root, 'media-src/node_modules/vditor/src/ts/undo/index.ts')],
  bundle: true, write: false, format: 'cjs', platform: 'browser', logLevel: 'error',
  ...config,
  plugins: [plugins[0], { name: 'undo-patches', setup(builder) {
    builder.onLoad({ filter: entry.file }, async (args) => ({
      loader: 'ts', contents: entry.transform(await readFile(args.path, 'utf8'), args.path),
    }))
  } }],
})
process.stdout.write(result.outputFiles[0].text)
`
    const root = path.resolve(fileURLToPath(import.meta.url), '../../..')
    type Hook = Record<string, ReturnType<typeof vi.fn>>
    function load(claims: boolean) {
      const text = execFileSync(
        process.execPath,
        ['--input-type=module', '-e', BUNDLE_SCRIPT, root],
        { cwd: root, encoding: 'utf8', maxBuffer: 64 * 1024 * 1024 },
      )
      const hook: Hook = {
        claims: vi.fn(() => claims),
        clear: vi.fn(),
        resetIcon: vi.fn(),
        undo: vi.fn(),
        redo: vi.fn(),
        record: vi.fn(),
        recordFirstPosition: vi.fn(),
        seedBaseline: vi.fn(() => true),
      }
      vi.stubGlobal('window', { __vmdeUnitHistory: hook })
      vi.stubGlobal('document', {})
      const module = { exports: {} as { Undo: new () => any } }
      new Function('module', 'exports', text)(module, module.exports)
      return { undo: new module.exports.Undo(), hook }
    }
    const vditor = { currentMode: 'ir', toolbar: { elements: {} } }
    // `load` stubs `window` for the bundled class; a failing test must not leak the stub.
    afterEach(() => vi.unstubAllGlobals())

    it('with claims false the old engine moves its stacks and no delegate runs', () => {
      const { undo, hook } = load(false)
      undo.ir.undoStack = [['x'], ['y']]
      undo.ir.redoStack = [['z']]
      undo.clearStack(vditor)
      expect(undo.ir.undoStack).toEqual([])
      expect(undo.ir.redoStack).toEqual([])
      expect(hook.claims).toHaveBeenCalledWith(vditor)
      for (const name of Object.keys(hook)) {
        if (name !== 'claims') expect(hook[name], name).not.toHaveBeenCalled()
      }
    })

    it('with claims true the delegates run and the old stacks do not move', () => {
      const { undo, hook } = load(true)
      undo.ir.undoStack = [['x'], ['y']]
      undo.ir.redoStack = [['z']]
      const event = {}
      undo.clearStack(vditor)
      undo.resetIcon(vditor)
      undo.undo(vditor)
      undo.redo(vditor)
      undo.addToUndoStack(vditor)
      undo.recordFirstPosition(vditor, event)
      expect(undo.vmdeSeedBaseline(vditor, event)).toBe(true)
      expect(undo.ir.undoStack).toEqual([['x'], ['y']])
      expect(undo.ir.redoStack).toEqual([['z']])
      expect(hook.clear).toHaveBeenCalledWith(vditor)
      expect(hook.resetIcon).toHaveBeenCalledWith(vditor)
      expect(hook.undo).toHaveBeenCalledWith(vditor)
      expect(hook.redo).toHaveBeenCalledWith(vditor)
      expect(hook.record).toHaveBeenCalledWith(vditor)
      expect(hook.recordFirstPosition).toHaveBeenCalledWith(vditor, event)
      expect(hook.seedBaseline).toHaveBeenCalledWith(vditor, event)
    })
  })
})

// Task 733 / 009 (shared rules 3.9) — the two scan patches. They are looked up on the module
// namespace so this file still loads before they exist.
type Patch = (code: string) => string
const namedPatch = (name: string): Patch => {
  const patch = (sourcePatches as Record<string, unknown>)[name]
  expect(typeof patch, `${name} is exported`).toBe('function')
  return patch as Patch
}
const countOf = (code: string, needle: string) => code.split(needle).length - 1
const irInputChain = () =>
  VDITOR_TS_PATCHES.find(({ file }) =>
    file.test('/vditor/src/ts/ir/input.ts'),
  )!.transform(irInputSource, { path: '/vditor/src/ts/ir/input.ts' })
const irIndexChain = () =>
  VDITOR_TS_PATCHES.find(({ file }) =>
    file.test('/vditor/src/ts/ir/index.ts'),
  )!.transform(irSource, { path: '/vditor/src/ts/ir/index.ts' })

describe('patchIrTrailingBlockLookups (task 733 / 009 — trailing block lookups through the hook)', () => {
  const DEFS_SELECTOR = "[data-type='link-ref-defs-block']"
  const NOTES_SELECTOR = "[data-type='footnotes-block']"
  const ANCHORS = [
    `vditor.ir.element.querySelectorAll("${DEFS_SELECTOR}").forEach((item) => {`,
    `vditor.ir.element.querySelectorAll("${NOTES_SELECTOR}").forEach((item) => {`,
    `const allLinkRefDefsElement = vditor.ir.element.querySelectorAll("${DEFS_SELECTOR}");`,
    `const allFootnoteElement = vditor.ir.element.querySelectorAll("${NOTES_SELECTOR}");`,
  ]

  it('each of the four lookup anchors occurs once in the shipped IR input (pre-patch)', () => {
    for (const anchor of ANCHORS) expect(countOf(irInputSource, anchor)).toBe(1)
  })

  it('throws a named error when an anchor is missing', () => {
    const patch = namedPatch('patchIrTrailingBlockLookups')
    expect(() => patch('// unrelated source')).toThrow(
      /patchIrTrailingBlockLookups/,
    )
  })

  it('is part of the ir/input.ts chain', () => {
    expect(irInputChain()).toContain('__vmdeTrailingBlocks')
  })

  // Runs the fully patched `input()` against a jsdom editor. Vditor's helpers are replaced by small
  // stand-ins; the spin returns `spun(html)` (identity by default). Every root `querySelectorAll`
  // for the two block types is recorded.
  const { JSDOM } = require('jsdom')
  const compileInput = () => {
    const code = irInputChain()
    const start = code.indexOf('export const input = ')
    expect(start).toBeGreaterThan(-1)
    const body = `${code.slice(start).replace('export const input = ', 'const input = ')}\nreturn input;`
    const { code: js } = transformSync(body, { loader: 'ts' })
    return js
  }
  const run = (options: {
    html: string
    caretBlock: number
    spun?: (html: string) => string
    hook?: (root: HTMLElement, type: string) => HTMLElement[] | undefined
    unitSpin?: boolean
    /** Further window hooks (task 733 / 017 V-D1). */
    win?: Record<string, unknown>
  }) => {
    const dom = new JSDOM(`<!doctype html><div id="root">${options.html}</div>`)
    const { document } = dom.window
    Object.defineProperty(dom.window.HTMLElement.prototype, 'innerText', {
      configurable: true,
      get(this: HTMLElement) {
        return this.textContent
      },
    })
    const root = document.getElementById('root') as HTMLElement
    const lookups: string[] = []
    const original = root.querySelectorAll.bind(root)
    root.querySelectorAll = ((selector: string) => {
      if (selector === DEFS_SELECTOR || selector === NOTES_SELECTOR)
        lookups.push(selector)
      return original(selector)
    }) as typeof root.querySelectorAll
    const block = root.children[options.caretBlock] as HTMLElement
    const range = document.createRange()
    range.setStart(block.firstChild ?? block, 0)
    range.collapse(true)
    const hook = options.hook ? vi.fn(options.hook) : undefined
    const win: Record<string, unknown> = {
      __vmdeDeferIrDiagramRender: () => undefined,
      __vmdeDeferRenderToc: () => undefined,
      ...(hook ? { __vmdeTrailingBlocks: hook } : {}),
      ...(options.unitSpin ? { __vmdeSpinUnit: () => true } : {}),
      ...options.win,
    }
    const topBlock = (node: Node | null): HTMLElement | false => {
      let el =
        node instanceof dom.window.Element
          ? (node as Element)
          : node?.parentElement
      while (el && el.parentElement !== root) el = el.parentElement
      return el && el.parentElement === root ? (el as HTMLElement) : false
    }
    const deps: Record<string, unknown> = {
      window: win,
      document,
      Constants: { ZWSP: '​' },
      isHeadingMD: () => false,
      isHrMD: () => false,
      getTopList: () => false,
      hasClosestBlock: topBlock,
      hasClosestByAttribute: (el: Element, attr: string, value: string) =>
        (el instanceof dom.window.Element &&
          el.closest(`[${attr}="${value}"]`)) ||
        false,
      hasClosestByClassName: () => false,
      hasClosestByTag: () => false,
      log: () => undefined,
      processCodeRender: () => undefined,
      getSelectPosition: () => ({ start: 0, end: 0 }),
      setRangeByWbr: () => undefined,
      renderToc: () => undefined,
      processAfterRender: () => undefined,
      getMarkdown: () => '',
    }
    const input = new Function(...Object.keys(deps), compileInput())(
      ...Object.values(deps),
    )
    const vditor = {
      ir: { element: root },
      lute: { SpinVditorIRDOM: options.spun ?? ((html: string) => html) },
      options: {
        debugger: false,
        counter: { enable: false },
        cache: { enable: false },
      },
    }
    input(vditor, range, true, undefined)
    const types = Array.from(
      root.children,
      (child) =>
        (child as HTMLElement).getAttribute('data-type') ??
        child.tagName.toLowerCase(),
    )
    return { lookups, hook, types }
  }
  const P = (text: string) => `<p data-block="0">${text}</p>`
  const DEFS =
    '<div data-block="0" data-type="link-ref-defs-block">[r]: https://example.com</div>'
  const NONE: HTMLElement[] = []

  it('with the hook absent the upstream lookups run, before and after the spin', () => {
    const { lookups, types } = run({
      html: P('a') + P('b') + DEFS,
      caretBlock: 0,
    })
    expect(lookups).toEqual([
      DEFS_SELECTOR,
      NOTES_SELECTOR,
      DEFS_SELECTOR,
      NOTES_SELECTOR,
    ])
    expect(types.at(-1)).toBe('link-ref-defs-block')
  })

  it('with the hook answering undefined (model not live) the upstream lookups run', () => {
    const { lookups } = run({
      html: P('a') + P('b'),
      caretBlock: 0,
      hook: () => undefined,
    })
    expect(lookups).toEqual([
      DEFS_SELECTOR,
      NOTES_SELECTOR,
      DEFS_SELECTOR,
      NOTES_SELECTOR,
    ])
  })

  it('live, a paragraph spin asks the hook four times and makes no root lookup', () => {
    const { lookups, hook } = run({
      html: P('a') + P('b'),
      caretBlock: 0,
      hook: () => NONE,
    })
    expect(lookups).toEqual([])
    expect(hook!.mock.calls.map(([, type]) => type)).toEqual([
      'link-ref-defs-block',
      'footnotes-block',
      'link-ref-defs-block',
      'footnotes-block',
    ])
  })

  it('live, a definitions block produced by the spin mid-document still moves to the end', () => {
    const { lookups, hook, types } = run({
      html: P('a') + P('b'),
      caretBlock: 0,
      spun: (html) => `${html}${DEFS}`,
      hook: () => NONE,
    })
    // Before the spin the hook answers; after it, the spun HTML holds a definitions block, so the
    // original lookups run and move it last.
    expect(hook).toHaveBeenCalledTimes(2)
    expect(lookups).toEqual([DEFS_SELECTOR, NOTES_SELECTOR])
    expect(types).toEqual(['p', 'p', 'link-ref-defs-block'])
  })

  it('live, after a unit spin the lookups after it use the hook', () => {
    const { lookups, hook } = run({
      html: P('a') + P('b'),
      caretBlock: 0,
      hook: () => NONE,
      unitSpin: true,
    })
    expect(lookups).toEqual([])
    expect(hook!.mock.calls.map(([, type]) => type)).toEqual([
      'link-ref-defs-block',
      'footnotes-block',
    ])
  })

  it('live, a trailing definitions block found by the hook is re-spun and stays last', () => {
    const { lookups, types } = run({
      html: P('a') + P('b') + DEFS,
      caretBlock: 0,
      hook: (root, type) =>
        type === 'link-ref-defs-block'
          ? [root.lastElementChild as HTMLElement]
          : NONE,
    })
    expect(lookups).toEqual([DEFS_SELECTOR, NOTES_SELECTOR])
    expect(types).toEqual(['p', 'p', 'link-ref-defs-block'])
  })

  // Task 733 / 017 (task 017 section 6.4, patch V-D1): a block spin takes the referenced definitions
  // as a context string from `window.__vmdeDefinitionContext` instead of removing the live definition
  // elements, and `window.__vmdeStripDefinitionContext` removes that context from the spin result, so
  // no definition moves to the end. Fails before 017-I2 on the missing patch.
  describe('patchIrDefinitionContext (task 733 / 017 V-D1)', () => {
    const CONTEXT_ANCHOR = 'if (!blockElement.innerText.startsWith("```")) {'
    const SPUN_ANCHOR =
      'log("SpinVditorIRDOM", html, "result", vditor.options.debugger);'
    const SENTINEL = '<p data-block="0">context</p>'
    const CONTEXT = `${SENTINEL}<div data-block="0" data-type="link-ref-defs-block">[c]: https://c.example</div>`
    const strip = (html: string) =>
      html.includes(SENTINEL)
        ? html.slice(0, html.indexOf(SENTINEL))
        : undefined
    const spinInputs = (inputs: string[]) => (html: string) => {
      inputs.push(html)
      return html
    }

    it('each anchor occurs once in the shipped IR input (pre-patch)', () => {
      expect(countOf(irInputSource, CONTEXT_ANCHOR)).toBe(1)
      expect(countOf(irInputSource, SPUN_ANCHOR)).toBe(1)
    })

    it('is exported, throws a named error on a missing anchor and is part of the chain', () => {
      const patch = namedPatch('patchIrDefinitionContext')
      expect(() => patch('// unrelated source')).toThrow(
        /patchIrDefinitionContext/,
      )
      expect(irInputChain()).toContain('__vmdeDefinitionContext')
      expect(irInputChain()).toContain('__vmdeStripDefinitionContext')
    })

    it('live, a paragraph spin takes the context, keeps the mid-document definition in place and makes no root lookup', () => {
      const inputs: string[] = []
      const { lookups, types } = run({
        html: P('a') + DEFS + P('b'),
        caretBlock: 0,
        hook: () => NONE,
        spun: spinInputs(inputs),
        win: {
          __vmdeDefinitionContext: () => CONTEXT,
          __vmdeStripDefinitionContext: strip,
        },
      })
      expect(inputs).toHaveLength(1)
      expect(inputs[0]).toContain(CONTEXT)
      expect(inputs[0]).not.toContain('[r]: https://example.com')
      expect(types).toEqual(['p', 'link-ref-defs-block', 'p'])
      expect(lookups).toEqual([])
    })

    it('a strip that refuses spins the original input again without the context (B-D3)', () => {
      const inputs: string[] = []
      const { types } = run({
        html: P('a') + DEFS + P('b'),
        caretBlock: 0,
        hook: () => NONE,
        spun: spinInputs(inputs),
        win: {
          __vmdeDefinitionContext: () => CONTEXT,
          __vmdeStripDefinitionContext: () => undefined,
        },
      })
      expect(inputs).toHaveLength(2)
      expect(inputs[1]).not.toContain(SENTINEL)
      expect(types).toEqual(['p', 'link-ref-defs-block', 'p'])
    })

    // Run 1 R-3 (D-13 stage F): a paragraph the user turns into a definition spins to a definitions block.
    // The spun HTML then holds one, so the trailing-lookup patch's `vmdeSpunTrailing` used to send the
    // after-spin merge to the root query, which moved the typed definition to the end. With the context
    // path taken, the definition stays where it was typed.
    it('live, a definition typed into a paragraph stays where it was typed', () => {
      const typedDef =
        '<div data-block="0" data-type="link-ref-defs-block">[n]: https://n.example</div>'
      const { lookups, types } = run({
        html: P('a') + P('[n]: https://n.example') + P('b'),
        caretBlock: 1,
        hook: () => NONE,
        spun: (html) =>
          html.replace(
            /<p data-block="0">(?:<wbr>)?\[n\]: https:\/\/n\.example<\/p>/u,
            typedDef,
          ),
        win: {
          __vmdeDefinitionContext: () => '',
          __vmdeStripDefinitionContext: (html: string) => html,
        },
      })
      expect(types).toEqual(['p', 'link-ref-defs-block', 'p'])
      expect(lookups).toEqual([])
    })

    it('with the context hook answering undefined the upstream path runs (definitions moved last)', () => {
      const { lookups, types } = run({
        html: P('a') + DEFS + P('b'),
        caretBlock: 0,
        win: { __vmdeDefinitionContext: () => undefined },
      })
      expect(lookups).toEqual([
        DEFS_SELECTOR,
        NOTES_SELECTOR,
        DEFS_SELECTOR,
        NOTES_SELECTOR,
      ])
      expect(types.at(-1)).toBe('link-ref-defs-block')
    })
  })
})

describe('patchIrBackspaceRootRead (task 733 / 009 — test the child count before serializing the root)', () => {
  const ANCHOR =
    'vditor.ir.element.innerHTML !== "" && vditor.ir.element.childNodes.length === 1 &&'
  const condition = (code: string) => {
    const start = code.indexOf(
      'if ((event.key === "Backspace" || event.key === "Delete") &&',
    )
    expect(start).toBeGreaterThan(-1)
    const end = code.indexOf(
      ') {',
      code.indexOf('textContent === "\\n")', start),
    )
    return code.slice(start + 'if '.length, end + 1)
  }
  const { JSDOM } = require('jsdom')
  const evaluate = (cond: string, html: string, key = 'Backspace') => {
    const dom = new JSDOM(`<!doctype html><div id="root">${html}</div>`)
    const root = dom.window.document.getElementById('root') as HTMLElement
    let reads = 0
    const proto = dom.window.Element.prototype
    const descriptor = Object.getOwnPropertyDescriptor(proto, 'innerHTML')!
    Object.defineProperty(root, 'innerHTML', {
      configurable: true,
      get() {
        reads++
        return descriptor.get!.call(root)
      },
    })
    const result = new Function('event', 'vditor', `return Boolean(${cond})`)(
      { key },
      { ir: { element: root } },
    ) as boolean
    return { result, reads }
  }
  const ROOTS = [
    '<p></p>',
    '<p>\n</p>',
    '<p>text</p>',
    '<p></p><p></p>',
    '<p>a</p><p>b</p><p>c</p>',
    '',
    '<div></div>',
  ]

  it('the anchor occurs once in the shipped IR index (pre-patch)', () => {
    expect(countOf(irSource, ANCHOR)).toBe(1)
  })

  it('throws a named error when the anchor is missing', () => {
    const patch = namedPatch('patchIrBackspaceRootRead')
    expect(() => patch('// unrelated source')).toThrow(
      /patchIrBackspaceRootRead/,
    )
  })

  it('keeps the condition unchanged for every root shape and key', () => {
    const upstream = condition(irSource)
    const patched = condition(irIndexChain())
    for (const html of ROOTS)
      for (const key of ['Backspace', 'Delete', 'a'])
        expect(evaluate(patched, html, key).result, `${key} ${html}`).toBe(
          evaluate(upstream, html, key).result,
        )
  })

  it('reads the root HTML only when the root has a single child', () => {
    const patched = condition(irIndexChain())
    expect(evaluate(patched, '<p>a</p><p>b</p><p>c</p>').reads).toBe(0)
    expect(evaluate(patched, '<p></p><p></p>').reads).toBe(0)
    expect(evaluate(patched, '<p></p>').reads).toBe(1)
  })
})

// Task 733 / 012-16 (D-13 design sections 2, 11.3 and 12.2): V-3a `patchIrCodeEnterDetachedRange`. The IR
// code block Enter branch of `fixCodeBlock` works on the live Range (`extractContents`, `insertNode`,
// `collapse`, then `setSelectionFocus`) before `IRInput`, so a DOM write alternates with live-range
// mutations and a selection write: about four layout flushes per Enter. With the guard constant
// `VDITOR_SINGLE_SELECTION_WRITE` on and the IR mode, the branch works on `range.cloneRange()`, skips the
// intermediate `setSelectionFocus` and passes the clone to `IRInput`, whose `setRangeByWbr` makes the only
// selection write. With the guard off (or in WYSIWYG) Vditor's branch runs unchanged. V-2 and V-3b are
// dropped (design section 12.2), so no other selection patch is tested here.
describe('patchIrCodeEnterDetachedRange (012-16 V-3a — one flush per IR code block Enter)', () => {
  const ENTER_ANCHOR =
    'range.extractContents();\n' +
    '        range.insertNode(document.createTextNode("\\n"));\n' +
    '        range.collapse(false);\n' +
    '        setSelectionFocus(range);'
  const BRANCH_START =
    'if (!isCtrl(event) && !event.altKey && event.key === "Enter") {\n' +
    '        if (!codeRenderElement.firstElementChild.textContent.endsWith("\\n")) {'
  const patch = (): ((code: string) => string) => {
    const fn = (sourcePatches as Record<string, unknown>)
      .patchIrCodeEnterDetachedRange
    expect(typeof fn, 'patchIrCodeEnterDetachedRange is exported').toBe(
      'function',
    )
    return fn as (code: string) => string
  }
  const count = (haystack: string, needle: string): number =>
    haystack.split(needle).length - 1
  /** The Enter branch of `fixCodeBlock`: from its condition to its `scrollCenter`. */
  const enterBranch = (code: string): string => {
    const start = code.indexOf(BRANCH_START)
    expect(start, 'the fixCodeBlock Enter branch').toBeGreaterThan(0)
    const end = code.indexOf('scrollCenter(vditor);', start)
    expect(end).toBeGreaterThan(start)
    return code.slice(start, end)
  }

  it('the shipped fixBrowserBehavior.ts has the Enter anchor exactly once, inside the fixCodeBlock Enter branch (pre-patch)', () => {
    expect(count(fixBrowserSource, ENTER_ANCHOR)).toBe(1)
    expect(count(fixBrowserSource, BRANCH_START)).toBe(1)
    expect(enterBranch(fixBrowserSource)).toContain(ENTER_ANCHOR)
    expect(enterBranch(fixBrowserSource)).toContain('IRInput(vditor, range);')
  })

  it('in IR with the guard on, the branch works on a clone, skips the intermediate write and passes the clone to IRInput', () => {
    const branch = enterBranch(patch()(fixBrowserSource))
    expect(branch).toContain('VDITOR_SINGLE_SELECTION_WRITE')
    expect(branch).toContain('vditor.currentMode === "ir"')
    expect(branch).toContain('range.cloneRange()')
    // The clone, not the live Range, reaches IRInput on the patched path.
    expect(branch).toMatch(/IRInput\(vditor, (?!range\))[A-Za-z_$][\w$]*\);/)
    // The patched path holds no setSelectionFocus: the only one left is Vditor's own branch.
    expect(count(branch, 'setSelectionFocus(')).toBe(1)
  })

  it('with the guard off (and in WYSIWYG) Vditor branch runs unchanged', () => {
    const branch = enterBranch(patch()(fixBrowserSource))
    expect(count(branch, ENTER_ANCHOR)).toBe(1)
    expect(branch).toContain('input(vditor, range);')
    expect(branch).toContain('IRInput(vditor, range);')
  })

  it('throws when the anchor count drifts (version-bump guard)', () => {
    const fn = patch()
    expect(() => fn('// unrelated source')).toThrow(
      /patchIrCodeEnterDetachedRange/,
    )
    expect(() => fn(fixBrowserSource + fixBrowserSource)).toThrow(
      /patchIrCodeEnterDetachedRange/,
    )
  })

  it('is chained into the fixBrowserBehavior.ts registry entry', () => {
    const entry = VDITOR_TS_PATCHES.find(({ file }) =>
      file.test('/vditor/src/ts/util/fixBrowserBehavior.ts'),
    )
    const branch = enterBranch(entry!.transform(fixBrowserSource))
    expect(branch).toContain('range.cloneRange()')
    expect(branch).toContain('VDITOR_SINGLE_SELECTION_WRITE')
  })

  // The clone must reach `setRangeByWbr` (`ir/input.ts`), or the patched branch would leave the caret
  // unwritten. Every `return` of the registry-transformed IR `input` before that call sits in the block
  // that excludes code blocks, or in the fence-skip hook, which needs an `insertText` event that
  // `fixCodeBlock` does not pass.
  it('no early return of the patched IR input before setRangeByWbr is reachable with a code-block range', () => {
    const entry = VDITOR_TS_PATCHES.find(({ file }) =>
      file.test('/vditor/src/ts/ir/input.ts'),
    )
    const code = entry!.transform(irInputSource)
    const start = code.indexOf('export const input = (')
    const end = code.indexOf('setRangeByWbr(vditor.ir.element, range);', start)
    expect(start).toBeGreaterThanOrEqual(0)
    expect(end).toBeGreaterThan(start)
    const guard =
      'if (blockElement && !ignoreSpace && blockElement.getAttribute("data-type") !== "code-block") {'
    const guardAt = code.indexOf(guard, start)
    expect(guardAt).toBeGreaterThan(start)
    // The guarded block ends at the brace that closes its opening one.
    let depth = 0
    let guardEnd = -1
    for (let i = guardAt + guard.length - 1; i < end; i++) {
      if (code[i] === '{') depth++
      else if (code[i] === '}' && --depth === 0) {
        guardEnd = i
        break
      }
    }
    expect(guardEnd).toBeGreaterThan(guardAt)
    const body = code.slice(start, end)
    const returns = [...body.matchAll(/\breturn\b/g)].map(
      (m) => start + (m.index ?? 0),
    )
    for (const at of returns) {
      const line = code.slice(
        code.lastIndexOf('\n', at) + 1,
        code.indexOf('\n', at),
      )
      const inGuard = at > guardAt && at < guardEnd
      const inFenceSkip = line.includes('__vmdeTrySkipFenceSpin')
      const inNestedFunction = /=>|function\b/.test(line)
      expect(
        inGuard || inFenceSkip || inNestedFunction,
        `reachable return before setRangeByWbr: ${line.trim()}`,
      ).toBe(true)
    }
  })
})

// ---- Task 733 / 013-T2: WYSIWYG unit patches V-W1 to V-W4 (shared rules 3.12; technical task 013 6.6) ----
describe('013 WYSIWYG unit patches (V-W1 to V-W4)', () => {
  type Patch = (code: string) => string
  /** The 013-I2 patch function `name`; a clear failure while it does not exist. */
  const patchNamed = (name: string): Patch => {
    const value = (sourcePatches as unknown as Record<string, unknown>)[name]
    if (typeof value !== 'function')
      throw new Error(`esbuild-shared exports no ${name} (013-I2)`)
    return value as Patch
  }
  const count = (code: string, needle: string): number =>
    code.split(needle).length - 1
  const SPIN_START =
    'const isWYSIWYGElement = blockElement.isEqualNode(vditor.wysiwyg.element);'
  const SPIN_END = 'let firstLinkRefDefElement: Element;'
  const HOOK_GUARD =
    'if (!((window as any).__vmdeSpinUnit && (window as any).__vmdeSpinUnit(vditor, range, blockElement, event))) {'
  const WYSIWYG_SPIN = 'html = vditor.lute.SpinVditorDOM(html);'
  const WYSIWYG_PASTE_SPIN =
    'blockElement.outerHTML = vditor.lute.SpinVditorDOM(blockElement.outerHTML);'
  const TRAILING_QUERIES = [
    `vditor.wysiwyg.element.querySelectorAll("[data-type='link-ref-defs-block']").forEach((item) => {`,
    `vditor.wysiwyg.element.querySelectorAll("[data-type='footnotes-block']").forEach((item) => {`,
    `const allLinkRefDefsElement = vditor.wysiwyg.element.querySelectorAll("[data-type='link-ref-defs-block']");`,
    `const allFootnoteElement = vditor.wysiwyg.element.querySelectorAll("[data-type='footnotes-block']");`,
  ]
  const WBR_SWEEP =
    'vditor.wysiwyg.element.querySelectorAll("wbr").forEach((wbr) => {'
  const PREVIEW_LOOP = `vditor.wysiwyg.element.querySelectorAll(".vditor-wysiwyg__preview[data-render='2']")`

  it('the shipped WYSIWYG input and paste handler hold every anchor exactly once (pre-patch)', () => {
    for (const anchor of [
      SPIN_START,
      SPIN_END,
      WYSIWYG_SPIN,
      WBR_SWEEP,
      PREVIEW_LOOP,
      ...TRAILING_QUERIES,
    ])
      expect(count(wysiwygInputSource, anchor), anchor).toBe(1)
    expect(count(fixBrowserSource, WYSIWYG_PASTE_SPIN)).toBe(1)
  })

  describe('V-W1 patchWysiwygUnitSpin', () => {
    it('wraps the span from the root check to the definitions merge in the hook guard', () => {
      const patched = patchNamed('patchWysiwygUnitSpin')(wysiwygInputSource)
      const compact = patched.replace(/\s+/g, ' ')
      expect(compact).toContain(HOOK_GUARD.replace(/\s+/g, ' '))
      expect(
        count(patched, '__vmdeSpinUnit(vditor, range, blockElement, event)'),
      ).toBe(1)
      const guardAt = patched.indexOf('__vmdeSpinUnit')
      expect(guardAt).toBeLessThan(patched.indexOf(SPIN_START))
      expect(patched.indexOf(SPIN_START)).toBeLessThan(
        patched.indexOf(WYSIWYG_SPIN),
      )
      // The guard closes before the definitions merge, which runs for every key.
      const closeAt = patched.lastIndexOf('}', patched.indexOf(SPIN_END))
      expect(closeAt).toBeGreaterThan(patched.indexOf(WYSIWYG_SPIN))
      expect(patched).toContain(SPIN_END)
      // The caret marker and the [style] sweep stay before the hook.
      expect(
        patched.indexOf('range.insertNode(document.createElement("wbr"));'),
      ).toBeLessThan(guardAt)
    })

    it('still parses as TypeScript and composes as the outermost transform of the wysiwyg/input.ts chain', () => {
      const patched = patchNamed('patchWysiwygUnitSpin')(wysiwygInputSource)
      expect(() => transformSync(patched, { loader: 'ts' })).not.toThrow()
      const entry = VDITOR_TS_PATCHES.find(({ file }) =>
        file.test('/vditor/src/ts/wysiwyg/input.ts'),
      )
      const chained = entry!.transform(wysiwygInputSource, {
        path: '/vditor/src/ts/wysiwyg/input.ts',
      })
      expect(chained).toContain(
        '__vmdeSpinUnit(vditor, range, blockElement, event)',
      )
      expect(chained).toContain('__vmdeTrailingBlocks')
      expect(() => transformSync(chained, { loader: 'ts' })).not.toThrow()
    })

    it('fails the build when an anchor drifts or repeats', () => {
      const patch = patchNamed('patchWysiwygUnitSpin')
      expect(() => patch('// drift')).toThrow(/found 0 \(version drift\?\)/)
      expect(() => patch(wysiwygInputSource + wysiwygInputSource)).toThrow(
        /found 2/,
      )
    })
  })

  describe('V-W2 patchPasteUnitSpin, WYSIWYG branch', () => {
    it('guards both the IR and the WYSIWYG paste spin with the hook and an undefined event', () => {
      const patched = patchPasteUnitSpin(fixBrowserSource)
      expect(
        count(
          patched,
          '__vmdeSpinUnit(vditor, range, blockElement, undefined)',
        ),
      ).toBe(2)
      expect(patched).toContain(WYSIWYG_PASTE_SPIN)
      const wysiwygAt = patched.indexOf(WYSIWYG_PASTE_SPIN)
      const guardAt = patched.lastIndexOf('__vmdeSpinUnit', wysiwygAt)
      expect(guardAt).toBeGreaterThan(-1)
      expect(wysiwygAt - guardAt).toBeLessThan(200)
    })
  })

  describe('V-W3 patchWysiwygTrailingBlockLookups', () => {
    it('routes the four trailing-block queries through the hook with the root query as fallback', () => {
      const patched = patchNamed('patchWysiwygTrailingBlockLookups')(
        wysiwygInputSource,
      )
      expect(
        count(
          patched,
          '(window as any).__vmdeTrailingBlocks?.(vditor.wysiwyg.element, "link-ref-defs-block")',
        ),
      ).toBe(2)
      expect(
        count(
          patched,
          '(window as any).__vmdeTrailingBlocks?.(vditor.wysiwyg.element, "footnotes-block")',
        ),
      ).toBe(2)
      // The original queries stay as the fallback after `??`.
      expect(
        count(
          patched,
          `?? vditor.wysiwyg.element.querySelectorAll("[data-type='link-ref-defs-block']")`,
        ),
      ).toBe(2)
      expect(() => transformSync(patched, { loader: 'ts' })).not.toThrow()
    })

    it('fails the build when a query drifts', () => {
      const patch = patchNamed('patchWysiwygTrailingBlockLookups')
      expect(() => patch('// drift')).toThrow(/found 0 \(version drift\?\)/)
    })
  })

  describe('V-W4 patchWysiwygScopedInputQueries', () => {
    it('scopes the caret-marker sweep to the block while the feed answers, else keeps the root query', () => {
      const patched = patchNamed('patchWysiwygScopedInputQueries')(
        wysiwygInputSource,
      )
      expect(patched).toContain('__vmdeTrailingBlocks')
      // The root sweep stays reachable as the fallback.
      expect(patched).toContain(
        'vditor.wysiwyg.element.querySelectorAll("wbr")',
      )
      expect(patched).toContain('blockElement.previousElementSibling')
      expect(() => transformSync(patched, { loader: 'ts' })).not.toThrow()
    })

    it('routes the fresh-preview loop through the diagram render hook, keeping the stock loop', () => {
      const patched = patchNamed('patchWysiwygScopedInputQueries')(
        wysiwygInputSource,
      )
      expect(patched).toContain('__vmdeDeferIrDiagramRender')
      expect(patched).toContain(PREVIEW_LOOP)
      expect(patched.indexOf('__vmdeDeferIrDiagramRender')).toBeLessThan(
        patched.indexOf(PREVIEW_LOOP),
      )
    })

    it('fails the build when an anchor drifts', () => {
      const patch = patchNamed('patchWysiwygScopedInputQueries')
      expect(() => patch('// drift')).toThrow(/found 0 \(version drift\?\)/)
    })
  })
})

// Task 733 / 015-T2, S-06 (task 015 sections 6.2 D-3, D-5, D-6 and 6.4): the Source build patches.
// V-S1 `patchSvInputCaretBlock` (sv/inputEvent.ts), V-S2 `patchEditModeModelText` (toolbar/EditMode.ts),
// V-S3 `patchSvSetValueSplit` (src/index.ts), V-S4 `patchPreviewSplitUnits` (preview/index.ts). Each
// asserts its anchors once, keeps the upstream code as the path taken when the hook is absent or
// declines, and is wired in the registry. Read through the module namespace so this file typechecks
// before the patches exist.
describe('Source unit patches V-S1 to V-S4 (task 733 / 015)', () => {
  type Patch = (code: string) => string
  const patchOf = (name: string): Patch | undefined =>
    (sourcePatches as unknown as Record<string, Patch | undefined>)[name]
  const svInputSource = read(
    '../../media-src/node_modules/vditor/src/ts/sv/inputEvent.ts',
  )
  const editModeSource = read(
    '../../media-src/node_modules/vditor/src/ts/toolbar/EditMode.ts',
  )
  const registryTransform = (file: string) => {
    const entry = VDITOR_TS_PATCHES.find((candidate) =>
      candidate.file.test(file),
    )
    expect(entry, file).toBeDefined()
    return entry?.transform as Patch
  }
  const compiles = (code: string) =>
    expect(() => transformSync(code, { loader: 'ts' })).not.toThrow()

  it('V-S1 asks __vmdeSvLocalSpin and __vmdeSvPlaceCaret and keeps the upstream merge, gather and caret write', () => {
    const patch = patchOf('patchSvInputCaretBlock')
    expect(typeof patch).toBe('function')
    const patched = patch?.(svInputSource) ?? ''
    expect(patched).toContain('__vmdeSvLocalSpin')
    expect(patched).toContain('__vmdeSvPlaceCaret')
    // The upstream lines stay for the declined path (`inputEvent.ts:135-160`, `:170-179`).
    expect(patched).toContain('blockElement.previousElementSibling.remove();')
    expect(patched).toContain(
      `vditor.sv.element.querySelectorAll("[data-type='link-ref-defs-block']")`,
    )
    expect(patched).toContain('setRangeByWbr(vditor.sv.element, range);')
    compiles(patched)
    expect(() => patch?.(patched)).toThrow()
    // No anchor: the patch refuses instead of returning the code unpatched.
    expect(() => patch?.('')).toThrow()
    expect(
      registryTransform('/vditor/src/ts/sv/inputEvent.ts')(svInputSource),
    ).toContain('__vmdeSvLocalSpin')
  })

  it('V-S2 takes __vmdeModeSwitchText and falls back to getMarkdown', () => {
    const patch = patchOf('patchEditModeModelText')
    expect(typeof patch).toBe('function')
    const patched = patch?.(editModeSource) ?? ''
    expect(patched).toContain('__vmdeModeSwitchText')
    expect(patched).toContain('getMarkdown(vditor)')
    compiles(patched)
    expect(() => patch?.(patched)).toThrow()
    const chained = registryTransform('/vditor/src/ts/toolbar/EditMode.ts')(
      editModeSource,
    )
    expect(chained).toContain('__vmdeModeSwitchText')
    // V-S2 is chained after the key-hint patch of the same entry (task 015 section 6.4), then the
    // 036 core C2 flush hook.
    expect(chained).toBe(
      sourcePatches.patchEditModeSliced(
        sourcePatches.patchBeforeEditMode(
          patch?.(sourcePatches.patchEditModeKeyHints(editModeSource)) ?? '',
        ),
      ),
    )
  })

  // 036 core C2 (R4.3): the flush hook is the first statement of `setEditMode`, applied exactly once.
  it('R4.3 calls __vmdeBeforeEditMode first in setEditMode, once', () => {
    const patch = sourcePatches.patchBeforeEditMode
    const patched = patch(editModeSource)
    expect(patched.split('__vmdeBeforeEditMode').length - 1).toBe(1)
    const body = patched.slice(patched.indexOf('export const setEditMode'))
    const hook = body.indexOf(
      '__vmdeBeforeEditMode?.(vditor, type, typeof event !== "string")',
    )
    expect(hook).toBeGreaterThan(0)
    // Before the Markdown read, the panel hide and the surface change.
    expect(hook).toBeLessThan(body.indexOf('hidePanel(vditor'))
    expect(hook).toBeLessThan(body.indexOf('getMarkdown(vditor)'))
    compiles(patched)
    expect(() => patch(patched)).toThrow(/already patched/)
    expect(() => patch('')).toThrow()
    const chained = registryTransform('/vditor/src/ts/toolbar/EditMode.ts')(
      editModeSource,
    )
    expect(chained.split('__vmdeBeforeEditMode').length - 1).toBe(1)
  })

  it("V-S3 builds Source setValue with processSpinVditorSVDOM's split", () => {
    const patch = patchOf('patchSvSetValueSplit')
    expect(typeof patch).toBe('function')
    const patched = patch?.(vditorIndexSource) ?? ''
    const setValue = patched.slice(patched.indexOf('public setValue('))
    // The build sits behind its run-time switch comment (D-14 review A-1).
    expect(setValue.slice(0, 700)).toContain('processSpinVditorSVDOM(')
    compiles(patched)
    expect(() => patch?.(patched)).toThrow()
    expect(
      registryTransform('/vditor/src/index.ts')(vditorIndexSource),
    ).toContain('processSpinVditorSVDOM(')
  })

  // D-14 review A-1: V-S3 and V-S3b choose their Source build at run time from the Source switch hook,
  // and keep Vditor's original code as the branch taken with the switch off or without the hook.
  it('V-S3 keeps the one-div Source setValue behind the run-time Source switch', () => {
    const patched = patchOf('patchSvSetValueSplit')?.(vditorIndexSource) ?? ''
    const setValue = patched.slice(patched.indexOf('public setValue('))
    const build = setValue.slice(0, 700)
    expect(build).toContain('(window as any).__vmdeSourceUnitsOn?.()')
    expect(build).toContain('? processSpinVditorSVDOM(markdown, this.vditor)')
    expect(build).toContain(
      ": `<div data-block='0'>${this.vditor.lute.SpinVditorSVDOM(markdown)}</div>`;",
    )
    compiles(patched)
  })

  it('V-S3b keeps both upstream split regexes behind the run-time Source switch', () => {
    const patch = patchOf('patchSvSplitAnyBreak')
    expect(typeof patch).toBe('function')
    const patched = patch?.(svProcessSource) ?? ''
    expect(
      patched.split('(window as any).__vmdeSourceUnitsOn?.() ?'),
    ).toHaveLength(3)
    // The upstream regex stays, once per site, as the off branch.
    const upstream =
      '/<span data-type="newline"><br \\/><span style="display: none">\\n<\\/span><\\/span><span data-type="newline"><br \\/><span style="display: none">\\n<\\/span><\\/span></g)'
    expect(patched.split(` : ${upstream}`)).toHaveLength(3)
    compiles(patched)
    expect(() => patch?.(patched)).toThrow(/already patched/)
    expect(() => patch?.('')).toThrow(/found 0/)
    expect(
      registryTransform('/vditor/src/ts/sv/process.ts')(svProcessSource),
    ).toContain('__vmdeSourceUnitsOn')
  })

  it('V-S4 asks __vmdeRenderSplitPreview after the full-Preview hook', () => {
    const patch = patchOf('patchPreviewSplitUnits')
    expect(typeof patch).toBe('function')
    const chained = registryTransform('/vditor/src/ts/preview/index.ts')(
      previewSource,
    )
    const full = chained.indexOf('__vmdeRenderFullPreview')
    const split = chained.indexOf('__vmdeRenderSplitPreview')
    expect(full).toBeGreaterThan(-1)
    expect(split).toBeGreaterThan(full)
    compiles(chained)
  })
})

// Task 733 / 020 (W-D, Q-172): `patchWysiwygBackspaceRootRead`, the WYSIWYG copy of
// `patchIrBackspaceRootRead`. The Backspace/Delete keyup tested `innerHTML` (a whole-root serialization)
// before the child count; the operands are reordered, and the condition is unchanged.
describe('patchWysiwygBackspaceRootRead (task 733 / 020 — test the child count before serializing the root)', () => {
  const ANCHOR =
    'vditor.wysiwyg.element.innerHTML !== "" && vditor.wysiwyg.element.childNodes.length === 1 &&'
  const PATCHED =
    'vditor.wysiwyg.element.childNodes.length === 1 && vditor.wysiwyg.element.innerHTML !== "" &&'
  const wysiwygIndexChain = () =>
    VDITOR_TS_PATCHES.find(({ file }) =>
      file.test('/vditor/src/ts/wysiwyg/index.ts'),
    )!.transform(wysiwygSource, { path: '/vditor/src/ts/wysiwyg/index.ts' })
  const condition = (code: string) => {
    const start = code.indexOf(
      'if ((event.key === "Backspace" || event.key === "Delete") &&',
    )
    expect(start).toBeGreaterThan(-1)
    const end = code.indexOf(
      ') {',
      code.indexOf('textContent === "\\n")', start),
    )
    return code.slice(start + 'if '.length, end + 1)
  }
  const { JSDOM } = require('jsdom')
  const evaluate = (cond: string, html: string, key = 'Backspace') => {
    const dom = new JSDOM(`<!doctype html><div id="root">${html}</div>`)
    const root = dom.window.document.getElementById('root') as HTMLElement
    let reads = 0
    const descriptor = Object.getOwnPropertyDescriptor(
      dom.window.Element.prototype,
      'innerHTML',
    )!
    Object.defineProperty(root, 'innerHTML', {
      configurable: true,
      get() {
        reads++
        return descriptor.get!.call(root)
      },
    })
    const result = new Function('event', 'vditor', `return Boolean(${cond})`)(
      { key },
      { wysiwyg: { element: root } },
    ) as boolean
    return { result, reads }
  }
  const ROOTS = [
    '<p></p>',
    '<p>\n</p>',
    '<p>text</p>',
    '<p></p><p></p>',
    '<p>a</p><p>b</p><p>c</p>',
    '',
    '<div></div>',
  ]

  it('the anchor occurs once in the shipped WYSIWYG index (pre-patch)', () => {
    expect(countOf(wysiwygSource, ANCHOR)).toBe(1)
  })

  it('throws a named error when the anchor is missing', () => {
    const patch = namedPatch('patchWysiwygBackspaceRootRead')
    expect(() => patch('// unrelated source')).toThrow(
      /patchWysiwygBackspaceRootRead/,
    )
  })

  it('keeps the condition unchanged for every root shape and key', () => {
    const upstream = condition(wysiwygSource)
    const patched = condition(wysiwygIndexChain())
    for (const html of ROOTS)
      for (const key of ['Backspace', 'Delete', 'a'])
        expect(evaluate(patched, html, key).result, `${key} ${html}`).toBe(
          evaluate(upstream, html, key).result,
        )
  })

  it('reads the root HTML only when the root has a single child', () => {
    const patched = condition(wysiwygIndexChain())
    expect(evaluate(patched, '<p>a</p><p>b</p><p>c</p>').reads).toBe(0)
    expect(evaluate(patched, '<p></p><p></p>').reads).toBe(0)
    expect(evaluate(patched, '<p></p>').reads).toBe(1)
  })

  it('the registry chain applies it once', () => {
    const chained = wysiwygIndexChain()
    expect(countOf(chained, PATCHED)).toBe(1)
    expect(countOf(chained, ANCHOR)).toBe(0)
  })
})

// Task 733 / 045 (F2): the Source edit-render signal runs before `preview.render`, for an
// edit-driven render only, and is chained once in the registry.
describe('patchSvRenderEditSignal (task 733 / 045)', () => {
  const ANCHOR = '    vditor.preview.render(vditor);'
  const entry = () =>
    VDITOR_TS_PATCHES.filter((e) => e.file.test('/vditor/src/ts/sv/process.ts'))
  const body = (code: string) =>
    code.slice(
      code.indexOf('export const processAfterRender'),
      code.indexOf('export const processHeading'),
    )

  it('signals an edit-driven render before the preview, once, in the shipped chain', () => {
    const patch = sourcePatches.patchSvRenderEditSignal
    expect(svProcessSource.split(ANCHOR)).toHaveLength(2)
    const patched = patch(svProcessSource)
    const render = body(patched)
    const hook = render.indexOf('(window as any).__vmdeSourceRenderEdit?.();')
    expect(hook).toBeGreaterThan(render.indexOf('if (options.enableInput) {'))
    expect(hook).toBeLessThan(render.indexOf(ANCHOR))
    expect(() => transformSync(patched, { loader: 'ts' })).not.toThrow()
    expect(() => patch(patched)).toThrow(/already patched/)
    expect(() => patch('')).toThrow(/found 0/)
    expect(entry()).toHaveLength(1)
    const chained = entry()[0].transform(
      svProcessSource,
      'vditor/src/ts/sv/process.ts',
    )
    expect(chained.split('__vmdeSourceRenderEdit')).toHaveLength(2)
    expect(body(chained).indexOf('__vmdeSourceRenderEdit')).toBeLessThan(
      body(chained).indexOf(ANCHOR),
    )
  })

  it('calls the hook only when the render passes enableInput', () => {
    const patched = body(sourcePatches.patchSvRenderEditSignal(svProcessSource))
    const start = patched.indexOf('    if (options.enableHint) {')
    const end = patched.indexOf(ANCHOR) + ANCHOR.length
    const { code: js } = transformSync(patched.slice(start, end), {
      loader: 'ts',
    })
    const run = new Function('vditor', 'options', 'window', js)
    const order: string[] = []
    const vditor = {
      hint: { render: () => order.push('hint') },
      preview: { render: () => order.push('preview') },
    }
    const win = { __vmdeSourceRenderEdit: () => order.push('signal') }
    run(vditor, { enableHint: false, enableInput: true }, win)
    run(vditor, { enableHint: false, enableInput: false }, win)
    run(vditor, { enableHint: false, enableInput: true }, {})
    expect(order).toEqual(['signal', 'preview', 'preview', 'preview'])
  })
})

// Task 733 / 045 (F2): Vditor's Source `compositionend` handler asks the hook before its rebuild; a
// `false` answer (a composition that changed nothing) skips `inputEvent`, and the composing lock is
// released either way. Chained after `patchSvCopyGuard` in the one `sv/index.ts` entry.
describe('patchSvCompositionEndRebuild (task 733 / 045)', () => {
  const svIndexSource = read(
    '../../media-src/node_modules/vditor/src/ts/sv/index.ts',
  )
  const LISTENER = 'this.element.addEventListener("compositionend", '
  const entry = () =>
    VDITOR_TS_PATCHES.filter((e) => e.file.test('/vditor/src/ts/sv/index.ts'))
  const chained = () =>
    entry()[0].transform(svIndexSource, 'vditor/src/ts/sv/index.ts')
  // The shipped `compositionend` listener, compiled; `this`, `isFirefox` and `inputEvent` are its inputs.
  const listener = () => {
    const code = chained()
    const at = code.indexOf(LISTENER) + LISTENER.length
    const end = code.indexOf('\n        });', at)
    const { code: js } = transformSync(
      `const listener = ${code.slice(at, end)}\n};`,
      { loader: 'ts' },
    )
    return new Function(
      'self',
      'isFirefox',
      'inputEvent',
      'vditor',
      'window',
      `${js.replace(/\bthis\b/g, 'self')}\nreturn listener`,
    )
  }

  it('asks the hook before the rebuild, once, in the shipped chain', () => {
    const patch = sourcePatches.patchSvCompositionEndRebuild
    expect(svIndexSource.split(LISTENER)).toHaveLength(2)
    const patched = patch(svIndexSource)
    expect(() => transformSync(patched, { loader: 'ts' })).not.toThrow()
    expect(() => patch(patched)).toThrow(/already patched/)
    expect(() => patch('')).toThrow(/found 0/)
    expect(entry()).toHaveLength(1)
    expect(chained().split('__vmdeSourceCompositionEnd')).toHaveLength(2)
    // The copy guard of the same entry is still applied.
    expect(chained()).toContain('__vmdeExpandToLine')
  })

  it('skips only the rebuild of an end the hook answers false for', () => {
    const run = (win: Record<string, unknown>, firefox = false) => {
      const calls: string[] = []
      const self = { composingLock: true }
      listener()(
        self,
        () => firefox,
        () => calls.push('inputEvent'),
        {},
        win,
      )(new Event('compositionend'))
      return { calls, lock: self.composingLock }
    }
    const answer = (value: boolean | undefined) => ({
      __vmdeSourceCompositionEnd: () => value,
    })
    expect(run(answer(true))).toEqual({ calls: ['inputEvent'], lock: false })
    expect(run(answer(undefined))).toEqual({
      calls: ['inputEvent'],
      lock: false,
    })
    expect(run({})).toEqual({ calls: ['inputEvent'], lock: false })
    expect(run(answer(false))).toEqual({ calls: [], lock: false })
    // Firefox (no rebuild at composition end upstream) asks nothing.
    const asked: string[] = []
    expect(
      run({ __vmdeSourceCompositionEnd: () => asked.push('hook') !== 0 }, true),
    ).toEqual({ calls: [], lock: false })
    expect(asked).toEqual([])
  })
})

// Task 735: evaluating Lute and building the editor are separate tasks.
describe('patchLuteLoadTask (task 735)', () => {
  const indexSource = readFileSync(
    fileURLToPath(
      new URL(
        '../../media-src/node_modules/vditor/src/index.ts',
        import.meta.url,
      ),
    ),
    'utf8',
  )

  it('puts one macrotask between the Lute script and the editor construction', () => {
    const patched = sourcePatches.patchLuteLoadTask(indexSource)
    const entry = VDITOR_TS_PATCHES.find(({ file }) =>
      file.test('/vditor/src/index.ts'),
    )
    expect(entry?.transform(indexSource)).toContain('VMDE patch, Task 735')
    const wait = patched.indexOf('channel.port2.postMessage(null)')
    expect(wait).toBeGreaterThan(patched.indexOf('"vditorLuteScript"'))
    expect(wait).toBeLessThan(patched.indexOf('this.vditor.lute = setLute('))
    expect(patched.split('new MessageChannel()')).toHaveLength(2)
  })

  it('fails on a second application and on a missing anchor', () => {
    const { patchLuteLoadTask } = sourcePatches
    expect(() => patchLuteLoadTask(patchLuteLoadTask(indexSource))).toThrow(
      /already patched/,
    )
    expect(() => patchLuteLoadTask('')).toThrow(/patchLuteLoadTask/)
  })
})

// Task 735: the sliced switch's hook, its prebuilt commit and the commit notice in setEditMode.
describe('patchEditModeSliced (task 735)', () => {
  const editModeSource = readFileSync(
    fileURLToPath(
      new URL(
        '../../media-src/node_modules/vditor/src/ts/toolbar/EditMode.ts',
        import.meta.url,
      ),
    ),
    'utf8',
  )
  const { patchEditModeSliced, patchBeforeEditMode, patchEditModeModelText } =
    sourcePatches
  const base = patchBeforeEditMode(patchEditModeModelText(editModeSource))
  const patched = patchEditModeSliced(base)
  const body = patched.slice(
    patched.indexOf('export const setEditMode'),
    patched.indexOf('export class EditMode'),
  )

  it('asks __vmdeSlicedSwitch after hidePanel and preventDefault, before the text read', () => {
    const hook = body.indexOf('__vmdeSlicedSwitch?.(vditor, type, event)')
    expect(hook).toBeGreaterThan(body.indexOf('event.preventDefault();'))
    expect(hook).toBeLessThan(body.indexOf('getMarkdown(vditor)'))
    expect(body).toContain('if (vmdeSliced === true) {\n            return;')
    // A string is this switch's text; undefined keeps V-S2 and getMarkdown.
    expect(body).toContain('typeof vmdeSliced === "string" ? vmdeSliced :')
    expect(body).toContain(
      '(window as any).__vmdeModeSwitchText?.(vditor, type) ?? getMarkdown(vditor);',
    )
  })

  it('a prebuilt commit skips the flush hook, the hook, both renders and the IR preview loop', () => {
    expect(body).toContain(
      'const vmdePrebuilt = (vditor as any).vmdePrebuilt === type;',
    )
    const guarded = (line: string) =>
      expect(body).toMatch(
        new RegExp(
          `if \\(!vmdePrebuilt\\) \\{\\s*${line.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}`,
        ),
      )
    guarded('(window as any).__vmdeBeforeEditMode?.(')
    guarded('vditor.ir.element.innerHTML = vditor.lute.Md2VditorIRDOM(')
    guarded(
      `vditor.ir.element.querySelectorAll(".vditor-ir__preview[data-render='2']")`,
    )
    expect(body).toContain(
      'if (vmdePrebuilt) {\n            afterRenderEvent(vditor, vmdeRenderOptions);\n        } else {\n            renderDomByMd(vditor, markdownText, vmdeRenderOptions);',
    )
    expect(patched).toContain(
      'import {afterRenderEvent} from "../wysiwyg/afterRenderEvent";',
    )
    // The after-render pass (its Undo entry), setPadding, focus and the outline still run.
    expect(body.split('processAfterRender(vditor, {')).toHaveLength(2)
    expect(body).toContain('vditor[vditor.currentMode].element.focus();')
  })

  it('reports the applied switch last, on every path that switches', () => {
    const notice = body.indexOf(
      '(window as any).__vmdeSwitchCommitted?.(vditor, typeof event !== "string");',
    )
    expect(notice).toBeGreaterThan(body.indexOf('vditor.outline.toggle('))
    expect(body.split('__vmdeSwitchCommitted')).toHaveLength(2)
    // The same-mode early return reports nothing.
    expect(notice).toBeGreaterThan(
      body.indexOf(
        'if (vditor.currentMode === type && typeof event !== "string")',
      ),
    )
  })

  it('compiles, is wired into the registry and fails on drift or a second application', () => {
    expect(() => transformSync(patched, { loader: 'ts' })).not.toThrow()
    const entry = VDITOR_TS_PATCHES.find(({ file }) =>
      file.test('/vditor/src/ts/toolbar/EditMode.ts'),
    )
    expect(entry?.transform(editModeSource)).toContain('__vmdeSlicedSwitch')
    expect(() => patchEditModeSliced(patched)).toThrow(/already patched/)
    // Without the flush hook of patchBeforeEditMode the anchor is missing.
    expect(() =>
      patchEditModeSliced(patchEditModeModelText(editModeSource)),
    ).toThrow(/patchEditModeSliced: expected 1 anchor/)
  })
})

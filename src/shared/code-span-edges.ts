// Task 726 — a backtick at the edge of an inline code span needs a padding space on BOTH sides
// (`` `x ``): CommonMark strips the pair, and strips nothing when only one side has it.
//
// Lute writes that pair for one side only. Its IR serializer concatenates the delimiter markers and
// the text, and its renderer puts the opening space into the opening marker but drops the closing
// one, so a span that starts OR ends with a backtick is written as `` `x`` (an extra space becomes
// code) or ``x``` (no longer a code span at all). The WYSIWYG serializer handles a leading backtick
// and misses the opening space for a trailing one. Both functions rewrite the DOM string Lute is
// about to read; the live DOM is never touched. The host's Lute gets the IR half, so its
// reserialize agrees with the editor's.
//
// Pure string transforms, shared by lute-host.ts and the webview's preload.ts.

const IGNORED = /\u200b|<wbr>/g

/** Whether `text` holds a run of exactly `size` backticks, which would end a span delimited so. */
function hasRun(text: string, size: number): boolean {
  return (text.match(/`+/g) ?? []).some((run) => run.length === size)
}

const IR_CODE =
  /(<span data-type="code"[^>]*><span class="vditor-ir__marker">)(`{2,}) ?(<\/span><code[^>]*>)([^<]*(?:<wbr>[^<]*)?)(<\/code><span class="vditor-ir__marker">) ?(`{2,})(<\/span>)/g

/** Pad the markers of each IR code span whose text starts or ends with a backtick. */
function padIrCodeEdges(html: string): string {
  if (html.indexOf('``') === -1) return html
  return html.replace(
    IR_CODE,
    (whole, head, open, toText, text, toClose, close, tail) => {
      const code = text.replace(IGNORED, '')
      if (!code.startsWith('`') && !code.endsWith('`')) return whole
      if (open !== close || hasRun(code, open.length)) return whole
      return `${head}${open} ${toText}${text}${toClose} ${close}${tail}`
    },
  )
}

const WYSIWYG_CODE =
  /(<code data-marker="(`{2,})">\u200b?)([^<]*(?:<wbr>[^<]*)?)(<\/code>)/g

/** Give a WYSIWYG code text that ends, but does not start, with a backtick its opening space. The
 * zero-width space Vditor leaves behind a paste goes: behind the backtick it hides the edge from Lute. */
function padWysiwygCodeEdges(html: string, spin = false): string {
  if (html.indexOf('``') === -1) return html
  return html.replace(WYSIWYG_CODE, (whole, head, marker, text, tail) => {
    const code = text.replace(IGNORED, '')
    if (!code.endsWith('`') || /^[` ]/.test(code)) return whole
    // In a re-spin a caret marker behind the backtick already keeps it off the delimiter.
    if (spin && /`\u200b*<wbr>/.test(text)) return whole
    if (hasRun(code, marker.length)) return whole
    return `${head} ${text.replace(/\u200b/g, '')}${tail}`
  })
}

type LuteMethod = (html: string) => string

/** The Lute entry points this module wraps (all optional, so a partial test double works). */
export interface CodeSpanEdgesLute {
  VditorIRDOM2Md?: LuteMethod
  SpinVditorIRDOM?: LuteMethod
  VditorDOM2Md?: LuteMethod
  SpinVditorDOM?: LuteMethod
  __vmdeCodeSpanEdges?: boolean
}

/** Install the padding on every method that reads the editor DOM. Idempotent. */
export function patchLuteCodeSpanEdges(lute: CodeSpanEdgesLute): void {
  if (lute.__vmdeCodeSpanEdges) return
  lute.__vmdeCodeSpanEdges = true
  for (const [name, pad] of [
    ['VditorIRDOM2Md', padIrCodeEdges],
    ['SpinVditorIRDOM', padIrCodeEdges],
    ['VditorDOM2Md', (html: string) => padWysiwygCodeEdges(html)],
    ['SpinVditorDOM', (html: string) => padWysiwygCodeEdges(html, true)],
  ] as const) {
    const original = lute[name]
    if (typeof original !== 'function') continue
    lute[name] = function (this: unknown, html: string) {
      return original.call(this, pad(html))
    }
  }
}

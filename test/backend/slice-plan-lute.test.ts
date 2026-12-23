// @vitest-environment jsdom
import { execFileSync } from 'node:child_process'
import * as fs from 'node:fs'
import { URL as NodeURL, fileURLToPath } from 'node:url'
import * as vm from 'node:vm'
import {
  beforeAll,
  describe as vitestDescribe,
  expect,
  it as vitestIt,
  vi,
} from 'vitest'
import { patchLuteCodeSpanEdges } from '../../src/shared/code-span-edges'
import { patchLuteGapRepair } from '../../src/shared/lute-gap-repair'
import { patchLuteTableCodePipes } from '../../src/shared/table-code-pipes'
import {
  buildSlicedDom,
  type SliceLute,
  type SliceMode,
} from '../../media-src/src/diagrams/sliced-render'
import { wrapHtmlInlineFormattingLute } from '../../media-src/src/editing/html-subscript'
import { wrapLiveLineBreakIdentity } from '../../media-src/src/editing/live-line-breaks'
import { planSlices } from '../../media-src/src/util/slice-plan'
import { tableHeavyMarkdown } from '../vscode-e2e/table-heavy-markdown'
import {
  isLuteArtifactBuilt,
  luteArtifactPath,
  warnLuteArtifactMissing,
} from './lute-artifact'

// Task 735: the sliced open must build the DOM of the whole render. This boots the real Lute build
// artifact with the options and the wrappers the editor's Lute gets (Vditor's setLute defaults, the
// patchLuteHook flags, and the preload.ts wrappers in their order), renders each text whole and
// through the planner and builder, and compares the two roots and their serialized markdown.
// Not covered here: the wiki JS renderers (no Vditor custom renderer in Node) and Vditor's post
// passes, which run the same way over both DOMs.

// Node's URL: the jsdom environment replaces the global one.
const ROOT = fileURLToPath(new NodeURL('../..', import.meta.url))
const LUTE_BUILT = isLuteArtifactBuilt(ROOT)
if (!LUTE_BUILT) warnLuteArtifactMissing('slice-plan-lute (real Lute)', ROOT)
const describe = LUTE_BUILT ? vitestDescribe : vitestDescribe.skip
const it = LUTE_BUILT ? vitestIt : vitestIt.skip

vi.setConfig({ testTimeout: 600_000, hookTimeout: 60_000 })

interface TestLute extends SliceLute {
  [method: string]: unknown
  VditorIRDOM2Md(html: string): string
  VditorDOM2Md(html: string): string
}

const luteFor: Partial<Record<SliceMode, TestLute>> = {}

function bootLute(mode: SliceMode): TestLute {
  const src = fs.readFileSync(luteArtifactPath(ROOT), 'utf8')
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
  vm.runInContext(src, sandbox, { filename: 'lute.min.js' })
  const l = (sandbox as { Lute: { New(): any } }).Lute.New()
  l.PutEmojis({})
  l.SetEmojiSite('')
  l.SetHeadingAnchor(false)
  l.SetInlineMathAllowDigitAfterOpenMarker(true)
  l.SetAutoSpace(false)
  l.SetCallout(false)
  l.SetToC(false)
  l.SetFootnotes(true)
  l.SetFixTermTypo(false)
  l.SetVditorCodeBlockPreview(true)
  l.SetVditorMathBlockPreview(true)
  l.SetSanitize(true)
  l.SetChineseParagraphBeginningSpace(false)
  l.SetRenderListStyle(false)
  l.SetLinkBase('')
  l.SetLinkPrefix('')
  l.SetMark(false)
  l.SetGFMAutoLink(true)
  l.SetSup(false)
  l.SetSub(false)
  l.SetHeadingID(true)
  l.SetVditorIR(mode === 'ir')
  l.SetVditorWYSIWYG(mode === 'wysiwyg')
  l.SetVditorSV(false)
  patchLuteTableCodePipes(l)
  patchLuteCodeSpanEdges(l)
  patchLuteGapRepair(l)
  wrapLiveLineBreakIdentity(l)
  wrapHtmlInlineFormattingLute(l)
  return l as TestLute
}

beforeAll(() => {
  if (!LUTE_BUILT) return
  luteFor.ir = bootLute('ir')
  luteFor.wysiwyg = bootLute('wysiwyg')
})

const rootTag = (mode: SliceMode) => (mode === 'ir' ? 'pre' : 'pre')

/** The whole render, parsed like Vditor's `root.innerHTML = html`. */
function wholeRoot(mode: SliceMode, text: string): HTMLElement {
  const lute = luteFor[mode] as TestLute
  const root = document.createElement(rootTag(mode))
  root.innerHTML =
    mode === 'ir' ? lute.Md2VditorIRDOM(text) : lute.Md2VditorDOM(text)
  return root
}

interface Compared {
  sliced: boolean
  units: number
  equal: boolean
  serializeEqual: boolean
  firstDiff?: string
}

async function compare(mode: SliceMode, text: string): Promise<Compared> {
  const lute = luteFor[mode] as TestLute
  const plan = planSlices(text)
  if (plan.kind === 'whole')
    return { sliced: false, units: 0, equal: true, serializeEqual: true }
  const root = document.createElement(rootTag(mode))
  // Budget 0 with a microtask yield: every unit gets its own "task", exercising the yield path.
  const metrics = await buildSlicedDom(lute, mode, root, text, plan.units, {
    isCurrent: () => true,
    budgetMs: 0,
    yieldTask: () => Promise.resolve(),
  })
  expect(metrics).not.toBeNull()
  const whole = wholeRoot(mode, text).innerHTML
  const sliced = root.innerHTML
  const serialize = (html: string) =>
    mode === 'ir' ? lute.VditorIRDOM2Md(html) : lute.VditorDOM2Md(html)
  const equal = whole === sliced
  let firstDiff: string | undefined
  if (!equal) {
    let at = 0
    while (at < whole.length && whole[at] === sliced[at]) at++
    firstDiff = `@${at} whole=${JSON.stringify(whole.slice(Math.max(0, at - 40), at + 60))} sliced=${JSON.stringify(sliced.slice(Math.max(0, at - 40), at + 60))}`
  }
  return {
    sliced: true,
    units: plan.units.length,
    equal,
    serializeEqual: equal || serialize(whole) === serialize(sliced),
    firstDiff,
  }
}

// The adversarial cases of the design review (tmp/735/rev/adversarial.cjs) plus Lute's heading-id
// cases (tmp/735/rev/heading-ids.cjs); `x` is repeated so every case is long enough to cut.
const ADVERSARIAL: Record<string, string> = {
  'lists split by comment':
    '- a\n- b\n\n<!-- c -->\n\n- c\n- d\n\n1. x\n\n<!-- -->\n\n2. y\n',
  'lazy continuation': '- a\nlazy\n\n- b\n\n> q\nlazy q\n\npara\n',
  'indented code after list (comment)': '- a\n\n<!-- -->\n\n    code\n',
  'list item continuation 4sp': '- a\n\n    still item\n\npara\n',
  'indented code with blank lines': 'p\n\n    a\n\n    b\n\nafter\n',
  'indented code 3 blanks': 'p\n\n    a\n\n\n\n    b\n',
  'html type 1 pre blank': '<pre>\nx\n\ny\n</pre>\n\npara\n',
  'html type 1 script/style':
    '<style>\np{}\n\nq{}\n</style>\n\n<script>\na\n\nb\n</script>\n\nz\n',
  'html type 2 comment blank': '<!--\na\n\nb\n-->\n\npara\n',
  'html type 6 div blank': '<div>\n\n*md*\n\n</div>\n\npara\n',
  'html type 7 custom blank': '<custom-el>\n\ntext\n\n</custom-el>\n',
  details:
    '<details>\n<summary>s</summary>\n\nbody *x*\n\n</details>\n\nafter\n',
  'table in list': '- | a | b |\n  | - | - |\n  | 1 | 2 |\n\n- next\n\npara\n',
  'table in quote': '> | a |\n> | - |\n> | b |\n\npara\n',
  'table lazy row': '| a | b |\n| - | - |\n| 1 | 2 |\nlazy row\n\npara\n',
  'setext h1 and h2': 'Title\n=====\n\ntext\n\nSub\n---\n\nmore\n',
  'equals after blank': 'para\n\n===\n\nx\n',
  'thematic then setext-like': 'para\n\n---\na: 1\n---\n\nz\n',
  'toml-like after blank': 'para\n\n+++\na = 1\n+++\n\nz\n',
  'front matter then dashes': '---\nt: 1\n---\n\n# H\n\n---\n\nend\n',
  'ref def in quote': '[a][r] and [r]\n\npara\n\n> [r]: https://e.com\n',
  'ref def in list': '[a][r]\n\npara\n\n- [r]: https://e.com\n',
  'ref def dest next line': '[a][r]\n\npara\n\n[r]:\n  https://e.com\n',
  footnote: 'x[^1]\n\npara\n\n[^1]: note\n    more\n',
  'wiki text': 'see [[Page]] and [[Page|alias]]\n\n[[Other]]\n',
  'math block blank': '$$\na\n\nb\n$$\n\npara $x$\n',
  'math unclosed': 'p\n\n$$\na\n\nb\n',
  'fence unclosed': 'p\n\n```\ncode\n\nmore\n',
  'crlf mix':
    'a\r\n\r\n- b\r\n- c\r\n\r\n| a |\r\n| - |\r\n| b |\r\n\r\n# H\r\n',
  'crlf indented code': 'p\r\n\r\n    a\r\n\r\n    b\r\n',
  'nbsp-only line': 'a\n\u00a0\nb\n\nc\n',
  'nbsp-only line in list': '- a\n\u00a0\n- b\n',
  'em-space line': 'a\n\u2003\nb\n',
  'custom heading ids': '# A {#x}\n\n# B {#x}\n\n# A\n\n# A\n',
  'custom id blocks auto': '# A {#x}\n\n# x\n\n# x\n',
  'auto then custom then auto': '# x\n\n# B {#x}\n\n# x\n',
  'custom with dash': '# A {#x-}\n\n# x\n\n# x\n',
  'custom equal to auto': '# A\n\n# A {#A}\n\n# A\n',
  'dash headings': '# Same\n\n# Same\n\n# Same-\n\n# Same-\n\n# Same\n',
  'heading text with -': '# Same\n\n# Same-\n\n# Same\n',
  'setext and emphasis ids': 'Same\n===\n\n## Same\n\n### *Same*\n',
  'cjk ids': '# 漢字\n\n# 漢字\n',
  'nested headings': '# Q\n\n> # Q\n\n- # Q\n\n# Q\n',
  'whitespace only': '   \n\n  \n',
  'no final newline': 'a\n\n- b',
  'no final newline table': 'p\n\n| a |\n| - |\n| b |',
  'tab blank line': 'a\n\t\nb\n',
  'quote blank quote': '> a\n\n> b\n',
  'list two blanks': '- a\n\n\n- b\n\npara\n',
  'ordered start and list in quote': '3. a\n4. b\n\n> - q\n>\n> - r\n\nend\n',
  'html inline across blank': 'text <span\n\nclass="x">y</span>\n',
  'hard breaks across units': 'one  \ntwo\n\nthree\\\nfour\n\nfive  \nsix\n',
  'hard break and raw br': 'a<br>b\n\none  \ntwo\n',
  'table cell br and hard break': '| a |\n| - |\n| x<br>y |\n\none  \ntwo\n',
  'tilde fence blank': '~~~\na\n\nb\n~~~\n\nafter\n',
  'fence in list blank': '- a\n  ```\n  x\n\n  y\n  ```\n\npara\n',
  'marker fence then fence':
    '- ```\n  code\n  ```\n\n```\nx\n\ny\n```\n\nafter\n',
  'ordered marker fence then fence':
    '1. ```\n   npm i\n   ```\n2. run\n\n```\na\n\nb\n```\n\nend\n',
  'marker fence then fence, crlf':
    '- ```\r\n  c\r\n  ```\r\n\r\n```\r\nx\r\n\r\ny\r\n```\r\n',
  'marker math then math': '- $$\n  a\n  $$\n\n$$\nx\n\ny\n$$\n\nafter\n',
  'marker comment then comment':
    '- <!--\n  x\n  -->\n\n<!--\na\n\nb\n-->\n\nend\n',
  'quote fence then fence': '> ```\n> a\n> ```\n\n```\nx\n\ny\n```\n',
  'unclosed item fence then fence':
    '- a\n\n  ```\n  x\n\n```\ny\n\nz\n```\n\nend\n',
  'nested item fence then fence':
    '- a\n  - ```\n    x\n    ```\n\n```\ny\n\nz\n```\n\nend\n',
  'lazy line then item fence':
    '- a\nlazy\n  ```\n  x\n  ```\n\n```\ny\n\nz\n```\n',
  'number line in a paragraph then indented fence':
    'text\n2. foo\n   ```\nx\n\ny\n   ```\n\nend\n',
  'fence longer closer': '````\na\n```\n\nb\n````\n\nc\n',
  'indented fence 3sp': '   ```\n   a\n\n   b\n   ```\n\nc\n',
  'front matter trailing space': '--- \na: 1\n\nb: 2\n---\n\ntext\n',
}

/** A long document of the case repeated, small units, so every block boundary is a cut. */
async function compareSmallUnits(mode: SliceMode, text: string) {
  const lute = luteFor[mode] as TestLute
  const plan = planSlices(text, {
    maxUnitChars: 1,
    rowGroupChars: 1,
    rowGroupRows: 1,
  })
  if (plan.kind === 'whole')
    return { sliced: false, equal: true, firstDiff: '' }
  const root = document.createElement('pre')
  await buildSlicedDom(lute, mode, root, text, plan.units, {
    isCurrent: () => true,
    budgetMs: 0,
    yieldTask: () => Promise.resolve(),
  })
  const whole = wholeRoot(mode, text).innerHTML
  return {
    sliced: true,
    equal: whole === root.innerHTML,
    firstDiff:
      whole === root.innerHTML ? '' : `${whole}\n---\n${root.innerHTML}`,
  }
}

// Every list shape before every blank-holding block, with and without a blank line between.
const ITEMS = [
  '- a\n',
  '- a\nlazy\n',
  '- ```\n  c\n  ```\n',
  '- ```\n  c\n',
  '- a\n\n  ```\n  c\n\n  d\n  ```\n',
  '1. ~~~\n   c\n   ~~~\n',
  '10. ```\n    c\n    ```\n',
  '-\t```\n\tc\n\t```\n',
  '-     ```\n',
  '-\n  ```\n  c\n  ```\n',
  '- a\n  1. ```\n     c\n     ```\n',
  '> - ```\n>   c\n>   ```\n',
  'text\n2. foo\n',
  '- a\n***\n',
]
const FOLLOWERS = [
  '```\nx\n\ny\n```\n',
  ' ```\nx\n\ny\n ```\n',
  '  ```\nx\n\ny\n  ```\n',
  '   ```\nx\n\ny\n   ```\n',
  '$$\nx\n\ny\n$$\n',
  '<!--\nx\n\ny\n-->\n',
]
const LIST_COMBINATIONS = ITEMS.flatMap((item) =>
  FOLLOWERS.flatMap((next) => [
    `${item}${next}\nend\n\nlast\n`,
    `${item}\n${next}\nend\n\nlast\n`,
  ]),
)

for (const mode of ['ir', 'wysiwyg'] as const) {
  describe(`sliced build equals the whole render (${mode})`, () => {
    it.each(Object.entries(ADVERSARIAL))(
      '%s, one block per unit',
      async (_name, text) => {
        const result = await compareSmallUnits(mode, text)
        expect(result.firstDiff).toBe('')
      },
    )

    it('every list shape before every block that holds blank lines', async () => {
      const failures: string[] = []
      for (const text of LIST_COMBINATIONS)
        if (!(await compareSmallUnits(mode, text)).equal)
          failures.push(JSON.stringify(text))
      expect(failures).toEqual([])
    })

    it.each([1, 4, 16] as const)(
      'table-heavy fixture factor %d',
      async (factor) => {
        const result = await compare(mode, tableHeavyMarkdown(factor))
        expect(result.sliced).toBe(true)
        expect(result.units).toBeGreaterThan(1)
        expect(result.firstDiff).toBeUndefined()
        expect(result.serializeEqual).toBe(true)
      },
    )

    it('the Task 573 synthetic fixture', async () => {
      const text = fs.readFileSync(
        `${ROOT}/test/vscode-e2e/fixtures/large-observable-models-synthetic.md`,
        'utf8',
      )
      const result = await compare(mode, text)
      expect(result.sliced).toBe(true)
      expect(result.firstDiff).toBeUndefined()
      expect(result.serializeEqual).toBe(true)
    })
  })
}

// All 950 files take over 3 minutes: the routine run takes every 25th, `VMDE_SLICE_CORPUS=all` takes
// each one (run it after a change of the plan, the builder or Lute).
const CORPUS_STEP = process.env.VMDE_SLICE_CORPUS === 'all' ? 1 : 25

describe('sliced build equals the whole render on the tracked markdown files', () => {
  const files = LUTE_BUILT
    ? execFileSync('git', ['ls-files', '-z', '*.md'], {
        cwd: ROOT,
        encoding: 'utf8',
      })
        .split('\0')
        .filter(Boolean)
        .filter((_file, index) => index % CORPUS_STEP === 0)
    : []
  it('IR and WYSIWYG', async () => {
    const failures: string[] = []
    let sliced = 0
    for (const file of files) {
      const text = fs.readFileSync(`${ROOT}/${file}`, 'utf8')
      for (const mode of ['ir', 'wysiwyg'] as const) {
        const result = await compare(mode, text)
        if (result.sliced && mode === 'ir') sliced++
        if (!result.equal) failures.push(`${mode} ${file}: ${result.firstDiff}`)
      }
    }
    expect(failures).toEqual([])
    // Most tracked files have neither definitions nor `[toc]`, so most are really sliced.
    expect(sliced).toBeGreaterThan(files.length / 2)
  })
})

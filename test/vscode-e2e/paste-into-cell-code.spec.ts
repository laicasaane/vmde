import { mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { expect, test } from 'vscode-test-playwright'
import {
  docText,
  expectNoShadowMismatch,
  reopenVmdeFixture,
  settle,
  waitForE2EReadiness,
  waitForInitialUndoSnapshot,
  type wf,
} from './webview-helpers'

// Task 726 — a real Ctrl+V of `|` or a backtick into inline code keeps the code span, and in a table
// the row, whole: after the settle re-spin in the webview and in the bytes the host saves. `|` is
// saved as `\|`, because GitHub and VS Code's preview split a row at a bare one; a backtick widens
// the delimiter. The clipboard, the paste handler, the re-spin and the host write-back meet only here.

const dir = path.join(tmpdir(), `vmde-paste-cell-code-${process.pid}`)
mkdirSync(dir, { recursive: true })
test.use({ baseDir: dir })

type Frame = ReturnType<typeof wf>
type Mode = 'ir' | 'wysiwyg'
type Evaluate = Parameters<typeof reopenVmdeFixture>[0]
type Page = import('@playwright/test').Page

const table = (code: string) =>
  `# Doc\n\n| Name | Value |\n| --- | --- |\n| row ${code} tail | other |\n| \`k | v\` | \`p \\| q\` |\n\nAfter.\n`
const prose = (code: string) => `# Doc\n\nIntro ${code} tail.\n\nAfter.\n`

interface Case {
  name: string
  doc: (code: string) => string
  clip: string
  /** Caret offset in the code text `alpha beta`. */
  at: number
  /** The code span on disk after the paste and one typed `Q`. */
  saved: string
}

const CASES: Case[] = [
  {
    name: 'pipe in a cell',
    doc: table,
    clip: 'x|y',
    at: 5,
    saved: '`alphax\\|yQ beta`',
  },
  {
    name: 'backtick in a cell',
    doc: table,
    clip: 'x`y',
    at: 5,
    saved: '``alphax`yQ beta``',
  },
  {
    name: 'pipe and backtick in a cell',
    doc: table,
    clip: '`|',
    at: 5,
    saved: '``alpha`\\|Q beta``',
  },
  {
    name: 'backtick in a paragraph',
    doc: prose,
    clip: 'x`y',
    at: 5,
    saved: '``alphax`yQ beta``',
  },
  {
    name: 'pipe in a paragraph',
    doc: prose,
    clip: 'x|y',
    at: 5,
    saved: '`alphax|yQ beta`',
  },
]

/** A backtick at an edge of the span needs a padding space; checked without a key typed after it.
 * WYSIWYG only at the start: in IR a caret there sits in the delimiter marker, not in the code. */
const EDGE_CASES: Case[] = [
  {
    name: 'backtick at the start',
    doc: table,
    clip: '`',
    at: 0,
    saved: '`` `alpha beta ``',
  },
  {
    name: 'backtick at the end',
    doc: table,
    clip: '`',
    at: 10,
    saved: '`` alpha beta` ``',
  },
  {
    name: 'pipe and backtick at the end',
    doc: table,
    clip: '|x`',
    at: 10,
    saved: '`` alpha beta\\|x` ``',
  },
  {
    name: 'backtick and pipe at the start',
    doc: table,
    clip: '`x|',
    at: 0,
    saved: '`` `x\\|alpha beta ``',
  },
]

async function open(
  evaluateInVSCode: Evaluate,
  workbox: Page,
  file: string,
  mode: Mode,
): Promise<Frame> {
  const frame = await reopenVmdeFixture(
    evaluateInVSCode,
    workbox,
    file,
    60_000,
    '.vditor-ir',
    false,
  )
  const before = await waitForE2EReadiness(
    frame,
    (snapshot) => snapshot.editorEpoch > 0,
    { message: 'the editor finished initialization' },
  )
  if (before.mode !== mode) {
    await frame
      .locator(`.vditor-toolbar button[data-mode="${mode}"]`)
      .first()
      .dispatchEvent('click')
    await waitForE2EReadiness(
      frame,
      (snapshot) =>
        snapshot.modeEpoch > before.modeEpoch && snapshot.mode === mode,
      { message: `the editor reported ${mode} mode` },
    )
  }
  await waitForInitialUndoSnapshot(frame)
  return frame
}

async function placeCaret(frame: Frame, mode: Mode, at: number) {
  // `workbox.keyboard` goes to the top Electron window, so the pane needs a real click first.
  await frame.locator(`.vditor-${mode} code`).first().click()
  await frame.locator('body').evaluate(
    (_body, arg) => {
      const code = Array.from(
        document.querySelectorAll(`.vditor-${arg.mode} code`),
      ).find((el) => el.textContent?.includes('alpha beta'))
      const text = code?.firstChild as Text | null
      if (!text) throw new Error('code text not found')
      const range = document.createRange()
      range.setStart(text, text.data.indexOf('alpha') + arg.at)
      range.collapse(true)
      const w = window as unknown as {
        __vmdeWriteSelection(range: Range): void
      }
      w.__vmdeWriteSelection(range)
    },
    { mode, at },
  )
}

for (const mode of ['ir', 'wysiwyg'] as const) {
  for (const [group, cases, typed] of [
    ['inside the span', CASES, 'Q'],
    ['at an edge', EDGE_CASES, ''],
  ] as const) {
    test(`${mode}: a paste ${group} keeps the code span and the row whole`, async ({
      workbox,
      evaluateInVSCode,
    }) => {
      test.setTimeout(300_000)
      for (const [index, c] of cases.entries()) {
        if (mode === 'ir' && c.at === 0) continue
        const file = path.join(dir, `${mode}-${typed || 'edge'}-${index}.md`)
        writeFileSync(file, c.doc('`alpha beta`'))
        const frame = await open(evaluateInVSCode, workbox, file, mode)
        await evaluateInVSCode(
          async (vscode: typeof import('vscode'), args: string[]) => {
            await vscode.env.clipboard.writeText(args[0])
          },
          [c.clip],
        )
        await placeCaret(frame, mode, c.at)
        await workbox.keyboard.press('Control+v')
        await expect
          .poll(() => docText(evaluateInVSCode, file), {
            message: `${c.name}: the paste reached the document`,
          })
          .not.toBe(c.doc('`alpha beta`'))
        if (typed) await workbox.keyboard.type(typed)
        // Past the settle re-spin, which is what used to split the span.
        await settle(frame, 1500)
        await evaluateInVSCode(
          async (vscode: typeof import('vscode')) => {
            await vscode.commands.executeCommand('workbench.action.files.save')
          },
          [file],
        )
        await settle(frame, 300)
        expect
          .soft(readFileSync(file, 'utf8'), `${mode} ${c.name}: saved bytes`)
          .toBe(c.doc(c.saved))
        const codes = await frame
          .locator(`.vditor-${mode} code`)
          .evaluateAll((els) =>
            els.map((el) => (el.textContent ?? '').replace(/\u200b/g, '')),
          )
        const text = `alpha beta`
        expect
          .soft(codes[0], `${mode} ${c.name}: the code text in the editor`)
          .toBe(text.slice(0, c.at) + c.clip + typed + text.slice(c.at))
        await expectNoShadowMismatch(frame, `${mode} ${c.name}`)
      }
    })
  }
}

test.afterAll(() => {
  rmSync(dir, { recursive: true, force: true })
})

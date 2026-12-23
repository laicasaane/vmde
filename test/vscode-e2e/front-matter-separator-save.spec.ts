import { mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { expect, test } from 'vscode-test-playwright'
import {
  docText,
  expectNoShadowMismatch,
  reopenVmdeFixture,
  waitForE2EReadiness,
  waitForInitialUndoSnapshot,
  type wf,
} from './webview-helpers'

// Task 742 — a body edit in IR or WYSIWYG must keep the bytes between the closing `---` of the YAML
// front matter and the first block. Lute serializes the two with one newline, so the blank line only
// survives if the host's write-back puts the source bytes back; the serializer, the write-back and
// VS Code's save path meet only here.

const dir = path.join(tmpdir(), `vmde-front-matter-separator-${process.pid}`)
mkdirSync(dir, { recursive: true })
test.use({ baseDir: dir })

type Frame = ReturnType<typeof wf>
type Mode = 'ir' | 'wysiwyg'
type Evaluate = Parameters<typeof reopenVmdeFixture>[0]
type Page = import('@playwright/test').Page

const ANCHOR = 'TYPE-HERE anchor.'
const FRONT = '---\ntitle: Note # kept\n\ntags: [a, b]\n---\n'
const DOCUMENTS = {
  heading: `${FRONT}\n# Title\n\n${ANCHOR}\n\nLast.\n`,
  paragraph: `${FRONT}\n${ANCHOR}\n\nLast.\n`,
  table: `${FRONT}\n| a | b |\n|---|---|\n| 1 | 2 |\n\n${ANCHOR}\n`,
  'heading-crlf': `${FRONT}\n# Title\n\n${ANCHOR}\n\nLast.\n`.replace(
    /\n/g,
    '\r\n',
  ),
  'no blank line': `${FRONT}# Title\n\n${ANCHOR}\n\nLast.\n`,
}

const isDirty = (evaluateInVSCode: Evaluate, file: string) =>
  evaluateInVSCode(
    async (vscode: typeof import('vscode'), args: string[]) =>
      vscode.workspace.textDocuments.find((d) => d.uri.fsPath === args[0])
        ?.isDirty ?? null,
    [file],
  )

async function open(
  evaluateInVSCode: Evaluate,
  workbox: Page,
  file: string,
  mode: Mode,
): Promise<Frame> {
  // VS Code reopens in the remembered mode, so IR may not be the visible editor.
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
    await frame.locator('body').evaluate((_body, m) => {
      const button = document.querySelector(
        `.vditor-toolbar button[data-mode="${m}"]`,
      )
      if (!button) throw new Error(`mode button not found: ${m}`)
      button.dispatchEvent(
        new MouseEvent('click', { bubbles: true, cancelable: true }),
      )
    }, mode)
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

/** Type one character with real keys at the end of the anchor paragraph. */
async function typeAtAnchor(workbox: Page, frame: Frame, mode: Mode) {
  // `workbox.keyboard` goes to the top Electron window, so the pane needs a real click first.
  await frame.locator(`.vditor-${mode} p`, { hasText: ANCHOR }).first().click()
  await frame.locator('body').evaluate(
    (_body, arg) => {
      const root = document.querySelector(`.vditor-${arg.mode}`)
      if (!root) throw new Error('editor pane not found')
      const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT)
      for (let node = walker.nextNode(); node; node = walker.nextNode()) {
        const at = (node.textContent ?? '').indexOf(arg.anchor)
        if (at < 0) continue
        const range = document.createRange()
        range.setStart(node, at + arg.anchor.length)
        range.collapse(true)
        const selection = window.getSelection()
        selection?.removeAllRanges()
        selection?.addRange(range)
        return
      }
      throw new Error('anchor text not found')
    },
    { mode, anchor: ANCHOR },
  )
  await workbox.keyboard.type('Q', { delay: 40 })
}

for (const mode of ['ir', 'wysiwyg'] as const) {
  test(`${mode}: a body edit changes only the edited line on disk`, async ({
    workbox,
    evaluateInVSCode,
  }) => {
    test.setTimeout(300_000)
    for (const [name, source] of Object.entries(DOCUMENTS)) {
      const file = path.join(dir, `${mode}-${name.replace(/ /g, '-')}.md`)
      writeFileSync(file, source)
      const frame = await open(evaluateInVSCode, workbox, file, mode)
      await typeAtAnchor(workbox, frame, mode)
      await expect
        .poll(() => docText(evaluateInVSCode, file), {
          message: `${name}: the typed character reached the document`,
        })
        .toContain(`${ANCHOR}Q`)
      await evaluateInVSCode(
        async (vscode: typeof import('vscode')) => {
          await vscode.commands.executeCommand('workbench.action.files.save')
        },
        [file],
      )
      await expect
        .poll(() => readFileSync(file, 'utf8'), {
          message: `${name}: the save reached the disk`,
        })
        .toContain(`${ANCHOR}Q`)
      expect
        .soft(readFileSync(file, 'utf8'), `${name}: saved bytes`)
        .toBe(source.replace(ANCHOR, `${ANCHOR}Q`))
      await expectNoShadowMismatch(frame, `${mode} ${name}`)
    }
  })

  test(`${mode}: Undo to the saved state clears the modified mark`, async ({
    workbox,
    evaluateInVSCode,
  }) => {
    test.setTimeout(180_000)
    const file = path.join(dir, `${mode}-undo.md`)
    writeFileSync(file, DOCUMENTS.heading)
    const frame = await open(evaluateInVSCode, workbox, file, mode)
    await typeAtAnchor(workbox, frame, mode)
    await expect
      .poll(() => docText(evaluateInVSCode, file))
      .toBe(DOCUMENTS.heading.replace(ANCHOR, `${ANCHOR}Q`))
    await workbox.keyboard.press('Control+z')
    await expect
      .poll(() => docText(evaluateInVSCode, file))
      .toBe(DOCUMENTS.heading)
    await expect
      .poll(() => isDirty(evaluateInVSCode, file), { timeout: 10_000 })
      .toBe(false)
  })
}

test.afterAll(() => {
  rmSync(dir, { recursive: true, force: true })
})

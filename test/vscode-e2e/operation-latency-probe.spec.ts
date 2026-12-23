import { writeFileSync } from 'node:fs'
import path from 'node:path'
import { expect, test } from 'vscode-test-playwright'
import {
  failedStep,
  listenLatency,
  observeLatency,
  readCounters,
  resetCounters,
  takeLatency,
  writeTierRun,
  type FailedStep,
  type LatencyRow,
} from './helpers/latency-rows'
import { tableHeavyMarkdown } from './table-heavy-markdown'
import type { OpenMetrics } from '../../media-src/src/util/open-metrics'
import {
  docText,
  type E2EReadinessSnapshot,
  waitForE2EReadiness,
  wf,
} from './webview-helpers'

// Task 740 — the operations edit-latency-probe.spec.ts does not cover: open, Select All with Copy,
// a Find query, Replace All and its Undo, a table action, Save, and the switch to WYSIWYG and back.
// A measurement: scripts/perf-tier.mjs judges the rows. Every step waits until its effect is
// complete, so a step that did nothing is a failed step and not a fast one.
// @probe: outside the default run.

const QUERY = 'paragraph'
const REPLACEMENT = 'section'

const wholeEditorSelected = (frame: ReturnType<typeof wf>) =>
  frame.locator('body').evaluate(() => {
    const editor = document.querySelector('.vditor-ir .vditor-reset')
    const selection = getSelection()
    const range = selection?.rangeCount ? selection.getRangeAt(0) : null
    return (
      range?.startContainer === editor &&
      range?.endContainer === editor &&
      range?.endOffset === editor?.childNodes.length
    )
  })

test('whole-document operations on a table-heavy document @probe', async ({
  workbox,
  evaluateInVSCode,
  baseDir,
}, testInfo) => {
  test.setTimeout(300_000)
  const source = tableHeavyMarkdown(1)
  const file = path.join(baseDir, 'operation-latency.md')
  writeFileSync(file, source)
  const command = (id: string) =>
    evaluateInVSCode(
      async (vscode: typeof import('vscode'), args: string[]) => {
        await vscode.commands.executeCommand(args[0])
      },
      [id],
    )
  const hostText = async () => (await docText(evaluateInVSCode, file)) as string
  const isDirty = () =>
    evaluateInVSCode(
      (vscode: typeof import('vscode'), args: string[]) =>
        vscode.workspace.textDocuments.find(
          (document) => document.uri.fsPath === args[0],
        )?.isDirty,
      [file],
    )
  const until = (done: () => Promise<boolean>, message: string) =>
    expect
      // Short steps: the wait is part of the measured total.
      .poll(done, { message, timeout: 30_000, intervals: [20] })
      .toBe(true)

  await observeLatency(workbox)
  await evaluateInVSCode(
    async (vscode: typeof import('vscode'), args: string[]) => {
      await vscode.commands.executeCommand('workbench.action.closeAllEditors')
      await vscode.extensions.getExtension('Laicasaane.vmde')?.activate()
      await vscode.commands.executeCommand(
        'vscode.openWith',
        vscode.Uri.file(args[0]),
        'vmde.editor',
      )
    },
    [file],
  )
  const frame = wf(workbox)
  await frame.locator('.vditor-ir').first().waitFor({ timeout: 60_000 })
  await listenLatency(frame)

  const rows: LatencyRow[] = []
  const failures: FailedStep[] = []
  const record = async (
    operation: string,
    place: string,
    /** Resolves when the operation is complete, optionally with the total it measured itself. */
    drive: () => Promise<unknown>,
  ) => {
    try {
      const counted = await resetCounters(frame, source.length)
      const start = performance.now()
      const measured = await drive()
      const totalMs = Math.round(
        typeof measured === 'number' ? measured : performance.now() - start,
      )
      const numbers = await takeLatency(frame)
      rows.push({
        operation,
        place,
        ...numbers,
        totalMs,
        ...(counted ? { counters: await readCounters(frame) } : {}),
      })
    } catch (error) {
      failures.push(failedStep(place, operation, error))
      await takeLatency(frame).catch(() => undefined)
    }
  }
  const readiness = () =>
    frame
      .locator('body')
      .evaluate(
        () =>
          (window as unknown as { __vmdeE2EReadiness: E2EReadinessSnapshot })
            .__vmdeE2EReadiness,
      )
  const switchTo = async (mode: 'ir' | 'wysiwyg', id: string) => {
    const { modeEpoch } = await readiness()
    await command(id)
    await until(async () => {
      const state = await readiness()
      return state.mode === mode && state.modeEpoch > modeEpoch
    }, `the editor reported ${mode} mode`)
  }

  await record('open', 'document', async () => {
    await waitForE2EReadiness(
      frame,
      (state) => state.routerReady && state.editorEpoch > 0,
      { message: 'the editor finished initialization' },
    )
    // The webview's own clock, from the start of its document: VS Code's share is not VMDE's.
    let completeMs: number | undefined
    await until(async () => {
      completeMs = await frame
        .locator('body')
        .evaluate(
          () =>
            (window as unknown as { __vmdeOpenMetrics?: OpenMetrics })
              .__vmdeOpenMetrics?.completeMs,
        )
      return completeMs !== undefined
    }, 'the open completed')
    return completeMs
  })

  await frame.locator('.vditor-ir .vditor-reset > p').nth(1).click()
  await takeLatency(frame)
  await record('select all and copy', 'document', async () => {
    await evaluateInVSCode(async (vscode: typeof import('vscode')) => {
      await vscode.env.clipboard.writeText('')
    }, [])
    // Select All grows by stages: the block first, then the document.
    await until(async () => {
      await workbox.keyboard.press('Control+a')
      return wholeEditorSelected(frame)
    }, 'the whole document is selected')
    await workbox.keyboard.press('Control+c')
    await until(
      async () =>
        (
          (await evaluateInVSCode(
            (vscode: typeof import('vscode')) =>
              vscode.env.clipboard.readText(),
            [],
          )) as string
        ).length >
        source.length / 2,
      'the document reached the clipboard',
    )
  })

  const widget = frame.locator('.vmde-find-replace')
  const status = widget.locator('[data-status]')
  await frame.locator('.vditor-ir .vditor-reset > p').nth(1).click()
  await command('vmde.findReplace')
  await expect(widget.locator('[data-find]')).toBeFocused()
  await workbox.keyboard.press('Control+a')
  await takeLatency(frame)
  await record('find query', 'widget', async () => {
    await workbox.keyboard.type(QUERY, { delay: 80 })
    await until(
      async () => /^\d+ of [1-9]\d*$/.test((await status.textContent()) ?? ''),
      'the query found its matches',
    )
  })
  await widget.locator('[data-replace]').fill(REPLACEMENT)
  await takeLatency(frame)
  await record('replace all', 'document', async () => {
    await widget.locator('[data-action="replace-all"]').click()
    await until(
      async () => !(await hostText()).toLowerCase().includes(QUERY),
      'every match was replaced',
    )
  })
  await widget.locator('[data-find]').click()
  await workbox.keyboard.press('Escape')
  await expect(widget).toBeHidden()
  await takeLatency(frame)
  await record('undo replace all', 'document', async () => {
    await workbox.keyboard.press('Control+z')
    await until(
      async () => (await hostText()) === source,
      'Undo restored the exact source',
    )
  })

  await frame.locator('.vditor-ir td').nth(7).click()
  await takeLatency(frame)
  await record('table action', 'insert row below', async () => {
    const lines = (await hostText()).split('\n').length
    await command('vmde.table.insertRowBelow')
    await until(
      async () => (await hostText()).split('\n').length === lines + 1,
      'the row reached the document',
    )
  })
  await record('save', 'document', async () => {
    await command('workbench.action.files.save')
    await until(async () => (await isDirty()) === false, 'the file was saved')
  })

  await record('mode switch', 'IR to WYSIWYG', () =>
    switchTo('wysiwyg', 'vmde.switchToWysiwyg'),
  )
  await record('mode switch', 'WYSIWYG to IR', () =>
    switchTo('ir', 'vmde.switchToInstantRendering'),
  )

  console.log(`OPERATION-LATENCY ${JSON.stringify({ rows, failures })}`)
  writeTierRun('operation', testInfo.repeatEachIndex, { rows, failures })
  expect(rows.length, 'measured operations').toBeGreaterThan(0)
})

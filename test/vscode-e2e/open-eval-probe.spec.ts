import { writeFileSync } from 'node:fs'
import path from 'node:path'
import { expect, test } from 'vscode-test-playwright'
import { tableHeavyMarkdown } from './table-heavy-markdown'
import { waitForE2EReadiness, wf } from './webview-helpers'

// Task 736 — what the eager bundle costs per webview open, in the real webview: the time from the
// arrival of the last eager file to the end of the evaluation of main.js (compile plus top level),
// and the longest main-thread task that falls into it. On a large document that time also holds the
// parse and layout of the prerendered page, which end in the same task: compare the plain document
// for the bundle alone. A measurement, not a gate.
// @probe: outside the default run. VMDE_EVAL_OPENS sets the number of opens per document.

const OPENS = Number(process.env.VMDE_EVAL_OPENS ?? 5)

interface EvalWindow extends Window {
  __eval?: {
    /** When the main.js element fired `load`: its evaluation, dependencies included, is over. */
    doneAt: number
    tasks: { start: number; duration: number }[]
  }
}

const median = (values: number[]) =>
  [...values].sort((a, b) => a - b)[Math.floor(values.length / 2)]

test('eager bundle evaluation per open @probe', async ({
  workbox,
  evaluateInVSCode,
  baseDir,
}) => {
  test.setTimeout(300_000)
  await workbox.context().addInitScript(() => {
    const w = window as EvalWindow
    if (w.__eval) return
    w.__eval = { doneAt: 0, tasks: [] }
    new PerformanceObserver((list) => {
      for (const entry of list.getEntries())
        w.__eval?.tasks.push({
          start: entry.startTime,
          duration: entry.duration,
        })
    }).observe({ type: 'longtask' })
    // VS Code writes the webview document after this script ran: `document` is another object by then,
    // while performance observers survive. So the first resource entry of a document (a style sheet,
    // well before main.js) starts the search for the script element, whose `load` ends the evaluation.
    let searched: Document | null = null
    const listen = (node: Node) => {
      if (
        node instanceof HTMLScriptElement &&
        /\/media\/dist\/main\.js/.test(node.src)
      )
        node.addEventListener('load', () => {
          if (w.__eval) w.__eval.doneAt = performance.now()
        })
    }
    new PerformanceObserver(() => {
      if (searched === document) return
      searched = document
      for (const script of Array.from(document.scripts)) listen(script)
      new MutationObserver((records) => {
        for (const record of records) record.addedNodes.forEach(listen)
      }).observe(document, { childList: true, subtree: true })
    }).observe({ type: 'resource' })
  })

  const results: Record<string, unknown> = {}
  for (const [name, text] of [
    ['plain', '# Title\n\nOne paragraph.\n'],
    ['table-heavy', tableHeavyMarkdown(1)],
  ] as const) {
    const evaluated: number[] = []
    const longest: number[] = []
    const readyAt: number[] = []
    const openToReady: number[] = []
    let files = 0
    for (let open = 0; open < OPENS; open++) {
      const file = path.join(baseDir, `eval-${name}-${open}.md`)
      writeFileSync(file, text)
      const started = performance.now()
      await evaluateInVSCode(
        async (vscode: typeof import('vscode'), args: string[]) => {
          await vscode.commands.executeCommand(
            'workbench.action.closeAllEditors',
          )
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
      await waitForE2EReadiness(
        frame,
        (state) => state.routerReady && state.editorEpoch > 0,
      )
      openToReady.push(Math.round(performance.now() - started))
      const sample = await frame.locator('body').evaluate(() => {
        const { doneAt, tasks } = (window as EvalWindow).__eval ?? {
          doneAt: 0,
          tasks: [],
        }
        const eager = (
          performance.getEntriesByType(
            'resource',
          ) as PerformanceResourceTiming[]
        ).filter(
          (entry) =>
            /\/media\/dist\/[^/]*\.js/.test(entry.name) &&
            entry.responseEnd <= doneAt,
        )
        const arrivedAt = Math.max(0, ...eager.map((e) => e.responseEnd))
        return {
          doneAt,
          arrivedAt,
          files: eager.length,
          longest: Math.max(
            0,
            ...tasks
              .filter(
                (t) => t.start < doneAt && t.start + t.duration > arrivedAt,
              )
              .map((t) => t.duration),
          ),
        }
      })
      expect(sample.doneAt, 'main.js reported its load').toBeGreaterThan(0)
      files = sample.files
      evaluated.push(Math.round(sample.doneAt - sample.arrivedAt))
      longest.push(Math.round(sample.longest))
      readyAt.push(Math.round(sample.doneAt))
    }
    results[name] = {
      eagerFiles: files,
      evaluationMs: median(evaluated),
      evaluations: evaluated,
      longestTaskMs: median(longest),
      longestTasks: longest,
      scriptDoneAtMs: median(readyAt),
      openToReadyMs: median(openToReady),
    }
  }
  console.log(`OPEN-EVAL ${JSON.stringify(results)}`)
})

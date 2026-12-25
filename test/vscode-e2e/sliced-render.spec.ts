import { readFileSync, writeFileSync } from 'node:fs'
import path from 'node:path'
import { expect, test } from 'vscode-test-playwright'
import type { OpenMetrics } from '../../media-src/src/util/open-metrics'
import { tableHeavyMarkdown } from './table-heavy-markdown'
import { docText, waitForE2EReadiness, wf } from './webview-helpers'

// Task 735 — an IR open of a medium document is built in slices after the preview paint: no task
// after that paint is longer than 100 ms at f4 and t573, the edit surface is complete with the same
// saved bytes, and text typed while the build holds the editor is kept and lands in the document.

const LONG_TASK_LIMIT_MS = 100
const T573 = path.join(
  __dirname,
  'fixtures',
  'large-observable-models-synthetic.md',
)

interface Task {
  start: number
  duration: number
}
type TaskWindow = Window & { __vmdeSlicedTasks?: Task[] }

/** Record every long task with its start, from the first script of every page on. VS Code writes the
 *  webview document after this ran, which keeps the observer (latency-rows.ts observeLatency). */
const observeLongTasks = (workbox: import('@playwright/test').Page) =>
  workbox.context().addInitScript(() => {
    const w = window as TaskWindow
    if (w.__vmdeSlicedTasks) return
    w.__vmdeSlicedTasks = []
    new PerformanceObserver((list) => {
      for (const entry of list.getEntries())
        w.__vmdeSlicedTasks?.push({
          start: entry.startTime,
          duration: entry.duration,
        })
    }).observe({ type: 'longtask', buffered: true })
  })

async function openSliced(
  workbox: import('@playwright/test').Page,
  evaluateInVSCode: (fn: unknown, args: string[]) => Promise<unknown>,
  file: string,
) {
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
  return wf(workbox)
}

/** Wait for the open to complete: the lock released (completeMs) and the editor marked ready. */
async function waitComplete(frame: ReturnType<typeof wf>) {
  await expect
    .poll(
      () =>
        frame
          .locator('body')
          .evaluate(
            () =>
              (window as Window & { __vmdeOpenMetrics?: OpenMetrics })
                .__vmdeOpenMetrics?.completeMs !== undefined,
          ),
      { timeout: 60_000, message: 'the sliced open completes' },
    )
    .toBe(true)
  await waitForE2EReadiness(frame, (s) => s.editorEpoch > 0 && s.routerReady, {
    message: 'the editor is ready after the sliced open',
    timeout: 30_000,
  })
  // Long tasks are reported after they end; give the last ones a frame to arrive.
  await frame
    .locator('body')
    .evaluate(() => new Promise((resolve) => setTimeout(resolve, 500)))
}

/** The open's metrics, and the longest task that started after the preview paint (the webview
 *  document's first contentful paint: the host prerender in the overlay). */
const readOpen = (frame: ReturnType<typeof wf>) =>
  frame.locator('body').evaluate(() => {
    const w = window as TaskWindow & { __vmdeOpenMetrics?: OpenMetrics }
    const paint = performance
      .getEntriesByType('paint')
      .find((entry) => entry.name === 'first-contentful-paint')
    const after = (w.__vmdeSlicedTasks ?? []).filter(
      (task) => paint !== undefined && task.start >= paint.startTime,
    )
    return {
      paintMs: paint?.startTime,
      observed: w.__vmdeSlicedTasks !== undefined,
      longestAfterPaintMs: Math.round(
        Math.max(0, ...after.map((task) => task.duration)),
      ),
      longTasksAfterPaint: after.map((task) => Math.round(task.duration)),
      metrics: w.__vmdeOpenMetrics ?? {},
      counters: Object.fromEntries(
        Object.entries(
          (w as unknown as { __vmdeEditCounters?: object })
            .__vmdeEditCounters ?? {},
        ).filter(([, value]) => typeof value === 'number'),
      ),
    }
  })

for (const [name, load] of [
  ['f4', () => tableHeavyMarkdown(4)],
  ['t573', () => readFileSync(T573, 'utf8')],
] as const) {
  test(`a ${name} IR open has no task over ${LONG_TASK_LIMIT_MS} ms after the preview paint and saves the same bytes`, async ({
    workbox,
    evaluateInVSCode,
    baseDir,
  }) => {
    test.setTimeout(180_000)
    const source = load()
    const file = path.join(baseDir, `sliced-${name}.md`)
    writeFileSync(file, source)
    await observeLongTasks(workbox)
    // Evaluating Lute (3 MB) is one task that no slice can split: 110 to 190 ms until the browser has
    // cached its compiled code, which takes two opens of a fresh profile (recorded in Task 735).
    for (const name of ['warm-1.md', 'warm-2.md']) {
      const warm = path.join(baseDir, name)
      writeFileSync(warm, '# Warm\n')
      await waitForE2EReadiness(
        await openSliced(workbox, evaluateInVSCode, warm),
        (state) => state.editorEpoch > 0 && state.routerReady,
        { message: 'the warm-up editor is ready', timeout: 60_000 },
      )
      await new Promise((resolve) => setTimeout(resolve, 1000))
    }
    const frame = await openSliced(workbox, evaluateInVSCode, file)
    await waitComplete(frame)
    const open = await readOpen(frame)
    console.log(`[sliced-render ${name}] ${JSON.stringify(open)}`)

    expect(open.observed, 'the long-task observer ran in the webview').toBe(
      true,
    )
    expect(open.paintMs, 'the preview paint was recorded').toBeDefined()
    expect(open.metrics.slicePlan, 'the surface was built in slices').toBe(
      'sliced',
    )
    expect(open.metrics.sliceUnits ?? 0).toBeGreaterThan(1)
    expect(open.metrics.surface).toBe('ir')
    expect(
      open.longestAfterPaintMs,
      `no task after the preview paint is over ${LONG_TASK_LIMIT_MS} ms (${open.longTasksAfterPaint.join(', ')})`,
    ).toBeLessThanOrEqual(LONG_TASK_LIMIT_MS)

    // The open itself changes nothing: the host text is the source, and a save writes it unchanged.
    expect(await docText(evaluateInVSCode, file)).toBe(source)
    await evaluateInVSCode(
      async (vscode: typeof import('vscode'), args: string[]) => {
        const document = vscode.workspace.textDocuments.find(
          (candidate) => candidate.uri.fsPath === args[0],
        )
        await document?.save()
      },
      [file],
    )
    expect(readFileSync(file, 'utf8')).toBe(source)
  })
}

test('text typed while the sliced build holds the editor is kept in the document', async ({
  workbox,
  evaluateInVSCode,
  baseDir,
}) => {
  test.setTimeout(180_000)
  // The factor 16 build takes seconds, so the click and the keys always arrive during it.
  const source = tableHeavyMarkdown(16)
  const file = path.join(baseDir, 'sliced-typing.md')
  writeFileSync(file, source)
  const frame = await openSliced(workbox, evaluateInVSCode, file)
  // The build gate's lock marks the root; click the paragraph in the prerender overlay that covers it
  // and type while the lock is on. The text belongs at the clicked place.
  const first = frame
    .locator('.vditor-ir .vmde-streaming > p', {
      hasText: 'First paragraph of the synthetic document',
    })
    .first()
  await first.waitFor({ state: 'attached', timeout: 60_000 })
  await frame
    .locator('#vmde-prerender p', {
      hasText: 'First paragraph of the synthetic document',
    })
    .first()
    .click({ position: { x: 1, y: 8 } })
  const token = 'zqxjv'
  await workbox.keyboard.type(token)
  await waitComplete(frame)
  const metrics = (await readOpen(frame)).metrics
  console.log(`[sliced-render typing] ${JSON.stringify(metrics)}`)

  expect(
    metrics.sliceRefusedInputs ?? 0,
    'the gate held at least one typed key',
  ).toBeGreaterThan(0)
  await expect
    .poll(async () => (await docText(evaluateInVSCode, file)).includes(token), {
      timeout: 15_000,
      message: 'the typed text reached the host document',
    })
    .toBe(true)
  const text = await docText(evaluateInVSCode, file)
  expect(text.replace(token, '')).toBe(source)
  expect(text).toContain(`${token}First paragraph of the synthetic document`)
})

// Task 735 — the sliced IR <-> WYSIWYG switch. After the click no task is longer than the limit in
// either direction, the text needs no whole serialization of the old surface, nothing is posted by
// the switch itself, and the switch keeps the scroll anchor, typed text, a cancel by a second click
// and the bytes a later edit saves.

type SwitchMetricsWindow = Window & {
  __vmdeSwitchMetrics?: import('../../media-src/src/util/open-metrics').SwitchMetrics
}

/** Click the toolbar's mode choice as the command does, and return the click time and the metrics
 *  counter before it. */
const clickMode = (frame: ReturnType<typeof wf>, mode: string) =>
  frame.locator('body').evaluate((_el, target) => {
    const w = window as SwitchMetricsWindow
    const before = w.__vmdeSwitchMetrics?.switch ?? 0
    const clickMs = performance.now()
    document
      .querySelector(`.vditor-toolbar [data-mode="${target}"]`)
      ?.dispatchEvent(
        new MouseEvent('click', { bubbles: true, cancelable: true }),
      )
    return { before, clickMs }
  }, mode)

/** Wait until the switch after `before` has an outcome, then let the last long tasks arrive. */
async function waitSwitchOutcome(
  frame: ReturnType<typeof wf>,
  before: number,
): Promise<NonNullable<SwitchMetricsWindow['__vmdeSwitchMetrics']>> {
  await expect
    .poll(
      () =>
        frame.locator('body').evaluate((_el, previous) => {
          const metrics = (window as SwitchMetricsWindow).__vmdeSwitchMetrics
          return (
            (metrics?.switch ?? 0) > previous &&
            metrics?.outcome !== undefined &&
            (metrics.outcome !== 'committed' ||
              metrics.completeMs !== undefined)
          )
        }, before),
      { timeout: 60_000, message: 'the switch reaches an outcome' },
    )
    .toBe(true)
  await frame
    .locator('body')
    .evaluate(() => new Promise((resolve) => setTimeout(resolve, 500)))
  return frame.locator('body').evaluate(() => ({
    ...(window as SwitchMetricsWindow).__vmdeSwitchMetrics,
  }))
}

/** The longest task that started at or after `fromMs`, and all of them. */
const tasksSince = (frame: ReturnType<typeof wf>, fromMs: number) =>
  frame.locator('body').evaluate((_el, start) => {
    const tasks = ((window as TaskWindow).__vmdeSlicedTasks ?? []).filter(
      (task) => task.start >= start,
    )
    return {
      longestMs: Math.round(Math.max(0, ...tasks.map((t) => t.duration))),
      all: tasks.map((t) => Math.round(t.duration)),
    }
  }, fromMs)

/** Whether the document has unsaved changes: a switch alone must leave it clean. */
const isDirty = (
  evaluateInVSCode: (fn: unknown, args: string[]) => Promise<unknown>,
  file: string,
) =>
  evaluateInVSCode(
    async (vscode: typeof import('vscode'), args: string[]) =>
      vscode.workspace.textDocuments.find(
        (candidate) => candidate.uri.fsPath === args[0],
      )?.isDirty ?? false,
    [file],
  ) as Promise<boolean>

const saveFile = (
  evaluateInVSCode: (fn: unknown, args: string[]) => Promise<unknown>,
  file: string,
) =>
  evaluateInVSCode(
    async (vscode: typeof import('vscode'), args: string[]) => {
      const document = vscode.workspace.textDocuments.find(
        (candidate) => candidate.uri.fsPath === args[0],
      )
      await document?.save()
    },
    [file],
  )

for (const [name, load, limit] of [
  ['f4', () => tableHeavyMarkdown(4), LONG_TASK_LIMIT_MS],
  ['t573', () => readFileSync(T573, 'utf8'), LONG_TASK_LIMIT_MS],
  ['f16', () => tableHeavyMarkdown(16), 200],
] as const) {
  test(`a ${name} IR <-> WYSIWYG switch has no task over ${limit} ms after the click, both ways`, async ({
    workbox,
    evaluateInVSCode,
    baseDir,
  }) => {
    test.setTimeout(240_000)
    const source = load()
    const file = path.join(baseDir, `switch-${name}.md`)
    writeFileSync(file, source)
    await observeLongTasks(workbox)
    const frame = await openSliced(workbox, evaluateInVSCode, file)
    await waitComplete(frame)

    // A pause of the machine only ever adds time, so the best of up to three rounds is the measure.
    const best = { wysiwyg: Infinity, ir: Infinity }
    for (let round = 0; round < 3; round++) {
      if (Math.max(best.wysiwyg, best.ir) <= limit) break
      for (const target of ['wysiwyg', 'ir'] as const) {
        const { before, clickMs } = await clickMode(frame, target)
        const metrics = await waitSwitchOutcome(frame, before)
        const tasks = await tasksSince(frame, clickMs)
        console.log(
          `[sliced-switch ${name} -> ${target}] ${JSON.stringify({ metrics, tasks })}`,
        )
        expect(metrics.outcome, 'the switch committed').toBe('committed')
        expect(metrics.plan, 'the switch was built in slices').toBe('sliced')
        expect(
          metrics.switchTextSource,
          'the switch text needed no whole serialization of the old surface',
        ).not.toBe('whole')
        best[target] = Math.min(best[target], tasks.longestMs)
        await waitForE2EReadiness(frame, (s) => s.mode === target, {
          message: `the mode report says ${target}`,
        })
      }
    }
    expect(
      Math.max(best.wysiwyg, best.ir),
      `no task after the click is over ${limit} ms (${JSON.stringify(best)})`,
    ).toBeLessThanOrEqual(limit)

    // The switches alone change and save nothing.
    expect(await isDirty(evaluateInVSCode, file)).toBe(false)
    expect(await docText(evaluateInVSCode, file)).toBe(source)
  })
}

test('a switch keeps the scroll anchor and a later edit saves the expected bytes', async ({
  workbox,
  evaluateInVSCode,
  baseDir,
}) => {
  test.setTimeout(240_000)
  const source = tableHeavyMarkdown(4)
  const file = path.join(baseDir, 'switch-anchor.md')
  writeFileSync(file, source)
  const frame = await openSliced(workbox, evaluateInVSCode, file)
  await waitComplete(frame)
  const anchorText = 'Fourth paragraph follows the list.'
  /** The anchor block's top relative to its mode's scroller, after scrolling it there in `scroll`. */
  const anchorTop = (mode: string, scroll: boolean) =>
    frame.locator('body').evaluate(
      (_el, args) => {
        const [target, text, scrollIt] = args as [string, string, boolean]
        const root = document.querySelector<HTMLElement>(
          `.vditor-${target} pre.vditor-reset`,
        )
        const block = Array.from(root?.children ?? []).find(
          (el) => el.textContent?.trim() === text,
        ) as HTMLElement | undefined
        if (!root || !block) return null
        if (scrollIt)
          root.scrollTop +=
            block.getBoundingClientRect().top -
            root.getBoundingClientRect().top -
            120
        return (
          block.getBoundingClientRect().top - root.getBoundingClientRect().top
        )
      },
      [mode, anchorText, scroll],
    )
  const beforeTop = await anchorTop('ir', true)
  expect(beforeTop, 'the anchor block exists in IR').not.toBeNull()
  const { before } = await clickMode(frame, 'wysiwyg')
  expect((await waitSwitchOutcome(frame, before)).outcome).toBe('committed')
  const afterTop = await anchorTop('wysiwyg', false)
  console.log(
    `[sliced-switch anchor] ${JSON.stringify({ beforeTop, afterTop })}`,
  )
  expect(afterTop, 'the anchor block exists in WYSIWYG').not.toBeNull()
  expect(Math.abs((afterTop ?? 0) - (beforeTop ?? 0))).toBeLessThanOrEqual(40)

  // An edit after the switch: the WYSIWYG post is minimized by the host against its bytes.
  const token = 'zqxjv'
  await frame
    .locator('.vditor-wysiwyg pre.vditor-reset > p', {
      hasText: 'First paragraph',
    })
    .first()
    .click({ position: { x: 1, y: 8 } })
  await workbox.keyboard.type(token)
  await expect
    .poll(async () => (await docText(evaluateInVSCode, file)).includes(token), {
      timeout: 15_000,
      message: 'the WYSIWYG edit reached the host',
    })
    .toBe(true)
  await saveFile(evaluateInVSCode, file)
  const savedWysiwyg = readFileSync(file, 'utf8')
  expect(savedWysiwyg).toContain(`${token}First paragraph`)
  // The exact path's bytes are those of a direct WYSIWYG open plus the edit (switch design section 1).
  expect.soft(savedWysiwyg.replace(token, '')).toBe(source)

  // Back to IR and an edit there: the model rebinds against the host bytes and posts a delta.
  const back = await clickMode(frame, 'ir')
  expect((await waitSwitchOutcome(frame, back.before)).outcome).toBe(
    'committed',
  )
  const token2 = 'wvkpq'
  await frame
    .locator('.vditor-ir pre.vditor-reset > p', { hasText: 'Second paragraph' })
    .first()
    .click({ position: { x: 1, y: 8 } })
  await workbox.keyboard.type(token2)
  await expect
    .poll(
      async () => (await docText(evaluateInVSCode, file)).includes(token2),
      {
        timeout: 15_000,
        message: 'the IR edit reached the host',
      },
    )
    .toBe(true)
  await saveFile(evaluateInVSCode, file)
  const savedIr = readFileSync(file, 'utf8')
  expect(savedIr.replace(token2, '')).toBe(savedWysiwyg)
  expect(savedIr).toContain(`${token2}Second paragraph`)
})

test('a second click during a switch build: the old mode cancels, typed text is kept', async ({
  workbox,
  evaluateInVSCode,
  baseDir,
}) => {
  test.setTimeout(240_000)
  // The factor 16 build takes long enough that the second click and the keys arrive during it.
  const source = tableHeavyMarkdown(16)
  const file = path.join(baseDir, 'switch-cancel.md')
  writeFileSync(file, source)
  const frame = await openSliced(workbox, evaluateInVSCode, file)
  await waitComplete(frame)

  const first = await clickMode(frame, 'wysiwyg')
  await clickMode(frame, 'wysiwyg') // the same target: ignored
  await clickMode(frame, 'ir') // back to the old mode: cancelled
  const cancelled = await waitSwitchOutcome(frame, first.before)
  console.log(`[sliced-switch cancel] ${JSON.stringify(cancelled)}`)
  expect(cancelled.outcome).toBe('cancelled')
  expect(
    await frame
      .locator('body')
      .evaluate(() =>
        (
          window as unknown as { vditor: { getCurrentMode(): string } }
        ).vditor.getCurrentMode(),
      ),
  ).toBe('ir')
  expect(await docText(evaluateInVSCode, file)).toBe(source)

  // Keys typed during a build are replayed once at the caret the commit leaves (the document start).
  const second = await clickMode(frame, 'wysiwyg')
  const token = 'qzjxk'
  await workbox.keyboard.type(token)
  const committed = await waitSwitchOutcome(frame, second.before)
  console.log(`[sliced-switch typing] ${JSON.stringify(committed)}`)
  expect(committed.outcome).toBe('committed')
  expect(
    committed.refusedInputs ?? 0,
    'the gate held the typed keys',
  ).toBeGreaterThan(0)
  await expect
    .poll(async () => (await docText(evaluateInVSCode, file)).includes(token), {
      timeout: 15_000,
      message: 'the typed text reached the host document',
    })
    .toBe(true)
  const text = await docText(evaluateInVSCode, file)
  expect(text.split(token)).toHaveLength(2)
  // The bytes of the tables are not compared: at this size every WYSIWYG edit rewrites them in padded
  // form, with or without the sliced switch. The factor 4 case above compares the saved bytes.
  expect(text.startsWith(`---\n${token}title:`)).toBe(true)
})

// A mode chosen while the document is still opening is applied once the surface is complete.
test('a mode clicked during a sliced open is applied when the open completes', async ({
  workbox,
  evaluateInVSCode,
  baseDir,
}) => {
  test.setTimeout(180_000)
  const source = tableHeavyMarkdown(16)
  const file = path.join(baseDir, 'sliced-open-mode.md')
  writeFileSync(file, source)
  const frame = await openSliced(workbox, evaluateInVSCode, file)
  await frame
    .locator('.vditor-ir .vmde-streaming')
    .first()
    .waitFor({ state: 'attached', timeout: 60_000 })
  // Real presses of the menu button, then of the choice in its panel. `locator.click()` waits for the
  // page to settle, which here is the end of the open.
  const pressAt = async (selector: string) => {
    const target = frame.locator(selector).first()
    await expect
      .poll(async () => (await target.boundingBox())?.width ?? 0, {
        timeout: 5_000,
        message: `${selector} is shown`,
      })
      .toBeGreaterThan(0)
    const box = await target.boundingBox()
    if (!box) throw new Error(`${selector} has no box`)
    await workbox.mouse.click(box.x + box.width / 2, box.y + box.height / 2)
  }
  // The toolbar on screen is the overlay's copy; the real one lies under it.
  await pressAt('#vmde-prerender [data-type="edit-mode"]')
  await pressAt('#vmde-prerender [data-mode="wysiwyg"]')
  const currentMode = () =>
    frame
      .locator('body')
      .evaluate(() =>
        (
          window as unknown as { vditor: { getCurrentMode(): string } }
        ).vditor.getCurrentMode(),
      )
  expect(
    (await readOpen(frame)).metrics.completeMs,
    'the choice was made before the open completed',
  ).toBeUndefined()
  expect(await currentMode()).toBe('ir')
  await waitComplete(frame)
  await expect
    .poll(currentMode, { timeout: 60_000, message: 'the choice is applied' })
    .toBe('wysiwyg')
  expect(await docText(evaluateInVSCode, file)).toBe(source)
})

// Task 735: a change of the file from outside that the unit path cannot place replaces the surface in
// slices. The whole `setValue` took 0.5 to 1.9 s in one task at this size.
test('an outside change of a medium document renders in slices and keeps caret, scroll and bytes', async ({
  workbox,
  evaluateInVSCode,
  baseDir,
}) => {
  test.setTimeout(240_000)
  const source = tableHeavyMarkdown(4)
  const file = path.join(baseDir, 'outside.md')
  writeFileSync(file, source)
  await observeLongTasks(workbox)
  const frame = await openSliced(workbox, evaluateInVSCode, file)
  await waitComplete(frame)
  let anchor = 'Fourth paragraph follows the list.'

  // Each mode takes up to three rounds: a pause of the machine only ever adds time.
  const best = { ir: Infinity, wysiwyg: Infinity }
  const rounds = (['ir', 'wysiwyg'] as const).flatMap((mode) =>
    [1, 2, 3].map((round) => ({ mode, round })),
  )
  for (const { mode, round } of rounds) {
    if (best[mode] <= 100) continue
    if (mode === 'wysiwyg' && round === 1) {
      const { before } = await clickMode(frame, mode)
      expect((await waitSwitchOutcome(frame, before)).outcome).toBe('committed')
    }
    const block = frame
      .locator(`.vditor-${mode} pre.vditor-reset > p`, { hasText: anchor })
      .first()
    // Inside the first word: at a block's edge the restored text offset names the block before it.
    await block.click({ position: { x: 1, y: 8 } })
    // By script: an arrow key makes Vditor serialize the whole WYSIWYG surface in a task of its own.
    await block.evaluate((el) => {
      const text = document
        .createTreeWalker(el, NodeFilter.SHOW_TEXT)
        .nextNode()
      if (text) document.getSelection()?.collapse(text, 1)
    })
    const top = await block.evaluate((el) => el.getBoundingClientRect().top)
    const startMs = await frame
      .locator('body')
      .evaluate(() => performance.now())
    const changed = (await docText(evaluateInVSCode, file))
      .replaceAll('| Item ', mode === 'ir' ? '| Thing ' : '| Item ')
      .replaceAll('| Thing ', mode === 'ir' ? '| Thing ' : '| Entry ')
      .replace(/Fifth (\w+ )?paragraph/, `Fifth ${mode}${round} paragraph`)
      .concat(`\nLast paragraph, ${mode} ${round}.\n`)
    writeFileSync(file, changed)
    // Reads the last block only: a text assertion on the root lays out the whole document itself.
    await expect
      .poll(
        () =>
          frame
            .locator(`.vditor-${mode} pre.vditor-reset`)
            .evaluate((root) =>
              root.hasAttribute('aria-busy')
                ? 'building'
                : root.lastElementChild?.textContent,
            ),
        { timeout: 30_000 },
      )
      .toContain(`Last paragraph, ${mode} ${round}.`)
    const tasks = await tasksSince(frame, startMs)
    console.log(`[sliced-update ${mode}] ${JSON.stringify(tasks)}`)
    best[mode] = Math.min(best[mode], tasks.longestMs)
    expect(await isDirty(evaluateInVSCode, file)).toBe(false)
    expect(
      Math.abs(
        (await block.evaluate((el) => el.getBoundingClientRect().top)) - top,
      ),
      'the page did not move',
    ).toBeLessThanOrEqual(40)

    // The caret is still in its block, and an edit there changes nothing else.
    const token = `zq${mode}v${round}`
    await workbox.keyboard.type(token)
    await expect
      .poll(async () => (await docText(evaluateInVSCode, file)).includes(token))
      .toBe(true)
    await saveFile(evaluateInVSCode, file)
    const saved = readFileSync(file, 'utf8')
    expect(saved.replace(token, '')).toBe(changed)
    expect(saved, 'the caret kept its place').toContain(
      `${anchor[0]}${token}${anchor.slice(1)}`,
    )
    anchor = `${anchor[0]}${token}${anchor.slice(1)}`
  }
  expect(best.ir, 'longest task of the best IR round').toBeLessThanOrEqual(100)
  expect(
    best.wysiwyg,
    'longest task of the best WYSIWYG round',
  ).toBeLessThanOrEqual(100)
})

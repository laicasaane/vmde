import path from 'node:path'
import { expect, test } from 'vscode-test-playwright'
import { wf } from './webview-helpers'

const FIXTURE = path.join(__dirname, 'fixtures', 'prerender-style-parity.md')

const probes = {
  heading: ':scope > h1',
  paragraph: ':scope > p',
  list: ':scope > ul',
  quote: ':scope > blockquote',
  table: ':scope > table',
} as const

type Snapshot = Record<keyof typeof probes, Record<string, string | number>>

function readSnapshot(
  frame: ReturnType<typeof wf>,
  rootSelector: string,
): Promise<Snapshot> {
  return frame.locator('body').evaluate(
    (_body, { rootSelector, probes }) => {
      const root = document.querySelector(rootSelector)
      if (!root) throw new Error(`missing parity root: ${rootSelector}`)
      const readProbe = (name: keyof typeof probes) => {
        const element = root.querySelector(probes[name]) as HTMLElement | null
        if (!element) throw new Error(`missing parity probe: ${name}`)
        const style = getComputedStyle(element)
        const rect = element.getBoundingClientRect()
        return {
          backgroundColor: style.backgroundColor,
          color: style.color,
          fontFamily: style.fontFamily,
          fontSize: style.fontSize,
          fontWeight: style.fontWeight,
          lineHeight: style.lineHeight,
          marginBottom: style.marginBottom,
          marginTop: style.marginTop,
          paddingBottom: style.paddingBottom,
          paddingLeft: style.paddingLeft,
          paddingRight: style.paddingRight,
          paddingTop: style.paddingTop,
          height: Math.round(rect.height * 100) / 100,
          width: Math.round(rect.width * 100) / 100,
          x: Math.round(rect.x * 100) / 100,
          y: Math.round(rect.y * 100) / 100,
        }
      }
      return {
        heading: readProbe('heading'),
        paragraph: readProbe('paragraph'),
        list: readProbe('list'),
        quote: readProbe('quote'),
        table: readProbe('table'),
      }
    },
    { rootSelector, probes },
  )
}

test.afterEach(async ({ evaluateInVSCode }) => {
  await evaluateInVSCode(async (vscode) => {
    delete process.env.VMDE_PRERENDER_PARITY_HOLD
    await vscode.workspace
      .getConfiguration('vmde')
      .update(
        'editor.defaultMode',
        undefined,
        vscode.ConfigurationTarget.Global,
      )
  })
})

test('Readonly Preview opens directly in Preview surface and toolbar with no empty-pane flash', async ({
  workbox,
  evaluateInVSCode,
}) => {
  test.setTimeout(150_000)

  // Warm the host Lute once so the measured open emits the instant-paint prerender overlay.
  await evaluateInVSCode(
    async (vscode, [uri]) => {
      await vscode.extensions.getExtension('Laicasaane.vmde')?.activate()
      await vscode.commands.executeCommand(
        'vscode.openWith',
        vscode.Uri.file(uri),
        'vmde.editor',
      )
    },
    [FIXTURE] as [string],
  )
  await wf(workbox).locator('.vditor-ir').first().waitFor({ timeout: 60_000 })
  await evaluateInVSCode(async (vscode) => {
    await vscode.commands.executeCommand('workbench.action.closeActiveEditor')
  })
  await expect
    .poll(() => workbox.locator('iframe.webview').count(), { timeout: 30_000 })
    .toBe(0)

  // Now open in Readonly Preview with the prerender overlay held at the exact swap point.
  await evaluateInVSCode(
    async (vscode, [uri]) => {
      await vscode.workspace
        .getConfiguration('vmde')
        .update(
          'editor.defaultMode',
          'preview',
          vscode.ConfigurationTarget.Global,
        )
      const previous = process.env.VMDE_PRERENDER_PARITY_HOLD
      process.env.VMDE_PRERENDER_PARITY_HOLD = '1'
      try {
        await vscode.commands.executeCommand(
          'vscode.openWith',
          vscode.Uri.file(uri),
          'vmde.editor',
        )
      } finally {
        if (previous === undefined)
          delete process.env.VMDE_PRERENDER_PARITY_HOLD
        else process.env.VMDE_PRERENDER_PARITY_HOLD = previous
      }
    },
    [FIXTURE] as [string],
  )

  const frame = wf(workbox)
  await frame.locator('#vmde-prerender').waitFor({ timeout: 45_000 })
  await expect
    .poll(
      () =>
        frame.locator('body').evaluate(() => {
          const w = window as typeof window & {
            __vmdeReleasePrerender?: () => void
          }
          return (
            typeof w.__vmdeReleasePrerender === 'function' &&
            Array.from(
              document.querySelectorAll<HTMLLinkElement>(
                'link[rel="stylesheet"]',
              ),
            )
              .filter((link) => !link.disabled)
              .every((link) => link.sheet !== null)
          )
        }),
      { timeout: 45_000 },
    )
    .toBe(true)

  // At the exact moment removePrerenderOverlay() is called, BOTH the prerender overlay and the
  // underlying live Preview surface must already be in Readonly Preview state with rendered content.
  const atSwap = await frame.locator('body').evaluate(() => {
    const overlay = document.getElementById('vmde-prerender')
    const overlayContent = overlay?.querySelector('.vditor-content')
    const overlayPreviewReset = overlay?.querySelector(
      '.vditor-preview > .vditor-reset',
    )
    const overlayPreviewBtn = overlay?.querySelector(
      '.vditor-toolbar [data-type="preview"]',
    )
    const overlayBoldBtn = overlay?.querySelector(
      '.vditor-toolbar [data-type="bold"]',
    )

    const livePreview = document.querySelector<HTMLElement>(
      '#app .vditor-preview',
    )
    const livePreviewReset = document.querySelector<HTMLElement>(
      '#app .vditor-preview > .vditor-reset',
    )
    const liveIr = document.querySelector<HTMLElement>('#app .vditor-ir')
    const livePreviewBtn = document.querySelector<HTMLElement>(
      '#app .vditor-toolbar [data-type="preview"]',
    )
    const liveBoldBtn = document.querySelector<HTMLElement>(
      '#app .vditor-toolbar [data-type="bold"]',
    )

    return {
      overlaySourcePaneHidden:
        overlayContent?.getAttribute('data-vmde-source-pane') === 'hidden',
      overlayHasPreviewHeading: !!overlayPreviewReset?.querySelector('h1'),
      overlayHasIr: !!overlay?.querySelector('.vditor-ir'),
      overlayPreviewCurrent: !!overlayPreviewBtn?.classList.contains(
        'vditor-menu--current',
      ),
      overlayBoldDisabled: !!overlayBoldBtn?.classList.contains(
        'vditor-menu--disabled',
      ),
      livePreviewVisible:
        !!livePreview && getComputedStyle(livePreview).display !== 'none',
      livePreviewHasHeading: !!livePreviewReset?.querySelector('h1'),
      livePreviewHasTable: !!livePreviewReset?.querySelector('table'),
      liveIrHidden: !!liveIr && getComputedStyle(liveIr).display === 'none',
      livePreviewCurrent: !!livePreviewBtn?.classList.contains(
        'vditor-menu--current',
      ),
      liveBoldDisabled: !!liveBoldBtn?.classList.contains(
        'vditor-menu--disabled',
      ),
    }
  })

  expect(atSwap).toEqual({
    overlaySourcePaneHidden: true,
    overlayHasPreviewHeading: true,
    overlayHasIr: false,
    overlayPreviewCurrent: true,
    overlayBoldDisabled: true,
    livePreviewVisible: true,
    livePreviewHasHeading: true,
    livePreviewHasTable: true,
    liveIrHidden: true,
    livePreviewCurrent: true,
    liveBoldDisabled: true,
  })

  const before = await readSnapshot(
    frame,
    '#vmde-prerender .vditor-preview > .vditor-reset',
  )

  await frame.locator('body').evaluate(() => {
    const w = window as typeof window & {
      __vmdeReleasePrerender?: () => void
    }
    w.__vmdeReleasePrerender?.()
  })
  await frame.locator('#vmde-prerender').waitFor({
    state: 'detached',
    timeout: 15_000,
  })
  await frame
    .locator('body')
    .evaluate(
      () =>
        new Promise<void>((resolve) =>
          requestAnimationFrame(() => requestAnimationFrame(() => resolve())),
        ),
    )

  const after = await readSnapshot(
    frame,
    '#app .vditor-preview > .vditor-reset',
  )
  expect(after).toEqual(before)
})

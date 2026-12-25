import { wf } from './webview-helpers'
// SMILES render on a DIRECT WYSIWYG open. Lute flattens the `<code>`-wrapped smiles preview SVG to
// its style-text on the WYSIWYG DOM round-trip at mount, and `data-processed` sticks → the diagram
// "disappears" (showed the SVG's `<style>` CSS as raw text). smiles-render.ts repairs it from the
// editable source. This ONLY reproduces in the real VS Code webview (the headless harness never
// round-trips the drawn SVG) — so it lives here, run headless via `xvfb-run -a npx playwright test
// smiles-render.spec` (the repair LOGIC has a fast headless unit test in media-src/src/
// smiles-render.test.ts). To repro the user's exact "pierwsze otwarcie": open (default IR), switch
// to WYSIWYG (persists mode=wysiwyg), close, reopen → a DIRECT wysiwyg render.
import path from 'node:path'
import { expect, test } from 'vscode-test-playwright'

const FIXTURE = path.join(__dirname, 'fixtures', 'all-renderers.md')
const ERROR_FIXTURE = path.join(__dirname, 'fixtures', 'smiles-error.md')

test('smiles renders on a direct WYSIWYG open (not flattened to style-text)', async ({
  workbox,
  evaluateInVSCode,
}) => {
  test.setTimeout(240_000)
  await evaluateInVSCode(
    async (vscode, args) => {
      const [uri] = args as [string]
      await vscode.workspace
        .getConfiguration('vmde')
        .update('theme.content', 'vscode-dark-2026', true)
      await vscode.extensions.getExtension('Laicasaane.vmde')?.activate()
      await vscode.commands.executeCommand(
        'vscode.openWith',
        vscode.Uri.file(uri),
        'vmde.editor',
      )
    },
    [FIXTURE] as [string],
  )
  let frame = wf(workbox)
  await frame.locator('.vditor-ir').first().waitFor({ timeout: 60_000 })
  // task 512: retain — pre-mode-control lost-click guard (task 451 family).
  await frame
    .locator('body')
    .evaluate(() => new Promise((r) => setTimeout(r, 1200)))

  // Task 735: while a large document is still being built, toolbar clicks are refused.
  await expect
    .poll(
      () =>
        frame
          .locator('body')
          .evaluate(
            () =>
              !!(window as any).vditor?.vditor?.ir?.element
                ?.childElementCount &&
              !document.querySelector('.vmde-streaming'),
          ),
      { timeout: 60_000 },
    )
    .toBe(true)
  // switch to WYSIWYG so the host persists mode=wysiwyg in globalState
  await frame.locator('body').evaluate(() => {
    const v = (
      window as unknown as {
        vditor: {
          vditor: { toolbar: { elements: Record<string, HTMLElement> } }
        }
      }
    ).vditor.vditor
    v.toolbar.elements['edit-mode']?.children[0]?.dispatchEvent(
      new MouseEvent('click', { bubbles: true }),
    )
    document
      .querySelector('button[data-mode="wysiwyg"]')
      ?.dispatchEvent(new MouseEvent('click', { bubbles: true }))
  })
  // Task 735: a large document switches over several tasks, and the new surface counts as visible
  // behind the old one before that. The mode is applied, and then reported, at the commit.
  await expect
    .poll(
      () =>
        frame
          .locator('body')
          .evaluate(() => (window as any).vditor.getCurrentMode()),
      { timeout: 30_000 },
    )
    .toBe('wysiwyg')
  // task 512: retain — this window lets the mode report reach host globalState before the editor
  // is closed; the persistence write has no webview acknowledgement to poll.
  await frame
    .locator('body')
    .evaluate(() => new Promise((r) => setTimeout(r, 1500)))

  // close, then reopen → DIRECT wysiwyg open (the user's "pierwsze otwarcie")
  await evaluateInVSCode(
    async (vscode, args) => {
      const [uri] = args as [string]
      await vscode.commands.executeCommand('workbench.action.closeAllEditors')
      await new Promise((r) => setTimeout(r, 900))
      await vscode.commands.executeCommand(
        'vscode.openWith',
        vscode.Uri.file(uri),
        'vmde.editor',
      )
    },
    [FIXTURE] as [string],
  )

  frame = wf(workbox)
  await frame.locator('.vditor-wysiwyg').first().waitFor({ timeout: 60_000 })
  const readInfo = () =>
    frame.locator('body').evaluate(() => {
      const box = (el: Element | null) =>
        el
          ? [
              Math.round(el.getBoundingClientRect().width),
              Math.round(el.getBoundingClientRect().height),
            ]
          : null
      const smCode = document.querySelector(
        '.vditor-wysiwyg__preview > code.language-smiles',
      ) as HTMLElement | null
      const smSvg = smCode?.querySelector('svg') ?? null
      const smScript = document.querySelector(
        'script[src*="smiles-drawer.min.js"]',
      ) as HTMLScriptElement | null
      return {
        directWysiwyg: !!document.querySelector('.vditor-wysiwyg'),
        smSvgPresent: !!smSvg,
        smSvgBox: box(smSvg),
        smScriptSrc: smScript?.src ?? '',
        visibleText: (smCode?.innerText ?? '')
          .replace(/\s+/g, ' ')
          .trim()
          .slice(0, 60),
      }
    })
  await expect
    .poll(
      async () => {
        const current = await readInfo()
        return (
          current.directWysiwyg &&
          current.smSvgPresent &&
          (current.smSvgBox?.[1] ?? 0) > 50 &&
          !current.visibleText.includes('.element') &&
          current.smScriptSrc.includes('smiles-drawer.min.js?v=2.4.1')
        )
      },
      { timeout: 30_000 },
    )
    .toBe(true)

  const info = await readInfo()
  // eslint-disable-next-line no-console
  console.log(`[probe DIRECT] ${JSON.stringify(info)}`)
  expect(info.directWysiwyg).toBe(true)
  // The fix: smiles renders as an SVG on direct WYSIWYG open (not flattened to its style-text).
  expect(info.smSvgPresent).toBe(true)
  expect(info.smSvgBox?.[1] ?? 0).toBeGreaterThan(50)
  expect(info.visibleText).not.toContain('.element')
  // task 96 bump: the loaded engine is the vendored 2.3.0 (the `?v=` cache-buster patch emits it).
  expect(info.smScriptSrc).toContain('smiles-drawer.min.js?v=2.4.1')

  const ratio = await frame.locator('body').evaluate(() => {
    const svg = document.querySelector(
      '.vditor-wysiwyg__preview .language-smiles svg',
    ) as SVGSVGElement | null
    const pane = svg?.closest('.vditor-wysiwyg__preview')
    return svg && pane
      ? svg.getBoundingClientRect().width / pane.getBoundingClientRect().width
      : null
  })
  expect.soft(ratio, 'smiles molecule rendered').not.toBeNull()
  expect.soft(ratio).toBeCloseTo(0.42, 1)
})

// A MALFORMED SMILES (caffeine + a trailing lowercase `f`) used to render NOTHING — a silent empty
// <svg>. smiles-drawer's draw() does NOT throw on a parse error: it catches it internally and only
// `console.error`s it unless an error callback (5th positional arg) is passed, so our try/catch never
// fired. Now we pass the callback → the shared themed `.vmde-diagram-error` box appears (engine
// "SMILES" + the parser message in a <pre>). Real-webview only (the harness never runs our repair).
test('a malformed SMILES shows the themed error box, not a silent empty svg', async ({
  workbox,
  evaluateInVSCode,
}) => {
  await evaluateInVSCode(
    async (vscode, args) => {
      const [uri] = args as [string]
      await vscode.extensions.getExtension('Laicasaane.vmde')?.activate()
      await vscode.commands.executeCommand(
        'vscode.openWith',
        vscode.Uri.file(uri),
        'vmde.editor',
      )
    },
    [ERROR_FIXTURE] as [string],
  )

  const frame = wf(workbox)
  await frame.locator('.vditor-ir').first().waitFor({ timeout: 60_000 })
  // task 512: retain — same pre-mode-control lost-click guard as the direct-render case.
  await frame
    .locator('body')
    .evaluate(() => new Promise((r) => setTimeout(r, 1200)))

  // Switch to WYSIWYG — the mode where the smiles preview (`.vditor-wysiwyg__preview >
  // code.language-smiles`) reliably exists, so our repair observer runs draw() on it (same proven
  // path as the render test above).
  await frame.locator('body').evaluate(() => {
    const v = (
      window as unknown as {
        vditor: {
          vditor: { toolbar: { elements: Record<string, HTMLElement> } }
        }
      }
    ).vditor.vditor
    v.toolbar.elements['edit-mode']?.children[0]?.dispatchEvent(
      new MouseEvent('click', { bubbles: true }),
    )
    document
      .querySelector('button[data-mode="wysiwyg"]')
      ?.dispatchEvent(new MouseEvent('click', { bubbles: true }))
  })

  // our repair runs draw() with the error callback → the box replaces the empty svg once it settles
  await frame
    .locator('.vmde-diagram-error')
    .first()
    .waitFor({ timeout: 30_000 })
  await frame
    .locator('body')
    .evaluate(() => new Promise((r) => setTimeout(r, 800)))

  const info = await frame.locator('body').evaluate(() => {
    const smCode = document.querySelector(
      '.vditor-wysiwyg__preview > code.language-smiles, .vditor-ir__preview > code.language-smiles',
    ) as HTMLElement | null
    const box = smCode?.querySelector('.vmde-diagram-error') ?? null
    const v = (window as unknown as { vditor?: { getValue?: () => string } })
      .vditor
    return {
      hasBox: !!box,
      title:
        box?.querySelector('.vmde-diagram-error__title')?.textContent ?? null,
      msgTag: box?.querySelector('.vmde-diagram-error__msg')?.tagName ?? null,
      msgNonEmpty:
        (
          box?.querySelector('.vmde-diagram-error__msg')?.textContent ?? ''
        ).trim().length > 0,
      svgPresent: !!smCode?.querySelector('svg'), // the bug left an empty svg / nothing
      // the box must never leak into the editable SOURCE (Lute round-trip safety)
      inSource: document.querySelectorAll(
        '.vditor-wysiwyg__pre .vmde-diagram-error, .vditor-ir__marker--pre .vmde-diagram-error',
      ).length,
      value: v?.getValue?.() ?? '',
    }
  })
  // eslint-disable-next-line no-console
  console.log(`[smiles-error] ${JSON.stringify(info)}`)

  expect(info.hasBox).toBe(true) // the themed box appears…
  expect(info.title).toBe('SMILES') // …titled for the engine…
  expect(info.msgTag).toBe('PRE') // …message in a <pre> (newlines preserved)…
  expect(info.msgNonEmpty).toBe(true) // …with the real parser message, not empty…
  expect(info.svgPresent).toBe(false) // …and NOT a silent empty svg (the bug)
  expect(info.inSource).toBe(0) // never leaks into the editable source
  expect(info.value).toContain('CN1C=NC2=C1C(=O)N(C(=O)N2C)Cf') // source round-trips intact
})

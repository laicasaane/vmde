import { wf } from './webview-helpers'
// vmde.diagram.mermaid.layout=layered (Mermaid 12.3+ built-in layout) — real-VS-Code only.
// Proves: layered renders (svg, no error box), its geometry differs from dagre (not a silent fallback),
// and it needs no ELK adapter (that stays lazy for ELK only).
import path from 'node:path'
import { expect, test } from 'vscode-test-playwright'

const FIXTURE = path.join(__dirname, 'fixtures', 'mermaid-elk.md')

async function openFresh(
  evaluateInVSCode: (fn: unknown, args: unknown) => Promise<unknown>,
  layout: string,
) {
  await evaluateInVSCode(
    async (vscode: typeof import('vscode'), args: [string, string]) => {
      await vscode.commands.executeCommand('workbench.action.closeAllEditors')
      await vscode.workspace
        .getConfiguration('vmde')
        .update('diagram.mermaid.layout', args[1], true)
      await vscode.extensions.getExtension('Laicasaane.vmde')?.activate()
      await vscode.commands.executeCommand(
        'vscode.openWith',
        vscode.Uri.file(args[0]),
        'vmde.editor',
      )
    },
    [FIXTURE, layout] as [string, string],
  )
}

function geom() {
  const svg = document.querySelector('.language-mermaid svg')
  if (!svg) return null
  return {
    transforms: [...svg.querySelectorAll('[transform]')]
      .map((e) => e.getAttribute('transform'))
      .sort()
      .join('|'),
    error: !!document.querySelector('.vmde-diagram-error'),
    elk: !!document.getElementById('vditorMermaidElkScript'),
  }
}

test('layout=layered renders with the built-in layout, distinct from dagre', async ({
  workbox,
  evaluateInVSCode,
}) => {
  test.setTimeout(180_000)
  const seen: Record<string, ReturnType<typeof geom>> = {}
  for (const layout of ['dagre', 'layered']) {
    await openFresh(evaluateInVSCode, layout)
    const frame = wf(workbox)
    await frame.locator('.vditor-ir').first().waitFor({ timeout: 60_000 })
    await frame
      .locator('.language-mermaid svg')
      .first()
      .waitFor({ timeout: 60_000 })
    await frame
      .locator('body')
      .evaluate(() => new Promise((r) => setTimeout(r, 1500)))
    seen[layout] = await frame.locator('body').evaluate(geom)
  }
  expect(seen.layered, 'layered drew an svg').not.toBeNull()
  expect(seen.layered?.error, 'layered shows no error box').toBe(false)
  expect(seen.layered?.elk, 'layered must not fetch the ELK adapter').toBe(
    false,
  )
  expect(seen.layered?.transforms).not.toBe(seen.dagre?.transforms)
  await evaluateInVSCode(async (vscode: typeof import('vscode')) => {
    await vscode.workspace
      .getConfiguration('vmde')
      .update('diagram.mermaid.layout', undefined, true)
  })
})

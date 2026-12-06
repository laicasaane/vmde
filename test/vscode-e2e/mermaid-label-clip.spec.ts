import { wf } from './webview-helpers'
// Regression: mermaid node labels must fit inside their shapes (no clipped/truncated text).
// Measures each node's rendered text extent against its shape bbox + foreignObject box.
import path from 'node:path'
import { expect, test } from 'vscode-test-playwright'

const FIXTURE = path.join(__dirname, 'fixtures', 'mermaid-label-clip.md')

const PROBE = `(() => {
  const out = []
  const v = window.vditor.vditor
  const root = v[window.vditor.getCurrentMode()].element
  for (const svg of Array.from(root.querySelectorAll('.language-mermaid svg'))) {
    for (const node of Array.from(svg.querySelectorAll('g.node, g.cluster'))) {
      const shape = node.querySelector('rect, polygon, path, circle, ellipse')
      const fo = node.querySelector('foreignObject')
      const text = fo ? fo.querySelector('span, div, p') : node.querySelector('text')
      if (!shape || !text) continue
      const s = shape.getBoundingClientRect()
      const t = (fo ? fo.querySelector('p, span') || text : text).getBoundingClientRect()
      const f = fo ? fo.getBoundingClientRect() : null
      const inner = fo ? fo.firstElementChild : null
      out.push({
        label: (text.textContent || '').trim().slice(0, 50),
        shapeW: s.width, textW: t.width,
        foW: f ? f.width : null,
        scrollW: inner ? inner.scrollWidth : null,
        clientW: inner ? inner.clientWidth : null,
        overflowShape: t.left < s.left - 0.5 || t.right > s.right + 0.5,
        overflowV: t.top < s.top - 0.5 || t.bottom > s.bottom + 0.5,
        inner: inner ? { sh: inner.scrollHeight, ch: inner.clientHeight, foH: f.height, shapeH: s.height, textH: t.height } : null,
        overflowFo: f ? t.right > f.right + 0.5 || t.left < f.left - 0.5 : false,
      })
    }
  }
  return out
})()`

test('mermaid labels are not clipped by their shapes', async ({
  workbox,
  evaluateInVSCode,
}) => {
  test.setTimeout(180_000)
  await evaluateInVSCode(
    async (vscode: typeof import('vscode'), args: string[]) => {
      await vscode.extensions.getExtension('Laicasaane.vmde')?.activate()
      await vscode.commands.executeCommand(
        'vscode.openWith',
        vscode.Uri.file(args[0]),
        'vmde.editor',
      )
    },
    [FIXTURE] as [string],
  )
  const frame = wf(workbox)
  await frame.locator('.vditor-ir').first().waitFor({ timeout: 90_000 })
  await expect
    .poll(() => frame.locator('.language-mermaid svg').count())
    .toBeGreaterThanOrEqual(7)
  await frame.locator('.language-mermaid svg').first().scrollIntoViewIfNeeded()
  await frame.locator('body').evaluate(() => document.fonts.ready.then(() => 0))
  await frame
    .locator('body')
    .evaluate(() => new Promise((r) => setTimeout(r, 2000)))
  const res = (await frame.locator('body').evaluate(PROBE)) as any[]
  expect(res.length).toBeGreaterThan(10)
  expect(
    res.filter(
      (r) =>
        r.overflowShape ||
        r.overflowFo ||
        r.overflowV ||
        (r.inner && r.inner.sh > r.inner.ch + 1),
    ),
  ).toEqual([])
})

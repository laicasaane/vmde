// @vitest-environment jsdom
import { describe, expect, it } from 'vitest'
import { createRealLute } from '../../media-src/src/testing/real-lute'
import { patchLuteCodeSpanEdges } from '../../src/shared/code-span-edges'
import { patchLuteTableCodePipes } from '../../src/shared/table-code-pipes'

// Task 726 — a backtick at the edge of a code span survives Lute only with a padding space on both
// sides. Real Lute: the pattern must match the DOM it renders, not a guess of it.
const lutes = {
  ir: ['VditorIRDOM2Md', 'SpinVditorIRDOM'],
  wysiwyg: ['VditorDOM2Md', 'SpinVditorDOM'],
} as const

for (const mode of ['ir', 'wysiwyg'] as const) {
  describe(`patchLuteCodeSpanEdges (${mode})`, () => {
    const real = createRealLute(mode)
    patchLuteCodeSpanEdges(real.lute)
    patchLuteCodeSpanEdges(real.lute) // idempotent
    const [toMd, spin] = lutes[mode]
    const roundTrips = (md: string, prepare = (html: string) => html) => {
      let html = prepare(real.render(md))
      const seen: string[] = []
      for (let i = 0; i < 3; i++) {
        seen.push(real.lute[toMd](html).trim())
        html = real.lute[spin](html)
      }
      return seen
    }

    for (const code of ['`` `x ``', '`` x` ``', '`` `x` ``', '``x`y``'])
      it(`keeps ${code} through three re-spins`, () => {
        expect(roundTrips(`a ${code} b`)).toEqual(Array(3).fill(`a ${code} b`))
      })

    it('sees the edge behind a caret marker and a zero-width space', () => {
      const [first, ...rest] = roundTrips('a `` x` `` b', (html) =>
        html.replace('x`</code>', 'x`<wbr>\u200b</code>'),
      )
      for (const md of [first, ...rest])
        expect(md.replace(/\u200b/g, '')).toBe('a `` x` `` b')
    })

    if (mode === 'wysiwyg')
      it('re-spins a pasted closing backtick without a stray space', () => {
        for (const end of ['\u200b', '<wbr>\u200b', '\u200b<wbr>']) {
          const html = real.lute.SpinVditorDOM(
            `<p data-block="0">a <code data-marker="\`\`">\u200bx\`${end}</code> b</p>`,
          )
          expect(html.replace(/\u200b|<wbr>/g, '')).toContain('>x`</code>')
        }
      })

    // Both wrappers as preload.ts and lute-host.ts install them: the padding space in the opening
    // marker must not hide the span from the pipe escape.
    it('keeps a cell whole when an edge backtick and a pipe meet in its code', () => {
      const both = createRealLute(mode)
      patchLuteTableCodePipes(both.lute)
      patchLuteCodeSpanEdges(both.lute)
      for (const code of ['`` `a\\|b ``', '`` a\\|b` ``', '`` `a\\|b` ``']) {
        const row = `| ${code} | c |`
        let html = both.lute[mode === 'ir' ? 'Md2VditorIRDOM' : 'Md2VditorDOM'](
          `| h | i |\n| --- | --- |\n${row}\n`,
        )
        for (let i = 0; i < 3; i++) {
          expect(both.lute[toMd](html)).toContain(row)
          html = both.lute[spin](html)
        }
      }
    })

    it('leaves spans without an edge backtick alone', () => {
      for (const md of ['a `x` b', 'a ``x`y`` b', '`` a', 'a `` b'])
        expect(roundTrips(md)[0]).toBe(md)
    })
  })
}

it('leaves a delimiter that the text already ends alone', () => {
  const calls: string[] = []
  const lute = {
    VditorIRDOM2Md: (html: string) => {
      calls.push(html)
      return ''
    },
  }
  patchLuteCodeSpanEdges(lute)
  const html =
    '<span data-type="code"><span class="vditor-ir__marker">``</span><code>x``</code><span class="vditor-ir__marker">``</span></span>'
  lute.VditorIRDOM2Md(html)
  expect(calls).toEqual([html])
})

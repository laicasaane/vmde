// @vitest-environment jsdom

import { beforeEach, describe, expect, it, vi } from 'vitest'

const h = vi.hoisted(() => ({ order: [] as string[] }))
vi.mock('vditor/src/ts/ir/process', () => ({
  processAfterRender: () => h.order.push('afterRender'),
}))
vi.mock('vditor/src/ts/wysiwyg/afterRenderEvent', () => ({
  afterRenderEvent: () => h.order.push('afterRender'),
}))
vi.mock('vditor/src/ts/util/processCode', () => ({
  processCodeRender: () => h.order.push('code'),
}))
vi.mock('vditor/src/ts/ui/initUI', () => ({
  setPadding: () => h.order.push('padding'),
}))
vi.mock('vditor/src/ts/util/toc', () => ({
  renderToc: () => h.order.push('toc'),
}))
vi.mock('vditor/src/ts/markdown/mathRender', () => ({
  mathRender: () => h.order.push('math'),
}))

import { planSlices, type SliceUnit } from '../util/slice-plan'
import {
  buildSlicedDom,
  runSlicePostPasses,
  SliceBuildError,
  type SliceHooks,
  sliceRender,
} from './sliced-render'

// Task 735: the builder's mechanics with a fake Lute. Equality with the real Lute's whole render is
// proven in test/backend/slice-plan-lute.test.ts.

const fakeTable = (block: string): string => {
  const lines = block.trim().split('\n')
  const cell = (line: string) => line.slice(1, -1).trim()
  const rows = lines.slice(2).map((line) => `<tr><td>${cell(line)}</td></tr>`)
  return `<table data-block="0"><thead><tr><th>${cell(lines[0])}</th></tr></thead><tbody>${rows.join('')}</tbody></table>`
}

/** Lute's heading id: walk the base past ids this call took; a custom id renders as `#id`. */
const fakeHeading = (
  prefix: string,
  taken: Set<string>,
  title: string,
  custom: string | undefined,
): string => {
  let id = custom ?? title
  while (taken.has(id)) id += '-'
  taken.add(id)
  if (custom === undefined)
    return `<h1 data-block="0" id="${prefix}${id}">${title}</h1>`
  return `<h1 data-block="0" id="${prefix}#${custom}">${title}<span data-type="heading-id"> {#${custom}}</span></h1>`
}

/** A stand-in for Lute: one `<p>` per block, headings with Lute's per-call duplicate walk, tables. */
function fakeLute() {
  const render = (prefix: string) => (markdown: string) => {
    const taken = new Set<string>()
    const block = (text: string) => {
      const heading = /^# (.+?)(?: \{#(.+)\})?\n?$/.exec(text)
      if (heading) return fakeHeading(prefix, taken, heading[1], heading[2])
      if (text.startsWith('|')) return fakeTable(text)
      return `<p data-block="0">${text.trim()}</p>`
    }
    return markdown
      .split(/\n{2,}/)
      .filter((text) => text.trim() !== '')
      .map(block)
      .join('')
  }
  return { Md2VditorIRDOM: render('ir-'), Md2VditorDOM: render('wysiwyg-') }
}

function hooks(overrides: Partial<SliceHooks> = {}) {
  const yields = vi.fn(() => Promise.resolve())
  return {
    yields,
    hooks: {
      isCurrent: () => true,
      budgetMs: 0,
      yieldTask: yields,
      ...overrides,
    } satisfies SliceHooks,
  }
}

const unitsOf = (text: string): SliceUnit[] => {
  const plan = planSlices(text, {
    maxUnitChars: 1,
    rowGroupChars: 1,
    rowGroupRows: 1,
  })
  if (plan.kind !== 'sliced') throw new Error('expected a sliced plan')
  return plan.units
}

beforeEach(() => {
  h.order = []
})

describe('buildSlicedDom', () => {
  it('appends each unit to the live root and yields between units when the budget is spent', async () => {
    const root = document.createElement('pre')
    root.innerHTML = '<p>old</p>'
    const text = 'a\n\nb\n\nc\n'
    const { hooks: h1, yields } = hooks()
    const metrics = await buildSlicedDom(
      fakeLute(),
      'ir',
      root,
      text,
      unitsOf(text),
      h1,
    )
    expect(root.innerHTML).toBe(
      '<p data-block="0">a</p><p data-block="0">b</p><p data-block="0">c</p>',
    )
    expect(metrics?.units).toBe(3)
    expect(yields.mock.calls.length).toBeGreaterThanOrEqual(2)
    expect(metrics?.tasks).toBe(yields.mock.calls.length + 1)
  })

  it('keeps every unit in one task while the budget lasts', async () => {
    const root = document.createElement('pre')
    const text = 'a\n\nb\n\nc\n'
    const { hooks: h1, yields } = hooks({ budgetMs: 10_000 })
    await buildSlicedDom(fakeLute(), 'ir', root, text, unitsOf(text), h1)
    expect(yields).not.toHaveBeenCalled()
  })

  it('replaces the old blocks in place: never empty, old text only after the new', async () => {
    const root = document.createElement('pre')
    root.innerHTML = Array.from(
      { length: 4 },
      (_, i) => `<p>old ${i}</p>`,
    ).join('')
    const text = 'new 0\n\nnew 1\n\nnew 2\n\nnew 3\n'
    const seen: string[] = []
    const h1: SliceHooks = {
      ...hooks().hooks,
      replace: true,
      yieldTask: async () => {
        seen.push(
          Array.from(root.children, (el) => el.textContent![0]).join(''),
        )
      },
    }
    await buildSlicedDom(fakeLute(), 'ir', root, text, unitsOf(text), h1)
    expect(root.textContent).toBe('new 0new 1new 2new 3')
    expect(seen.length).toBeGreaterThan(1)
    for (const blocks of seen) expect(blocks).toMatch(/^n*o*$/)
    expect(seen).toContainEqual(expect.stringMatching(/no/))
  })

  it('stops at its next yield once superseded, and resolves null', async () => {
    const root = document.createElement('pre')
    const text = 'a\n\nb\n\nc\n'
    let current = true
    const { hooks: h1 } = hooks({
      isCurrent: () => current,
      yieldTask: () => {
        current = false
        return Promise.resolve()
      },
    })
    expect(
      await buildSlicedDom(fakeLute(), 'ir', root, text, unitsOf(text), h1),
    ).toBeNull()
    expect(root.children).toHaveLength(1)
  })

  it('refuses a plan that does not rebuild the text', async () => {
    const { hooks: h1 } = hooks()
    await expect(
      buildSlicedDom(
        fakeLute(),
        'ir',
        document.createElement('pre'),
        'a\n\nb\n',
        [{ kind: 'blocks', text: 'a\n\n' }],
        h1,
      ),
    ).rejects.toThrow(SliceBuildError)
  })

  it('walks heading ids across units by Lute rule: custom ids keep their id and block later ones', async () => {
    const root = document.createElement('pre')
    const text = '# A {#x}\n\n# B {#x}\n\n# x\n\n# x\n\n# A\n\n# A\n'
    const { hooks: h1 } = hooks()
    await buildSlicedDom(fakeLute(), 'ir', root, text, unitsOf(text), h1)
    expect(Array.from(root.querySelectorAll('h1'), (el) => el.id)).toEqual([
      'ir-#x',
      'ir-#x',
      'ir-x--',
      'ir-x---',
      'ir-A',
      'ir-A-',
    ])
  })

  it('moves only the body rows of later row groups into the first table', async () => {
    const root = document.createElement('pre')
    const text = '| h |\n| - |\n| 1 |\n| 2 |\n| 3 |\n\nafter\n'
    const units = unitsOf(text)
    expect(units[0].kind).toBe('table')
    const { hooks: h1 } = hooks()
    await buildSlicedDom(fakeLute(), 'wysiwyg', root, text, units, h1)
    expect(root.querySelectorAll('table')).toHaveLength(1)
    expect(
      Array.from(root.querySelectorAll('td'), (td) => td.textContent),
    ).toEqual(['1', '2', '3'])
    expect(root.lastElementChild?.textContent).toBe('after')
  })

  it('refuses a later row group whose header differs from the first', async () => {
    const lute = fakeLute()
    let calls = 0
    const changing = {
      ...lute,
      Md2VditorIRDOM: (markdown: string) =>
        calls++ === 0
          ? lute.Md2VditorIRDOM(markdown)
          : lute.Md2VditorIRDOM(markdown.replace('| h |', '| other |')),
    }
    const text = '| h |\n| - |\n| 1 |\n| 2 |\n'
    const { hooks: h1 } = hooks()
    await expect(
      buildSlicedDom(
        changing,
        'ir',
        document.createElement('pre'),
        text,
        unitsOf(text),
        h1,
      ),
    ).rejects.toMatchObject({ reason: 'table' })
  })

  it('renders a table unit whole when its first group is not a table on its own', async () => {
    const root = document.createElement('pre')
    const lute = fakeLute()
    const text = '| h |\n| - |\n| 1 |\n| 2 |\n'
    const units = unitsOf(text)
    const notTable = {
      ...lute,
      Md2VditorIRDOM: (markdown: string) =>
        `<p data-block="0">${markdown.length}</p>`,
    }
    const { hooks: h1 } = hooks()
    await buildSlicedDom(notTable, 'ir', root, text, units, h1)
    expect(root.innerHTML).toBe(`<p data-block="0">${text.length}</p>`)
  })
})

describe('runSlicePostPasses', () => {
  const vditorWith = (mode: 'ir' | 'wysiwyg', html: string) => {
    const element = document.createElement('pre')
    element.innerHTML = html
    return {
      [mode]: { element, popover: document.createElement('div') },
      options: { cdn: '', preview: { math: {} } },
    } as never
  }

  it('runs each IR pass once, each in its own task, in setValue order', async () => {
    const vditor = vditorWith(
      'ir',
      `<div class="vditor-ir__preview" data-render="2"></div><div class="vditor-ir__preview" data-render="2"></div>`,
    )
    const yields: string[] = []
    const done = await runSlicePostPasses(vditor, 'ir', {
      isCurrent: () => true,
      budgetMs: 10_000,
      yieldTask: () => {
        h.order.push('|')
        yields.push('|')
        return Promise.resolve()
      },
    })
    expect(done).toBe(true)
    expect(h.order).toEqual([
      '|',
      'code',
      'code',
      '|',
      'afterRender',
      '|',
      'padding',
      '|',
      'toc',
    ])
  })

  it('hides the WYSIWYG source of each rendered preview, as renderDomByMd does', async () => {
    const vditor = vditorWith(
      'wysiwyg',
      `<pre class="src"></pre><div class="vditor-wysiwyg__preview" data-render="2"></div>`,
    ) as { wysiwyg: { element: HTMLElement; popover: HTMLElement } }
    await runSlicePostPasses(vditor as never, 'wysiwyg', hooks().hooks)
    expect(
      vditor.wysiwyg.element.querySelector('.src')?.getAttribute('style'),
    ).toBe('display:none')
    expect(vditor.wysiwyg.popover.style.display).toBe('none')
  })

  it('stops when superseded', async () => {
    const vditor = vditorWith('ir', '')
    const done = await runSlicePostPasses(vditor, 'ir', {
      isCurrent: () => false,
      yieldTask: () => Promise.resolve(),
    })
    expect(done).toBe(false)
    expect(h.order).toEqual([])
  })
})

describe('sliceRender', () => {
  const host = (mode: string) => {
    const element = document.createElement('pre')
    const setValue = vi.fn()
    return {
      setValue,
      vditor: {
        currentMode: mode,
        lute: fakeLute(),
        ir: { element },
        wysiwyg: { element, popover: document.createElement('div') },
        options: { cdn: '', preview: { math: {} } },
      } as never,
    }
  }

  it('renders a whole plan with one setValue in its own task', async () => {
    const target = host('ir')
    const { hooks: h1, yields } = hooks()
    const outcome = await sliceRender(target, 'ir', 'x[^1]\n\n[^1]: n\n', h1)
    expect(outcome).toEqual({
      status: 'complete',
      plan: 'whole',
      reason: 'defs',
    })
    expect(yields).toHaveBeenCalledTimes(1)
    expect(target.setValue).toHaveBeenCalledWith('x[^1]\n\n[^1]: n\n')
  })

  it('builds a sliced plan and runs the post passes', async () => {
    const target = host('ir')
    const outcome = await sliceRender(target, 'ir', 'a\n\nb\n', hooks().hooks)
    expect(outcome).toMatchObject({ status: 'complete', plan: 'sliced' })
    expect(h.order).toContain('afterRender')
    expect(target.setValue).not.toHaveBeenCalled()
  })

  it('refuses an editor in another mode', async () => {
    await expect(
      sliceRender(host('sv'), 'ir', 'a\n', hooks().hooks),
    ).rejects.toThrow(SliceBuildError)
  })
})

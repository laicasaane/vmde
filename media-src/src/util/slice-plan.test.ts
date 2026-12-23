import { describe, expect, it } from 'vitest'
import {
  planSlices,
  SLICE_UNIT_CHARS,
  type TableUnit,
  topLevelBlocks,
} from './slice-plan'

// Task 735: the pure planner. Equality of the joined renders with the whole render is proven with the
// real Lute in test/backend/slice-plan-lute.test.ts; this file pins where the planner cuts.

const small = { maxUnitChars: 1, rowGroupChars: 1, rowGroupRows: 1 }

const unitTexts = (text: string) => {
  const plan = planSlices(text, small)
  if (plan.kind !== 'sliced') throw new Error(`whole: ${plan.reason}`)
  return plan.units.map((unit) => unit.text)
}

describe('topLevelBlocks', () => {
  it.each([
    '',
    'a',
    'a\n',
    '\n\n\n',
    'a\n\nb',
    'a\r\n\r\nb\r\n',
    '---\nt: 1\n---\n\n# H\n',
    '```\nx\n\ny\n```\n\np\n',
  ])('joins back to the text exactly: %j', (text) => {
    expect(topLevelBlocks(text).join('')).toBe(text)
  })

  it('cuts at blank lines, keeping the blank lines with the block above', () => {
    expect(topLevelBlocks('a\n\nb\n\n\nc\n')).toEqual([
      'a\n\n',
      'b\n\n\n',
      'c\n',
    ])
  })

  it('treats only space, tab and CR as blank (review C2)', () => {
    expect(topLevelBlocks('a\n\u00a0\nb\n')).toEqual(['a\n\u00a0\nb\n'])
    expect(topLevelBlocks('a\n\u2003\nb\n')).toEqual(['a\n\u2003\nb\n'])
    expect(topLevelBlocks('a\n\t\nb\n')).toEqual(['a\n\t\n', 'b\n'])
  })

  it('never cuts before an indented line, so indented code stays one block (review C1)', () => {
    expect(topLevelBlocks('p\n\n    a\n\n    b\n\nafter\n')).toEqual([
      'p\n\n    a\n\n    b\n\n',
      'after\n',
    ])
    expect(topLevelBlocks('p\r\n\r\n\ta\r\n\r\n\tb\r\n')).toEqual([
      'p\r\n\r\n\ta\r\n\r\n\tb\r\n',
    ])
  })

  it('keeps fenced code, math and HTML blocks 1-5 whole across blank lines', () => {
    expect(topLevelBlocks('```js\na\n\nb\n```\n\np\n')).toEqual([
      '```js\na\n\nb\n```\n\n',
      'p\n',
    ])
    expect(topLevelBlocks('~~~~\na\n\n~~~\nb\n~~~~\n\np\n')).toHaveLength(2)
    expect(topLevelBlocks('$$\na\n\nb\n$$\n\np\n')).toHaveLength(2)
    expect(topLevelBlocks('$$x$$\n\np\n')).toHaveLength(2)
    expect(topLevelBlocks('<pre>\nx\n\ny\n</pre>\n\np\n')).toHaveLength(2)
    expect(topLevelBlocks('<!--\na\n\nb\n-->\n\np\n')).toHaveLength(2)
    expect(topLevelBlocks('p\n\n```\nunclosed\n\nstill code\n')).toEqual([
      'p\n\n',
      '```\nunclosed\n\nstill code\n',
    ])
  })

  it('keeps a list run whole, including its continuation lines', () => {
    expect(topLevelBlocks('- a\n\n- b\n\n  more\n\npara\n')).toEqual([
      '- a\n\n- b\n\n  more\n\n',
      'para\n',
    ])
    expect(topLevelBlocks('1. a\n\n2. b\n')).toEqual(['1. a\n\n2. b\n'])
  })

  it('keeps a setext or thematic line with the block above', () => {
    expect(topLevelBlocks('para\n\n===\n\nx\n')).toEqual([
      'para\n\n===\n\n',
      'x\n',
    ])
    expect(topLevelBlocks('a\n\n- - -\n')).toEqual(['a\n\n- - -\n'])
  })

  it('keeps front matter at the start in the first block', () => {
    expect(topLevelBlocks('---\na: 1\n\nb: 2\n---\n\n# H\n')).toEqual([
      '---\na: 1\n\nb: 2\n---\n\n',
      '# H\n',
    ])
  })
})

describe('planSlices', () => {
  it('renders whole when the text has a definition or footnote marker (review C3)', () => {
    expect(planSlices('a\n\n> [r]: https://e.com\n')).toEqual({
      kind: 'whole',
      reason: 'defs',
    })
    expect(planSlices('a[^1]\n\nb\n')).toEqual({
      kind: 'whole',
      reason: 'defs',
    })
  })

  it('renders whole when the text has a [toc] block', () => {
    expect(planSlices('[TOC]\n\n# A\n')).toEqual({
      kind: 'whole',
      reason: 'toc',
    })
  })

  it('packs blocks into units up to the unit size', () => {
    const block = `${'x'.repeat(SLICE_UNIT_CHARS / 4)}\n\n`
    const text = block.repeat(10)
    const plan = planSlices(text)
    expect(plan.kind).toBe('sliced')
    if (plan.kind !== 'sliced') return
    expect(plan.units.map((unit) => unit.text).join('')).toBe(text)
    expect(plan.units.length).toBeGreaterThan(1)
    for (const unit of plan.units)
      expect(unit.text.length).toBeLessThanOrEqual(SLICE_UNIT_CHARS)
  })

  it('starts with half-size units while the engine warms up', () => {
    const block = `${'x'.repeat(498)}\n\n`
    const plan = planSlices(block.repeat(60))
    if (plan.kind !== 'sliced') throw new Error('expected a sliced plan')
    const sizes = plan.units.map((unit) => unit.text.length)
    expect(sizes.slice(0, 5)).toEqual(Array(5).fill(SLICE_UNIT_CHARS / 2))
    expect(Math.max(...sizes)).toBe(SLICE_UNIT_CHARS)
  })

  it('splits a large top-level table into row groups that rebuild its text', () => {
    const rows = Array.from(
      { length: 120 },
      (_, i) => `| r${i} | ${'v'.repeat(60)} |\n`,
    )
    const table = `| a | b |\n| - | :-: |\n${rows.join('')}\n`
    const plan = planSlices(`p\n\n${table}q\n`)
    if (plan.kind !== 'sliced') throw new Error('expected a sliced plan')
    const unit = plan.units.find((u) => u.kind === 'table') as TableUnit
    expect(unit.head).toBe('| a | b |\n| - | :-: |\n')
    expect(unit.head + unit.rows.join('') + unit.tail).toBe(unit.text)
    expect(unit.tail).toBe('\n')
    expect(unit.rows.length).toBeGreaterThan(1)
    for (const group of unit.rows)
      expect(group.split('\n').filter(Boolean).length).toBeLessThanOrEqual(50)
  })

  it('does not split a table whose body has a line that is not a row', () => {
    const rows = Array.from(
      { length: 120 },
      (_, i) => `| r${i} | ${'v'.repeat(60)} |\n`,
    )
    const table = `| a | b |\n| - | - |\n${rows.join('')}lazy row\n`
    const plan = planSlices(table)
    if (plan.kind !== 'sliced') throw new Error('expected a sliced plan')
    expect(plan.units.every((unit) => unit.kind === 'blocks')).toBe(true)
  })

  it('does not split a table inside a list or a quote', () => {
    const rows = Array.from(
      { length: 120 },
      (_, i) => `> | r${i} | ${'v'.repeat(60)} |\n`,
    )
    const plan = planSlices(`> | a | b |\n> | - | - |\n${rows.join('')}`)
    if (plan.kind !== 'sliced') throw new Error('expected a sliced plan')
    expect(plan.units.every((unit) => unit.kind === 'blocks')).toBe(true)
  })

  // A fence, math or HTML block of a list item ends with the item, and its closer is not an opener.
  it.each([
    ['fence on the marker line', '1. ```bash\n   npm i\n   ```\n'],
    ['math on the marker line', '- $$\n  a\n  $$\n'],
    ['fence under the marker', '- a\n\n  ```\n  x\n  ```\n'],
    ['unclosed fence in an item', '- a\n\n  ```\n  x\n'],
    ['nested items', '- a\n  - ```\n    x\n    ```\n'],
  ])('keeps a later code block whole after a list with a %s', (_, list) => {
    const code = '```\na\n\nb\n\nc\n```\n'
    for (const eol of ['\n', '\r\n']) {
      const units = unitTexts(
        `${list}\nplain\n\n${code}\nend\n`.replaceAll('\n', eol),
      )
      expect(units).toContain(`${code}\n`.replaceAll('\n', eol))
    }
  })

  it('renders whole when a list item may or may not hold an indented fence', () => {
    expect(planSlices('- a\nlazy\n  ```\nx\n\ny\n  ```\n')).toEqual({
      kind: 'whole',
      reason: 'ambiguous',
    })
  })

  it('keeps front matter whole when its markers end with spaces', () => {
    const matter = '--- \na: 1\n\nb: 2\n---\t\n'
    expect(unitTexts(`${matter}\n# A\n`)[0]).toContain(matter)
  })

  it('cuts every unit at a block boundary with the smallest sizes', () => {
    expect(unitTexts('# A\n\npara\n\n- l\n')).toEqual([
      '# A\n\n',
      'para\n\n',
      '- l\n',
    ])
  })
})

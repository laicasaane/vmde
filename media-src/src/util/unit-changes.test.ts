// @vitest-environment jsdom
import { describe, expect, it, vi } from 'vitest'
import {
  onUnitFeed,
  provideUnitFeed,
  spreadWholeUnitChanges,
  type UnitFeed,
  type UnitsChange,
  unitFeedOf,
} from './unit-changes'

// Task 733 / 005-B: the per-window feed registry. Stub feeds stand in for the model session.
function stubFeed(): UnitFeed & {
  emit(change: UnitsChange): void
  live: number
} {
  const listeners = new Set<(change: UnitsChange) => void>()
  const feed = {
    root: document.createElement('div'),
    live: 0,
    isLive: () => true,
    liveUnitOf: () => undefined,
    liveUnits: () => [],
    onUnitsChanged(listener: (change: UnitsChange) => void) {
      listeners.add(listener)
      feed.live += 1
      return () => {
        listeners.delete(listener)
        feed.live -= 1
      }
    },
    confirmNow: () => true,
    confirmedLines: () => [],
    emit(change: UnitsChange) {
      for (const listener of Array.from(listeners)) listener(change)
    },
  }
  return feed
}

const change: UnitsChange = {
  cause: 'mutation',
  whole: false,
  changed: [],
  structural: [],
}

describe('unit feed registry', () => {
  it('provides, replaces and clears the feed of a window', () => {
    const win = document.createElement('iframe')
    document.body.append(win)
    const w = win.contentWindow as Window
    expect(unitFeedOf(w)).toBeUndefined()
    const first = stubFeed()
    provideUnitFeed(w, first)
    expect(unitFeedOf(w)).toBe(first)
    const second = stubFeed()
    provideUnitFeed(w, second)
    expect(unitFeedOf(w)).toBe(second)
    provideUnitFeed(w, undefined)
    expect(unitFeedOf(w)).toBeUndefined()
    win.remove()
  })

  it('keeps a listener across a replacement and passes the emitting feed', () => {
    const w = document.createElement('iframe')
    document.body.append(w)
    const win = w.contentWindow as Window
    const listener = vi.fn()
    const first = stubFeed()
    provideUnitFeed(win, first)
    const off = onUnitFeed(win, listener)
    first.emit(change)
    expect(listener).toHaveBeenLastCalledWith(change, first)
    const second = stubFeed()
    provideUnitFeed(win, second)
    // The replaced feed is unsubscribed; the new one is subscribed.
    expect(first.live).toBe(0)
    first.emit(change)
    expect(listener).toHaveBeenCalledTimes(1)
    second.emit(change)
    expect(listener).toHaveBeenLastCalledWith(change, second)
    expect(listener).toHaveBeenCalledTimes(2)
    off()
    second.emit(change)
    expect(listener).toHaveBeenCalledTimes(2)
    w.remove()
  })

  it('stops when the feed is cleared and resumes with the next feed; a listener added before any feed works', () => {
    const w = document.createElement('iframe')
    document.body.append(w)
    const win = w.contentWindow as Window
    const listener = vi.fn()
    onUnitFeed(win, listener)
    const first = stubFeed()
    provideUnitFeed(win, first)
    first.emit(change)
    expect(listener).toHaveBeenCalledTimes(1)
    provideUnitFeed(win, undefined)
    expect(first.live).toBe(0)
    first.emit(change)
    expect(listener).toHaveBeenCalledTimes(1)
    const next = stubFeed()
    provideUnitFeed(win, next)
    next.emit(change)
    expect(listener).toHaveBeenCalledTimes(2)
    w.remove()
  })

  it('keeps windows apart', () => {
    const a = document.createElement('iframe')
    const b = document.createElement('iframe')
    document.body.append(a, b)
    const feed = stubFeed()
    provideUnitFeed(a.contentWindow as Window, feed)
    expect(unitFeedOf(b.contentWindow as Window)).toBeUndefined()
    a.remove()
    b.remove()
  })
})

// Task 735: the whole change of a model build reaches its listeners one task at a time.
describe('spreadWholeUnitChanges', () => {
  const build: UnitsChange = { ...change, cause: 'build', whole: true }
  const setup = () => {
    const win = document.createElement('iframe')
    document.body.append(win)
    const w = win.contentWindow as Window
    const feed = stubFeed()
    provideUnitFeed(w, feed)
    const seen: string[] = []
    onUnitFeed(w, (c) => seen.push(`a:${c.cause}`))
    onUnitFeed(w, (c) => seen.push(`b:${c.cause}`))
    return { w, feed, seen }
  }

  it('delivers to one listener per checkpoint, then stops waiting', async () => {
    const { w, feed, seen } = setup()
    const atCheckpoint: number[] = []
    const deliver = spreadWholeUnitChanges(w, async () => {
      atCheckpoint.push(seen.length)
      return true
    })
    feed.emit(build)
    expect(seen).toEqual([])
    await expect(deliver()).resolves.toBe(true)
    expect(seen).toEqual(['a:build', 'b:build'])
    expect(atCheckpoint).toEqual([1, 2])
    feed.emit(build)
    expect(seen).toHaveLength(4)
  })

  it('never lets a later change overtake a waiting one', () => {
    const { w, feed, seen } = setup()
    spreadWholeUnitChanges(w, async () => true)
    feed.emit(build)
    feed.emit(change)
    expect(seen).toEqual(['a:build', 'b:build', 'a:mutation', 'b:mutation'])
  })

  it('delivers the rest at once and stops waiting when the open was superseded', async () => {
    const { w, feed, seen } = setup()
    const deliver = spreadWholeUnitChanges(w, async () => false)
    feed.emit(build)
    await expect(deliver()).resolves.toBe(false)
    expect(seen).toEqual(['a:build', 'b:build'])
    feed.emit(build)
    expect(seen).toHaveLength(4)
  })

  it('drops the change of a replaced feed and leaves the wait of a newer open alone', async () => {
    const { w, feed, seen } = setup()
    const older = spreadWholeUnitChanges(w, async () => true)
    feed.emit(build)
    const next = stubFeed()
    provideUnitFeed(w, next)
    const newer = spreadWholeUnitChanges(w, async () => true)
    next.emit(build)
    await older()
    expect(seen).toEqual([])
    await newer()
    expect(seen).toEqual(['a:build', 'b:build'])
  })
})

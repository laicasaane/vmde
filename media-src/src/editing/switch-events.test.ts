// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

const h = vi.hoisted(() => ({ reportError: vi.fn() }))
vi.mock('../util/webview-log', () => ({ reportError: h.reportError }))

import {
  beginSwitch,
  emitSwitchCommitted,
  installSwitchCommitHook,
  onSwitchCommitted,
  onSwitchSettled,
  switchPending,
} from './switch-events'

// Task 735: the commit event of an edit-mode switch.
describe('switch events', () => {
  const offs: Array<() => void> = []
  beforeEach(() => vi.useFakeTimers())
  afterEach(() => {
    for (const off of offs.splice(0)) off()
    vi.useRealTimers()
    vi.clearAllMocks()
  })

  it('runs commit listeners at once and settled listeners in the next task, by order', () => {
    const calls: string[] = []
    offs.push(onSwitchSettled(() => calls.push('report'), 1))
    offs.push(onSwitchSettled(() => calls.push('notice'), 0))
    offs.push(onSwitchCommitted((c) => calls.push(`commit:${c.mode}`)))
    emitSwitchCommitted({ mode: 'wysiwyg', user: true })
    expect(calls).toEqual(['commit:wysiwyg'])
    vi.advanceTimersByTime(0)
    expect(calls).toEqual(['commit:wysiwyg', 'notice', 'report'])
  })

  it('a throwing listener is reported and the others still run', () => {
    const later = vi.fn()
    offs.push(
      onSwitchSettled(() => {
        throw new Error('boom')
      }),
    )
    offs.push(onSwitchSettled(later))
    emitSwitchCommitted({ mode: 'ir', user: false })
    vi.advanceTimersByTime(0)
    expect(later).toHaveBeenCalledWith({ mode: 'ir', user: false })
    expect(h.reportError).toHaveBeenCalledOnce()
  })

  it('an unsubscribed listener hears nothing', () => {
    const listener = vi.fn()
    onSwitchSettled(listener)()
    onSwitchCommitted(listener)()
    emitSwitchCommitted({ mode: 'ir', user: true })
    vi.advanceTimersByTime(0)
    expect(listener).not.toHaveBeenCalled()
  })

  it('the patched setEditMode tail reports the applied mode through the installed hook', () => {
    const listener = vi.fn()
    offs.push(onSwitchCommitted(listener))
    const uninstall = installSwitchCommitHook(window)
    const slot = window as Window & {
      __vmdeSwitchCommitted?: (vditor: unknown, user: boolean) => void
    }
    slot.__vmdeSwitchCommitted?.({ currentMode: 'sv' }, true)
    expect(listener).toHaveBeenCalledWith({ mode: 'sv', user: true })
    uninstall()
    expect(slot.__vmdeSwitchCommitted).toBeUndefined()
  })

  it('switchPending holds from begin to the first end', () => {
    expect(switchPending()).toBe(false)
    const end = beginSwitch()
    expect(switchPending()).toBe(true)
    end()
    end()
    expect(switchPending()).toBe(false)
  })
})

import { describe, expect, it, vi } from 'vitest'
import { framePace } from './frame-pace'

describe('framePace', () => {
  it('waits first, then shares a task until the time is spent', async () => {
    let clock = 0
    const deps = {
      nextFrame: vi.fn(async () => undefined),
      yieldTask: vi.fn(async () => undefined),
      now: () => clock,
    }
    let current = true
    const pace = framePace(() => current, deps)
    expect(await pace()).toBe(true)
    expect(deps.nextFrame).toHaveBeenCalledTimes(1)
    clock = 5
    await pace()
    expect(deps.nextFrame).toHaveBeenCalledTimes(1)
    clock = 100
    current = false
    expect(await pace()).toBe(false)
    expect(deps.nextFrame).toHaveBeenCalledTimes(2)
    expect(deps.yieldTask).toHaveBeenCalledTimes(2)
  })
})

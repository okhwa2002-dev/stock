import { describe, expect, it } from 'vitest'
import { mapWithConcurrency } from './concurrency'

describe('mapWithConcurrency', () => {
  it('입력 순서대로 결과를 돌려준다', async () => {
    const results = await mapWithConcurrency([3, 1, 2], 2, async (n) => {
      await new Promise((resolve) => setTimeout(resolve, n * 5))
      return n * 10
    })
    expect(results).toEqual([30, 10, 20])
  })

  it('동시 실행 개수가 limit을 넘지 않는다', async () => {
    let running = 0
    let peak = 0
    await mapWithConcurrency([1, 2, 3, 4, 5, 6], 2, async () => {
      running += 1
      peak = Math.max(peak, running)
      await new Promise((resolve) => setTimeout(resolve, 5))
      running -= 1
      return null
    })
    expect(peak).toBe(2)
  })

  it('빈 배열이면 빈 결과를 돌려준다', async () => {
    expect(await mapWithConcurrency([], 4, async () => 1)).toEqual([])
  })

  it('items가 limit보다 적으면 그만큼만 실행한다', async () => {
    let calls = 0
    await mapWithConcurrency([1], 8, async () => {
      calls += 1
      return null
    })
    expect(calls).toBe(1)
  })
})

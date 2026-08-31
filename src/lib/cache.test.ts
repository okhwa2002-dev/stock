import { describe, expect, it } from 'vitest'
import { createTtlCache } from './cache'

function fixedClock(start: number) {
  let current = start
  return {
    now: () => current,
    advance: (ms: number) => {
      current += ms
    },
  }
}

describe('createTtlCache', () => {
  it('저장한 값을 TTL 안에서 돌려준다', () => {
    const clock = fixedClock(1000)
    const cache = createTtlCache<string>(clock.now)
    cache.set('a', 'hello', 5000)
    clock.advance(4999)
    expect(cache.get('a')).toBe('hello')
  })

  it('TTL이 지나면 get은 undefined를 돌려준다', () => {
    const clock = fixedClock(1000)
    const cache = createTtlCache<string>(clock.now)
    cache.set('a', 'hello', 5000)
    clock.advance(5001)
    expect(cache.get('a')).toBeUndefined()
  })

  it('TTL이 지나도 getStale은 값을 돌려준다', () => {
    const clock = fixedClock(1000)
    const cache = createTtlCache<string>(clock.now)
    cache.set('a', 'hello', 5000)
    clock.advance(100_000)
    expect(cache.getStale('a')).toBe('hello')
  })

  it('저장한 적 없는 키는 getStale도 undefined를 돌려준다', () => {
    const cache = createTtlCache<string>()
    expect(cache.getStale('missing')).toBeUndefined()
  })

  it('같은 키를 다시 저장하면 값과 만료 시각이 갱신된다', () => {
    const clock = fixedClock(1000)
    const cache = createTtlCache<string>(clock.now)
    cache.set('a', 'first', 5000)
    clock.advance(4000)
    cache.set('a', 'second', 5000)
    clock.advance(4000)
    expect(cache.get('a')).toBe('second')
  })
})

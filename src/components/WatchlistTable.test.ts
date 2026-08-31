import { describe, expect, it } from 'vitest'
import type { WatchlistEntry } from '../db/watchlist'
import { moveEntry } from './WatchlistTable'

function entry(id: number, symbol: string): WatchlistEntry {
  return {
    id,
    symbol,
    market: 'US',
    sortOrder: id,
    createdAt: '2026-08-31T00:00:00.000Z',
    name: symbol,
  }
}

const entries = [entry(1, 'AAPL'), entry(2, 'MSFT'), entry(3, 'NVDA')]

function ids(list: WatchlistEntry[]): number[] {
  return list.map((item) => item.id)
}

describe('moveEntry', () => {
  it('아래로 옮기면 대상 자리에 끼워 넣는다', () => {
    expect(ids(moveEntry(entries, 1, 3))).toEqual([2, 3, 1])
  })

  it('위로 옮기면 대상 앞으로 온다', () => {
    expect(ids(moveEntry(entries, 3, 1))).toEqual([3, 1, 2])
  })

  it('같은 자리에 놓으면 원본 배열을 그대로 돌려준다', () => {
    // 호출부는 참조 동일성으로 재정렬 요청 여부를 판단한다.
    expect(moveEntry(entries, 2, 2)).toBe(entries)
  })

  it('모르는 id면 원본 배열을 그대로 돌려준다', () => {
    expect(moveEntry(entries, 99, 1)).toBe(entries)
    expect(moveEntry(entries, 1, 99)).toBe(entries)
  })

  it('원본 배열을 변형하지 않는다', () => {
    moveEntry(entries, 1, 3)
    expect(ids(entries)).toEqual([1, 2, 3])
  })
})

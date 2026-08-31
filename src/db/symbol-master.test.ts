import { beforeEach, describe, expect, it } from 'vitest'
import { createDb, type Db } from './client'
import { lookupName, searchSymbols, upsertSymbols } from './symbol-master'

let db: Db

const SEED = [
  { symbol: '005930', market: 'KR' as const, name: '삼성전자', nameEn: 'Samsung Electronics' },
  { symbol: '005935', market: 'KR' as const, name: '삼성전자우', nameEn: 'Samsung Electronics Pref' },
  { symbol: '000660', market: 'KR' as const, name: 'SK하이닉스', nameEn: 'SK hynix' },
  { symbol: 'AAPL', market: 'US' as const, name: 'Apple Inc', nameEn: null },
  { symbol: 'AA', market: 'US' as const, name: 'Alcoa Corp', nameEn: null },
]

beforeEach(() => {
  db = createDb(':memory:')
  upsertSymbols(db, SEED)
})

describe('upsertSymbols', () => {
  it('같은 (symbol, market)을 다시 넣으면 이름을 갱신한다', () => {
    upsertSymbols(db, [{ symbol: 'AAPL', market: 'US', name: 'Apple Incorporated', nameEn: null }])

    expect(lookupName(db, 'AAPL', 'US')).toBe('Apple Incorporated')
  })

  it('빈 배열이면 아무 일도 하지 않는다', () => {
    upsertSymbols(db, [])

    expect(lookupName(db, 'AAPL', 'US')).toBe('Apple Inc')
  })
})

describe('lookupName', () => {
  it('등록된 종목의 이름을 돌려준다', () => {
    expect(lookupName(db, '005930', 'KR')).toBe('삼성전자')
  })

  it('없으면 undefined를 돌려준다', () => {
    expect(lookupName(db, 'NOPE', 'US')).toBeUndefined()
  })

  it('시장이 다르면 찾지 못한다', () => {
    expect(lookupName(db, '005930', 'US')).toBeUndefined()
  })
})

describe('searchSymbols', () => {
  it('한글 이름 부분 일치로 찾는다', () => {
    const results = searchSymbols(db, '삼성')

    expect(results.map((r) => r.symbol).sort()).toEqual(['005930', '005935'])
  })

  it('영문 이름 부분 일치로 찾는다', () => {
    const results = searchSymbols(db, 'hynix')

    expect(results[0]?.symbol).toBe('000660')
  })

  it('심볼 정확 일치를 가장 먼저 돌려준다', () => {
    const results = searchSymbols(db, 'AA')

    expect(results[0]?.symbol).toBe('AA')
    expect(results.map((r) => r.symbol)).toContain('AAPL')
  })

  it('소문자로 입력해도 심볼을 찾는다', () => {
    const results = searchSymbols(db, 'aapl')

    expect(results[0]?.symbol).toBe('AAPL')
  })

  it('빈 문자열이면 빈 배열을 돌려준다', () => {
    expect(searchSymbols(db, '   ')).toEqual([])
  })

  it('limit만큼만 돌려준다', () => {
    expect(searchSymbols(db, '삼성', 1)).toHaveLength(1)
  })

  it('일치하는 게 없으면 빈 배열이다', () => {
    expect(searchSymbols(db, 'zzzzz')).toEqual([])
  })
})

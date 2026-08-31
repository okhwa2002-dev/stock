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
  { symbol: 'ZZZ', market: 'US' as const, name: 'AAA Holdings', nameEn: null },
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

  it('정확 일치 → 접두사 일치 → 이름 일치 순으로 정렬한다', () => {
    // 'AAA Holdings'는 이름순으로는 가장 앞이지만 이름 일치(tier 2)라 맨 뒤여야 한다.
    const results = searchSymbols(db, 'AA')

    expect(results.map((r) => r.symbol)).toEqual(['AA', 'AAPL', 'ZZZ'])
  })

  it('저장된 값과 대소문자가 달라도 영문 이름으로 찾는다', () => {
    // 'SK hynix'로 저장돼 있고 대문자로 검색한다.
    const results = searchSymbols(db, 'HYNIX')

    expect(results.map((r) => r.symbol)).toContain('000660')
  })

  it('소문자로 검색해도 대문자로 시작하는 영문 이름을 찾는다', () => {
    // 'Samsung Electronics'로 저장돼 있고 소문자로 검색한다.
    const results = searchSymbols(db, 'samsung')

    expect(results.map((r) => r.symbol).sort()).toEqual(['005930', '005935'])
  })

  it('nameEn이 null인 종목도 name으로 찾을 수 있다', () => {
    const results = searchSymbols(db, 'Alcoa')

    expect(results.map((r) => r.symbol)).toEqual(['AA'])
  })
})

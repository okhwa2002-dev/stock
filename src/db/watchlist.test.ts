import { beforeEach, describe, expect, it } from 'vitest'
import { createDb, type Db } from './client'
import { symbolMaster } from './schema'
import { addToWatchlist, listWatchlist, removeFromWatchlist, reorderWatchlist } from './watchlist'

let db: Db

beforeEach(() => {
  db = createDb(':memory:')
})

describe('addToWatchlist', () => {
  it('종목을 추가하고 sortOrder를 0부터 매긴다', () => {
    const first = addToWatchlist(db, { symbol: 'AAPL', market: 'US' })
    const second = addToWatchlist(db, { symbol: '005930', market: 'KR' })

    expect(first.sortOrder).toBe(0)
    expect(second.sortOrder).toBe(1)
  })

  it('같은 종목을 다시 추가해도 중복 행을 만들지 않는다', () => {
    const first = addToWatchlist(db, { symbol: 'AAPL', market: 'US' })
    const again = addToWatchlist(db, { symbol: 'AAPL', market: 'US' })

    expect(again.id).toBe(first.id)
    expect(listWatchlist(db)).toHaveLength(1)
  })

  it('심볼이 같아도 시장이 다르면 별개 행이다', () => {
    addToWatchlist(db, { symbol: '005930', market: 'KR' })
    addToWatchlist(db, { symbol: '005930', market: 'US' })

    expect(listWatchlist(db)).toHaveLength(2)
  })

  it('createdAt을 ISO 문자열로 기록한다', () => {
    const entry = addToWatchlist(db, { symbol: 'AAPL', market: 'US' })
    expect(entry.createdAt).toMatch(/^\d{4}-\d{2}-\d{2}T/)
  })
})

describe('listWatchlist', () => {
  it('sortOrder 오름차순으로 돌려준다', () => {
    addToWatchlist(db, { symbol: 'AAPL', market: 'US' })
    addToWatchlist(db, { symbol: 'MSFT', market: 'US' })
    reorderWatchlist(db, [2, 1])

    expect(listWatchlist(db).map((e) => e.symbol)).toEqual(['MSFT', 'AAPL'])
  })

  it('symbol_master에 이름이 있으면 채워준다', () => {
    db.insert(symbolMaster).values({ symbol: '005930', market: 'KR', name: '삼성전자', nameEn: 'Samsung Electronics' }).run()
    addToWatchlist(db, { symbol: '005930', market: 'KR' })

    expect(listWatchlist(db)[0]?.name).toBe('삼성전자')
  })

  it('이름을 모르면 심볼을 이름으로 쓴다', () => {
    addToWatchlist(db, { symbol: 'AAPL', market: 'US' })

    expect(listWatchlist(db)[0]?.name).toBe('AAPL')
  })

  it('비어 있으면 빈 배열이다', () => {
    expect(listWatchlist(db)).toEqual([])
  })
})

describe('removeFromWatchlist', () => {
  it('존재하는 행을 지우고 true를 돌려준다', () => {
    const entry = addToWatchlist(db, { symbol: 'AAPL', market: 'US' })

    expect(removeFromWatchlist(db, entry.id)).toBe(true)
    expect(listWatchlist(db)).toHaveLength(0)
  })

  it('없는 id면 false를 돌려준다', () => {
    expect(removeFromWatchlist(db, 999)).toBe(false)
  })
})

describe('reorderWatchlist', () => {
  it('주어진 순서대로 sortOrder를 다시 매긴다', () => {
    const a = addToWatchlist(db, { symbol: 'AAPL', market: 'US' })
    const b = addToWatchlist(db, { symbol: 'MSFT', market: 'US' })
    const c = addToWatchlist(db, { symbol: 'NVDA', market: 'US' })

    reorderWatchlist(db, [c.id, a.id, b.id])

    expect(listWatchlist(db).map((e) => e.symbol)).toEqual(['NVDA', 'AAPL', 'MSFT'])
  })

  it('목록에 없는 id가 섞여 있어도 나머지 순서를 적용한다', () => {
    const a = addToWatchlist(db, { symbol: 'AAPL', market: 'US' })
    const b = addToWatchlist(db, { symbol: 'MSFT', market: 'US' })

    reorderWatchlist(db, [999, b.id, a.id])

    expect(listWatchlist(db).map((e) => e.symbol)).toEqual(['MSFT', 'AAPL'])
  })

  it('일부 id만 넘기면 나머지는 기존 상대 순서를 유지한 채 뒤로 붙는다', () => {
    addToWatchlist(db, { symbol: 'AAPL', market: 'US' })
    addToWatchlist(db, { symbol: 'MSFT', market: 'US' })
    const c = addToWatchlist(db, { symbol: 'NVDA', market: 'US' })

    reorderWatchlist(db, [c.id])

    expect(listWatchlist(db).map((e) => e.symbol)).toEqual(['NVDA', 'AAPL', 'MSFT'])
  })

  it('중복된 id는 한 번만 적용된다', () => {
    const a = addToWatchlist(db, { symbol: 'AAPL', market: 'US' })
    const b = addToWatchlist(db, { symbol: 'MSFT', market: 'US' })

    reorderWatchlist(db, [b.id, b.id, a.id])

    expect(listWatchlist(db).map((e) => e.symbol)).toEqual(['MSFT', 'AAPL'])
  })
})

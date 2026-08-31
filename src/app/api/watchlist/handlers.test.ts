import { beforeEach, describe, expect, it } from 'vitest'
import { createDb, type Db } from '../../../db/client'
import { upsertSymbols } from '../../../db/symbol-master'
import { addToWatchlist } from '../../../db/watchlist'
import {
  handleAddWatchlist,
  handleListWatchlist,
  handleRemoveWatchlist,
  handleReorderWatchlist,
  handleSearchSymbols,
} from './handlers'

let db: Db

beforeEach(() => {
  db = createDb(':memory:')
  upsertSymbols(db, [
    { symbol: '005930', market: 'KR', name: '삼성전자', nameEn: 'Samsung Electronics' },
    { symbol: 'AAPL', market: 'US', name: 'Apple Inc', nameEn: null },
  ])
})

function jsonRequest(url: string, method: string, body: unknown): Request {
  return new Request(url, {
    method,
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify(body),
  })
}

describe('handleListWatchlist', () => {
  it('빈 목록을 돌려준다', async () => {
    const response = handleListWatchlist(db)

    expect(response.status).toBe(200)
    expect(await response.json()).toEqual({ entries: [] })
  })

  it('등록된 종목을 이름과 함께 돌려준다', async () => {
    addToWatchlist(db, { symbol: '005930', market: 'KR' })

    const body = await handleListWatchlist(db).json()

    expect(body.entries[0]).toMatchObject({ symbol: '005930', market: 'KR', name: '삼성전자' })
  })
})

describe('handleAddWatchlist', () => {
  it('심볼로 시장을 판정해 추가한다', async () => {
    const response = await handleAddWatchlist(jsonRequest('http://localhost/api/watchlist', 'POST', { symbol: '005930' }), db)

    expect(response.status).toBe(201)
    expect(await response.json()).toMatchObject({ entry: { symbol: '005930', market: 'KR' } })
  })

  it('소문자 심볼을 정규화한다', async () => {
    const response = await handleAddWatchlist(jsonRequest('http://localhost/api/watchlist', 'POST', { symbol: 'aapl' }), db)

    expect(await response.json()).toMatchObject({ entry: { symbol: 'AAPL', market: 'US' } })
  })

  it('symbol이 없으면 400이다', async () => {
    const response = await handleAddWatchlist(jsonRequest('http://localhost/api/watchlist', 'POST', {}), db)

    expect(response.status).toBe(400)
  })

  it('허용되지 않는 심볼 형식이면 400이다', async () => {
    const response = await handleAddWatchlist(jsonRequest('http://localhost/api/watchlist', 'POST', { symbol: 'a b c' }), db)

    expect(response.status).toBe(400)
  })

  it('JSON이 아니면 400이다', async () => {
    const request = new Request('http://localhost/api/watchlist', { method: 'POST', body: 'not json' })
    const response = await handleAddWatchlist(request, db)

    expect(response.status).toBe(400)
  })

  it('이미 있는 종목이면 200으로 기존 항목을 돌려준다', async () => {
    await handleAddWatchlist(jsonRequest('http://localhost/api/watchlist', 'POST', { symbol: 'AAPL' }), db)
    const response = await handleAddWatchlist(jsonRequest('http://localhost/api/watchlist', 'POST', { symbol: 'AAPL' }), db)

    expect(response.status).toBe(200)
  })
})

describe('handleRemoveWatchlist', () => {
  it('존재하는 항목을 지우면 204다', () => {
    const entry = addToWatchlist(db, { symbol: 'AAPL', market: 'US' })

    expect(handleRemoveWatchlist(String(entry.id), db).status).toBe(204)
  })

  it('없는 id면 404다', () => {
    expect(handleRemoveWatchlist('999', db).status).toBe(404)
  })

  it('숫자가 아닌 id면 400이다', () => {
    expect(handleRemoveWatchlist('abc', db).status).toBe(400)
  })
})

describe('handleReorderWatchlist', () => {
  it('순서를 바꾸고 204를 돌려준다', async () => {
    const a = addToWatchlist(db, { symbol: 'AAPL', market: 'US' })
    const b = addToWatchlist(db, { symbol: '005930', market: 'KR' })

    const response = await handleReorderWatchlist(
      jsonRequest('http://localhost/api/watchlist/reorder', 'PATCH', { ids: [b.id, a.id] }),
      db,
    )

    expect(response.status).toBe(204)
    const body = await handleListWatchlist(db).json()
    expect(body.entries.map((e: { symbol: string }) => e.symbol)).toEqual(['005930', 'AAPL'])
  })

  it('ids가 숫자 배열이 아니면 400이다', async () => {
    const response = await handleReorderWatchlist(
      jsonRequest('http://localhost/api/watchlist/reorder', 'PATCH', { ids: ['a'] }),
      db,
    )

    expect(response.status).toBe(400)
  })
})

describe('handleSearchSymbols', () => {
  it('q로 종목을 검색한다', async () => {
    const response = handleSearchSymbols(new Request('http://localhost/api/symbols/search?q=삼성'), db)

    expect(response.status).toBe(200)
    expect((await response.json()).results[0]).toMatchObject({ symbol: '005930', name: '삼성전자' })
  })

  it('q가 없으면 빈 결과다', async () => {
    const response = handleSearchSymbols(new Request('http://localhost/api/symbols/search'), db)

    expect(await response.json()).toEqual({ results: [] })
  })
})

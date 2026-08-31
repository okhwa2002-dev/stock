import { describe, expect, it } from 'vitest'
import type { Quote, QuoteResult } from '../../../lib/types'
import type { QuoteService } from '../../../services/quote-service'
import { handleQuotesRequest, parseSymbolsParam } from './handler'

function quote(symbol: string): Quote {
  return {
    symbol,
    market: 'US',
    name: symbol,
    price: 1,
    change: 0,
    changePercent: 0,
    currency: 'USD',
    asOf: '2026-08-31T00:00:00.000Z',
    freshness: 'realtime',
    stale: false,
  }
}

function serviceReturning(results: QuoteResult[]): QuoteService {
  return { getQuotes: async () => results }
}

describe('parseSymbolsParam', () => {
  it('쉼표로 나누고 시장을 판정한다', () => {
    const parsed = parseSymbolsParam('AAPL,005930')

    expect(parsed).toEqual({
      ok: true,
      requests: [
        { symbol: 'AAPL', market: 'US' },
        { symbol: '005930', market: 'KR' },
      ],
    })
  })

  it('소문자와 공백을 정규화한다', () => {
    const parsed = parseSymbolsParam(' aapl , msft ')

    expect(parsed.ok && parsed.requests.map((r) => r.symbol)).toEqual(['AAPL', 'MSFT'])
  })

  it('중복 심볼을 제거한다', () => {
    const parsed = parseSymbolsParam('AAPL,AAPL')

    expect(parsed.ok && parsed.requests).toHaveLength(1)
  })

  it('빈 항목은 건너뛴다', () => {
    const parsed = parseSymbolsParam('AAPL,,MSFT')

    expect(parsed.ok && parsed.requests).toHaveLength(2)
  })

  it('파라미터가 없으면 오류다', () => {
    expect(parseSymbolsParam(null)).toEqual({ ok: false, error: 'symbols 파라미터가 필요합니다.' })
  })

  it('허용되지 않는 문자가 있으면 오류다', () => {
    const parsed = parseSymbolsParam('AAPL,<script>')

    expect(parsed.ok).toBe(false)
  })

  it('심볼이 50개를 넘으면 오류다', () => {
    const many = Array.from({ length: 51 }, (_, i) => `SYM${i}`).join(',')

    expect(parseSymbolsParam(many).ok).toBe(false)
  })
})

describe('handleQuotesRequest', () => {
  it('정상 요청에 200과 results를 돌려준다', async () => {
    const service = serviceReturning([{ ok: true, quote: quote('AAPL') }])
    const response = await handleQuotesRequest(new Request('http://localhost/api/quotes?symbols=AAPL'), service)

    expect(response.status).toBe(200)
    expect(await response.json()).toEqual({ results: [{ ok: true, quote: quote('AAPL') }] })
  })

  it('잘못된 파라미터에 400을 돌려준다', async () => {
    const service = serviceReturning([])
    const response = await handleQuotesRequest(new Request('http://localhost/api/quotes'), service)

    expect(response.status).toBe(400)
    expect((await response.json()).error).toBe('symbols 파라미터가 필요합니다.')
  })

  it('빈 symbols는 200과 빈 결과다', async () => {
    const service = serviceReturning([])
    const response = await handleQuotesRequest(new Request('http://localhost/api/quotes?symbols='), service)

    expect(response.status).toBe(200)
    expect(await response.json()).toEqual({ results: [] })
  })

  it('캐시하지 않도록 헤더를 붙인다', async () => {
    const service = serviceReturning([{ ok: true, quote: quote('AAPL') }])
    const response = await handleQuotesRequest(new Request('http://localhost/api/quotes?symbols=AAPL'), service)

    expect(response.headers.get('Cache-Control')).toBe('no-store')
  })

  it('rate-limited 결과가 있으면 폴링 간격을 늘리라고 알린다', async () => {
    const service = serviceReturning([{ ok: false, symbol: 'AAPL', market: 'US', reason: 'rate-limited' }])
    const response = await handleQuotesRequest(new Request('http://localhost/api/quotes?symbols=AAPL'), service)

    expect(response.headers.get('X-Poll-Interval-Ms')).toBe('60000')
  })

  it('rate-limited가 없으면 폴링 헤더를 붙이지 않는다', async () => {
    const service = serviceReturning([{ ok: true, quote: quote('AAPL') }])
    const response = await handleQuotesRequest(new Request('http://localhost/api/quotes?symbols=AAPL'), service)

    expect(response.headers.get('X-Poll-Interval-Ms')).toBeNull()
  })

  it('400 응답에도 캐시하지 않도록 헤더를 붙인다', async () => {
    const service = serviceReturning([])
    const response = await handleQuotesRequest(new Request('http://localhost/api/quotes'), service)

    expect(response.status).toBe(400)
    expect(response.headers.get('Cache-Control')).toBe('no-store')
  })

  it('realtime 시세가 오래됐으면(stale) 폴링 간격을 늘리라고 알린다', async () => {
    const service = serviceReturning([{ ok: true, quote: { ...quote('AAPL'), stale: true } }])
    const response = await handleQuotesRequest(new Request('http://localhost/api/quotes?symbols=AAPL'), service)

    expect(response.headers.get('X-Poll-Interval-Ms')).toBe('60000')
  })

  it('전일 종가가 오래됐다고 해서 폴링을 늦추지는 않는다', async () => {
    // 국내 API 장애 동안 국내 심볼은 매 폴링마다 stale이 된다.
    // 그것 때문에 정상 동작하는 미국 realtime 폴링까지 느려지면 안 된다.
    const stalePreviousClose: QuoteResult = {
      ok: true,
      quote: {
        ...quote('005930'),
        market: 'KR',
        currency: 'KRW',
        freshness: 'previous-close',
        stale: true,
      },
    }
    const service = serviceReturning([stalePreviousClose, { ok: true, quote: quote('AAPL') }])
    const response = await handleQuotesRequest(
      new Request('http://localhost/api/quotes?symbols=005930,AAPL'),
      service,
    )

    expect(response.headers.get('X-Poll-Interval-Ms')).toBeNull()
  })

  it('국내 전일 종가가 rate-limited면 그때는 폴링을 늦춘다', async () => {
    const service = serviceReturning([{ ok: false, symbol: '005930', market: 'KR', reason: 'rate-limited' }])
    const response = await handleQuotesRequest(
      new Request('http://localhost/api/quotes?symbols=005930'),
      service,
    )

    expect(response.headers.get('X-Poll-Interval-Ms')).toBe('60000')
  })

  it('최신 값만 있으면 폴링 헤더를 붙이지 않는다', async () => {
    const service = serviceReturning([{ ok: true, quote: { ...quote('AAPL'), stale: false } }])
    const response = await handleQuotesRequest(new Request('http://localhost/api/quotes?symbols=AAPL'), service)

    expect(response.headers.get('X-Poll-Interval-Ms')).toBeNull()
  })
})

import { describe, expect, it } from 'vitest'
import aapl from './__fixtures__/quote-aapl.json' with { type: 'json' }
import unknownSymbol from './__fixtures__/quote-unknown.json' with { type: 'json' }
import { normalizeFinnhubQuote, type FinnhubQuoteResponse } from './normalize'

describe('normalizeFinnhubQuote', () => {
  it('정상 응답을 ProviderQuote로 변환한다', () => {
    const result = normalizeFinnhubQuote('AAPL', aapl)
    expect(result).toEqual({
      ok: true,
      quote: {
        symbol: 'AAPL',
        market: 'US',
        price: 261.74,
        change: -0.13,
        changePercent: -0.0497,
        currency: 'USD',
        asOf: '2020-02-25T14:30:00.000Z',
        freshness: 'realtime',
      },
    })
  })

  it('t가 0인 응답은 알 수 없는 심볼로 처리한다', () => {
    const result = normalizeFinnhubQuote('NOPE', unknownSymbol)
    expect(result).toEqual({
      ok: false,
      symbol: 'NOPE',
      market: 'US',
      reason: 'not-found',
    })
  })

  it('c가 숫자로 읽히지 않으면 upstream-error다', () => {
    const raw = { c: '1,261.74', d: -0.13, dp: -0.0497, h: 1, l: 1, o: 1, pc: 1, t: 1582641000 }
    const result = normalizeFinnhubQuote('AAPL', raw as unknown as FinnhubQuoteResponse)
    expect(result).toEqual({ ok: false, symbol: 'AAPL', market: 'US', reason: 'upstream-error' })
  })

  it('t가 없으면 Invalid Date 대신 upstream-error다', () => {
    const raw = { c: 261.74, d: null, dp: null, h: 1, l: 1, o: 1, pc: 1 }
    const result = normalizeFinnhubQuote('AAPL', raw as unknown as FinnhubQuoteResponse)
    expect(result).toEqual({ ok: false, symbol: 'AAPL', market: 'US', reason: 'upstream-error' })
  })

  it('d와 dp가 null이면 0으로 채운다', () => {
    const result = normalizeFinnhubQuote('NEW', { c: 10, d: null, dp: null, h: 10, l: 10, o: 10, pc: 10, t: 1582641000 })
    expect(result.ok).toBe(true)
    if (!result.ok) return
    expect(result.quote.change).toBe(0)
    expect(result.quote.changePercent).toBe(0)
  })
})

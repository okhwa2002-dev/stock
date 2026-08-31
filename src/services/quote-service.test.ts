import { describe, expect, it } from 'vitest'
import { createTtlCache } from '../lib/cache'
import type { Market, Quote } from '../lib/types'
import type { ProviderResult, QuoteProvider } from '../providers/types'
import { createQuoteService, type QuoteServiceOptions } from './quote-service'

const TTL = { US: 15_000, KR: 21_600_000 }

function fakeProvider(market: Market, handler: (symbols: string[]) => ProviderResult[]): QuoteProvider & { calls: string[][] } {
  const calls: string[][] = []
  return {
    market,
    calls,
    getQuotes: async (symbols) => {
      calls.push([...symbols])
      return handler(symbols)
    },
  }
}

function okResult(symbol: string, market: Market, price: number, name?: string): ProviderResult {
  return {
    ok: true,
    quote: {
      symbol,
      market,
      name,
      price,
      change: 1,
      changePercent: 1,
      currency: market === 'US' ? 'USD' : 'KRW',
      asOf: '2026-08-31T00:00:00.000Z',
      freshness: market === 'US' ? 'realtime' : 'previous-close',
    },
  }
}

function buildService(overrides: Partial<QuoteServiceOptions> = {}) {
  const us = fakeProvider('US', (symbols) => symbols.map((s) => okResult(s, 'US', 100)))
  const kr = fakeProvider('KR', (symbols) => symbols.map((s) => okResult(s, 'KR', 70000, '삼성전자')))
  const cache = createTtlCache<Quote>()
  const service = createQuoteService({
    providers: { US: us, KR: kr },
    cache,
    ttlMs: TTL,
    ...overrides,
  })
  return { service, us, kr, cache }
}

describe('createQuoteService', () => {
  it('심볼을 시장별로 나눠 해당 Provider에만 보낸다', async () => {
    const { service, us, kr } = buildService()

    await service.getQuotes([
      { symbol: 'AAPL', market: 'US' },
      { symbol: '005930', market: 'KR' },
      { symbol: 'MSFT', market: 'US' },
    ])

    expect(us.calls).toEqual([['AAPL', 'MSFT']])
    expect(kr.calls).toEqual([['005930']])
  })

  it('요청 순서대로 결과를 돌려준다', async () => {
    const { service } = buildService()

    const results = await service.getQuotes([
      { symbol: '005930', market: 'KR' },
      { symbol: 'AAPL', market: 'US' },
    ])

    expect(results[0]?.ok && results[0].quote.symbol).toBe('005930')
    expect(results[1]?.ok && results[1].quote.symbol).toBe('AAPL')
    // 갓 받아온 시세는 stale이 아니어야 한다. stale이면 모든 행에 갱신 실패가 뜨고
    // 클라이언트 폴링이 영구히 60초로 늦춰진다.
    expect(results[0]?.ok && results[0].quote.stale).toBe(false)
  })

  it('두 번째 호출은 캐시에서 답하고 Provider를 다시 부르지 않는다', async () => {
    const { service, us } = buildService()

    await service.getQuotes([{ symbol: 'AAPL', market: 'US' }])
    const results = await service.getQuotes([{ symbol: 'AAPL', market: 'US' }])

    expect(us.calls).toHaveLength(1)
    // TTL 안의 캐시 히트도 stale이 아니다.
    expect(results[0]?.ok && results[0].quote.stale).toBe(false)
  })

  it('한쪽 시장 Provider가 예외를 던져도 다른 시장 결과는 살아남는다', async () => {
    const us: QuoteProvider = {
      market: 'US',
      getQuotes: async () => {
        throw new Error('boom')
      },
    }
    const kr = fakeProvider('KR', (symbols) => symbols.map((s) => okResult(s, 'KR', 70000, '삼성전자')))
    const { service } = buildService({ providers: { US: us, KR: kr } })

    const results = await service.getQuotes([
      { symbol: 'AAPL', market: 'US' },
      { symbol: '005930', market: 'KR' },
    ])

    expect(results[0]).toEqual({ ok: false, symbol: 'AAPL', market: 'US', reason: 'upstream-error' })
    expect(results[1]?.ok && results[1].quote.price).toBe(70000)
    expect(results[1]?.ok && results[1].quote.stale).toBe(false)
  })

  it('중복 심볼은 Provider에 한 번만 보내고 결과는 요청 수만큼 돌려준다', async () => {
    const { service, us } = buildService()

    const results = await service.getQuotes([
      { symbol: 'AAPL', market: 'US' },
      { symbol: 'AAPL', market: 'US' },
    ])

    expect(us.calls).toEqual([['AAPL']])
    expect(results).toHaveLength(2)
  })

  it('일부 심볼이 실패해도 나머지는 정상 반환한다', async () => {
    const us = fakeProvider('US', (symbols) =>
      symbols.map((s) =>
        s === 'BAD'
          ? ({ ok: false, symbol: s, market: 'US', reason: 'not-found' } as ProviderResult)
          : okResult(s, 'US', 100),
      ),
    )
    const { service } = buildService({ providers: { US: us, KR: fakeProvider('KR', () => []) } })

    const results = await service.getQuotes([
      { symbol: 'AAPL', market: 'US' },
      { symbol: 'BAD', market: 'US' },
    ])

    expect(results[0]?.ok).toBe(true)
    expect(results[1]).toEqual({ ok: false, symbol: 'BAD', market: 'US', reason: 'not-found' })
  })

  it('Provider가 장애면 만료된 캐시 값을 stale로 돌려준다', async () => {
    let failing = false
    const us = fakeProvider('US', (symbols) =>
      symbols.map((s) =>
        failing
          ? ({ ok: false, symbol: s, market: 'US', reason: 'upstream-error' } as ProviderResult)
          : okResult(s, 'US', 100),
      ),
    )
    let clock = 0
    const cache = createTtlCache<Quote>(() => clock)
    const service = createQuoteService({ providers: { US: us, KR: fakeProvider('KR', () => []) }, cache, ttlMs: TTL })

    await service.getQuotes([{ symbol: 'AAPL', market: 'US' }])
    clock += 60_000
    failing = true
    const results = await service.getQuotes([{ symbol: 'AAPL', market: 'US' }])

    expect(results[0]?.ok).toBe(true)
    expect(results[0]?.ok && results[0].quote.stale).toBe(true)
    expect(results[0]?.ok && results[0].quote.price).toBe(100)
  })

  it('캐시조차 없으면 장애를 그대로 돌려준다', async () => {
    const us = fakeProvider('US', (symbols) =>
      symbols.map((s) => ({ ok: false, symbol: s, market: 'US', reason: 'upstream-error' }) as ProviderResult),
    )
    const { service } = buildService({ providers: { US: us, KR: fakeProvider('KR', () => []) } })

    const results = await service.getQuotes([{ symbol: 'AAPL', market: 'US' }])

    expect(results[0]).toEqual({ ok: false, symbol: 'AAPL', market: 'US', reason: 'upstream-error' })
  })

  it('not-found는 stale 폴백을 하지 않는다', async () => {
    let missing = false
    const us = fakeProvider('US', (symbols) =>
      symbols.map((s) =>
        missing
          ? ({ ok: false, symbol: s, market: 'US', reason: 'not-found' } as ProviderResult)
          : okResult(s, 'US', 100),
      ),
    )
    let clock = 0
    const cache = createTtlCache<Quote>(() => clock)
    const service = createQuoteService({ providers: { US: us, KR: fakeProvider('KR', () => []) }, cache, ttlMs: TTL })

    await service.getQuotes([{ symbol: 'AAPL', market: 'US' }])
    clock += 60_000
    missing = true
    const results = await service.getQuotes([{ symbol: 'AAPL', market: 'US' }])

    expect(results[0]?.ok).toBe(false)
  })

  it('Provider가 예외를 던져도 전체가 죽지 않고 upstream-error가 된다', async () => {
    const us: QuoteProvider = {
      market: 'US',
      getQuotes: async () => {
        throw new Error('boom')
      },
    }
    const { service } = buildService({ providers: { US: us, KR: fakeProvider('KR', () => []) } })

    const results = await service.getQuotes([{ symbol: 'AAPL', market: 'US' }])

    expect(results[0]).toEqual({ ok: false, symbol: 'AAPL', market: 'US', reason: 'upstream-error' })
  })

  it('Provider가 이름을 주지 않으면 lookupName으로 채운다', async () => {
    const { service } = buildService({ lookupName: (symbol) => (symbol === 'AAPL' ? 'Apple Inc' : undefined) })

    const results = await service.getQuotes([{ symbol: 'AAPL', market: 'US' }])

    expect(results[0]?.ok && results[0].quote.name).toBe('Apple Inc')
  })

  it('Provider가 준 이름이 lookupName보다 우선한다', async () => {
    const { service } = buildService({ lookupName: () => '조회된이름' })

    const results = await service.getQuotes([{ symbol: '005930', market: 'KR' }])

    expect(results[0]?.ok && results[0].quote.name).toBe('삼성전자')
  })

  it('이름을 어디서도 못 찾으면 심볼을 이름으로 쓴다', async () => {
    const { service } = buildService()

    const results = await service.getQuotes([{ symbol: 'AAPL', market: 'US' }])

    expect(results[0]?.ok && results[0].quote.name).toBe('AAPL')
  })
})

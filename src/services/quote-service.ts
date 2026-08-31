import type { TtlCache } from '../lib/cache'
import { describeError } from '../lib/log'
import { symbolKey } from '../lib/symbols'
import type { Market, Quote, QuoteResult } from '../lib/types'
import type { ProviderResult, QuoteProvider } from '../providers/types'

export type QuoteRequest = { symbol: string; market: Market }

export type NameLookup = (symbol: string, market: Market) => string | undefined

export type QuoteServiceOptions = {
  providers: Record<Market, QuoteProvider>
  cache: TtlCache<Quote>
  ttlMs: Record<Market, number>
  lookupName?: NameLookup
}

export type QuoteService = {
  getQuotes(requests: readonly QuoteRequest[]): Promise<QuoteResult[]>
}

/** 존재하지 않는 심볼에 옛 값을 보여주면 안 되므로 not-found는 폴백 대상이 아니다. */
function canFallBackToStale(reason: string): boolean {
  return reason !== 'not-found'
}

export function createQuoteService(options: QuoteServiceOptions): QuoteService {
  function toResult(providerResult: ProviderResult, market: Market): { key: string; result: QuoteResult } {
    const symbol = providerResult.ok ? providerResult.quote.symbol : providerResult.symbol
    const key = symbolKey(symbol, market)

    if (providerResult.ok) {
      const quote: Quote = {
        ...providerResult.quote,
        name: providerResult.quote.name ?? options.lookupName?.(symbol, market) ?? symbol,
        stale: false,
      }
      options.cache.set(key, quote, options.ttlMs[market])
      return { key, result: { ok: true, quote } }
    }

    if (canFallBackToStale(providerResult.reason)) {
      const stale = options.cache.getStale(key)
      if (stale !== undefined) {
        return { key, result: { ok: true, quote: { ...stale, stale: true } } }
      }
    }

    return { key, result: { ok: false, symbol, market, reason: providerResult.reason } }
  }

  return {
    async getQuotes(requests) {
      // 같은 심볼이 여러 번 들어와도 Provider는 한 번만 부른다.
      const unique = new Map<string, QuoteRequest>()
      for (const request of requests) {
        unique.set(symbolKey(request.symbol, request.market), request)
      }

      const resolved = new Map<string, QuoteResult>()
      const misses: QuoteRequest[] = []

      for (const [key, request] of unique) {
        const cached = options.cache.get(key)
        if (cached !== undefined) resolved.set(key, { ok: true, quote: cached })
        else misses.push(request)
      }

      const byMarket = new Map<Market, string[]>()
      for (const miss of misses) {
        const symbols = byMarket.get(miss.market) ?? []
        symbols.push(miss.symbol)
        byMarket.set(miss.market, symbols)
      }

      await Promise.all(
        Array.from(byMarket, async ([market, symbols]) => {
          let providerResults: ProviderResult[]
          try {
            providerResults = await options.providers[market].getQuotes(symbols)
          } catch (error) {
            console.warn('[quote-service] Provider 호출이 예외로 실패했습니다', {
              market,
              symbols,
              error: describeError(error),
            })
            providerResults = symbols.map((symbol) => ({
              ok: false,
              symbol,
              market,
              reason: 'upstream-error',
            }))
          }

          for (const providerResult of providerResults) {
            const { key, result } = toResult(providerResult, market)
            resolved.set(key, result)
          }
        }),
      )

      return requests.map((request) => {
        const key = symbolKey(request.symbol, request.market)
        return (
          resolved.get(key) ?? {
            ok: false,
            symbol: request.symbol,
            market: request.market,
            reason: 'upstream-error',
          }
        )
      })
    },
  }
}

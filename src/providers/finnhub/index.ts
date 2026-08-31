import { mapWithConcurrency } from '../../lib/concurrency'
import type { ProviderResult, QuoteProvider } from '../types'
import { normalizeFinnhubQuote, type FinnhubQuoteResponse } from './normalize'

const BASE_URL = 'https://finnhub.io/api/v1'
/** 무료 티어가 60 req/분이므로 동시 호출을 5개로 제한한다. */
const CONCURRENCY = 5
const MAX_ATTEMPTS = 3
const BASE_BACKOFF_MS = 300

export type FinnhubProviderOptions = {
  apiKey: string
  fetchFn?: typeof fetch
  sleep?: (ms: number) => Promise<void>
}

function defaultSleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms))
}

export function createFinnhubProvider(options: FinnhubProviderOptions): QuoteProvider {
  const fetchFn = options.fetchFn ?? fetch
  const sleep = options.sleep ?? defaultSleep

  async function fetchOne(symbol: string): Promise<ProviderResult> {
    for (let attempt = 1; attempt <= MAX_ATTEMPTS; attempt += 1) {
      try {
        const url = `${BASE_URL}/quote?${new URLSearchParams({ symbol }).toString()}`
        const response = await fetchFn(url, { headers: { 'X-Finnhub-Token': options.apiKey } })

        if (response.status === 429) {
          if (attempt === MAX_ATTEMPTS) {
            return { ok: false, symbol, market: 'US', reason: 'rate-limited' }
          }
          await sleep(BASE_BACKOFF_MS * 3 ** (attempt - 1))
          continue
        }

        if (!response.ok) {
          return { ok: false, symbol, market: 'US', reason: 'upstream-error' }
        }

        return normalizeFinnhubQuote(symbol, (await response.json()) as FinnhubQuoteResponse)
      } catch {
        return { ok: false, symbol, market: 'US', reason: 'upstream-error' }
      }
    }

    return { ok: false, symbol, market: 'US', reason: 'rate-limited' }
  }

  return {
    market: 'US',
    getQuotes: (symbols) => mapWithConcurrency(symbols, CONCURRENCY, fetchOne),
  }
}

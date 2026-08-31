import { mapWithConcurrency } from '../../lib/concurrency'
import { describeError } from '../../lib/log'
import type { ProviderResult, QuoteProvider } from '../types'
import { normalizeFinnhubQuote, type FinnhubQuoteResponse } from './normalize'

const BASE_URL = 'https://finnhub.io/api/v1'
/**
 * 동시에 떠 있는 요청 수만 제한한다. 분당 요청 수(rate)를 제한하지는 않는다.
 *
 * 실제 요청 예산: /quote는 심볼당 1회이고 클라이언트는 15초마다(분당 4회) 폴링하므로
 * `usSymbols × 4 = req/분`이다. 무료 티어 한도가 60 req/분이므로 US 심볼 약 15개가
 * 실질 상한이다. US 캐시 TTL(15초)이 폴링 주기와 같아서 매 폴링이 캐시 미스가 되며,
 * 이 값을 키워도 예산은 줄지 않는다. 설계 문서 §6의 "요청 예산" 항목 참고.
 */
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
          // 401이면 FINNHUB_API_KEY가 잘못된 것이다. URL은 절대 남기지 않는다.
          console.warn('[finnhub] 시세 요청이 실패 상태로 돌아왔습니다', {
            symbol,
            market: 'US',
            status: response.status,
          })
          return { ok: false, symbol, market: 'US', reason: 'upstream-error' }
        }

        return normalizeFinnhubQuote(symbol, (await response.json()) as FinnhubQuoteResponse)
      } catch (error) {
        console.warn('[finnhub] 시세 요청 중 예외가 발생했습니다', {
          symbol,
          market: 'US',
          error: describeError(error),
        })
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

import { mapWithConcurrency } from '../../lib/concurrency'
import { describeError } from '../../lib/log'
import type { ProviderResult, QuoteProvider } from '../types'
import { normalizeKrxResponse, type KrxResponse } from './normalize'

const BASE_URL =
  'https://apis.data.go.kr/1160100/service/GetStockSecuritiesInfoService/getStockPriceInfo'

/**
 * 이 API는 기준일자 다음 영업일 오후 1시 이후에 갱신된다.
 * 연휴가 끼면 최근 영업일이 며칠 전일 수 있으므로 넉넉히 10일을 조회한다.
 */
const LOOKBACK_DAYS = 10
const CONCURRENCY = 3
const DAY_MS = 24 * 60 * 60 * 1000
const KST_OFFSET_MS = 9 * 60 * 60 * 1000

export type KrxDailyProviderOptions = {
  serviceKey: string
  fetchFn?: typeof fetch
  now?: () => Date
}

/** UTC Date를 KST 기준 YYYYMMDD 문자열로 바꾼다. */
function toKstYyyymmdd(date: Date): string {
  return new Date(date.getTime() + KST_OFFSET_MS).toISOString().slice(0, 10).replace(/-/g, '')
}

export function createKrxDailyProvider(options: KrxDailyProviderOptions): QuoteProvider {
  const fetchFn = options.fetchFn ?? fetch
  const now = options.now ?? (() => new Date())

  async function fetchOne(symbol: string): Promise<ProviderResult> {
    const end = now()
    const begin = new Date(end.getTime() - LOOKBACK_DAYS * DAY_MS)

    const params = new URLSearchParams({
      serviceKey: options.serviceKey,
      resultType: 'json',
      numOfRows: '20',
      pageNo: '1',
      beginBasDt: toKstYyyymmdd(begin),
      endBasDt: toKstYyyymmdd(end),
      likeSrtnCd: symbol,
    })

    try {
      const response = await fetchFn(`${BASE_URL}?${params.toString()}`)

      if (response.status === 429) {
        return { ok: false, symbol, market: 'KR', reason: 'rate-limited' }
      }
      if (!response.ok) {
        // URL에는 serviceKey가 들어 있으므로 절대 로그에 남기지 않는다.
        console.warn('[krx] 시세 요청이 실패 상태로 돌아왔습니다', {
          symbol,
          market: 'KR',
          status: response.status,
        })
        return { ok: false, symbol, market: 'KR', reason: 'upstream-error' }
      }

      return normalizeKrxResponse(symbol, (await response.json()) as KrxResponse)
    } catch (error) {
      console.warn('[krx] 시세 요청 중 예외가 발생했습니다', {
        symbol,
        market: 'KR',
        error: describeError(error),
      })
      return { ok: false, symbol, market: 'KR', reason: 'upstream-error' }
    }
  }

  return {
    market: 'KR',
    getQuotes: (symbols) => mapWithConcurrency(symbols, CONCURRENCY, fetchOne),
  }
}

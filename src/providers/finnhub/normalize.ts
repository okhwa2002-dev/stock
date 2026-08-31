import type { ProviderResult } from '../types'

export type FinnhubQuoteResponse = {
  /** 현재가 */
  c: number
  /** 전일 대비 */
  d: number | null
  /** 등락률 (%) */
  dp: number | null
  /** 고가 */
  h: number
  /** 저가 */
  l: number
  /** 시가 */
  o: number
  /** 전일 종가 */
  pc: number
  /** Unix 초 */
  t: number
}

export function normalizeFinnhubQuote(symbol: string, raw: FinnhubQuoteResponse): ProviderResult {
  // Finnhub는 없는 심볼에도 200과 전부 0인 본문을 돌려준다.
  if (raw.t === 0) {
    return { ok: false, symbol, market: 'US', reason: 'not-found' }
  }

  return {
    ok: true,
    quote: {
      symbol,
      market: 'US',
      price: raw.c,
      change: raw.d ?? 0,
      changePercent: raw.dp ?? 0,
      currency: 'USD',
      asOf: new Date(raw.t * 1000).toISOString(),
      freshness: 'realtime',
    },
  }
}

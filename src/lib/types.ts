export type Market = 'US' | 'KR'

export type Freshness = 'realtime' | 'delayed' | 'previous-close'

export type Quote = {
  symbol: string
  market: Market
  name: string
  price: number
  /** 전일 대비 금액 */
  change: number
  changePercent: number
  currency: 'USD' | 'KRW'
  /** 시세 기준 시각 (ISO 8601 UTC) */
  asOf: string
  freshness: Freshness
  /** 캐시 TTL이 만료됐으나 Provider 실패로 재사용된 값 */
  stale: boolean
}

export type QuoteFailureReason = 'not-found' | 'rate-limited' | 'upstream-error'

export type QuoteResult =
  | { ok: true; quote: Quote }
  | { ok: false; symbol: string; market: Market; reason: QuoteFailureReason }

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
  // t === 0은 미국 시장 not-found의 유일한 신호이므로 유한성 검사보다 먼저 본다.
  if (raw.t === 0) {
    return { ok: false, symbol, market: 'US', reason: 'not-found' }
  }

  // 응답 본문은 검증 없이 캐스팅해서 들어온다. 숫자가 아닌 값을 그대로 통과시키면
  // $NaN이나 Invalid Date가 정상 시세처럼 렌더된다.
  const price = Number(raw.c)
  const timestamp = Number(raw.t)
  if (!Number.isFinite(price) || !Number.isFinite(timestamp)) {
    console.warn('[finnhub] 숫자로 해석할 수 없는 시세 값입니다', {
      symbol,
      market: 'US',
      c: raw.c,
      t: raw.t,
    })
    return { ok: false, symbol, market: 'US', reason: 'upstream-error' }
  }

  return {
    ok: true,
    quote: {
      symbol,
      market: 'US',
      price,
      change: raw.d ?? 0,
      changePercent: raw.dp ?? 0,
      currency: 'USD',
      asOf: new Date(timestamp * 1000).toISOString(),
      freshness: 'realtime',
    },
  }
}

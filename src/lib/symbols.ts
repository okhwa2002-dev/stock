import type { Market } from './types'

/** 국내 단축코드는 6자리 숫자다. 시장 판정과 심볼마스터 필터링이 같은 정의를 써야 한다. */
export const KR_SHORT_CODE = /^\d{6}$/

/**
 * 심볼을 받는 HTTP 엔트리포인트(/api/quotes, /api/watchlist)가 공유하는 입력 검증 규칙.
 * 한쪽만 완화되면 검증 구멍이 생기므로 정의는 여기 한 곳뿐이다.
 */
export const ALLOWED_SYMBOL = /^[A-Z0-9.-]{1,12}$/

export function inferMarket(symbol: string): Market {
  return KR_SHORT_CODE.test(symbol) ? 'KR' : 'US'
}

export function normalizeSymbol(raw: string): string {
  return raw.trim().toUpperCase()
}

export function symbolKey(symbol: string, market: Market): string {
  return `${market}:${symbol}`
}

import type { Market } from './types'

/** 국내 단축코드는 6자리 숫자다. */
const KR_SHORT_CODE = /^\d{6}$/

export function inferMarket(symbol: string): Market {
  return KR_SHORT_CODE.test(symbol) ? 'KR' : 'US'
}

export function normalizeSymbol(raw: string): string {
  return raw.trim().toUpperCase()
}

export function symbolKey(symbol: string, market: Market): string {
  return `${market}:${symbol}`
}

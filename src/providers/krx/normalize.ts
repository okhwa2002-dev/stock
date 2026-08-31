import type { ProviderResult } from '../types'

export type KrxItem = {
  /** 기준일자 YYYYMMDD */
  basDt: string
  /** 단축코드 */
  srtnCd: string
  isinCd: string
  /** 종목명 */
  itmsNm: string
  /** KOSPI | KOSDAQ | KONEX */
  mrktCtg: string
  /** 종가 */
  clpr: string
  /** 전일 대비 */
  vs: string
  /** 등락률 */
  fltRt: string
  mkp: string
  hipr: string
  lopr: string
  trqu: string
}

export type KrxResponse = {
  response?: {
    header?: { resultCode?: string; resultMsg?: string }
    body?: {
      numOfRows?: number
      pageNo?: number
      totalCount?: number
      // 결과가 0건이면 빈 문자열, 1건이면 단일 객체로 오는 경우가 있다.
      items?: { item?: KrxItem[] | KrxItem } | ''
    }
  }
}

/** 한국 장 마감 시각(15:30 KST)을 기준 시각으로 삼는다. */
export function krxCloseIso(basDt: string): string {
  const year = basDt.slice(0, 4)
  const month = basDt.slice(4, 6)
  const day = basDt.slice(6, 8)
  return new Date(`${year}-${month}-${day}T15:30:00+09:00`).toISOString()
}

function extractItems(raw: KrxResponse): KrxItem[] {
  const items = raw.response?.body?.items
  if (items === undefined || items === '') return []
  const item = items.item
  if (item === undefined) return []
  return Array.isArray(item) ? item : [item]
}

export function normalizeKrxResponse(symbol: string, raw: KrxResponse): ProviderResult {
  const resultCode = raw.response?.header?.resultCode

  if (resultCode !== '00') {
    // 22 = 일일 트래픽 초과
    const reason = resultCode === '22' ? 'rate-limited' : 'upstream-error'
    return { ok: false, symbol, market: 'KR', reason }
  }

  // likeSrtnCd는 부분 일치이므로 정확히 일치하는 행만 남긴다.
  const matched = extractItems(raw).filter((item) => item.srtnCd === symbol)
  if (matched.length === 0) {
    return { ok: false, symbol, market: 'KR', reason: 'not-found' }
  }

  // basDt는 YYYYMMDD라 문자열 비교로 최신 행을 고를 수 있다.
  const latest = matched.reduce((a, b) => (a.basDt >= b.basDt ? a : b))

  return {
    ok: true,
    quote: {
      symbol,
      market: 'KR',
      name: latest.itmsNm,
      price: Number(latest.clpr),
      change: Number(latest.vs),
      changePercent: Number(latest.fltRt),
      currency: 'KRW',
      asOf: krxCloseIso(latest.basDt),
      freshness: 'previous-close',
    },
  }
}

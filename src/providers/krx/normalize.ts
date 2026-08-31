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

/**
 * data.go.kr 공통 응답 봉투. 시세 API와 상장종목 API가 같은 모양을 쓰므로
 * 아이템 타입만 다르게 해서 두 곳이 이 정의 하나를 공유한다.
 */
export type KrxEnvelope<TItem> = {
  response?: {
    header?: { resultCode?: string; resultMsg?: string }
    body?: {
      numOfRows?: number
      pageNo?: number
      totalCount?: number
      // 결과가 0건이면 빈 문자열, 1건이면 단일 객체로 오는 경우가 있다.
      items?: { item?: TItem[] | TItem } | ''
    }
  }
}

export type KrxResponse = KrxEnvelope<KrxItem>

/** 한국 장 마감 시각(15:30 KST)을 기준 시각으로 삼는다. */
export function krxCloseIso(basDt: string): string {
  const year = basDt.slice(0, 4)
  const month = basDt.slice(4, 6)
  const day = basDt.slice(6, 8)
  return new Date(`${year}-${month}-${day}T15:30:00+09:00`).toISOString()
}

/**
 * 봉투에서 아이템 배열을 꺼낸다. 이 API의 0건/1건 예외 처리를 아는 유일한 곳이며,
 * db/sync-sources.ts의 상장종목 조회도 이 함수를 쓴다.
 */
export function extractItems<TItem>(raw: KrxEnvelope<TItem>): TItem[] {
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
    // resultMsg는 여기서 버리면 다시 볼 방법이 없다. Decoding 키 대신 Encoding 키를
    // 넣은 첫 실행 실패(resultCode 30)를 확인할 수 있는 유일한 단서다.
    console.warn('[krx] 시세 응답이 실패 코드를 돌려줬습니다', {
      symbol,
      market: 'KR',
      resultCode,
      resultMsg: raw.response?.header?.resultMsg,
      reason,
    })
    return { ok: false, symbol, market: 'KR', reason }
  }

  // likeSrtnCd는 부분 일치이므로 정확히 일치하는 행만 남긴다.
  const matched = extractItems(raw).filter((item) => item.srtnCd === symbol)
  if (matched.length === 0) {
    return { ok: false, symbol, market: 'KR', reason: 'not-found' }
  }

  // basDt는 YYYYMMDD라 문자열 비교로 최신 행을 고를 수 있다.
  const latest = matched.reduce((a, b) => (a.basDt >= b.basDt ? a : b))

  // 숫자로 읽히지 않는 값을 그대로 쓰면 "전일 종가" 배지 옆에 ₩NaN이 사실처럼 렌더된다.
  // 잘못된 숫자보다 정직한 에러가 낫다.
  const price = Number(latest.clpr)
  const change = Number(latest.vs)
  const changePercent = Number(latest.fltRt)
  if (!Number.isFinite(price) || !Number.isFinite(change) || !Number.isFinite(changePercent)) {
    console.warn('[krx] 숫자로 해석할 수 없는 시세 값입니다', {
      symbol,
      market: 'KR',
      clpr: latest.clpr,
      vs: latest.vs,
      fltRt: latest.fltRt,
    })
    return { ok: false, symbol, market: 'KR', reason: 'upstream-error' }
  }

  return {
    ok: true,
    quote: {
      symbol,
      market: 'KR',
      name: latest.itmsNm,
      price,
      change,
      changePercent,
      currency: 'KRW',
      asOf: krxCloseIso(latest.basDt),
      freshness: 'previous-close',
    },
  }
}

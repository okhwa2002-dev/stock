// 이 모듈은 scripts/sync-symbol-master.ts에서 Node 타입 스트리핑으로 실행되므로
// 값 import는 확장자를 붙여야 한다.
import { KR_SHORT_CODE } from '../lib/symbols.ts'
import { extractItems, type KrxEnvelope } from '../providers/krx/normalize.ts'
import type { SymbolRecord } from './symbol-master'

const KRX_LISTED_URL =
  'https://apis.data.go.kr/1160100/service/GetKrxListedInfoService/getItemInfo'
const FINNHUB_SYMBOL_URL = 'https://finnhub.io/api/v1/stock/symbol'
const KRX_PAGE_SIZE = 1000
const MAX_PAGES = 100

export type KrxListedItem = {
  srtnCd?: string
  isinCd?: string
  itmsNm?: string
  corpNm?: string
  mrktCtg?: string
}

export type FinnhubSymbol = {
  symbol?: string
  displaySymbol?: string
  description?: string
  type?: string
}

/** 시세 API와 같은 봉투를 쓰므로 아이템 타입만 바꿔 providers/krx/normalize의 파서를 재사용한다. */
export function extractKrxItems(raw: unknown): KrxListedItem[] {
  return extractItems(raw as KrxEnvelope<KrxListedItem>)
}

export function normalizeKrxListedItems(raw: unknown): SymbolRecord[] {
  return extractKrxItems(raw)
    .filter((item) => typeof item.srtnCd === 'string' && KR_SHORT_CODE.test(item.srtnCd))
    .map((item) => ({
      symbol: item.srtnCd as string,
      market: 'KR' as const,
      name: item.itmsNm ?? (item.srtnCd as string),
      nameEn: null,
    }))
}

export function normalizeFinnhubSymbols(raw: unknown): SymbolRecord[] {
  if (!Array.isArray(raw)) return []

  return (raw as FinnhubSymbol[])
    .filter((entry) => entry.type === 'Common Stock' && typeof entry.symbol === 'string')
    .map((entry) => {
      const symbol = entry.symbol as string
      const description = entry.description !== undefined && entry.description !== '' ? entry.description : symbol
      return { symbol, market: 'US' as const, name: description, nameEn: description }
    })
}

export async function fetchKrxSymbols(options: {
  serviceKey: string
  fetchFn?: typeof fetch
}): Promise<SymbolRecord[]> {
  const fetchFn = options.fetchFn ?? fetch
  const collected: SymbolRecord[] = []

  for (let pageNo = 1; ; pageNo += 1) {
    if (pageNo > MAX_PAGES) {
      throw new Error(`KRX 상장종목 조회 실패: 페이지 수가 ${MAX_PAGES}를 초과했습니다`)
    }

    const params = new URLSearchParams({
      serviceKey: options.serviceKey,
      resultType: 'json',
      numOfRows: String(KRX_PAGE_SIZE),
      pageNo: String(pageNo),
    })

    const response = await fetchFn(`${KRX_LISTED_URL}?${params.toString()}`)
    if (!response.ok) {
      throw new Error(`KRX 상장종목 조회 실패: HTTP ${response.status}`)
    }

    const raw = await response.json()
    const header = (raw as { response?: { header?: { resultCode?: string; resultMsg?: string } } })?.response?.header
    const resultCode = header?.resultCode
    if (resultCode !== '00') {
      const suffix = header?.resultMsg !== undefined ? ` (${header.resultMsg})` : ''
      throw new Error(`KRX 상장종목 조회 실패: resultCode ${resultCode}${suffix}`)
    }

    const rawItems = extractKrxItems(raw)
    collected.push(...normalizeKrxListedItems(raw))

    const totalCount =
      (raw as { response?: { body?: { totalCount?: number } } })?.response?.body?.totalCount ?? 0
    if (pageNo * KRX_PAGE_SIZE >= totalCount || rawItems.length === 0) break
  }

  // 같은 종목이 여러 기준일자로 중복될 수 있으므로 심볼 기준으로 마지막 값만 남긴다.
  const unique = new Map(collected.map((record) => [record.symbol, record]))
  return [...unique.values()]
}

export async function fetchUsSymbols(options: {
  apiKey: string
  fetchFn?: typeof fetch
}): Promise<SymbolRecord[]> {
  const fetchFn = options.fetchFn ?? fetch
  const response = await fetchFn(`${FINNHUB_SYMBOL_URL}?${new URLSearchParams({ exchange: 'US' }).toString()}`, {
    headers: { 'X-Finnhub-Token': options.apiKey },
  })

  if (!response.ok) {
    throw new Error(`Finnhub 심볼 목록 조회 실패: HTTP ${response.status}`)
  }

  return normalizeFinnhubSymbols(await response.json())
}

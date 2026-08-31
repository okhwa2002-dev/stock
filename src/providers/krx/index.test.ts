import { describe, expect, it } from 'vitest'
import samsung from './__fixtures__/price-005930.json' with { type: 'json' }
import { createKrxDailyProvider } from './index'

function jsonResponse(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } })
}

// 2026-09-01 02:00 UTC = 2026-09-01 11:00 KST
const FIXED_NOW = () => new Date('2026-09-01T02:00:00.000Z')

describe('createKrxDailyProvider', () => {
  it('10일 범위와 종목코드를 쿼리 파라미터로 보낸다', async () => {
    let requested = ''
    const provider = createKrxDailyProvider({
      serviceKey: 'test-key',
      now: FIXED_NOW,
      fetchFn: async (input) => {
        requested = String(input)
        return jsonResponse(samsung)
      },
    })

    await provider.getQuotes(['005930'])

    const url = new URL(requested)
    expect(url.origin + url.pathname).toBe(
      'https://apis.data.go.kr/1160100/service/GetStockSecuritiesInfoService/getStockPriceInfo',
    )
    expect(url.searchParams.get('serviceKey')).toBe('test-key')
    expect(url.searchParams.get('resultType')).toBe('json')
    expect(url.searchParams.get('likeSrtnCd')).toBe('005930')
    expect(url.searchParams.get('endBasDt')).toBe('20260901')
    expect(url.searchParams.get('beginBasDt')).toBe('20260822')
  })

  it('KST 기준으로 날짜를 계산한다', async () => {
    let requested = ''
    const provider = createKrxDailyProvider({
      serviceKey: 'k',
      // 2026-08-31 22:00 UTC = 2026-09-01 07:00 KST
      now: () => new Date('2026-08-31T22:00:00.000Z'),
      fetchFn: async (input) => {
        requested = String(input)
        return jsonResponse(samsung)
      },
    })

    await provider.getQuotes(['005930'])

    expect(new URL(requested).searchParams.get('endBasDt')).toBe('20260901')
  })

  it('정상 응답을 시세로 변환한다', async () => {
    const provider = createKrxDailyProvider({
      serviceKey: 'k',
      now: FIXED_NOW,
      fetchFn: async () => jsonResponse(samsung),
    })

    const results = await provider.getQuotes(['005930'])

    expect(results[0]?.ok && results[0].quote.price).toBe(71500)
    expect(results[0]?.ok && results[0].quote.freshness).toBe('previous-close')
  })

  it('HTTP 오류는 upstream-error로 매핑한다', async () => {
    const provider = createKrxDailyProvider({
      serviceKey: 'k',
      now: FIXED_NOW,
      fetchFn: async () => jsonResponse({}, 500),
    })

    const results = await provider.getQuotes(['005930'])

    expect(results[0]).toEqual({ ok: false, symbol: '005930', market: 'KR', reason: 'upstream-error' })
  })

  it('네트워크 예외도 upstream-error로 매핑한다', async () => {
    const provider = createKrxDailyProvider({
      serviceKey: 'k',
      now: FIXED_NOW,
      fetchFn: async () => {
        throw new Error('ETIMEDOUT')
      },
    })

    const results = await provider.getQuotes(['005930'])

    expect(results[0]).toEqual({ ok: false, symbol: '005930', market: 'KR', reason: 'upstream-error' })
  })

  it('결과 순서가 입력 순서와 같다', async () => {
    const provider = createKrxDailyProvider({
      serviceKey: 'k',
      now: FIXED_NOW,
      fetchFn: async (input) => {
        const code = new URL(String(input)).searchParams.get('likeSrtnCd')
        return jsonResponse(code === '005930' ? samsung : { response: { header: { resultCode: '00' }, body: { totalCount: 0, items: '' } } })
      },
    })

    const results = await provider.getQuotes(['000660', '005930'])

    expect(results[0]?.ok).toBe(false)
    expect(results[1]?.ok).toBe(true)
  })
})

import { describe, expect, it } from 'vitest'
import samsung from './__fixtures__/price-005930.json' with { type: 'json' }
import empty from './__fixtures__/price-empty.json' with { type: 'json' }
import trafficExceeded from './__fixtures__/price-traffic-exceeded.json' with { type: 'json' }
import { krxCloseIso, normalizeKrxResponse, type KrxResponse } from './normalize'

describe('krxCloseIso', () => {
  it('기준일자를 한국 장 마감(15:30 KST) 기준 ISO UTC로 바꾼다', () => {
    expect(krxCloseIso('20260828')).toBe('2026-08-28T06:30:00.000Z')
  })
})

describe('normalizeKrxResponse', () => {
  it('가장 최근 basDt 행을 골라 전일 종가 시세로 변환한다', () => {
    const result = normalizeKrxResponse('005930', samsung as KrxResponse)
    expect(result).toEqual({
      ok: true,
      quote: {
        symbol: '005930',
        market: 'KR',
        name: '삼성전자',
        price: 71500,
        change: 800,
        changePercent: 1.13,
        currency: 'KRW',
        asOf: '2026-08-28T06:30:00.000Z',
        freshness: 'previous-close',
      },
    })
  })

  it('부분 일치로 딸려온 다른 종목 행은 무시한다', () => {
    const result = normalizeKrxResponse('0059301', samsung as KrxResponse)
    expect(result.ok).toBe(true)
    if (!result.ok) return
    expect(result.quote.name).toBe('다른종목')
  })

  it('items가 빈 문자열이면 not-found를 돌려준다', () => {
    const result = normalizeKrxResponse('999999', empty as KrxResponse)
    expect(result).toEqual({ ok: false, symbol: '999999', market: 'KR', reason: 'not-found' })
  })

  it('resultCode 22는 rate-limited로 매핑한다', () => {
    const result = normalizeKrxResponse('005930', trafficExceeded as KrxResponse)
    expect(result).toEqual({ ok: false, symbol: '005930', market: 'KR', reason: 'rate-limited' })
  })

  it('그 밖의 resultCode는 upstream-error로 매핑한다', () => {
    const raw = { response: { header: { resultCode: '30', resultMsg: 'SERVICE KEY IS NOT REGISTERED ERROR.' } } }
    const result = normalizeKrxResponse('005930', raw as KrxResponse)
    expect(result).toEqual({ ok: false, symbol: '005930', market: 'KR', reason: 'upstream-error' })
  })

  it('item이 배열이 아니라 단일 객체로 와도 처리한다', () => {
    const raw = {
      response: {
        header: { resultCode: '00', resultMsg: 'NORMAL SERVICE.' },
        body: {
          totalCount: 1,
          items: {
            item: {
              basDt: '20260828',
              srtnCd: '005930',
              isinCd: 'KR7005930003',
              itmsNm: '삼성전자',
              mrktCtg: 'KOSPI',
              clpr: '71500',
              vs: '800',
              fltRt: '1.13',
              mkp: '70900',
              hipr: '71800',
              lopr: '70800',
              trqu: '12345678',
            },
          },
        },
      },
    }
    const result = normalizeKrxResponse('005930', raw as KrxResponse)
    expect(result.ok).toBe(true)
    if (!result.ok) return
    expect(result.quote.price).toBe(71500)
  })
})

describe('normalizeKrxResponse 숫자 검증', () => {
  function withValues(values: { clpr: string; vs: string; fltRt: string }): KrxResponse {
    return {
      response: {
        header: { resultCode: '00', resultMsg: 'NORMAL SERVICE.' },
        body: {
          numOfRows: 1,
          pageNo: 1,
          totalCount: 1,
          items: {
            item: {
              basDt: '20260828',
              srtnCd: '005930',
              isinCd: 'KR7005930003',
              itmsNm: '삼성전자',
              mrktCtg: 'KOSPI',
              mkp: '70900',
              hipr: '71800',
              lopr: '70800',
              trqu: '12345678',
              ...values,
            },
          },
        },
      },
    }
  }

  it('종가가 숫자로 읽히지 않으면 NaN 대신 upstream-error다', () => {
    const result = normalizeKrxResponse('005930', withValues({ clpr: '71,500', vs: '800', fltRt: '1.13' }))
    expect(result).toEqual({ ok: false, symbol: '005930', market: 'KR', reason: 'upstream-error' })
  })

  it('등락률이 숫자로 읽히지 않아도 upstream-error다', () => {
    const result = normalizeKrxResponse('005930', withValues({ clpr: '71500', vs: '800', fltRt: '-' }))
    expect(result).toEqual({ ok: false, symbol: '005930', market: 'KR', reason: 'upstream-error' })
  })
})

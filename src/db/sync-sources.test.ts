import { describe, expect, it } from 'vitest'
import { extractKrxItems, fetchKrxSymbols, fetchUsSymbols, normalizeFinnhubSymbols, normalizeKrxListedItems } from './sync-sources'

function jsonResponse(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } })
}

describe('normalizeKrxListedItems', () => {
  it('상장종목 응답을 SymbolRecord로 바꾼다', () => {
    const raw = {
      response: {
        header: { resultCode: '00' },
        body: {
          totalCount: 2,
          items: {
            item: [
              { srtnCd: '005930', isinCd: 'KR7005930003', itmsNm: '삼성전자', corpNm: '삼성전자주식회사', mrktCtg: 'KOSPI' },
              { srtnCd: '000660', isinCd: 'KR7000660001', itmsNm: 'SK하이닉스', corpNm: '에스케이하이닉스', mrktCtg: 'KOSPI' },
            ],
          },
        },
      },
    }

    expect(normalizeKrxListedItems(raw)).toEqual([
      { symbol: '005930', market: 'KR', name: '삼성전자', nameEn: null },
      { symbol: '000660', market: 'KR', name: 'SK하이닉스', nameEn: null },
    ])
  })

  it('6자리 단축코드가 아닌 항목은 버린다', () => {
    const raw = {
      response: {
        header: { resultCode: '00' },
        body: { totalCount: 1, items: { item: [{ srtnCd: 'K12345678', itmsNm: '이상한종목', mrktCtg: 'KOSPI' }] } },
      },
    }

    expect(normalizeKrxListedItems(raw)).toEqual([])
  })

  it('결과가 없으면 빈 배열이다', () => {
    const raw = { response: { header: { resultCode: '00' }, body: { totalCount: 0, items: '' } } }

    expect(normalizeKrxListedItems(raw)).toEqual([])
  })
})

describe('normalizeFinnhubSymbols', () => {
  it('보통주만 남기고 SymbolRecord로 바꾼다', () => {
    const raw = [
      { symbol: 'AAPL', displaySymbol: 'AAPL', description: 'APPLE INC', type: 'Common Stock' },
      { symbol: 'SPY', displaySymbol: 'SPY', description: 'SPDR S&P 500 ETF', type: 'ETP' },
      { symbol: 'MSFT', displaySymbol: 'MSFT', description: 'MICROSOFT CORP', type: 'Common Stock' },
    ]

    expect(normalizeFinnhubSymbols(raw)).toEqual([
      { symbol: 'AAPL', market: 'US', name: 'APPLE INC', nameEn: 'APPLE INC' },
      { symbol: 'MSFT', market: 'US', name: 'MICROSOFT CORP', nameEn: 'MICROSOFT CORP' },
    ])
  })

  it('설명이 비어 있으면 심볼을 이름으로 쓴다', () => {
    const raw = [{ symbol: 'ZZZZ', displaySymbol: 'ZZZZ', description: '', type: 'Common Stock' }]

    expect(normalizeFinnhubSymbols(raw)[0]?.name).toBe('ZZZZ')
  })

  it('배열이 아니면 빈 배열이다', () => {
    expect(normalizeFinnhubSymbols({ error: 'nope' })).toEqual([])
  })
})

describe('extractKrxItems', () => {
  it('item이 단일 객체여도 배열로 감싼다', () => {
    const raw = {
      response: {
        header: { resultCode: '00' },
        body: { totalCount: 1, items: { item: { srtnCd: '005930', itmsNm: '삼성전자' } } },
      },
    }

    expect(extractKrxItems(raw)).toEqual([{ srtnCd: '005930', itmsNm: '삼성전자' }])
  })
})

describe('fetchKrxSymbols', () => {
  it('페이지 중간에 resultCode가 00이 아니면 부분 결과 없이 실패한다', async () => {
    let calls = 0
    const fetchFn = async () => {
      calls += 1
      if (calls === 1) {
        return jsonResponse({
          response: {
            header: { resultCode: '00' },
            body: {
              totalCount: 1500,
              items: { item: [{ srtnCd: '005930', itmsNm: '삼성전자', mrktCtg: 'KOSPI' }] },
            },
          },
        })
      }
      return jsonResponse({
        response: { header: { resultCode: '22', resultMsg: 'LIMITED NUMBER OF SERVICE REQUESTS EXCEEDS ERROR.' } },
      })
    }

    await expect(fetchKrxSymbols({ serviceKey: 'k', fetchFn })).rejects.toThrow(/22/)
  })

  it('정규화 후 전부 걸러지는 페이지가 있어도 다음 페이지를 계속 읽는다', async () => {
    let calls = 0
    const fetchFn = async () => {
      calls += 1
      if (calls === 1) {
        return jsonResponse({
          response: {
            header: { resultCode: '00' },
            body: {
              totalCount: 1500,
              items: { item: [{ srtnCd: 'K12345678', itmsNm: '이상한종목', mrktCtg: 'KOSPI' }] },
            },
          },
        })
      }
      return jsonResponse({
        response: {
          header: { resultCode: '00' },
          body: {
            totalCount: 1500,
            items: { item: [{ srtnCd: '005930', itmsNm: '삼성전자', mrktCtg: 'KOSPI' }] },
          },
        },
      })
    }

    const result = await fetchKrxSymbols({ serviceKey: 'k', fetchFn })

    expect(result).toEqual([{ symbol: '005930', market: 'KR', name: '삼성전자', nameEn: null }])
  })

  it('totalCount를 채우면 더 이상 요청하지 않는다', async () => {
    let calls = 0
    const fetchFn = async () => {
      calls += 1
      return jsonResponse({
        response: {
          header: { resultCode: '00' },
          body: {
            totalCount: 1500,
            items: { item: [{ srtnCd: '005930', itmsNm: '삼성전자', mrktCtg: 'KOSPI' }] },
          },
        },
      })
    }

    await fetchKrxSymbols({ serviceKey: 'k', fetchFn })

    expect(calls).toBe(2)
  })
})

describe('fetchUsSymbols', () => {
  it('API 키를 X-Finnhub-Token 헤더로 보내고 보통주만 남긴다', async () => {
    const seen: { url: string; token: string | null }[] = []
    const fetchFn = async (input: RequestInfo | URL, init?: RequestInit) => {
      seen.push({
        url: String(input),
        token: new Headers(init?.headers).get('X-Finnhub-Token'),
      })
      return jsonResponse([
        { symbol: 'AAPL', displaySymbol: 'AAPL', description: 'APPLE INC', type: 'Common Stock' },
        { symbol: 'SPY', displaySymbol: 'SPY', description: 'SPDR S&P 500 ETF', type: 'ETP' },
      ])
    }

    const result = await fetchUsSymbols({ apiKey: 'k', fetchFn: fetchFn as typeof fetch })

    expect(seen[0]?.token).toBe('k')
    // 키는 헤더로만 가고 쿼리스트링에는 들어가지 않는다.
    expect(seen[0]?.url).not.toContain('token')
    expect(seen[0]?.url).toContain('exchange=US')
    expect(result).toEqual([{ symbol: 'AAPL', market: 'US', name: 'APPLE INC', nameEn: 'APPLE INC' }])
  })

  it('HTTP 오류는 상태 코드를 담은 에러로 바꾼다', async () => {
    const fetchFn = async () => jsonResponse({ error: 'invalid api key' }, 401)

    await expect(fetchUsSymbols({ apiKey: 'bad', fetchFn: fetchFn as typeof fetch })).rejects.toThrow(/401/)
  })
})

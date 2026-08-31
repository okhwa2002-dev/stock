import { describe, expect, it } from 'vitest'
import aapl from './__fixtures__/quote-aapl.json' with { type: 'json' }
import { createFinnhubProvider } from './index'

function jsonResponse(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } })
}

const noSleep = async () => {}

describe('createFinnhubProvider', () => {
  it('심볼마다 quote 엔드포인트를 호출하고 토큰을 헤더로 보낸다', async () => {
    const calls: Array<{ url: string; token: string | null }> = []
    const provider = createFinnhubProvider({
      apiKey: 'test-key',
      sleep: noSleep,
      fetchFn: async (input, init) => {
        calls.push({
          url: String(input),
          token: new Headers(init?.headers).get('X-Finnhub-Token'),
        })
        return jsonResponse(aapl)
      },
    })

    const results = await provider.getQuotes(['AAPL', 'MSFT'])

    expect(calls).toHaveLength(2)
    expect(calls[0]?.url).toBe('https://finnhub.io/api/v1/quote?symbol=AAPL')
    expect(calls[0]?.token).toBe('test-key')
    expect(results).toHaveLength(2)
    expect(results[0]?.ok).toBe(true)
  })

  it('결과 순서가 입력 순서와 같다', async () => {
    const provider = createFinnhubProvider({
      apiKey: 'k',
      sleep: noSleep,
      fetchFn: async (input) => {
        const symbol = new URL(String(input)).searchParams.get('symbol')
        return jsonResponse({ ...aapl, c: symbol === 'AAPL' ? 100 : 200 })
      },
    })

    const results = await provider.getQuotes(['AAPL', 'MSFT'])

    expect(results[0]?.ok && results[0].quote.price).toBe(100)
    expect(results[1]?.ok && results[1].quote.price).toBe(200)
  })

  it('429가 계속되면 재시도한 뒤 rate-limited를 돌려준다', async () => {
    let attempts = 0
    const provider = createFinnhubProvider({
      apiKey: 'k',
      sleep: noSleep,
      fetchFn: async () => {
        attempts += 1
        return jsonResponse({}, 429)
      },
    })

    const results = await provider.getQuotes(['AAPL'])

    expect(attempts).toBe(3)
    expect(results[0]).toEqual({ ok: false, symbol: 'AAPL', market: 'US', reason: 'rate-limited' })
  })

  it('429 뒤에 성공하면 정상 결과를 돌려준다', async () => {
    let attempts = 0
    const provider = createFinnhubProvider({
      apiKey: 'k',
      sleep: noSleep,
      fetchFn: async () => {
        attempts += 1
        return attempts === 1 ? jsonResponse({}, 429) : jsonResponse(aapl)
      },
    })

    const results = await provider.getQuotes(['AAPL'])

    expect(results[0]?.ok).toBe(true)
  })

  it('5xx는 upstream-error로 매핑한다', async () => {
    const provider = createFinnhubProvider({
      apiKey: 'k',
      sleep: noSleep,
      fetchFn: async () => jsonResponse({}, 503),
    })

    const results = await provider.getQuotes(['AAPL'])

    expect(results[0]).toEqual({ ok: false, symbol: 'AAPL', market: 'US', reason: 'upstream-error' })
  })

  it('네트워크 예외도 upstream-error로 매핑한다', async () => {
    const provider = createFinnhubProvider({
      apiKey: 'k',
      sleep: noSleep,
      fetchFn: async () => {
        throw new Error('ECONNREFUSED')
      },
    })

    const results = await provider.getQuotes(['AAPL'])

    expect(results[0]).toEqual({ ok: false, symbol: 'AAPL', market: 'US', reason: 'upstream-error' })
  })
})

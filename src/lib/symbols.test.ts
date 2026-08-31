import { describe, expect, it } from 'vitest'
import { inferMarket, normalizeSymbol, symbolKey } from './symbols'

describe('inferMarket', () => {
  it('6자리 숫자는 국내 종목으로 판정한다', () => {
    expect(inferMarket('005930')).toBe('KR')
  })

  it('영문 티커는 미국 종목으로 판정한다', () => {
    expect(inferMarket('AAPL')).toBe('US')
  })

  it('점이 포함된 티커도 미국 종목이다', () => {
    expect(inferMarket('BRK.B')).toBe('US')
  })

  it('5자리 숫자는 국내 단축코드 형식이 아니므로 미국으로 판정한다', () => {
    expect(inferMarket('12345')).toBe('US')
  })
})

describe('normalizeSymbol', () => {
  it('앞뒤 공백을 제거하고 대문자로 바꾼다', () => {
    expect(normalizeSymbol('  aapl ')).toBe('AAPL')
  })

  it('국내 단축코드는 그대로 유지한다', () => {
    expect(normalizeSymbol('005930')).toBe('005930')
  })
})

describe('symbolKey', () => {
  it('시장과 심볼을 합쳐 캐시 키를 만든다', () => {
    expect(symbolKey('AAPL', 'US')).toBe('US:AAPL')
    expect(symbolKey('005930', 'KR')).toBe('KR:005930')
  })
})

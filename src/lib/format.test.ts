import { describe, expect, it } from 'vitest'
import { formatAsOf, formatChange, formatChangePercent, formatPrice } from './format'

describe('formatPrice', () => {
  it('원화는 소수점 없이 천 단위로 끊는다', () => {
    expect(formatPrice(71500, 'KRW')).toContain('71,500')
    expect(formatPrice(71500, 'KRW')).not.toContain('.')
  })

  it('달러는 소수점 두 자리까지 보여준다', () => {
    expect(formatPrice(261.74, 'USD')).toContain('261.74')
  })
})

describe('formatChange', () => {
  it('상승은 + 부호를 붙인다', () => {
    expect(formatChange(800, 'KRW').startsWith('+')).toBe(true)
  })

  it('하락은 - 부호를 붙인다', () => {
    expect(formatChange(-0.13, 'USD').startsWith('-')).toBe(true)
  })

  it('보합은 부호를 붙이지 않는다', () => {
    expect(formatChange(0, 'KRW').startsWith('+')).toBe(false)
  })
})

describe('formatChangePercent', () => {
  it('소수점 두 자리와 부호를 붙인다', () => {
    expect(formatChangePercent(1.13)).toBe('+1.13%')
    expect(formatChangePercent(-0.0497)).toBe('-0.05%')
    expect(formatChangePercent(0)).toBe('0.00%')
  })
})

describe('formatAsOf', () => {
  it('한국 시간대로 변환해 보여준다', () => {
    // 2026-08-28T06:30:00Z = 2026-08-28 15:30 KST
    const formatted = formatAsOf('2026-08-28T06:30:00.000Z')
    expect(formatted).toContain('15:30')
    expect(formatted).toContain('08')
    expect(formatted).toContain('28')
  })
})

import { describe, expect, it } from 'vitest'
import { describeError } from './log'

describe('describeError', () => {
  it('예외 메시지에 섞인 serviceKey를 가린다', () => {
    const error = new Error('request to https://apis.data.go.kr/x?serviceKey=SECRET&pageNo=1 failed')
    const described = describeError(error)

    expect(described).not.toContain('SECRET')
    expect(described).toContain('serviceKey=***')
    expect(described).toContain('pageNo=1')
  })

  it('Error가 아닌 값도 문자열로 남긴다', () => {
    expect(describeError('boom')).toBe('boom')
  })
})

import { describe, expect, it } from 'vitest'
import { placeholderMessage } from './QuoteRow'

describe('placeholderMessage', () => {
  it('요청 전체가 실패했으면 실패 메시지를 반환한다', () => {
    expect(placeholderMessage(true)).toBe('시세 갱신 실패')
  })

  it('아직 요청이 끝나지 않았으면 로딩 메시지를 반환한다', () => {
    expect(placeholderMessage(false)).toBe('불러오는 중…')
  })
})

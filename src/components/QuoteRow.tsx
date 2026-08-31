import type { ReactNode } from 'react'
import { formatAsOf, formatChange, formatChangePercent, formatPrice } from '../lib/format'
import type { QuoteResult } from '../lib/types'
import { FreshnessBadge } from './FreshnessBadge'

const FAILURE_MESSAGE = {
  'not-found': '종목을 찾을 수 없습니다',
  'rate-limited': '호출 한도 초과',
  'upstream-error': '시세 조회 실패',
} as const

export function placeholderMessage(hasError: boolean): string {
  return hasError ? '시세 갱신 실패' : '불러오는 중…'
}

export function QuoteRow({
  symbol,
  fallbackName,
  result,
  actions,
  hasError,
}: {
  symbol: string
  fallbackName: string
  result: QuoteResult | undefined
  actions?: ReactNode
  hasError?: boolean
}) {
  if (result === undefined) {
    return (
      <>
        <td>{fallbackName}</td>
        <td className="muted">{symbol}</td>
        <td colSpan={3} className="muted">{placeholderMessage(hasError ?? false)}</td>
        <td>{actions}</td>
      </>
    )
  }

  if (!result.ok) {
    return (
      <>
        <td>{fallbackName}</td>
        <td className="muted">{symbol}</td>
        <td colSpan={3} className="muted">{FAILURE_MESSAGE[result.reason]}</td>
        <td>{actions}</td>
      </>
    )
  }

  const { quote } = result
  const direction = quote.change > 0 ? 'up' : quote.change < 0 ? 'down' : ''

  return (
    <>
      <td>{quote.name}</td>
      <td className="muted">{quote.symbol}</td>
      <td>{formatPrice(quote.price, quote.currency)}</td>
      <td className={direction}>
        {formatChange(quote.change, quote.currency)} ({formatChangePercent(quote.changePercent)})
      </td>
      <td>
        <FreshnessBadge freshness={quote.freshness} stale={quote.stale} />
        <div className="muted">{formatAsOf(quote.asOf)}</div>
      </td>
      <td>{actions}</td>
    </>
  )
}

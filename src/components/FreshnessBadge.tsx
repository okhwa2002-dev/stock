import type { Freshness } from '../lib/types'

const LABEL: Record<Freshness, string> = {
  realtime: '실시간',
  delayed: '지연',
  'previous-close': '전일 종가',
}

export function FreshnessBadge({ freshness, stale }: { freshness: Freshness; stale: boolean }) {
  return <span className="badge">{stale ? `${LABEL[freshness]} · 갱신 실패` : LABEL[freshness]}</span>
}

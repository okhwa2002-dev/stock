'use client'

import { useQuotes } from '../hooks/useQuotes'
import { useWatchlist } from '../hooks/useWatchlist'
import { QuoteRow } from './QuoteRow'

export function WatchlistTable() {
  const watchlist = useWatchlist()
  const entries = watchlist.data ?? []
  const { results, error } = useQuotes(entries.map((entry) => entry.symbol))

  const bySymbol = new Map(
    results.map((result) => [result.ok ? result.quote.symbol : result.symbol, result]),
  )

  if (watchlist.isPending) return <p className="muted">관심종목을 불러오는 중…</p>
  if (watchlist.error) return <p className="muted">관심종목을 불러오지 못했습니다.</p>
  if (entries.length === 0) return <p className="muted">위에서 종목을 검색해 추가하세요.</p>

  return (
    <>
      {error !== null && <p className="muted">시세 갱신에 실패했습니다. 마지막 값을 표시합니다.</p>}
      <table>
        <thead>
          <tr>
            <th>종목</th>
            <th>코드</th>
            <th>현재가</th>
            <th>전일 대비</th>
            <th>기준</th>
            <th />
          </tr>
        </thead>
        <tbody>
          {entries.map((entry) => (
            <tr key={entry.id}>
              <QuoteRow
                symbol={entry.symbol}
                fallbackName={entry.name}
                result={bySymbol.get(entry.symbol)}
                hasError={error !== null}
              />
            </tr>
          ))}
        </tbody>
      </table>
    </>
  )
}

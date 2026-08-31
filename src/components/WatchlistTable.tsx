'use client'

import { useState } from 'react'
import type { WatchlistEntry } from '../db/watchlist'
import { useQuotes } from '../hooks/useQuotes'
import { useWatchlist } from '../hooks/useWatchlist'
import { useRemoveEntry, useReorderEntries } from '../hooks/useWatchlistMutations'
import { QuoteRow } from './QuoteRow'

/**
 * 드래그 재정렬의 전체 로직. 드래그 제스처 자체는 여기서 검증할 수 없으므로
 * 순수 함수로 떼어 두고 테스트한다. 옮길 것이 없으면 같은 배열 참조를 그대로 돌려준다.
 */
export function moveEntry(entries: WatchlistEntry[], fromId: number, toId: number): WatchlistEntry[] {
  const fromIndex = entries.findIndex((entry) => entry.id === fromId)
  const toIndex = entries.findIndex((entry) => entry.id === toId)
  if (fromIndex === -1 || toIndex === -1 || fromIndex === toIndex) return entries

  const next = [...entries]
  const [moved] = next.splice(fromIndex, 1)
  if (moved === undefined) return entries
  next.splice(toIndex, 0, moved)
  return next
}

export function WatchlistTable() {
  const watchlist = useWatchlist()
  const removeEntry = useRemoveEntry()
  const reorderEntries = useReorderEntries()
  const [draggingId, setDraggingId] = useState<number | null>(null)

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
            <th />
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
            <tr
              key={entry.id}
              className={draggingId === entry.id ? 'row-dragging' : undefined}
              draggable
              onDragStart={(event) => {
                // Firefox will not start a drag unless dataTransfer carries something.
                // The value is never read back — onDrop uses draggingId from state.
                event.dataTransfer.setData('text/plain', String(entry.id))
                event.dataTransfer.effectAllowed = 'move'
                setDraggingId(entry.id)
              }}
              onDragEnd={() => setDraggingId(null)}
              onDragOver={(event) => event.preventDefault()}
              onDrop={() => {
                if (draggingId === null) return
                const reordered = moveEntry(entries, draggingId, entry.id)
                setDraggingId(null)
                if (reordered !== entries) {
                  reorderEntries.mutate(reordered.map((item) => item.id))
                }
              }}
            >
              <td className="drag-handle" aria-hidden="true">⠿</td>
              <QuoteRow
                symbol={entry.symbol}
                fallbackName={entry.name}
                result={bySymbol.get(entry.symbol)}
                hasError={error !== null}
                actions={
                  <button
                    type="button"
                    className="icon-button"
                    aria-label={`${entry.name} 삭제`}
                    onClick={() => removeEntry.mutate(entry.id)}
                  >
                    ✕
                  </button>
                }
              />
            </tr>
          ))}
        </tbody>
      </table>
    </>
  )
}

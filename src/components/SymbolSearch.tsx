'use client'

import { useQuery } from '@tanstack/react-query'
import { useState } from 'react'
import type { SymbolRecord } from '../db/symbol-master'
import { useAddSymbol } from '../hooks/useWatchlistMutations'

const MIN_QUERY_LENGTH = 1

export function SymbolSearch() {
  const [query, setQuery] = useState('')
  const addSymbol = useAddSymbol()

  const search = useQuery<SymbolRecord[]>({
    queryKey: ['symbol-search', query],
    enabled: query.trim().length >= MIN_QUERY_LENGTH,
    queryFn: async () => {
      const params = new URLSearchParams({ q: query.trim() })
      const response = await fetch(`/api/symbols/search?${params.toString()}`)
      if (!response.ok) throw new Error('검색에 실패했습니다.')
      const body = (await response.json()) as { results: SymbolRecord[] }
      return body.results
    },
  })

  const results = search.data ?? []

  return (
    <div className="search">
      <input
        type="search"
        value={query}
        placeholder="종목명 또는 코드로 검색 (예: 삼성전자, AAPL)"
        onChange={(event) => setQuery(event.target.value)}
        aria-label="종목 검색"
      />

      {search.error !== null && <p className="muted">{search.error.message}</p>}

      {search.isSuccess && results.length === 0 && (
        <p className="muted">검색 결과가 없습니다. 심볼 목록을 아직 받지 않았다면 npm run sync:symbols를 먼저 실행하세요.</p>
      )}

      {results.length > 0 && (
        <ul>
          {results.map((record) => (
            <li key={`${record.market}:${record.symbol}`}>
              <button
                type="button"
                onClick={() => {
                  addSymbol.mutate(record.symbol)
                  setQuery('')
                }}
              >
                <span>{record.name}</span>
                <span className="muted">
                  {record.symbol} · {record.market === 'KR' ? '국내' : '미국'}
                </span>
              </button>
            </li>
          ))}
        </ul>
      )}

      {addSymbol.error !== null && <p className="muted">{addSymbol.error.message}</p>}
    </div>
  )
}

'use client'

import { useQuery } from '@tanstack/react-query'
import type { WatchlistEntry } from '../db/watchlist'

export const WATCHLIST_QUERY_KEY = ['watchlist'] as const

export function useWatchlist() {
  return useQuery<WatchlistEntry[]>({
    queryKey: WATCHLIST_QUERY_KEY,
    queryFn: async () => {
      const response = await fetch('/api/watchlist')
      if (!response.ok) throw new Error('관심종목을 불러오지 못했습니다.')
      const body = (await response.json()) as { entries: WatchlistEntry[] }
      return body.entries
    },
  })
}

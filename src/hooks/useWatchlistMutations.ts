'use client'

import { useMutation, useQueryClient } from '@tanstack/react-query'
import { WATCHLIST_QUERY_KEY } from './useWatchlist'

async function expectOk(response: Response, message: string): Promise<void> {
  if (!response.ok) {
    const body = (await response.json().catch(() => ({}))) as { error?: string }
    throw new Error(body.error ?? message)
  }
}

export function useAddSymbol() {
  const queryClient = useQueryClient()

  return useMutation({
    mutationFn: async (symbol: string) => {
      const response = await fetch('/api/watchlist', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ symbol }),
      })
      await expectOk(response, '종목을 추가하지 못했습니다.')
    },
    onSuccess: () => queryClient.invalidateQueries({ queryKey: WATCHLIST_QUERY_KEY }),
  })
}

export function useRemoveEntry() {
  const queryClient = useQueryClient()

  return useMutation({
    mutationFn: async (id: number) => {
      const response = await fetch(`/api/watchlist/${id}`, { method: 'DELETE' })
      await expectOk(response, '종목을 삭제하지 못했습니다.')
    },
    onSuccess: () => queryClient.invalidateQueries({ queryKey: WATCHLIST_QUERY_KEY }),
  })
}

export function useReorderEntries() {
  const queryClient = useQueryClient()

  return useMutation({
    mutationFn: async (ids: number[]) => {
      const response = await fetch('/api/watchlist/reorder', {
        method: 'PATCH',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ ids }),
      })
      await expectOk(response, '순서를 저장하지 못했습니다.')
    },
    onSuccess: () => queryClient.invalidateQueries({ queryKey: WATCHLIST_QUERY_KEY }),
  })
}

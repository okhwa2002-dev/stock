'use client'

import { useQuery } from '@tanstack/react-query'
import { useState } from 'react'
import type { QuoteResult } from '../lib/types'

/**
 * 설계 문서 §6은 미국 캐시 TTL과 이 폴링 주기가 같아야 한다고 정한다.
 * 서버 쪽 짝은 src/server/container.ts의 US_TTL_MS다. 클라이언트/서버 경계를 넘어
 * 상수를 공유할 수 없으므로 한쪽을 바꾸면 다른 쪽도 같이 바꿔야 한다.
 */
const DEFAULT_POLL_MS = 15_000

export function useQuotes(symbols: readonly string[]) {
  const [pollIntervalMs, setPollIntervalMs] = useState(DEFAULT_POLL_MS)

  const query = useQuery<QuoteResult[]>({
    queryKey: ['quotes', [...symbols].sort()],
    enabled: symbols.length > 0,
    refetchInterval: pollIntervalMs,
    placeholderData: (previous) => previous,
    queryFn: async () => {
      const params = new URLSearchParams({ symbols: symbols.join(',') })
      const response = await fetch(`/api/quotes?${params.toString()}`)

      // 서버가 레이트리밋을 만나면 폴링을 늦추라고 알려준다.
      const suggested = response.headers.get('X-Poll-Interval-Ms')
      setPollIntervalMs(suggested === null ? DEFAULT_POLL_MS : Number(suggested))

      if (!response.ok) throw new Error('시세를 불러오지 못했습니다.')
      const body = (await response.json()) as { results: QuoteResult[] }
      return body.results
    },
  })

  return {
    results: query.data ?? [],
    isPending: query.isPending,
    error: query.error,
  }
}

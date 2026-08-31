import { ALLOWED_SYMBOL, inferMarket, normalizeSymbol, symbolKey } from '../../../lib/symbols'
import type { QuoteResult } from '../../../lib/types'
import type { QuoteRequest, QuoteService } from '../../../services/quote-service'

const MAX_SYMBOLS = 50
/**
 * 최신성이 중요한 시세를 지금 받지 못하고 있을 때(shouldBackOff 참고)
 * 클라이언트에 이 간격으로 폴링을 늦추라고 알린다.
 */
const BACKOFF_POLL_INTERVAL_MS = 60_000

export type ParseSymbolsResult =
  | { ok: true; requests: QuoteRequest[] }
  | { ok: false; error: string }

export function parseSymbolsParam(raw: string | null): ParseSymbolsResult {
  if (raw === null) {
    return { ok: false, error: 'symbols 파라미터가 필요합니다.' }
  }

  const symbols = raw
    .split(',')
    .map(normalizeSymbol)
    .filter((symbol) => symbol !== '')

  if (symbols.length > MAX_SYMBOLS) {
    return { ok: false, error: `심볼은 최대 ${MAX_SYMBOLS}개까지 조회할 수 있습니다.` }
  }

  const invalid = symbols.find((symbol) => !ALLOWED_SYMBOL.test(symbol))
  if (invalid !== undefined) {
    return { ok: false, error: `허용되지 않는 심볼 형식입니다: ${invalid}` }
  }

  const seen = new Set<string>()
  const requests: QuoteRequest[] = []
  for (const symbol of symbols) {
    const market = inferMarket(symbol)
    const key = symbolKey(symbol, market)
    if (seen.has(key)) continue
    seen.add(key)
    requests.push({ symbol, market })
  }

  return { ok: true, requests }
}

/**
 * 폴링을 늦추라는 신호는 "최신성이 중요한 시세를 지금 받지 못하고 있다"일 때만 보낸다.
 *
 * - 명시적인 rate-limited 실패
 * - realtime 시세가 stale로 내려온 경우. rate-limited 실패는 캐시된 값이 있으면
 *   stale success로 바뀌어 돌아오므로(quote-service.ts의 toResult 참고) 이 신호도 필요하다.
 *
 * previous-close 시세가 stale인 것은 폴링을 늦출 이유가 아니다. 국내 API 장애 동안
 * 국내 심볼은 매 폴링마다 stale이 되는데(장애 중에는 캐시가 갱신되지 않는다),
 * 그것으로 헤더를 세우면 정상 동작하는 미국 realtime 폴링까지 장애 내내 4배 느려진다.
 */
function shouldBackOff(results: readonly QuoteResult[]): boolean {
  return results.some((result) =>
    result.ok
      ? result.quote.stale && result.quote.freshness === 'realtime'
      : result.reason === 'rate-limited',
  )
}

export async function handleQuotesRequest(request: Request, service: QuoteService): Promise<Response> {
  const parsed = parseSymbolsParam(new URL(request.url).searchParams.get('symbols'))

  const headers = new Headers({ 'Cache-Control': 'no-store' })

  if (!parsed.ok) {
    return Response.json({ error: parsed.error }, { status: 400, headers })
  }

  const results = await service.getQuotes(parsed.requests)

  if (shouldBackOff(results)) {
    headers.set('X-Poll-Interval-Ms', String(BACKOFF_POLL_INTERVAL_MS))
  }

  return Response.json({ results }, { headers })
}

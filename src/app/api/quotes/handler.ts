import { inferMarket, normalizeSymbol, symbolKey } from '../../../lib/symbols'
import type { QuoteRequest, QuoteService } from '../../../services/quote-service'

const MAX_SYMBOLS = 50
const ALLOWED_SYMBOL = /^[A-Z0-9.-]{1,12}$/
/** rate-limited가 섞이면 클라이언트에 이 간격으로 폴링을 늦추라고 알린다. */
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

export async function handleQuotesRequest(request: Request, service: QuoteService): Promise<Response> {
  const parsed = parseSymbolsParam(new URL(request.url).searchParams.get('symbols'))

  if (!parsed.ok) {
    return Response.json({ error: parsed.error }, { status: 400 })
  }

  const results = await service.getQuotes(parsed.requests)

  const headers = new Headers({ 'Cache-Control': 'no-store' })
  if (results.some((result) => !result.ok && result.reason === 'rate-limited')) {
    headers.set('X-Poll-Interval-Ms', String(BACKOFF_POLL_INTERVAL_MS))
  }

  return Response.json({ results }, { headers })
}

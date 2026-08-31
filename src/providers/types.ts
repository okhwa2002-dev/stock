import type { Market, Quote, QuoteFailureReason } from '../lib/types'

/** Provider가 내보내는 시세. name과 stale은 QuoteService가 채운다. */
export type ProviderQuote = Omit<Quote, 'name' | 'stale'> & { name?: string }

export type ProviderResult =
  | { ok: true; quote: ProviderQuote }
  | { ok: false; symbol: string; market: Market; reason: QuoteFailureReason }

export type QuoteProvider = {
  readonly market: Market
  getQuotes(symbols: string[]): Promise<ProviderResult[]>
}

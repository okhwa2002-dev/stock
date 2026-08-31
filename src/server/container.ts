import { getDb } from '../db/client'
import { lookupName } from '../db/symbol-master'
import { createTtlCache } from '../lib/cache'
import { requireEnv } from '../lib/env'
import type { Quote } from '../lib/types'
import { createFinnhubProvider } from '../providers/finnhub/index'
import { createKrxDailyProvider } from '../providers/krx/index'
import { createQuoteService, type QuoteService } from '../services/quote-service'

/** 클라이언트 폴링 주기와 맞춘다. 동시 사용자가 늘어도 외부 호출은 15초당 1회다. */
const US_TTL_MS = 15_000
/** 전일 종가는 장중에 바뀌지 않는다. */
const KR_TTL_MS = 6 * 60 * 60 * 1000

let service: QuoteService | undefined

export function getQuoteService(): QuoteService {
  if (service === undefined) {
    const db = getDb()
    service = createQuoteService({
      providers: {
        US: createFinnhubProvider({ apiKey: requireEnv('FINNHUB_API_KEY') }),
        KR: createKrxDailyProvider({ serviceKey: requireEnv('DATA_GO_KR_SERVICE_KEY') }),
      },
      cache: createTtlCache<Quote>(),
      ttlMs: { US: US_TTL_MS, KR: KR_TTL_MS },
      lookupName: (symbol, market) => lookupName(db, symbol, market),
    })
  }
  return service
}

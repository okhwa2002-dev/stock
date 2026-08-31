import { getDb } from '../db/client'
import { lookupName } from '../db/symbol-master'
import { createTtlCache } from '../lib/cache'
import { requireEnv } from '../lib/env'
import type { Quote } from '../lib/types'
import { createFinnhubProvider } from '../providers/finnhub/index'
import { createKrxDailyProvider } from '../providers/krx/index'
import { createQuoteService, type QuoteService } from '../services/quote-service'

/**
 * 클라이언트 폴링 주기와 맞춘다(설계 문서 §6). 클라이언트 쪽 짝은
 * src/hooks/useQuotes.ts의 DEFAULT_POLL_MS이며, 두 값은 같아야 한다.
 * 경계를 넘어 상수를 공유할 수 없으므로 한쪽을 바꾸면 다른 쪽도 같이 바꿔야 한다.
 * 주의: 이 값이 폴링 주기와 같다는 것은 매 폴링이 캐시 미스라는 뜻이다.
 * Finnhub 요청 예산은 설계 문서 §6의 "요청 예산" 항목을 참고한다.
 */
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

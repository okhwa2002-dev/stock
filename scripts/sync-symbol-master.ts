import { createDb } from '../src/db/client.ts'
import { upsertSymbols } from '../src/db/symbol-master.ts'
import { fetchKrxSymbols, fetchUsSymbols } from '../src/db/sync-sources.ts'
import { requireEnv } from '../src/lib/env.ts'

async function main(): Promise<void> {
  const db = createDb(process.env.STOCK_DB_PATH ?? './data/stock.db')

  console.log('국내 상장종목을 내려받는 중...')
  const kr = await fetchKrxSymbols({ serviceKey: requireEnv('DATA_GO_KR_SERVICE_KEY') })
  upsertSymbols(db, kr)
  console.log(`국내 ${kr.length}건 저장`)

  console.log('미국 상장종목을 내려받는 중...')
  const us = await fetchUsSymbols({ apiKey: requireEnv('FINNHUB_API_KEY') })
  upsertSymbols(db, us)
  console.log(`미국 ${us.length}건 저장`)
}

main().catch((error: unknown) => {
  console.error(error)
  process.exit(1)
})

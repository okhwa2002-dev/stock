import { and, asc, eq, like, or, sql } from 'drizzle-orm'
import type { Market } from '../lib/types'
import type { Db } from './client'
import { symbolMaster } from './schema.ts'

export type SymbolRecord = {
  symbol: string
  market: Market
  name: string
  nameEn: string | null
}

const DEFAULT_LIMIT = 20

export function upsertSymbols(db: Db, records: readonly SymbolRecord[]): void {
  if (records.length === 0) return

  db.transaction((tx) => {
    for (const record of records) {
      tx.insert(symbolMaster)
        .values(record)
        .onConflictDoUpdate({
          target: [symbolMaster.symbol, symbolMaster.market],
          set: { name: record.name, nameEn: record.nameEn },
        })
        .run()
    }
  })
}

export function lookupName(db: Db, symbol: string, market: Market): string | undefined {
  const row = db
    .select({ name: symbolMaster.name })
    .from(symbolMaster)
    .where(and(eq(symbolMaster.symbol, symbol), eq(symbolMaster.market, market)))
    .get()

  return row?.name
}

export function searchSymbols(db: Db, query: string, limit: number = DEFAULT_LIMIT): SymbolRecord[] {
  const trimmed = query.trim()
  if (trimmed === '') return []

  const upper = trimmed.toUpperCase()
  const prefix = `${upper}%`
  const contains = `%${trimmed}%`

  return db
    .select()
    .from(symbolMaster)
    .where(
      or(
        eq(symbolMaster.symbol, upper),
        like(symbolMaster.symbol, prefix),
        like(symbolMaster.name, contains),
        like(symbolMaster.nameEn, contains),
      ),
    )
    .orderBy(
      sql`case
            when ${symbolMaster.symbol} = ${upper} then 0
            when ${symbolMaster.symbol} like ${prefix} then 1
            else 2
          end`,
      asc(symbolMaster.name),
    )
    .limit(limit)
    .all()
}

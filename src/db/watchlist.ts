import { and, asc, eq, sql } from 'drizzle-orm'
import type { Market } from '../lib/types'
import type { Db } from './client'
import { symbolMaster, watchlist } from './schema'

export type WatchlistRow = {
  id: number
  symbol: string
  market: Market
  sortOrder: number
  createdAt: string
}

export type WatchlistEntry = WatchlistRow & { name: string }

export function listWatchlist(db: Db): WatchlistEntry[] {
  const rows = db
    .select({
      id: watchlist.id,
      symbol: watchlist.symbol,
      market: watchlist.market,
      sortOrder: watchlist.sortOrder,
      createdAt: watchlist.createdAt,
      name: symbolMaster.name,
    })
    .from(watchlist)
    .leftJoin(
      symbolMaster,
      and(eq(watchlist.symbol, symbolMaster.symbol), eq(watchlist.market, symbolMaster.market)),
    )
    .orderBy(asc(watchlist.sortOrder), asc(watchlist.id))
    .all()

  return rows.map((row) => ({ ...row, name: row.name ?? row.symbol }))
}

export function addToWatchlist(db: Db, input: { symbol: string; market: Market }): WatchlistRow {
  const existing = db
    .select()
    .from(watchlist)
    .where(and(eq(watchlist.symbol, input.symbol), eq(watchlist.market, input.market)))
    .get()

  if (existing !== undefined) return existing

  const max = db
    .select({ value: sql<number>`coalesce(max(${watchlist.sortOrder}), -1)` })
    .from(watchlist)
    .get()

  const [inserted] = db
    .insert(watchlist)
    .values({
      symbol: input.symbol,
      market: input.market,
      sortOrder: (max?.value ?? -1) + 1,
      createdAt: new Date().toISOString(),
    })
    .returning()
    .all()

  if (inserted === undefined) {
    throw new Error('관심종목을 저장하지 못했습니다.')
  }
  return inserted
}

export function removeFromWatchlist(db: Db, id: number): boolean {
  const deleted = db.delete(watchlist).where(eq(watchlist.id, id)).returning({ id: watchlist.id }).all()
  return deleted.length > 0
}

export function reorderWatchlist(db: Db, orderedIds: readonly number[]): void {
  db.transaction((tx) => {
    const current = tx
      .select({ id: watchlist.id })
      .from(watchlist)
      .orderBy(asc(watchlist.sortOrder), asc(watchlist.id))
      .all()

    const currentIds = current.map((row) => row.id)
    const existingIds = new Set(currentIds)

    const deduped: number[] = []
    const seen = new Set<number>()
    for (const id of orderedIds) {
      if (!existingIds.has(id) || seen.has(id)) continue
      seen.add(id)
      deduped.push(id)
    }

    const remaining = currentIds.filter((id) => !seen.has(id))
    const finalOrder = [...deduped, ...remaining]

    finalOrder.forEach((id, index) => {
      tx.update(watchlist).set({ sortOrder: index }).where(eq(watchlist.id, id)).run()
    })
  })
}

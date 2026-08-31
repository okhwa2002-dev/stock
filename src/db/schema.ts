import { index, integer, primaryKey, sqliteTable, text, uniqueIndex } from 'drizzle-orm/sqlite-core'

export const watchlist = sqliteTable(
  'watchlist',
  {
    id: integer('id').primaryKey({ autoIncrement: true }),
    symbol: text('symbol').notNull(),
    market: text('market', { enum: ['US', 'KR'] }).notNull(),
    sortOrder: integer('sort_order').notNull(),
    createdAt: text('created_at').notNull(),
  },
  (table) => [uniqueIndex('watchlist_symbol_market').on(table.symbol, table.market)],
)

export const symbolMaster = sqliteTable(
  'symbol_master',
  {
    symbol: text('symbol').notNull(),
    market: text('market', { enum: ['US', 'KR'] }).notNull(),
    name: text('name').notNull(),
    nameEn: text('name_en'),
  },
  (table) => [
    primaryKey({ columns: [table.symbol, table.market] }),
    index('symbol_master_name').on(table.name),
  ],
)

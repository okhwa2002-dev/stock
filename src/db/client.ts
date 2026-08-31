import { mkdirSync } from 'node:fs'
import { dirname } from 'node:path'
import Database from 'better-sqlite3'
import { drizzle, type BetterSQLite3Database } from 'drizzle-orm/better-sqlite3'
import { applyMigrations } from './migrate.ts'
import * as schema from './schema.ts'

export type Db = BetterSQLite3Database<typeof schema>

export function createDb(path: string): Db {
  if (path !== ':memory:') {
    mkdirSync(dirname(path), { recursive: true })
  }
  const sqlite = new Database(path)
  sqlite.pragma('journal_mode = WAL')
  applyMigrations(sqlite)
  return drizzle(sqlite, { schema })
}

let singleton: Db | undefined

export function getDb(): Db {
  if (singleton === undefined) {
    singleton = createDb(process.env.STOCK_DB_PATH ?? './data/stock.db')
  }
  return singleton
}

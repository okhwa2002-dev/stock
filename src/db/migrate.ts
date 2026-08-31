import type Database from 'better-sqlite3'

const STATEMENTS = [
  `CREATE TABLE IF NOT EXISTS watchlist (
     id INTEGER PRIMARY KEY AUTOINCREMENT,
     symbol TEXT NOT NULL,
     market TEXT NOT NULL,
     sort_order INTEGER NOT NULL,
     created_at TEXT NOT NULL
   )`,
  `CREATE UNIQUE INDEX IF NOT EXISTS watchlist_symbol_market ON watchlist (symbol, market)`,
  `CREATE TABLE IF NOT EXISTS symbol_master (
     symbol TEXT NOT NULL,
     market TEXT NOT NULL,
     name TEXT NOT NULL,
     name_en TEXT,
     PRIMARY KEY (symbol, market)
   )`,
  `CREATE INDEX IF NOT EXISTS symbol_master_name ON symbol_master (name)`,
]

export function applyMigrations(sqlite: Database.Database): void {
  for (const statement of STATEMENTS) sqlite.exec(statement)
}

/** Databáze v souboru, pro vlastní server a místní náhled. Stejné rozhraní má `d1.mjs`. */
import { readFileSync } from 'node:fs'
import { DatabaseSync } from 'node:sqlite'

export function openSqlite(path) {
  const db = new DatabaseSync(path)
  db.exec('PRAGMA journal_mode = WAL; PRAGMA foreign_keys = ON; PRAGMA busy_timeout = 5000')
  db.exec(readFileSync(new URL('schema.sql', import.meta.url), 'utf8'))
  const run = (sql, ...values) => ({ changes: Number(db.prepare(sql).run(...values).changes) })
  return {
    all: async (sql, ...values) => db.prepare(sql).all(...values),
    run: async (sql, ...values) => run(sql, ...values),
    /** Všechno, nebo nic. */
    batch: async (statements) => {
      db.exec('BEGIN IMMEDIATE')
      try {
        for (const [sql, ...values] of statements) run(sql, ...values)
        db.exec('COMMIT')
      } catch (error) {
        db.exec('ROLLBACK')
        throw error
      }
    },
    close: () => db.close(),
  }
}

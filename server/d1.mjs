/** Cloudflare D1 se stejným rozhraním jako `sqlite.mjs`. */
export function openD1(d1) {
  const bind = (sql, values) => d1.prepare(sql).bind(...values)
  return {
    all: async (sql, ...values) => (await bind(sql, values).all()).results,
    run: async (sql, ...values) => ({ changes: (await bind(sql, values).run()).meta.changes }),
    batch: async (statements) => {
      await d1.batch(statements.map(([sql, ...values]) => bind(sql, values)))
    },
  }
}

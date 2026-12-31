#!/usr/bin/env node
/** Spuštění na vlastním serveru: stejné proměnné jako ve Workers a cesta k databázi v DB_PATH. */
import { createServer } from 'node:http'
import { fromEnv } from './env.mjs'
import { serve } from './http.mjs'
import { openSqlite } from './sqlite.mjs'

const api = fromEnv(process.env, openSqlite(process.env.DB_PATH ?? 'fairsome.sqlite'))
const port = Number(process.env.PORT ?? 8787)
createServer((request, response) => {
  serve(api, request, response).catch((error) => {
    console.error(error)
    response.destroy()
  })
}).listen(port, '127.0.0.1', () => console.log(`http://127.0.0.1:${port}/api/`))

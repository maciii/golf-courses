#!/usr/bin/env node
/**
 * Místní náhled webu.
 *
 *   --ucet   zapne účet, návrhy a správu se zkušebním přihlášením. Data jsou
 *            v `.nahled/`, schválené změny se zapíšou tamtéž, do katalogu nikdy.
 *   --lan    náhled je vidět i z telefonu ve stejné síti
 */
import { createReadStream, mkdirSync, readFileSync, statSync, writeFileSync } from 'node:fs'
import { createServer } from 'node:http'
import { networkInterfaces } from 'node:os'
import { dirname, extname, join, normalize, sep } from 'node:path'
import { fileURLToPath } from 'node:url'

const root = fileURLToPath(new URL('..', import.meta.url))
const dist = join(root, 'dist')
const account = process.argv.includes('--ucet')
if (account) process.env.WEB_UCET = 'dev'
await import('./build.mjs')
const lan = process.argv.includes('--lan')
const port = Number(process.env.PORT ?? 4173)
const TYPES = {
  '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8', '.svg': 'image/svg+xml', '.png': 'image/png', '.ico': 'image/x-icon',
  '.woff2': 'font/woff2', '.xml': 'application/xml', '.txt': 'text/plain; charset=utf-8',
}

function find(url) {
  const path = normalize(join(dist, decodeURIComponent(new URL(url, 'http://x').pathname)))
  if (path !== dist && !path.startsWith(dist + sep)) return null
  const stat = statSync(path, { throwIfNoEntry: false })
  if (stat?.isDirectory()) return url.split('?')[0].endsWith('/') ? find(`${url.split('?')[0]}index.html`) : { redirect: true }
  return stat ? { path } : null
}

/** Skutečné API nad místní databází, jen se zkušebním přihlášením a bez GitHubu. */
async function localApi() {
  const [{ createApi }, { devAuth }, { siteCatalogue }, { openSqlite }, { serve }] = await Promise.all(
    ['api', 'auth', 'katalog', 'sqlite', 'http'].map((name) => import(`../server/${name}.mjs`)),
  )
  const data = join(root, '.nahled')
  mkdirSync(data, { recursive: true })
  const site = `http://localhost:${port}`
  const api = createApi({
    db: openSqlite(join(data, 'ucty.sqlite')), verify: devAuth(), catalogue: siteCatalogue({ url: site }), site, origins: [site],
    isAdmin: ({ id }) => id === 'dev:spravce',
    publisher: {
      read: async (path) => readFileSync(join(root, path), 'utf8'),
      propose: async ({ branch, title, files }) => {
        for (const { path, content } of files) {
          const target = join(data, branch, path)
          mkdirSync(dirname(target), { recursive: true })
          writeFileSync(target, content)
        }
        console.log(`Schváleno: ${title}, soubory v .nahled/${branch}/`)
        return `${site}/nahled/${branch}`
      },
    },
  })
  return (request, response) => serve(api, request, response)
}
const api = account ? await localApi() : null

createServer((request, response) => {
  if (api && request.url.startsWith('/api/')) {
    api(request, response).catch((error) => { console.error(error); response.destroy() })
    return
  }
  if (api && request.url.startsWith('/nahled/')) {
    response.writeHead(200, { 'content-type': TYPES['.txt'] }).end('Tady bude v ostrém provozu pull request. Místní náhled změnu zapsal do složky .nahled.')
    return
  }
  let file = null
  try {
    file = find(request.url)
  } catch {
    // Neplatná adresa dopadne jako nenalezená.
  }
  if (file?.redirect) return response.writeHead(301, { location: `${request.url.split('?')[0]}/` }).end()
  const path = file?.path ?? join(dist, '404.html')
  response.writeHead(file ? 200 : 404, { 'content-type': TYPES[extname(path)] ?? 'application/octet-stream' })
  createReadStream(path).pipe(response)
}).listen(port, lan ? '0.0.0.0' : '127.0.0.1', () => {
  console.log(`http://localhost:${port}/`)
  if (!lan) return
  for (const { address, family, internal } of Object.values(networkInterfaces()).flat()) {
    if (family === 'IPv4' && !internal) console.log(`http://${address}:${port}/`)
  }
})

#!/usr/bin/env node
/** Místní náhled `dist/`. S přepínačem `--lan` je vidět i z telefonu ve stejné síti. */
import { createReadStream, statSync } from 'node:fs'
import { createServer } from 'node:http'
import { networkInterfaces } from 'node:os'
import { extname, join, normalize, sep } from 'node:path'
import { fileURLToPath } from 'node:url'

const dist = fileURLToPath(new URL('../dist', import.meta.url))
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

createServer((request, response) => {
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

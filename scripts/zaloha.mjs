// Záložní podoba webu pro GitHub Pages, které mají limit 1 GB.
// Dokud se web vejde, je záloha úplná. Potom vynechá stránky v dalších jazycích,
// nejdřív ty na začátku seznamu. Data pro aplikaci, čeština a angličtina zůstávají vždy.
// Adresa vynechaného jazyka se na záloze přesměruje na anglickou stránku.
import { cpSync, readdirSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'

const [, , zdroj = 'dist', cil = 'zaloha', limitMb = '900'] = process.argv
const limit = Number(limitMb) * 1e6
const PORADI = ['da', 'no', 'fi', 'sv', 'pt', 'it', 'pl', 'es', 'fr', 'de', 'sk']

const velikost = (cesta) => {
  const stav = statSync(cesta)
  if (!stav.isDirectory()) return stav.size
  return readdirSync(cesta).reduce((soucet, jmeno) => soucet + velikost(join(cesta, jmeno)), 0)
}

const casti = new Map(readdirSync(zdroj).map((jmeno) => [jmeno, velikost(join(zdroj, jmeno))]))
let celkem = [...casti.values()].reduce((a, b) => a + b, 0)
const vynechane = []
for (const jazyk of PORADI) {
  if (celkem <= limit) break
  if (!casti.has(jazyk)) continue
  celkem -= casti.get(jazyk)
  casti.delete(jazyk)
  vynechane.push(jazyk)
}

rmSync(cil, { recursive: true, force: true })
for (const jmeno of casti.keys()) cpSync(join(zdroj, jmeno), join(cil, jmeno), { recursive: true })

if (vynechane.length) {
  const soubor = join(cil, '404.html')
  const skript = `<script>{const m=location.pathname.match(/^\\/(${vynechane.join('|')})(\\/.*)?$/);if(m)location.replace('/en'+(m[2]||'/')+location.search+location.hash)}</script>`
  const html = readFileSync(soubor, 'utf8')
  if (!html.includes('<head>')) throw new Error('404.html nemá <head>')
  writeFileSync(soubor, html.replace('<head>', `<head>\n${skript}`))
}
console.log(`záloha:    ${(celkem / 1e6).toFixed(0)} MB, vynechané jazyky: ${vynechane.join(', ') || 'žádné'}`)
if (celkem > limit) console.warn('::warning::Záloha pro GitHub Pages je větší než limit, nasazení může selhat.')

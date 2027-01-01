#!/usr/bin/env node
/**
 * Co hřištím v katalogu chybí.
 *
 *   npm run chybi            přehled po zemích
 *   npm run chybi -- PT      hřiště jedné země
 *   node scripts/chybi.mjs --json   totéž co chybi.json, pro skripty
 *
 * Mezery se počítají z dat, nikam se nezapisují. Do `courses/<id>.json` patří
 * jen to, co z dat poznat nejde: kdy a proč se údaj nenašel, v poli `gaps`.
 * Build z toho píše `dist/chybi.json` (čte ho robot) a stránku `/chybi/`.
 */
import { mkdirSync, readdirSync, readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'

/** Druhy mezer podle důležitosti. Základ potřebuje výpočet handicapu nebo mapa. */
export const DRUHY = {
  holeCount: 'počet jamek',
  pars: 'pary jamek',
  strokeIndex: 'stroke index',
  ratings: 'CR a SR',
  distance: 'délky',
  location: 'poloha',
  ratingsSex: 'pohlaví u norem',
  source: 'ověření u klubu',
  country: 'země',
  region: 'region',
  contact: 'web klubu',
  photos: 'fotka',
}
const ZAKLAD = ['holeCount', 'pars', 'strokeIndex', 'ratings', 'distance', 'location']

export const DUVODY = {
  'not-published': 'klub neuvádí',
  unreachable: 'web nedostupný',
  'robots-blocked': 'web zakazuje roboty, ověřit ručně',
  unclear: 'zdroje nejasné nebo si odporují',
}

const maNormu = (tee) => tee.slopeRating !== undefined || Object.keys(tee.ratings ?? {}).length > 0

/** Kolika odpalištím údaj chybí. Resort ho má u devítek nebo u celku, stačí jedno z toho. */
function odpaliste(course, ma) {
  const skupiny = [course.tees ?? [], (course.loops ?? []).flatMap((loop) => loop.tees ?? [])]
    .filter((tees) => tees.length > 0)
    .map((tees) => ({ missing: tees.filter((tee) => !ma(tee)).length, of: tees.length }))
    .sort((a, b) => a.missing / a.of - b.missing / b.of)
  return skupiny[0] ?? { missing: 1, of: 1 }
}

/** `{ druh: true }`, když údaj chybí celý, nebo `{ druh: { missing, of } }`, když jen u části odpališť. */
export function mezery(course) {
  const out = {}
  const cast = (druh, { missing, of }) => {
    if (missing > 0) out[druh] = missing === of ? true : { missing, of }
  }
  if (!course.holeCount) out.holeCount = true
  if (!course.pars) out.pars = true
  if (!course.strokeIndex?.length) out.strokeIndex = true
  cast('ratings', odpaliste(course, maNormu))
  cast('distance', odpaliste(course, (tee) => tee.distance !== undefined))
  if (course.lat === undefined || course.lon === undefined) out.location = true
  // Pohlaví jde chybět jen normě, která existuje.
  const rated = [...(course.tees ?? []), ...(course.loops ?? []).flatMap((loop) => loop.tees ?? [])].filter(maNormu)
  if (rated.length > 0) {
    cast('ratingsSex', { missing: rated.filter((tee) => !tee.ratings).length, of: rated.length })
  }
  // Nic nechybí, ale aspoň část údajů je z cizí databáze místo od klubu.
  if (/golfshot/i.test(`${course.source} ${course.attribution}`)) out.source = true
  if (!course.country) out.country = true
  if (!course.region) out.region = true
  if (!course.contact?.web) out.contact = true
  if (!course.photos?.length) out.photos = true
  return Object.fromEntries(Object.keys(DRUHY).filter((druh) => out[druh]).map((druh) => [druh, out[druh]]))
}

/** Kontrola pole `gaps` pro validate.mjs. */
export function zkontrolujGaps(course, today = new Date().toISOString().slice(0, 10)) {
  const errors = []
  const warnings = []
  const { gaps } = course
  if (gaps === undefined) return { errors, warnings }
  if (gaps === null || typeof gaps !== 'object' || Array.isArray(gaps)) return { errors: ['gaps není objekt'], warnings }
  const chybi = mezery(course)
  if (Object.keys(gaps).length === 0) errors.push('prázdné gaps, pole vynechat')
  for (const [druh, zapis] of Object.entries(gaps)) {
    const at = `gaps/${druh}`
    if (!Object.hasOwn(DRUHY, druh)) {
      errors.push(`${at}: neznámý druh, povolené jsou ${Object.keys(DRUHY).join(', ')}`)
      continue
    }
    const { checked, reason, note, ...navic } = zapis ?? {}
    const den = typeof checked === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(checked) ? new Date(checked) : null
    if (!den || Number.isNaN(+den) || den.toISOString().slice(0, 10) !== checked) {
      errors.push(`${at}: checked není datum RRRR-MM-DD`)
    } else if (checked > today) errors.push(`${at}: checked ${checked} je v budoucnosti`)
    if (!Object.hasOwn(DUVODY, reason ?? '')) errors.push(`${at}: reason musí být ${Object.keys(DUVODY).join(', ')}`)
    if (note !== undefined && (typeof note !== 'string' || !note.trim())) errors.push(`${at}: note je prázdná`)
    for (const key of Object.keys(navic)) errors.push(`${at}: neznámé pole ${key}`)
    if (!chybi[druh]) warnings.push(`${at}: údaj už v datech je, zápis smazat`)
  }
  return { errors, warnings }
}

/** Starší záznamy mají důvod jen větou v `attribution`; ukáže se, dokud nevznikne `gaps`. */
const zPopisu = (course) =>
  (course.attribution ?? '').split(';').map((veta) => veta.trim())
    .filter((veta) => /neuv[aá]d|chyb[ií]|nejsou|nenalez|bez nor/i.test(veta)).join('; ')

export function prehled(courses) {
  const list = courses.map((course) => {
    const missing = mezery(course)
    const popis = zPopisu(course)
    // Zápis u mezitím doplněného údaje už neplatí, i když ho nikdo nesmazal.
    const gaps = Object.entries(course.gaps ?? {}).filter(([druh]) => missing[druh])
    return {
      id: course.id,
      name: course.name,
      ...(course.country ? { country: course.country } : {}),
      source: course.source,
      ...(course.updatedAt ? { updated: course.updatedAt.slice(0, 10) } : {}),
      complete: !ZAKLAD.some((druh) => missing[druh]),
      missing,
      ...(gaps.length > 0 ? { gaps: Object.fromEntries(gaps) } : {}),
      ...(popis ? { hint: popis } : {}),
    }
  })
  const counts = Object.fromEntries(Object.keys(DRUHY).map((druh) => [druh, list.filter((item) => item.missing[druh]).length]))
  return { total: list.length, complete: list.filter((item) => item.complete).length, counts, courses: list }
}

const html = (text) => String(text).replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c])

/** Pracovní stránka, jen česky a mimo vyhledávače. */
function stranka({ total, complete, counts }) {
  return `<!doctype html><html lang="cs"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><meta name="robots" content="noindex">
<title>Co hřištím chybí | FairSome Golf Courses</title><link rel="stylesheet" href="../assets/app.css">
<style>main{max-width:1100px;margin:0 auto;padding:24px clamp(16px,3vw,32px) 64px;display:grid;gap:20px}#f{display:flex;flex-wrap:wrap;gap:12px}#f label{flex:1 1 200px;font-weight:600;font-size:15px}#s li{padding:12px 0;border-top:1px solid var(--line)}#s p{font-size:15px;overflow-wrap:anywhere}</style></head>
<body><header class="top"><a class="brand" href="../">FairSome Golf Courses</a></header><main>
<h1>Co hřištím chybí</h1>
<p>Pary, stroke index, CR a SR, délky i polohu má ${complete} z ${total} hřišť.</p>
<div id="f"><label>Chybí<select id="d"><option value="">cokoli ze základu</option>${Object.entries(DRUHY).map(([druh, nazev]) => `<option value="${druh}">${html(nazev)} (${counts[druh]})</option>`).join('')}</select></label>
<label>Země<select id="z"><option value="">všechny</option></select></label>
<label>Hledání údaje<select id="h"><option value="">vše</option><option value="ne">bez zápisu</option><option value="ano">zapsaný důvod</option></select></label></div>
<p id="n" role="status"></p><ul id="s"></ul></main>
<script type="module">
const DRUHY = ${JSON.stringify(DRUHY)}, DUVODY = ${JSON.stringify(DUVODY)}
const el = (id) => document.getElementById(id)
const { courses } = await (await fetch('../chybi.json')).json()
const zeme = new Intl.DisplayNames(['cs'], { type: 'region' })
const jmeno = (kod) => (kod ? zeme.of(kod) : 'bez země')
const datum = (iso) => iso.split('-').reverse().map(Number).join('. ')
for (const kod of [...new Set(courses.map((c) => c.country ?? ''))].sort((a, b) => jmeno(a).localeCompare(jmeno(b), 'cs'))) el('z').add(new Option(jmeno(kod), kod || '-'))
const p = (text, trida) => Object.assign(document.createElement('p'), { textContent: text, className: trida ?? '' })
function kresli() {
  const druh = el('d').value, kod = el('z').value, zapis = el('h').value
  const vyber = courses.filter((c) => (druh ? c.missing[druh] : !c.complete) && (!kod || (c.country ?? '-') === kod)
    && (!zapis || (zapis === 'ano') === Boolean(druh ? c.gaps?.[druh] : c.gaps)))
  el('n').textContent = 'Hřišť: ' + vyber.length
  el('s').replaceChildren(...vyber.map((c) => {
    const li = document.createElement('li')
    li.append(Object.assign(document.createElement('a'), { href: '../course/' + c.id + '/', textContent: c.name }), ', ' + jmeno(c.country))
    li.append(p('Chybí: ' + Object.entries(c.missing).map(([k, v]) => DRUHY[k] + (v === true ? '' : ' (' + v.missing + ' z ' + v.of + ' odpališť)')).join(', ')))
    for (const [k, g] of Object.entries(c.gaps ?? {})) li.append(p(DRUHY[k] + ': ' + DUVODY[g.reason] + ', hledáno ' + datum(g.checked) + (g.note ? '. ' + g.note : ''), 'note'))
    if (!c.gaps && c.hint) li.append(p('Z popisu zdroje: ' + c.hint, 'note'))
    return li
  }))
}
for (const id of ['d', 'z', 'h']) el(id).addEventListener('change', kresli)
kresli()
</script></body></html>
`
}

export function sestavChybi(courses, distDir) {
  const data = prehled(courses)
  writeFileSync(join(distDir, 'chybi.json'), JSON.stringify(data))
  mkdirSync(join(distDir, 'chybi'), { recursive: true })
  writeFileSync(join(distDir, 'chybi', 'index.html'), stranka(data))
  console.log(`úplných:   ${data.complete} z ${data.total}`)
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const dir = join(fileURLToPath(new URL('..', import.meta.url)), 'courses')
  const data = prehled(readdirSync(dir).filter((name) => name.endsWith('.json')).sort()
    .map((name) => JSON.parse(readFileSync(join(dir, name), 'utf8'))))
  const { courses } = data
  const kod = process.argv[2]?.toUpperCase()
  if (kod === '--JSON') {
    console.log(JSON.stringify(data))
  } else if (kod) {
    for (const { id, country, complete, missing, gaps } of courses) {
      if (country !== kod || complete) continue
      console.log(`${id}: ${ZAKLAD.filter((druh) => missing[druh]).map((druh) =>
        DRUHY[druh] + (missing[druh] === true ? '' : ` (${missing[druh].missing} z ${missing[druh].of} odpališť)`)
        + (gaps?.[druh] ? `, ${DUVODY[gaps[druh].reason]} ${gaps[druh].checked}` : '')).join('; ')}`)
    }
  } else {
    const zeme = {}
    for (const { country = '??', complete, missing } of courses) {
      const radek = (zeme[country] ??= { hřišť: 0, úplných: 0, ...Object.fromEntries(Object.values(DRUHY).map((nazev) => [nazev, 0])) })
      radek.hřišť++
      if (complete) radek.úplných++
      for (const druh of Object.keys(missing)) radek[DRUHY[druh]]++
    }
    console.table(zeme)
  }
}

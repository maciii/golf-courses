/** Druhy návrhů: co smí obsahovat, jak se kontrolují a co z nich vznikne v katalogu. */
import { chyby, hodnoty, normy, pouzij, TEXT } from '../web/src/zmeny.js'

export class Bad extends Error {}

const text = (value, max, name) => {
  if (typeof value !== 'string' || !value.trim()) throw new Bad(`Chybí ${name}`)
  if (value.length > max) throw new Bad(`Příliš dlouhé: ${name}`)
  return value.trim()
}
const optional = (value, max, name) => (value ? text(value, max, name) : '')
const write = (value) => `${JSON.stringify(value, null, 2)}\n`
const OK = (text) => ({ ok: true, text })
const WARN = (text) => ({ ok: false, text })

const POPIS = { lat: 'Zeměpisná šířka', lon: 'Zeměpisná délka', 'contact/web': 'Web', 'contact/phone': 'Telefon', 'contact/email': 'E-mail' }
function nazev(course, key) {
  if (POPIS[key]) return POPIS[key]
  const norma = normy(course).find((item) => key.startsWith(`${item.key}/`))
  if (!norma) return key
  const sex = { men: 'muži', women: 'ženy', '': '' }[norma.sex]
  return [norma.loop, norma.tee, sex, key.endsWith('courseRating') ? 'Course Rating' : 'Slope Rating'].filter(Boolean).join(', ')
}
const show = (value) => (value === undefined || value === null ? 'není uvedeno' : typeof value === 'number' ? value.toLocaleString('cs-CZ', { maximumFractionDigits: 6 }) : value)

const oprava = {
  needsCourse: true,
  title: ({ changes }) => `Oprava údajů (${Object.keys(changes).length})`,
  clean({ changes }, course) {
    if (!changes || typeof changes !== 'object' || Array.isArray(changes)) throw new Bad('Chybí změny')
    if (Object.keys(changes).length > 80) throw new Bad('Příliš mnoho změn')
    const problems = chyby(course, changes)
    if (problems.length > 0) throw new Bad(problems[0])
    const now = hodnoty(course)
    const changed = Object.entries(changes).filter(([key, value]) => value !== now[key])
    // Původní hodnoty se ukládají, aby správce viděl, že se katalog mezitím změnil.
    // Názvy taky: schválený návrh se zobrazuje dál, i když se hřiště časem změní.
    return { changes: Object.fromEntries(changed), names: Object.fromEntries(changed.map(([key]) => [key, nazev(course, key)])), before: Object.fromEntries(changed.map(([key]) => [key, now[key] ?? null])) }
  },
  rows: ({ changes, before, names }) =>
    Object.entries(changes).map(([key, value]) => ({ name: names[key], from: show(before[key]), to: show(value) })),
  checks({ changes, before }, course) {
    if (!course) return [WARN('Hřiště už v katalogu není')]
    const now = hodnoty(course)
    const moved = Object.keys(changes).some((key) => (now[key] ?? null) !== before[key])
    const problems = chyby(course, changes).filter((code) => code !== 'nothing')
    const out = [
      problems.length > 0 ? WARN('Hodnoty neprojdou kontrolou katalogu') : OK('Hodnoty jsou v povoleném rozsahu'),
      moved ? WARN('Údaj se od odeslání návrhu v katalogu změnil') : OK('Katalog se od odeslání návrhu nezměnil'),
    ]
    const big = Object.keys(changes).some((key) => key.endsWith('Rating') && before[key] !== null && Math.abs(changes[key] - before[key]) > (key.endsWith('slopeRating') ? 15 : 4))
    if (big) out.push(WARN('Norma se mění neobvykle hodně'))
    if ('lat' in changes || 'lon' in changes) out.push(WARN('Polohu ověřte na mapě'))
    return out
  },
  async publish({ data, courseId, source, today, publisher }) {
    const path = `courses/${courseId}.json`
    const course = JSON.parse((await publisher.read(path)) ?? 'null')
    if (!course) throw new Bad('Hřiště v katalogu není')
    if (chyby(course, data.changes).some((code) => code !== 'nothing')) throw new Bad('Změnu nejde na dnešní podobu hřiště použít')
    return [{ path, content: write(pouzij(course, data.changes, { today, source })) }]
  },
}

const DAYS = { all: 'denně', week: 'všední dny', weekend: 'víkend' }
const karta = {
  needsCourse: true,
  title: ({ name }) => `Slevová karta ${name}`,
  clean({ card, name, percent, days, url }, course, { cards }) {
    const known = cards.find((item) => item.id === card)
    if (percent !== null && percent !== undefined && !(Number.isInteger(percent) && percent >= 1 && percent <= 100)) throw new Bad('range')
    if (!DAYS[days]) throw new Bad('Neznámé dny')
    if (url && !/^https?:\/\//.test(url)) throw new Bad('contact')
    return { card: known?.id ?? '', name: known?.name ?? text(name, TEXT.name, 'název karty'), percent: percent ?? null, days, url: optional(url, TEXT.short, 'odkaz') }
  },
  rows: ({ name, percent, days, url }) => [{ name, from: 'není uvedeno', to: [percent ? `${percent} %` : 'bez udané slevy', DAYS[days]].join(', ') }, ...(url ? [{ name: 'Odkaz', from: '', to: url }] : [])],
  checks: ({ card }, course, { cards }) => [
    course ? OK('Hřiště v katalogu existuje') : WARN('Hřiště už v katalogu není'),
    !card ? WARN('Kartu katalog nezná, po schválení ji bude třeba doplnit ručně')
      : cards.find((item) => item.id === card)?.courses.includes(course?.id) ? WARN('Karta u hřiště už je, údaje se přepíšou') : OK('Kartu katalog zná'),
    WARN('Potvrzení na webu karty ověřte ručně'),
  ],
  async publish({ data, courseId, publisher }) {
    if (!data.card) return null
    const path = 'web/karty.json'
    const cards = JSON.parse(await publisher.read(path))
    const card = cards.find((item) => item.id === data.card)
    if (!card) throw new Bad('Karta v katalogu není')
    const days = { all: undefined, week: [1, 2, 3, 4, 5], weekend: [6, 7] }[data.days]
    card.courses[courseId] = { ...(data.percent ? { percent: data.percent } : {}), ...(days ? { days } : {}) }
    return [{ path, content: write(cards) }]
  },
}

/** Nové hřiště potřebuje celou scorekartu, z formuláře ho automaticky založit nejde. */
const nove = {
  title: ({ name }) => `Nové hřiště ${name}`,
  clean: ({ name, region, web }) => {
    if (web && !/^https?:\/\//.test(web)) throw new Bad('contact')
    return { name: text(name, TEXT.name, 'název'), region: optional(region, TEXT.short, 'region'), web: optional(web, TEXT.short, 'web') }
  },
  rows: ({ name, region, web }) => [['Název', name], ['Země a region', region], ['Web', web]].filter(([, to]) => to).map(([name, to]) => ({ name, from: '', to })),
  checks: ({ name }, course, { courses }) => {
    const same = courses.find((item) => item.name.toLowerCase() === name.toLowerCase())
    return [same ? WARN(`Stejný název už má hřiště ${same.id}`) : OK('Hřiště s tímto názvem v katalogu není'), WARN('Pary a normy se po schválení doplní ručně ze scorekarty')]
  },
  publish: async () => null,
}

const fotka = {
  needsCourse: true,
  needsPhoto: true,
  title: () => 'Nová fotka',
  clean({ author, rights }) {
    if (rights !== true) throw new Bad('rights')
    return { author: text(author, TEXT.name, 'autor'), license: 'CC BY-SA 4.0' }
  },
  rows: ({ author, license }) => [{ name: 'Fotka', from: '', to: `Autor ${author}, ${license}` }],
  checks: (data, course) => [
    course ? OK('Hřiště v katalogu existuje') : WARN('Hřiště už v katalogu není'),
    OK('Autor a licence jsou vyplněné'),
    WARN('Zkontrolujte, že na snímku nejsou rozpoznatelní lidé'),
  ],
  async publish({ id, data, courseId, files, publisher, site }) {
    const path = `courses/${courseId}.json`
    const course = JSON.parse((await publisher.read(path)) ?? 'null')
    if (!course) throw new Bad('Hřiště v katalogu není')
    const name = `${courseId}-${id.slice(0, 8)}.jpg`
    course.photos = [...(course.photos ?? []), { url: `${site}/assets/fotky/${name}`, page: `${site}/course/${courseId}/`, author: data.author, license: data.license }]
    return [{ path, content: write(course) }, { path: `web/fotky/${name}`, content: files[0].body }]
  },
}

export const DRUHY = { oprava, karta, nove, fotka }

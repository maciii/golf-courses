/**
 * Data pro web: načtení zdrojů a všechno, co se z nich dopočítá.
 *
 * Nic odsud se nezapisuje zpátky do katalogu. Region dopočtený z polohy ani
 * slevové karty proto aplikace v `course/<id>.json` neuvidí.
 */
import { existsSync, readdirSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { najdiRegion } from './regiony.mjs'
import { slug } from '../../web/src/slug.js'

export { slug }

const read = (path) => JSON.parse(readFileSync(path, 'utf8'))

export const LANGS = {
  cs: 'Čeština', sk: 'Slovenčina', en: 'English', de: 'Deutsch', es: 'Español', fr: 'Français', pl: 'Polski',
  it: 'Italiano', pt: 'Português', sv: 'Svenska', fi: 'Suomi', no: 'Norsk', da: 'Dansk',
}
/** Kód jazyka pro Intl. Norština je bokmål, portugalština evropská. */
export const LOCALES = { en: 'en-GB', no: 'nb-NO', pt: 'pt-PT', cs: 'cs-CZ' }

const sum = (numbers) => numbers.reduce((a, b) => a + b, 0)

function km(a, b) {
  const rad = Math.PI / 180
  const x = (b.lon - a.lon) * rad * Math.cos(((a.lat + b.lat) / 2) * rad)
  return Math.hypot(x, (b.lat - a.lat) * rad) * 6371
}

/**
 * Zrušená ID hřišť z `presmerovani.json` v kořeni: `{ "staré": { "id": "platné", "sameLayout": true } }`.
 * `sameLayout` říká, že jde o tutéž trať (stejné pary i stroke indexy).
 * Řetěz (A na B, později B na C) se zkrátí rovnou na konec.
 */
export function presmerovani(root, ids) {
  const path = join(root, 'presmerovani.json')
  const source = existsSync(path) ? read(path) : {}
  return Object.fromEntries(Object.keys(source).map((old) => {
    if (ids.has(old)) throw new Error(`presmerovani.json: hřiště ${old} v katalogu pořád je`)
    let to = old
    let sameLayout = true
    for (let i = 0; Object.hasOwn(source, to); i++) {
      if (i > 100) throw new Error(`presmerovani.json: ${old} se točí v kruhu`)
      const next = source[to]
      if (typeof next?.id !== 'string' || typeof next.sameLayout !== 'boolean') throw new Error(`presmerovani.json: ${to} potřebuje id a sameLayout`)
      sameLayout &&= next.sameLayout
      to = next.id
    }
    if (!ids.has(to)) throw new Error(`presmerovani.json: ${old} vede na neznámé hřiště ${to}`)
    return [old, { id: to, sameLayout }]
  }))
}

export function nacti(root) {
  const web = join(root, 'web')
  const regions = read(join(web, 'geo', 'regiony.json'))
  const exceptions = read(join(web, 'regiony-vyjimky.json'))
  const cards = read(join(web, 'karty.json'))
  const today = new Date().toISOString().slice(0, 10)
  // Prošlá výhoda z webu zmizí sama při nejbližším sestavení.
  const perks = read(join(web, 'vyhody.json')).filter((perk) =>
    (perk.validTo ? perk.validTo >= today : perk.undated || perk.season >= Number(today.slice(0, 4))))
  const file = read(join(web, 'config.json'))
  // Klíče k mapám dodává při publikování GitHub Actions, v repozitáři nejsou.
  const config = {
    ...file,
    mapyKey: process.env.MAPY_KEY?.trim() || file.mapyKey,
    googleKey: process.env.GOOGLE_MAPS_KEY?.trim() || file.googleKey,
  }
  const texts = Object.fromEntries(
    Object.keys(LANGS).map((lang) => [lang, read(join(web, 'i18n', `${lang}.json`))]),
  )

  const names = readdirSync(join(root, 'courses')).filter((name) => name.endsWith('.json'))
  const moved = presmerovani(root, new Set(names.map((name) => name.slice(0, -5))))
  // Údaj zapsaný u zrušeného ID platí dál, pokud ho platné hřiště nemá vlastní.
  for (const table of [exceptions, ...cards.map((card) => card.courses)]) {
    for (const [old, { id: to }] of Object.entries(moved)) {
      if (Object.hasOwn(table, old)) { table[to] ??= table[old]; delete table[old] }
    }
  }

  for (const perk of perks) perk.courses = [...new Set(perk.courses.map((id) => moved[id]?.id ?? id))]

  const courses = names
    .map((name) => read(join(root, 'courses', name)))
    .map((course) => {
      const located = course.lat !== undefined && course.lon !== undefined
      return {
        ...course,
        located,
        region:
          course.region ??
          exceptions[course.id] ??
          (located && course.country ? najdiRegion(regions, course.country, course.lon, course.lat) : ''),
        par: course.pars ? sum(course.pars) : course.par,
        // Bez parů nebylo co ověřit, datum by lhalo.
        verified: (course.pars && course.updatedAt?.slice(0, 10)) ?? '',
        cards: cards.filter((card) => card.courses[course.id]),
        perks: perks.filter((perk) => perk.courses.includes(course.id)),
      }
    })
    .sort((a, b) => a.name.localeCompare(b.name, 'cs'))

  const known = new Set(courses.map((course) => course.id))
  for (const card of cards) {
    for (const id of Object.keys(card.courses)) {
      if (!known.has(id)) console.warn(`karty.json: ${card.id} odkazuje na neznámé hřiště ${id}`)
    }
  }
  for (const perk of perks) {
    for (const id of perk.courses) {
      if (!known.has(id)) console.warn(`vyhody.json: ${perk.url} odkazuje na neznámé hřiště ${id}`)
    }
  }
  checkTexts(texts)

  const located = courses.filter((course) => course.located)
  for (const course of courses) {
    course.nearby = course.located
      ? located
          // Stupeň šířky je 111 km. Bez tohohle síta by se vzdálenost počítala každému s každým.
          .filter((other) => other !== course && Math.abs(other.lat - course.lat) < 1)
          .map((other) => ({ course: other, km: km(course, other) }))
          .filter((other) => other.km <= 100)
          .sort((a, b) => a.km - b.km)
          .slice(0, 4)
      : []
  }

  const countries = new Map()
  for (const course of courses) {
    const code = course.country ?? ''
    if (!countries.has(code)) countries.set(code, { code, courses: [], regions: new Map() })
    const country = countries.get(code)
    country.courses.push(course)
    if (course.region) {
      if (!country.regions.has(course.region)) country.regions.set(course.region, [])
      country.regions.get(course.region).push(course)
    }
  }
  const list = [...countries.values()].sort(
    (a, b) => !a.code - !b.code || b.courses.length - a.courses.length,
  )
  return { courses, moved, countries: list, regions, cards, config, texts }
}

/** Chybějící překlad má spadnout při sestavení, ne až na obrazovce. */
function checkTexts(texts) {
  const keys = Object.keys(texts.cs)
  for (const [lang, dictionary] of Object.entries(texts)) {
    const missing = keys.filter((key) => !dictionary[key])
    if (missing.length > 0) throw new Error(`i18n/${lang}.json: chybí ${missing.join(', ')}`)
  }
}

/** Texty a formáty jednoho jazyka. Stejná pravidla používá `web/src/spolecne.js`. */
export function jazyk(lang, dictionary) {
  const locale = LOCALES[lang] ?? lang
  const plurals = new Intl.PluralRules(locale)
  const names = new Intl.DisplayNames([locale], { type: 'region' })
  const t = (key, values = {}) => {
    if (!(key in dictionary)) throw new Error(`Neznámý text ${key}`)
    return dictionary[key].replace(/\{(\w)\}/g, (_, name) => values[name])
  }
  const count = (key, n) => {
    const forms = dictionary[key].split('~')
    const rule = plurals.select(n)
    return `${n} ${rule === 'one' ? forms[0] : rule === 'few' && forms.length > 2 ? forms[1] : forms.at(-1)}`
  }
  const number = (value, digits = 0) =>
    value.toLocaleString(locale, { minimumFractionDigits: digits, maximumFractionDigits: digits })
  const date = (iso) =>
    new Date(`${iso}T00:00:00Z`).toLocaleDateString(locale, {
      timeZone: 'UTC', day: 'numeric', month: lang === 'en' ? 'short' : 'numeric', year: 'numeric',
    })
  const price = ({ value, currency }) =>
    value.toLocaleString(locale, { style: 'currency', currency, maximumFractionDigits: 0 })
  const country = (code) => (code ? names.of(code) : t('no_country'))
  const place = (course) => [course.region, country(course.country)].filter(Boolean).join(', ')
  /** Týdny 27, 28, 29, 41 napíše jako „27–29, 41“. */
  const weeks = (list) => {
    const runs = []
    for (const week of [...list].sort((a, b) => a - b)) {
      if (runs.at(-1)?.at(-1) === week - 1) runs.at(-1).push(week)
      else runs.push([week])
    }
    return runs.map((run) => (run.length > 1 ? `${run[0]}–${run.at(-1)}` : run[0])).join(', ')
  }
  const weekday = (day) =>
    new Date(Date.UTC(2024, 0, day)).toLocaleDateString(locale, { weekday: 'short', timeZone: 'UTC' })
  const cardName = (card) => (card.nameKey ? t(card.nameKey) : card.name)

  /** „40 %, po–pá, start do 12:00, mimo svátky, +10 €“; prázdné pravidlo znamená bez omezení */
  const cardRule = (rule, everyDay = true) => {
    const { percent, fee, days, holes, startAfter, startBefore, noHolidays, notWeeks, surcharge } = rule
    if (Object.keys(rule).length === 0) return ''
    const run = days?.length > 2 && days.at(-1) - days[0] === days.length - 1
    return [
      percent === undefined ? '' : (percent / 100).toLocaleString(locale, { style: 'percent' }),
      fee ? price(fee) : '',
      !days ? (everyDay ? t('c_daily') : '') : run ? `${weekday(days[0])}–${weekday(days.at(-1))}` : days.map(weekday).join(', '),
      holes ? `${holes.slice(0, -1).concat('').join(' / ')}${count('holes', holes.at(-1))}` : '',
      startAfter ? t('c_from', { t: startAfter }) : '',
      startBefore ? t('c_start', { t: startBefore }) : '',
      noHolidays ? t('c_nohol') : '',
      notWeeks ? t('c_noweeks', { w: weeks(notWeeks) }) : '',
      surcharge ? `+${surcharge.max ? `${number(surcharge.value)}–${price({ ...surcharge, value: surcharge.max })}` : price(surcharge)}` : '',
    ].filter(Boolean).join(', ')
  }
  /** Hřiště může mít víc pravidel, třeba úterý celý den a čtvrtek až od 14 hodin. */
  const cardDays = (rules) => [rules].flat().map((rule) => cardRule(rule)).filter(Boolean).join('; ')
  const cardTerms = (card) =>
    t({ package: card.guestCard === false ? 'c_pack_open' : 'c_pack', discount: 'c_disc', twoForOne: 'c_two', half: 'c_half', member: 'c_member' }[card.type], { p: card.price ? price(card.price) : '', n: card.vouchers })
  const cardValidity = (card, today) => {
    if (card.validTo) {
      const over = card.validTo < today
      return { ok: !over, text: t(over ? 'c_expired' : 'c_valid', { d: date(card.validTo) }) }
    }
    if (card.months) return { ok: true, text: t('c_months', { n: card.months }) }
    if (card.undated) return { ok: false, text: t('c_undated') }
    if (card.season > Number(today.slice(0, 4))) return { ok: true, text: t('c_season', { y: card.season }) }
    return { ok: false, text: t('c_unv', { y: card.season, z: card.season + 1 }) }
  }

  /** Co přináší výhoda bez karty: „sleva 50 %, po–pá, start od 13:00“. Den bez omezení se píše, jen když ho klub uvádí. */
  const exact = ({ value, currency }) =>
    value.toLocaleString(locale, { style: 'currency', currency, minimumFractionDigits: Number.isInteger(value) ? 0 : 2 })
  const dayMonth = (text) =>
    new Date(`2024-${text}T00:00:00Z`).toLocaleDateString(locale, { timeZone: 'UTC', day: 'numeric', month: 'numeric' })
  const month = (n) => new Date(Date.UTC(2024, n - 1, 1)).toLocaleDateString(locale, { month: 'long', timeZone: 'UTC' })
  const perkRule = (rule) => {
    const { percent, fee, off, min, free, reduced, two, nth, rounds, max, daily = false, period, notMonths, ...rest } = rule
    return [
      percent === undefined ? '' : t('v_percent', { p: (percent / 100).toLocaleString(locale, { style: 'percent' }) }),
      off ? t('v_off', { p: exact(off) }) : '',
      rounds ? t('v_rounds', { n: rounds, p: exact(fee) }) : fee ? t('v_fee', { p: exact(fee) }) : '',
      min ? t('v_min', { p: exact(min) }) : '',
      free ? t('v_free') : '', reduced ? t('v_reduced') : '', two ? t('v_two') : '', nth ? t('v_nth', { n: nth }) : '',
      daily && Object.keys(rest).length === 0 ? t('c_daily') : cardRule(rest, daily),
      period ? period.map(dayMonth).join(' – ') : '',
      notMonths ? t('v_not', { x: notMonths.map(month).join(', ') }) : '',
      max ? t('v_max', { n: max }) : '',
    ].filter(Boolean).join(', ')
  }
  const perkRules = (perk) => perk.rules.map(perkRule)
  const perkFor = ({ for: who = {} }) =>
    who.members ? t('v_members', { x: who.members.join(', ') })
      : who.card ? t('v_card', { x: who.card })
        : who.hotel ? t('v_hotel', { x: who.hotel })
          : who.after ? t('v_after', { x: who.after }) : t('v_all')
  const perkValidity = (perk, today) => (perk.undated ? { ok: false, text: t('v_undated') } : cardValidity(perk, today))
  return { lang, locale, dictionary, t, count, number, date, country, place, cardName, cardDays, cardTerms, cardValidity, price, perkRules, perkFor, perkValidity }
}

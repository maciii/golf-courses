/** Společné pro všechny stránky: nastavení, texty, volba jazyka a odehraná hřiště. */
const own = JSON.parse(document.getElementById('nastaveni').textContent)
/** `window.FSGC` je z `assets/jazyk/<jazyk>.js`, stránka přidává jen to své. */
export const settings = { ...window.FSGC, ...own, t: { ...window.FSGC.t, ...own.t } }

const plurals = new Intl.PluralRules(settings.locale)

export const t = (key, values = {}) =>
  settings.t[key].replace(/\{(\w)\}/g, (_, name) => values[name])

/** „1 hřiště“, „3 hřiště“, „12 hřišť“ */
export function count(key, n) {
  const forms = settings.t[key].split('~')
  const rule = plurals.select(n)
  return `${n} ${rule === 'one' ? forms[0] : rule === 'few' && forms.length > 2 ? forms[1] : forms.at(-1)}`
}

export const asset = (name) => `${settings.root}assets/${name}?v=${settings.version}`
export const page = (path) => `${settings.base}${path}${settings.suffix}`

export async function load(name) {
  const response = await fetch(asset(name))
  if (!response.ok) throw new Error(`${name}: ${response.status}`)
  return response.json()
}

/** Prvek s textem. Texty z katalogu jdou vždy přes textContent, nikdy jako HTML. */
export function el(tag, properties = {}, ...children) {
  const node = document.createElement(tag)
  for (const [name, value] of Object.entries(properties)) {
    if (name in node && name !== 'style') node[name] = value
    else node.setAttribute(name, value)
  }
  node.append(...children.filter((child) => child !== null && child !== undefined && child !== ''))
  return node
}

export const kind = (holes) => (holes <= 9 ? 'j9' : holes <= 18 ? 'j18' : 'j27')
export const dot = (holes) => el('i', { className: `dot ${kind(holes)}`, ariaHidden: 'true' })

/** Uložiště může prohlížeč zakázat, web bez něj musí fungovat dál. */
export const store = {
  get(key, fallback = null) {
    try {
      return JSON.parse(localStorage.getItem(`fsgc.${key}`)) ?? fallback
    } catch {
      return fallback
    }
  },
  set(key, value) {
    try {
      localStorage.setItem(`fsgc.${key}`, JSON.stringify(value))
    } catch {
      // Bez uložiště platí volba jen do zavření stránky.
    }
  },
}

/** Zrušené ID hřiště nahradí platným. */
export const current = (id) => settings.moved?.[id]?.id ?? id
/** Odehrané zůstává odehrané jen u téže trati, přestavěné hřiště je jiné. */
export const played = () => Object.fromEntries(Object.keys(store.get('played', {})).map((id) => [settings.moved?.[id]?.sameLayout ? current(id) : id, 1]))
/** Účet, pokud je přihlášený, si změnu převezme přes událost. */
export function togglePlayed(id) {
  const mine = played()
  const on = !mine[id]
  if (on) mine[id] = 1
  else delete mine[id]
  store.set('played', mine)
  dispatchEvent(new CustomEvent('fsgc-toggle', { detail: { id, on } }))
}

const STAR = 'M12 2.500l2.900 6.200 6.700.8-5 4.600 1.400 6.700L12 17.400l-6 3.400 1.400-6.700-5-4.600 6.700-.8z'
export function star(filled = true, size = 18) {
  const box = document.createElement('span')
  box.className = 'star'
  box.innerHTML = `<svg aria-hidden="true" width="${size}" height="${size}" viewBox="0 0 24 24"><path d="${STAR}" fill="${filled ? '#FFD21F' : '#fff'}" stroke="#10241B" stroke-width="1.500" stroke-linejoin="round"/></svg>`
  return box
}
export const decimal = (value, digits = 1) =>
  value.toLocaleString(settings.locale, { minimumFractionDigits: digits, maximumFractionDigits: digits })

function jazyky() {
  const menu = document.querySelector('.lang')
  // Nabídku skládá skript, aby v každé stránce nezabírala skoro kilobajt.
  const here = settings.alone ? '' : location.pathname.slice(new URL(settings.base, location).pathname.length).replace(/index\.html$/, '')
  const links = Object.entries(settings.langs).map(([code, name]) => {
    const link = el('a', { lang: code, href: `${settings.root}${code === 'cs' ? '' : `${code}/`}${here}${settings.suffix}` }, name)
    if (code === settings.lang) link.setAttribute('aria-current', 'true')
    return link
  })
  menu.querySelector('div').replaceChildren(...links)
  for (const link of links) {
    link.addEventListener('click', () => {
      store.set('lang', link.lang)
      // Rozdělané hledání se přenese i do druhého jazyka.
      link.search = location.search
    })
  }
  document.addEventListener('click', (event) => {
    if (!menu.contains(event.target)) menu.open = false
  })
  document.addEventListener('keydown', (event) => {
    if (event.key !== 'Escape' || !menu.open) return
    menu.open = false
    menu.querySelector('summary').focus()
  })

  // Hlavní adresa je česká. Kdo přijde poprvé a česky nečte, dostane svůj jazyk;
  // jakmile si jednou vybere, rozhoduje jeho volba.
  const home = settings.lang === 'cs' && document.body.classList.contains('map-page')
  if (!home) return
  const saved = store.get('lang')
  const wanted = saved ?? navigator.languages
    .map((code) => code.slice(0, 2).replace(/^(nb|nn)$/, 'no'))
    .find((code) => links.some((link) => link.lang === code)) ?? 'en'
  if (wanted === 'cs') return
  const link = links.find((item) => item.lang === wanted)
  if (link) location.replace(link.href + location.search)
}

jazyky()

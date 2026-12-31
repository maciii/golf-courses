/** Hlavní stránka: hledání, filtry, seznam a mapa se shluky. */
import { count, current, decimal, dot, el, load, page, settings, star, t } from './spolecne.js'
import { enabled, ratings } from './ucet.js'
import { centre, clusterIcon, flagIcon, L, onPick, outline, pin, pinSize, shortName, zalozMapu } from './mapa-zaklad.js'

const byId = (id) => document.getElementById(id)
const narrow = matchMedia('(max-width: 760px)')
const PAGE = 30
const names = new Intl.DisplayNames([settings.locale], { type: 'region' })
const country = (code) => (code ? names.of(code) : t('no_country'))
const plain = (text) => text.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase()

const query = new URLSearchParams(location.search)
const state = {
  q: query.get('q') ?? '', country: query.get('country') ?? '', region: query.get('region') ?? '',
  holes: query.get('holes') ?? '', card: query.get('card') ?? '', age: query.get('age') ?? '', stars: query.get('stars') ?? '',
  sort: query.get('sort') ?? 'name', course: current(query.get('course') ?? ''), limit: PAGE,
}
let courses = []
let cards = {}
let regions = null
let view
let shown = []
let searching = false

const place = (course) => [course.r, country(course.c)].filter(Boolean).join(', ')
const month = (iso) => new Date(`${iso}T00:00:00Z`).toLocaleDateString(settings.locale, { timeZone: 'UTC', month: 'numeric', year: 'numeric' })
const fact = (course) => el('span', { className: 'fact' }, dot(course.h), `${count('holes', course.h)}, ${t('par').toLowerCase()} ${course.a}`)
const mark = (course) => (course.s ? el('span', { className: 'fact' }, star(), decimal(course.s)) : null)
const deal = (course) => (course.d ? el('span', { className: 'tag' }, course.d.map((id) => cards[id]).join(', ')) : null)

const HOLES = { 9: (n) => n <= 9, 18: (n) => n > 9 && n <= 18, 27: (n) => n > 18 }
const label = {
  card: () => cards[state.card],
  stars: () => t('better', { n: decimal(+state.stars) }),
  age: () => t(state.age === 'ok' ? 'age_ok' : 'age_none'),
}

function vyber() {
  const words = plain(state.q).split(/\s+/).filter(Boolean)
  const year = Date.now() - 365 * 864e5
  const list = courses.filter((course) =>
    (!state.country || course.c === state.country) &&
    (!state.region || course.r === state.region) &&
    (!state.holes || HOLES[state.holes](course.h)) &&
    (!state.stars || course.s >= +state.stars) &&
    (!state.card || course.d?.includes(state.card)) &&
    (state.age !== 'ok' || (course.u && Date.parse(course.u) >= year)) &&
    (state.age !== 'none' || !course.u) &&
    words.every((word) => course.search.includes(word)))
  if (state.sort === 'rating') return list.sort((a, b) => (b.s ?? 0) - (a.s ?? 0))
  return state.sort === 'new' ? list.sort((a, b) => (b.u ?? '').localeCompare(a.u ?? '')) : list
}

/** Stav hledání je v adrese, takže jde poslat odkazem a přežije návrat zpět. */
function adresa() {
  const next = new URLSearchParams()
  for (const key of ['q', 'country', 'region', 'holes', 'card', 'age', 'stars', 'course']) if (state[key]) next.set(key, state[key])
  if (state.sort !== 'name') next.set('sort', state.sort)
  const text = next.toString()
  history.replaceState(null, '', text ? `?${text}` : location.pathname)
}

function seznam() {
  const list = byId('seznam')
  // Přestavba seznamu nesmí vzít fokus řádku, na kterém člověk stojí.
  const focused = list.contains(document.activeElement) ? document.activeElement.dataset.id : null
  list.replaceChildren(...shown.slice(0, state.limit).map((course) => {
    const row = el('button', { type: 'button' },
      el('b', {}, course.n), el('span', { className: 'place' }, place(course)), fact(course),
      mark(course) ?? (course.u ? el('span', { className: 'ok' }, t('verified', { d: month(course.u) })) : null), deal(course))
    row.dataset.id = course.id
    row.setAttribute('aria-pressed', String(course.id === state.course))
    row.addEventListener('click', () => otevri(course, true))
    return el('li', {}, row)
  }))
  if (focused) list.querySelector(`[data-id="${CSS.escape(focused)}"]`)?.focus({ preventScroll: true })
  const lost = shown.filter((course) => !course.p).length
  byId('bezpolohy').textContent = lost ? t('without_gps', { n: lost }) : ''
  const end = byId('konec')
  if (shown.length === 0) end.replaceChildren(el('strong', {}, t('empty_h')), el('span', {}, t('empty_p')))
  else if (shown.length > state.limit) {
    const more = el('button', { type: 'button', className: 'btn plain' }, t('more'))
    more.addEventListener('click', () => {
      const from = state.limit
      state.limit += PAGE
      seznam()
      list.children[from]?.firstChild.focus({ preventScroll: true })
    })
    end.replaceChildren(more)
  } else end.replaceChildren()
}

function moznosti() {
  const tally = (list, key) => {
    const out = new Map()
    for (const item of list) if (item[key]) out.set(item[key], (out.get(item[key]) ?? 0) + 1)
    return out
  }
  const fill = (select, first, entries, value) => {
    select.replaceChildren(el('option', { value: '' }, first), ...entries.map(([key, text]) => el('option', { value: key }, text)))
    select.value = value
  }
  fill(byId('zeme'), t('all_countries'),
    [...tally(courses, 'c')].sort((a, b) => b[1] - a[1]).map(([code, n]) => [code, `${country(code)} (${n})`]), state.country)
  const own = [...tally(courses.filter((course) => course.c === state.country), 'r')]
  fill(byId('region'), t('all_regions'),
    own.sort((a, b) => a[0].localeCompare(b[0], settings.locale)).map(([name, n]) => [name, `${name} (${n})`]), state.region)
  byId('region').disabled = !state.country || own.length === 0
}

/** Seznam se ukáže, až když člověk něco hledá, nebo si o něj řekne. */
function rozbal(open) {
  byId('vysledky').hidden = !open
  byId('prepnout').textContent = open ? t('list_hide') : t('show', { x: count('courses', shown.length) })
}

function filtry() {
  const active = Object.keys(label).filter((key) => state[key])
  for (const chip of document.querySelectorAll('[data-filter]')) {
    chip.setAttribute('aria-pressed', String(state[chip.dataset.filter] === chip.dataset.value))
  }
  byId('filtry').textContent = active.length > 0 ? `${t('filters')} (${active.length})` : t('filters')
  byId('ukaz').textContent = t('show', { x: count('courses', shown.length) })
  byId('aktivni').replaceChildren(...active.map((key) => {
    const chip = el('button', { type: 'button', ariaLabel: t('remove', { x: label[key]() }) }, label[key](), ' ×')
    chip.addEventListener('click', () => zmen({ [key]: '' }))
    return chip
  }), ...(active.length > 0 ? [reset()] : []))
  const filtered = Boolean(active.length > 0 || state.holes || state.q || state.country)
  // Sbalený seznam se při dalším zpřesnění sám znovu neotevře.
  rozbal(filtered === searching ? !byId('vysledky').hidden : filtered)
  searching = filtered
  byId('nadpis').textContent = filtered
    ? [count('courses', shown.length), state.region || (state.country ? country(state.country) : '')].filter(Boolean).join(', ')
    : t('h1_map', { n: courses.length })
}
function reset() {
  const button = el('button', { type: 'button' }, t('clear'))
  button.addEventListener('click', () => zmen({ holes: '', card: '', age: '', stars: '' }))
  return button
}

/* ---------- mapa ---------- */
const layers = { pins: L.layerGroup(), regions: L.layerGroup(), names: L.layerGroup(), flag: null }

/** Shluky se počítají pro celý výběr při daném přiblížení, posun je tedy nemění. */
function spendliky() {
  const { map } = view
  const zoom = map.getZoom()
  const groups = []
  for (const course of shown) {
    if (!course.p) continue
    const at = map.project(course.p, zoom)
    const near = zoom < 15 && groups.find((group) => Math.abs(group.seed.x - at.x) < 42 && Math.abs(group.seed.y - at.y) < 42)
    if (near) { near.list.push(course); near.sum = near.sum.add(at) } else groups.push({ seed: at, sum: at, list: [course] })
  }
  // Spojit i to, co by se po vykreslení překrývalo.
  const middle = (group) => group.sum.divideBy(group.list.length)
  for (let i = 0; zoom < 15 && i < groups.length; i++) {
    for (let j = i + 1; j < groups.length; j++) {
      const [a, b] = [groups[i], groups[j]]
      if (middle(a).distanceTo(middle(b)) >= (pinSize(a.list.length) + pinSize(b.list.length)) / 2) continue
      a.list.push(...b.list); a.sum = a.sum.add(b.sum); groups.splice(j, 1); i = -1
      break
    }
  }
  layers.pins.clearLayers()
  for (const group of groups) {
    const [first] = group.list
    const one = group.list.length === 1
    const text = one ? `${first.n}, ${count('holes', first.h)}` : count('courses', group.list.length)
    const marker = L.marker(map.unproject(middle(group), zoom), { icon: one ? pin(first.h) : clusterIcon(group.list), title: text, alt: text, riseOnHover: true })
    onPick(marker, () => {
      if (one) return otevri(first)
      const bounds = L.latLngBounds(group.list.map((course) => course.p))
      // Dvě hřiště jednoho areálu mívají stejnou polohu, tam přiblížení nepomůže.
      if (zoom >= 14.5 || bounds.getNorthEast().distanceTo(bounds.getSouthWest()) < 60) {
        const next = group.list[(group.list.findIndex((course) => course.id === state.course) + 1) % group.list.length]
        return otevri(next)
      }
      map.fitBounds(bounds, { ...okraje(), maxZoom: 15 })
      // Shluk po přiblížení zmizí, fokus zůstane aspoň na mapě.
      map.getContainer().focus({ preventScroll: true })
    })
    layers.pins.addLayer(marker)
  }
}

/** Kolik mapy zdola zakrývá na mobilu panel nebo karta hřiště. */
function zakryto() {
  if (!narrow.matches) return 0
  const card = byId('karta')
  return card.hidden ? byId('panel').offsetHeight : card.offsetHeight + 24
}
/** Místo, které na mapě zabírá karta hřiště a ovládání. */
function okraje() {
  if (narrow.matches) return { paddingTopLeft: [30, 30], paddingBottomRight: [60, zakryto() + 20] }
  const card = !byId('karta').hidden && innerWidth > 1000
  return { paddingTopLeft: [card ? 420 : 80, 50], paddingBottomRight: [byId('panel').offsetWidth + 50, 50] }
}

async function hranice() {
  if (!state.country && !(view.borders() && view.map.getZoom() >= 5) && !(view.isOwn() && view.map.getZoom() >= 7)) { layers.regions.clearLayers(); layers.names.clearLayers(); return }
  regions ??= load('geo/regiony.json')
  const all = await regions
  const own = view.isOwn()
  const line = own ? view.colours.line : '#7A5C8A'
  layers.regions.clearLayers()
  layers.names.clearLayers()
  const withCard = new Set(state.card && !state.region ? shown.filter((course) => course.r).map((course) => `${course.c} ${course.r}`) : [])
  const bounds = view.map.getBounds().pad(0.3)
  // Obrysy zemí jsou hrubší než regiony. Zblízka by se rozcházely, tak je regiony nahradí.
  const close = own && view.map.getZoom() >= 7
  for (const [code, layer] of view.countries) layer.setStyle({ weight: close && all[code] ? 0 : 1.2 })
  hranice.renderer ??= L.canvas({ pane: 'regions', padding: 0.4 })
  const codes = state.country && !close ? [state.country] : Object.keys(all)
  for (const code of codes) {
    const other = state.country && code !== state.country
    for (const shape of all[code] ?? []) {
      const picked = (!other && shape.n === state.region) || withCard.has(`${code} ${shape.n}`)
      const layer = L.polygon(outline(shape.p, 1000), {
        renderer: hranice.renderer, pane: 'regions', interactive: false, color: line, weight: view.borders() ? 1.1 : 0, opacity: 0.8,
        fillColor: picked ? view.colours.region : state.country && !other ? view.colours.picked : view.colours.land,
        fillOpacity: picked ? (own ? 1 : 0.45) : own ? 1 : 0,
      })
      if (layer.getBounds().intersects(bounds)) layers.regions.addLayer(layer)
    }
  }
  if (state.country) popisky(all[state.country] ?? [])
}

/** Jména regionů jen tam, kde nepřekryjí špendlíky ani jiné jméno. */
function popisky(shapes) {
  const { map } = view
  const count = (shape) => courses.filter((course) => course.c === state.country && course.r === shape.n).length
  const taken = layers.pins.getLayers().map((marker) => ({ at: map.latLngToContainerPoint(marker.getLatLng()), w: marker.options.icon.options.iconSize[0] / 2, h: marker.options.icon.options.iconSize[0] / 2 }))
  for (const shape of shapes.filter(count).sort((a, b) => count(b) - count(a))) {
    const name = shortName(shape.n)
    const w = name.length * 4.2
    const base = map.latLngToContainerPoint(centre(shape))
    for (const dy of [0, 30, -30, 46, -46]) {
      const at = base.add([0, dy])
      if (taken.some((other) => Math.abs(other.at.x - at.x) < other.w + w + 2 && Math.abs(other.at.y - at.y) < other.h + 10)) continue
      taken.push({ at, w, h: 9 })
      const box = el('div', {}, el('span', {}, name))
      layers.names.addLayer(L.marker(map.containerPointToLatLng(at), { pane: 'names', interactive: false, keyboard: false, icon: L.divIcon({ className: 'name', html: box.innerHTML }) }))
      break
    }
  }
}

function prizpusob() {
  const located = shown.filter((course) => course.p)
  if (!state.country && !state.q && !state.card) {
    return narrow.matches ? view.map.fitBounds([[46.3, 9], [54.6, 20]], okraje()) : view.map.setView([48.7, 17], 5.5)
  }
  if (located.length > 0) view.map.fitBounds(L.latLngBounds(located.map((course) => course.p)), { ...okraje(), maxZoom: 12 })
}

/* ---------- karta hřiště ---------- */
function otevri(course, move = false) {
  state.course = course.id
  const close = el('button', { type: 'button', className: 'icon', ariaLabel: t('close') })
  close.innerHTML = '<svg aria-hidden="true" width="16" height="16"><path d="M2 2l12 12M14 2 2 14" stroke="#10241B" stroke-width="2.2"/></svg>'
  close.addEventListener('click', zavri)
  const card = byId('karta')
  card.replaceChildren(...[
    course.f ? fotka(course) : null,
    el('div', {}, el('h2', {}, course.n),
      el('span', { className: 'place' }, [course.k, place(course)].filter(Boolean).join(', ')), fact(course), mark(course), deal(course),
      course.p ? null : el('span', {}, t('no_gps')),
      el('a', { className: 'btn', href: page(`course/${course.id}/`) }, t('open_detail'))),
    close].filter(Boolean))
  card.hidden = false
  // Na mobilu karta panel vystřídá, fokus jde s ní.
  if (move && narrow.matches) close.focus({ preventScroll: true })
  praporek(course)
  if (move && course.p) {
    const zoom = Math.max(view.map.getZoom(), 9)
    const shift = [0, zakryto() / 2]
    view.map.setView(view.map.unproject(view.map.project(course.p, zoom).add(shift), zoom), zoom)
  }
  oznac()
  adresa()
}
function fotka(course) {
  const image = el('img', { src: course.f.includes('wikimedia.org') ? `${course.f}?width=500` : course.f, alt: '', referrerPolicy: 'no-referrer' })
  image.addEventListener('error', () => image.remove())
  return image
}
function zavri() {
  const row = byId('karta').contains(document.activeElement) && document.querySelector(`#seznam [data-id="${CSS.escape(state.course)}"]`)
  state.course = ''
  byId('karta').hidden = true
  if (row) row.focus({ preventScroll: true })
  praporek(null)
  oznac()
  adresa()
}
function oznac() {
  for (const row of document.querySelectorAll('#seznam button')) row.setAttribute('aria-pressed', String(row.dataset.id === state.course))
}
function praporek(course) {
  layers.flag?.remove()
  layers.flag = course?.p ? L.marker(course.p, { icon: flagIcon(), interactive: false, keyboard: false, zIndexOffset: 1000 }).addTo(view.map) : null
}

function zmen(change, fit = false) {
  Object.assign(state, change, { limit: PAGE })
  shown = vyber()
  if ('country' in change) moznosti()
  // Otevřená karta by jinak ukazovala hřiště, které výběru neodpovídá.
  if (state.course && !shown.some((course) => course.id === state.course)) zavri()
  filtry(); seznam(); spendliky()
  if (fit) prizpusob()
  hranice()
  adresa()
}

function ovladani() {
  let timer
  byId('hledat').value = state.q
  byId('hledat').addEventListener('input', (event) => {
    clearTimeout(timer)
    timer = setTimeout(() => zmen({ q: event.target.value.trim() }, true), 200)
  })
  byId('zeme').addEventListener('change', (event) => zmen({ country: event.target.value, region: '' }, true))
  byId('region').addEventListener('change', (event) => zmen({ region: event.target.value }, true))
  byId('razeni').value = state.sort
  byId('razeni').addEventListener('change', (event) => zmen({ sort: event.target.value }))
  for (const chip of document.querySelectorAll('[data-filter]')) {
    chip.addEventListener('click', () => {
      const { filter, value } = chip.dataset
      zmen({ [filter]: state[filter] === value ? '' : value }, filter === 'card')
    })
  }
  const panel = byId('panel-filtru')
  const open = (on) => {
    panel.hidden = !on
    byId('filtry').setAttribute('aria-expanded', String(on))
    if (on) panel.querySelector('[data-close]').focus()
    else byId('filtry').focus()
  }
  byId('filtry').addEventListener('click', () => open(true))
  for (const button of panel.querySelectorAll('[data-close]')) button.addEventListener('click', () => open(false))
  byId('ukaz').addEventListener('click', () => rozbal(true))
  panel.querySelector('[data-reset]').addEventListener('click', () => zmen({ holes: '', card: '', age: '', stars: '' }))
  panel.addEventListener('keydown', (event) => { if (event.key === 'Escape') open(false) })
  byId('prepnout').addEventListener('click', () => rozbal(byId('vysledky').hidden))
  // Úchyt panelu na mobilu: tah nahoru seznam ukáže, tah dolů schová, klepnutí přepne.
  const grip = byId('uchyt')
  let from = null
  grip.addEventListener('pointerdown', (event) => { from = event.clientY; grip.setPointerCapture(event.pointerId) })
  grip.addEventListener('pointercancel', () => { from = null })
  grip.addEventListener('pointerup', (event) => {
    if (from === null) return
    const by = event.clientY - from
    from = null
    rozbal(Math.abs(by) < 10 ? byId('vysledky').hidden : by < 0)
  })
  // Text o původu mapy, logo podkladu a nabídka podkladů zůstávají nad panelem.
  const size = new ResizeObserver(() => document.querySelector('.finder').style.setProperty('--dole', `${zakryto()}px`))
  size.observe(byId('panel'))
  size.observe(byId('karta'))
}

async function start() {
  const [data, marks] = await Promise.all([load('katalog.json'), ratings()])
  cards = Object.fromEntries(data.cards.map((card) => [card.id, card.nameKey ? t(card.nameKey) : card.name]))
  courses = data.courses
  for (const course of courses) course.s = marks[course.id]?.average
  for (const course of courses) course.search = plain([course.n, course.k, course.r, country(course.c)].filter(Boolean).join(' '))
  // Adresu může poslat kdokoli, neznámé hodnoty se zahodí.
  if (!courses.some((course) => course.c === state.country)) state.country = ''
  if (!courses.some((course) => course.c === state.country && course.r === state.region)) state.region = ''
  if (!HOLES[state.holes]) state.holes = ''
  if (!cards[state.card]) state.card = ''
  if (!['ok', 'none'].includes(state.age)) state.age = ''
  if (!['new', ...(enabled ? ['rating'] : [])].includes(state.sort)) state.sort = 'name'
  if (!enabled || !['4', '4.5'].includes(state.stars)) state.stars = ''

  view = zalozMapu(byId('mapa'), { tools: 'topleft' })
  for (const layer of [layers.regions, layers.pins, layers.names]) layer.addTo(view.map)
  shown = vyber()
  moznosti()
  prizpusob()
  view.map.on('zoomend', spendliky)
  view.map.on('moveend', hranice)
  view.onBase(hranice)
  ovladani()
  const wanted = shown.find((course) => course.id === state.course)
  zmen({ course: wanted ? state.course : '' })
  if (wanted) otevri(wanted, !state.country)
  await view.ready()
}
start().catch((error) => {
  console.error(error)
  byId('konec').replaceChildren(el('span', {}, t('load_err')))
})

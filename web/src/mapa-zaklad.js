/** Mapa: podklady, ovládání, praporek a shluky. Používá ji hlavní mapa i regiony. */
import { asset, el, kind, load, settings, store, t } from './spolecne.js'

const L = window.L
const OSM = '&copy; <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a>'
const MAPY = '<a href="https://api.mapy.com/copyright">&copy; Seznam.cz a.s. a další</a>'
const NATURAL = 'Natural Earth, <a href="https://geoportal.cuzk.gov.cz/">ČÚZK</a>, <a href="https://www.nationalarchives.gov.uk/doc/open-government-licence/version/3/">OSNI</a>'

/** Barvy přehledové mapy a barvy regionů nad cizími podklady. */
const OWN = { water: '#123F33', land: '#3E8E5A', dim: '#2F7550', picked: '#7DBB6C', region: '#CBE58F', line: '#123F33' }

const mapyTiles = (set) =>
  `https://api.mapy.com/v1/maptiles/${set}/256/{z}/{x}/{y}?apikey=${encodeURIComponent(settings.mapyKey)}`

/** Podklady bez klíče v `web/config.json` se v nabídce vůbec neobjeví. */
const BASES = {
  own: { name: () => t('bm_own'), own: true },
  ...(settings.mapyKey ? {
    mapy: { name: () => 'Mapy.com', logo: 'mapy', url: mapyTiles('basic'), options: { maxZoom: 19, attribution: MAPY } },
  } : {}),
  osm: { name: () => 'OpenStreetMap', url: 'https://tile.openstreetmap.org/{z}/{x}/{y}.png', options: { maxZoom: 19, attribution: OSM } },
  ...(settings.googleKey ? { google: { name: () => 'Google', logo: 'google', google: true } } : {}),
  ...(settings.mapyKey ? {
    aerial: { name: () => `${t('bm_aerial')} (Mapy.com)`, logo: 'mapy', url: mapyTiles('aerial'), options: { maxZoom: 19, maxNativeZoom: 13, attribution: MAPY } },
  } : {}),
}

/** Dlaždice Google potřebují nejdřív relaci a k výřezu i text o původu dat. */
async function googleLayer(map) {
  const key = encodeURIComponent(settings.googleKey)
  const response = await fetch(`https://tile.googleapis.com/v1/createSession?key=${key}`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ mapType: 'roadmap', language: settings.locale, region: 'CZ' }),
  })
  if (!response.ok) throw new Error(`Google: ${response.status}`)
  const { session } = await response.json()
  const layer = L.tileLayer(`https://tile.googleapis.com/v1/2dtiles/{z}/{x}/{y}?session=${session}&key=${key}`, { maxZoom: 20 })
  let text = ''
  const credit = async () => {
    const b = map.getBounds()
    const query = new URLSearchParams({ session, key: settings.googleKey, zoom: Math.round(map.getZoom()), north: b.getNorth(), south: b.getSouth(), east: b.getEast(), west: b.getWest() })
    const answer = await fetch(`https://tile.googleapis.com/tile/v1/viewport?${query}`).then((r) => (r.ok ? r.json() : null)).catch(() => null)
    if (!answer?.copyright || !map.hasLayer(layer)) return
    map.attributionControl.removeAttribution(text)
    text = el('span', {}, answer.copyright).innerHTML
    map.attributionControl.addAttribution(text)
  }
  layer.on('add', () => { map.on('moveend', credit); credit() })
  layer.on('remove', () => { map.off('moveend', credit); map.attributionControl.removeAttribution(text) })
  return layer
}

/** Plochý seznam [lon, lat, …] na body Leafletu. */
function points(ring, unit) {
  const out = []
  for (let i = 0; i < ring.length; i += 2) out.push([ring[i + 1] / unit, ring[i] / unit])
  return out
}
export const outline = (polygons, unit) => polygons.map((polygon) => polygon.map((ring) => points(ring, unit)))

const icon = (path) => `<svg aria-hidden="true" width="24" height="24" viewBox="0 0 24 24" fill="none" stroke="#10241B" stroke-width="2.4" stroke-linejoin="round"><path d="${path}"/></svg>`

export function zalozMapu(node, { onWhole, tools: position = 'topright' } = {}) {
  const map = L.map(node, {
    zoomControl: false, minZoom: 3, maxZoom: 19, zoomSnap: 0.25, zoomDelta: 1, wheelPxPerZoomLevel: 90,
    maxBounds: [[-65, -200], [84, 200]], maxBoundsViscosity: 0.8, preferCanvas: true,
  })
  map.attributionControl.setPrefix(false)
  map.createPane('land').style.zIndex = 210
  map.createPane('regions').style.zIndex = 300
  map.createPane('names').style.zIndex = 550

  const state = { base: '', layer: null, land: null, listeners: [], logo: null, countries: new Map() }
  const api = { map, countries: state.countries, colours: OWN, isOwn: () => state.base === 'own', onBase: (fn) => state.listeners.push(fn) }

  async function setBase(id) {
    const base = BASES[id]
    const previous = state.layer
    state.base = id
    node.classList.toggle('light', !base.own && id !== 'aerial')
    node.style.setProperty('--water', base.own ? OWN.water : '#DDE6E1')
    if (previous) map.removeLayer(previous)
    state.layer = null
    state.logo?.remove()
    try {
      let layer
      if (base.own) {
        state.land ??= load('geo/zeme.json').then((countries) => {
          const renderer = L.canvas({ pane: 'land', padding: 0.4 })
          return L.layerGroup(
            countries.map((country) => {
              const layer = L.polygon(outline(country.p, 100), {
                pane: 'land', renderer, interactive: false, color: OWN.line, weight: 1.2, fillColor: OWN.land, fillOpacity: 1,
              })
              state.countries.set(country.c, layer)
              return layer
            }),
            { attribution: `${t('outlines')}: ${NATURAL}` },
          )
        })
        layer = await state.land
      } else {
        layer = base.google ? await googleLayer(map) : L.tileLayer(base.url, base.options)
      }
      // Během čekání mohl člověk přepnout jinam.
      if (state.base !== id) return
      state.layer = layer.addTo(map)
      if (base.logo) state.logo = logo(base.logo).addTo(map)
    } catch (error) {
      console.error(error)
      if (id !== 'own' && state.base === id) {
        setBase('own')
        panel.querySelector('input[value=own]').checked = true
        return
      }
    }
    for (const listener of state.listeners) listener()
  }

  const logo = (which) => {
    const control = L.control({ position: 'bottomleft' })
    control.onAdd = () => {
      const box = el('div', { className: 'maplogo' })
      if (which === 'mapy') {
        box.append(el('a', { href: 'https://mapy.com/', target: '_blank', rel: 'noopener' }, el('img', { src: 'https://api.mapy.com/img/api/logo.svg', alt: 'Mapy.com' })))
      } else {
        box.append(el('b', { translate: false }, 'Google Maps'))
      }
      return box
    }
    return control
  }

  const button = (label, path, action) => {
    const node = el('button', { type: 'button', className: 'icon', title: label, ariaLabel: label })
    node.innerHTML = icon(path)
    node.addEventListener('click', action)
    return node
  }
  const panel = el('div', { className: 'layers', hidden: true }, el('strong', {}, t('basemap')))
  const saved = store.get('base', 'own')
  const start = BASES[saved] ? saved : 'own'
  for (const [id, base] of Object.entries(BASES)) {
    const input = el('input', { type: 'radio', name: 'podklad', value: id, checked: id === start })
    input.addEventListener('change', () => { store.set('base', id); setBase(id) })
    panel.append(el('label', {}, input, base.name()))
  }
  const borders = el('input', { type: 'checkbox', checked: store.get('borders', true) })
  borders.addEventListener('change', () => {
    store.set('borders', borders.checked)
    for (const listener of state.listeners) listener()
  })
  panel.append(el('label', { className: 'line' }, borders, t('borders')))
  api.borders = () => borders.checked

  const layers = button(t('basemap'), 'm12 3 9 5-9 5-9-5zM3 12.500l9 5 9-5M3 17l9 5 9-5', () => toggle(panel.hidden))
  layers.setAttribute('aria-expanded', 'false')
  const toggle = (open) => {
    panel.hidden = !open
    panel.style.setProperty('--room', `${node.clientHeight - 32}px`)
    layers.setAttribute('aria-expanded', String(open))
  }
  const tools = L.control({ position })
  tools.onAdd = () => {
    const box = el('div', { className: 'tools' },
      button(t('zoom_in'), 'M12 4v16M4 12h16', () => map.zoomIn(1)),
      button(t('zoom_out'), 'M4 12h16', () => map.zoomOut(1)), layers)
    if (onWhole) box.append(button(t('whole'), 'M4 9V4h5M15 4h5v5M20 15v5h-5M9 20H4v-5', onWhole))
    box.append(panel)
    L.DomEvent.disableClickPropagation(box)
    L.DomEvent.disableScrollPropagation(box)
    return box
  }
  tools.addTo(map)
  node.addEventListener('keydown', (event) => {
    if (event.key === 'Escape' && !panel.hidden) { toggle(false); layers.focus() }
  })
  map.on('click', () => toggle(false))

  api.ready = () => setBase(start)
  return api
}

/** Panel má na mobilu úchyt: tah nahoru ho zvětší, tah dolů schová seznam, klepnutí přepne. */
export function zalozPanel(panel, grip, onResize = () => {}) {
  let size = 1
  const resize = (next) => {
    size = Math.max(0, Math.min(2, next))
    onResize(size > 0)
    panel.classList.toggle('low', size === 0)
    panel.classList.toggle('high', size === 2)
  }
  let from = null
  grip.addEventListener('pointerdown', (event) => { from = event.clientY; grip.setPointerCapture(event.pointerId) })
  grip.addEventListener('pointercancel', () => { from = null })
  grip.addEventListener('pointerup', (event) => {
    if (from === null) return
    const by = event.clientY - from
    from = null
    if (Math.abs(by) < 10) resize(size === 1 ? 0 : 1)
    else resize(size + (by < 0 ? 1 : -1))
  })
  return {
    /** Schovaný seznam znovu ukáže, zvětšený nechá být. */
    show: () => { if (size === 0) resize(1) },
    hide: () => resize(0),
  }
}

/** Čím víc hřišť, tím světlejší plocha. */
export const shade = (share) => {
  const [a, b] = [[78, 152, 98], [203, 229, 143]]
  return `rgb(${a.map((from, i) => Math.round(from + (b[i] - from) * Math.sqrt(share))).join()})`
}
export const tally = (list, key) => {
  const out = new Map()
  for (const item of list) if (item[key]) out.set(item[key], (out.get(item[key]) ?? 0) + 1)
  return out
}
/** Výřez Evropy, kterým mapa začíná. */
export const europe = (narrow) => L.latLngBounds([[36, -11], [narrow ? 60 : 64, narrow ? 24 : 30]])

/** Jména regionů: bez „Kraj“ a „kraj“, na mapě by se nevešla. */
export const shortName = (name) => name.replace(/^Kraj | kraj$/g, '').replace('Hlavní město ', '')

/** Těžiště největší části regionu, kam patří popisek. */
export function centre(region) {
  const ring = region.p[0][0]
  let [area, x, y] = [0, 0, 0]
  for (let i = 0; i < ring.length; i += 2) {
    const j = (i + 2) % ring.length
    const cross = ring[i] * ring[j + 1] - ring[j] * ring[i + 1]
    area += cross; x += (ring[i] + ring[j]) * cross; y += (ring[i + 1] + ring[j + 1]) * cross
  }
  return [y / (3 * area) / 1000, x / (3 * area) / 1000]
}

export function pin(holes, { size = 20, played = false } = {}) {
  return L.divIcon({ className: `pin ${kind(holes)}${played ? ' played' : ''}`, iconSize: [size, size] })
}

const COLOUR = { j9: '#5CC8FF', j27: '#FF8A5B' }
export const pinSize = (n) => (n === 1 ? 20 : Math.min(56, 30 + Math.sqrt(n) * 4))

/** Shluk: počet hřišť a kolem prstenec s podílem devítek a velkých areálů. */
export function clusterIcon(courses) {
  const size = pinSize(courses.length)
  const share = (name) => (courses.filter((course) => kind(course.h) === name).length / courses.length) * 360
  const a = share('j9')
  const b = a + share('j27')
  const inner = 100 - 1000 / size
  const icon = L.divIcon({ className: 'pin', iconSize: [size, size], html: String(courses.length) })
  const create = icon.createIcon
  icon.createIcon = function (old) {
    const node = create.call(this, old)
    node.style.background = `radial-gradient(closest-side,#fff ${inner.toFixed(0)}%,transparent ${(inner + 3).toFixed(0)}%),conic-gradient(${COLOUR.j9} 0deg ${a}deg,${COLOUR.j27} ${a}deg ${b}deg,#fff ${b}deg)`
    return node
  }
  return icon
}

/** Mřížka pro hledání sousedů: bez ní by se porovnávalo každé hřiště s každým. */
function mrizka(size) {
  const cells = new Map()
  const cell = (at) => [Math.floor(at.x / size), Math.floor(at.y / size)]
  return {
    add(item, at) {
      const key = cell(at).join()
      if (!cells.has(key)) cells.set(key, new Set())
      cells.get(key).add(item)
    },
    remove: (item, at) => cells.get(cell(at).join())?.delete(item),
    near(at) {
      const [x, y] = cell(at)
      const out = []
      for (let i = x - 1; i <= x + 1; i++) for (let j = y - 1; j <= y + 1; j++) out.push(...(cells.get(`${i},${j}`) ?? []))
      return out
    },
  }
}

/** Shluky hřišť při daném přiblížení: blízká spojí a pak i to, co by se po vykreslení překrývalo. */
export function shluky(map, courses, zoom) {
  const groups = []
  const seeds = mrizka(42)
  for (const course of courses) {
    if (!course.p) continue
    const at = map.project(course.p, zoom)
    const near = zoom < 15 && seeds.near(at).find((group) => Math.abs(group.seed.x - at.x) < 42 && Math.abs(group.seed.y - at.y) < 42)
    if (near) { near.list.push(course); near.sum = near.sum.add(at); continue }
    const group = { seed: at, sum: at, list: [course] }
    groups.push(group)
    seeds.add(group, at)
  }
  for (const group of groups) group.at = group.sum.divideBy(group.list.length)
  if (zoom >= 15) return groups
  const alive = new Set(groups)
  const grid = mrizka(pinSize(Infinity))
  for (const group of groups) grid.add(group, group.at)
  const queue = [...groups]
  while (queue.length > 0) {
    const group = queue.pop()
    if (!alive.has(group)) continue
    const other = grid.near(group.at).find((item) => item !== group && item.at.distanceTo(group.at) < (pinSize(item.list.length) + pinSize(group.list.length)) / 2)
    if (!other) continue
    alive.delete(other)
    grid.remove(other, other.at)
    grid.remove(group, group.at)
    group.list.push(...other.list)
    group.sum = group.sum.add(other.sum)
    group.at = group.sum.divideBy(group.list.length)
    grid.add(group, group.at)
    queue.push(group)
  }
  return [...alive]
}

/** Výběr značky myší, dotykem i klávesou. Leaflet klávesy sám na kliknutí nepřevádí. */
export function onPick(marker, action) {
  marker.on('click', action)
  marker.on('keydown', ({ originalEvent }) => {
    if (originalEvent.key !== 'Enter' && originalEvent.key !== ' ') return
    originalEvent.preventDefault()
    action()
  })
}

export const flagIcon = () => L.divIcon({
  className: 'flagpin', iconSize: [44, 58], iconAnchor: [10, 53],
  html: '<svg aria-hidden="true" width="44" height="58" viewBox="0 0 44 58"><ellipse cx="10" cy="53" rx="9" ry="4" fill="#0B2A20"/><path d="M10 4v49" stroke="#fff" stroke-width="3.5"/><path d="M11 4 40 14 11 25z" fill="#FFD21F" stroke="#10241B" stroke-width="1.8" stroke-linejoin="round"/></svg>',
})
export { L, asset }

/** Regiony: mapa a panel, kterým se prochází od zemí přes regiony ke hřištím. */
import { count, decimal, el, load, page, played, settings, star, t, togglePlayed } from './spolecne.js'
import { enabled, onAccount, ratings } from './ucet.js'
import { clusterIcon, L, onPick, outline, pin, shluky, zalozMapu } from './mapa-zaklad.js'

const { country, region, links } = settings
const byId = (id) => document.getElementById(id)
const narrow = matchMedia('(max-width: 760px)')
const plain = (text) => text.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase()
const countryPage = (code) => page(`regions/${code.toLowerCase()}/`)

/* ---------- panel ---------- */
const search = byId('hledat')
search?.addEventListener('input', () => {
  const words = plain(search.value).split(/\s+/).filter(Boolean)
  let shown = 0
  for (const row of document.querySelectorAll('.places li')) {
    const text = plain(row.textContent)
    row.hidden = !words.every((word) => text.includes(word))
    if (!row.hidden) shown++
  }
  byId('konec').hidden = shown > 0
})

// Úchyt na mobilu: tah nahoru panel zvětší, tah dolů schová seznam, klepnutí přepne.
const panel = byId('panel')
const sizes = ['low', '', 'high']
let size = 1
const resize = (next) => {
  size = Math.max(0, Math.min(2, next))
  panel.classList.toggle('low', sizes[size] === 'low')
  panel.classList.toggle('high', sizes[size] === 'high')
}
let from = null
const grip = byId('uchyt')
grip.addEventListener('pointerdown', (event) => { from = event.clientY; grip.setPointerCapture(event.pointerId) })
grip.addEventListener('pointercancel', () => { from = null })
grip.addEventListener('pointerup', (event) => {
  if (from === null) return
  const by = event.clientY - from
  from = null
  if (Math.abs(by) < 10) resize(size === 1 ? 0 : 1)
  else resize(size + (by < 0 ? 1 : -1))
})
new ResizeObserver(() => document.querySelector('.finder').style.setProperty('--dole', `${narrow.matches ? panel.offsetHeight : 0}px`)).observe(panel)

/** Seznam v HTML má jen odkazy, praporky a známky k nim přidá až skript. */
const flags = [...document.querySelectorAll('.places.own li')].map((row) => {
  const link = row.querySelector('a')
  const flag = el('button', { type: 'button', className: 'flag', ariaLabel: `${t('played')}: ${link.firstChild.textContent}` })
  flag.dataset.played = link.getAttribute('href').match(/course\/([^/]+)\//)[1]
  flag.innerHTML = '<svg aria-hidden="true" width="26" height="28" viewBox="0 0 26 28"><path d="M6 2v24" stroke="#10241B" stroke-width="2.5" stroke-linecap="round"/><path class="cloth" d="M7 3 23 8.500 7 14z" stroke="#10241B" stroke-width="1.5" stroke-linejoin="round"/></svg>'
  flag.addEventListener('click', () => { togglePlayed(flag.dataset.played); odehrana() })
  row.prepend(flag)
  return flag
})
let redraw = () => {}
function odehrana() {
  const mine = played()
  for (const flag of flags) flag.setAttribute('aria-pressed', String(Boolean(mine[flag.dataset.played])))
  redraw()
}
odehrana()
addEventListener('fsgc-played', odehrana)

if (enabled && flags.length > 0) {
  onAccount((me) => { byId('odehrano-text').textContent = t(me ? 'played_acc' : 'played_note') })
  ratings().then((marks) => {
    for (const flag of flags) {
      const mark = marks[flag.dataset.played]
      if (mark) flag.parentElement.append(el('span', { className: 'mark-n' }, star(), ` ${decimal(mark.average)}`))
    }
  })
}

/* ---------- mapa ---------- */
/** Čím víc hřišť, tím světlejší plocha. */
const shade = (share) => {
  const [a, b] = [[78, 152, 98], [203, 229, 143]]
  return `rgb(${a.map((from, i) => Math.round(from + (b[i] - from) * Math.sqrt(share))).join()})`
}
const tally = (list, key) => {
  const out = new Map()
  for (const item of list) if (item[key]) out.set(item[key], (out.get(item[key]) ?? 0) + 1)
  return out
}

async function mapa() {
  const [{ courses }, shapes] = await Promise.all([load('katalog.json'), load(settings.links ? 'geo/regiony.json' : 'geo/zeme.json')])
  const world = !links
  const shown = courses.filter((course) => course.p && (world || ((course.c ?? '') === country && (!region || course.r === region))))
  const numbers = world ? tally(courses, 'c') : tally(courses.filter((course) => course.c === country), 'r')
  const max = Math.max(1, ...numbers.values())
  const names = new Intl.DisplayNames([settings.locale], { type: 'region' })
  const areas = world
    ? shapes.map((shape) => ({ key: shape.c, p: shape.p, unit: 100, name: numbers.has(shape.c) ? names.of(shape.c) : '', to: numbers.has(shape.c) && countryPage(shape.c) }))
    : (shapes[country] ?? []).map((shape) => ({ key: shape.n, p: shape.p, unit: 1000, name: shape.n, to: links[shape.n] && `${countryPage(country)}${links[shape.n]}/` }))

  const view = zalozMapu(byId('mapa'), { tools: narrow.matches ? 'topright' : 'topleft', onWhole: () => cela() })
  const { map, colours } = view
  const renderer = L.canvas({ pane: 'regions', padding: 0.4 })
  const layers = areas.filter((area) => area.to || !world).map((area) => {
    const layer = L.polygon(outline(area.p, area.unit), { renderer, pane: 'regions', interactive: Boolean(area.to) && area.key !== region })
    if (area.to && area.key !== region) {
      layer.on('click', () => { location.href = area.to })
      layer.bindTooltip(`${area.name}: ${count('courses', numbers.get(area.key))}`, { sticky: true })
    }
    return { area, layer: layer.addTo(map) }
  })
  const target = layers.filter(({ area }) => (region ? area.key === region : area.to)).map(({ layer }) => layer)
  const bounds = world ? L.latLngBounds([[36, -11], [narrow.matches ? 60 : 64, narrow.matches ? 24 : 30]])
    : target.length > 0 ? L.featureGroup(target).getBounds()
      : shown.length > 0 ? L.latLngBounds(shown.map((course) => course.p)).pad(0.2) : L.latLngBounds([[36, -11], [64, 30]])
  /** Celý výběr tak, aby ho nezakryl panel ani tlačítka. */
  const cela = () => map.fitBounds(bounds, {
    ...(narrow.matches ? { paddingTopLeft: [14, 14], paddingBottomRight: [60, panel.offsetHeight + 14] } : { paddingTopLeft: [76, 20], paddingBottomRight: [panel.offsetWidth + 40, 30] }),
    maxZoom: 12,
  })
  cela()

  const pins = L.layerGroup().addTo(map)
  let groups = []
  const vykresli = () => {
    const visible = map.getBounds().pad(0.25)
    const mine = played()
    for (const group of groups) {
      group.place ??= map.unproject(group.at, map.getZoom())
      if (!visible.contains(group.place)) continue
      const [first] = group.list
      const one = group.list.length === 1
      if (!group.marker) {
        const text = one ? `${first.n}, ${count('holes', first.h)}` : count('courses', group.list.length)
        group.marker = L.marker(group.place, { icon: one ? pin(first.h) : clusterIcon(group.list), title: text, alt: text, riseOnHover: true })
        onPick(group.marker, () => otevri(group))
      }
      if (one) group.marker.setIcon(pin(first.h, { size: mine[first.id] ? 24 : 20, played: mine[first.id] }))
      pins.addLayer(group.marker)
    }
  }
  const spendliky = () => {
    pins.clearLayers()
    groups = shluky(map, shown, map.getZoom())
    vykresli()
  }
  function otevri({ list }) {
    const box = L.latLngBounds(list.map((course) => course.p))
    // Hřiště jednoho areálu mívají stejnou polohu, tam přiblížení nepomůže.
    if (list.length === 1 || map.getZoom() >= 14.5 || box.getNorthEast().distanceTo(box.getSouthWest()) < 60) {
      location.href = page(`course/${list[0].id}/`)
      return
    }
    map.fitBounds(box, {
      ...(narrow.matches ? { paddingTopLeft: [30, 30], paddingBottomRight: [60, panel.offsetHeight + 20] } : { paddingTopLeft: [80, 50], paddingBottomRight: [panel.offsetWidth + 50, 50] }),
      maxZoom: 15,
    })
    map.getContainer().focus({ preventScroll: true })
  }
  map.on('zoomend', spendliky)
  map.on('moveend', vykresli)
  redraw = vykresli
  spendliky()

  view.onBase(() => {
    const own = view.isOwn()
    for (const { area, layer } of layers) {
      const picked = area.key === region
      layer.setStyle({
        color: own ? colours.line : '#7A5C8A', weight: view.borders() || picked ? 1.2 : 0,
        fillColor: picked ? colours.region : area.to ? (own ? (region ? colours.picked : shade(numbers.get(area.key) / max)) : colours.land) : colours.dim,
        fillOpacity: own ? 1 : picked ? 0.45 : 0.08,
      })
      if (picked) layer.bringToFront()
    }
  })
  await view.ready()
}
mapa().catch((error) => {
  console.error(error)
})

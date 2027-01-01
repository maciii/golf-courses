/** Země a region: pokračování hlavní mapy, panelem se prochází přes regiony ke hřištím. */
import { count, decimal, el, load, page, played, settings, star, t, togglePlayed } from './spolecne.js'
import { enabled, onAccount, ratings } from './ucet.js'
import { clusterIcon, europe, L, onPick, outline, pin, shade, shluky, tally, zalozMapu, zalozPanel } from './mapa-zaklad.js'

const { country, region, links } = settings
const byId = (id) => document.getElementById(id)
const narrow = matchMedia('(max-width: 760px)')
const plain = (text) => text.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase()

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

const panel = byId('panel')
zalozPanel(panel, byId('uchyt'))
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
async function mapa() {
  const [{ courses }, shapes] = await Promise.all([load('katalog.json'), load('geo/regiony.json')])
  const shown = courses.filter((course) => course.p && (course.c ?? '') === country && (!region || course.r === region))
  const numbers = tally(courses.filter((course) => course.c === country), 'r')
  const max = Math.max(1, ...numbers.values())
  const areas = (shapes[country] ?? []).map((shape) => ({ key: shape.n, p: shape.p, to: links[shape.n] && page(`regions/${country.toLowerCase()}/${links[shape.n]}/`) }))

  const view = zalozMapu(byId('mapa'), { tools: narrow.matches ? 'topright' : 'topleft', onWhole: () => cela() })
  const { map, colours } = view
  const renderer = L.canvas({ pane: 'regions', padding: 0.4 })
  const layers = areas.map((area) => {
    const layer = L.polygon(outline(area.p, 1000), { renderer, pane: 'regions', interactive: Boolean(area.to) && area.key !== region })
    if (area.to && area.key !== region) {
      layer.on('click', () => { location.href = area.to })
      layer.bindTooltip(`${area.key}: ${count('courses', numbers.get(area.key))}`, { sticky: true })
    }
    return { area, layer: layer.addTo(map) }
  })
  const target = layers.filter(({ area }) => (region ? area.key === region : area.to)).map(({ layer }) => layer)
  const area = target.length > 0 ? L.featureGroup(target).getBounds() : null
  // Aljaška sahá za 180. poledník, její obrys by oddálil mapu na celý svět. Tam rozhodují hřiště.
  const around = area && area.getWest() < -170 && area.getEast() > 170
  const bounds = area && !(around && shown.length > 0) ? area
    : shown.length > 0 ? L.latLngBounds(shown.map((course) => course.p)).pad(0.2) : europe(narrow.matches)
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
        const text = one ? [first.n, first.h && count('holes', first.h)].filter(Boolean).join(', ') : count('courses', group.list.length)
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

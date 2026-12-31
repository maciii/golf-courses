/** Stránka země a regionu: mapa s regiony a zaškrtávání odehraných hřišť. */
import { el, load, page, played, settings, store, t } from './spolecne.js'
import { L, onPick, outline, pin, zalozMapu } from './mapa-zaklad.js'

const { country, region, links } = settings
const flags = [...document.querySelectorAll('[data-played]')]
let markers = new Map()

function prekresli() {
  const mine = played()
  for (const flag of flags) flag.setAttribute('aria-pressed', String(Boolean(mine[flag.dataset.played])))
  document.getElementById('odehrano').textContent = flags.filter((flag) => mine[flag.dataset.played]).length
  for (const [id, { marker, course }] of markers) {
    marker.setIcon(pin(course.h, { size: mine[id] ? 22 : 16, played: mine[id] }))
    marker.setZIndexOffset(mine[id] ? 500 : 0)
  }
}
for (const flag of flags) {
  flag.addEventListener('click', () => {
    const mine = played()
    if (mine[flag.dataset.played]) delete mine[flag.dataset.played]
    else mine[flag.dataset.played] = 1
    store.set('played', mine)
    prekresli()
  })
}
prekresli()

async function mapa() {
  const [{ courses }, regions] = await Promise.all([load('katalog.json'), load('geo/regiony.json')])
  const own = courses.filter((course) => (course.c ?? '') === country && course.p)
  const shapes = regions[country] ?? []
  let bounds
  const view = zalozMapu(document.getElementById('mapa'), {
    onWhole: () => cela(),
  })
  const { map, colours } = view
  const renderer = L.svg({ pane: 'regions', padding: 0.4 })
  const layers = shapes.map((shape) => {
    const layer = L.polygon(outline(shape.p, 1000), { renderer, pane: 'regions', interactive: Boolean(links[shape.n]) })
    layer.on('click', () => { location.href = page(`regions/${country.toLowerCase()}/${links[shape.n]}/`) })
    if (links[shape.n]) layer.bindTooltip(shape.n, { sticky: true })
    return { shape, layer: layer.addTo(map) }
  })
  const used = layers.filter(({ shape }) => links[shape.n])
  bounds = used.length > 0 ? L.featureGroup(used.map(({ layer }) => layer)).getBounds() : L.latLngBounds(own.map((course) => course.p)).pad(0.2)
  // Vpravo jsou tlačítka mapy, na úzké obrazovce by zakryla kus země.
  const cela = () => map.fitBounds(bounds, { paddingTopLeft: [14, 14], paddingBottomRight: [map.getSize().x < 600 ? 64 : 14, 30], maxZoom: 12 })
  cela()

  view.onBase(() => {
    const ownBase = view.isOwn()
    const line = ownBase ? colours.line : '#7A5C8A'
    for (const { shape, layer } of layers) {
      const picked = shape.n === region
      layer.setStyle({
        color: line, weight: view.borders() || picked ? 1.5 : 0,
        fillColor: picked ? colours.region : links[shape.n] ? (ownBase ? colours.picked : colours.land) : colours.dim,
        fillOpacity: ownBase ? 1 : picked ? 0.45 : 0.08,
      })
      if (picked) layer.bringToFront()
    }
  })
  for (const course of own) {
    const marker = L.marker(course.p, { icon: pin(course.h, { size: 16 }), title: course.n, alt: course.n, riseOnHover: true })
    onPick(marker, () => { location.href = page(`course/${course.id}/`) })
    markers.set(course.id, { marker: marker.addTo(map), course })
  }
  prekresli()
  await view.ready()
}
if (document.getElementById('mapa')) mapa().catch(console.error)

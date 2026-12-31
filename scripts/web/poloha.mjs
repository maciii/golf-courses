/** Obrázek regionu s praporkem pro hřiště, které nemá fotku. Je v něm jen mapa bez textu, proto stačí jeden pro všechny jazyky. */
const mercator = (lat) => (Math.log(Math.tan(Math.PI / 4 + (lat * Math.PI) / 360)) * 180) / Math.PI
const cache = new Map()

/** Obrys regionu jako cesta SVG v Mercatorově zobrazení, i s rozměrem hlavní části. */
function tvar(region) {
  if (cache.has(region)) return cache.get(region)
  const box = [Infinity, Infinity, -Infinity, -Infinity]
  const path = region.p
    .map((polygon, first) =>
      polygon.map((ring) => {
        let d = ''
        for (let i = 0; i < ring.length; i += 2) {
          const x = ring[i] / 1000
          const y = -mercator(ring[i + 1] / 1000)
          if (first === 0) {
            box[0] = Math.min(box[0], x); box[1] = Math.min(box[1], y)
            box[2] = Math.max(box[2], x); box[3] = Math.max(box[3], y)
          }
          d += `${i ? 'L' : 'M'}${x.toFixed(2)} ${y.toFixed(2)}`
        }
        return `${d}Z`
      }).join(''),
    ).join('')
  cache.set(region, { path, box })
  return cache.get(region)
}

export function obrazekPolohy({ regions }, course) {
  const all = regions[course.country]
  const own = all?.find((region) => region.n === course.region)
  if (!own || !course.located) return ''
  const { box } = tvar(own)
  const height = Math.max(box[3] - box[1], (box[2] - box[0]) / 3) * 1.35
  const width = height * 4
  const x = course.lon
  const y = -mercator(course.lat)
  const view = [x - width / 2, y - height * 0.55, width, height]
  const near = all.filter((region) => {
    const b = tvar(region).box
    return b[2] > view[0] && b[0] < view[0] + width && b[3] > view[1] && b[1] < view[1] + height
  })
  const scale = height / 340
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="${view.map((n) => n.toFixed(3)).join(' ')}" preserveAspectRatio="xMidYMid slice"><style>.land,.own{stroke:#123F33;stroke-width:1.5;vector-effect:non-scaling-stroke;stroke-linejoin:round;fill:#2F7550}.own{fill:#CBE58F}</style><path class="land" d="${near.filter((region) => region !== own).map((region) => tvar(region).path).join('')}"/><path class="own" d="${tvar(own).path}"/><g transform="translate(${x.toFixed(4)} ${y.toFixed(4)}) scale(${scale.toFixed(5)}) translate(-10 -53)"><ellipse cx="10" cy="53" rx="9" ry="4" fill="#0B2A20"/><path d="M10 4v49" stroke="#10241B" stroke-width="3.5"/><path d="M11 4 40 14 11 25z" fill="#FFD21F" stroke="#10241B" stroke-width="1.8" stroke-linejoin="round"/></g></svg>`
}

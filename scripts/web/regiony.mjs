/**
 * Přiřazení regionu podle polohy.
 *
 * Region zapsaný u hřiště má vždy přednost. Tenhle dopočet je jen pro web:
 * do `course/<id>.json` ani do rejstříku pro aplikaci se nezapisuje.
 */

/** Leží bod uvnitř obrysu? Obrys je plochý seznam [lon, lat, …] v tisícinách stupně. */
function inside(ring, x, y) {
  let hit = false
  for (let i = 0, j = ring.length - 2; i < ring.length; j = i, i += 2) {
    const [ax, ay, bx, by] = [ring[i], ring[i + 1], ring[j], ring[j + 1]]
    if (ay > y !== by > y && x < ((bx - ax) * (y - ay)) / (by - ay) + ax) hit = !hit
  }
  return hit
}

/** Vzdálenost bodu od úsečky, v tisícinách stupně zeměpisné šířky. */
function distance(ring, x, y, scale) {
  let best = Infinity
  for (let i = 0, j = ring.length - 2; i < ring.length; j = i, i += 2) {
    const ax = (ring[j] - x) * scale
    const ay = ring[j + 1] - y
    const dx = (ring[i] - x) * scale - ax
    const dy = ring[i + 1] - y - ay
    const length = dx * dx + dy * dy
    const t = length ? Math.max(0, Math.min(1, -(ax * dx + ay * dy) / length)) : 0
    best = Math.min(best, Math.hypot(ax + t * dx, ay + t * dy))
  }
  return best
}

/**
 * Hledá jen v zemi, kterou má hřiště zapsanou. U pobřeží a hranic obrysy
 * nesedí na metry, proto se bere i nejbližší region do čtyř desetin stupně.
 */
export function najdiRegion(regions, country, lon, lat) {
  const x = lon * 1000
  const y = lat * 1000
  const scale = Math.cos((lat * Math.PI) / 180)
  let nearest = ''
  let best = 400
  for (const region of regions[country] ?? []) {
    for (const [outer, ...holes] of region.p) {
      if (inside(outer, x, y) && !holes.some((hole) => inside(hole, x, y))) return region.n
      const d = distance(outer, x, y, scale)
      if (d < best) [best, nearest] = [d, region.n]
    }
  }
  return nearest
}

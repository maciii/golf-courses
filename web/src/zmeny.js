/**
 * Pravidla pro návrhy oprav. Používá je formulář v prohlížeči i server,
 * takže server odmítne přesně to, co by formulář neměl pustit.
 *
 * Změna je dvojice cesta a hodnota: `tees/yellow/men/courseRating`: 71.8,
 * `loops/forest/yellow//slopeRating`: 131, `lat`: 49.93, `contact/web`: 'https://…'.
 */
export const CONTACT = ['web', 'phone', 'email']
export const TEXT = { name: 120, source: 500, short: 200 }

const RATING = ['courseRating', 'slopeRating']

function tees(course) {
  if (course.loops?.some((loop) => loop.tees?.length > 0)) {
    return course.loops.flatMap((loop) =>
      (loop.tees ?? []).map((tee) => ({ tee, loop, key: `loops/${loop.id}/${tee.id}`, holes: tee.holeCount ?? loop.holeCount })))
  }
  return (course.tees ?? []).map((tee) => ({ tee, loop: null, key: `tees/${tee.id}`, holes: tee.holeCount ?? course.holeCount }))
}

/** Všechny normy, které jde na hřišti opravit. Bez `ratings` nevíme, pro koho norma platí. */
export function normy(course) {
  return tees(course).flatMap(({ tee, loop, key, holes }) =>
    (tee.ratings ? ['men', 'women'] : ['']).map((sex) => {
      const own = sex ? tee.ratings[sex] : tee
      return {
        key: `${key}/${sex}`, tee: tee.name, loop: loop?.name ?? '', sex, holes: own?.holeCount ?? holes,
        courseRating: own?.courseRating, slopeRating: own?.slopeRating,
      }
    }))
}

/** Dosavadní hodnoty všech polí, která umíme změnit. */
export function hodnoty(course) {
  const out = { lat: course.lat, lon: course.lon }
  for (const name of CONTACT) out[`contact/${name}`] = course.contact?.[name]
  for (const norma of normy(course)) for (const name of RATING) out[`${norma.key}/${name}`] = norma[name]
  return out
}

const isUrl = (text) => {
  try {
    return ['http:', 'https:'].includes(new URL(text).protocol)
  } catch {
    return false
  }
}
const CONTACT_CHECK = {
  web: isUrl,
  email: (text) => /^[^\s@<>"]+@[^\s@<>"]+\.[^\s@<>"]+$/.test(text),
  phone: (text) => /^\+?[\d ()/.-]{6,30}$/.test(text),
}

/** Kódy toho, co na změnách nesedí. Prázdné pole znamená v pořádku. */
export function chyby(course, changes) {
  const before = hodnoty(course)
  const entries = Object.entries(changes)
  const found = new Set()
  if (!entries.some(([key, value]) => value !== before[key])) found.add('nothing')
  for (const [key, value] of entries) {
    if (!Object.hasOwn(before, key)) { found.add('unknown'); continue }
    const name = key.split('/').at(-1)
    if (key.startsWith('contact/')) {
      if (typeof value !== 'string' || value.length > TEXT.short || !CONTACT_CHECK[name](value)) found.add('contact')
    } else if (typeof value !== 'number' || !Number.isFinite(value)) {
      found.add(name === 'lat' || name === 'lon' ? 'location' : 'range')
    }
  }
  if (found.has('unknown')) return [...found]

  const after = { ...before, ...changes }
  if ('lat' in changes || 'lon' in changes) {
    const { lat, lon } = after
    if (!(Math.abs(lat) <= 90 && Math.abs(lon) <= 180) || (lat === 0 && lon === 0)) found.add('location')
  }
  for (const { key, holes } of normy(course)) {
    if (!RATING.some((name) => `${key}/${name}` in changes)) continue
    const cr = after[`${key}/courseRating`]
    const sr = after[`${key}/slopeRating`]
    const [low, high] = holes <= 9 ? [25, 45] : [50, 85]
    if (!(cr >= low && cr <= high) || !(Number.isInteger(sr) && sr >= 55 && sr <= 155)) found.add('range')
  }
  return [...found]
}

/** Nové hřiště se změnami. Původní objekt zůstane, jak byl. */
export function pouzij(course, changes, { today, source }) {
  const next = structuredClone(course)
  let rated = false
  const wanted = new Map(tees(next).map(({ tee, key }) => [key, tee]))
  const pairs = new Map()
  for (const [key, value] of Object.entries(changes)) {
    if (key === 'lat' || key === 'lon') { next[key] = value; continue }
    if (key.startsWith('contact/')) { next.contact = { ...next.contact, [key.slice(8)]: value }; continue }
    const path = key.split('/')
    const name = path.pop()
    const sex = path.pop()
    const tee = wanted.get(path.join('/'))
    rated = true
    if (!sex) { tee[name] = value; continue }
    // Horní dvojice se podle dohody s aplikací rovná jedné z norem, musí jít s ní.
    const own = tee.ratings[sex]
    if (!pairs.has(own)) {
      const same = own && tee.courseRating !== undefined && RATING.every((field) => own[field] === tee[field])
      pairs.set(tee.ratings[sex] ??= {}, same ? tee : null)
    }
    tee.ratings[sex][name] = value
  }
  for (const [own, tee] of pairs) if (tee) for (const name of RATING) tee[name] = own[name]
  // Datum ověření platí pro normy, oprava kontaktu nebo polohy ho neposouvá.
  if (rated) {
    next.updatedAt = `${today}T00:00:00.000Z`
    next.attribution = [next.attribution, `Oprava norem ${today}: ${source}`].filter(Boolean).join('; ')
  }
  return next
}

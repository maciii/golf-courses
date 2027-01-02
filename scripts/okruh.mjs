/**
 * Je hřiště vedené s více jamkami, než kolik jich opravdu má?
 *
 * Krátký okruh (9, 6 nebo 3 jamky) se na normu hraje dokola a karta pak vypadá jako
 * osmnáctka: pary se opakují a stroke index jde po dvojicích (11/12) nebo trojicích.
 * Shoda je jen podezření. Skutečnou osmnáctku potvrdí pole `holeCountVerified`.
 */

/** Jdou indexy téže jamky v jednotlivých kolech po sobě? */
function indexPoKolech(strokeIndex, okruh) {
  const kol = strokeIndex.length / okruh
  return strokeIndex.slice(0, okruh).every((_, i) => {
    const hodnoty = Array.from({ length: kol }, (__, k) => strokeIndex[i + k * okruh])
    return Math.max(...hodnoty) - Math.min(...hodnoty) === kol - 1
  })
}

/** Délka okruhu, po kterém se karta opakuje, nebo `null`. `jiste`: potvrzuje ho i stroke index. */
export function opakovanyOkruh({ holeCount, pars, strokeIndex }) {
  if (!Array.isArray(pars) || (holeCount !== 18 && holeCount !== 12)) return null
  const uplny = strokeIndex?.length === holeCount && new Set(strokeIndex).size === holeCount
  for (const okruh of [3, 6, 9]) {
    if (holeCount % okruh !== 0 || okruh === holeCount) continue
    if (!pars.every((par, i) => par === pars[i % okruh])) continue
    const jiste = uplny && indexPoKolech(strokeIndex, okruh)
    // Kratší okruh než devítka jen s potvrzením: samé pary 3 se opakují vždycky.
    if (jiste || (okruh === 9 && holeCount === 18)) return { okruh, jiste }
  }
  return null
}

/** Kontrola pole `holeCountVerified` a podezření na opakovaný okruh. */
export function zkontrolujOkruh(course) {
  const errors = []
  const warnings = []
  const overeno = course.holeCountVerified
  if (overeno !== undefined) {
    if (!/^\d{4}-\d{2}-\d{2}$/.test(overeno?.checked ?? '')) errors.push('holeCountVerified: checked není datum RRRR-MM-DD')
    if (typeof overeno?.source !== 'string' || !overeno.source) errors.push('holeCountVerified: chybí source')
  }
  const nalez = opakovanyOkruh(course)
  if (nalez && overeno === undefined) {
    warnings.push(
      `pary se po ${nalez.okruh} jamkách opakují${nalez.jiste ? ' a stroke index také' : ''} - ` +
        `nemá hřiště jen ${nalez.okruh} jamek? Ověřit, skutečných ${course.holeCount} zapsat do holeCountVerified`,
    )
  }
  return { errors, warnings }
}

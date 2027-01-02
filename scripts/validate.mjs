#!/usr/bin/env node
/**
 * Kontrola zdrojových souborů katalogu.
 *
 * Pouští se v CI před buildem, takže se do publikovaného katalogu nedostane
 * hřiště, které by rozbilo výpočty v aplikaci. Ruční úprava je hlavní způsob,
 * jak se data mění, a překlep v poli o osmnácti číslech je snadný.
 *
 * Dělí nálezy na chyby (build spadne) a podezření (jen se vypíšou), protože
 * spousta zvláštně vypadajících hodnot je u golfu normální: předsunutá
 * odpaliště mívají jiný par než hřiště a krátká hřiště mají nízké CR.
 */

import { readdirSync, readFileSync } from 'node:fs'
import { basename, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { zkontrolujGaps } from './chybi.mjs'
import { zkontrolujOkruh, zkontrolujZmenyJamek } from './okruh.mjs'

// fileURLToPath, ne .pathname - na Windows by z toho vypadlo "/D:/...".
const dir = process.argv[2] ?? join(fileURLToPath(new URL('..', import.meta.url)), 'courses')
const files = readdirSync(dir)
  .filter((name) => name.endsWith('.json'))
  .sort()

const errors = []
const warnings = []
const seen = new Set()

// Region, který obrysy neznají, by se na mapě webu nevybarvil.
const outlines = JSON.parse(readFileSync(new URL('../web/geo/regiony.json', import.meta.url), 'utf8'))

for (const file of files) {
  const at = basename(file, '.json')
  let course
  try {
    course = JSON.parse(readFileSync(join(dir, file), 'utf8'))
  } catch (error) {
    errors.push(`${at}: soubor není platný JSON (${error.message})`)
    continue
  }

  // Jméno souboru je zároveň id - jinak by build zapsal hřiště jinam, než kde
  // ho člověk hledá, a odkaz z rejstříku by nesedel.
  if (course.id !== at) errors.push(`${at}: id "${course.id}" nesedí na název souboru`)

  if (course.region && outlines[course.country] && !outlines[course.country].some((region) => region.n === course.region)) {
    warnings.push(`${at}: region "${course.region}" nemá obrys ve web/geo/regiony.json`)
  }
  if (seen.has(course.id)) errors.push(`${at}: duplicitní id`)
  seen.add(course.id)

  if (!course.name) errors.push(`${at}: chybí název`)
  if (course.pars === undefined) {
    checkWithoutPars(course, at)
    continue
  }
  if (course.par !== undefined) errors.push(`${at}: par patří jen ke hřišti bez pars, smazat`)
  if (!Number.isInteger(course.holeCount) || course.holeCount <= 0) {
    errors.push(`${at}: holeCount není kladné celé číslo`)
    continue
  }
  if (!Array.isArray(course.pars) || course.pars.length !== course.holeCount) {
    errors.push(`${at}: pars nemá délku ${course.holeCount}`)
    continue
  }
  if (course.pars.some((par) => !Number.isInteger(par) || par < 3 || par > 6)) {
    errors.push(`${at}: par mimo rozsah 3-6`)
  }

  // Smyčky (devítky) musí beze zbytku pokrýt hřiště. Děravý seznam by
  // v aplikaci ukrojil jamky mimo pole parů, takže by se zahodil celý.
  const loops = Array.isArray(course.loops) ? course.loops : []
  if (course.loops !== undefined && !Array.isArray(course.loops)) {
    errors.push(`${at}: loops není pole`)
  }
  if (loops.length > 0) {
    const ids = new Set()
    let holes = 0
    for (const loop of loops) {
      const where = `${at}/${loop?.id ?? '?'}`
      if (!loop?.id) errors.push(`${where}: smyčka bez id`)
      else if (ids.has(loop.id)) errors.push(`${where}: duplicitní id smyčky`)
      else ids.add(loop.id)
      if (!loop?.name) warnings.push(`${where}: smyčka bez názvu`)
      if (!Number.isInteger(loop?.holeCount) || loop.holeCount <= 0) {
        errors.push(`${where}: holeCount smyčky není kladné celé číslo`)
      } else {
        holes += loop.holeCount
      }
    }
    if (holes !== course.holeCount) {
      errors.push(`${at}: smyčky mají ${holes} jamek, hřiště ${course.holeCount}`)
    }
    if (course.holeCount > 18 && loops.every((loop) => !loop?.tees?.length)) {
      // Bez devítkových norem se z resortu nedá spočítat norma kombinace a
      // aplikace by dělila normu hřiště počtem jamek, který nikdo nehraje.
      warnings.push(`${at}: smyčky bez vlastních norem, handicap se nedopočítá`)
    }
  }

  // Stroke index musí být permutace. Dvě jamky se stejným SI rozdělí rány
  // špatně a nikdo si toho nevšimne, dokud se nepočítají peníze. U hřiště se
  // smyčkami je permutací buď celé hřiště, nebo každá smyčka zvlášť - devítky
  // mívají vlastní SI 1-9 a aplikace je při skládání kola prostřídá.
  if (Array.isArray(course.strokeIndex) && course.strokeIndex.length > 0) {
    if (course.strokeIndex.length !== course.holeCount) {
      errors.push(`${at}: strokeIndex nemá délku ${course.holeCount}`)
    } else if (new Set(course.strokeIndex).size !== course.holeCount) {
      const perLoop = isPermutationPerLoop(course.strokeIndex, loops)
      if (!perLoop) errors.push(`${at}: strokeIndex má opakující se hodnoty`)
    }
  } else {
    warnings.push(`${at}: bez stroke indexu, rány se rozdělí podle pořadí jamek`)
  }

  checkWomen(course, at, loops)

  const gaps = zkontrolujGaps(course)
  errors.push(...gaps.errors.map((message) => `${at}: ${message}`))
  warnings.push(...gaps.warnings.map((message) => `${at}: ${message}`))

  const okruh = zkontrolujOkruh(course)
  errors.push(...okruh.errors.map((message) => `${at}: ${message}`))
  warnings.push(...okruh.warnings.map((message) => `${at}: ${message}`))

  const parSum = course.pars.reduce((sum, par) => sum + par, 0)

  // Resort normuje devítky, ne všech 27 jamek - norma u hřiště tam chybí
  // právem a aplikace ji skládá ze smyček.
  const ratedLoops = loops.some((loop) => (loop?.tees ?? []).length > 0)
  checkTees(course.tees, at, parSum, course.holeCount, ratedLoops)
  let loopStart = 0
  for (const loop of loops) {
    const holeCount = Number.isInteger(loop?.holeCount) ? loop.holeCount : 0
    const loopPar = course.pars
      .slice(loopStart, loopStart + holeCount)
      .reduce((sum, par) => sum + par, 0)
    checkTees(loop?.tees, `${at}/${loop?.id ?? '?'}`, loopPar, holeCount)
    loopStart += holeCount
  }
}

/**
 * Hřiště, o kterém víme, že existuje, ale neznáme pary jamek.
 *
 * Do rejstříku pro aplikaci se nedostane, vychází v `bez-karty/<KÓD>.json`. Musí proto
 * mít aspoň polohu, zdroj a zapsaný důvod, proč pary chybí.
 */
function checkWithoutPars(course, at) {
  for (const key of ['country', 'source', 'attribution', 'updatedAt']) {
    if (!course[key]) errors.push(`${at}: hřiště bez pars musí mít ${key}`)
  }
  if (!Number.isFinite(course.lat) || !Number.isFinite(course.lon)) {
    errors.push(`${at}: hřiště bez pars musí mít polohu`)
  }
  if (!course.gaps?.pars) errors.push(`${at}: chybí pars i zápis v gaps/pars`)
  if (course.holeCount === undefined) {
    if (!course.gaps?.holeCount) errors.push(`${at}: chybí holeCount i zápis v gaps/holeCount`)
  } else if (!Number.isInteger(course.holeCount) || course.holeCount <= 0) {
    errors.push(`${at}: holeCount není kladné celé číslo`)
  }
  const { par, holeCount } = course
  if (par !== undefined && (!Number.isInteger(par) || (holeCount ? par < holeCount * 3 || par > holeCount * 6 : par < 3))) {
    errors.push(`${at}: par ${par} neodpovídá počtu jamek`)
  }
  for (const key of ['strokeIndex', 'women', 'loops']) {
    if (course[key] !== undefined) errors.push(`${at}: ${key} bez pars nedává smysl`)
  }
  const gaps = zkontrolujGaps(course)
  errors.push(...gaps.errors.map((message) => `${at}: ${message}`))
  warnings.push(...gaps.warnings.map((message) => `${at}: ${message}`))
  if (par === undefined) {
    if (course.tees?.length) errors.push(`${at}: odpaliště bez pars potřebují aspoň celkový par`)
  } else checkTees(course.tees, at, par, holeCount)
}

/**
 * Je stroke index permutací uvnitř každé smyčky?
 *
 * Devítka má SI 1-9 sama pro sebe a na resortu se stejná čísla opakují v každé
 * devítce. Aplikace je při skládání osmnáctky prostřídá, takže je to platný
 * zápis - ale jen když každá smyčka sama permutací je.
 */
function isPermutationPerLoop(strokeIndex, loops) {
  if (loops.length === 0) return false

  let start = 0
  for (const loop of loops) {
    const holeCount = loop?.holeCount ?? 0
    const slice = strokeIndex.slice(start, start + holeCount)
    if (new Set(slice).size !== holeCount) return false
    start += holeCount
  }
  return true
}

/**
 * Odlišné dámské pary jamek a stroke index.
 *
 * Zapisují se jen tam, kde se od hlavních liší. Prázdné pole by aplikace
 * nerozeznala od chybějícího údaje, proto je chyba.
 */
function checkWomen(course, at, loops) {
  const women = course.women
  if (women === undefined) return

  const where = `${at}/women`
  if (women === null || typeof women !== 'object' || Array.isArray(women)) {
    errors.push(`${where}: není objekt`)
    return
  }
  const keys = Object.keys(women)
  if (keys.length === 0) errors.push(`${where}: prázdný objekt, údaj vynechat`)
  for (const key of keys) {
    if (key !== 'pars' && key !== 'strokeIndex') {
      errors.push(`${where}: neznámé pole ${key}`)
    } else if (!Array.isArray(women[key]) || women[key].length !== course.holeCount) {
      errors.push(`${where}: ${key} nemá délku ${course.holeCount}`)
    } else if (JSON.stringify(women[key]) === JSON.stringify(course[key])) {
      warnings.push(`${where}: ${key} je stejné jako hlavní, vynechat`)
    }
  }

  if (Array.isArray(women.pars)) {
    if (women.pars.some((par) => !Number.isInteger(par) || par < 3 || par > 6)) {
      errors.push(`${where}: par mimo rozsah 3-6`)
    }
  }
  if (Array.isArray(women.strokeIndex) && women.strokeIndex.length === course.holeCount) {
    const whole =
      new Set(women.strokeIndex).size === course.holeCount &&
      women.strokeIndex.every((si) => Number.isInteger(si) && si >= 1 && si <= course.holeCount)
    if (!whole && !isPermutationPerLoop(women.strokeIndex, loops)) {
      errors.push(`${where}: strokeIndex není permutace`)
    }
  }
}

/**
 * Pánská a dámská norma odpaliště.
 *
 * Aplikace čte ratings a dvojici přímo u odpaliště bere jen jako zálohu, takže
 * se nesmí rozejít: když je vyplněná, musí se rovnat jedné z norem.
 */
function checkRatings(tee, where, par) {
  const ratings = tee.ratings
  if (ratings === undefined) return

  if (ratings === null || typeof ratings !== 'object' || Array.isArray(ratings)) {
    errors.push(`${where}: ratings není objekt`)
    return
  }
  const entries = Object.entries(ratings)
  if (entries.length === 0) errors.push(`${where}: prázdné ratings, údaj vynechat`)

  for (const [sex, rating] of entries) {
    const at = `${where}/${sex}`
    if (sex !== 'men' && sex !== 'women') {
      errors.push(`${at}: neznámá norma, povolené je men a women`)
      continue
    }
    const { courseRating: cr, slopeRating: sr, par: ownPar, holeCount } = rating ?? {}
    if (typeof cr !== 'number' || cr <= 0 || cr > 100) {
      errors.push(`${at}: CR ${cr} není platné`)
    } else if (Math.abs(cr - (ownPar ?? par)) > 15) {
      warnings.push(`${at}: CR ${cr} proti paru ${ownPar ?? par} - ověřit normu`)
    }
    if (!Number.isInteger(sr) || sr < 55 || sr > 155) {
      errors.push(`${at}: SR ${sr} je mimo rozsah 55-155`)
    }
    if (ownPar !== undefined && (!Number.isInteger(ownPar) || ownPar <= 0)) {
      errors.push(`${at}: par není kladné celé číslo`)
    }
    if (holeCount !== undefined && (!Number.isInteger(holeCount) || holeCount <= 0)) {
      errors.push(`${at}: holeCount normy není kladné celé číslo`)
    }
  }

  // Prázdná dvojice je v pořádku: klub zná jen normu, která k barvě nepatří.
  const filled = tee.courseRating !== undefined || tee.slopeRating !== undefined
  const matches = entries.some(
    ([, rating]) =>
      rating?.courseRating === tee.courseRating && rating?.slopeRating === tee.slopeRating,
  )
  if (filled && !matches) {
    errors.push(`${where}: CR a SR odpaliště se nerovná žádné normě v ratings`)
  }
}

/** Normy odpališť - stejná pravidla pro hřiště i pro jeho smyčky. */
function checkTees(tees, at, parSum, holeCount, ratedElsewhere = false) {
  for (const tee of tees ?? []) {
    const where = `${at}/${tee.id ?? tee.name ?? '?'}`
    const par = tee.par ?? parSum

    checkRatings(tee, where, par)

    // Devítka s podepsanou osmnáctijamkovou normou je běžná past. Aplikace ji
    // umí použít, ale musí vědět, kolika jamek se norma týká.
    if (tee.holeCount !== undefined) {
      if (!Number.isInteger(tee.holeCount) || tee.holeCount <= 0) {
        errors.push(`${where}: holeCount normy není kladné celé číslo`)
      }
    } else if (
      tee.par !== undefined &&
      parSum > 0 &&
      (tee.par > parSum * 1.6 || tee.par < parSum * 0.65)
    ) {
      // Předsunutá odpaliště mívají jiný par než hřiště (Weitra 57 proti 72),
      // ale skoro dvojnásobný par znamená normu na jiný počet jamek.
      warnings.push(
        `${where}: par normy ${tee.par} proti ${parSum} za ${holeCount} jamek - chybí holeCount?`,
      )
    }

    if (tee.slopeRating === undefined) {
      if (!ratedElsewhere) {
        warnings.push(`${where}: bez SR, handicap se nedopočítá z indexu`)
      }
    } else if (tee.slopeRating < 55 || tee.slopeRating > 155) {
      errors.push(`${where}: SR ${tee.slopeRating} je mimo rozsah 55-155`)
    }

    if (tee.courseRating !== undefined) {
      if (tee.courseRating <= 0) {
        errors.push(`${where}: CR ${tee.courseRating} není platné`)
      } else if (tee.courseRating > 100) {
        // CR nad sto je skoro jistě slope zapsaný do špatného pole.
        errors.push(`${where}: CR ${tee.courseRating} vypadá jako slope`)
      } else if (Math.abs(tee.courseRating - par) > 15) {
        warnings.push(`${where}: CR ${tee.courseRating} proti paru ${par} - ověřit normu`)
      }
    }
  }
}

// Jednou vydané ID se nesmí znovu použít. Zrušená hřiště mají v
// presmerovani.json převod { "id": platné ID, "sameLayout": true/false };
// sameLayout říká, že pary i stroke indexy jsou shodné a kola jde spojit.
const platna = new Set(files.map((file) => file.replace(/\.json$/, '')))
const prevody = JSON.parse(readFileSync(new URL('../presmerovani.json', import.meta.url), 'utf8'))
for (const [stare, { id: nove, sameLayout }] of Object.entries(prevody)) {
  if (platna.has(stare)) errors.push(`presmerovani.json: zrušené ID ${stare} je znovu použité`)
  if (!platna.has(nove)) errors.push(`presmerovani.json: ${stare} vede na neexistující ${nove}`)
  if (typeof sameLayout !== 'boolean') errors.push(`presmerovani.json: ${stare} nemá sameLayout`)
}

// Trvalý seznam opravených počtů jamek, jeden soubor na zemi.
const pocetJamek = new Map(
  files.map((file) => [
    file.replace(/\.json$/, ''),
    JSON.parse(readFileSync(new URL(`../courses/${file}`, import.meta.url), 'utf8')).holeCount,
  ]),
)
for (const file of readdirSync(new URL('../zmeny-jamek/', import.meta.url))) {
  const zmeny = JSON.parse(readFileSync(new URL(`../zmeny-jamek/${file}`, import.meta.url), 'utf8'))
  errors.push(...zkontrolujZmenyJamek(zmeny, pocetJamek).map((message) => `zmeny-jamek/${file}: ${message}`))
}

// Stejné pary i stroke indexy ve stejné zemi jsou skoro jistě totéž hřiště.
const otisky = new Map()
for (const file of files) {
  const { id, country, pars, strokeIndex } = JSON.parse(
    readFileSync(new URL(`../courses/${file}`, import.meta.url), 'utf8'),
  )
  if (!strokeIndex?.length) continue
  const otisk = JSON.stringify([country, pars, strokeIndex])
  if (otisky.has(otisk)) {
    warnings.push(`${id}: stejné pary a stroke indexy jako ${otisky.get(otisk)} - není to duplicita?`)
  } else otisky.set(otisk, id)
}

console.log(`souborů:   ${files.length}`)
console.log(`chyb:      ${errors.length}`)
console.log(`podezření: ${warnings.length}`)

if (errors.length > 0) {
  console.log('\nCHYBY')
  for (const message of errors) console.log(`  ${message}`)
}
if (warnings.length > 0) {
  console.log('\nPODEZŘENÍ')
  for (const message of warnings) console.log(`  ${message}`)
}

process.exit(errors.length > 0 ? 1 : 0)

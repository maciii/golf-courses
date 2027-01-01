import assert from 'node:assert/strict'
import { test } from 'node:test'
import { mezery, prehled, zkontrolujGaps } from '../../scripts/chybi.mjs'

const men = { courseRating: 70, slopeRating: 120 }
const full = {
  id: 'a', name: 'A', country: 'PT', region: 'Algarve', lat: 1, lon: 1, holeCount: 1, pars: [4], strokeIndex: [1], contact: { web: 'https://a.pt' },
  photos: [{}], tees: [{ id: 'white', distance: 5000, ...men, ratings: { men } }],
}
const gap = { checked: '2026-12-31', reason: 'not-published' }

test('úplné hřiště nemá mezery', () => {
  assert.deepEqual(mezery(full), {})
  assert.equal(prehled([full]).complete, 1)
  assert.deepEqual(mezery({ ...full, source: 'golfshot' }), { source: true })
  assert.equal(prehled([{ ...full, gaps: { strokeIndex: gap } }]).courses[0].gaps, undefined)
})

test('norma chybí celá, u části odpališť, nebo jí chybí pohlaví', () => {
  const tee = { id: 'red', distance: 4000 }
  assert.deepEqual(mezery({ ...full, tees: [tee] }), { ratings: true })
  assert.deepEqual(mezery({ ...full, tees: [...full.tees, tee] }), { ratings: { missing: 1, of: 2 } })
  assert.deepEqual(mezery({ ...full, tees: [{ ...tee, ...men }] }), { ratingsSex: true })
})

test('resort s normami u devítek není mezera', () => {
  const course = { ...full, tees: [{ id: 'white', name: 'White' }], loops: [{ id: 'x', tees: full.tees }] }
  assert.deepEqual(mezery(course), {})
})

test('hřiště bez parů, popřípadě i bez počtu jamek', () => {
  const { pars, strokeIndex, holeCount, ...bez } = full
  assert.deepEqual(mezery({ ...bez, holeCount }), { pars: true, strokeIndex: true })
  assert.deepEqual(mezery(bez), { holeCount: true, pars: true, strokeIndex: true })
  assert.equal(prehled([bez]).complete, 0)
})

test('gaps: platný zápis, vyřešená mezera a chyby', () => {
  const bez = { ...full, strokeIndex: undefined }
  const check = (course, gaps) => zkontrolujGaps({ ...course, gaps }, '2027-01-01')
  assert.deepEqual(check(bez, { strokeIndex: gap }), { errors: [], warnings: [] })
  assert.equal(check(full, { strokeIndex: gap }).warnings.length, 1)
  for (const wrong of [{}, [], { si: gap }, { strokeIndex: { ...gap, checked: '2026-02-30' } }, { strokeIndex: { ...gap, checked: '2027-02-01' } },
    { strokeIndex: { ...gap, reason: 'proto' } }, { strokeIndex: { ...gap, note: '' } }, { strokeIndex: null }]) {
    assert.notEqual(check(bez, wrong).errors.length, 0, JSON.stringify(wrong))
  }
})

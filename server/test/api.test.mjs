import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { beforeEach, test } from 'node:test'
import { hodnoty, normy, pouzij } from '../../web/src/zmeny.js'
import { createApi } from '../api.mjs'
import { devAuth, firebaseAuth } from '../auth.mjs'
import { githubPublisher } from '../github.mjs'
import { openSqlite } from '../sqlite.mjs'

const read = (path) => readFileSync(new URL(`../../${path}`, import.meta.url), 'utf8')
const austerlitz = JSON.parse(read('courses/austerlitz.json'))
const strandhill = JSON.parse(read('courses/strandhill-golf-club.json'))
const kaskada = JSON.parse(read('courses/brno-kaskada.json'))
const SITE = 'https://web.test'

let call, clock, db, moved, proposed, publisher
beforeEach(() => {
  db = openSqlite(':memory:')
  proposed = []
  moved = {}
  clock = Date.parse('2027-01-05T10:00:00Z')
  publisher = {
    read: async (path) => read(path),
    propose: async (change) => { proposed.push(change); return `https://github.test/pull/${proposed.length}` },
  }
  const courses = [austerlitz, strandhill, kaskada]
  const api = createApi({
    db, verify: devAuth(), publisher: { read: (path) => publisher.read(path), propose: (change) => publisher.propose(change) },
    catalogue: { courses: async () => courses, moved: async () => moved, course: async (id) => courses.find((course) => course.id === id), find: async (id) => courses.find((course) => course.id === id) ?? null, cards: async () => [{ id: 'alpin', name: 'Golf Alpin Card', courses: [] }] },
    isAdmin: ({ id }) => id === 'dev:spravce', origins: [SITE], site: SITE, now: () => new Date(clock), log: () => {},
  })
  call = async (who, method, path, body) => {
    const response = await api(new Request(`https://api.test/api${path}`, {
      method, headers: { origin: SITE, ...(who ? { authorization: `Bearer dev:${who}` } : {}) },
      body: body === undefined || body instanceof FormData ? body : JSON.stringify(body),
    }))
    const json = response.headers.get('content-type')?.includes('json')
    return { status: response.status, headers: response.headers, body: json ? await response.json() : await response.arrayBuffer() }
  }
})

const JPEG = new Uint8Array([0xff, 0xd8, 0xff, 0xe0, 1, 2, 3])
function form(data, file) {
  const out = new FormData()
  out.set('data', JSON.stringify(data))
  if (file) out.set('file', new Blob([file]), 'x.jpg')
  return out
}
const fix = (changes, course = 'austerlitz') => form({ kind: 'oprava', course, values: { changes }, source: 'Scorekarta 2027' })
const yellow = { 'tees/yellow//courseRating': 71.9, 'tees/yellow//slopeRating': 141 }

test('bez přihlášení jde číst jen průměry', async () => {
  assert.equal((await call(null, 'GET', '/ratings')).status, 200)
  for (const [method, path] of [['GET', '/me'], ['PUT', '/courses/austerlitz/rating'], ['POST', '/proposals'], ['GET', '/admin/queue']]) {
    assert.equal((await call(null, method, path, method === 'GET' ? undefined : {})).status, 401, path)
  }
  assert.equal((await call('nikdo', 'GET', '/me')).status, 401)
})

test('do správy se hráč nedostane', async () => {
  for (const [method, path] of [['GET', '/admin/queue'], ['GET', '/admin/files/x'], ['POST', '/admin/proposals/x'], ['POST', '/admin/ratings'], ['POST', '/admin/verified']]) {
    assert.equal((await call('hrac', method, path, method === 'GET' ? undefined : {})).status, 403, path)
  }
})

test('známka se zveřejní až po schválení', async () => {
  const rate = (stars) => call('hrac', 'PUT', '/courses/austerlitz/rating', { stars })
  for (const bad of [0, 6, 4.5, '5', null]) assert.equal((await rate(bad)).status, 400)
  assert.equal((await call('hrac', 'PUT', '/courses/neni/rating', { stars: 4 })).status, 404)
  await rate(4)
  assert.deepEqual((await call(null, 'GET', '/ratings')).body, {})
  const [mark] = (await call('spravce', 'GET', '/admin/queue')).body.ratings
  await call('spravce', 'POST', '/admin/ratings', { approve: true, items: [mark] })
  assert.deepEqual((await call(null, 'GET', '/ratings')).body, { austerlitz: { average: 4, count: 1 } })

  // Změněná známka čeká znovu a do té doby platí původní.
  await rate(1)
  assert.deepEqual((await call(null, 'GET', '/ratings')).body, { austerlitz: { average: 4, count: 1 } })
  assert.deepEqual((await call('hrac', 'GET', '/me')).body.ratings, { austerlitz: { stars: 1, waiting: true } })
  // Správce viděl jedničku, hráč ji ale mezitím přepsal na pětku.
  const [seen] = (await call('spravce', 'GET', '/admin/queue')).body.ratings
  await rate(5)
  await call('spravce', 'POST', '/admin/ratings', { approve: true, items: [seen] })
  assert.deepEqual((await call(null, 'GET', '/ratings')).body.austerlitz, { average: 4, count: 1 })
})

test('odehraná hřiště: hromadné převzetí, neznámá se zahodí', async () => {
  await call('hrac', 'POST', '/played', { ids: ['austerlitz', 'neni', 'austerlitz', 'brno-kaskada', 7] })
  assert.deepEqual((await call('hrac', 'GET', '/me')).body.played.sort(), ['austerlitz', 'brno-kaskada'])
  await call('hrac', 'DELETE', '/played/austerlitz')
  assert.deepEqual((await call('hrac', 'GET', '/me')).body.played, ['brno-kaskada'])
  assert.deepEqual((await call('spravce', 'GET', '/me')).body.played, [])
})

test('oprava normy projde až do pull requestu', async () => {
  const sent = await call('hrac', 'POST', '/proposals', fix(yellow))
  assert.equal(sent.status, 200)
  const [item] = (await call('spravce', 'GET', '/admin/queue')).body.proposals
  assert.deepEqual(item.rows, [{ name: 'Yellow, Course Rating', from: '72,4', to: '71,9' }, { name: 'Yellow, Slope Rating', from: '144', to: '141' }])
  assert.ok(item.checks.every((check) => check.ok))

  const decide = () => call('spravce', 'POST', `/admin/proposals/${item.id}`, { decision: 'approve' })
  const answers = await Promise.all([decide(), decide()])
  assert.deepEqual(answers.map((answer) => answer.status).sort(), [200, 409])
  assert.equal(proposed.length, 1)
  const [{ path, content }] = proposed[0].files
  assert.equal(path, 'courses/austerlitz.json')
  const next = JSON.parse(content)
  const tee = next.tees.find(({ id }) => id === 'yellow')
  assert.deepEqual([tee.courseRating, tee.slopeRating, next.updatedAt], [71.9, 141, '2027-01-05T00:00:00.000Z'])
  assert.match(proposed[0].body, /Yellow, Course Rating: 72,4 -> 71,9/)
  assert.ok(!JSON.stringify(proposed).includes('Zkušební'), 'jméno přispěvatele nesmí do veřejného repozitáře')
  assert.equal((await call('hrac', 'GET', '/me')).body.proposals[0].state, 'approved')
})

test('selhání GitHubu návrh neztratí', async () => {
  const { body } = await call('hrac', 'POST', '/proposals', fix(yellow))
  publisher.propose = async () => { throw new Error('GitHub nejde') }
  assert.equal((await call('spravce', 'POST', `/admin/proposals/${body.id}`, { decision: 'approve' })).status, 502)
  assert.equal((await call('spravce', 'GET', '/admin/queue')).body.proposals[0].state, 'pending')
})

test('nesmyslné opravy server odmítne', async () => {
  for (const changes of [
    {}, { 'tees/yellow//courseRating': 72.4 }, { 'tees/yellow//courseRating': 131 }, { 'tees/yellow//slopeRating': 72.5 },
    { 'tees/yellow//slopeRating': '140' }, { id: 'jine' }, { 'tees/yellow//__proto__': 1 }, { constructor: 1 },
    { lat: 49.9 }, { lat: 0, lon: 0 }, { lat: 100, lon: 10 }, { 'contact/web': 'javascript:alert(1)' }, { 'contact/email': 'x' },
  ]) {
    const expected = 'lat' in changes && Object.keys(changes).length === 1 ? 200 : 400
    assert.equal((await call('hrac', 'POST', '/proposals', fix(changes))).status, expected, JSON.stringify(changes))
  }
  assert.equal((await call('hrac', 'POST', '/proposals', form({ kind: 'toString', values: {}, source: 'x' }))).status, 400)
  assert.equal((await call('hrac', 'POST', '/proposals', form({ kind: 'oprava', course: 'austerlitz', values: { changes: yellow }, source: ' ' }))).status, 400)
})

test('vrácený návrh: dotaz, odpověď, cizí člověk neodpoví', async () => {
  const { body } = await call('hrac', 'POST', '/proposals', fix(yellow))
  const decide = (decision, note) => call('spravce', 'POST', `/admin/proposals/${body.id}`, { decision, note })
  assert.equal((await decide('question')).status, 400)
  await decide('question', 'Z jakého roku?')
  assert.equal((await call('spravce', 'POST', `/proposals/${body.id}/answer`, { text: 'x' })).status, 409)
  await call('hrac', 'POST', `/proposals/${body.id}/answer`, { text: 'Z roku 2027' })
  const [item] = (await call('spravce', 'GET', '/admin/queue')).body.proposals
  assert.deepEqual([item.state, item.answer], ['pending', 'Z roku 2027'])
  await decide('reject')
  await decide('reopen')
  assert.equal((await call('hrac', 'GET', '/me')).body.proposals[0].state, 'pending')
})

test('fotka: práva, typ souboru, soubor vidí jen správce', async () => {
  const photo = (values, file) => call('hrac', 'POST', '/proposals', form({ kind: 'fotka', course: 'austerlitz', values, source: 'Vlastní' }, file))
  assert.equal((await photo({ author: 'A', rights: false }, JPEG)).status, 400)
  assert.equal((await photo({ author: 'A', rights: true })).status, 400)
  assert.equal((await photo({ author: 'A', rights: true }, new TextEncoder().encode('<svg onload=x>'))).status, 400)
  assert.equal((await photo({ author: 'A', rights: true }, new Uint8Array(1.6e6).fill(1))).status, 413)
  const { body } = await photo({ author: 'A', rights: true }, JPEG)
  const [item] = (await call('spravce', 'GET', '/admin/queue')).body.proposals
  assert.equal((await call('hrac', 'GET', `/admin/files/${item.files[0].id}`)).status, 403)
  const file = await call('spravce', 'GET', `/admin/files/${item.files[0].id}`)
  assert.deepEqual(new Uint8Array(file.body), JPEG)
  assert.equal(file.headers.get('access-control-allow-origin'), SITE)
  await call('spravce', 'POST', `/admin/proposals/${body.id}`, { decision: 'approve' })
  const [course, image] = proposed[0].files
  assert.deepEqual(image.content, JPEG)
  assert.equal(JSON.parse(course.content).photos.at(-1).url, `${SITE}/assets/${image.path.replace('web/', '')}`)
})

test('slevová karta: známá se zapíše, neznámá čeká na ruční doplnění', async () => {
  const card = async (values) => {
    const { body } = await call('hrac', 'POST', '/proposals', form({ kind: 'karta', course: 'austerlitz', values, source: 'Recepce' }))
    return (await call('spravce', 'POST', `/admin/proposals/${body.id}`, { decision: 'approve' })).body
  }
  assert.ok((await card({ card: 'alpin', percent: 50, days: 'week' })).url)
  const alpin = JSON.parse(proposed[0].files[0].content).find(({ id }) => id === 'alpin')
  assert.deepEqual(alpin.courses.austerlitz, { percent: 50, days: [1, 2, 3, 4, 5] })
  assert.equal((await card({ card: '', name: 'Golfamore', percent: 50, days: 'week' })).url, null)
})

test('nejvýš deset rozdělaných návrhů na člověka', async () => {
  const send = () => call('hrac', 'POST', '/proposals', form({ kind: 'nove', values: { name: 'Nové' }, source: 'x' }))
  for (let i = 0; i < 10; i++) assert.equal((await send()).status, 200)
  assert.equal((await send()).status, 429)
})

test('smazání účtu odstraní osobní údaje, schválený návrh zůstane bez jména', async () => {
  const first = await call('hrac', 'POST', '/proposals', fix(yellow))
  await call('spravce', 'POST', `/admin/proposals/${first.body.id}`, { decision: 'approve' })
  await call('hrac', 'POST', '/proposals', form({ kind: 'fotka', course: 'austerlitz', values: { author: 'A', rights: true }, source: 'x' }, JPEG))
  await call('hrac', 'PUT', '/courses/austerlitz/rating', { stars: 4 })
  await call('hrac', 'POST', '/played', { ids: ['austerlitz'] })
  assert.equal((await call('hrac', 'DELETE', '/me')).status, 200)
  const count = async (table) => (await db.all(`SELECT COUNT(*) AS n FROM ${table}`))[0].n
  assert.deepEqual([await count('ratings'), await count('played'), await count('files'), await count('proposals')], [0, 0, 0, 1])
  assert.equal((await call('spravce', 'GET', '/admin/queue')).body.proposals[0].who, 'smazaný účet')
})

test('hromadné ověření je jeden pull request', async () => {
  await call('spravce', 'POST', '/admin/verified', { ids: ['austerlitz', 'brno-kaskada'] })
  assert.equal(proposed[0].files.length, 2)
  assert.deepEqual({ ...JSON.parse(proposed[0].files[0].content), updatedAt: 0 }, { ...austerlitz, updatedAt: 0 })
})

test('cizí web odpověď účtu nepřečte', async () => {
  const api = createApi({ db, verify: devAuth(), catalogue: { moved: async () => ({}) }, isAdmin: () => false, origins: [SITE], site: SITE })
  const from = async (path) => (await api(new Request(`https://api.test/api${path}`, { headers: { origin: 'https://zly.test', authorization: 'Bearer dev:hrac' } }))).headers.get('access-control-allow-origin')
  assert.equal(await from('/me'), null)
  assert.equal(await from('/ratings'), '*')
})

test('oprava dámské normy nese s sebou horní dvojici, když jí odpovídala', () => {
  const women = normy(strandhill).find((item) => item.sex === 'women' && item.slopeRating)
  const men = normy(strandhill).find((item) => item.sex === 'men' && item.slopeRating)
  for (const { key, sex } of [women, men]) {
    const id = key.split('/')[1]
    const old = strandhill.tees.find((tee) => tee.id === id)
    const tee = pouzij(strandhill, { [`${key}/slopeRating`]: 111 }, { today: '2027-01-05', source: 'x' }).tees.find((item) => item.id === id)
    assert.equal(tee.ratings[sex].slopeRating, 111)
    const same = old.slopeRating === old.ratings[sex].slopeRating && old.courseRating === old.ratings[sex].courseRating
    assert.equal(tee.slopeRating, same ? 111 : old.slopeRating)
  }
  const [loop] = normy(kaskada)
  assert.ok(`${loop.key}/slopeRating` in hodnoty(kaskada))
  assert.equal(pouzij(kaskada, { [`${loop.key}/slopeRating`]: 99 }, { today: '2027-01-05', source: 'x' }).loops[0].tees[0].slopeRating, 99)
})

test('ověření tokenu Firebase', async () => {
  const pair = await crypto.subtle.generateKey({ name: 'RSASSA-PKCS1-v1_5', modulusLength: 2048, publicExponent: new Uint8Array([1, 0, 1]), hash: 'SHA-256' }, true, ['sign', 'verify'])
  const jwk = { ...(await crypto.subtle.exportKey('jwk', pair.publicKey)), kid: 'k1' }
  const now = 1_800_000_000
  const verify = firebaseAuth({ projectId: 'p', now: () => now * 1000, fetch: async () => Response.json({ keys: [jwk] }) })
  const encode = (value) => Buffer.from(typeof value === 'string' ? value : JSON.stringify(value)).toString('base64url')
  const token = async (claims = {}, header = {}) => {
    const text = `${encode({ alg: 'RS256', kid: 'k1', ...header })}.${encode({ iss: 'https://securetoken.google.com/p', aud: 'p', sub: 'u1', iat: now - 10, exp: now + 10, name: 'Žofie', email: 'a@b.test', email_verified: true, ...claims })}`
    return `${text}.${Buffer.from(await crypto.subtle.sign('RSASSA-PKCS1-v1_5', pair.privateKey, new TextEncoder().encode(text))).toString('base64url')}`
  }
  assert.deepEqual(await verify(await token()), { id: 'u1', name: 'Žofie', email: 'a@b.test' })
  assert.equal((await verify(await token({ email_verified: false }))).email, '')
  for (const claims of [{ aud: 'jiny' }, { iss: 'https://securetoken.google.com/jiny' }, { exp: now - 1 }, { sub: '' }, { iat: now + 999 }]) assert.equal(await verify(await token(claims)), null)
  assert.equal(await verify(await token({}, { alg: 'none' })), null)
  assert.equal(await verify(await token({}, { kid: 'cizi' })), null)
  const [head, , signature] = (await token()).split('.')
  assert.equal(await verify(`${head}.${encode({ iss: 'https://securetoken.google.com/p', aud: 'p', sub: 'jiny', iat: now, exp: now + 10 })}.${signature}`), null)
  assert.equal(await verify('nesmysl'), null)
})

test('GitHub: větev z hlavní, soubory a pull request, nic přímo do main', async () => {
  const calls = []
  const github = githubPublisher({ token: 't', repo: 'o/r', fetch: async (url, { method, body }) => {
    calls.push([method, url.split('/repos/o/r/')[1], body && JSON.parse(body)])
    return Response.json({ sha: 's', object: { sha: 'm' }, tree: { sha: 'b' }, html_url: 'https://github.test/1', content: Buffer.from('ěš').toString('base64') })
  } })
  assert.equal(await github.read('a.json'), 'ěš')
  assert.equal(await github.propose({ branch: 'navrh/1', title: 'T', body: 'B', files: [{ path: 'a.json', content: 'ž' }] }), 'https://github.test/1')
  assert.equal(calls.find(([, path]) => path === 'git/blobs')[2].content, Buffer.from('ž').toString('base64'))
  assert.equal(calls.find(([, path]) => path === 'git/refs')[2].ref, 'refs/heads/navrh/1')
  assert.ok(calls.every(([method]) => method === 'GET' || method === 'POST'))
})

test('zrušené ID hřiště se převede na platné', async () => {
  for (const [who, course, stars] of [['hrac', 'austerlitz', 2], ['hrac', 'brno-kaskada', 5], ['spravce', 'austerlitz', 3]]) {
    await call(who, 'PUT', `/courses/${course}/rating`, { stars })
  }
  await call('hrac', 'POST', '/played', { ids: ['austerlitz', 'brno-kaskada'] })
  await call('hrac', 'POST', '/proposals', fix(yellow))

  moved = { austerlitz: { id: 'brno-kaskada', sameLayout: true } }
  clock += 301e3
  const { body } = await call('hrac', 'GET', '/me')
  assert.deepEqual(body.ratings, { 'brno-kaskada': { stars: 5, waiting: true } })
  assert.deepEqual(body.played, ['brno-kaskada'])
  assert.equal(body.proposals[0].course, 'brno-kaskada')
  assert.deepEqual((await call('spravce', 'GET', '/me')).body.ratings, { 'brno-kaskada': { stars: 3, waiting: true } })
})

test('známka staré trati se k přestavěnému hřišti nepřičte', async () => {
  await call('hrac', 'PUT', '/courses/austerlitz/rating', { stars: 2 })
  moved = { austerlitz: { id: 'brno-kaskada', sameLayout: false } }
  clock += 301e3
  assert.deepEqual((await call('hrac', 'GET', '/me')).body.ratings, { austerlitz: { stars: 2, waiting: true } })
})

test('bez převodní tabulky server běží dál', async () => {
  moved = null
  assert.equal((await call('hrac', 'GET', '/me')).status, 200)
})

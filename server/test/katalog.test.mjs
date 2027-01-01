import assert from 'node:assert/strict'
import { test } from 'node:test'
import { siteCatalogue } from '../katalog.mjs'

const files = { 'course/brno.json': { id: 'brno', name: 'Brno' }, 'index.json': [{ id: 'brno', name: 'Brno', par: 72 }] }
function open() {
  const asked = []
  const catalogue = siteCatalogue({
    url: 'https://web',
    fetch: async (url) => {
      const path = url.slice('https://web/'.length)
      asked.push(path)
      if (path === 'course/vypadek.json') return new Response('', { status: 503 })
      return files[path] ? Response.json(files[path]) : new Response('', { status: 404 })
    },
  })
  return { asked, catalogue }
}

test('jedno hřiště se hledá bez celého rejstříku', async () => {
  const { asked, catalogue } = open()
  assert.equal((await catalogue.find('brno')).name, 'Brno')
  assert.equal(await catalogue.find('neznam'), null)
  assert.deepEqual(asked, ['course/brno.json', 'course/neznam.json'])
})

test('ID mimo tvar katalogu se do adresy nedostane', async () => {
  const { asked, catalogue } = open()
  for (const id of ['../index', 'a/b', '', 'Brno', 'brno?x']) assert.equal(await catalogue.find(id), null)
  assert.deepEqual(asked, [])
})

test('výpadek webu není neznámé hřiště', async () => {
  await assert.rejects(open().catalogue.find('vypadek'), /503/)
})

/** Čtení zveřejněného katalogu. Server si žádnou vlastní kopii hřišť nedrží. */
export function siteCatalogue({ url, fetch = globalThis.fetch, now = Date.now }) {
  const cache = new Map()
  async function load(path) {
    const saved = cache.get(path)
    if (saved && now() - saved.at < 300e3) return saved.value
    const response = await fetch(`${url}/${path}`)
    if (!response.ok) throw Object.assign(new Error(`Katalog ${path}: ${response.status}`), { status: response.status })
    const value = await response.json()
    if (cache.size > 200) cache.clear()
    cache.set(path, { at: now(), value })
    return value
  }
  return {
    /** Celý rejstřík má megabajty a Workers zdarma dovolí 10 ms procesoru. Na jedno hřiště stačí `find`. */
    courses: async () => (await load('index.json')).map(({ id, name }) => ({ id, name })),
    /** Zrušená ID hřišť a jejich platné náhrady. */
    moved: () => load('presmerovani.json'),
    course: (id) => load(`course/${id}.json`),
    /** Hřiště podle ID, nebo `null`. ID přichází zvenku, do adresy smí jen ve tvaru, jaký katalog vydává. */
    find: async (id) => {
      if (!/^[a-z0-9][a-z0-9-]{0,120}$/.test(id)) return null
      try {
        return await load(`course/${id}.json`)
      } catch (error) {
        if (error.status === 404) return null
        throw error
      }
    },
    /** Slevové karty a ID jejich hřišť. */
    cards: () => load('assets/karty.json'),
  }
}

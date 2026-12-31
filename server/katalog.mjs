/** Čtení zveřejněného katalogu. Server si žádnou vlastní kopii hřišť nedrží. */
export function siteCatalogue({ url, fetch = globalThis.fetch, now = Date.now }) {
  const cache = new Map()
  async function load(path) {
    const saved = cache.get(path)
    if (saved && now() - saved.at < 300e3) return saved.value
    const response = await fetch(`${url}/${path}`)
    if (!response.ok) throw new Error(`Katalog ${path}: ${response.status}`)
    const value = await response.json()
    if (cache.size > 200) cache.clear()
    cache.set(path, { at: now(), value })
    return value
  }
  const site = () => load('assets/katalog.json')
  return {
    courses: async () => (await load('index.json')).map(({ id, name }) => ({ id, name })),
    /** Zrušená ID hřišť a jejich platné náhrady. */
    moved: () => load('presmerovani.json'),
    course: (id) => load(`course/${id}.json`),
    cards: async () => {
      const { cards, courses } = await site()
      return cards.map((card) => ({ id: card.id, name: card.name, courses: courses.filter((course) => course.d?.includes(card.id)).map((course) => course.id) }))
    },
  }
}

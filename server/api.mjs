/**
 * Serverová část webu: účet, známky, odehraná hřiště, návrhy a jejich schvalování.
 *
 * `createApi` dostane všechno, co se liší podle prostředí, a vrátí funkci
 * Request na Response. Stejný kód tak běží v Cloudflare Workers i v Node.
 */
import { Bad, DRUHY } from './navrhy.mjs'

const MAX_FILE = 1.5 * 1024 * 1024
const MAX_WAITING = 10
const uuid = () => crypto.randomUUID()

class Refuse extends Error {
  constructor(status, code) {
    super(code)
    this.status = status
  }
}

/** Typ se pozná z obsahu, hlavičce od prohlížeče se nevěří. */
function fileType(bytes) {
  const starts = (...codes) => codes.every((code, i) => bytes[i] === code)
  if (starts(0xff, 0xd8, 0xff)) return 'image/jpeg'
  if (starts(0x25, 0x50, 0x44, 0x46, 0x2d)) return 'application/pdf'
  return ''
}

export function createApi({ db, verify, catalogue, publisher, isAdmin, origins, site, now = () => new Date(), log = console.error }) {
  const stamp = () => now().toISOString()

  /**
   * Katalog občas spojí dvě hřiště v jedno. Co lidé uložili pod zrušeným ID,
   * se přepíše na platné, ale jen když jde o tutéž trať. Kdo má známku u obou,
   * tomu zůstane ta u platného.
   */
  let settled = -Infinity
  async function settle() {
    if (now() - settled < 300e3) return
    settled = +now()
    try {
      const moved = Object.entries(await catalogue.moved())
      const used = new Set((await db.all('SELECT course_id FROM ratings UNION SELECT course_id FROM played UNION SELECT course_id FROM proposals')).map((row) => row.course_id))
      for (const [old, { id }] of moved.filter(([old, { sameLayout }]) => sameLayout && used.has(old))) {
        await db.batch([
          ['INSERT INTO ratings (user_id, course_id, stars, waiting, updated_at) SELECT user_id, ?, stars, waiting, updated_at FROM ratings WHERE course_id = ? ON CONFLICT (user_id, course_id) DO NOTHING', id, old],
          ['INSERT INTO played (user_id, course_id, created_at) SELECT user_id, ?, created_at FROM played WHERE course_id = ? ON CONFLICT (user_id, course_id) DO NOTHING', id, old],
          ['DELETE FROM ratings WHERE course_id = ?', old],
          ['DELETE FROM played WHERE course_id = ?', old],
          ['UPDATE proposals SET course_id = ? WHERE course_id = ?', id, old],
        ])
      }
    } catch (error) {
      // Bez převodu zůstanou data pod starým ID do příště, účet kvůli tomu spadnout nesmí.
      log(error)
    }
  }

  async function account(request) {
    const token = request.headers.get('authorization')?.match(/^Bearer (\S+)$/)?.[1]
    const identity = token && (await verify(token))
    if (!identity) throw new Refuse(401, 'signin')
    const find = () => db.all('SELECT id, name, blocked FROM users WHERE provider_id = ?', identity.id)
    let [user] = await find()
    if (!user) {
      const name = (identity.name || 'Hráč').slice(0, 80)
      await db.run('INSERT INTO users (id, provider_id, name, created_at) VALUES (?, ?, ?, ?) ON CONFLICT (provider_id) DO NOTHING', uuid(), identity.id, name, stamp())
      ;[user] = await find()
    }
    if (user.blocked) throw new Refuse(403, 'blocked')
    return { ...user, admin: isAdmin(identity) }
  }
  async function admin(request) {
    const user = await account(request)
    if (!user.admin) throw new Refuse(403, 'admin')
    return user
  }
  async function known(id) {
    const course = await catalogue.find(id)
    if (!course) throw new Refuse(404, 'course')
    return course
  }
  async function body(request) {
    try {
      const value = await request.json()
      if (value && typeof value === 'object') return value
    } catch {
      // Spadne na stejnou odpověď jako špatný tvar.
    }
    throw new Refuse(400, 'body')
  }

  async function ratings() {
    const rows = await db.all('SELECT course_id, AVG(stars) AS average, COUNT(stars) AS count FROM ratings WHERE stars IS NOT NULL GROUP BY course_id')
    return Object.fromEntries(rows.map((row) => [row.course_id, { average: Math.round(row.average * 10) / 10, count: Number(row.count) }]))
  }

  async function me(request) {
    const user = await account(request)
    const [marks, played, proposals] = await Promise.all([
      db.all('SELECT course_id, stars, waiting FROM ratings WHERE user_id = ?', user.id),
      db.all('SELECT course_id FROM played WHERE user_id = ?', user.id),
      db.all('SELECT id, kind, course_id, title, state, note, answer, created_at FROM proposals WHERE user_id = ? ORDER BY created_at DESC LIMIT 50', user.id),
    ])
    return {
      name: user.name, admin: user.admin,
      ratings: Object.fromEntries(marks.map((row) => [row.course_id, { stars: row.waiting ?? row.stars, waiting: row.waiting !== null }])),
      played: played.map((row) => row.course_id),
      proposals: proposals.map((row) => ({
        id: row.id, kind: row.kind, course: row.course_id, title: row.title, note: row.note, answer: row.answer, created: row.created_at,
        state: row.state === 'approving' ? 'pending' : row.state,
      })),
    }
  }

  async function rate(request, courseId) {
    const user = await account(request)
    await known(courseId)
    const { stars } = await body(request)
    if (!Number.isInteger(stars) || stars < 1 || stars > 5) throw new Refuse(400, 'range')
    await db.run(
      `INSERT INTO ratings (user_id, course_id, waiting, updated_at) VALUES (?, ?, ?, ?)
       ON CONFLICT (user_id, course_id) DO UPDATE SET waiting = excluded.waiting, updated_at = excluded.updated_at`,
      user.id, courseId, stars, stamp(),
    )
    return { stars, waiting: true }
  }
  async function unrate(request, courseId) {
    const user = await account(request)
    await db.run('DELETE FROM ratings WHERE user_id = ? AND course_id = ?', user.id, courseId)
    return {}
  }

  /** Přidání po jednom i hromadné převzetí toho, co bylo jen v prohlížeči. */
  async function addPlayed(request) {
    const user = await account(request)
    const { ids } = await body(request)
    if (!Array.isArray(ids) || ids.length > 5000) throw new Refuse(400, 'body')
    // Obvyklé je jedno hřiště po klepnutí na praporek, celý rejstřík je jen na hromadné převzetí.
    const few = ids.length <= 10
    const valid = new Set((few ? (await Promise.all(ids.map((id) => catalogue.find(String(id))))).filter(Boolean) : await catalogue.courses()).map((course) => course.id))
    const list = [...new Set(ids)].filter((id) => valid.has(id))
    for (let i = 0; i < list.length; i += 50) {
      await db.batch(list.slice(i, i + 50).map((id) => [
        'INSERT INTO played (user_id, course_id, created_at) VALUES (?, ?, ?) ON CONFLICT (user_id, course_id) DO NOTHING', user.id, id, stamp(),
      ]))
    }
    return {}
  }
  async function removePlayed(request, courseId) {
    const user = await account(request)
    await db.run('DELETE FROM played WHERE user_id = ? AND course_id = ?', user.id, courseId)
    return {}
  }

  async function propose(request) {
    const user = await account(request)
    const [{ waiting }] = await db.all("SELECT COUNT(*) AS waiting FROM proposals WHERE user_id = ? AND state IN ('pending', 'question', 'approving')", user.id)
    if (Number(waiting) >= MAX_WAITING) throw new Refuse(429, 'many')
    if (Number(request.headers.get('content-length') ?? 0) > MAX_FILE + 100_000) throw new Refuse(413, 'size')
    let form, input
    try {
      form = await request.formData()
      input = JSON.parse(form.get('data'))
    } catch {
      throw new Refuse(400, 'body')
    }
    const rules = Object.hasOwn(DRUHY, input?.kind) ? DRUHY[input.kind] : null
    if (!rules) throw new Refuse(400, 'body')
    if (rules.needsCourse) await known(input.course)
    const course = rules.needsCourse ? await catalogue.course(input.course) : null
    const data = rules.clean(input.values ?? {}, course, { cards: await catalogue.cards() })
    const source = typeof input.source === 'string' ? input.source.trim() : ''
    if (!source || source.length > 500) throw new Refuse(400, 'source')

    const upload = form.get('file')
    let file = null
    if (upload && typeof upload !== 'string' && upload.size > 0) {
      if (upload.size > MAX_FILE) throw new Refuse(413, 'size')
      const bytes = new Uint8Array(await upload.arrayBuffer())
      const type = fileType(bytes)
      if (!type || (rules.needsPhoto && type !== 'image/jpeg')) throw new Refuse(400, 'file')
      file = { type, bytes }
    }
    if (rules.needsPhoto && !file) throw new Refuse(400, 'file')

    const id = uuid()
    await db.batch([
      ['INSERT INTO proposals (id, user_id, kind, course_id, title, data, source, state, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)',
        id, user.id, input.kind, rules.needsCourse ? input.course : null, rules.title(data), JSON.stringify(data), source, 'pending', stamp()],
      ...(file ? [['INSERT INTO files (id, proposal_id, type, body) VALUES (?, ?, ?, ?)', uuid(), id, file.type, file.bytes]] : []),
    ])
    return { id }
  }
  async function answer(request, id) {
    const user = await account(request)
    const { text } = await body(request)
    if (typeof text !== 'string' || !text.trim() || text.length > 500) throw new Refuse(400, 'source')
    const { changes } = await db.run("UPDATE proposals SET answer = ?, state = 'pending' WHERE id = ? AND user_id = ? AND state = 'question'", text.trim(), id, user.id)
    if (changes !== 1) throw new Refuse(409, 'state')
    return {}
  }

  /** Schválené návrhy zůstávají kvůli historii katalogu, ale bez vazby na člověka. */
  async function forget(request) {
    const user = await account(request)
    const open = "user_id = ? AND state <> 'approved'"
    await db.batch([
      ['DELETE FROM ratings WHERE user_id = ?', user.id],
      ['DELETE FROM played WHERE user_id = ?', user.id],
      [`DELETE FROM files WHERE proposal_id IN (SELECT id FROM proposals WHERE ${open})`, user.id],
      [`DELETE FROM proposals WHERE ${open}`, user.id],
      ['UPDATE proposals SET user_id = NULL WHERE user_id = ?', user.id],
      ['DELETE FROM users WHERE id = ?', user.id],
    ])
    return {}
  }

  /* ---------- správa ---------- */
  /** Čtyřicet najednou: ke každému návrhu se čte hřiště a Workers zdarma dovolí 50 dotazů ven. */
  async function queue(request) {
    await admin(request)
    const [rows, files, marks, courses, cards] = await Promise.all([
      db.all(`SELECT p.id, p.kind, p.course_id, p.title, p.data, p.source, p.answer, p.state, p.note, p.result_url, p.created_at, u.name
        FROM proposals p LEFT JOIN users u ON u.id = p.user_id
        ORDER BY CASE WHEN p.state IN ('pending', 'approving') THEN 0 WHEN p.state = 'question' THEN 1 ELSE 2 END, p.created_at DESC LIMIT 40`),
      db.all('SELECT id, proposal_id, type FROM files'),
      db.all('SELECT r.user_id, r.course_id, r.waiting, r.stars, r.updated_at, u.name FROM ratings r JOIN users u ON u.id = r.user_id WHERE r.waiting IS NOT NULL ORDER BY r.updated_at LIMIT 500'),
      catalogue.courses(), catalogue.cards(),
    ])
    const names = new Map(courses.map((course) => [course.id, course.name]))
    const needed = [...new Set(rows.filter((row) => row.course_id && ['pending', 'question'].includes(row.state) && names.has(row.course_id)).map((row) => row.course_id))]
    const details = new Map(await Promise.all(needed.map(async (id) => [id, await catalogue.course(id)])))
    return {
      publishing: Boolean(publisher),
      proposals: rows.map((row) => {
        const data = JSON.parse(row.data)
        const course = details.get(row.course_id) ?? null
        const open = ['pending', 'question'].includes(row.state)
        return {
          id: row.id, course: row.course_id, name: names.get(row.course_id) ?? data.name ?? '', title: row.title, who: row.name ?? 'smazaný účet',
          created: row.created_at, state: row.state, source: row.source, answer: row.answer, note: row.note, url: row.result_url,
          rows: DRUHY[row.kind].rows(data), checks: open ? DRUHY[row.kind].checks(data, course, { courses, cards }) : [],
          files: files.filter((file) => file.proposal_id === row.id).map(({ id, type }) => ({ id, type })),
        }
      }),
      ratings: marks.map((row) => ({ user: row.user_id, course: row.course_id, name: names.get(row.course_id) ?? row.course_id, stars: row.waiting, before: row.stars, who: row.name, updated: row.updated_at })),
    }
  }

  async function file(request, id) {
    await admin(request)
    const [row] = await db.all('SELECT type, body FROM files WHERE id = ?', id)
    if (!row) throw new Refuse(404, 'file')
    return new Response(new Uint8Array(row.body), { headers: { 'content-type': row.type, 'x-content-type-options': 'nosniff', 'cache-control': 'private, no-store' } })
  }

  async function decide(request, id) {
    await admin(request)
    const { decision, note = '' } = await body(request)
    if (typeof note !== 'string' || note.length > 500) throw new Refuse(400, 'body')
    const move = async (from, to, extra = '', ...values) => {
      const { changes } = await db.run(`UPDATE proposals SET state = ?${extra} WHERE id = ? AND state IN (${from.map(() => '?').join(', ')})`, to, ...values, id, ...from)
      if (changes !== 1) throw new Refuse(409, 'state')
    }
    if (decision === 'question' && !note.trim()) throw new Refuse(400, 'note')
    if (decision === 'reject' || decision === 'question') {
      await move(['pending', 'question'], decision === 'reject' ? 'rejected' : 'question', ', note = ?, decided_at = ?', note.trim(), stamp())
      return {}
    }
    if (decision === 'reopen') {
      await move(['rejected', 'question'], 'pending', ', decided_at = NULL')
      return {}
    }
    if (decision !== 'approve') throw new Refuse(400, 'body')

    // Mezistav brání tomu, aby dvojí kliknutí založilo dva pull requesty.
    await move(['pending', 'question'], 'approving')
    try {
      const [row] = await db.all('SELECT kind, course_id, title, data, source FROM proposals WHERE id = ?', id)
      const data = JSON.parse(row.data)
      let url = null
      if (DRUHY[row.kind].needsCourse && !publisher) throw new Refuse(503, 'publisher')
      const files = await db.all('SELECT type, body FROM files WHERE proposal_id = ?', id)
      const changes = await DRUHY[row.kind].publish({
        id, data, courseId: row.course_id, source: row.source, today: stamp().slice(0, 10), publisher, site,
        files: files.map((item) => ({ type: item.type, body: new Uint8Array(item.body) })),
      })
      if (changes) {
        const rows = DRUHY[row.kind].rows(data)
        url = await publisher.propose({
          branch: `navrh/${id}`, title: `${row.course_id}: ${row.title}`, files: changes,
          // Jméno přispěvatele do veřejného repozitáře nepatří. Cizí text jde do bloku kódu, aby v něm neožily odkazy ani zmínky.
          body: `Návrh z webu, schválený ve správě katalogu.\n\n\`\`\`\n${[...rows.map((item) => `${item.name}: ${item.from} -> ${item.to}`), `Zdroj: ${row.source}`].join('\n').replace(/`/g, "'")}\n\`\`\`\n`,
        })
      }
      await db.run("UPDATE proposals SET state = 'approved', note = ?, result_url = ?, decided_at = ? WHERE id = ?", note.trim(), url, stamp(), id)
      return { url }
    } catch (error) {
      await db.run("UPDATE proposals SET state = 'pending' WHERE id = ? AND state = 'approving'", id)
      if (error instanceof Refuse || error instanceof Bad) throw error
      log(error)
      throw new Refuse(502, 'publisher')
    }
  }

  async function decideRatings(request) {
    await admin(request)
    const { approve, items } = await body(request)
    if (typeof approve !== 'boolean' || !Array.isArray(items) || items.length > 500) throw new Refuse(400, 'body')
    // Známka v podmínce: kdo ji mezitím změnil, tomu se neschválí nic, co správce neviděl.
    for (let i = 0; i < items.length; i += 50) {
      await db.batch(items.slice(i, i + 50).map(({ user, course, stars }) => [
        `UPDATE ratings SET ${approve ? 'stars = waiting, ' : ''}waiting = NULL WHERE user_id = ? AND course_id = ? AND waiting = ?`, String(user), String(course), Number(stars),
      ]))
    }
    await db.run('DELETE FROM ratings WHERE stars IS NULL AND waiting IS NULL')
    return {}
  }

  /** Potvrzení, že se údaje od poslední kontroly nezměnily. Jeden pull request pro všechna vybraná hřiště. */
  async function verified(request) {
    await admin(request)
    if (!publisher) throw new Refuse(503, 'publisher')
    const { ids } = await body(request)
    if (!Array.isArray(ids) || ids.length === 0 || ids.length > 15) throw new Refuse(400, 'body')
    const today = stamp().slice(0, 10)
    const files = []
    for (const id of new Set(ids)) {
      await known(id)
      const path = `courses/${id}.json`
      const course = JSON.parse(await publisher.read(path))
      files.push({ path, content: `${JSON.stringify({ ...course, updatedAt: `${today}T00:00:00.000Z` }, null, 2)}\n` })
    }
    try {
      return { url: await publisher.propose({ branch: `overeni/${uuid()}`, title: `Ověření údajů ${today} (${files.length})`, body: `Údaje beze změny, ověřené k ${today}:\n\n${files.map(({ path }) => `- \`${path}\``).join('\n')}\n`, files }) }
    } catch (error) {
      log(error)
      throw new Refuse(502, 'publisher')
    }
  }

  const ROUTES = [
    ['GET', /^\/ratings$/, ratings, { public: true }],
    ['GET', /^\/me$/, me],
    ['DELETE', /^\/me$/, forget],
    ['PUT', /^\/courses\/([\w-]+)\/rating$/, rate],
    ['DELETE', /^\/courses\/([\w-]+)\/rating$/, unrate],
    ['POST', /^\/played$/, addPlayed],
    ['DELETE', /^\/played\/([\w-]+)$/, removePlayed],
    ['POST', /^\/proposals$/, propose],
    ['POST', /^\/proposals\/([\w-]+)\/answer$/, answer],
    ['GET', /^\/admin\/queue$/, queue],
    ['GET', /^\/admin\/files\/([\w-]+)$/, file],
    ['POST', /^\/admin\/proposals\/([\w-]+)$/, decide],
    ['POST', /^\/admin\/ratings$/, decideRatings],
    ['POST', /^\/admin\/verified$/, verified],
  ]

  return async function handle(request) {
    const path = new URL(request.url).pathname.replace(/^\/api(?=\/)/, '')
    const origin = request.headers.get('origin')
    const route = ROUTES.find(([method, pattern]) => method === request.method && pattern.test(path))
    const cors = route?.[3]?.public
      ? { 'access-control-allow-origin': '*' }
      : { vary: 'Origin', ...(origins.includes(origin) ? { 'access-control-allow-origin': origin } : {}) }
    if (request.method === 'OPTIONS') {
      return new Response(null, { status: 204, headers: { ...cors, 'access-control-allow-methods': 'GET, PUT, POST, DELETE', 'access-control-allow-headers': 'authorization, content-type', 'access-control-max-age': '86400' } })
    }
    const reply = (value, status = 200) =>
      new Response(JSON.stringify(value), {
        status,
        headers: { ...cors, 'content-type': 'application/json; charset=utf-8', 'cache-control': route?.[3]?.public && status === 200 ? 'public, max-age=300' : 'no-store' },
      })
    if (!route) return reply({ error: 'route' }, 404)
    try {
      await settle()
      const result = await route[2](request, path.match(route[1])[1])
      if (!(result instanceof Response)) return reply(result)
      for (const [name, value] of Object.entries(cors)) result.headers.set(name, value)
      return result
    } catch (error) {
      if (error instanceof Refuse) return reply({ error: error.message }, error.status)
      if (error instanceof Bad) return reply({ error: error.message }, 400)
      log(error)
      return reply({ error: 'server' }, 500)
    }
  }
}

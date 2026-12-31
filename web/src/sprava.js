/** Správa katalogu: fronta návrhů, známky a stáří údajů. */
import { dot, el, load, settings } from './spolecne.js'
import { api, ApiError, onAccount, signIn } from './ucet.js'

const box = document.getElementById('sprava')
const tabs = [...document.querySelectorAll('[data-tab]')]
const state = { tab: 'navrhy', id: '', queue: null, courses: [], error: '', result: null, note: '', picked: new Set() }
const STATES = { pending: 'Čeká', question: 'Vráceno s dotazem', approving: 'Zpracovává se', approved: 'Schváleno', rejected: 'Zamítnuto' }
const ERRORS = {
  state: 'Návrh mezitím někdo vyřídil.', note: 'Napište do poznámky, na co se ptáte.',
  publisher: 'Změnu se nepodařilo předat na GitHub. Návrh zůstal ve frontě.', admin: 'Tenhle účet správu nemá.',
}
const when = (iso) => new Date(iso).toLocaleString('cs-CZ', { day: 'numeric', month: 'numeric', year: 'numeric', hour: 'numeric', minute: '2-digit' })
const cekaji = (n) => (n === 0 ? 'Vše vyřízeno' : `Čeká ${n} ${n === 1 ? 'návrh' : n < 5 ? 'návrhy' : 'návrhů'}`)
const safe = (url) => (/^https?:\/\//.test(url ?? '') ? url : '')

const button = (text, action, className = 'btn plain') => {
  const node = el('button', { type: 'button', className }, text)
  node.addEventListener('click', async () => {
    node.disabled = true
    state.error = ''
    try {
      await action()
    } catch (error) {
      console.error(error)
      state.error = (error instanceof ApiError && ERRORS[error.message]) || 'Nepovedlo se to uložit. Zkuste to znovu.'
      state.queue = await api('GET', '/admin/queue').catch(() => state.queue)
    }
    node.disabled = false
    draw()
  })
  return node
}
const refresh = async () => { state.queue = await api('GET', '/admin/queue') }

function navrhy() {
  const list = state.queue.proposals
  const item = list.find((one) => one.id === state.id) ?? list[0]
  const queue = el('section', { className: 'queue', ariaLabel: 'Fronta' }, el('h1', {}, cekaji(list.filter((one) => one.state === 'pending').length)),
    ...list.map((one) => {
      const row = el('button', { type: 'button' }, el('strong', {}, one.name), el('span', {}, one.title), el('small', {}, one.state === 'pending' ? `${one.who}, ${when(one.created)}` : STATES[one.state]))
      row.setAttribute('aria-pressed', String(one === item))
      row.addEventListener('click', () => { state.id = one.id; state.error = ''; state.note = ''; draw(); box.querySelector('.detail').scrollIntoView({ block: 'nearest' }) })
      return row
    }))
  if (!item) return [queue]
  // Poznámka přežije překreslení po chybě.
  const note = el('input', { maxLength: 500, value: state.note })
  note.addEventListener('input', () => { state.note = note.value })
  const decide = (decision) => async () => {
    state.id = item.id
    await api('POST', `/admin/proposals/${item.id}`, { decision, note: note.value })
    state.note = ''
    await refresh()
  }
  const files = el('div', { className: 'stack' })
  for (const file of item.files) {
    api('GET', `/admin/files/${file.id}`).then((blob) => {
      const url = URL.createObjectURL(blob)
      files.append(file.type === 'image/jpeg' ? el('img', { src: url, alt: 'Příloha návrhu' }) : el('a', { href: url, target: '_blank' }, 'Otevřít přiložené PDF'))
    }).catch(console.error)
  }
  const open = item.state === 'pending' || item.state === 'question'
  const detail = el('section', { className: 'detail', ariaLabel: 'Návrh' },
    el('div', {}, el('h2', {}, item.course ? el('a', { href: `${settings.root}course/${item.course}/${settings.suffix}` }, item.name) : item.name), el('p', { className: 'note' }, `${item.title}. ${item.who}, ${when(item.created)}`)),
    el('div', { className: 'changes' }, ...item.rows.map((row) => el('div', {}, el('span', {}, row.name), el('del', {}, row.from), el('strong', {}, row.to)))),
    el('div', { className: 'halves' },
      item.checks.length > 0 ? el('div', { className: 'stack' }, el('h3', {}, 'Automatická kontrola'), ...item.checks.map((check) => el('div', { className: 'checkrow' }, el('b', { className: check.ok ? 'ok' : 'warn' }, check.ok ? 'V pořádku' : 'Pozor'), el('span', {}, check.text)))) : null,
      el('div', { className: 'stack' }, el('h3', {}, 'Doložený zdroj'), el('p', {}, item.source), item.answer ? el('p', {}, el('b', {}, 'Odpověď: '), item.answer) : null, files)),
    item.note ? el('p', {}, el('b', {}, 'Poznámka: '), item.note) : null,
    open ? el('label', {}, 'Poznámka pro přispěvatele', note) : null,
    open ? el('div', { className: 'chips' }, button('Schválit', decide('approve'), 'btn'), button('Vrátit s dotazem', decide('question')), button('Zamítnout', decide('reject'), 'btn plain danger')) : null,
    state.error ? el('p', { className: 'warn', role: 'alert' }, state.error) : null)
  if (!open) {
    const text = item.state !== 'approved' ? STATES[item.state] : item.url ? 'Schváleno. Změna se zveřejní sloučením pull requestu.' : 'Schváleno. Do katalogu ji je potřeba doplnit ručně.'
    detail.append(el('div', { className: 'done', role: 'status' }, el('strong', {}, text),
      safe(item.url) ? el('a', { href: item.url }, 'Otevřít pull request') : null, item.state === 'rejected' ? button('Vzít zpět', decide('reopen')) : null))
  }
  return [queue, detail]
}

function znamky() {
  const list = state.queue.ratings
  const send = (approve, items) => async () => {
    await api('POST', '/admin/ratings', { approve, items: items.map(({ user, course, stars }) => ({ user, course, stars })) })
    await refresh()
  }
  return [el('section', { className: 'wrap' }, el('div', { className: 'title' }, el('h1', {}, list.length > 0 ? `Čeká známek: ${list.length}` : 'Vše vyřízeno'), list.length > 0 ? button('Schválit všechny', send(true, list), 'btn') : null),
    el('div', {}, ...list.map((mark) => el('div', { className: 'markrow' }, el('strong', {}, mark.name), el('span', {}, mark.before ? `${mark.before} → ${mark.stars} z 5` : `${mark.stars} z 5`), el('span', { className: 'note' }, `${mark.who}, ${when(mark.updated)}`), button('Schválit', send(true, [mark])), button('Zamítnout', send(false, [mark]), 'btn plain danger')))),
    state.error ? el('p', { className: 'warn', role: 'alert' }, state.error) : null)]
}

const MAX = 15
function stari() {
  const limit = Date.now() - 365 * 864e5
  const fresh = state.courses.filter((course) => course.u && Date.parse(course.u) >= limit)
  const none = state.courses.filter((course) => !course.u)
  const old = state.courses.filter((course) => course.u && Date.parse(course.u) < limit).sort((a, b) => a.u.localeCompare(b.u))
  const { picked } = state
  const save = button(`Ověřeno dnes (${picked.size})`, async () => {
    state.result = await api('POST', '/admin/verified', { ids: [...picked] })
    picked.clear()
  }, 'btn')
  save.disabled = picked.size === 0
  const row = (course) => {
    const input = el('input', { type: 'checkbox', checked: picked.has(course.id), disabled: !picked.has(course.id) && picked.size >= MAX })
    input.addEventListener('change', () => {
      picked[input.checked ? 'add' : 'delete'](course.id)
      const top = box.querySelector('.pickable').scrollTop
      draw()
      box.querySelector('.pickable').scrollTop = top
      box.querySelector(`[data-id="${CSS.escape(course.id)}"]`).focus({ preventScroll: true })
    })
    input.dataset.id = course.id
    return el('label', { className: 'check' }, input, el('span', {}, el('strong', {}, course.n), ' ', dot(course.h), el('small', {}, course.u ? `ověřeno ${new Date(course.u).toLocaleDateString('cs-CZ')}` : 'stáří neznámé')))
  }
  const figure = (value, text) => el('div', {}, el('dt', {}, text), el('dd', {}, String(value)))
  return [el('div', { className: 'wrap halves' },
    el('section', { className: 'stack' }, el('h1', {}, 'Slevové karty podle sezony'), ...settings.cards.map((card) => el('div', { className: 'cardrow' }, el('strong', {}, card.name), el('b', { className: card.ok ? 'ok' : 'warn' }, card.ok ? 'V pořádku' : 'Ověřit'), el('span', { className: 'note' }, `Hřišť: ${card.count}. ${card.text}`)))),
    el('section', { className: 'stack' }, el('h1', {}, 'Normy a pary'),
      el('dl', { className: 'figures' }, figure(fresh.length, 'ověřeno do 12 měsíců'), figure(old.length, 'starší než 12 měsíců'), figure(none.length, 'bez data ověření')),
      el('p', { className: 'note' }, `Označte hřiště, u kterých údaje souhlasí se současnou scorekartou klubu, nejvýš ${MAX} najednou.`),
      el('div', { className: 'chips' }, save),
      state.result ? el('p', { className: 'done', role: 'status' }, 'Připraveno, zveřejní se sloučením. ', safe(state.result.url) ? el('a', { href: state.result.url }, 'Otevřít pull request') : null) : null,
      state.error ? el('p', { className: 'warn', role: 'alert' }, state.error) : null,
      el('div', { className: 'pickable' }, ...[...old, ...none].map(row))))]
}

function draw() {
  for (const tab of tabs) tab.setAttribute('aria-pressed', String(tab.dataset.tab === state.tab))
  box.className = state.tab === 'navrhy' ? 'inbox' : ''
  box.replaceChildren(...{ navrhy, znamky, stari }[state.tab]())
}
for (const tab of tabs) tab.addEventListener('click', () => { if (state.queue) { state.tab = tab.dataset.tab; state.error = ''; draw() } })

onAccount(async (me) => {
  if (!me?.admin) {
    state.queue = null
    const button = el('button', { type: 'button', className: 'btn' }, 'Přihlásit se')
    button.addEventListener('click', signIn)
    box.className = ''
    box.replaceChildren(el('div', { className: 'wrap' }, el('p', {}, me ? ERRORS.admin : 'Správu vidí jen přihlášený správce.'), me ? '' : el('div', {}, button)))
    return
  }
  try {
    ;[state.queue, { courses: state.courses }] = await Promise.all([api('GET', '/admin/queue'), load('katalog.json')])
    draw()
  } catch (error) {
    console.error(error)
    box.replaceChildren(el('p', { className: 'wrap warn' }, 'Frontu se nepodařilo načíst. Obnovte stránku.'))
  }
})

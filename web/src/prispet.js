/** Formulář pro návrhy a přehled vlastních návrhů. */
import { el, load, settings, store, t } from './spolecne.js'
import { api, onAccount, problem, reload, signInButton, signOut, fail } from './ucet.js'
import { chyby, hodnoty, normy } from './zmeny.js'

const byId = (id) => document.getElementById(id)
const form = byId('navrh')
const field = (name) => form.elements[name]
const query = new URLSearchParams(location.search)
const names = new Intl.DisplayNames([settings.locale], { type: 'region' })
const MAX_FILE = 1.4 * 1024 * 1024

const state = { kind: ['oprava', 'karta', 'nove', 'fotka'].includes(query.get('kind')) ? query.get('kind') : 'oprava', id: query.get('course') ?? '', course: null }
const byLabel = new Map()

const show = (value) => (value === undefined || value === null ? t('missing') : typeof value === 'number' ? value.toLocaleString(settings.locale, { maximumFractionDigits: 6 }) : value)
/** Prázdné pole je „neměnit“. Nečitelné číslo je NaN a chytí ho kontrola. */
const number = (text) => (/^-?\d+([.,]\d+)?$/.test(text) ? Number(text.replace(',', '.')) : NaN)

function pole(key, value, label, numeric) {
  const input = el('input', { value: value === undefined ? '' : numeric ? show(value) : value, autocomplete: 'off', ariaLabel: label, inputMode: numeric ? 'decimal' : 'text' })
  input.dataset.key = key
  if (numeric) input.dataset.number = '1'
  // Porovnává se s tím, co v poli bylo, aby zaokrouhlené zobrazení nevypadalo jako změna.
  input.dataset.was = input.value
  return input
}

function udaje() {
  byId('udaje').hidden = state.kind !== 'oprava' || !state.course
  if (!state.course) return
  const now = hodnoty(state.course)
  byId('normy').replaceChildren(
    el('div', { className: 'norm head', ariaHidden: 'true' }, el('span'), el('span', {}, 'Course Rating'), el('span', {}, 'Slope Rating')),
    ...normy(state.course).map(({ key, tee, loop, sex }) => {
      const name = [loop, tee, sex && t(sex)].filter(Boolean).join(', ')
      return el('div', { className: 'norm' }, el('strong', {}, name),
        ...['courseRating', 'slopeRating'].map((what) => pole(`${key}/${what}`, now[`${key}/${what}`], `${name}, ${what === 'courseRating' ? 'Course' : 'Slope'} Rating`, true)))
    }))
  byId('kontakt').replaceChildren(...['lat', 'lon', 'contact/web', 'contact/phone', 'contact/email'].map((key) => {
    const label = t(key.replace('contact/', ''))
    return el('label', {}, label, pole(key, now[key], label, key.length === 3))
  }))
}

function values() {
  if (state.kind === 'karta') {
    const percent = field('percent').value.trim()
    return { card: field('card').value, name: field('cardName').value.trim(), percent: percent ? number(percent) : null, days: field('days').value, url: field('url').value.trim() }
  }
  if (state.kind === 'nove') return { name: field('name').value.trim(), region: field('region').value.trim(), web: field('web').value.trim() }
  if (state.kind === 'fotka') return { author: field('author').value.trim(), rights: field('rights').checked }
  const changes = {}
  for (const input of byId('udaje').querySelectorAll('[data-key]')) {
    const text = input.value.trim()
    if (text && text !== input.dataset.was) changes[input.dataset.key] = input.dataset.number ? number(text) : text
  }
  return { changes }
}

function rows(value) {
  if (state.kind === 'oprava') {
    const now = state.course ? hodnoty(state.course) : {}
    return Object.entries(value.changes).map(([key, next]) => {
      const input = byId('udaje').querySelector(`[data-key="${CSS.escape(key)}"]`)
      return [input.ariaLabel, show(now[key]), input.value.trim()]
    })
  }
  if (state.kind === 'karta') {
    const name = value.card ? field('card').selectedOptions[0].text : value.name
    return name && state.course ? [[t('k_card'), '', [name, field('percent').value && `${field('percent').value} %`, field('days').selectedOptions[0].text].filter(Boolean).join(', ')]] : []
  }
  if (state.kind === 'nove') return value.name ? [[t('k_new'), '', [value.name, value.region].filter(Boolean).join(', ')]] : []
  return value.author && state.course ? [[t('k_photo'), '', `${value.author}, CC BY-SA 4.0`]] : []
}

function prekresli() {
  for (const chip of form.querySelectorAll('[data-kind]')) chip.setAttribute('aria-pressed', String(chip.dataset.kind === state.kind))
  for (const part of form.querySelectorAll('[data-for]')) part.hidden = !part.dataset.for.split(' ').includes(state.kind)
  if (!state.course) byId('udaje').hidden = true
  byId('p-jina').hidden = field('card').value !== ''
  byId('p-soubor').textContent = t(state.kind === 'fotka' ? 'f_photo' : 'f_file')
  field('file').accept = state.kind === 'fotka' ? 'image/*' : 'image/*,application/pdf'
  zmeny()
}
function zmeny() {
  const list = rows(values())
  byId('zmeny').replaceChildren(...(list.length > 0
    ? list.map(([name, from, to]) => el('div', {}, el('dt', {}, name), el('dd', {}, from ? el('del', {}, from) : null, ' ', el('strong', {}, to))))
    : [el('div', {}, t('none_yet'))]))
  byId('chyba').textContent = ''
  byId('hotovo').hidden = true
}

async function vyber(id) {
  state.id = id
  state.course = null
  if (id) {
    try {
      const response = await fetch(`${settings.root}course/${encodeURIComponent(id)}.json`)
      if (!response.ok) throw new Error(String(response.status))
      const course = await response.json()
      if (state.id !== id) return
      state.course = course
    } catch (error) {
      console.error(error)
      byId('chyba').textContent = t('load_err')
      return
    }
  }
  udaje()
  prekresli()
}

/** Fotku zmenší a uloží znovu jako JPEG. Tím z ní zmizí i poloha a údaje o telefonu. */
async function priprav(file) {
  if (file.type === 'application/pdf' && state.kind !== 'fotka') {
    if (file.size > MAX_FILE) throw new Error('file')
    return file
  }
  const image = await createImageBitmap(file).catch(() => { throw new Error('file') })
  for (const [longest, quality] of [[2000, 0.85], [1600, 0.8], [1280, 0.7]]) {
    const scale = Math.min(1, longest / Math.max(image.width, image.height))
    const canvas = el('canvas', { width: Math.round(image.width * scale), height: Math.round(image.height * scale) })
    canvas.getContext('2d').drawImage(image, 0, 0, canvas.width, canvas.height)
    const blob = await new Promise((resolve) => canvas.toBlob(resolve, 'image/jpeg', quality))
    if (blob && blob.size <= MAX_FILE) return blob
  }
  throw new Error('file')
}

function kontrola(value) {
  if (state.kind !== 'nove' && !state.course) return 'f_pick'
  if (state.kind === 'oprava') {
    const [code] = chyby(state.course, value.changes)
    if (code) return `e_${code}`
  }
  if (state.kind === 'karta') {
    if (!value.card && !value.name) return 'e_name'
    if (value.percent !== null && !(Number.isInteger(value.percent) && value.percent >= 1 && value.percent <= 100)) return 'e_range'
    if (value.url && !/^https?:\/\//.test(value.url)) return 'e_contact'
  }
  if (state.kind === 'nove') {
    if (!value.name) return 'e_name'
    if (value.web && !/^https?:\/\//.test(value.web)) return 'e_contact'
  }
  if (state.kind === 'fotka') {
    if (!value.author || !value.rights) return 'e_rights'
    if (!field('file').files[0]) return 'e_file'
  }
  return field('source').value.trim() ? '' : 'e_source'
}

async function odesli(event) {
  event.preventDefault()
  const value = values()
  const wrong = kontrola(value)
  byId('chyba').textContent = wrong ? t(wrong) : ''
  if (wrong) return
  const button = byId('odeslat')
  button.disabled = true
  try {
    const data = new FormData()
    data.set('data', JSON.stringify({ kind: state.kind, course: state.kind === 'nove' ? null : state.id, values: value, source: field('source').value.trim() }))
    const [file] = field('file').files
    if (file) data.set('file', await priprav(file), 'priloha')
    await api('POST', '/proposals', data)
    for (const input of form.querySelectorAll('.fields input:not(#p-hriste)')) {
      if (input.type === 'checkbox') input.checked = false
      else input.value = ''
    }
    udaje()
    prekresli()
    byId('hotovo').hidden = false
    await reload()
  } catch (error) {
    byId('chyba').textContent = error.message === 'file' ? t('e_file') : problem(error)
  } finally {
    button.disabled = false
  }
}

function moje(proposals) {
  byId('mine').hidden = proposals.length === 0
  byId('moje').replaceChildren(...proposals.map((item) => {
    const course = byLabel.get(item.course)
    const node = el('li', {}, el('strong', {}, [course?.name, typeof item.title === 'string' ? nazev(item) : ''].filter(Boolean).join(': ')),
      el('b', { className: item.state }, t(`s_${item.state}`)),
      el('small', {}, new Date(item.created).toLocaleDateString(settings.locale)))
    if (item.note) node.append(el('p', {}, item.note))
    if (item.state === 'question') {
      const input = el('input', { ariaLabel: t('answer'), placeholder: t('answer'), maxLength: 500 })
      const button = el('button', { type: 'button', className: 'btn plain' }, t('reply'))
      button.addEventListener('click', async () => {
        if (!input.value.trim()) return input.focus()
        try {
          await api('POST', `/proposals/${item.id}/answer`, { text: input.value.trim() })
          await reload()
        } catch (error) {
          fail(error)
        }
      })
      node.append(el('div', { className: 'row' }, el('div', { className: 'grow' }, input), button))
    } else if (item.answer) node.append(el('p', { className: 'note' }, `${t('answer')}: ${item.answer}`))
    return node
  }))
}
const nazev = (item) => form.querySelector(`[data-kind="${item.kind}"]`).textContent

async function start() {
  const courses = (await load('katalog.json')).courses.filter((course) => !course.x)
  const taken = new Set()
  byId('hriste').append(...courses.map((course) => {
    let label = [course.n, course.k, course.r, course.c ? names.of(course.c) : ''].filter(Boolean).join(', ')
    if (taken.has(label)) label += ` (${course.id})`
    taken.add(label)
    byLabel.set(label, { id: course.id, name: course.n }).set(course.id, { label, name: course.n })
    return el('option', { value: label })
  }))
  const input = byId('p-hriste')
  input.addEventListener('input', () => {
    const id = byLabel.get(input.value)?.id ?? ''
    if (id !== state.id) vyber(id)
  })
  if (byLabel.has(state.id)) {
    input.value = byLabel.get(state.id).label
    await vyber(state.id)
  } else state.id = ''

  for (const chip of form.querySelectorAll('[data-kind]')) chip.addEventListener('click', () => { state.kind = chip.dataset.kind; udaje(); prekresli() })
  form.addEventListener('input', zmeny)
  field('card').addEventListener('change', prekresli)
  form.addEventListener('submit', odesli)
  signInButton(byId('prihlasit'), true)
  byId('smazat').addEventListener('click', async () => {
    try {
      await api('DELETE', '/me')
      await signOut()
    } catch (error) {
      fail(error)
    }
  })
  prekresli()
  // Kdo už byl přihlášený, tomu brána při načítání jen neproblikne.
  let ready = !store.get('signed')
  onAccount((me) => {
    ready ||= me !== null
    byId('brana').hidden = me !== null || !ready
    byId('uvnitr').hidden = me === null
    if (me) moje(me.proposals)
  })
  if (!ready) setTimeout(() => { if (!ready) byId('brana').hidden = false }, 4000)
}
start().catch((error) => {
  console.error(error)
  byId('brana').hidden = false
})

/**
 * Účet: přihlášení, tlačítko v hlavičce a volání serveru.
 *
 * Když v `web/config.json` není `ucet`, stránky tlačítko nemají a modul nic
 * nedělá. Knihovna Firebase se stáhne, až když ji někdo opravdu potřebuje.
 */
import { el, page, played, settings, store, t } from './spolecne.js'

const config = settings.ucet
const box = document.getElementById('ucet')
const listeners = []
let auth = null
let me = null

export const enabled = Boolean(config)
export const account = () => me

/** Zavolá `fn` hned a potom při každé změně přihlášení. */
export function onAccount(fn) {
  listeners.push(fn)
  fn(me)
}
function change(next) {
  me = next
  menu()
  for (const fn of listeners) fn(me)
}

export class ApiError extends Error {}

export async function api(method, path, body) {
  const headers = {}
  if (auth?.signedIn()) headers.authorization = `Bearer ${await auth.token()}`
  const form = body instanceof FormData
  if (body && !form) headers['content-type'] = 'application/json'
  const response = await fetch(`${config.api}${path}`, { method, headers, body: form || !body ? body : JSON.stringify(body) })
  if (response.headers.get('content-type')?.includes('json')) {
    const value = await response.json()
    if (!response.ok) throw new ApiError(value.error)
    return value
  }
  if (!response.ok) throw new ApiError('server')
  return response.blob()
}

let marks = null
/** Průměrné známky všech hřišť. Bez serveru web funguje dál, jen bez známek. */
export function ratings() {
  marks ??= enabled ? fetch(`${config.api}/ratings`, { signal: AbortSignal.timeout(3000) }).then((r) => (r.ok ? r.json() : {})).catch(() => ({})) : Promise.resolve({})
  return marks
}

async function firebase() {
  const base = `https://www.gstatic.com/firebasejs/${config.sdk}`
  const [{ initializeApp }, sdk] = await Promise.all([import(`${base}/firebase-app.js`), import(`${base}/firebase-auth.js`)])
  const instance = sdk.getAuth(initializeApp(config.firebase))
  instance.languageCode = settings.lang
  await instance.authStateReady()
  return {
    signedIn: () => instance.currentUser !== null,
    signIn: () => sdk.signInWithPopup(instance, new sdk.GoogleAuthProvider()),
    signOut: () => sdk.signOut(instance),
    token: () => instance.currentUser.getIdToken(),
  }
}

/** Zkušební účty místního náhledu. V ostrém nastavení `dev` není. */
function dev() {
  let token = store.get('dev')
  const ask = () => new Promise((resolve, reject) => {
    const dialog = el('dialog', { className: 'dev' }, el('h2', {}, 'Zkušební přihlášení'))
    for (const [value, text] of [['dev:hrac', 'Jako hráč'], ['dev:spravce', 'Jako správce']]) {
      const button = el('button', { type: 'button', className: 'btn' }, text)
      button.addEventListener('click', () => { dialog.close(); resolve(value) })
      dialog.append(button)
    }
    dialog.addEventListener('cancel', () => reject(new Error('cancel')))
    dialog.addEventListener('close', () => dialog.remove())
    document.body.append(dialog)
    dialog.showModal()
  })
  return {
    signedIn: () => Boolean(token),
    signIn: async () => { token = await ask(); store.set('dev', token) },
    signOut: async () => { token = null; store.set('dev', null) },
    token: async () => token,
  }
}

let loading = null
function provider() {
  loading ??= (async () => (auth = config.dev ? dev() : await firebase()))().catch((error) => {
    loading = null
    throw error
  })
  return loading
}

/** Načte účet a sloučí hřiště odehraná před přihlášením s těmi na účtu. */
async function open() {
  let next = await api('GET', '/me')
  const local = Object.keys(played()).filter((id) => !next.played.includes(id))
  if (local.length > 0) {
    await api('POST', '/played', { ids: local })
    next = { ...next, played: [...next.played, ...local] }
  }
  store.set('played', Object.fromEntries(next.played.map((id) => [id, 1])))
  store.set('signed', true)
  change(next)
  dispatchEvent(new Event('fsgc-played'))
}
export const reload = open

/**
 * Tlačítko pro přihlášení. Knihovna se stáhne už při dotyku, `early` hned:
 * okno otevřené až po delším stahování mobilní prohlížeče zablokují.
 */
export function signInButton(button, early = false) {
  const warm = () => provider().catch(console.error)
  if (early) warm()
  else for (const name of ['pointerenter', 'touchstart', 'focus']) button.addEventListener(name, warm, { once: true, passive: true })
  button.addEventListener('click', signIn)
}

async function signIn() {
  try {
    const service = await provider()
    await service.signIn()
    await open()
  } catch (error) {
    // Zavřené okno není chyba, člověk si to jen rozmyslel.
    if (error.message === 'cancel' || /popup-closed|cancelled-popup/.test(error.code ?? '')) return
    console.error(error)
    // Knihovna už je stažená, druhé klepnutí okno otevře hned.
    if (error.code === 'auth/popup-blocked') return again()
    note(t('signin_err'))
  }
}
export async function signOut() {
  await (await provider()).signOut()
  store.set('signed', null)
  // Seznam patří k účtu, na sdíleném počítači ho nemá vidět další člověk.
  store.set('played', {})
  change(null)
  dispatchEvent(new Event('fsgc-played'))
}

function note(text) {
  const status = el('p', { className: 'toast', role: 'alert' }, text)
  document.body.append(status)
  setTimeout(() => status.remove(), 6000)
}
function again() {
  const button = el('button', { type: 'button', className: 'btn' }, t('signin'))
  const box = el('div', { className: 'toast', role: 'alert' }, button)
  button.addEventListener('click', () => { box.remove(); signIn() })
  document.body.append(box)
  setTimeout(() => box.remove(), 20000)
}
/** Text chyby ze serveru v jazyce stránky. */
export function problem(error) {
  const code = error instanceof ApiError ? error.message : 'server'
  const key = `e_${code === 'size' ? 'file' : code}`
  return t(settings.t[key] ? key : 'e_server')
}
export function fail(error) {
  console.error(error)
  note(problem(error))
}

function menu() {
  if (!box) return
  if (!me) {
    const button = el('button', { type: 'button', className: 'signin' }, el('span', {}, t('signin')))
    button.insertAdjacentHTML('afterbegin', '<svg aria-hidden="true" width="16" height="18" viewBox="0 0 16 18"><circle cx="8" cy="5" r="4" fill="#fff"/><path d="M0 18c0-5 3-8 8-8s8 3 8 8z" fill="#fff"/></svg>')
    button.ariaLabel = t('signin')
    signInButton(button)
    box.replaceChildren(button)
    return
  }
  const out = el('button', { type: 'button' }, t('signout'))
  out.addEventListener('click', signOut)
  const details = el('details', { className: 'lang' }, el('summary', { ariaLabel: me.name }, el('span', { className: 'full' }, me.name.split(' ')[0]), el('span', { className: 'short' }, me.name[0])),
    el('div', { className: 'one' }, el('a', { href: `${page('contribute/')}#mine` }, t('mine_h')),
      me.admin ? el('a', { href: `${settings.root}sprava/${settings.suffix}` }, 'Správa katalogu') : null, out))
  document.addEventListener('click', (event) => { if (!details.contains(event.target)) details.open = false })
  details.addEventListener('keydown', (event) => { if (event.key === 'Escape') { details.open = false; details.firstChild.focus() } })
  box.replaceChildren(details)
}

if (enabled) {
  menu()
  addEventListener('fsgc-toggle', ({ detail: { id, on } }) => {
    if (me) (on ? api('POST', '/played', { ids: [id] }) : api('DELETE', `/played/${id}`)).catch(fail)
  })
  if (store.get('signed')) {
    provider().then((service) => (service.signedIn() ? open() : store.set('signed', null))).catch(console.error)
  }
}

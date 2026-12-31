/** Detail hřiště: volba devítky, odpaliště a normy, výpočet hracího handicapu. */
import { settings, store, t } from './spolecne.js'

const { parts, locale } = settings
const state = { part: 0, tee: 0, sex: store.get('sex', 'men') }
const all = (selector) => [...document.querySelectorAll(selector)]
const number = (value, digits = 0) =>
  value === undefined || value === null ? '–' : value.toLocaleString(locale, { minimumFractionDigits: digits, maximumFractionDigits: digits })
const byId = (id) => document.getElementById(id)
if (!document.querySelector('[data-sex]')) state.sex = 'men'

/** Hrací handicap podle WHS: HI × SR / 113 + (CR − par). */
function handicap(tee, rating) {
  const box = byId('hcp')
  if (!box) return
  // Norma na jiný počet jamek by dala nesmyslný výsledek.
  const usable = rating?.cr && rating?.sr && (rating.h ?? 18) === 18
  box.hidden = !usable
  if (!usable) return
  const index = Number.parseFloat(byId('hi').value.replace(',', '.').replace('−', '-'))
  const valid = Number.isFinite(index) && index >= -10 && index <= 54
  byId('rany').textContent = valid ? number(Math.round((index * rating.sr) / 113 + (rating.cr - rating.par))) : '–'
  byId('rany-text').textContent = t('hcp_out', { t: tee.name })
}

function prekresli() {
  const part = parts[state.part]
  const tee = part.tees[state.tee]
  for (const node of all('[data-part]')) node.setAttribute('aria-pressed', String(+node.dataset.part === state.part))
  for (const node of all('[data-part-body]')) node.hidden = +node.dataset.partBody !== state.part
  for (const node of all('[data-sex]')) node.setAttribute('aria-pressed', String(node.dataset.sex === state.sex))
  const body = document.querySelector(`[data-part-body="${state.part}"]`)
  for (const node of body.querySelectorAll('[data-card]')) {
    node.hidden = part.women ? node.dataset.card !== state.sex : false
  }
  for (const node of body.querySelectorAll('[data-tee]')) {
    const own = part.tees[+node.dataset.tee][state.sex]
    node.setAttribute('aria-pressed', String(+node.dataset.tee === state.tee))
    node.querySelector('span').textContent = own?.sr ? `${number(own.cr, 1)} / ${number(own.sr)}` : t('no_rating')
  }
  if (settings.par) byId('par').textContent = settings.par[state.sex]
  if (!tee) return
  const rating = tee[state.sex]
  byId('delka').textContent = tee.m ? `${number(tee.m)} m` : '–'
  byId('delka').previousElementSibling.textContent = [part.name, tee.name, t('length')].filter(Boolean).join(', ')
  byId('cr').textContent = number(rating?.cr, 1)
  byId('sr').textContent = number(rating?.sr)
  handicap(tee, rating)
}

for (const node of all('[data-part]')) node.addEventListener('click', () => { state.part = +node.dataset.part; state.tee = 0; prekresli() })
for (const node of all('[data-tee]')) node.addEventListener('click', () => { state.tee = +node.dataset.tee; prekresli() })
for (const node of all('[data-sex]')) node.addEventListener('click', () => { 
  state.sex = node.dataset.sex
  store.set('sex', state.sex)
  // Odpaliště bez normy pro toto pohlaví vymění za první, které ji má.
  const { tees } = parts[state.part]
  if (!tees[state.tee]?.[state.sex]?.sr) state.tee = Math.max(0, tees.findIndex((tee) => tee[state.sex]?.sr))
  prekresli()
})

// Fotky leží na Wikimedia Commons. Když se nenačte, nezůstane po ní prázdný rám.
const photo = document.querySelector('.hero img')
if (photo) {
  const remove = () => photo.closest('figure').remove()
  if (photo.complete && photo.naturalWidth === 0) remove()
  else photo.addEventListener('error', remove)
}

const index = byId('hi')
if (index) {
  index.value = store.get('hi', index.value)
  index.addEventListener('input', () => { store.set('hi', index.value); prekresli() })
}
prekresli()

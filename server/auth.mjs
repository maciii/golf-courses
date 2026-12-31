/**
 * Ověření přihlášení. Zbytek serveru zná jen `verify(token)`, která vrátí
 * `{ id, name, email }` nebo null, takže jde Firebase vyměnit bez dalších zásahů.
 */
const KEYS = 'https://www.googleapis.com/service_accounts/v1/jwk/securetoken@system.gserviceaccount.com'

const decode = (text) => Uint8Array.from(atob(text.replace(/-/g, '+').replace(/_/g, '/')), (c) => c.charCodeAt(0))
const parse = (text) => JSON.parse(new TextDecoder().decode(decode(text)))

export function firebaseAuth({ projectId, fetch = globalThis.fetch, now = Date.now }) {
  if (!projectId) throw new Error('Chybí FIREBASE_PROJECT_ID')
  let keys = new Map()
  let loaded = 0

  async function key(id) {
    // Google klíče střídá. Neznámý klíč smí vyvolat nové stažení nejvýš jednou za minutu.
    const age = now() - loaded
    if (age > 3600e3 || (!keys.has(id) && age > 60e3)) {
      const response = await fetch(KEYS)
      if (!response.ok) throw new Error(`Klíče Google: ${response.status}`)
      keys = new Map((await response.json()).keys.map((item) => [item.kid, item]))
      loaded = now()
    }
    const found = keys.get(id)
    return found && crypto.subtle.importKey('jwk', found, { name: 'RSASSA-PKCS1-v1_5', hash: 'SHA-256' }, false, ['verify'])
  }

  return async function verify(token) {
    const parts = token.split('.')
    if (parts.length !== 3) return null
    let header, claims, signature
    try {
      header = parse(parts[0])
      claims = parse(parts[1])
      signature = decode(parts[2])
    } catch {
      return null
    }
    if (header.alg !== 'RS256' || typeof header.kid !== 'string') return null
    const seconds = now() / 1000
    const valid =
      claims.aud === projectId && claims.iss === `https://securetoken.google.com/${projectId}` &&
      claims.exp > seconds && claims.iat <= seconds + 60 && typeof claims.sub === 'string' && claims.sub !== ''
    if (!valid) return null
    const publicKey = await key(header.kid)
    if (!publicKey) return null
    const signed = new TextEncoder().encode(`${parts[0]}.${parts[1]}`)
    if (!(await crypto.subtle.verify('RSASSA-PKCS1-v1_5', publicKey, signature, signed))) return null
    return { id: claims.sub, name: claims.name ?? '', email: claims.email_verified ? (claims.email ?? '') : '' }
  }
}

/** Zkušební přihlášení pro místní náhled. Ostrý server ho nikdy nepoužije. */
export const devAuth = () => async (token) => {
  const name = { 'dev:hrac': 'Zkušební hráč', 'dev:spravce': 'Zkušební správce' }[token]
  return name ? { id: token, name, email: `${token.slice(4)}@example.test` } : null
}

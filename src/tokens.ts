// The token the other sites read: a JWT signed with ES256. It carries who (`sub`, the id of the account, which is also the id of the
// person's entry in the contents database) and, when the account has one, the `handle`. No e-mail address: every site that reads the
// cookie would see it. The public key is at /.well-known/jwks.json, so a site checks a token itself, without a secret and without asking.

import { fromBase64Url, toBase64Url } from './util.js'

const encoder = new TextEncoder()
const ALGORITHM = { name: 'ECDSA', namedCurve: 'P-256' } as const

export interface Claims {
  iss: string
  sub: string
  iat: number
  exp: number
  handle?: string
  /** The name of the person, as they gave it. */
  name?: string
}

export interface Jwk {
  kty: string
  crv: string
  x: string
  y: string
  d?: string
  kid?: string
  alg?: string
  use?: string
}

export interface Keys {
  kid: string
  privateKey: CryptoKey
  /** What is published: the public part with kid, alg and use. */
  publicJwk: Jwk
}

async function thumbprint(jwk: Jwk): Promise<string> {
  // RFC 7638: the members in alphabetical order, nothing else.
  const canonical = JSON.stringify({ crv: jwk.crv, kty: jwk.kty, x: jwk.x, y: jwk.y })
  return toBase64Url(new Uint8Array(await crypto.subtle.digest('SHA-256', encoder.encode(canonical))))
}

const loaded = new Map<string, Promise<Keys>>()

/** The signing key from the secret (a JWK as JSON). Kept in memory, the secret does not change while the Worker runs. */
export function loadKeys(secret: string): Promise<Keys> {
  let keys = loaded.get(secret)
  if (!keys) {
    keys = (async () => {
      const jwk = JSON.parse(secret) as Jwk
      if (!jwk.d) throw new Error('JWT_PRIVATE_KEY has no private part')
      const privateKey = await crypto.subtle.importKey('jwk', { kty: jwk.kty, crv: jwk.crv, x: jwk.x, y: jwk.y, d: jwk.d }, ALGORITHM, false, ['sign'])
      const kid = await thumbprint(jwk)
      return { kid, privateKey, publicJwk: { kty: jwk.kty, crv: jwk.crv, x: jwk.x, y: jwk.y, kid, alg: 'ES256', use: 'sig' } }
    })()
    loaded.set(secret, keys)
  }
  return keys
}

/** A new key, for the secret; the same as scripts/generate-key.mjs. */
export async function generateKey(): Promise<string> {
  const pair = await crypto.subtle.generateKey(ALGORITHM, true, ['sign', 'verify'])
  const jwk = (await crypto.subtle.exportKey('jwk', pair.privateKey)) as Jwk
  return JSON.stringify({ kty: jwk.kty, crv: jwk.crv, x: jwk.x, y: jwk.y, d: jwk.d })
}

export const jwksOf = (keys: Keys): { keys: Jwk[] } => ({ keys: [keys.publicJwk] })

export async function sign(claims: Claims, keys: Keys): Promise<string> {
  const header = toBase64Url(encoder.encode(JSON.stringify({ alg: 'ES256', typ: 'JWT', kid: keys.kid })))
  const payload = toBase64Url(encoder.encode(JSON.stringify(claims)))
  const signature = new Uint8Array(await crypto.subtle.sign({ name: 'ECDSA', hash: 'SHA-256' }, keys.privateKey, encoder.encode(`${header}.${payload}`)))
  return `${header}.${payload}.${toBase64Url(signature)}`
}

/**
 * What a site does with the cookie: the claims when the token was signed by one of the keys of `jwks`, was issued by `issuer`
 * and has not expired, else null. `now` is in milliseconds.
 */
export async function verify(token: string, jwks: { keys: Jwk[] }, issuer: string, now = Date.now()): Promise<Claims | null> {
  try {
    const [header, payload, signature] = token.split('.')
    if (!header || !payload || !signature || token.split('.').length !== 3) return null
    const head = JSON.parse(new TextDecoder().decode(fromBase64Url(header)))
    if (head.alg !== 'ES256') return null
    const jwk = jwks.keys.find((key) => key.kid === head.kid)
    if (!jwk) return null
    const key = await crypto.subtle.importKey('jwk', { kty: jwk.kty, crv: jwk.crv, x: jwk.x, y: jwk.y }, ALGORITHM, false, ['verify'])
    const valid = await crypto.subtle.verify({ name: 'ECDSA', hash: 'SHA-256' }, key, fromBase64Url(signature), encoder.encode(`${header}.${payload}`))
    if (!valid) return null
    const claims = JSON.parse(new TextDecoder().decode(fromBase64Url(payload))) as Claims
    if (claims.iss !== issuer || typeof claims.sub !== 'string' || typeof claims.exp !== 'number' || claims.exp * 1000 <= now) return null
    return claims
  } catch {
    return null
  }
}

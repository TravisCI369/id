// The service that signs people in for all the sites of Schnackenburg (id.schnackenburg.de).
//
//   GET  /                         the sign-in form; for somebody who is signed in, who they are and a button to sign out
//   POST /login                    asks for a link by mail (form: email, return)
//   GET  /verify?token=            the page the link opens: a button, nothing is used up yet
//   POST /verify                   uses the link up, signs in, sends the person back to `return` (an address of an allowed origin)
//   GET  /session                  for the other sites (fetch with credentials): who is signed in, and the token cookie is renewed
//   POST /logout                   signs out: the session is deleted, both cookies go
//   GET  /.well-known/jwks.json    the public key the sites check the token with
//
// Two cookies. `id_session` is the secret of the browser (opaque, 30 days, HttpOnly) and belongs to this address only. `id_token` is
// a JWT (an hour, HttpOnly) on COOKIE_DOMAIN (.schnackenburg.de), so every site of the domain sees it; the Worker of such a site reads
// it and checks it against the public key. When it has expired the site calls /session, which hands out a new one while the session lives.

import { brevoMailer, loginMail, logMailer, type Mailer } from './mail.js'
import {
  confirmPage, handlePage, invalidLinkPage, loginPage, mailFailedPage, notAllowedPage, sentPage, signedInPage, tooManyPage,
} from './pages.js'
import {
  accountByEmail, accountById, cleanUp, consumeLoginToken, createAccount, createLoginToken, createSession, deleteSession, recordRequest,
  requestCounts, sessionAccount, setHandle, SESSION_TTL, LOGIN_TTL, type Account, type D1Database,
} from './store.js'
import { jwksOf, loadKeys, sign, type Keys } from './tokens.js'
import { cookie, handleReserved, normalizeEmail, normalizeHandle, originAllowed, randomToken, readCookie, safeReturn, sha256, splitList, ulid } from './util.js'
import { TOKEN_TTL } from './ttl.js'

export interface Env {
  DB: D1Database
  /** The signing key as a JWK (JSON). `npm run generate-key`. */
  JWT_PRIVATE_KEY: string
  BREVO_API_KEY?: string
  /** The address of this service, for the links in the mails and as `iss` of the tokens: https://id.schnackenburg.de */
  ISSUER: string
  /** The token cookie is shared with this domain and all below it (.schnackenburg.de). Without it only this address gets it. */
  COOKIE_DOMAIN?: string
  /** Where people may be sent back to, and who may call /session: patterns separated by commas, `*` for a host name or port. */
  ALLOWED_ORIGINS: string
  /** Who may sign in: addresses of these domains (comma separated) and these addresses. Both empty: everybody. */
  ALLOWED_EMAIL_DOMAINS?: string
  ALLOWED_EMAILS?: string
  MAIL_FROM: string
  MAIL_FROM_NAME?: string
  /** `development` shows the link on the page instead of sending a mail (when there is no BREVO_API_KEY). */
  ENVIRONMENT?: string
}

export interface Deps {
  mailer?: Mailer
  now?: () => number
}

const EMAILS_PER_HOUR = 5
const REQUESTS_PER_HOUR_AND_ADDRESS = 30
const SESSION_COOKIE = 'id_session'
const TOKEN_COOKIE = 'id_token'

const json = (body: unknown, status = 200, headers: Record<string, string> = {}): Response =>
  new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json', 'cache-control': 'no-store', ...headers } })

function emailAllowed(email: string, env: Env): boolean {
  const domains = splitList(env.ALLOWED_EMAIL_DOMAINS).map((d) => d.toLowerCase())
  const emails = splitList(env.ALLOWED_EMAILS).map((e) => e.toLowerCase())
  if (!domains.length && !emails.length) return true
  return emails.includes(email) || domains.includes(email.slice(email.lastIndexOf('@') + 1))
}

export async function handle(request: Request, env: Env, deps: Deps = {}): Promise<Response> {
  const url = new URL(request.url)
  const now = (deps.now ?? Date.now)()
  const issuer = new URL(env.ISSUER).origin
  const secure = issuer.startsWith('https:')
  const patterns = splitList(env.ALLOWED_ORIGINS)
  const origin = request.headers.get('origin')
  const development = env.ENVIRONMENT === 'development'

  const sessionCookie = (value: string, maxAge: number) => cookie(SESSION_COOKIE, value, { maxAge, secure })
  const tokenCookie = (value: string, maxAge: number) => cookie(TOKEN_COOKIE, value, { maxAge, secure, domain: env.COOKIE_DOMAIN })

  const issueToken = async (account: Account, keys: Keys): Promise<string> => {
    const iat = Math.floor(now / 1000)
    return sign({ iss: issuer, sub: account.id, iat, exp: iat + TOKEN_TTL, ...(account.handle ? { handle: account.handle } : {}) }, keys)
  }

  /** The headers that let a page of an allowed origin read the answer (and send the cookies with the call). */
  const cors = (): Record<string, string> =>
    origin && (origin === issuer || originAllowed(origin, patterns))
      ? { 'access-control-allow-origin': origin, 'access-control-allow-credentials': 'true', vary: 'Origin' }
      : {}

  const sessionOf = async (): Promise<Account | null> => {
    const secret = readCookie(request, SESSION_COOKIE)
    return secret ? sessionAccount(env.DB, await sha256(secret), now) : null
  }

  // A form of this service is posted from this service. A browser always says where a POST comes from.
  const fromHere = !origin || origin === issuer
  // The calls of the other sites (session, logout) come from an allowed origin, or from here.
  const fromAllowed = !origin || origin === issuer || originAllowed(origin, patterns)

  try {
    if (request.method === 'OPTIONS' && (url.pathname === '/session' || url.pathname === '/logout')) {
      if (!origin || !cors()['access-control-allow-origin']) return new Response(null, { status: 403 })
      return new Response(null, { status: 204, headers: { ...cors(), 'access-control-allow-methods': 'GET, POST', 'access-control-allow-headers': 'content-type', 'access-control-max-age': '600' } })
    }

    if (request.method === 'GET' && url.pathname === '/.well-known/jwks.json') {
      return json(jwksOf(await loadKeys(env.JWT_PRIVATE_KEY)), 200, { 'cache-control': 'public, max-age=3600', 'access-control-allow-origin': '*' })
    }

    if (request.method === 'GET' && url.pathname === '/robots.txt') {
      return new Response('User-agent: *\nDisallow: /\n', { headers: { 'content-type': 'text/plain' } })
    }

    if (request.method === 'GET' && url.pathname === '/') {
      const account = await sessionOf()
      if (account) return signedInPage(account.email)
      return loginPage(safeReturn(url.searchParams.get('return'), patterns))
    }

    if (request.method === 'POST' && url.pathname === '/login') {
      if (!fromHere) return new Response('Forbidden', { status: 403 })
      const form = await request.formData()
      const email = normalizeEmail(form.get('email'))
      const returnTo = safeReturn(form.get('return'), patterns)
      if (!email) return loginPage(returnTo, 'Ungültige Adresse', String(form.get('email') ?? ''))
      if (!emailAllowed(email, env)) return notAllowedPage(email)

      const emailHash = await sha256(`email:${email}`)
      const ipHash = await sha256(`ip:${request.headers.get('cf-connecting-ip') ?? 'unknown'}`)
      const counts = await requestCounts(env.DB, emailHash, ipHash, now)
      if (counts.email >= EMAILS_PER_HOUR || counts.ip >= REQUESTS_PER_HOUR_AND_ADDRESS) return tooManyPage()
      await recordRequest(env.DB, emailHash, ipHash, now)
      await cleanUp(env.DB, now)

      const mailer = deps.mailer ?? (env.BREVO_API_KEY ? brevoMailer(env.BREVO_API_KEY, { email: env.MAIL_FROM, name: env.MAIL_FROM_NAME ?? 'Schnackenburg' }) : development ? logMailer() : null)
      if (!mailer) {
        console.error('No mail is configured: set BREVO_API_KEY')
        return mailFailedPage()
      }
      const token = randomToken()
      await createLoginToken(env.DB, await sha256(token), email, now)
      const link = `${issuer}/verify?token=${token}${returnTo ? `&return=${encodeURIComponent(returnTo)}` : ''}`
      const mail = loginMail(link, LOGIN_TTL / 60000)
      try {
        await mailer.send({ to: email, ...mail })
      } catch (error) {
        console.error('Sending the mail failed:', error)
        return mailFailedPage()
      }
      return sentPage(email, development && !env.BREVO_API_KEY && !deps.mailer ? link : undefined)
    }

    if (request.method === 'GET' && url.pathname === '/verify') {
      const token = url.searchParams.get('token')
      if (!token) return invalidLinkPage()
      return confirmPage(token, safeReturn(url.searchParams.get('return'), patterns))
    }

    if (request.method === 'POST' && url.pathname === '/verify') {
      if (!fromHere) return new Response('Forbidden', { status: 403 })
      const form = await request.formData()
      const token = form.get('token')
      const email = typeof token === 'string' && token ? await consumeLoginToken(env.DB, await sha256(token), now) : null
      if (!email) return invalidLinkPage()

      let account = await accountByEmail(env.DB, email)
      if (!account) {
        try {
          await createAccount(env.DB, ulid(now), email, now)
        } catch {
          // Two links of a new address used at the same moment: the other one made the account.
        }
        account = await accountByEmail(env.DB, email)
      }
      if (!account) throw new Error('The account could not be made')

      const secret = randomToken()
      await createSession(env.DB, await sha256(secret), account.id, now)
      // Somebody without a name chooses one first, then goes on to where they came from.
      const returnTo = safeReturn(form.get('return'), patterns)
      const next = account.handle ? (returnTo ?? `${issuer}/`) : `${issuer}/handle${returnTo ? `?return=${encodeURIComponent(returnTo)}` : ''}`
      const headers = new Headers({ location: next, 'cache-control': 'no-store' })
      headers.append('set-cookie', sessionCookie(secret, SESSION_TTL / 1000))
      headers.append('set-cookie', tokenCookie(await issueToken(account, await loadKeys(env.JWT_PRIVATE_KEY)), TOKEN_TTL))
      return new Response(null, { status: 303, headers })
    }

    if (url.pathname === '/handle' && (request.method === 'GET' || request.method === 'POST')) {
      const account = await sessionOf()
      if (!account) return Response.redirect(`${issuer}/`, 303)
      if (request.method === 'GET') {
        const returnTo = safeReturn(url.searchParams.get('return'), patterns)
        return account.handle ? Response.redirect(returnTo ?? `${issuer}/`, 303) : handlePage(returnTo)
      }
      if (!fromHere) return new Response('Forbidden', { status: 403 })
      const form = await request.formData()
      const returnTo = safeReturn(form.get('return'), patterns)
      const typed = String(form.get('handle') ?? '')
      const handle = normalizeHandle(typed)
      if (!handle) return handlePage(returnTo, 'Ungültiger Name', typed)
      if (handleReserved(handle)) return handlePage(returnTo, 'Vergeben', typed)
      const result = await setHandle(env.DB, account.id, handle)
      if (result === 'taken') return handlePage(returnTo, 'Vergeben', typed)
      const headers = new Headers({ location: returnTo ?? `${issuer}/`, 'cache-control': 'no-store' })
      const named = (await accountById(env.DB, account.id)) ?? account
      headers.append('set-cookie', tokenCookie(await issueToken(named, await loadKeys(env.JWT_PRIVATE_KEY)), TOKEN_TTL))
      return new Response(null, { status: 303, headers })
    }

    if (request.method === 'GET' && url.pathname === '/session') {
      if (!fromAllowed) return new Response('Forbidden', { status: 403 })
      const account = await sessionOf()
      if (!account) {
        const headers = new Headers({ ...cors(), 'content-type': 'application/json', 'cache-control': 'no-store' })
        headers.append('set-cookie', tokenCookie('', 0))
        return new Response('{}', { status: 401, headers })
      }
      const keys = await loadKeys(env.JWT_PRIVATE_KEY)
      const headers = new Headers({ ...cors(), 'content-type': 'application/json', 'cache-control': 'no-store' })
      headers.append('set-cookie', tokenCookie(await issueToken(account, keys), TOKEN_TTL))
      return new Response(JSON.stringify({ sub: account.id, handle: account.handle, exp: Math.floor(now / 1000) + TOKEN_TTL }), { status: 200, headers })
    }

    if (request.method === 'POST' && url.pathname === '/logout') {
      if (!fromAllowed) return new Response('Forbidden', { status: 403 })
      const secret = readCookie(request, SESSION_COOKIE)
      if (secret) await deleteSession(env.DB, await sha256(secret))
      const isForm = (request.headers.get('content-type') ?? '').includes('form')
      const headers = new Headers({ 'cache-control': 'no-store', ...cors() })
      headers.append('set-cookie', sessionCookie('', 0))
      headers.append('set-cookie', tokenCookie('', 0))
      if (!isForm) return new Response(null, { status: 204, headers })
      headers.set('location', safeReturn((await request.formData()).get('return'), patterns) ?? `${issuer}/`)
      return new Response(null, { status: 303, headers })
    }

    return new Response('Not found', { status: 404 })
  } catch (error) {
    console.error(error)
    return new Response('Fehler', { status: 500 })
  }
}

export default {
  fetch: (request: Request, env: Env): Promise<Response> => handle(request, env),
}

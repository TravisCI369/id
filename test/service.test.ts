import { describe, expect, it } from 'vitest'
import { handle } from '../src/index.js'
import { TOKEN_TTL } from '../src/ttl.js'
import { jwksOf, loadKeys, verify } from '../src/tokens.js'
import { cookieHeader, cookiesOf, fakeMailer, get, key, makeEnv, post, signIn, tokenOf } from './support.js'

const ISSUER = 'https://id.schnackenburg.de'
const NOW = 1_800_000_000_000

describe('asking for a link', () => {
  it('sends the link to the address, in German, and says so', async () => {
    const env = makeEnv()
    const mailer = fakeMailer()
    const response = await handle(post('/login', { email: ' Anna@Example.de ' }), env, { mailer })
    expect(response.status).toBe(200)
    expect(await response.text()).toContain('Link gesendet')
    expect(mailer.sent).toHaveLength(1)
    expect(mailer.sent[0]).toMatchObject({ to: 'anna@example.de', subject: 'Anmeldung bei Schnackenburg' })
    expect(mailer.sent[0].text).toContain(`${ISSUER}/verify?token=`)
  })

  it('puts the place to return to into the link, only when it is an allowed one', async () => {
    const env = makeEnv()
    const mailer = fakeMailer()
    await handle(post('/login', { email: 'a@example.de', return: 'https://fotos.schnackenburg.de/mein/' }), env, { mailer })
    await handle(post('/login', { email: 'b@example.de', return: 'https://evil.example/' }), env, { mailer })
    expect(decodeURIComponent(mailer.sent[0].text)).toContain('return=https://fotos.schnackenburg.de/mein/')
    expect(mailer.sent[1].text).not.toContain('return=')
  })

  it('refuses an address that is none', async () => {
    const mailer = fakeMailer()
    const response = await handle(post('/login', { email: 'nope' }), makeEnv(), { mailer })
    expect(response.status).toBe(400)
    expect(mailer.sent).toHaveLength(0)
  })

  it('refuses a POST from another site', async () => {
    const mailer = fakeMailer()
    const response = await handle(post('/login', { email: 'a@example.de' }, { origin: 'https://evil.example' }), makeEnv(), { mailer })
    expect(response.status).toBe(403)
    expect(mailer.sent).toHaveLength(0)
  })

  it('lets in only the addresses that are allowed, when there is a list', async () => {
    const env = makeEnv({ ALLOWED_EMAIL_DOMAINS: 'schnackenburg.de', ALLOWED_EMAILS: 'gast@example.de' })
    const mailer = fakeMailer()
    expect((await handle(post('/login', { email: 'anna@schnackenburg.de' }), env, { mailer })).status).toBe(200)
    expect((await handle(post('/login', { email: 'gast@example.de' }), env, { mailer })).status).toBe(200)
    expect((await handle(post('/login', { email: 'x@example.de' }), env, { mailer })).status).toBe(403)
    expect((await handle(post('/login', { email: 'x@schnackenburg.de.example.de' }), env, { mailer })).status).toBe(403)
    expect(mailer.sent).toHaveLength(2)
  })

  it('limits the links for one address', async () => {
    const env = makeEnv()
    const mailer = fakeMailer()
    const statuses = []
    for (let i = 0; i < 7; i++) statuses.push((await handle(post('/login', { email: 'a@example.de' }), env, { mailer, now: () => NOW })).status)
    expect(statuses).toEqual([200, 200, 200, 200, 200, 429, 429])
    expect(mailer.sent).toHaveLength(5)
    // An hour later it works again.
    expect((await handle(post('/login', { email: 'a@example.de' }), env, { mailer, now: () => NOW + 61 * 60_000 })).status).toBe(200)
  })

  it('says so when the mail could not be sent', async () => {
    const mailer = fakeMailer()
    mailer.fail = true
    expect((await handle(post('/login', { email: 'a@example.de' }), makeEnv(), { mailer })).status).toBe(502)
  })

  it('sends nothing without a mail provider, except in development, where the link is on the page', async () => {
    expect((await handle(post('/login', { email: 'a@example.de' }), makeEnv(), {})).status).toBe(502)
    const response = await handle(post('/login', { email: 'a@example.de' }), makeEnv({ ENVIRONMENT: 'development' }), {})
    expect(await response.text()).toContain(`${ISSUER}/verify?token=`)
  })

  it('never shows the link on the page when a mail goes out', async () => {
    const response = await handle(post('/login', { email: 'a@example.de' }), makeEnv({ ENVIRONMENT: 'development' }), { mailer: fakeMailer() })
    expect(await response.text()).not.toContain('/verify')
  })
})

describe('using the link', () => {
  it('does not use it up when it is opened (a mail program may look at it in advance)', async () => {
    const env = makeEnv()
    const mailer = fakeMailer()
    await handle(post('/login', { email: 'a@example.de' }), env, { mailer })
    const token = tokenOf(mailer.sent[0])
    for (let i = 0; i < 3; i++) expect((await handle(get(`/verify?token=${token}`), env)).status).toBe(200)
    expect((await handle(post('/verify', { token }), env)).status).toBe(303)
  })

  it('sends the form of the page by itself, with the one script the page may carry', async () => {
    const response = await handle(get('/verify?token=abc'), makeEnv())
    const html = await response.text()
    const nonce = html.match(/<script nonce="([^"]+)">history\.replaceState\(null, '', '\/'\); document\.forms\[0\]\.submit\(\)<\/script>/)?.[1]
    expect(nonce).toBeTruthy()
    expect(response.headers.get('content-security-policy')).toContain(`script-src 'nonce-${nonce}'`)
    expect(html).toContain('<button type="submit">')
    // Every response has a nonce of its own.
    const other = (await (await handle(get('/verify?token=abc'), makeEnv())).text()).match(/nonce="([^"]+)"/)?.[1]
    expect(other).not.toBe(nonce)
  })

  it('signs in once: two cookies, a token the sites can check, back to where the person came from', async () => {
    const env = makeEnv()
    const response = await signIn(env, { now: () => NOW }, 'a@example.de', { return: 'https://fotos.schnackenburg.de/mein/' })
    expect(response.status).toBe(303)
    // Nobody without a name goes on before choosing one; the place to return to is kept.
    expect(response.headers.get('location')).toBe(`${ISSUER}/handle?return=${encodeURIComponent('https://fotos.schnackenburg.de/mein/')}`)
    const lines = response.headers.getSetCookie()
    const session = lines.find((l) => l.startsWith('id_session='))!
    const token = lines.find((l) => l.startsWith('id_token='))!
    expect(session).toContain('HttpOnly')
    expect(session).not.toContain('Domain')
    expect(token).toContain('Domain=.schnackenburg.de')
    expect(token).toContain('HttpOnly')
    expect(token).toContain('Secure')
    expect(token).toContain(`Max-Age=${TOKEN_TTL}`)
    const claims = await verify(cookiesOf(response).id_token, jwksOf(await loadKeys(key)), ISSUER, NOW)
    expect(claims?.sub).toMatch(/^[0-7][0-9a-hjkmnp-tv-z]{25}$/)
  })

  it('does not put the address into the token', async () => {
    const response = await signIn(makeEnv(), {}, 'anna@example.de')
    expect(Buffer.from(cookiesOf(response).id_token.split('.')[1], 'base64url').toString()).not.toContain('anna')
  })

  it('goes back to the service itself without a place to return to, or with one that is not allowed', async () => {
    const named = makeEnv()
    await named.DB.prepare('INSERT INTO accounts (id, email, handle, created_at) VALUES (?, ?, ?, ?)').bind('01aaaaaaaaaaaaaaaaaaaaaaaa', 'a@example.de', 'anna', 0).run()
    expect((await signIn(named, {}, 'a@example.de')).headers.get('location')).toBe(`${ISSUER}/`)
    expect((await signIn(named, {}, 'a@example.de', { return: 'https://fotos.schnackenburg.de/x/' })).headers.get('location')).toBe('https://fotos.schnackenburg.de/x/')
    const env = makeEnv()
    const mailer = fakeMailer()
    await handle(post('/login', { email: 'a@example.de' }), env, { mailer })
    const response = await handle(post('/verify', { token: tokenOf(mailer.sent[0]), return: 'https://evil.example/' }), env)
    expect(response.headers.get('location')).toBe(`${ISSUER}/handle`)
  })

  it('can be used once', async () => {
    const env = makeEnv()
    const mailer = fakeMailer()
    await handle(post('/login', { email: 'a@example.de' }), env, { mailer })
    const token = tokenOf(mailer.sent[0])
    expect((await handle(post('/verify', { token }), env)).status).toBe(303)
    expect((await handle(post('/verify', { token }), env)).status).toBe(400)
  })

  it('expires after a quarter of an hour', async () => {
    const env = makeEnv()
    const mailer = fakeMailer()
    await handle(post('/login', { email: 'a@example.de' }), env, { mailer, now: () => NOW })
    const token = tokenOf(mailer.sent[0])
    expect((await handle(post('/verify', { token }), env, { now: () => NOW + 16 * 60_000 })).status).toBe(400)
    expect((await handle(post('/verify', { token }), env, { now: () => NOW + 14 * 60_000 })).status).toBe(303)
  })

  it('refuses a made-up link and a POST from another site', async () => {
    const env = makeEnv()
    expect((await handle(post('/verify', { token: 'made-up' }), env)).status).toBe(400)
    expect((await handle(post('/verify', { token: 'x' }, { origin: 'https://evil.example' }), env)).status).toBe(403)
  })

  it('makes one account per address, whatever the case', async () => {
    const env = makeEnv()
    const first = await verify(cookiesOf(await signIn(env, {}, 'anna@example.de')).id_token, jwksOf(await loadKeys(key)), ISSUER)
    const second = await verify(cookiesOf(await signIn(env, {}, 'ANNA@example.de')).id_token, jwksOf(await loadKeys(key)), ISSUER)
    const other = await verify(cookiesOf(await signIn(env, {}, 'bert@example.de')).id_token, jwksOf(await loadKeys(key)), ISSUER)
    expect(second?.sub).toBe(first?.sub)
    expect(other?.sub).not.toBe(first?.sub)
  })
})

describe('the session', () => {
  it('renews the token for a site of the domain, which may read the answer', async () => {
    const env = makeEnv()
    const jar = cookiesOf(await signIn(env, { now: () => NOW }))
    const response = await handle(get('/session', { origin: 'https://fotos.schnackenburg.de', cookie: cookieHeader({ id_session: jar.id_session }) }), env, { now: () => NOW + 2 * 3600_000 })
    expect(response.status).toBe(200)
    expect(response.headers.get('access-control-allow-origin')).toBe('https://fotos.schnackenburg.de')
    expect(response.headers.get('access-control-allow-credentials')).toBe('true')
    const renewed = cookiesOf(response).id_token
    expect(await verify(renewed, jwksOf(await loadKeys(key)), ISSUER, NOW + 2 * 3600_000)).not.toBeNull()
    expect((await response.json()).sub).toBeTruthy()
  })

  it('says 401 without a session, and takes the token cookie away', async () => {
    const response = await handle(get('/session', { origin: 'https://fotos.schnackenburg.de' }), makeEnv())
    expect(response.status).toBe(401)
    expect(response.headers.getSetCookie().some((l) => l.startsWith('id_token=;') && l.includes('Max-Age=0'))).toBe(true)
  })

  it('does not answer a site that is not of the domain', async () => {
    const env = makeEnv()
    const jar = cookiesOf(await signIn(env, {}))
    const response = await handle(get('/session', { origin: 'https://evil.example', cookie: cookieHeader({ id_session: jar.id_session }) }), env)
    expect(response.status).toBe(403)
    expect(response.headers.get('access-control-allow-origin')).toBeNull()
  })

  it('ends after thirty days', async () => {
    const env = makeEnv()
    const jar = cookiesOf(await signIn(env, { now: () => NOW }))
    const session = (offset: number) => handle(get('/session', { cookie: cookieHeader({ id_session: jar.id_session }) }), env, { now: () => NOW + offset })
    expect((await session(29 * 86_400_000)).status).toBe(200)
    expect((await session(31 * 86_400_000)).status).toBe(401)
  })

  it('knows the person on the start page', async () => {
    const env = makeEnv()
    const jar = cookiesOf(await signIn(env, {}, 'anna@example.de'))
    const page = await (await handle(get('/', { cookie: cookieHeader({ id_session: jar.id_session }) }), env)).text()
    expect(page).toContain('anna@example.de')
    expect(page).toContain('Abmelden')
  })

  it('answers the preflight of an allowed site, and nobody else', async () => {
    const preflight = (origin: string) => handle(new Request(`${ISSUER}/session`, { method: 'OPTIONS', headers: { origin } }), makeEnv())
    expect((await preflight('https://fotos.schnackenburg.de')).status).toBe(204)
    expect((await preflight('https://evil.example')).status).toBe(403)
  })
})

describe('signing out', () => {
  it('deletes the session and both cookies', async () => {
    const env = makeEnv()
    const jar = cookiesOf(await signIn(env, {}))
    const header = cookieHeader({ id_session: jar.id_session })
    const response = await handle(post('/logout', {}, { cookie: header }), env)
    expect(response.status).toBe(303)
    const gone = response.headers.getSetCookie()
    expect(gone.some((l) => l.startsWith('id_session=;') && l.includes('Max-Age=0'))).toBe(true)
    expect(gone.some((l) => l.startsWith('id_token=;') && l.includes('Max-Age=0') && l.includes('Domain=.schnackenburg.de'))).toBe(true)
    expect((await handle(get('/session', { cookie: header }), env)).status).toBe(401)
  })

  it('works for a site of the domain by fetch, and refuses other sites', async () => {
    const env = makeEnv()
    const jar = cookiesOf(await signIn(env, {}))
    const header = cookieHeader({ id_session: jar.id_session })
    const request = (origin: string) => new Request(`${ISSUER}/logout`, { method: 'POST', headers: { origin, cookie: header } })
    expect((await handle(request('https://evil.example'), env)).status).toBe(403)
    const ok = await handle(request('https://fotos.schnackenburg.de'), env)
    expect(ok.status).toBe(204)
    expect(ok.headers.get('access-control-allow-origin')).toBe('https://fotos.schnackenburg.de')
  })
})

describe('the public key', () => {
  it('is published, for everybody', async () => {
    const response = await handle(get('/.well-known/jwks.json'), makeEnv())
    expect(response.status).toBe(200)
    const body = await response.json()
    expect(body.keys).toHaveLength(1)
    expect('d' in body.keys[0]).toBe(false)
  })

  it('belongs to the tokens that are issued', async () => {
    const env = makeEnv()
    const jwks = await (await handle(get('/.well-known/jwks.json'), env)).json()
    expect(await verify(cookiesOf(await signIn(env, {})).id_token, jwks, ISSUER)).not.toBeNull()
  })
})

describe('the rest', () => {
  it('sends robots away and knows no other pages', async () => {
    expect(await (await handle(get('/robots.txt'), makeEnv())).text()).toContain('Disallow: /')
    expect((await handle(get('/nothing'), makeEnv())).status).toBe(404)
  })

  it('puts the place to return to into the form, only an allowed one', async () => {
    const page = (value: string) => handle(get(`/?return=${encodeURIComponent(value)}`), makeEnv()).then((r) => r.text())
    expect(await page('https://fotos.schnackenburg.de/')).toContain('name="return" value="https://fotos.schnackenburg.de/"')
    expect(await page('https://evil.example/')).not.toContain('name="return"')
  })

  it('writes no script into any page', async () => {
    const env = makeEnv()
    const response = await handle(get('/'), env)
    expect(await response.text()).not.toContain('<script')
    expect(response.headers.get('content-security-policy')).toContain("default-src 'none'")
    expect(response.headers.get('content-security-policy')).not.toContain('script-src')
    // `no-referrer` would make browsers send `Origin: null` with the forms of this very page, and the origin check would refuse them.
    expect(response.headers.get('referrer-policy')).toBe('same-origin')
  })
})

describe('choosing a name', () => {
  const choose = (env: ReturnType<typeof makeEnv>, jar: Record<string, string>, fields: Record<string, string>, now = Date.now()) =>
    handle(post('/handle', fields, { cookie: cookieHeader({ id_session: jar.id_session }) }), env, { now: () => now })

  it('is asked of somebody without one, who goes on to where they came from, with a token that carries it', async () => {
    const env = makeEnv()
    const jar = cookiesOf(await signIn(env, { now: () => NOW }, 'a@example.de'))
    const page = await handle(get('/handle?return=https://fotos.schnackenburg.de/', { cookie: cookieHeader({ id_session: jar.id_session }) }), env)
    expect(await page.text()).toContain('name="handle"')
    const response = await choose(env, jar, { handle: ' Anna Müller ', return: 'https://fotos.schnackenburg.de/' }, NOW)
    expect(response.status).toBe(303)
    expect(response.headers.get('location')).toBe('https://fotos.schnackenburg.de/')
    const claims = await verify(cookiesOf(response).id_token, jwksOf(await loadKeys(key)), ISSUER, NOW)
    expect(claims?.handle).toBe('anna-mueller')
    // And a later sign-in goes straight on.
    expect((await signIn(env, {}, 'a@example.de')).headers.get('location')).toBe(`${ISSUER}/`)
  })

  it('is not asked twice, and a name that is set stays', async () => {
    const env = makeEnv()
    const jar = cookiesOf(await signIn(env, { now: () => NOW }, 'a@example.de'))
    await choose(env, jar, { handle: 'anna' }, NOW)
    const again = await choose(env, jar, { handle: 'other' }, NOW)
    const claims = await verify(cookiesOf(again).id_token, jwksOf(await loadKeys(key)), ISSUER, NOW)
    expect(claims?.handle).toBe('anna')
    const page = await handle(get('/handle', { cookie: cookieHeader({ id_session: jar.id_session }) }), env)
    expect(page.status).toBe(303)
  })

  it('refuses a name somebody has, a reserved one, and one that is too short', async () => {
    const env = makeEnv()
    const first = cookiesOf(await signIn(env, {}, 'a@example.de'))
    const second = cookiesOf(await signIn(env, {}, 'b@example.de'))
    expect((await choose(env, first, { handle: 'anna' })).status).toBe(303)
    expect((await choose(env, second, { handle: 'Anna' })).status).toBe(400)
    expect((await choose(env, second, { handle: 'admin' })).status).toBe(400)
    expect((await choose(env, second, { handle: 'ab' })).status).toBe(400)
    expect((await choose(env, second, { handle: '!!!' })).status).toBe(400)
    expect((await choose(env, second, { handle: 'bert' })).status).toBe(303)
  })

  it('needs a session, and a form from this service', async () => {
    const env = makeEnv()
    expect((await handle(post('/handle', { handle: 'anna' }), env)).status).toBe(303)
    const jar = cookiesOf(await signIn(env, {}))
    const foreign = await handle(post('/handle', { handle: 'anna' }, { origin: 'https://evil.example', cookie: cookieHeader({ id_session: jar.id_session }) }), env)
    expect(foreign.status).toBe(403)
  })

  it('shows up in the answer of /session', async () => {
    const env = makeEnv()
    const jar = cookiesOf(await signIn(env, {}))
    await choose(env, jar, { handle: 'anna' })
    const answer = await handle(get('/session', { cookie: cookieHeader({ id_session: jar.id_session }) }), env)
    expect((await answer.json()).handle).toBe('anna')
  })
})

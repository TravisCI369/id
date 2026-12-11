import { describe, expect, it } from 'vitest'
import { generateKey, jwksOf, loadKeys, sign, verify } from '../src/tokens.js'
import { toBase64Url } from '../src/util.js'

const iss = 'https://id.schnackenburg.de'
const claims = (over = {}) => ({ iss, sub: '01abc', iat: 1000, exp: 2000, ...over })

describe('tokens', () => {
  it('are verified with the published key', async () => {
    const keys = await loadKeys(await generateKey())
    const token = await sign(claims({ handle: 'anna' }), keys)
    expect(await verify(token, jwksOf(keys), iss, 1_500_000)).toMatchObject({ sub: '01abc', handle: 'anna' })
  })

  it('publish the public part of the key only', async () => {
    const keys = await loadKeys(await generateKey())
    const [jwk] = jwksOf(keys).keys
    expect(jwk).toMatchObject({ kty: 'EC', crv: 'P-256', alg: 'ES256', use: 'sig' })
    expect(jwk.kid).toBe(keys.kid)
    expect('d' in jwk).toBe(false)
  })

  it('expire', async () => {
    const keys = await loadKeys(await generateKey())
    const token = await sign(claims(), keys)
    expect(await verify(token, jwksOf(keys), iss, 1_999_000)).not.toBeNull()
    expect(await verify(token, jwksOf(keys), iss, 2_000_000)).toBeNull()
  })

  it('are refused from another issuer', async () => {
    const keys = await loadKeys(await generateKey())
    expect(await verify(await sign(claims({ iss: 'https://evil.example' }), keys), jwksOf(keys), iss, 1_500_000)).toBeNull()
  })

  it('are refused when they were signed with another key', async () => {
    const keys = await loadKeys(await generateKey())
    const other = await loadKeys(await generateKey())
    const token = await sign(claims(), other)
    expect(await verify(token, jwksOf(keys), iss, 1_500_000)).toBeNull()
    // Even when the other key claims the id of the right one.
    expect(await verify(token, { keys: [{ ...jwksOf(keys).keys[0], kid: other.kid }] }, iss, 1_500_000)).toBeNull()
  })

  it('are refused when the payload was changed', async () => {
    const keys = await loadKeys(await generateKey())
    const [head, , signature] = (await sign(claims(), keys)).split('.')
    const payload = toBase64Url(new TextEncoder().encode(JSON.stringify(claims({ sub: '01zzz' }))))
    expect(await verify(`${head}.${payload}.${signature}`, jwksOf(keys), iss, 1_500_000)).toBeNull()
  })

  it('are refused without a signature or with another algorithm', async () => {
    const keys = await loadKeys(await generateKey())
    const [, payload] = (await sign(claims(), keys)).split('.')
    const none = toBase64Url(new TextEncoder().encode(JSON.stringify({ alg: 'none', typ: 'JWT', kid: keys.kid })))
    expect(await verify(`${none}.${payload}.`, jwksOf(keys), iss, 1_500_000)).toBeNull()
    expect(await verify('garbage', jwksOf(keys), iss, 1_500_000)).toBeNull()
  })

  it('need a private key', async () => {
    const jwk = JSON.parse(await generateKey())
    delete jwk.d
    await expect(loadKeys(JSON.stringify(jwk))).rejects.toThrow('private')
  })
})

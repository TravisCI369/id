// Prints a new signing key (ES256, as a JWK on one line) for the secret JWT_PRIVATE_KEY.
//   local:     npm run generate-key --silent > .secrets/local.key, then JWT_PRIVATE_KEY='<that line>' in .secrets/local
//   deployed:  npm run generate-key --silent | npx wrangler secret put JWT_PRIVATE_KEY --env dev
// A new key makes the tokens that were issued with the old one invalid; the browsers get new ones from /session (the sessions stay).
const pair = await crypto.subtle.generateKey({ name: 'ECDSA', namedCurve: 'P-256' }, true, ['sign', 'verify'])
const jwk = await crypto.subtle.exportKey('jwk', pair.privateKey)
console.log(JSON.stringify({ kty: jwk.kty, crv: jwk.crv, x: jwk.x, y: jwk.y, d: jwk.d }))

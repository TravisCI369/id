# id

Single sign-in for all sites of Schnackenburg (`id.schnackenburg.de`). A Cloudflare Worker with D1; sign-in by a link in a mail, no passwords.

## How it works

- `POST /login` sends a link by mail (Brevo). `GET /verify` shows a button, `POST /verify` uses the link up (15 minutes, once) and signs in.
- Two cookies: `id_session` (opaque secret, 30 days, host-only on the id address) and `id_token` (JWT ES256, 1 hour, on `COOKIE_DOMAIN`, so all sites of the domain see it).
- A site's Worker reads `id_token` and checks it against `/.well-known/jwks.json`. Claims: `iss`, `sub` (account id), `iat`, `exp`, optional `handle`. No address in the token.
- Expired token: the site's page calls `GET /session` with credentials; while the session lives, a new token cookie is set.
- `POST /logout` deletes the session and both cookies.
- Who may sign in: `ALLOWED_EMAIL_DOMAINS` / `ALLOWED_EMAILS`; both empty means everybody.
- Rate limits: 5 links per hour and address, 30 requests per hour and IP.

## Local

```
npm install
npm run generate-key        # prints a key; put it into .secrets/local as JWT_PRIVATE_KEY='<json>'
npm run migrate:local
npm run local                # http://localhost:8790, the link is shown on the page, no mail
npm test
```

## Deploy

Per environment (`dev`, `production`): see `editor/doc/einrichtung.md`, section *id*.

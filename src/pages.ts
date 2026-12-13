// The pages of the service: small, German, no explanations. Plain HTML with a little style; nothing here runs a script.

import { escapeHtml as h } from './util.js'

const STYLE = `
:root { --accent: #1d5f8a; --text: #1c1f22; --muted: #5f6870; --line: #dde2e6; }
* { box-sizing: border-box; }
body { margin: 0; font: 1.0625rem/1.6 system-ui, -apple-system, "Segoe UI", Roboto, sans-serif; color: var(--text); }
main { max-width: 22rem; margin: 5rem auto; padding: 0 1.25rem; }
h1 { font: 600 1.6rem/1.2 Charter, "Iowan Old Style", Georgia, serif; margin: 0 0 1rem; }
form { display: grid; gap: 0.75rem; margin: 0; }
input, button { font: inherit; padding: 0.6rem 0.8rem; border-radius: 6px; border: 1px solid var(--line); width: 100%; }
button { background: var(--accent); color: #fff; border-color: var(--accent); cursor: pointer; }
p { margin: 0 0 1rem; color: var(--muted); overflow-wrap: anywhere; }
a { color: var(--accent); }
.error { color: #a12a2a; }
`

/**
 * `script` is the one script a page may carry. It is allowed by a nonce made for this response, so no other script can run on any page
 * of the service, whatever gets into the markup.
 */
export function page(title: string, body: string, status = 200, script?: string): Response {
  const nonce = script ? btoa(String.fromCharCode(...crypto.getRandomValues(new Uint8Array(16)))) : null
  const html = `<!doctype html>
<html lang="de">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<meta name="robots" content="noindex">
<title>${h(title)}</title>
<style>${STYLE}</style>
</head>
<body>
<main>
${body}
</main>${script ? `\n<script nonce="${nonce}">${script}</script>` : ''}
</body>
</html>
`
  return new Response(html, {
    status,
    headers: {
      'content-type': 'text/html; charset=utf-8',
      'cache-control': 'no-store',
      'content-security-policy': `default-src 'none'; style-src 'unsafe-inline';${nonce ? ` script-src 'nonce-${nonce}';` : ''} base-uri 'none'; frame-ancestors 'none'`,
      'x-content-type-options': 'nosniff',
      'referrer-policy': 'same-origin',
    },
  })
}

const hidden = (name: string, value: string | null | undefined): string => (value ? `<input type="hidden" name="${name}" value="${h(value)}">` : '')

export const loginPage = (returnTo: string | null, error?: string, email = ''): Response =>
  page(
    'Anmelden',
    `<h1>Anmelden</h1>
${error ? `<p class="error">${h(error)}</p>` : ''}<form method="post" action="/login">
<input type="email" name="email" value="${h(email)}" placeholder="E-Mail-Adresse" autocomplete="email" autofocus required>
${hidden('return', returnTo)}<button type="submit">Anmelden</button>
</form>`,
    error ? 400 : 200,
  )

/** In development the link is shown here, because no mail is sent. */
export const sentPage = (email: string, devLink?: string): Response =>
  page('Link gesendet', `<h1>Link gesendet</h1><p>${h(email)}</p>${devLink ? `<p><a href="${h(devLink)}">${h(devLink)}</a></p>` : ''}`)

export const notAllowedPage = (email: string): Response =>
  page('Nicht zugelassen', `<h1>Nicht zugelassen</h1><p>${h(email)}</p><p><a href="/">Zurück</a></p>`, 403)

export const tooManyPage = (): Response => page('Zu viele Anfragen', '<h1>Zu viele Anfragen</h1><p><a href="/">Zurück</a></p>', 429)

export const mailFailedPage = (): Response => page('Mail nicht gesendet', '<h1>Mail nicht gesendet</h1><p><a href="/">Zurück</a></p>', 502)

/**
 * The link of the mail only shows this page; the POST signs in. A mail program that looks at the link in advance must not use it up,
 * and one that does not run scripts does not. The page sends the form by itself; the button is for when no script runs. Its place in the
 * history is replaced by `/` first, so the back button does not return to a link that is used up.
 */
export const confirmPage = (token: string, returnTo: string | null): Response =>
  page(
    'Anmelden',
    `<h1>Anmelden</h1><form method="post" action="/verify">${hidden('token', token)}${hidden('return', returnTo)}<button type="submit">Anmelden</button></form>`,
    200,
    "history.replaceState(null, '', '/'); document.forms[0].submit()",
  )

export const invalidLinkPage = (): Response => page('Link ungültig', '<h1>Link ungültig</h1><p><a href="/">Neuen Link anfordern</a></p>', 400)

export const signedInPage = (email: string): Response =>
  page('Angemeldet', `<h1>Angemeldet</h1><p>${h(email)}</p><form method="post" action="/logout"><button type="submit">Abmelden</button></form>`)

export const handlePage = (returnTo: string | null, error?: string, value = ''): Response =>
  page(
    'Name wählen',
    `<h1>Name wählen</h1>
${error ? `<p class="error">${h(error)}</p>` : ''}<form method="post" action="/handle">
<input type="text" name="handle" value="${h(value)}" placeholder="Name" autocomplete="username" autofocus required>
${hidden('return', returnTo)}<button type="submit">Weiter</button>
</form>`,
    error ? 400 : 200,
  )

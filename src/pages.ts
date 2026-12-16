// The pages of the service: small, German, no explanations. Plain HTML in the shared style (style/, written into shared-style.ts by style/bin/inline);
// nothing here runs a script except where said.

import { STYLE } from './shared-style.js'
import type { HelpedAccount } from './store.js'
import { escapeHtml as h } from './util.js'

const LOCAL = `
body { background: var(--ground); }
main.narrow { max-width: 26rem; margin: var(--edge) auto 4rem; padding: 1.6rem 1.6rem 2rem; border-radius: var(--radius-panel); background: var(--surface); }
main.narrow .site-name { display: block; margin: 0 0 1.4rem; }
main.narrow form { display: grid; grid-template-columns: minmax(0, 1fr); gap: 0.6rem; margin: 0; }
main.narrow p { margin: 0 0 1rem; overflow-wrap: anywhere; }
#way-qr:checked ~ #panel-qr, #way-wa:checked ~ #panel-wa { visibility: visible; }
.qr { width: 15rem; margin: 0 0 1.2rem; padding: 0.6rem; border-radius: var(--radius); background: #fff; }
.qr svg { display: block; width: 100%; height: auto; }
ul.people { display: grid; gap: 0.7rem; margin: 1.6rem 0 0; padding: 0; list-style: none; }
ul.people li { display: flex; align-items: center; justify-content: space-between; gap: 0.8rem; }
ul.people span, ul.people a { min-width: 0; overflow-wrap: anywhere; }
ul.people a { color: inherit; text-decoration: none; }
@media (hover: hover) { ul.people a:hover { text-decoration: underline; } }
ul.people form { display: block; flex: none; }
ul.people .pill { min-height: 0; padding: 0.2rem 0.75rem; font-size: 0.82rem; white-space: nowrap; }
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
<style>${STYLE}${LOCAL}</style>
</head>
<body>
<main class="narrow">
<span class="site-name">Schnackenburg</span>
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
const error = (text?: string): string => (text ? `<p class="status error">${h(text)}</p>` : '')

export const loginPage = (returnTo: string | null, message?: string, email = ''): Response =>
  page(
    'Anmelden',
    `<h1>Anmelden</h1>
${error(message)}<form method="post" action="/login">
<input class="field" type="email" name="email" value="${h(email)}" placeholder="E-Mail-Adresse" autocomplete="email" autofocus required>
${hidden('return', returnTo)}<button class="button block" type="submit">Anmelden</button>
</form>`,
    message ? 400 : 200,
  )

/**
 * After the request for a link: the code of the mail is typed here, in the browser that asked (the ticket belongs to it). In development the link and the code
 * are shown as well, because no mail is sent.
 */
export const sentPage = (email: string | null, ticket: string, returnTo: string | null, dev?: { link: string; code: string }, message?: string): Response =>
  page(
    'Link gesendet',
    `<h1>Link gesendet</h1>${email ? `<p>${h(email)}</p>` : ''}${dev ? `<p><a href="${h(dev.link)}">${h(dev.link)}</a></p><p>${h(dev.code)}</p>` : ''}
${error(message)}<form method="post" action="/code">
<div class="digits">${Array.from({ length: 6 }, (_, i) => `<input type="text" name="d" inputmode="numeric" pattern="[0-9]" maxlength="6" autocomplete="${i === 0 ? 'one-time-code' : 'off'}" aria-label="Ziffer ${i + 1}"${i === 0 ? ' autofocus' : ''} required>`).join('')}</div>
${hidden('ticket', ticket)}${hidden('return', returnTo)}<button class="button block" type="submit">Anmelden</button>
</form>`,
    message ? 400 : 200,
    DIGITS_SCRIPT,
  )

/**
 * Six boxes, one digit each, that behave as one field: typing moves on, backspace moves back, a pasted or auto-filled code is spread over the boxes,
 * and the form is sent when the sixth is filled. Without the script the boxes are tabbed through and the button sends them.
 */
const DIGITS_SCRIPT = `
const form = document.forms[0]
const boxes = [...form.querySelectorAll('.digits input')]
const spread = (from, text) => {
  const digits = text.replace(/\\D/g, '')
  if (!digits) return
  for (let k = 0; k < digits.length && from + k < boxes.length; k++) boxes[from + k].value = digits[k]
  boxes[Math.min(from + digits.length, boxes.length - 1)].focus()
  if (boxes.every((box) => box.value)) form.requestSubmit()
}
boxes.forEach((box, i) => {
  box.addEventListener('focus', () => box.select())
  box.addEventListener('input', () => {
    const text = box.value
    box.value = ''
    spread(i, text)
  })
  box.addEventListener('keydown', (event) => {
    if (event.key === 'Backspace' && !box.value && i > 0) {
      event.preventDefault()
      boxes[i - 1].value = ''
      boxes[i - 1].focus()
    }
  })
})
`

export const notAllowedPage = (email: string): Response =>
  page('Nicht zugelassen', `<h1>Nicht zugelassen</h1><p>${h(email)}</p><a class="back" href="/">← Zurück</a>`, 403)

export const tooManyPage = (): Response => page('Zu viele Anfragen', '<h1>Zu viele Anfragen</h1><a class="back" href="/">← Zurück</a>', 429)

export const mailFailedPage = (): Response => page('Mail nicht gesendet', '<h1>Mail nicht gesendet</h1><a class="back" href="/">← Zurück</a>', 502)

/**
 * The link of the mail only shows this page; the POST signs in. A mail program that looks at the link in advance must not use it up,
 * and one that does not run scripts does not. The page sends the form by itself; the button is for when no script runs. Its place in the
 * history is replaced by `/` first, so the back button does not return to a link that is used up. The same for the link of a helper
 * (`action` is then /einladung).
 */
export const confirmPage = (token: string, returnTo: string | null, action = '/verify', name?: string): Response => {
  const form = (title: string): string =>
    `<h1>${h(title)}</h1><form method="post" action="${action}">${hidden('token', token)}${hidden('return', returnTo)}<button class="button block" type="submit">Ok, anmelden</button></form>`
  // The link of a helper shows the name and waits for the click; the link of a mail goes on by itself.
  return name === undefined
    ? page('Anmelden', form('Anmelden'), 200, "history.replaceState(null, '', '/'); document.forms[0].submit()")
    : page('Anmelden', form(name))
}

export const invalidLinkPage = (): Response => page('Link ungültig', '<h1>Link ungültig</h1><a class="back" href="/">← Neuen Link anfordern</a>', 400)

export const signedInPage = (who: string, helper = false): Response =>
  page(
    'Angemeldet',
    `<h1>Angemeldet</h1><p>${h(who)}</p><form method="post" action="/logout">${helper ? '<a class="pill" href="/helfen">Anmelden helfen</a>' : ''}<button class="pill" type="submit">Abmelden</button></form>`,
  )

export const handlePage = (returnTo: string | null, message?: string, value = ''): Response =>
  page(
    'Name wählen',
    `<h1>Name wählen</h1>
${error(message)}<form method="post" action="/handle">
<input class="field" type="text" name="handle" value="${h(value)}" placeholder="Name" autocomplete="username" autofocus required>
${hidden('return', returnTo)}<button class="button block" type="submit">Weiter</button>
</form>`,
    message ? 400 : 200,
  )

/** The helpers' page: make an account for somebody without a mail address, and a new link for one that exists. */
export const helpPage = (accounts: HelpedAccount[], message?: string, name = ''): Response =>
  page(
    'Anmelden helfen',
    `<h1>Anmelden helfen</h1>
${error(message)}<form method="post" action="/helfen/neu">
<input class="field" type="text" name="name" value="${h(name)}" placeholder="Name" maxlength="80" autofocus required>
<button class="button block" type="submit">Anlegen</button>
</form>
${accounts.length ? `<ul class="people">${accounts.map((a) => `<li>${a.open ? `<a href="/helfen/einladung?account=${h(a.id)}">${h(a.note ?? a.handle ?? '')}</a>` : `<span>${h(a.note ?? a.handle ?? '')}</span>`}<form method="post" action="/helfen/link"><input type="hidden" name="account" value="${h(a.id)}"><button class="pill" type="submit">Neuer Link</button></form></li>`).join('')}</ul>` : ''}
<p></p><a class="back" href="/">← Zurück</a>`,
    message ? 400 : 200,
  )

/** The link for one person: as a QR code to scan (first tab), and to send by WhatsApp. The tabs are two radio buttons, no script. */
export const invitePage = (name: string, link: string, svg: string): Response =>
  page(
    'Anmeldelink',
    `<h1>${h(name)}</h1>
<div class="tabs">
<input type="radio" name="way" id="way-qr" checked><label class="pill" for="way-qr">QR-Code</label>
<input type="radio" name="way" id="way-wa"><label class="pill" for="way-wa">WhatsApp</label>
<div class="way" id="panel-qr"><div class="qr">${svg}</div></div>
<div class="way" id="panel-wa"><a class="button block" href="https://wa.me/?text=${encodeURIComponent(link)}">Per WhatsApp senden</a><p class="meta" style="margin-top:1rem">${h(link)}</p></div>
</div>
<p class="meta">7 Tage gültig</p>
<a class="back" href="/helfen">← Anmelden helfen</a>`,
  )

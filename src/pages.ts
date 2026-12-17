// The pages of the service: small, German, no explanations. Plain HTML in the shared style (style/, written into shared-style.ts by style/bin/inline);
// nothing here runs a script except where said.

import { STYLE } from './shared-style.js'
import type { HelpedAccount } from './store.js'
import { escapeHtml as h } from './util.js'

const LOCAL = `
body { background: var(--ground); }
main.narrow { max-width: 26rem; margin: var(--edge) auto 4rem; padding: 1.6rem 1.6rem 2rem; border-radius: var(--radius-panel); background: var(--surface); }
main.narrow .site-name { display: block; margin: 0 0 1.4rem; }
main.narrow .site-name + .back { margin-top: -1.4rem; }
main.narrow .back + h1 { margin-top: 0.2rem; }
main.narrow form { display: grid; grid-template-columns: minmax(0, 1fr); gap: 0.6rem; margin: 0; }
main.narrow p { margin: 0 0 1rem; overflow-wrap: anywhere; }
#way-qr:checked ~ #panel-qr, #way-wa:checked ~ #panel-wa, #way-link:checked ~ #panel-link { visibility: visible; }
.way > .meta { margin-top: 1rem; }
.qr { margin: 0; background: #fff; }
@media (prefers-color-scheme: dark) { .qr { padding: 1rem; border-radius: var(--radius); } }
.qr svg { display: block; width: 100%; height: auto; }
ul.people { display: grid; gap: 0.7rem; margin: 1.6rem 0 0; padding: 0; list-style: none; }
ul.people li { display: flex; align-items: center; justify-content: space-between; gap: 0.8rem; }
ul.people span, ul.people a { min-width: 0; overflow-wrap: anywhere; }
ul.people a { color: inherit; text-decoration: underline; text-decoration-color: color-mix(in srgb, var(--text) 30%, transparent); text-underline-offset: 0.2em; }
@media (hover: hover) { ul.people a:hover { text-decoration-color: currentColor; } }
ul.people form { display: block; flex: none; }
ul.people .acts { display: flex; gap: 0.4rem; flex: none; }
ul.people li.gone { color: var(--muted); }
ul.people .who { display: grid; min-width: 0; gap: 0.1rem; }
form.profile .meta { margin: 0; }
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
<link rel="icon" type="image/svg+xml" href="/icon.svg">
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
      'content-security-policy': `default-src 'none'; img-src 'self'; style-src 'unsafe-inline';${nonce ? ` script-src 'nonce-${nonce}';` : ''} base-uri 'none'; frame-ancestors 'none'`,
      'x-content-type-options': 'nosniff',
      'referrer-policy': 'same-origin',
    },
  })
}

/** A day as the helpers read it: 17.12. */
const day = (ms: number): string => new Intl.DateTimeFormat('de-DE', { day: 'numeric', month: 'numeric', timeZone: 'Europe/Berlin' }).format(ms)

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
  page('Nicht zugelassen', `<a class="back" href="/">← Zurück</a><h1>Nicht zugelassen</h1><p>${h(email)}</p>`, 403)

export const tooManyPage = (): Response => page('Zu viele Anfragen', '<a class="back" href="/">← Zurück</a><h1>Zu viele Anfragen</h1>', 429)

export const mailFailedPage = (): Response => page('Mail nicht gesendet', '<a class="back" href="/">← Zurück</a><h1>Mail nicht gesendet</h1>', 502)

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

export const invalidLinkPage = (): Response => page('Link ungültig', '<a class="back" href="/">← Neuen Link anfordern</a><h1>Link ungültig</h1>', 400)

export const signedInPage = (who: string, helper = false): Response =>
  page(
    'Angemeldet',
    `<h1>Angemeldet</h1><p>${h(who)}</p><form method="post" action="/logout"><a class="pill" href="/profile">Profil</a>${helper ? '<a class="pill" href="/helfen">Anmelden helfen</a>' : ''}<button class="pill" type="submit">Abmelden</button></form>`,
  )

/** The name of the person, asked once after the first sign-in (and of an older account that has a handle but no name). */
export const namePage = (returnTo: string | null, message?: string, value = ''): Response =>
  page(
    'Name',
    `<h1>Name</h1>
${error(message)}<form method="post" action="/handle">
<input class="field" type="text" name="name" value="${h(value)}" placeholder="Vor- und Nachname" maxlength="80" autocomplete="name" autofocus required>
${hidden('return', returnTo)}<button class="button block" type="submit">Weiter</button>
</form>`,
    message ? 400 : 200,
  )

/** What the person can change: the name and a phone number (private). */
export const profilePage = (name: string, phone: string, message?: string): Response =>
  page(
    'Profil',
    `<a class="back" href="/">← Zurück</a>
<h1>Profil</h1>
${error(message)}<form class="profile" method="post" action="/profile">
<input class="field" type="text" name="name" value="${h(name)}" placeholder="Name" aria-label="Name" maxlength="80" autocomplete="name" required>
<input class="field" type="tel" name="phone" value="${h(phone)}" placeholder="Telefon" aria-label="Telefon" maxlength="30" autocomplete="tel">
<button class="button block" type="submit">Speichern</button>
</form>`,
    message ? 400 : 200,
  )

/** The helpers' page: make an account for somebody without a mail address, and a new link for one that exists. */
export const helpPage = (accounts: HelpedAccount[], message?: string, name = '', showAll = false): Response => {
  const row = (a: HelpedAccount): string => {
    const label = h(a.name ?? a.note ?? a.handle ?? '')
    const meta = [a.phone, a.seen ? `zuletzt ${day(a.seen)}` : null].filter((t): t is string => !!t).map((t) => h(t)).join(' · ')
    const id = `<input type="hidden" name="account" value="${h(a.id)}">`
    const act = (path: string, text: string, aria = ''): string => `<form method="post" action="/helfen/${path}">${id}<button class="pill" type="submit"${aria ? ` aria-label="${aria}"` : ''}>${text}</button></form>`
    const acts = act('link', 'Neuer Link') + (a.hidden ? act('einblenden', 'Einblenden') : act('ausblenden', '×', 'Ausblenden'))
    const who = `<div class="who">${a.open ? `<a href="/helfen/einladung?account=${h(a.id)}">${label}</a>` : `<span>${label}</span>`}${meta ? `<span class="meta">${meta}</span>` : ''}</div>`
    return `<li${a.hidden ? ' class="gone"' : ''}>${who}<div class="acts">${acts}</div></li>`
  }
  const shown = showAll ? accounts : accounts.filter((a) => !a.hidden)
  const toggle = accounts.some((a) => a.hidden) ? `<p><a class="back" href="${showAll ? '/helfen' : '/helfen?alle'}">${showAll ? 'Ausgeblendete verbergen' : 'Alle anzeigen'}</a></p>` : ''
  return page(
    'Anmelden helfen',
    `<a class="back" href="/">← Zurück</a>
<h1>Anmelden helfen</h1>
${error(message)}<form method="post" action="/helfen/neu">
<input class="field" type="text" name="name" value="${h(name)}" placeholder="Name" maxlength="80" autofocus required>
<button class="button block" type="submit">Anlegen</button>
</form>
${shown.length ? `<ul class="people">${shown.map(row).join('')}</ul>` : ''}
${toggle}`,
    message ? 400 : 200,
  )
}

const COPY_SCRIPT = `
const copy = document.getElementById('copy')
document.getElementById('way-link').hidden = false
document.querySelector('label[for=way-link]').hidden = false
copy.addEventListener('click', async () => {
  try {
    await navigator.clipboard.writeText(copy.dataset.link)
    copy.textContent = 'Kopiert'
    setTimeout(() => { copy.textContent = 'Link kopieren' }, 1500)
  } catch {}
})
`

/** The link for one person: as a QR code to scan (first tab), and to send by WhatsApp or copy. The tabs are radio buttons; the script only shows the tab that copies the link. */
export const invitePage = (name: string, link: string, svg: string): Response =>
  page(
    'Anmeldelink',
    `<a class="back" href="/helfen">← Anmelden helfen</a>
<h1>${h(name)}</h1>
<div class="tabs">
<input type="radio" name="way" id="way-qr" checked><label class="pill" for="way-qr">QR-Code</label>
<input type="radio" name="way" id="way-wa"><label class="pill" for="way-wa">WhatsApp</label>
<input type="radio" name="way" id="way-link" hidden><label class="pill" for="way-link" hidden>Link</label>
<div class="way" id="panel-qr"><div class="qr">${svg}</div><p class="meta">7 Tage gültig</p></div>
<div class="way" id="panel-wa"><a class="button block" href="https://wa.me/?text=${encodeURIComponent(link)}">Per WhatsApp senden</a><p class="meta">7 Tage gültig</p></div>
<div class="way" id="panel-link"><button class="button block" id="copy" type="button" data-link="${h(link)}">Link kopieren</button><p class="meta">7 Tage gültig</p></div>
</div>`,
    200,
    COPY_SCRIPT,
  )

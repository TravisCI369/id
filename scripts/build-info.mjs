// The note under every page of the service: when it was built and from which commit of this repository. Printed as a JSON string, for
// `wrangler --define BUILD_INFO:...` (package.json); a build without it (tests, production) shows nothing.
import { execFileSync } from 'node:child_process'

let commit = 'unbekannt'
try {
  commit = execFileSync('git', ['rev-parse', '--short=7', 'HEAD'], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] }).trim() || commit
} catch {}
const at = new Date().toLocaleString('de-DE', { timeZone: 'Europe/Berlin', day: '2-digit', month: '2-digit', year: 'numeric', hour: '2-digit', minute: '2-digit' })
console.log(JSON.stringify(`Gebaut am ${at} · Code ${commit}`))

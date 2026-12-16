// The database (D1). Everything that is stored is here, as small functions; the SQL is in the migrations. Times are milliseconds.

/** What of D1 the code uses (so that no type package is needed, and the tests can bring a SQLite of their own). */
export interface D1Statement {
  bind(...values: unknown[]): D1Statement
  first<T = Record<string, unknown>>(): Promise<T | null>
  all<T = Record<string, unknown>>(): Promise<{ results: T[] }>
  run(): Promise<{ meta: { changes: number } }>
}
export interface D1Database {
  prepare(sql: string): D1Statement
}

export interface Account {
  id: string
  /** Empty for an account a helper made for somebody without a mail address. */
  email: string | null
  handle: string | null
  created_at: number
  note: string | null
}

const COLUMNS = 'id, email, handle, created_at, note'

export const LOGIN_TTL = 15 * 60 * 1000
const DAY = 24 * 60 * 60 * 1000
/** A session lasts this long after its last use. */
export const SESSION_TTL = 180 * DAY
/** The same for an account a helper made: the phone is the key, so it is not asked again for a year. */
export const HELPED_SESSION_TTL = 365 * DAY
export const INVITE_TTL = 7 * DAY
/** Wrong codes a link survives. */
export const CODE_ATTEMPTS = 5
const HOUR = 60 * 60 * 1000

/** How many links were asked for in the last hour for this address and from this network address. */
export async function requestCounts(db: D1Database, emailHash: string, ipHash: string, now: number): Promise<{ email: number; ip: number }> {
  const since = now - HOUR
  const email = await db.prepare('SELECT COUNT(*) AS n FROM login_requests WHERE email_hash = ? AND at > ?').bind(emailHash, since).first<{ n: number }>()
  const ip = await db.prepare('SELECT COUNT(*) AS n FROM login_requests WHERE ip_hash = ? AND at > ?').bind(ipHash, since).first<{ n: number }>()
  return { email: email?.n ?? 0, ip: ip?.n ?? 0 }
}

export async function recordRequest(db: D1Database, emailHash: string, ipHash: string, now: number): Promise<void> {
  await db.prepare('INSERT INTO login_requests (email_hash, ip_hash, at) VALUES (?, ?, ?)').bind(emailHash, ipHash, now).run()
}

/** Throws away what can no longer matter: requests older than a day, links that have expired (a used link stays until then). */
export async function cleanUp(db: D1Database, now: number): Promise<void> {
  await db.prepare('DELETE FROM login_requests WHERE at < ?').bind(now - 24 * HOUR).run()
  await db.prepare('DELETE FROM login_tokens WHERE expires_at < ?').bind(now).run()
  await db.prepare('DELETE FROM sessions WHERE expires_at < ?').bind(now).run()
  await db.prepare('DELETE FROM invites WHERE expires_at < ?').bind(now).run()
}

export async function createLoginToken(db: D1Database, tokenHash: string, ticketHash: string, codeHash: string, email: string, now: number): Promise<void> {
  await db
    .prepare('INSERT INTO login_tokens (token_hash, ticket_hash, code_hash, email, expires_at) VALUES (?, ?, ?, ?, ?)')
    .bind(tokenHash, ticketHash, codeHash, email, now + LOGIN_TTL)
    .run()
}

/** Uses the link up by its code: the address, or null when the code is wrong (it counts) or the link is used, expired or has had too many wrong codes. */
export async function consumeCode(db: D1Database, ticketHash: string, codeHash: string, now: number): Promise<string | null> {
  const row = await db
    .prepare('UPDATE login_tokens SET used_at = ? WHERE ticket_hash = ? AND code_hash = ? AND used_at IS NULL AND expires_at > ? AND attempts < ? RETURNING email')
    .bind(now, ticketHash, codeHash, now, CODE_ATTEMPTS)
    .first<{ email: string }>()
  if (row) return row.email
  await db.prepare('UPDATE login_tokens SET attempts = attempts + 1 WHERE ticket_hash = ? AND used_at IS NULL').bind(ticketHash).run()
  return null
}

/** Uses the link up: the address it was made for, or null when it is unknown, expired or used already. In one statement, so that two clicks cannot both win. */
export async function consumeLoginToken(db: D1Database, tokenHash: string, now: number): Promise<string | null> {
  const row = await db
    .prepare('UPDATE login_tokens SET used_at = ? WHERE token_hash = ? AND used_at IS NULL AND expires_at > ? RETURNING email')
    .bind(now, tokenHash, now)
    .first<{ email: string }>()
  return row?.email ?? null
}

export async function accountByEmail(db: D1Database, email: string): Promise<Account | null> {
  return db.prepare(`SELECT ${COLUMNS} FROM accounts WHERE email = ?`).bind(email).first<Account>()
}

export async function accountById(db: D1Database, id: string): Promise<Account | null> {
  return db.prepare(`SELECT ${COLUMNS} FROM accounts WHERE id = ?`).bind(id).first<Account>()
}

export async function createAccount(db: D1Database, id: string, email: string | null, now: number, note: string | null = null, createdBy: string | null = null): Promise<void> {
  await db.prepare('INSERT INTO accounts (id, email, created_at, note, created_by) VALUES (?, ?, ?, ?, ?)').bind(id, email, now, note, createdBy).run()
}

export async function createSession(db: D1Database, tokenHash: string, accountId: string, now: number, ttl = SESSION_TTL): Promise<void> {
  await db.prepare('INSERT INTO sessions (token_hash, account_id, created_at, expires_at, ttl) VALUES (?, ?, ?, ?, ?)').bind(tokenHash, accountId, now, now + ttl, ttl).run()
}

/** Every use of a session lets it live on for its `ttl`: the lifetime it had, or null when it has ended. */
export async function extendSession(db: D1Database, tokenHash: string, now: number): Promise<number | null> {
  const row = await db.prepare('UPDATE sessions SET expires_at = ? + ttl WHERE token_hash = ? AND expires_at > ? RETURNING ttl').bind(now, tokenHash, now).first<{ ttl: number }>()
  return row?.ttl ?? null
}

/** The account a session cookie belongs to, if the session exists and has not expired. */
export async function sessionAccount(db: D1Database, tokenHash: string, now: number): Promise<Account | null> {
  return db
    .prepare('SELECT a.id, a.email, a.handle, a.created_at, a.note FROM sessions s JOIN accounts a ON a.id = s.account_id WHERE s.token_hash = ? AND s.expires_at > ?')
    .bind(tokenHash, now)
    .first<Account>()
}

export async function deleteSession(db: D1Database, tokenHash: string): Promise<void> {
  await db.prepare('DELETE FROM sessions WHERE token_hash = ?').bind(tokenHash).run()
}

/** Gives an account its handle, once. `taken` if somebody else has it, `set` if the account has one already. */
export async function setHandle(db: D1Database, accountId: string, handle: string): Promise<'ok' | 'taken' | 'set'> {
  try {
    const result = await db.prepare('UPDATE accounts SET handle = ? WHERE id = ? AND handle IS NULL').bind(handle, accountId).run()
    return result.meta.changes > 0 ? 'ok' : 'set'
  } catch (error) {
    if (/unique/i.test(String((error as Error).message))) return 'taken'
    throw error
  }
}

/** A link for an account without an address; the ones that were not used are void, so there is one link at a time. */
export async function createInvite(db: D1Database, tokenHash: string, nonce: string, accountId: string, now: number): Promise<void> {
  await db.prepare('DELETE FROM invites WHERE account_id = ? AND used_at IS NULL').bind(accountId).run()
  await db.prepare('INSERT INTO invites (token_hash, nonce, account_id, expires_at) VALUES (?, ?, ?, ?)').bind(tokenHash, nonce, accountId, now + INVITE_TTL).run()
}

/** Uses the link up: the account it is for, or null when it is unknown, expired or used. */
export async function consumeInvite(db: D1Database, tokenHash: string, now: number): Promise<string | null> {
  const row = await db
    .prepare('UPDATE invites SET used_at = ? WHERE token_hash = ? AND used_at IS NULL AND expires_at > ? RETURNING account_id')
    .bind(now, tokenHash, now)
    .first<{ account_id: string }>()
  return row?.account_id ?? null
}

/** Whom a link is for, without using it up: null when it is unknown, expired or used. */
export async function inviteAccount(db: D1Database, tokenHash: string, now: number): Promise<HelpedAccount | null> {
  return db
    .prepare(`SELECT a.id, a.handle, a.note FROM invites i JOIN accounts a ON a.id = i.account_id WHERE i.token_hash = ? AND i.used_at IS NULL AND i.expires_at > ?`)
    .bind(tokenHash, now)
    .first<HelpedAccount>()
}

export interface HelpedAccount {
  id: string
  handle: string | null
  note: string | null
  /** There is a link that is still valid, and it can be shown again. */
  open?: boolean
  /** The helper has hidden it from the list. */
  hidden?: boolean
}

/** The accounts the helpers made, the newest first. */
export async function helpedAccounts(db: D1Database, now: number): Promise<HelpedAccount[]> {
  const rows = await db
    .prepare(
      `SELECT id, handle, note, EXISTS (SELECT 1 FROM invites i WHERE i.account_id = accounts.id AND i.used_at IS NULL AND i.expires_at > ? AND i.nonce IS NOT NULL) AS open, hidden_at IS NOT NULL AS hidden
       FROM accounts WHERE created_by IS NOT NULL ORDER BY created_at DESC, id DESC`,
    )
    .bind(now)
    .all<{ id: string; handle: string | null; note: string | null; open: number; hidden: number }>()
  return rows.results.map((row) => ({ ...row, open: !!row.open, hidden: !!row.hidden }))
}

/** Hides a helped account from the list of the helpers, or shows it again. Nothing else changes. */
export async function setHidden(db: D1Database, accountId: string, hidden: boolean, now: number): Promise<void> {
  await db.prepare('UPDATE accounts SET hidden_at = ? WHERE id = ? AND created_by IS NOT NULL').bind(hidden ? now : null, accountId).run()
}

/** The number of the link of an account that is still valid, if it can be made again. */
export async function openInviteNonce(db: D1Database, accountId: string, now: number): Promise<string | null> {
  const row = await db
    .prepare('SELECT nonce FROM invites WHERE account_id = ? AND used_at IS NULL AND expires_at > ? AND nonce IS NOT NULL')
    .bind(accountId, now)
    .first<{ nonce: string }>()
  return row?.nonce ?? null
}

export async function helpedAccount(db: D1Database, id: string): Promise<Account | null> {
  return db.prepare(`SELECT ${COLUMNS} FROM accounts WHERE id = ? AND created_by IS NOT NULL`).bind(id).first<Account>()
}

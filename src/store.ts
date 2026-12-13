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
  email: string
  handle: string | null
  created_at: number
}

export const LOGIN_TTL = 15 * 60 * 1000
export const SESSION_TTL = 30 * 24 * 60 * 60 * 1000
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
}

export async function createLoginToken(db: D1Database, tokenHash: string, email: string, now: number): Promise<void> {
  await db.prepare('INSERT INTO login_tokens (token_hash, email, expires_at) VALUES (?, ?, ?)').bind(tokenHash, email, now + LOGIN_TTL).run()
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
  return db.prepare('SELECT id, email, handle, created_at FROM accounts WHERE email = ?').bind(email).first<Account>()
}

export async function accountById(db: D1Database, id: string): Promise<Account | null> {
  return db.prepare('SELECT id, email, handle, created_at FROM accounts WHERE id = ?').bind(id).first<Account>()
}

export async function createAccount(db: D1Database, id: string, email: string, now: number): Promise<void> {
  await db.prepare('INSERT INTO accounts (id, email, created_at) VALUES (?, ?, ?)').bind(id, email, now).run()
}

export async function createSession(db: D1Database, tokenHash: string, accountId: string, now: number): Promise<void> {
  await db.prepare('INSERT INTO sessions (token_hash, account_id, created_at, expires_at) VALUES (?, ?, ?, ?)').bind(tokenHash, accountId, now, now + SESSION_TTL).run()
}

/** The account a session cookie belongs to, if the session exists and has not expired. */
export async function sessionAccount(db: D1Database, tokenHash: string, now: number): Promise<Account | null> {
  return db
    .prepare('SELECT a.id, a.email, a.handle, a.created_at FROM sessions s JOIN accounts a ON a.id = s.account_id WHERE s.token_hash = ? AND s.expires_at > ?')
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

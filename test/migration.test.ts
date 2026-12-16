import { DatabaseSync } from 'node:sqlite'
import { readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'

const sql = (name: string) => readFileSync(new URL(`../migrations/${name}`, import.meta.url), 'utf8')

describe('the migration of the codes and helpers', () => {
  it('keeps the accounts and sessions that exist, and lets an account have no address', () => {
    const db = new DatabaseSync(':memory:')
    db.exec('PRAGMA foreign_keys = ON')
    db.exec(sql('0001_init.sql'))
    db.exec("INSERT INTO accounts (id, email, handle, created_at) VALUES ('a1', 'anna@example.de', 'anna', 1)")
    db.exec("INSERT INTO sessions (token_hash, account_id, created_at, expires_at) VALUES ('s1', 'a1', 1, 2)")
    // wrangler applies a migration as one transaction; with foreign keys on, that is what lets the table be made anew
    db.exec(sql('0002_codes_and_helpers.sql'))
    expect(db.prepare('SELECT email, handle, note, created_by FROM accounts').all()).toEqual([{ email: 'anna@example.de', handle: 'anna', note: null, created_by: null }])
    expect(db.prepare('SELECT account_id, ttl FROM sessions').all()).toEqual([{ account_id: 'a1', ttl: 15_552_000_000 }])
    db.exec("INSERT INTO accounts (id, email, created_at, note, created_by) VALUES ('a2', NULL, 1, 'Frau Meier', 'a1')")
    db.exec("INSERT INTO accounts (id, email, created_at, note, created_by) VALUES ('a3', NULL, 1, 'Herr Schulz', 'a1')")
    expect(db.prepare('SELECT COUNT(*) AS n FROM accounts').get()).toEqual({ n: 3 })
    // the address is still unique when there is one
    expect(() => db.exec("INSERT INTO accounts (id, email, created_at) VALUES ('a4', 'anna@example.de', 1)")).toThrow()
    // and the session still points at an account that is there
    expect(() => db.exec("INSERT INTO sessions (token_hash, account_id, created_at, expires_at) VALUES ('s2', 'nobody', 1, 2)")).toThrow()
  })
})

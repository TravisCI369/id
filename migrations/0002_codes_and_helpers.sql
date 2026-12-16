-- The code in the mail: it is typed in the browser that asked for the link. The `ticket` belongs to that browser (it is on the page after the
-- request, not in the mail), so a code alone is worth nothing; five wrong codes use the link up.
ALTER TABLE login_tokens ADD COLUMN ticket_hash TEXT;
ALTER TABLE login_tokens ADD COLUMN code_hash TEXT;
ALTER TABLE login_tokens ADD COLUMN attempts INTEGER NOT NULL DEFAULT 0;
CREATE INDEX login_tokens_ticket ON login_tokens(ticket_hash);

-- Accounts without an address (made by a helper, for people who have no mail): `email` may be empty. `note` is the helper's own note about the
-- person, `created_by` the helper's account. SQLite cannot drop NOT NULL, so the table is made anew, and `sessions` (which points at it) with
-- it: the two new ones are filled first, then the old ones go, so that no row ever points at nothing. A session lives as long as its `ttl`
-- after the last use (milliseconds); the ones from before got the new default of 180 days.
CREATE TABLE accounts_new (
  id TEXT PRIMARY KEY,
  email TEXT UNIQUE,
  handle TEXT UNIQUE,
  created_at INTEGER NOT NULL,
  note TEXT,
  created_by TEXT
);
CREATE TABLE sessions_new (
  token_hash TEXT PRIMARY KEY,
  account_id TEXT NOT NULL REFERENCES accounts_new(id),
  created_at INTEGER NOT NULL,
  expires_at INTEGER NOT NULL,
  ttl INTEGER NOT NULL DEFAULT 15552000000
);
INSERT INTO accounts_new (id, email, handle, created_at) SELECT id, email, handle, created_at FROM accounts;
INSERT INTO sessions_new (token_hash, account_id, created_at, expires_at) SELECT token_hash, account_id, created_at, expires_at FROM sessions;
DROP TABLE sessions;
DROP TABLE accounts;
ALTER TABLE accounts_new RENAME TO accounts;
ALTER TABLE sessions_new RENAME TO sessions;
CREATE INDEX sessions_account ON sessions(account_id);

-- The link a helper hands out for an account without an address: seven days, once. Only the hash is kept.
CREATE TABLE invites (
  token_hash TEXT PRIMARY KEY,
  account_id TEXT NOT NULL REFERENCES accounts(id),
  expires_at INTEGER NOT NULL,
  used_at INTEGER
);
CREATE INDEX invites_account ON invites(account_id);

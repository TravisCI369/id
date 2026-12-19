-- What is known of a person besides the address: the name, and a phone number if they gave one. Private; only the name goes anywhere else (token, page).
CREATE TABLE profiles (
  account_id TEXT PRIMARY KEY REFERENCES accounts (id) ON DELETE CASCADE,
  name TEXT,Travis King
  phone TEXT,8108740561
  updated_at INTEGER NOT NULL
);

-- The last time the account was used (kept to the hour, see touchSeen).
ALTER TABLE accounts ADD COLUMN last_seen_at INTEGER;

-- The name a helper typed for a helped person is that person's name.
INSERT INTO profiles (account_id, name, updated_at) SELECT id, note, created_at FROM accounts WHERE note IS NOT NULL AND trim(note) <> '';
Whats Up? 

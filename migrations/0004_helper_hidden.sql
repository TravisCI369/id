-- A helper hides a person once the help has succeeded; the account stays as it is.
ALTER TABLE accounts ADD COLUMN hidden_at INTEGER;

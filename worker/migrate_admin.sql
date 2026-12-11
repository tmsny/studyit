-- Einmalige Migration für die bereits bestehende usage-Tabelle.
ALTER TABLE usage ADD COLUMN email TEXT;
ALTER TABLE usage ADD COLUMN created_at INTEGER;
ALTER TABLE usage ADD COLUMN last_seen INTEGER;
ALTER TABLE usage ADD COLUMN status TEXT NOT NULL DEFAULT 'active';
ALTER TABLE usage ADD COLUMN message TEXT NOT NULL DEFAULT '';
ALTER TABLE usage ADD COLUMN limit_override INTEGER;
ALTER TABLE usage ADD COLUMN note TEXT NOT NULL DEFAULT '';

UPDATE usage SET created_at = COALESCE(created_at, updated_at), last_seen = COALESCE(last_seen, updated_at), status = COALESCE(status, 'active');

CREATE TABLE IF NOT EXISTS usage_log (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  uid TEXT NOT NULL,
  tokens INTEGER NOT NULL,
  ts INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_usage_log_ts ON usage_log(ts);

CREATE TABLE IF NOT EXISTS settings (
  key TEXT PRIMARY KEY,
  value TEXT NOT NULL
);
INSERT OR IGNORE INTO settings (key, value) VALUES
  ('ai_enabled', '1'),
  ('maintenance', '0'),
  ('maintenance_message', ''),
  ('default_limit', '80000'),
  ('announcement', '');

CREATE TABLE IF NOT EXISTS admin_login (
  ip TEXT PRIMARY KEY,
  attempts INTEGER NOT NULL DEFAULT 0,
  ts INTEGER NOT NULL
);

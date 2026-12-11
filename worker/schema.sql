-- StudyIt AI-Worker: Nutzer, Verbrauch, Einstellungen, Admin-Login.

CREATE TABLE IF NOT EXISTS usage (
  uid TEXT PRIMARY KEY,
  tokens INTEGER NOT NULL DEFAULT 0,
  updated_at INTEGER NOT NULL,
  email TEXT,
  created_at INTEGER,
  last_seen INTEGER,
  status TEXT NOT NULL DEFAULT 'active',
  message TEXT NOT NULL DEFAULT '',
  limit_override INTEGER,
  note TEXT NOT NULL DEFAULT ''
);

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

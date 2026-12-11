-- Token-Verbrauch pro Firebase-Nutzer (kumuliert).
CREATE TABLE IF NOT EXISTS usage (
  uid TEXT PRIMARY KEY,
  tokens INTEGER NOT NULL DEFAULT 0,
  updated_at INTEGER NOT NULL
);

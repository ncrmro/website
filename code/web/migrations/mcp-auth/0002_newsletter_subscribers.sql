CREATE TABLE IF NOT EXISTS newsletter_subscribers (
  id TEXT PRIMARY KEY,
  email TEXT NOT NULL UNIQUE,
  segment TEXT NOT NULL DEFAULT 'newsletter',
  surface TEXT NOT NULL DEFAULT 'unknown',
  utm_source TEXT,
  consent INTEGER NOT NULL DEFAULT 1,
  unsubscribed_at TEXT,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);

CREATE INDEX IF NOT EXISTS newsletter_subscribers_created_at_segment_idx
  ON newsletter_subscribers (created_at, segment);

ALTER TABLE newsletter_subscribers ADD COLUMN utm_medium TEXT;
ALTER TABLE newsletter_subscribers ADD COLUMN utm_campaign TEXT;
ALTER TABLE newsletter_subscribers ADD COLUMN utm_content TEXT;
ALTER TABLE newsletter_subscribers ADD COLUMN release_id TEXT;

CREATE INDEX IF NOT EXISTS idx_newsletter_subscribers_utm_campaign
  ON newsletter_subscribers (utm_campaign);

-- Addresses are unique across people. An invitation is not proof of mailbox control.
CREATE TABLE person (
  id TEXT PRIMARY KEY NOT NULL,
  name TEXT NOT NULL CHECK(length(trim(name)) BETWEEN 1 AND 120)
);
CREATE TABLE person_email (
  email TEXT PRIMARY KEY NOT NULL COLLATE NOCASE CHECK(email = lower(trim(email)) COLLATE BINARY),
  person_id TEXT NOT NULL REFERENCES person(id) ON DELETE CASCADE
);
CREATE INDEX person_email_owner ON person_email(person_id);

-- Keep Better Auth and subscription consent authoritative. Removing an alias
-- detaches both relationships without editing login or subscription records.
CREATE VIEW person_contact AS
SELECT e.person_id, e.email, u.id AS user_id,
  CASE WHEN n.id IS NULL THEN 'Not subscribed'
       WHEN n.unsubscribed_at IS NOT NULL OR n.consent <> 1 THEN 'Opted out'
       ELSE 'Subscribed' END AS newsletter
FROM person_email e
LEFT JOIN "user" u ON e.email = u.email AND u.emailVerified = 1
LEFT JOIN newsletter_subscribers n ON e.email = n.email;

CREATE TABLE research_object_revision (
  rq TEXT NOT NULL,
  revision TEXT NOT NULL,
  sha256 TEXT NOT NULL CHECK(length(sha256) = 64 AND sha256 NOT GLOB '*[^0-9a-f]*'),
  PRIMARY KEY (rq, revision)
);
CREATE TABLE preview_grant (
  person_id TEXT NOT NULL REFERENCES person(id) ON DELETE CASCADE,
  rq TEXT NOT NULL,
  revision TEXT NOT NULL,
  expires_at INTEGER NOT NULL CHECK(expires_at > 0),
  PRIMARY KEY (person_id, rq, revision),
  FOREIGN KEY (rq, revision) REFERENCES research_object_revision(rq, revision)
);

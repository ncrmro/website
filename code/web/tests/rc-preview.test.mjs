import test from "node:test";
import assert from "node:assert/strict";
import { createHash, randomUUID } from "node:crypto";
import { openPreview, previewKey } from "../src/lib/rc-preview.ts";

const hash = s => createHash("sha256").update(s).digest("hex");
const id = randomUUID();
const emails = ["work@example.org", "personal@example.com"];
const source = "---\ntitle: My paper\ndraft: true\n---\n## Result\n<img src='https://example.com'><script>alert(1)</script>";
const fixture = {
  rq: "rq-1234", revision: "rc1", expires: "2099-01-01T00:00:00Z",
  reviewers: [{id, emailHashes: emails.map(e => hash(id + "\n" + e))}],
  source, sha256: hash(source),
};
const key = previewKey(fixture.rq, fixture.revision);
const read = (email, changes = {}) => openPreview({...fixture, ...changes}, key, email, "owner@example.org");
test("one reviewer can use either verified address without revealing the roster", async () => {
  for (const email of [...emails, emails[0].toUpperCase(), "owner@example.org"]) {
    const result = await read(email);
    assert.equal(result.title, "My paper");
    assert.match(result.html, /Result/);
    assert.doesNotMatch(JSON.stringify(result), /img|script|example|reviewers|emailHashes/);
  }
});
test("deny strangers, expired, ambiguous, revoked, modified or misbound grants", async () => {
  for (const email of ["", "other@example.org", "work+test@example.org"]) assert.equal(await read(email), null);
  for (const changes of [{reviewers: []}, {reviewers: [...fixture.reviewers,...fixture.reviewers]},
    {expires: "2020-01-01T00:00:00Z"}, {source: source+"!"}, {revision: "rc2"}, {rq: "rq-9999"}])
    assert.equal(await read(emails[0], changes), null);
  assert.equal(previewKey("../rq-1234","rc1"), null);
  assert.equal(previewKey("rq-1234","rc1/other"), null);
});

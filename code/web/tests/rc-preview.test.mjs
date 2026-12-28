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
import { DatabaseSync } from "node:sqlite";
import { readFileSync, readdirSync } from "node:fs";
import { canReview, updatePeople } from "../src/lib/people.ts";

function setup() {
  const sql = new DatabaseSync(":memory:");
  const dir = new URL("../migrations/mcp-auth/", import.meta.url);
  for (const name of readdirSync(dir).filter(n => n.endsWith(".sql")).sort())
    sql.exec(readFileSync(new URL(name, dir), "utf8"));
  const db = {
    prepare: q => ({ bind: (...values) => ({
      first: () => sql.prepare(q).get(...values),
      run: () => sql.prepare(q).run(...values),
    }) }),
    batch(queries) {
      sql.exec("BEGIN");
      try { queries.forEach(q => q.run()); sql.exec("COMMIT"); }
      catch (err) { sql.exec("ROLLBACK"); throw err; }
    },
  };
  const change = args => {
    const form = new FormData();
    for (const [k,v] of Object.entries(args)) form.set(k,v);
    return updatePeople(db, form);
  };
  const rev = {rq: fixture.rq, revision: fixture.revision};
  sql.prepare("INSERT INTO research_object_revision VALUES (?,?,?)").run(rev.rq,rev.revision,fixture.sha256);
  const users = [...emails, "other@example.org"].map((email,i) => {
    sql.prepare("INSERT INTO user(id,name,email,emailVerified,createdAt,updatedAt) VALUES (?,?,?,1,0,0)").run(String(i),"Tester",email);
    return {id:String(i),email};
  });
  const read = (user, changes = {}) => openPreview({...fixture,...changes}, key,
    digest => canReview(db,user,rev.rq,rev.revision,digest));
  return {sql,change,users,read,rev};
}

test("R2 aliases confer no rights, both verified D1 accounts share one revocable grant", async () => {
  const {sql,change,users,read,rev} = setup();
  const person = await change({action:"create",name:"Example",email:emails[0].toUpperCase()});
  await change({action:"add",person,email:emails[1]});
  assert.equal(await read(users[0]),null);
  const grant = {action:"grant",person,...rev,days:"7"};
  await change(grant);
  for (const user of users.slice(0,2)) {
    const result = await read(user);
    assert.equal(result.title, "My paper");
    assert.match(result.html, /Result/);
    assert.doesNotMatch(JSON.stringify(result), /img|script|example|reviewers|emailHashes/);
  }
  assert.equal(await read(users[2]),null);
  assert.equal(await read({...users[0],id:"2"}),null);
  sql.exec("UPDATE user SET emailVerified=0 WHERE id='1'");
  assert.equal(await read(users[1]),null);
  for (const changes of [{source:source+"!"},{source:source+"!",sha256:hash(source+"!")},{revision:"rc2"},{rq:"rq-9999"}])
    assert.equal(await read(users[0],changes),null);
  sql.exec("UPDATE preview_grant SET expires_at=1");
  assert.equal(await read(users[0]),null);
  await change(grant);
  assert.ok(await read(users[0]));
  await change({action:"revoke",person,...rev});
  assert.equal(await read(users[0]),null);
  assert.equal(previewKey("../rq-1234","rc1"),null);
  assert.equal(previewKey("rq-1234","rc1/other"),null);
});

test("aliases cannot be stolen, opt-out survives unlinking, invalid grants fail",async () => {
  const {sql,change,users,read,rev} = setup();
  const create = {action:"create",name:"Example",email:emails[0]};
  const person = await change(create);
  await assert.rejects(change({...create,email:emails[0].toUpperCase()}));
  assert.equal(sql.prepare("SELECT COUNT(*) n FROM person").get().n,1);
  sql.prepare("INSERT INTO newsletter_subscribers(id,email,consent,created_at,updated_at) VALUES ('n',?,0,'','')").run(emails[0]);
  assert.equal(sql.prepare("SELECT newsletter FROM person_contact").get().newsletter,"Opted out");
  const grant = {action:"grant",person,...rev,days:"7"};
  await assert.rejects(change({...grant,days:"0"}));
  await assert.rejects(change({...grant,revision:"rc3"}));
  await change(grant);
  await change({action:"remove",person,email:emails[0]});
  assert.equal(await read(users[0]),null);
  assert.equal(sql.prepare("SELECT consent FROM newsletter_subscribers").get().consent,0);
});

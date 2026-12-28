import { z } from "zod";

const person = z.uuid();
const name = z.string().trim().min(1).max(120);
const email = z.string().trim().toLowerCase().pipe(z.email());
const revision = { rq: z.string().regex(/^rq-\d{4,10}$/), revision: z.string().regex(/^rc[1-9]\d{0,5}$/) };
const input = z.discriminatedUnion("action", [
  z.object({ action: z.literal("create"), name, email }),
  z.object({ action: z.literal("rename"), person, name }),
  z.object({ action: z.literal("add"), person, email }),
  z.object({ action: z.literal("remove"), person, email }),
  z.object({ action: z.literal("grant"), person, ...revision, days: z.coerce.number().int().min(1).max(365) }),
  z.object({ action: z.literal("revoke"), person, ...revision }),
]);

export async function updatePeople(db: D1Database, form: FormData) {
  const data = input.parse(Object.fromEntries(form));
  const sql = (q: string, ...values: (string | number)[]) => db.prepare(q).bind(...values);
  switch (data.action) {
    case "create": {
      const id = crypto.randomUUID();
      await db.batch([
        sql("INSERT INTO person(id,name) VALUES (?,?)", id, data.name),
        sql("INSERT INTO person_email(person_id,email) VALUES (?,?)", id, data.email),
      ]);
      return id;
    }
    case "rename":
      await sql("UPDATE person SET name=? WHERE id=?", data.name, data.person).run();
      break;
    case "add":
      await sql("INSERT INTO person_email(person_id,email) VALUES (?,?)", data.person, data.email).run();
      break;
    case "remove":
      await sql("DELETE FROM person_email WHERE person_id=? AND email=?", data.person, data.email).run();
      break;
    case "grant":
      await sql(`INSERT INTO preview_grant(person_id,rq,revision,expires_at) VALUES (?,?,?,unixepoch()+?*86400)
        ON CONFLICT(person_id,rq,revision) DO UPDATE SET expires_at=excluded.expires_at`,
        data.person, data.rq, data.revision, data.days).run();
      break;
    case "revoke":
      await sql("DELETE FROM preview_grant WHERE person_id=? AND rq=? AND revision=?", data.person, data.rq, data.revision).run();
      break;
  }
  return data.person;
}

// Require the current verified login and the exact registered draft digest.
// A grant never confers the owner's permissions or any other account's session.
export async function canReview(db: D1Database, user: {id: string; email: string}, rq: string, revision: string, sha256: string) {
  return !!(await db.prepare(`SELECT 1 FROM person_contact c JOIN preview_grant g USING(person_id)
    JOIN research_object_revision r USING(rq,revision)
    WHERE c.user_id=? AND c.email=? AND g.rq=? AND g.revision=? AND r.sha256=?
      AND g.expires_at > unixepoch() LIMIT 1`)
    .bind(user.id, user.email.trim().toLowerCase(), rq, revision, sha256).first());
}

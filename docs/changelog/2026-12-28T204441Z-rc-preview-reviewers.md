# Private release candidate reviewers

The new route `/lab/preview/rq-1234/rc1` uses the existing verified Google session. The site owner can inspect an active draft. A reviewer can use any explicitly listed address on their record. Access does not subscribe anyone to the newsletter, grant editing rights, or publish a document. Existing lab routes retain their own policies.

Stage only a reviewed website draft in the private TRIPS_R2 binding at `private/rc-preview/rq-1234/rc1.json`. Keep the file out of Git. Its fields are:

- `rq` and `revision` match the lowercase URL segments.
- `source` is the UTF-8 Markdown draft with a plain single-line frontmatter title. `sha256` is the lowercase hex SHA-256 of those exact bytes from the release manifest. Create a new revision for changed text.
- `expires` is a UTC ISO timestamp. Delete the object to revoke the whole preview early.
- `reviewers` contains one object per person with a random UUID `id` and an array `emailHashes`. Each entry is lowercase hex SHA-256 of the UTF-8 UUID, one newline, and the trimmed lowercase verified address. Treat these hashes as private data. Remove a reviewer to revoke all their aliases. Never infer aliases from dots, tags, or domains.

Check that anonymous requests go to sign-in, unrelated verified users receive a 404, and each listed account sees the same digest. The page renders a restricted Markdown subset without scripts, external embeds or analytics. No draft is added to the public collections.

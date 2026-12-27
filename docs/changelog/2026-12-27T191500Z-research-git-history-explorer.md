# 2026-12-27T191500Z — Native Git History Explorer, AST Section Diff, and Research Schema Sync

- Synced `code/web/quiescent.config.json`, `code/web/src/content.config.ts`, `code/web/src/mcp/publish-core.ts`, `code/web/src/mcp/publish-api.ts`, and `code/web/src/writing/public-research.ts` with `@quiescent/graph` `research.schema.json`: added `lab_url`, fail-closed N2K `data_boundary`, `history_mode`, `source_revision`, and `amendments[].{commit_sha, source_ref}`.
- Added `code/web/src/lib/research-history.ts` with GitHub commit/snapshot fetching, strict per-paper SHA allowlist enforcement, frontmatter/Git history merging, and code-fence-safe Markdown AST section diffing.
- Added `/api/research/[slug]/history.json` and `/api/research/[slug]/diff.json`, enabled `?rev=<sha>` time-travel snapshots on `/research/[slug]`, and upgraded `ResearchAmendmentHistory.astro` with inline lazy-loaded AST section diffs and snapshot links.
- Added unit test suite `code/web/tests/research-history.test.mjs`.

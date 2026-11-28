# Contributing

Run tooling in the repository devenv shell, from `code/web`:

```sh
bun install --frozen-lockfile
bun run cf-typegen
bun run check
bun run build
```

`bun run dev` starts Astro; allocate a free port for the checkout before starting
servers. Use the shell-provided Playwright browsers; do not install another set.
Do not hand-edit `bun.lock`.

For layout work, a production document cache snapshot can be loaded into the
worktree's local D1 database. From `code/web`, export it to a private file outside
the repository, then import it locally:

```sh
wrangler d1 export WRITING_CACHE --remote --skip-confirmation --output /path/to/private-cache.sql
wrangler d1 execute WRITING_CACHE --local --file /path/to/private-cache.sql
```

Set `LOCAL_SEED_MODE=true`, a random `LOCAL_SEED_PASSWORD`, and
`SERVICE_TOKEN=local-seed-placeholder` in the ignored `code/web/.dev.vars`.
`bun run dev` then opens the admin editor with HTTP Basic authentication
(username `seed`) on local and network addresses. Document API writes are blocked, and the editor
disables saving and publishing. The snapshot stays in that worktree's
`code/web/.wrangler/state`.

Post changes use `/admin` and Quiescent. Preserve UUIDs, slugs, historical dates,
original media bytes and draft visibility. The migration manifest and import
scripts verify the initial cutover. They are not an ongoing second content source.

Use Conventional Commits. Keep deployment separate from review and do not deploy
the full cutover until the checks in [quiescent-concept.md](docs/quiescent-concept.md)
pass. Production CI needs `CLOUDFLARE_API_TOKEN` and `CLOUDFLARE_ACCOUNT_ID`;
repository access is the Worker secret `SERVICE_TOKEN`, never a committed value.

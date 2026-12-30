# Full-width spacecraft research edition

The research index fills the available width. Slides and paper share a row
on wide screens, and all three embeds stack on smaller screens.

From `code/web`, run `pnpm --dir scripts/spacecraft-snapshot install --frozen-lockfile`
and `pnpm --dir scripts/spacecraft-snapshot exec playwright install chromium` once. Then run
`pnpm snapshot:spacecraft-edition --base-url <website-url>`.
For the signed-in production edition, add `--storage-state <local-state.json>`
with a Playwright session that can access the page. The script verifies the
three embeds and saves desktop and mobile PNGs in a temporary folder.
Use `--output <directory>` to choose where to write the snapshots.

Observability: N/A.

Product metrics: N/A.

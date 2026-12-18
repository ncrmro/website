#!/usr/bin/env bash
set -euo pipefail

config=dist/server/wrangler.json
receipt=$(mktemp)
trap 'rm -f "$receipt"' EXIT

# Upload provisions named bindings from the built Wrangler config before traffic moves.
WRANGLER_OUTPUT_FILE_PATH="$receipt" pnpm exec wrangler versions upload --config "$config"
version=$(jq -ers 'map(select(.type == "version-upload")) | last.version_id | strings | select(length > 0)' "$receipt")

# Read migrations_dir relative to the source config, where the SQL is checked in.
pnpm exec wrangler d1 migrations apply MCP_AUTH --remote --config wrangler.jsonc
pnpm exec wrangler versions deploy "$version@100%" --yes --config "$config"
pnpm exec wrangler triggers deploy --config "$config"

# Connect an MCP client to posts

Use the remote Streamable HTTP endpoint `https://ncrmro.com/mcp` in a client
that supports OAuth discovery, dynamic registration and authorization code
with S256 PKCE. For Claude Code:

```sh
claude mcp add --transport http website https://ncrmro.com/mcp
```

Use the same URL in a ChatGPT custom connector or an OAuth-capable Pi MCP
extension. A client that accepts only a bearer token needs an OAuth client or
bridge to obtain and refresh it. Sign in with the website owner's verified
Google account. Check the client name, return destination and permissions on
the consent screen before approving.

| Permission | Tools |
| --- | --- |
| `posts:read` | `list_posts`, `read_post` (includes private drafts) |
| `posts:edit` | `create_draft`, `edit_draft` |
| `posts:publish` | `publish_post` (makes the selected revision public) |
| `offline_access` | Allows refresh between sessions |

For an existing post, keep the ID, branch and head SHA from the read response.
Pass that SHA as `expectedHeadSha` when editing. Publish with the branch and
new SHA from the save response. A concurrent edit requires reading the post
again before continuing.

## Operator setup

1. Add `https://ncrmro.com/api/mcp-auth/callback/google` to the authorized
   redirect URIs on the site's existing Google OAuth client. Keep the existing
   Auth.js callback for the browser editor. The Worker uses its existing
   `AUTH_SECRET`, `AUTH_GOOGLE_ID` and `AUTH_GOOGLE_SECRET` secrets.
2. From `code/web`, provision the dedicated D1 database once with
   `wrangler d1 create ncrmro-website-mcp-auth`. The `MCP_AUTH` binding
   resolves the database by name. Production CI needs D1 edit permission to
   apply migrations before deploying. This database holds live grants,
   sessions and signing keys. Only `WRITING_CACHE` is a disposable seed.
3. After deploy, an unauthenticated request to `/mcp` returns a 401 challenge
   pointing to `/.well-known/oauth-protected-resource/mcp`. Follow its
   authorization server to discover registration, authorization and token
   endpoints. Access tokens expire after 15 minutes. Disconnect in the
   client using the advertised OAuth revocation endpoint to revoke refresh.

For local development use a loopback origin, a separate Google callback on that
origin, and `wrangler d1 migrations apply MCP_AUTH --local`. The editor's
automatic local login does not authorize MCP. Local seed mode hides mutation
tools even when the token includes write scopes. Hosted version previews do
not serve the connector.

import type { APIRoute } from "astro";
import { env } from "cloudflare:workers";
import { authOrigin, isAuthConfigured, provider } from "../../../lib/auth-runtime";
import { verifyMcpOAuthScopes } from "../../../mcp/auth";
import { handlePublishApiRequest } from "../../../mcp/publish-api";
import {
  authorizePublishRequest,
  type PublishAuthEnv,
} from "../../../mcp/publish-auth";
import { isPublishCollection } from "../../../mcp/publish-core";
import { localSeedConfigured } from "../../../writing/auth";
import { collectionApp } from "../../../writing/pages";

export const ALL: APIRoute = async ({ params, request, cache }) => {
  const origin = authOrigin(request);
  if (!origin) return new Response(null, { status: 404 });

  const collection = params.collection;
  if (!isPublishCollection(collection)) {
    return new Response(JSON.stringify({ error: "Unknown collection" }), {
      status: 404,
      headers: { "Content-Type": "application/json" },
    });
  }

  const publishEnv = env as unknown as PublishAuthEnv;
  const authResult = await authorizePublishRequest(request, publishEnv, origin, {
    verifyOAuth: isAuthConfigured()
      ? (req) => verifyMcpOAuthScopes(provider(origin), origin, req)
      : undefined,
  });
  if (!authResult.ok) return authResult.response;

  const scopes = new Set(authResult.principal.scopes);
  if (localSeedConfigured(publishEnv)) {
    scopes.delete("posts:edit");
    scopes.delete("posts:publish");
    scopes.delete("research:edit");
    scopes.delete("research:publish");
  }

  const { service, pages } = collectionApp(origin, collection, cache);
  return handlePublishApiRequest(request, collection, {
    service,
    afterPublish: (result) =>
      pages.afterPublication(cache, result.document, false, result.previous),
    scopes,
    origin,
  });
};

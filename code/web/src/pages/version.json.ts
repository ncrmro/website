import type { APIRoute } from "astro";
import { env } from "cloudflare:workers";
import { SITE_URL } from "../consts";
import { buildVersionPayload } from "../lib/discovery";

export const GET: APIRoute = (context) => {
	context.cache.set(false);
	const payload = buildVersionPayload(env as unknown as Record<string, unknown>, {
		site: SITE_URL,
		releaseId: typeof __BUILD_RELEASE_ID__ === "string" ? __BUILD_RELEASE_ID__ : undefined,
		commitSha: typeof __BUILD_COMMIT_SHA__ === "string" ? __BUILD_COMMIT_SHA__ : undefined,
		deployedAt: typeof __BUILD_DEPLOYED_AT__ === "string" ? __BUILD_DEPLOYED_AT__ : undefined,
	});
	return new Response(`${JSON.stringify(payload, null, 2)}\n`, {
		headers: {
			"Content-Type": "application/json; charset=utf-8",
			"Cache-Control": "no-store",
		},
	});
};

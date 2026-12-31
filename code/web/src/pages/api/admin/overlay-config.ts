import type { APIRoute } from "astro";
import { env } from "cloudflare:workers";
import {
	resolveAdminOverlayConfig,
	type OverlayEnvLike,
} from "../../../lib/resident-overlay";

export const prerender = false;

const PRIVATE_HEADERS = {
	"Cache-Control": "private, no-store",
	Vary: "Cookie",
	"X-Content-Type-Options": "nosniff",
};

export const GET: APIRoute = async ({ locals, url }) => {
	const config = resolveAdminOverlayConfig({
		isAdmin: Boolean(locals.isAdmin),
		pathname: url.searchParams.get("path") || "/lab/",
		env: env as unknown as OverlayEnvLike,
	});
	if (!config) {
		return new Response(null, {
			status: 204,
			headers: PRIVATE_HEADERS,
		});
	}
	return new Response(JSON.stringify(config), {
		status: 200,
		headers: {
			...PRIVATE_HEADERS,
			"Content-Type": "application/json; charset=utf-8",
		},
	});
};

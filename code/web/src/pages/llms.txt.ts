import type { APIRoute } from "astro";
import { renderLlmsTxt } from "../lib/discovery";
import { loadSiteDiscovery } from "../writing/discovery";

export const GET: APIRoute = async (context) => {
	const { registry, complete } = await loadSiteDiscovery(context.url.origin, context.cache);
	const headers: Record<string, string> = {
		"Content-Type": "text/plain; charset=utf-8",
	};
	if (!complete) headers["Cache-Control"] = "no-store";
	return new Response(renderLlmsTxt(registry), { headers });
};

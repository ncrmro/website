import type { APIRoute } from "astro";
import { renderSitemapIndexXml } from "../lib/discovery";
import { loadSiteDiscovery } from "../writing/discovery";

export const prerender = false;

export const GET: APIRoute = async (context) => {
	const { registry, complete } = await loadSiteDiscovery(context.url.origin, context.cache);
	const headers: Record<string, string> = {
		"Content-Type": "application/xml; charset=utf-8",
		"Cache-Control": complete
			? "public, max-age=60, s-maxage=300, stale-while-revalidate=60"
			: "no-store",
		"X-Content-Type-Options": "nosniff",
	};
	return new Response(renderSitemapIndexXml(registry), { headers });
};

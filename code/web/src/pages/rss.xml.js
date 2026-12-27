import rss from '@astrojs/rss';
import { SITE_DESCRIPTION, SITE_TITLE, SITE_URL } from '../consts';
import { buildRssFeedItems } from '../lib/discovery';
import { loadSiteDiscovery } from '../writing/discovery';

export async function GET(context) {
	const { registry, complete } = await loadSiteDiscovery(context.url.origin, context.cache);
	const response = await rss({
		title: SITE_TITLE,
		description: SITE_DESCRIPTION,
		site: context.site ?? SITE_URL,
		items: buildRssFeedItems(registry),
	});
	if (!complete) {
		const headers = new Headers(response.headers);
		headers.set('Cache-Control', 'no-store');
		return new Response(response.body, {
			status: response.status,
			statusText: response.statusText,
			headers,
		});
	}
	return response;
}

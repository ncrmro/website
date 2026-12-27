import { env } from "cloudflare:workers";
import type { RouteCache } from "@quiescent/astro";
import { SITE_URL } from "../consts";
import { projects } from "../data/projects";
import {
	buildDiscoveryRegistry,
	type DiscoveryPostInput,
	type DiscoveryRegistry,
	type DiscoveryResearchInput,
} from "../lib/discovery";
import { loadTripsIndex } from "../lib/trips-r2";
import { publicSlug } from "./policy";
import { writingPosts } from "./public-posts";
import { writingResearchPapers } from "./public-research";

export interface LoadedDiscovery {
	registry: DiscoveryRegistry;
	complete: boolean;
}

export async function loadSiteDiscovery(
	origin: string,
	cache?: RouteCache,
): Promise<LoadedDiscovery> {
	const hasServiceToken = Boolean(env.SERVICE_TOKEN);
	const papers = await writingResearchPapers(origin, cache);
	const researchInputs: DiscoveryResearchInput[] = papers.map((paper) => ({
		slug: paper.slug,
		title: paper.data.title,
		description: paper.data.description,
		abstract: paper.data.abstract,
		rqId: paper.data.rq_id,
		status: paper.data.status,
		publishDate: paper.data.publish_date,
		updatedDate: paper.data.updated_date,
		tags: paper.data.tags,
	}));

	let postInputs: DiscoveryPostInput[] = [];
	let complete = hasServiceToken;
	if (hasServiceToken && cache) {
		try {
			const posts = await writingPosts(origin, cache);
			postInputs = posts.map((post) => ({
				slug: publicSlug(post),
				title: post.data.title,
				description: post.data.description,
				publishDate: post.data.publish_date,
				updatedDate: post.data.updated_date,
				tags: post.data.tags,
			}));
		} catch (error) {
			console.error("Failed to load writing posts for discovery registry:", error);
			complete = false;
		}
	}

	let includeTripsRoute = false;
	let tripsLastmod: string | undefined;
	try {
		const tripsRes = await loadTripsIndex();
		if (tripsRes.status === "ok") {
			includeTripsRoute = true;
			const newest = tripsRes.data.trips
				.map((t) => t.endDate || t.startDate)
				.filter(Boolean)
				.sort()
				.at(-1);
			if (newest) tripsLastmod = newest;
		}
	} catch {
		includeTripsRoute = false;
	}

	const registry = buildDiscoveryRegistry({
		siteUrl: SITE_URL,
		posts: postInputs,
		research: researchInputs,
		projects,
		includePostsRoutes: complete,
		includeTripsRoute,
		tripsLastmod,
		fallbackLastmod: typeof __BUILD_DEPLOYED_AT__ === "string" ? __BUILD_DEPLOYED_AT__ : undefined,
	});

	if (!complete && cache) {
		cache.set(false);
	}

	return { registry, complete };
}

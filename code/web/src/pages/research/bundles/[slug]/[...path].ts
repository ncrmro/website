import type { RouteCache } from '@quiescent/astro';
import type { APIRoute } from 'astro';
import { env } from 'cloudflare:workers';
import { type R2BucketLike, researchBundleInventory, serveResearchBundleAsset } from '../../../../lib/research-bundles';
import { writingResearchPapers } from '../../../../writing/public-research';

export const prerender = false;

async function isPublishedBundleSlug(slug: string, origin: string, cache?: RouteCache): Promise<boolean> {
	if (!researchBundleInventory(slug)) return false;
	const papers = await writingResearchPapers(origin, cache);
	return papers.some((p) => p.data.published && p.data.ro_bundle?.toLowerCase() === slug);
}

export const GET: APIRoute = async ({ params, request, url, cache }) => {
	const bucket = (env as unknown as { WRITING_MEDIA?: R2BucketLike }).WRITING_MEDIA;
	return serveResearchBundleAsset(bucket, params.slug ?? '', params.path ?? 'index.html', request, {
		inventory: researchBundleInventory(params.slug ?? ''),
		allowSlug: (cleanSlug) => isPublishedBundleSlug(cleanSlug, url.origin, cache),
	});
};

export const HEAD: APIRoute = async ({ params, request, url, cache }) => {
	const bucket = (env as unknown as { WRITING_MEDIA?: R2BucketLike }).WRITING_MEDIA;
	return serveResearchBundleAsset(bucket, params.slug ?? '', params.path ?? 'index.html', request, {
		inventory: researchBundleInventory(params.slug ?? ''),
		allowSlug: (cleanSlug) => isPublishedBundleSlug(cleanSlug, url.origin, cache),
	});
};

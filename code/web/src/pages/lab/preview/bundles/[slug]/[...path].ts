import type { APIRoute } from 'astro';
import { env } from 'cloudflare:workers';
import { type R2BucketLike, serveResearchBundleAsset } from '../../../../../lib/research-bundles';
import { hasStaticResearchDraftBundle } from '../../../../../writing/public-research';

export const prerender = false;

export const GET: APIRoute = ({ params, request }) => {
  const bucket = (env as unknown as { WRITING_MEDIA?: R2BucketLike }).WRITING_MEDIA;
  return serveResearchBundleAsset(bucket, params.slug ?? '', params.path ?? 'index.html', request, {
    allowSlug: hasStaticResearchDraftBundle,
  });
};

export const HEAD = GET;

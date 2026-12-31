import type { APIRoute } from "astro";
import { env } from "cloudflare:workers";
import {
	handleLabBundleRequest,
	resolveLabBundleStore,
	type LabBundleEnv,
} from "../../../lib/lab-bundles";
import {
	resolveAdminOverlayConfig,
	type OverlayEnvLike,
} from "../../../lib/resident-overlay";

export const prerender = false;

const handle: APIRoute = async ({ locals, params, request, url }) => {
	const labEnv = env as unknown as LabBundleEnv;
	const resolved = resolveLabBundleStore(labEnv);
	const adminOverlay = resolveAdminOverlayConfig({
		isAdmin: Boolean(locals.isAdmin),
		pathname: url.pathname,
		env: env as unknown as OverlayEnvLike,
	});
	return handleLabBundleRequest({
		request,
		slug: params.slug,
		rawPath: params.path,
		store: resolved?.store ?? null,
		prefix: resolved?.prefix,
		adminOverlay,
	});
};

export const GET = handle;
export const HEAD = handle;

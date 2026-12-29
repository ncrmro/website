import type { APIRoute } from "astro";
import { env } from "cloudflare:workers";
import {
	handleLabBundleRequest,
	resolveLabBundleStore,
	type LabBundleEnv,
} from "../../../lib/lab-bundles";

export const prerender = false;

const handle: APIRoute = async ({ params, request }) => {
	const labEnv = env as unknown as LabBundleEnv;
	const resolved = resolveLabBundleStore(labEnv);
	return handleLabBundleRequest({
		request,
		slug: params.slug,
		rawPath: params.path,
		store: resolved?.store ?? null,
		prefix: resolved?.prefix,
	});
};

export const GET = handle;
export const HEAD = handle;

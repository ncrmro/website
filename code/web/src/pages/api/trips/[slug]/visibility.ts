import type { APIRoute } from 'astro';
import {
	getTripsBucket,
	isTripsAdmin,
	isValidTripSlug,
	loadTripsVisibilityStrict,
	NO_STORE,
	TRIPS_VISIBILITY_KEY,
} from '../../../../lib/trips-r2';

export const prerender = false;

export const GET: APIRoute = async ({ params, request }) => {
	if (!(await isTripsAdmin(request))) {
		return Response.json({ error: 'Unauthorized' }, { status: 401, headers: NO_STORE });
	}
	const { slug } = params;
	if (!isValidTripSlug(slug)) {
		return Response.json({ error: 'Invalid trip slug' }, { status: 400, headers: NO_STORE });
	}
	const res = await loadTripsVisibilityStrict();
	if (res.status !== 'ok') {
		return Response.json({ error: res.reason }, { status: 503, headers: NO_STORE });
	}
	return Response.json(
		{ slug, isPublic: res.data.publicSlugs.includes(slug), publicSlugs: res.data.publicSlugs },
		{ headers: NO_STORE },
	);
};

export const POST: APIRoute = async ({ params, request }) => {
	if (!(await isTripsAdmin(request))) {
		return Response.json({ error: 'Unauthorized' }, { status: 401, headers: NO_STORE });
	}
	const { slug } = params;
	if (!isValidTripSlug(slug)) {
		return Response.json({ error: 'Invalid trip slug' }, { status: 400, headers: NO_STORE });
	}
	if (request.headers.get('Origin') !== new URL(request.url).origin) {
		return Response.json({ error: 'Invalid origin' }, { status: 403, headers: NO_STORE });
	}
	const bucket = getTripsBucket();
	if (!bucket) {
		return Response.json({ error: 'TRIPS_R2 bucket binding unavailable' }, { status: 503, headers: NO_STORE });
	}

	let body: { public?: unknown };
	try {
		body = (await request.json()) as typeof body;
	} catch {
		return Response.json({ error: 'Invalid JSON payload' }, { status: 400, headers: NO_STORE });
	}
	if (typeof body.public !== 'boolean') {
		return Response.json({ error: 'Expected boolean "public" field' }, { status: 400, headers: NO_STORE });
	}

	for (let attempt = 0; attempt < 3; attempt++) {
		const loaded = await loadTripsVisibilityStrict();
		if (loaded.status !== 'ok') {
			return Response.json({ error: loaded.reason }, { status: 503, headers: NO_STORE });
		}
		const slugs = new Set(loaded.data.publicSlugs);
		if (body.public) slugs.add(slug);
		else slugs.delete(slug);

		const updated = { publicSlugs: [...slugs].sort() };
		const putRes = await bucket.put(TRIPS_VISIBILITY_KEY, JSON.stringify(updated), {
			httpMetadata: { contentType: 'application/json; charset=utf-8' },
			onlyIf: loaded.etag ? { etagMatches: loaded.etag } : { etagDoesNotMatch: '*' },
		});
		if (putRes !== null) {
			return Response.json(
				{ slug, isPublic: body.public, publicSlugs: updated.publicSlugs },
				{ headers: NO_STORE },
			);
		}
	}

	return Response.json({ error: 'Concurrent update conflict, please retry' }, { status: 409, headers: NO_STORE });
};

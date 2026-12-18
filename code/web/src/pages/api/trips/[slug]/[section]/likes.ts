import type { APIRoute } from 'astro';
import {
	guardTripSectionAdmin,
	isValidMediaFilename,
	isValidStackId,
	loadSectionLikesStrict,
	NO_STORE,
	tripLikesKey,
} from '../../../../../lib/trips-r2';

export const prerender = false;

export const GET: APIRoute = async ({ params, request }) => {
	const guarded = await guardTripSectionAdmin(params, request);
	if (guarded instanceof Response) return guarded;
	const { slug, section } = guarded;
	const res = await loadSectionLikesStrict(slug, section);
	if (res.status !== 'ok') {
		return Response.json({ error: res.reason }, { status: 503, headers: NO_STORE });
	}
	return Response.json(res.data, { headers: NO_STORE });
};

export const POST: APIRoute = async ({ params, request }) => {
	const guarded = await guardTripSectionAdmin(params, request);
	if (guarded instanceof Response) return guarded;
	const { slug, section, bucket } = guarded;

	if (request.headers.get('Origin') !== new URL(request.url).origin) {
		return Response.json({ error: 'Invalid origin' }, { status: 403, headers: NO_STORE });
	}

	let body: { file?: unknown; liked?: unknown; hidden?: unknown; stackId?: unknown; defaultFile?: unknown };
	try {
		body = (await request.json()) as typeof body;
	} catch {
		return Response.json({ error: 'Invalid JSON payload' }, { status: 400, headers: NO_STORE });
	}

	const hasLiked = typeof body.file === 'string' && typeof body.liked === 'boolean';
	const hasHidden = typeof body.file === 'string' && typeof body.hidden === 'boolean';
	const hasStack = typeof body.stackId === 'string' && typeof body.defaultFile === 'string';

	if (!hasLiked && !hasHidden && !hasStack) {
		return Response.json({ error: 'No valid update fields provided' }, { status: 400, headers: NO_STORE });
	}
	if ((hasLiked || hasHidden) && !isValidMediaFilename(body.file as string)) {
		return Response.json({ error: 'Invalid file' }, { status: 400, headers: NO_STORE });
	}
	if (hasStack && (!isValidStackId(body.stackId as string) || !isValidMediaFilename(body.defaultFile as string))) {
		return Response.json({ error: 'Invalid stackId or defaultFile' }, { status: 400, headers: NO_STORE });
	}

	// Conditional read-modify-write with retry so transient errors never wipe state
	// and concurrent admin toggles don't clobber each other.
	const key = tripLikesKey(slug, section);
	for (let attempt = 0; attempt < 3; attempt++) {
		const loaded = await loadSectionLikesStrict(slug, section);
		if (loaded.status !== 'ok') {
			return Response.json({ error: loaded.reason }, { status: 503, headers: NO_STORE });
		}

		const likedSet = new Set(loaded.data.liked);
		const unlikedSet = new Set(loaded.data.unliked);
		const hiddenSet = new Set(loaded.data.hidden);
		const stackDefaults: Record<string, string> = { ...(loaded.data.stackDefaults ?? {}) };

		if (hasLiked) {
			const f = body.file as string;
			if (body.liked) {
				likedSet.add(f);
				unlikedSet.delete(f);
			} else {
				likedSet.delete(f);
				unlikedSet.add(f);
			}
		}
		if (hasHidden) {
			const f = body.file as string;
			if (body.hidden) hiddenSet.add(f);
			else hiddenSet.delete(f);
		}
		if (hasStack) {
			stackDefaults[body.stackId as string] = body.defaultFile as string;
		}

		const updated = {
			liked: [...likedSet].sort(),
			unliked: [...unlikedSet].sort(),
			hidden: [...hiddenSet].sort(),
			stackDefaults,
		};

		const putResult = await bucket.put(key, JSON.stringify(updated), {
			httpMetadata: { contentType: 'application/json; charset=utf-8' },
			onlyIf: loaded.etag ? { etagMatches: loaded.etag } : { etagDoesNotMatch: '*' },
		});
		if (putResult !== null) {
			return Response.json(updated, { headers: NO_STORE });
		}
	}

	return Response.json({ error: 'Concurrent update conflict, please retry' }, { status: 409, headers: NO_STORE });
};

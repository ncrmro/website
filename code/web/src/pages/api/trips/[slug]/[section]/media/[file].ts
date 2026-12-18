import type { APIRoute } from 'astro';
import {
	getTripsBucket,
	isPhotoFileHidden,
	isTripsAdmin,
	isValidMediaFilename,
	isValidTripSlug,
	loadSectionLikesStrict,
	loadTripsVisibilityStrict,
	NO_STORE,
	tripMediaKey,
} from '../../../../../../lib/trips-r2';

export const prerender = false;

export const GET: APIRoute = async ({ params, request }) => {
	const { slug, section, file } = params;
	if (!isValidTripSlug(slug) || !isValidTripSlug(section) || !isValidMediaFilename(file)) {
		return new Response('Invalid media path', { status: 400, headers: NO_STORE });
	}

	const bucket = getTripsBucket();
	if (!bucket) {
		return new Response('TRIPS_R2 bucket binding unavailable', { status: 503, headers: NO_STORE });
	}

	const isAdmin = await isTripsAdmin(request);
	if (!isAdmin) {
		const [visRes, likesRes] = await Promise.all([
			loadTripsVisibilityStrict(),
			loadSectionLikesStrict(slug, section),
		]);
		if (visRes.status !== 'ok' || likesRes.status !== 'ok') {
			return new Response('Media temporarily unavailable', { status: 503, headers: NO_STORE });
		}
		if (!visRes.data.publicSlugs.includes(slug) || isPhotoFileHidden(file, new Set(likesRes.data.hidden))) {
			return new Response('Media not found', { status: 404, headers: NO_STORE });
		}
	}

	const key = tripMediaKey(slug, section, file);
	const rangeHeader = request.headers.get('range');
	const object = await bucket.get(key, rangeHeader ? { range: request.headers } : undefined);
	if (!object) {
		return new Response('Media not found', { status: 404, headers: NO_STORE });
	}

	const fallbackMime = file.endsWith('.mp4')
		? 'video/mp4'
		: file.endsWith('.webp')
			? 'image/webp'
			: 'image/jpeg';
	const contentType = object.httpMetadata?.contentType ?? fallbackMime;

	const headers = new Headers({
		'Content-Type': contentType,
		'Cache-Control': isAdmin ? NO_STORE['Cache-Control'] : 'public, max-age=300, must-revalidate',
		'Accept-Ranges': 'bytes',
		'X-Content-Type-Options': 'nosniff',
	});

	if (rangeHeader && object.range) {
		const offset =
			'offset' in object.range && object.range.offset !== undefined
				? object.range.offset
				: Math.max(
						0,
						object.size - ('suffix' in object.range && object.range.suffix ? object.range.suffix : 0),
					);
		const length =
			'length' in object.range && object.range.length !== undefined
				? object.range.length
				: object.size - offset;

		if (offset >= object.size || length <= 0) {
			headers.set('Content-Range', `bytes */${object.size}`);
			return new Response(null, { status: 416, headers });
		}

		const end = Math.min(object.size - 1, offset + length - 1);
		headers.set('Content-Range', `bytes ${offset}-${end}/${object.size}`);
		headers.set('Content-Length', String(end - offset + 1));
		return new Response(object.body, { status: 206, headers });
	}

	headers.set('Content-Length', String(object.size));
	return new Response(object.body, { status: 200, headers });
};

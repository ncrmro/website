import type { APIRoute } from 'astro';
import { getTripsBucket, isTripsAdmin, NO_STORE } from '../../../lib/trips-r2';
import {
	ALLOWED_WORKER_UPLOAD_TYPES,
	isValidLabUploadKey,
	MAX_WORKER_UPLOAD_BYTES,
	normalizeMimeType,
} from '../../../lib/lab-presign';

export const prerender = false;

export const PUT: APIRoute = async ({ request }) => {
	if (!(await isTripsAdmin(request))) {
		return Response.json({ error: 'Unauthorized' }, { status: 401, headers: NO_STORE });
	}

	const url = new URL(request.url);
	const origin = request.headers.get('Origin');
	if (origin && origin !== url.origin) {
		return Response.json({ error: 'Invalid origin' }, { status: 403, headers: NO_STORE });
	}

	const bucket = getTripsBucket();
	if (!bucket) {
		return Response.json(
			{ error: 'TRIPS_R2 upload storage is unavailable.' },
			{ status: 503, headers: NO_STORE },
		);
	}

	const key = url.searchParams.get('key') ?? '';
	if (!isValidLabUploadKey(key)) {
		return Response.json({ error: 'Invalid upload key.' }, { status: 400, headers: NO_STORE });
	}

	const contentType = normalizeMimeType(url.searchParams.get('ct') ?? '');
	if (!ALLOWED_WORKER_UPLOAD_TYPES.has(contentType)) {
		return Response.json(
			{ error: 'Unsupported upload content type.' },
			{ status: 415, headers: NO_STORE },
		);
	}

	const requestMime = normalizeMimeType(request.headers.get('content-type') ?? '');
	if (requestMime !== contentType) {
		return Response.json(
			{ error: `Content-Type "${requestMime}" does not match expected type "${contentType}".` },
			{ status: 415, headers: NO_STORE },
		);
	}

	const rawLength = request.headers.get('content-length');
	if (!rawLength) {
		return Response.json(
			{ error: 'Content-Length header is required.' },
			{ status: 411, headers: NO_STORE },
		);
	}
	const declaredSize = Number(rawLength);
	if (!Number.isInteger(declaredSize) || declaredSize <= 0) {
		return Response.json(
			{ error: 'Content-Length must be a positive integer.' },
			{ status: 400, headers: NO_STORE },
		);
	}
	if (declaredSize > MAX_WORKER_UPLOAD_BYTES) {
		return Response.json(
			{ error: `Upload exceeds ${MAX_WORKER_UPLOAD_BYTES / (1024 * 1024)} MiB limit.` },
			{ status: 413, headers: NO_STORE },
		);
	}
	if (!request.body) {
		return Response.json({ error: 'Empty upload body.' }, { status: 400, headers: NO_STORE });
	}

	await bucket.put(key, request.body, {
		httpMetadata: { contentType },
	});

	return Response.json(
		{
			ok: true,
			key,
			size: declaredSize,
			contentType,
		},
		{ status: 201, headers: NO_STORE },
	);
};

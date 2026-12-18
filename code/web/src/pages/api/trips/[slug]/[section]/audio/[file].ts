import type { APIRoute } from 'astro';
import {
	audioRecordingKey,
	guardTripSectionAdmin,
	isValidAudioFilename,
	NO_STORE,
} from '../../../../../../lib/trips-r2';

export const prerender = false;

export const GET: APIRoute = async ({ params, request }) => {
	const guarded = await guardTripSectionAdmin(params, request);
	if (guarded instanceof Response) return guarded;
	const { slug, section, bucket } = guarded;

	const file = params.file;
	if (!isValidAudioFilename(file)) {
		return new Response('Invalid audio path', { status: 400, headers: NO_STORE });
	}

	const key = audioRecordingKey(slug, section, file);
	const rangeHeader = request.headers.get('range');
	const object = await bucket.get(key, rangeHeader ? { range: request.headers } : undefined);
	if (!object) {
		return new Response('Recording not found', { status: 404, headers: NO_STORE });
	}

	const contentType = object.httpMetadata?.contentType ?? 'audio/webm';
	const headers = new Headers({
		'Content-Type': contentType,
		'Cache-Control': 'private, no-store',
		'Accept-Ranges': 'bytes',
		'X-Content-Type-Options': 'nosniff',
	});

	if (rangeHeader && object.range) {
		const offset = 'offset' in object.range && object.range.offset !== undefined
			? object.range.offset
			: Math.max(0, object.size - ('suffix' in object.range && object.range.suffix ? object.range.suffix : 0));
		const length = 'length' in object.range && object.range.length !== undefined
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

import type { APIRoute } from 'astro';
import {
	audioRecordingKey,
	audioRecordingPrefix,
	audioRecordingUrl,
	guardTripSectionAdmin,
	NO_STORE,
	type TripAudioRecording,
} from '../../../../../lib/trips-r2';

export const prerender = false;

const MAX_AUDIO_BYTES = 25 * 1024 * 1024; // 25 MiB
const ALLOWED_AUDIO_TYPES: Record<string, string> = {
	'audio/webm': 'webm',
	'audio/ogg': 'ogg',
	'audio/mp4': 'm4a',
	'audio/wav': 'wav',
};

export const GET: APIRoute = async ({ params, request }) => {
	const guarded = await guardTripSectionAdmin(params, request);
	if (guarded instanceof Response) return guarded;
	const { slug, section, bucket } = guarded;

	const prefix = audioRecordingPrefix(slug, section);
	const listed = await bucket.list({ prefix, delimiter: '/' });
	const recordings: TripAudioRecording[] = listed.objects
		.map((obj) => {
			const file = obj.key.slice(prefix.length);
			return {
				file,
				size: obj.size,
				uploaded: obj.uploaded.toISOString(),
				url: audioRecordingUrl(slug, section, file),
			};
		})
		.filter((item) => item.file.length > 0)
		.sort((a, b) => b.uploaded.localeCompare(a.uploaded));

	return Response.json({ recordings }, { headers: NO_STORE });
};

export const POST: APIRoute = async ({ params, request }) => {
	const guarded = await guardTripSectionAdmin(params, request);
	if (guarded instanceof Response) return guarded;
	const { slug, section, bucket } = guarded;

	if (request.headers.get('Origin') !== new URL(request.url).origin) {
		return Response.json({ error: 'Invalid origin' }, { status: 403, headers: NO_STORE });
	}

	const declaredSize = Number(request.headers.get('content-length') ?? 0);
	if (Number.isFinite(declaredSize) && declaredSize > MAX_AUDIO_BYTES) {
		return Response.json({ error: 'Audio payload exceeds 25 MiB limit' }, { status: 413, headers: NO_STORE });
	}

	const mime = (request.headers.get('content-type') ?? '').split(';')[0].trim().toLowerCase();
	const ext = ALLOWED_AUDIO_TYPES[mime];
	if (!ext) {
		return Response.json({ error: 'Unsupported audio type' }, { status: 415, headers: NO_STORE });
	}

	const bytes = await request.arrayBuffer();
	if (bytes.byteLength === 0) {
		return Response.json({ error: 'Empty audio payload' }, { status: 400, headers: NO_STORE });
	}
	if (bytes.byteLength > MAX_AUDIO_BYTES) {
		return Response.json({ error: 'Audio payload exceeds 25 MiB limit' }, { status: 413, headers: NO_STORE });
	}

	const now = new Date();
	const timestamp = now.toISOString().replace(/[:.]/g, '-');
	const uniqueSuffix = crypto.randomUUID().slice(0, 8);
	const file = `${timestamp}-${uniqueSuffix}.${ext}`;
	const key = audioRecordingKey(slug, section, file);

	await bucket.put(key, bytes, {
		httpMetadata: { contentType: mime },
	});

	return Response.json(
		{
			file,
			size: bytes.byteLength,
			uploaded: now.toISOString(),
			url: audioRecordingUrl(slug, section, file),
		},
		{ status: 201, headers: NO_STORE },
	);
};

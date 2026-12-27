import type { APIRoute } from 'astro';
import { env } from 'cloudflare:workers';
import { getTripsBucket, isTripsAdmin, NO_STORE } from '../../../lib/trips-r2';
import {
	buildLabRecordingKeys,
	buildWorkerUploadUrl,
	MAX_WORKER_UPLOAD_BYTES,
	PRESIGN_EXPIRES_SECONDS,
	signS3PutUrl,
	validatePresignRequest,
	type S3PresignConfig,
} from '../../../lib/lab-presign';

export const prerender = false;

interface LabS3Env {
	LAB_S3_ENDPOINT?: string;
	LAB_S3_BUCKET?: string;
	LAB_S3_REGION?: string;
	LAB_S3_ACCESS_KEY_ID?: string;
	LAB_S3_SECRET_ACCESS_KEY?: string;
}

function readS3PresignConfig(): S3PresignConfig | null {
	const raw = env as unknown as LabS3Env;
	const endpoint = raw.LAB_S3_ENDPOINT?.trim();
	const bucket = raw.LAB_S3_BUCKET?.trim();
	const accessKeyId = raw.LAB_S3_ACCESS_KEY_ID?.trim();
	const secretAccessKey = raw.LAB_S3_SECRET_ACCESS_KEY?.trim();
	const region = raw.LAB_S3_REGION?.trim() || 'auto';

	if (!endpoint || !bucket || !accessKeyId || !secretAccessKey) {
		return null;
	}
	return { endpoint, bucket, region, accessKeyId, secretAccessKey };
}

export const POST: APIRoute = async ({ request }) => {
	if (!(await isTripsAdmin(request))) {
		return Response.json({ error: 'Unauthorized' }, { status: 401, headers: NO_STORE });
	}

	const requestUrl = new URL(request.url);
	const origin = request.headers.get('Origin');
	if (origin && origin !== requestUrl.origin) {
		return Response.json({ error: 'Invalid origin' }, { status: 403, headers: NO_STORE });
	}

	const s3Cfg = readS3PresignConfig();
	const r2Bucket = s3Cfg ? undefined : getTripsBucket();
	if (!s3Cfg && !r2Bucket) {
		return Response.json(
			{
				configured: false,
				error:
					'Presigned upload storage is not configured. You can still paste manual presigned PUT URLs or download locally.',
			},
			{ status: 503, headers: NO_STORE },
		);
	}

	let body: Record<string, unknown>;
	try {
		body = (await request.json()) as Record<string, unknown>;
	} catch {
		return Response.json({ error: 'Invalid JSON body' }, { status: 400, headers: NO_STORE });
	}

	const validated = validatePresignRequest(body);
	if (!validated.ok) {
		return Response.json(
			{ error: validated.error },
			{ status: validated.status, headers: NO_STORE },
		);
	}

	const now = new Date();
	const { sessionId, contentType, ext, sizeBytes } = validated.value;

	if (!s3Cfg && sizeBytes > MAX_WORKER_UPLOAD_BYTES) {
		return Response.json(
			{
				error: `Recording exceeds ${MAX_WORKER_UPLOAD_BYTES / (1024 * 1024)} MiB Worker upload limit (configure LAB_S3_* for up to 500 MiB direct S3v4 uploads).`,
			},
			{ status: 413, headers: NO_STORE },
		);
	}

	const prefix = s3Cfg ? 'lab/movement' : 'private/lab/movement';
	const { videoKey, metadataKey } = buildLabRecordingKeys(sessionId, ext, now, prefix);

	const sign = (key: string, ct: string): Promise<string> | string =>
		s3Cfg
			? signS3PutUrl({
					...s3Cfg,
					key,
					contentType: ct,
					expiresSeconds: PRESIGN_EXPIRES_SECONDS,
					now,
				})
			: buildWorkerUploadUrl(requestUrl.origin, key, ct);

	const [videoUrl, metadataUrl] = await Promise.all([
		sign(videoKey, contentType),
		sign(metadataKey, 'application/json'),
	]);

	return Response.json(
		{
			configured: true,
			mode: s3Cfg ? 's3v4' : 'worker-r2',
			sessionId,
			expiresInSeconds: PRESIGN_EXPIRES_SECONDS,
			uploads: {
				video: { key: videoKey, url: videoUrl, method: 'PUT', contentType },
				metadata: {
					key: metadataKey,
					url: metadataUrl,
					method: 'PUT',
					contentType: 'application/json',
				},
			},
		},
		{ status: 200, headers: NO_STORE },
	);
};

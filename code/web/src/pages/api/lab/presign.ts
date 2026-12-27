import type { APIRoute } from 'astro';
import { env } from 'cloudflare:workers';
import { hasAdminSession } from '../../../writing/auth';
import {
	buildLabRecordingKeys,
	MAX_RECORDING_BYTES,
	MAX_WORKER_UPLOAD_BYTES,
	PRESIGN_EXPIRES_SECONDS,
	signS3PutUrl,
	signWorkerUploadUrl,
	validatePresignRequest,
	type S3PresignConfig,
} from '../../../lib/lab-presign';

export const prerender = false;

const NO_STORE = { 'Cache-Control': 'private, no-store' } as const;

interface LabUploadEnv {
	LAB_S3_ENDPOINT?: string;
	LAB_S3_BUCKET?: string;
	LAB_S3_REGION?: string;
	LAB_S3_ACCESS_KEY_ID?: string;
	LAB_S3_SECRET_ACCESS_KEY?: string;
	TRIPS_R2?: R2Bucket;
	AUTH_SECRET?: string;
}

function readS3PresignConfig(): S3PresignConfig | null {
	const raw = env as unknown as LabUploadEnv;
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

function readWorkerR2Config(): { bucket: R2Bucket; secret: string } | null {
	const raw = env as unknown as LabUploadEnv;
	const bucket = raw.TRIPS_R2;
	const secret = raw.AUTH_SECRET?.trim() || (import.meta.env.DEV ? 'dev-lab-upload-secret' : '');
	if (!bucket || !secret) return null;
	return { bucket, secret };
}

async function isAuthorized(request: Request): Promise<boolean> {
	if (import.meta.env.DEV) return true;
	try {
		return await hasAdminSession(request);
	} catch {
		return false;
	}
}

export const GET: APIRoute = async ({ request }) => {
	if (!(await isAuthorized(request))) {
		return Response.json({ error: 'Unauthorized' }, { status: 401, headers: NO_STORE });
	}
	const s3Cfg = readS3PresignConfig();
	if (s3Cfg) {
		return Response.json(
			{
				configured: true,
				mode: 's3v4',
				bucket: s3Cfg.bucket,
				maxBytes: MAX_RECORDING_BYTES,
				expiresInSeconds: PRESIGN_EXPIRES_SECONDS,
			},
			{ headers: NO_STORE },
		);
	}
	const r2Cfg = readWorkerR2Config();
	return Response.json(
		{
			configured: Boolean(r2Cfg),
			mode: r2Cfg ? 'worker-r2' : null,
			bucket: r2Cfg ? 'ncrmro-trips-private' : null,
			maxBytes: r2Cfg ? MAX_WORKER_UPLOAD_BYTES : null,
			expiresInSeconds: PRESIGN_EXPIRES_SECONDS,
		},
		{ headers: NO_STORE },
	);
};

export const POST: APIRoute = async ({ request }) => {
	if (!(await isAuthorized(request))) {
		return Response.json({ error: 'Unauthorized' }, { status: 401, headers: NO_STORE });
	}

	const requestUrl = new URL(request.url);
	const origin = request.headers.get('Origin');
	if (origin && origin !== requestUrl.origin) {
		return Response.json({ error: 'Invalid origin' }, { status: 403, headers: NO_STORE });
	}

	const s3Cfg = readS3PresignConfig();
	const r2Cfg = s3Cfg ? null : readWorkerR2Config();
	if (!s3Cfg && !r2Cfg) {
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

	if (s3Cfg) {
		const { videoKey, metadataKey } = buildLabRecordingKeys(sessionId, ext, now, 'lab/movement');
		const [videoUrl, metadataUrl] = await Promise.all([
			signS3PutUrl({
				...s3Cfg,
				key: videoKey,
				contentType,
				expiresSeconds: PRESIGN_EXPIRES_SECONDS,
				now,
			}),
			signS3PutUrl({
				...s3Cfg,
				key: metadataKey,
				contentType: 'application/json',
				expiresSeconds: PRESIGN_EXPIRES_SECONDS,
				now,
			}),
		]);

		return Response.json(
			{
				configured: true,
				mode: 's3v4',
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
	}

	// Fallback: same-origin HMAC-signed PUT URLs backed by already-bound TRIPS_R2
	if (sizeBytes > MAX_WORKER_UPLOAD_BYTES) {
		return Response.json(
			{
				error: `Recording exceeds ${MAX_WORKER_UPLOAD_BYTES / (1024 * 1024)} MiB Worker upload limit (configure LAB_S3_* for up to 500 MiB direct S3v4 uploads).`,
			},
			{ status: 413, headers: NO_STORE },
		);
	}

	const { videoKey, metadataKey } = buildLabRecordingKeys(
		sessionId,
		ext,
		now,
		'private/lab/movement',
	);
	const [videoUrl, metadataUrl] = await Promise.all([
		signWorkerUploadUrl({
			origin: requestUrl.origin,
			secret: r2Cfg!.secret,
			key: videoKey,
			contentType,
			expiresSeconds: PRESIGN_EXPIRES_SECONDS,
			now,
		}),
		signWorkerUploadUrl({
			origin: requestUrl.origin,
			secret: r2Cfg!.secret,
			key: metadataKey,
			contentType: 'application/json',
			expiresSeconds: PRESIGN_EXPIRES_SECONDS,
			now,
		}),
	]);

	return Response.json(
		{
			configured: true,
			mode: 'worker-r2',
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

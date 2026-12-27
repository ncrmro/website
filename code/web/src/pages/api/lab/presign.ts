import type { APIRoute } from 'astro';
import { env } from 'cloudflare:workers';
import { hasAdminSession } from '../../../writing/auth';
import {
	buildLabRecordingKeys,
	PRESIGN_EXPIRES_SECONDS,
	signS3PutUrl,
	validatePresignRequest,
	type S3PresignConfig,
} from '../../../lib/lab-presign';

export const prerender = false;

const NO_STORE = { 'Cache-Control': 'private, no-store' } as const;

interface LabS3Env {
	LAB_S3_ENDPOINT?: string;
	LAB_S3_BUCKET?: string;
	LAB_S3_REGION?: string;
	LAB_S3_ACCESS_KEY_ID?: string;
	LAB_S3_SECRET_ACCESS_KEY?: string;
}

function readPresignConfig(): S3PresignConfig | null {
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
	const cfg = readPresignConfig();
	return Response.json(
		{
			configured: Boolean(cfg),
			bucket: cfg?.bucket ?? null,
			expiresInSeconds: PRESIGN_EXPIRES_SECONDS,
		},
		{ headers: NO_STORE },
	);
};

export const POST: APIRoute = async ({ request }) => {
	if (!(await isAuthorized(request))) {
		return Response.json({ error: 'Unauthorized' }, { status: 401, headers: NO_STORE });
	}

	const origin = request.headers.get('Origin');
	if (origin && origin !== new URL(request.url).origin) {
		return Response.json({ error: 'Invalid origin' }, { status: 403, headers: NO_STORE });
	}

	const cfg = readPresignConfig();
	if (!cfg) {
		return Response.json(
			{
				configured: false,
				error:
					'Presigned upload storage is not configured (set LAB_S3_ENDPOINT, LAB_S3_BUCKET, LAB_S3_ACCESS_KEY_ID, LAB_S3_SECRET_ACCESS_KEY). You can still paste manual presigned PUT URLs or download locally.',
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
	const { sessionId, contentType, ext } = validated.value;
	const { videoKey, metadataKey } = buildLabRecordingKeys(sessionId, ext, now);

	const [videoUrl, metadataUrl] = await Promise.all([
		signS3PutUrl({
			...cfg,
			key: videoKey,
			contentType,
			expiresSeconds: PRESIGN_EXPIRES_SECONDS,
			now,
		}),
		signS3PutUrl({
			...cfg,
			key: metadataKey,
			contentType: 'application/json',
			expiresSeconds: PRESIGN_EXPIRES_SECONDS,
			now,
		}),
	]);

	return Response.json(
		{
			configured: true,
			sessionId,
			expiresInSeconds: PRESIGN_EXPIRES_SECONDS,
			uploads: {
				video: {
					key: videoKey,
					url: videoUrl,
					method: 'PUT',
					contentType,
				},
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

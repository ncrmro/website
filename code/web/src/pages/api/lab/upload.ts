import type { APIRoute } from 'astro';
import { env } from 'cloudflare:workers';
import { hasAdminSession } from '../../../writing/auth';
import {
	MAX_WORKER_UPLOAD_BYTES,
	normalizeMimeType,
	verifyWorkerUploadParams,
} from '../../../lib/lab-presign';

export const prerender = false;

const NO_STORE = { 'Cache-Control': 'private, no-store' } as const;

interface LabUploadEnv {
	TRIPS_R2?: R2Bucket;
	AUTH_SECRET?: string;
}

async function isAuthorized(request: Request): Promise<boolean> {
	if (import.meta.env.DEV) return true;
	try {
		return await hasAdminSession(request);
	} catch {
		return false;
	}
}

export const PUT: APIRoute = async ({ request }) => {
	if (!(await isAuthorized(request))) {
		return Response.json({ error: 'Unauthorized' }, { status: 401, headers: NO_STORE });
	}

	const url = new URL(request.url);
	const origin = request.headers.get('Origin');
	if (origin && origin !== url.origin) {
		return Response.json({ error: 'Invalid origin' }, { status: 403, headers: NO_STORE });
	}

	const raw = env as unknown as LabUploadEnv;
	const bucket = raw.TRIPS_R2;
	const secret = raw.AUTH_SECRET?.trim() || (import.meta.env.DEV ? 'dev-lab-upload-secret' : '');
	if (!bucket || !secret) {
		return Response.json(
			{ error: 'TRIPS_R2 upload storage is unavailable.' },
			{ status: 503, headers: NO_STORE },
		);
	}

	const verified = await verifyWorkerUploadParams({ url, secret });
	if (!verified.ok) {
		return Response.json(
			{ error: verified.error },
			{ status: verified.status, headers: NO_STORE },
		);
	}

	const requestMime = normalizeMimeType(request.headers.get('content-type') ?? '');
	if (requestMime !== verified.contentType) {
		return Response.json(
			{ error: `Content-Type "${requestMime}" does not match signed type "${verified.contentType}".` },
			{ status: 415, headers: NO_STORE },
		);
	}

	const declaredSize = Number(request.headers.get('content-length') ?? 0);
	if (Number.isFinite(declaredSize) && declaredSize > MAX_WORKER_UPLOAD_BYTES) {
		return Response.json(
			{ error: `Upload exceeds ${MAX_WORKER_UPLOAD_BYTES / (1024 * 1024)} MiB limit.` },
			{ status: 413, headers: NO_STORE },
		);
	}

	const bytes = await request.arrayBuffer();
	if (bytes.byteLength === 0) {
		return Response.json({ error: 'Empty upload body.' }, { status: 400, headers: NO_STORE });
	}
	if (bytes.byteLength > MAX_WORKER_UPLOAD_BYTES) {
		return Response.json(
			{ error: `Upload exceeds ${MAX_WORKER_UPLOAD_BYTES / (1024 * 1024)} MiB limit.` },
			{ status: 413, headers: NO_STORE },
		);
	}

	await bucket.put(verified.key, bytes, {
		httpMetadata: { contentType: verified.contentType },
	});

	return Response.json(
		{
			ok: true,
			key: verified.key,
			size: bytes.byteLength,
			contentType: verified.contentType,
		},
		{ status: 201, headers: NO_STORE },
	);
};

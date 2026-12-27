export const MAX_RECORDING_BYTES = 500 * 1024 * 1024; // 500 MiB (direct S3v4 presigned PUT)
export const MAX_WORKER_UPLOAD_BYTES = 95 * 1024 * 1024; // 95 MiB (Cloudflare Worker R2 fallback)
export const PRESIGN_EXPIRES_SECONDS = 900; // 15 minutes

export const ALLOWED_VIDEO_TYPES: Record<string, string> = {
	'video/webm': 'webm',
	'video/mp4': 'mp4',
	'video/quicktime': 'mov',
	'audio/webm': 'webm',
	'audio/mp4': 'm4a',
};

const SESSION_ID_RE = /^[a-z0-9][a-z0-9-]{2,63}$/;

export interface PresignRequestInput {
	contentType?: unknown;
	sizeBytes?: unknown;
	sessionId?: unknown;
}

export interface ValidatedPresignRequest {
	contentType: string;
	ext: string;
	sizeBytes: number;
	sessionId: string;
}

export function normalizeMimeType(raw: unknown): string {
	if (typeof raw !== 'string') return '';
	return raw.split(';')[0].trim().toLowerCase();
}

export function isValidSessionId(raw: unknown): raw is string {
	return typeof raw === 'string' && SESSION_ID_RE.test(raw);
}

export function validatePresignRequest(
	input: PresignRequestInput,
): { ok: true; value: ValidatedPresignRequest } | { ok: false; error: string; status: number } {
	const contentType = normalizeMimeType(input.contentType);
	const ext = ALLOWED_VIDEO_TYPES[contentType];
	if (!ext) {
		return {
			ok: false,
			error: `Unsupported media content type "${contentType || 'empty'}".`,
			status: 415,
		};
	}

	const sizeBytes = Number(input.sizeBytes ?? 0);
	if (!Number.isFinite(sizeBytes) || sizeBytes <= 0) {
		return { ok: false, error: 'Recording sizeBytes must be a positive number.', status: 400 };
	}
	if (sizeBytes > MAX_RECORDING_BYTES) {
		return {
			ok: false,
			error: `Recording exceeds ${MAX_RECORDING_BYTES / (1024 * 1024)} MiB limit.`,
			status: 413,
		};
	}

	let sessionId: string;
	if (input.sessionId === undefined || input.sessionId === null || input.sessionId === '') {
		sessionId = `mov-${crypto.randomUUID().slice(0, 12)}`;
	} else if (isValidSessionId(input.sessionId)) {
		sessionId = input.sessionId;
	} else {
		return {
			ok: false,
			error: 'sessionId must be 3-64 lowercase alphanumeric/hyphen characters.',
			status: 400,
		};
	}

	return {
		ok: true,
		value: { contentType, ext, sizeBytes, sessionId },
	};
}

export function buildLabRecordingKeys(
	sessionId: string,
	ext: string,
	now: Date = new Date(),
	prefix: string = 'lab/movement',
): { videoKey: string; metadataKey: string } {
	const datePrefix = now.toISOString().slice(0, 10);
	const cleanPrefix = prefix.replace(/^\/+|\/+$/g, '');
	const base = `${cleanPrefix}/${datePrefix}/${sessionId}`;
	return {
		videoKey: `${base}/video.${ext}`,
		metadataKey: `${base}/session.json`,
	};
}

const PRIVATE_LAB_KEY_RE =
	/^private\/lab\/movement\/\d{4}-\d{2}-\d{2}\/[a-z0-9][a-z0-9-]{2,63}\/(video\.(webm|mp4|mov|m4a)|session\.json)$/;

export function isValidLabUploadKey(key: unknown): key is string {
	return typeof key === 'string' && PRIVATE_LAB_KEY_RE.test(key);
}

const ALLOWED_WORKER_UPLOAD_TYPES = new Set([
	...Object.keys(ALLOWED_VIDEO_TYPES),
	'application/json',
]);

function constantTimeEqualHex(a: string, b: string): boolean {
	if (a.length !== b.length) return false;
	let diff = 0;
	for (let i = 0; i < a.length; i++) {
		diff |= a.charCodeAt(i) ^ b.charCodeAt(i);
	}
	return diff === 0;
}

export async function signWorkerUploadUrl(params: {
	origin: string;
	secret: string;
	key: string;
	contentType: string;
	expiresSeconds?: number;
	now?: Date;
}): Promise<string> {
	const {
		origin,
		secret,
		key,
		contentType,
		expiresSeconds = PRESIGN_EXPIRES_SECONDS,
		now = new Date(),
	} = params;
	if (!isValidLabUploadKey(key)) {
		throw new Error(`Invalid lab upload key "${key}"`);
	}
	const normType = normalizeMimeType(contentType);
	if (!ALLOWED_WORKER_UPLOAD_TYPES.has(normType)) {
		throw new Error(`Unsupported upload content type "${normType}"`);
	}
	const exp = Math.floor(now.getTime() / 1000) + expiresSeconds;
	const sig = toHex(
		await hmacSha256(
			new TextEncoder().encode(secret),
			`lab-upload-v1\n${key}\n${normType}\n${exp}`,
		),
	);
	const url = new URL('/api/lab/upload', origin);
	url.searchParams.set('key', key);
	url.searchParams.set('ct', normType);
	url.searchParams.set('exp', String(exp));
	url.searchParams.set('sig', sig);
	return url.toString();
}

export async function verifyWorkerUploadParams(params: {
	url: URL;
	secret: string;
	now?: Date;
}): Promise<
	| { ok: true; key: string; contentType: string; exp: number }
	| { ok: false; error: string; status: number }
> {
	const { url, secret, now = new Date() } = params;
	const key = url.searchParams.get('key') ?? '';
	const contentType = normalizeMimeType(url.searchParams.get('ct') ?? '');
	const expRaw = url.searchParams.get('exp') ?? '';
	const sig = (url.searchParams.get('sig') ?? '').toLowerCase();

	if (!isValidLabUploadKey(key)) {
		return { ok: false, error: 'Invalid upload key.', status: 400 };
	}
	if (!ALLOWED_WORKER_UPLOAD_TYPES.has(contentType)) {
		return { ok: false, error: 'Unsupported signed content type.', status: 415 };
	}
	const exp = Number(expRaw);
	if (!Number.isInteger(exp) || exp <= 0) {
		return { ok: false, error: 'Invalid expiration timestamp.', status: 400 };
	}
	const nowSec = Math.floor(now.getTime() / 1000);
	if (nowSec > exp) {
		return { ok: false, error: 'Signed upload URL has expired.', status: 403 };
	}
	if (!/^[0-9a-f]{64}$/.test(sig)) {
		return { ok: false, error: 'Invalid signature format.', status: 403 };
	}
	const expected = toHex(
		await hmacSha256(
			new TextEncoder().encode(secret),
			`lab-upload-v1\n${key}\n${contentType}\n${exp}`,
		),
	);
	if (!constantTimeEqualHex(sig, expected)) {
		return { ok: false, error: 'Invalid upload signature.', status: 403 };
	}
	return { ok: true, key, contentType, exp };
}

export interface S3PresignConfig {
	endpoint: string;
	bucket: string;
	region: string;
	accessKeyId: string;
	secretAccessKey: string;
}

export interface SignS3PutParams extends S3PresignConfig {
	key: string;
	contentType: string;
	expiresSeconds?: number;
	now?: Date;
}

function encodeRfc3986(value: string): string {
	return encodeURIComponent(value).replace(
		/[!'()*]/g,
		(ch) => `%${ch.charCodeAt(0).toString(16).toUpperCase()}`,
	);
}

function encodeObjectKey(key: string): string {
	return key
		.split('/')
		.filter((part) => part.length > 0)
		.map(encodeRfc3986)
		.join('/');
}

function formatAmzDate(date: Date): { amzDate: string; dateStamp: string } {
	const iso = date.toISOString().replace(/[:-]|\.\d{3}/g, '');
	return {
		amzDate: iso,
		dateStamp: iso.slice(0, 8),
	};
}

function toHex(bytes: ArrayBuffer): string {
	return Array.from(new Uint8Array(bytes))
		.map((b) => b.toString(16).padStart(2, '0'))
		.join('');
}

async function sha256Hex(text: string): Promise<string> {
	const data = new TextEncoder().encode(text);
	const digest = await crypto.subtle.digest('SHA-256', data);
	return toHex(digest);
}

async function hmacSha256(key: ArrayBuffer | Uint8Array<ArrayBuffer>, message: string): Promise<ArrayBuffer> {
	const keyBytes: BufferSource = key instanceof Uint8Array ? key : new Uint8Array(key);
	const cryptoKey = await crypto.subtle.importKey(
		'raw',
		keyBytes,
		{ name: 'HMAC', hash: 'SHA-256' },
		false,
		['sign'],
	);
	return crypto.subtle.sign('HMAC', cryptoKey, new TextEncoder().encode(message));
}

async function deriveSigningKey(
	secretAccessKey: string,
	dateStamp: string,
	region: string,
	service: string,
): Promise<ArrayBuffer> {
	const kDate = await hmacSha256(new TextEncoder().encode(`AWS4${secretAccessKey}`), dateStamp);
	const kRegion = await hmacSha256(kDate, region);
	const kService = await hmacSha256(kRegion, service);
	return hmacSha256(kService, 'aws4_request');
}

/**
 * Generates an AWS Signature Version 4 presigned PUT URL using Web Crypto.
 * Compatible with Cloudflare R2, self-hosted RustFS, MinIO, and AWS S3.
 */
export async function signS3PutUrl(params: SignS3PutParams): Promise<string> {
	const {
		endpoint,
		bucket,
		region,
		accessKeyId,
		secretAccessKey,
		key,
		contentType,
		expiresSeconds = PRESIGN_EXPIRES_SECONDS,
		now = new Date(),
	} = params;

	const parsed = new URL(endpoint);
	const basePath = parsed.pathname.replace(/\/+$/, '');
	const canonicalUri = `${basePath}/${encodeRfc3986(bucket)}/${encodeObjectKey(key)}`;
	const host = parsed.host;
	const { amzDate, dateStamp } = formatAmzDate(now);
	const credentialScope = `${dateStamp}/${region}/s3/aws4_request`;
	const signedHeaders = 'content-type;host';

	const queryEntries: Array<[string, string]> = [
		['X-Amz-Algorithm', 'AWS4-HMAC-SHA256'],
		['X-Amz-Credential', `${accessKeyId}/${credentialScope}`],
		['X-Amz-Date', amzDate],
		['X-Amz-Expires', String(expiresSeconds)],
		['X-Amz-SignedHeaders', signedHeaders],
	];

	const canonicalQuery = queryEntries
		.map(([k, v]) => `${encodeRfc3986(k)}=${encodeRfc3986(v)}`)
		.sort()
		.join('&');

	const canonicalHeaders = `content-type:${contentType.trim()}\nhost:${host}\n`;
	const canonicalRequest = [
		'PUT',
		canonicalUri,
		canonicalQuery,
		canonicalHeaders,
		signedHeaders,
		'UNSIGNED-PAYLOAD',
	].join('\n');

	const stringToSign = [
		'AWS4-HMAC-SHA256',
		amzDate,
		credentialScope,
		await sha256Hex(canonicalRequest),
	].join('\n');

	const signingKey = await deriveSigningKey(secretAccessKey, dateStamp, region, 's3');
	const signature = toHex(await hmacSha256(signingKey, stringToSign));

	return `${parsed.origin}${canonicalUri}?${canonicalQuery}&X-Amz-Signature=${signature}`;
}

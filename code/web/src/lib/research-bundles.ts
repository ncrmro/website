import releasePins from '../../research-release-pins.json' with { type: 'json' };

export interface R2Range {
	offset?: number;
	length?: number;
	suffix?: number;
}

export interface R2ObjectLike {
	body: ReadableStream | string | Uint8Array | null;
	size: number;
	httpEtag?: string;
	httpMetadata?: { contentType?: string };
}

export interface R2BucketLike {
	get(key: string, options?: { range?: R2Range }): Promise<R2ObjectLike | null>;
	head(key: string): Promise<Pick<R2ObjectLike, 'size' | 'httpEtag' | 'httpMetadata'> | null>;
}

const SAFE_SLUG_RE = /^[a-z0-9][a-z0-9._-]{0,79}$/i;
const SAFE_REL_PATH_RE = /^[a-zA-Z0-9][a-zA-Z0-9/_.-]{0,240}$/;
const CAS_SUFFIX_RE = /-[a-f0-9]{8}(?:\.[a-z0-9.]+)?$/i;

const MIME_BY_EXT: Record<string, string> = {
	'.html': 'text/html; charset=utf-8',
	'.htm': 'text/html; charset=utf-8',
	'.js': 'application/javascript; charset=utf-8',
	'.json': 'application/json; charset=utf-8',
	'.jsonl': 'application/x-ndjson; charset=utf-8',
	'.mp4': 'video/mp4',
	'.webm': 'video/webm',
	'.mov': 'video/quicktime',
	'.png': 'image/png',
	'.jpg': 'image/jpeg',
	'.jpeg': 'image/jpeg',
	'.webp': 'image/webp',
	'.svg': 'image/svg+xml',
	'.pdf': 'application/pdf',
	'.stl': 'model/stl',
	'.step': 'model/step',
	'.glb': 'model/gltf-binary',
	'.parquet': 'application/vnd.apache.parquet',
	'.md': 'text/markdown; charset=utf-8',
	'.yaml': 'application/yaml; charset=utf-8',
	'.yml': 'application/yaml; charset=utf-8',
	'.csv': 'text/csv; charset=utf-8',
	'.txt': 'text/plain; charset=utf-8',
};

const BUNDLE_VIEWER_CSP = [
	"default-src 'self'",
	"script-src 'self' https://cdn.jsdelivr.net",
	"style-src 'self' 'unsafe-inline'",
	"img-src 'self' data: blob:",
	"media-src 'self' blob:",
	"connect-src 'self'",
	"frame-src 'self'",
	"frame-ancestors 'self'",
].join('; ');

export function isValidBundleSlug(slug: string): boolean {
	return SAFE_SLUG_RE.test(slug);
}

export function isValidBundleRelPath(relPath: string): boolean {
	if (!SAFE_REL_PATH_RE.test(relPath)) return false;
	return !relPath.includes('..') && !relPath.includes('//');
}

export function researchBundleInventory(slug: string): string | undefined {
	const cleanSlug = slug.trim().toLowerCase();
	const pins: Record<string, string> = releasePins;
	return Object.hasOwn(pins, cleanSlug) ? pins[cleanSlug] : undefined;
}

export function researchBundleKey(slug: string, relPath: string, inventory?: string): string | null {
	const cleanSlug = slug.trim().toLowerCase();
	const cleanRel = (relPath.trim() || 'index.html').replace(/^\/+/, '');
	if (!(isValidBundleSlug(cleanSlug) && isValidBundleRelPath(cleanRel))) return null;
	if (inventory !== undefined) {
		if (!/^[a-f0-9]{64}$/.test(inventory)) return null;
		return `research-releases/${cleanSlug}/${inventory}/${cleanRel}`;
	}
	return `research-bundles/${cleanSlug}/${cleanRel}`;
}

export function researchBundleMime(relPath: string, fallback?: string): string {
	const lower = relPath.toLowerCase();
	if (lower.endsWith('.vl.json') || lower.endsWith('.vega.json')) {
		return 'application/json; charset=utf-8';
	}
	if (lower === 'sha256sums' || lower.endsWith('/sha256sums')) {
		return 'text/plain; charset=utf-8';
	}
	const dot = lower.lastIndexOf('.');
	const ext = dot >= 0 ? lower.slice(dot) : '';
	return MIME_BY_EXT[ext] ?? fallback ?? 'application/octet-stream';
}

export function parseByteRangeHeader(
	rangeHeader: string | null,
	totalSize: number
): { start: number; end: number; length: number } | 'unsatisfiable' | null {
	if (!rangeHeader) return null;
	const match = /^bytes=(\d*)-(\d*)$/i.exec(rangeHeader.trim());
	if (!match) return 'unsatisfiable';
	const [, startRaw, endRaw] = match;
	if (!startRaw && !endRaw) return 'unsatisfiable';
	if (totalSize <= 0) return 'unsatisfiable';

	if (!startRaw) {
		const suffix = Number.parseInt(endRaw, 10);
		if (!Number.isFinite(suffix) || suffix <= 0) return 'unsatisfiable';
		const start = Math.max(0, totalSize - suffix);
		return { start, end: totalSize - 1, length: totalSize - start };
	}

	const start = Number.parseInt(startRaw, 10);
	const end = endRaw ? Math.min(totalSize - 1, Number.parseInt(endRaw, 10)) : totalSize - 1;
	if (!Number.isFinite(start) || !Number.isFinite(end) || start < 0 || start > end || start >= totalSize) {
		return 'unsatisfiable';
	}
	return { start, end, length: end - start + 1 };
}

function buildBaseHeaders(relPath: string, contentType: string, etag?: string): Headers {
	const headers = new Headers();
	headers.set('Content-Type', contentType);
	headers.set('Accept-Ranges', 'bytes');
	headers.set('X-Content-Type-Options', 'nosniff');
	headers.set(
		'Cache-Control',
		CAS_SUFFIX_RE.test(relPath) ? 'public, max-age=31536000, immutable' : 'public, max-age=300'
	);
	if (etag) headers.set('ETag', etag);

	const lower = relPath.toLowerCase();
	if (lower === 'index.html') {
		headers.set('Content-Security-Policy', BUNDLE_VIEWER_CSP);
	} else if (contentType.startsWith('text/html') || lower.endsWith('.svg')) {
		headers.set('Content-Security-Policy', "default-src 'none'; img-src 'self' data:; style-src 'unsafe-inline'; sandbox");
	}
	return headers;
}

export async function serveResearchBundleAsset(
	bucket: R2BucketLike | undefined,
	slug: string,
	relPath: string,
	request: Request,
	opts?: { allowSlug?: (cleanSlug: string) => Promise<boolean> | boolean; inventory?: string }
): Promise<Response> {
	if (!bucket) {
		return new Response('Research bundle storage unavailable', { status: 503 });
	}
	const cleanSlug = slug.trim().toLowerCase();
	const key = researchBundleKey(cleanSlug, relPath, opts?.inventory);
	if (!key) {
		return new Response('Invalid research bundle path', { status: 400 });
	}

	if (opts?.allowSlug) {
		const allowed = await opts.allowSlug(cleanSlug);
		if (!allowed) {
			return new Response('Not found', {
				status: 404,
				headers: { 'Cache-Control': 'private, no-store', 'X-Robots-Tag': 'noindex, nofollow' },
			});
		}
	}

	const cleanRel = (relPath.trim() || 'index.html').replace(/^\/+/, '');
	const meta = await bucket.head(key);
	if (!meta) {
		return new Response('Not found', { status: 404 });
	}

	const contentType = researchBundleMime(cleanRel, meta.httpMetadata?.contentType);
	const headers = buildBaseHeaders(cleanRel, contentType, meta.httpEtag);

	if (request.method === 'HEAD') {
		headers.set('Content-Length', String(meta.size));
		return new Response(null, { status: 200, headers });
	}

	const ifNoneMatch = request.headers.get('if-none-match');
	if (ifNoneMatch && meta.httpEtag && ifNoneMatch.trim() === meta.httpEtag) {
		return new Response(null, { status: 304, headers });
	}

	const rangeHeader = request.headers.get('range');
	const ifRange = request.headers.get('if-range');
	const rangeAllowed = !ifRange || (meta.httpEtag ? ifRange.trim() === meta.httpEtag : false);
	if (rangeHeader && rangeAllowed) {
		const parsed = parseByteRangeHeader(rangeHeader, meta.size);
		if (parsed === 'unsatisfiable') {
			headers.set('Content-Range', `bytes */${meta.size}`);
			return new Response(null, { status: 416, headers });
		}
		if (parsed) {
			const partial = await bucket.get(key, {
				range: { offset: parsed.start, length: parsed.length },
			});
			if (!partial) return new Response('Not found', { status: 404 });
			headers.set('Content-Range', `bytes ${parsed.start}-${parsed.end}/${meta.size}`);
			headers.set('Content-Length', String(parsed.length));
			return new Response(partial.body as BodyInit, { status: 206, headers });
		}
	}

	const obj = await bucket.get(key);
	if (!obj) return new Response('Not found', { status: 404 });
	headers.set('Content-Length', String(obj.size));
	return new Response(obj.body as BodyInit, { status: 200, headers });
}

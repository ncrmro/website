import { SPACECRAFT_EDITION_SLUG } from "./spacecraft-edition.ts";

const LAB_SLUG_RE = /^[a-z0-9](?:[a-z0-9-]{0,62}[a-z0-9])?$/;

export const RESERVED_LAB_SLUGS = new Set(["aiaa", "preview", SPACECRAFT_EDITION_SLUG]);

const DEFAULT_LAB_PREFIX = "lab";
const DEFAULT_S3_REGION = "auto";
const DEFAULT_MAX_DISCOVERED_APPS = 50;

export const LAB_MIME_TYPES: Record<string, string> = {
	".html": "text/html; charset=utf-8",
	".htm": "text/html; charset=utf-8",
	".js": "application/javascript; charset=utf-8",
	".mjs": "application/javascript; charset=utf-8",
	".cjs": "application/javascript; charset=utf-8",
	".css": "text/css; charset=utf-8",
	".json": "application/json; charset=utf-8",
	".webmanifest": "application/manifest+json; charset=utf-8",
	".wasm": "application/wasm",
	".svg": "image/svg+xml",
	".png": "image/png",
	".jpg": "image/jpeg",
	".jpeg": "image/jpeg",
	".webp": "image/webp",
	".avif": "image/avif",
	".gif": "image/gif",
	".ico": "image/x-icon",
	".woff2": "font/woff2",
	".woff": "font/woff",
	".ttf": "font/ttf",
	".otf": "font/otf",
	".txt": "text/plain; charset=utf-8",
	".xml": "application/xml; charset=utf-8",
	".map": "application/json; charset=utf-8",
	".stl": "model/stl",
	".glb": "model/gltf-binary",
	".gltf": "model/gltf+json",
	".hdr": "image/vnd.radiance",
	".exr": "image/x-exr",
	".mp4": "video/mp4",
	".webm": "video/webm",
	".mp3": "audio/mpeg",
	".ogg": "audio/ogg",
	".pdf": "application/pdf",
};

import {
	injectAdminOverlayHtml,
	type AdminOverlayConfig,
} from "./resident-overlay.ts";

export interface LabBundleObject {
	body: ReadableStream | ArrayBuffer | Uint8Array | string | null;
	contentType?: string;
	etag?: string;
	lastModified?: Date;
	size?: number;
}

export interface LabDiscoveredApp {
	slug: string;
	title?: string;
	description?: string;
	lastmod: string;
	public?: boolean;
}

export interface LabBundleStore {
	readonly kind: "r2" | "s3";
	get(key: string, method?: "GET" | "HEAD"): Promise<LabBundleObject | null>;
	listApps?(prefix: string): Promise<LabDiscoveredApp[]>;
}

export interface LabS3StoreConfig {
	endpoint: string;
	bucket: string;
	region?: string;
	accessKeyId?: string;
	secretAccessKey?: string;
}

export interface LabBundleEnv {
	LAB_BUNDLES?: R2Bucket;
	LAB_BUNDLES_PREFIX?: string;
	LAB_BUNDLES_S3_ENDPOINT?: string;
	LAB_BUNDLES_S3_BUCKET?: string;
	LAB_BUNDLES_S3_REGION?: string;
	LAB_BUNDLES_S3_ACCESS_KEY_ID?: string;
	LAB_BUNDLES_S3_SECRET_ACCESS_KEY?: string;
	LAB_PUBLIC_SLUGS?: string;
}

export function isValidLabSlug(raw: unknown): raw is string {
	return typeof raw === "string" && LAB_SLUG_RE.test(raw) && !RESERVED_LAB_SLUGS.has(raw);
}

export function normalizeLabPrefix(raw?: string): string {
	if (raw === undefined || raw === null) return DEFAULT_LAB_PREFIX;
	return raw.trim().replace(/^\/+|\/+$/g, "");
}

export function sanitizeLabRelativePath(raw: string): string | null {
	if (!raw) return "";
	let decoded: string;
	try {
		decoded = decodeURIComponent(raw);
	} catch {
		return null;
	}
	if (decoded.includes("\0") || decoded.includes("\\")) return null;
	const hasTrailingSlash = decoded.endsWith("/");
	const stripped = decoded.replace(/^\/+|\/+$/g, "");
	if (!stripped) return "";
	const segments = stripped.split("/");
	for (const seg of segments) {
		if (!seg || seg === "." || seg === "..") return null;
	}
	return hasTrailingSlash ? `${segments.join("/")}/` : segments.join("/");
}

function joinObjectKey(...parts: string[]): string {
	return parts
		.map((part) => part.replace(/^\/+|\/+$/g, ""))
		.filter((part) => part.length > 0)
		.join("/");
}

function hasFileExtension(pathSegment: string): boolean {
	const last = pathSegment.split("/").pop() ?? "";
	return /\.[a-z0-9]{1,16}$/i.test(last);
}

export function resolveLabCandidateKeys(prefix: string, slug: string, relPath: string): string[] {
	const base = joinObjectKey(prefix, slug);
	if (!relPath) {
		return [joinObjectKey(base, "index.html")];
	}
	if (relPath.endsWith("/")) {
		const trimmed = relPath.replace(/\/+$/, "");
		return [joinObjectKey(base, trimmed, "index.html"), joinObjectKey(base, `${trimmed}.html`)];
	}
	if (hasFileExtension(relPath)) {
		return [joinObjectKey(base, relPath)];
	}
	return [
		joinObjectKey(base, relPath, "index.html"),
		joinObjectKey(base, `${relPath}.html`),
		joinObjectKey(base, relPath),
	];
}

export function resolveLabMimeType(key: string, upstreamContentType?: string): string {
	const filename = key.split("/").pop() ?? "";
	const dot = filename.lastIndexOf(".");
	if (dot >= 0) {
		const ext = filename.slice(dot).toLowerCase();
		const mapped = LAB_MIME_TYPES[ext];
		if (mapped) return mapped;
	}
	const cleanUpstream = upstreamContentType?.trim();
	if (cleanUpstream) return cleanUpstream;
	return "application/octet-stream";
}

export function isServiceWorkerKey(relKey: string): boolean {
	const clean = relKey.replace(/^\/+/, "").toLowerCase();
	const base = clean.split("/").pop() ?? "";
	return base === "sw.js" || base === "service-worker.js";
}

export function resolveLabCacheControl(relKey: string): string {
	const clean = relKey.replace(/^\/+/, "");
	const lower = clean.toLowerCase();
	const filename = lower.split("/").pop() ?? "";

	if (isServiceWorkerKey(lower)) {
		return "public, max-age=0, must-revalidate";
	}
	if (filename.endsWith(".html") || filename.endsWith(".htm")) {
		return "public, max-age=0, must-revalidate";
	}
	if (filename === "manifest.json" || filename.endsWith(".webmanifest") || filename === "version.json") {
		return "public, max-age=0, must-revalidate";
	}
	if (clean.startsWith("_astro/") || clean.includes("/_astro/")) {
		return "public, max-age=31536000, immutable";
	}
	return "public, max-age=3600, stale-while-revalidate=86400";
}

function normalizeEtag(etag?: string | null): string | null {
	if (!etag) return null;
	const trimmed = etag.trim();
	if (!trimmed) return null;
	return trimmed.startsWith('"') || trimmed.startsWith('W/"') ? trimmed : `"${trimmed}"`;
}

function matchesIfNoneMatch(ifNoneMatch: string | null, etag: string | null): boolean {
	if (!ifNoneMatch || !etag) return false;
	const raw = ifNoneMatch.trim();
	if (raw === "*") return true;
	const stripWeak = (value: string) => value.trim().replace(/^W\//, "");
	const target = stripWeak(etag);
	return raw.split(",").some((candidate) => stripWeak(candidate) === target);
}

function encodeRfc3986(value: string): string {
	return encodeURIComponent(value).replace(
		/[!'()*]/g,
		(ch) => `%${ch.charCodeAt(0).toString(16).toUpperCase()}`,
	);
}

function encodeObjectKey(key: string): string {
	return key
		.split("/")
		.filter((part) => part.length > 0)
		.map(encodeRfc3986)
		.join("/");
}

function formatAmzDate(date: Date): { amzDate: string; dateStamp: string } {
	const iso = date.toISOString().replace(/[:-]|\.\d{3}/g, "");
	return {
		amzDate: iso,
		dateStamp: iso.slice(0, 8),
	};
}

function toHex(bytes: ArrayBuffer): string {
	return Array.from(new Uint8Array(bytes))
		.map((b) => b.toString(16).padStart(2, "0"))
		.join("");
}

async function sha256Hex(text: string): Promise<string> {
	const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(text));
	return toHex(digest);
}

async function hmacSha256(key: ArrayBuffer | Uint8Array<ArrayBuffer>, message: string): Promise<ArrayBuffer> {
	const keyBytes: BufferSource = key instanceof Uint8Array ? key : new Uint8Array(key);
	const cryptoKey = await crypto.subtle.importKey(
		"raw",
		keyBytes,
		{ name: "HMAC", hash: "SHA-256" },
		false,
		["sign"],
	);
	return crypto.subtle.sign("HMAC", cryptoKey, new TextEncoder().encode(message));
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
	return hmacSha256(kService, "aws4_request");
}

/**
 * Signs an S3 GET/HEAD request using AWS Signature Version 4 (Web Crypto).
 * Compatible with Cloudflare R2 S3 API, RustFS, MinIO, and AWS S3.
 */
export async function buildSignedS3Request(params: {
	method: "GET" | "HEAD";
	endpoint: string;
	bucket: string;
	key?: string;
	query?: Record<string, string>;
	region?: string;
	accessKeyId?: string;
	secretAccessKey?: string;
	now?: Date;
}): Promise<{ url: string; headers: Headers }> {
	const parsed = new URL(params.endpoint);
	const basePath = parsed.pathname.replace(/\/+$/, "");
	const encodedKey = params.key ? encodeObjectKey(params.key) : "";
	const canonicalUri = encodedKey
		? `${basePath}/${encodeRfc3986(params.bucket)}/${encodedKey}`
		: `${basePath}/${encodeRfc3986(params.bucket)}`;

	const queryEntries = Object.entries(params.query ?? {})
		.map(([k, v]) => [encodeRfc3986(k), encodeRfc3986(v)] as const)
		.sort(([aKey, aVal], [bKey, bVal]) => aKey.localeCompare(bKey) || aVal.localeCompare(bVal));
	const canonicalQuery = queryEntries.map(([k, v]) => `${k}=${v}`).join("&");
	const fullUrl = `${parsed.origin}${canonicalUri}${canonicalQuery ? `?${canonicalQuery}` : ""}`;
	const headers = new Headers();

	if (!params.accessKeyId || !params.secretAccessKey) {
		return { url: fullUrl, headers };
	}

	const region = params.region?.trim() || DEFAULT_S3_REGION;
	const now = params.now ?? new Date();
	const { amzDate, dateStamp } = formatAmzDate(now);
	const payloadHash = "UNSIGNED-PAYLOAD";
	const credentialScope = `${dateStamp}/${region}/s3/aws4_request`;
	const signedHeaders = "host;x-amz-content-sha256;x-amz-date";
	const canonicalHeaders = `host:${parsed.host}\nx-amz-content-sha256:${payloadHash}\nx-amz-date:${amzDate}\n`;

	const canonicalRequest = [
		params.method,
		canonicalUri,
		canonicalQuery,
		canonicalHeaders,
		signedHeaders,
		payloadHash,
	].join("\n");

	const stringToSign = [
		"AWS4-HMAC-SHA256",
		amzDate,
		credentialScope,
		await sha256Hex(canonicalRequest),
	].join("\n");

	const signingKey = await deriveSigningKey(params.secretAccessKey, dateStamp, region, "s3");
	const signature = toHex(await hmacSha256(signingKey, stringToSign));

	headers.set("x-amz-date", amzDate);
	headers.set("x-amz-content-sha256", payloadHash);
	headers.set(
		"Authorization",
		`AWS4-HMAC-SHA256 Credential=${params.accessKeyId}/${credentialScope}, SignedHeaders=${signedHeaders}, Signature=${signature}`,
	);

	return { url: fullUrl, headers };
}

function parseManifestApps(raw: unknown): LabDiscoveredApp[] {
	const items = Array.isArray(raw)
		? raw
		: raw && typeof raw === "object" && Array.isArray((raw as { apps?: unknown[] }).apps)
			? (raw as { apps: unknown[] }).apps
			: [];

	const apps: LabDiscoveredApp[] = [];
	for (const item of items) {
		if (!item || typeof item !== "object") continue;
		const rec = item as Record<string, unknown>;
		if (!isValidLabSlug(rec.slug)) continue;
		if (rec.public === false) continue;
		const rawDate = typeof rec.lastmod === "string" ? Date.parse(rec.lastmod) : Number.NaN;
		const lastmod = Number.isNaN(rawDate) ? new Date().toISOString() : new Date(rawDate).toISOString();
		apps.push({
			slug: rec.slug,
			...(typeof rec.title === "string" && rec.title.trim() ? { title: rec.title.trim() } : {}),
			...(typeof rec.description === "string" && rec.description.trim()
				? { description: rec.description.trim() }
				: {}),
			lastmod,
			public: true,
		});
	}
	return apps;
}

function parseS3CommonPrefixes(xml: string, prefixWithSlash: string): string[] {
	const slugs = new Set<string>();
	const matches = xml.matchAll(/<CommonPrefixes>\s*<Prefix>([^<]+)<\/Prefix>\s*<\/CommonPrefixes>/g);
	for (const match of matches) {
		const rawPrefix = match[1]
			.replaceAll("&amp;", "&")
			.replaceAll("&lt;", "<")
			.replaceAll("&gt;", ">")
			.replaceAll("&quot;", '"')
			.replaceAll("&apos;", "'");
		const stripped = prefixWithSlash && rawPrefix.startsWith(prefixWithSlash)
			? rawPrefix.slice(prefixWithSlash.length)
			: rawPrefix;
		const slug = stripped.replace(/\/+$/, "");
		if (isValidLabSlug(slug)) {
			slugs.add(slug);
		}
	}
	return [...slugs].sort();
}

export function createR2LabBundleStore(bucket: R2Bucket): LabBundleStore {
	return {
		kind: "r2",
		async get(key, method = "GET") {
			if (method === "HEAD") {
				const head = await bucket.head(key);
				if (!head) return null;
				return {
					body: null,
					contentType: head.httpMetadata?.contentType,
					etag: head.httpEtag || head.etag,
					lastModified: head.uploaded,
					size: head.size,
				};
			}
			const obj = await bucket.get(key);
			if (!obj) return null;
			return {
				body: obj.body,
				contentType: obj.httpMetadata?.contentType,
				etag: obj.httpEtag || obj.etag,
				lastModified: obj.uploaded,
				size: obj.size,
			};
		},
		async listApps(prefix) {
			const normalized = normalizeLabPrefix(prefix);
			const manifestKey = joinObjectKey(normalized, "manifest.json");
			const bySlug = new Map<string, LabDiscoveredApp>();

			try {
				const manifestObj = await bucket.get(manifestKey);
				if (manifestObj) {
					const parsed = parseManifestApps(await manifestObj.json());
					for (const app of parsed) bySlug.set(app.slug, app);
				}
			} catch {
				// Ignore missing or malformed manifest and fall back to prefix listing
			}

			try {
				const listPrefix = normalized ? `${normalized}/` : "";
				const listed = await bucket.list({ prefix: listPrefix, delimiter: "/", limit: DEFAULT_MAX_DISCOVERED_APPS });
				for (const delimited of listed.delimitedPrefixes ?? []) {
					const rel = listPrefix && delimited.startsWith(listPrefix)
						? delimited.slice(listPrefix.length)
						: delimited;
					const slug = rel.replace(/\/+$/, "");
					if (!isValidLabSlug(slug)) continue;
					const indexHead = await bucket.head(joinObjectKey(normalized, slug, "index.html"));
					if (!indexHead) continue;
					const existing = bySlug.get(slug);
					const uploadedIso = indexHead.uploaded instanceof Date
						? indexHead.uploaded.toISOString()
						: new Date().toISOString();
					bySlug.set(slug, {
						slug,
						...(existing?.title ? { title: existing.title } : {}),
						...(existing?.description ? { description: existing.description } : {}),
						lastmod: existing?.lastmod && Date.parse(existing.lastmod) > Date.parse(uploadedIso)
							? existing.lastmod
							: uploadedIso,
						public: true,
					});
				}
			} catch {
				// Best-effort listing
			}

			return [...bySlug.values()].sort((a, b) => a.slug.localeCompare(b.slug));
		},
	};
}

export function createS3LabBundleStore(
	config: LabS3StoreConfig,
	fetchImpl: typeof fetch = fetch,
): LabBundleStore {
	return {
		kind: "s3",
		async get(key, method = "GET") {
			const signed = await buildSignedS3Request({
				method,
				endpoint: config.endpoint,
				bucket: config.bucket,
				key,
				region: config.region,
				accessKeyId: config.accessKeyId,
				secretAccessKey: config.secretAccessKey,
			});
			const res = await fetchImpl(signed.url, { method, headers: signed.headers });
			if (res.status === 404 || res.status === 403) {
				await res.body?.cancel?.();
				return null;
			}
			if (!res.ok) {
				await res.body?.cancel?.();
				throw new Error(`S3 upstream returned ${res.status} for ${key}`);
			}
			const lastModRaw = res.headers.get("last-modified");
			const parsedLastMod = lastModRaw ? new Date(lastModRaw) : undefined;
			const contentLength = res.headers.get("content-length");
			return {
				body: method === "HEAD" ? null : res.body,
				contentType: res.headers.get("content-type") ?? undefined,
				etag: res.headers.get("etag") ?? undefined,
				lastModified: parsedLastMod && !Number.isNaN(parsedLastMod.valueOf()) ? parsedLastMod : undefined,
				size: contentLength ? Number(contentLength) : undefined,
			};
		},
		async listApps(prefix) {
			const normalized = normalizeLabPrefix(prefix);
			const manifestKey = joinObjectKey(normalized, "manifest.json");
			const bySlug = new Map<string, LabDiscoveredApp>();

			try {
				const manifestSigned = await buildSignedS3Request({
					method: "GET",
					endpoint: config.endpoint,
					bucket: config.bucket,
					key: manifestKey,
					region: config.region,
					accessKeyId: config.accessKeyId,
					secretAccessKey: config.secretAccessKey,
				});
				const manifestRes = await fetchImpl(manifestSigned.url, { headers: manifestSigned.headers });
				if (manifestRes.ok) {
					const parsed = parseManifestApps(await manifestRes.json());
					for (const app of parsed) bySlug.set(app.slug, app);
				} else {
					await manifestRes.body?.cancel?.();
				}
			} catch {
				// Ignore missing manifest
			}

			try {
				const listPrefix = normalized ? `${normalized}/` : "";
				const listSigned = await buildSignedS3Request({
					method: "GET",
					endpoint: config.endpoint,
					bucket: config.bucket,
					query: {
						"list-type": "2",
						delimiter: "/",
						"max-keys": String(DEFAULT_MAX_DISCOVERED_APPS),
						...(listPrefix ? { prefix: listPrefix } : {}),
					},
					region: config.region,
					accessKeyId: config.accessKeyId,
					secretAccessKey: config.secretAccessKey,
				});
				const listRes = await fetchImpl(listSigned.url, { headers: listSigned.headers });
				if (listRes.ok) {
					const xml = await listRes.text();
					const slugs = parseS3CommonPrefixes(xml, listPrefix);
					for (const slug of slugs) {
						const indexObj = await this.get(joinObjectKey(normalized, slug, "index.html"), "HEAD");
						if (!indexObj) continue;
						const existing = bySlug.get(slug);
						const lastModIso = indexObj.lastModified
							? indexObj.lastModified.toISOString()
							: new Date().toISOString();
						bySlug.set(slug, {
							slug,
							...(existing?.title ? { title: existing.title } : {}),
							...(existing?.description ? { description: existing.description } : {}),
							lastmod: existing?.lastmod && Date.parse(existing.lastmod) > Date.parse(lastModIso)
								? existing.lastmod
								: lastModIso,
							public: true,
						});
					}
				} else {
					await listRes.body?.cancel?.();
				}
			} catch {
				// Best-effort S3 prefix discovery
			}

			return [...bySlug.values()].sort((a, b) => a.slug.localeCompare(b.slug));
		},
	};
}

export function resolveLabBundleStore(
	runtimeEnv: LabBundleEnv,
	fetchImpl: typeof fetch = fetch,
): { store: LabBundleStore; prefix: string } | null {
	const prefix = normalizeLabPrefix(runtimeEnv.LAB_BUNDLES_PREFIX);
	if (runtimeEnv.LAB_BUNDLES) {
		return { store: createR2LabBundleStore(runtimeEnv.LAB_BUNDLES), prefix };
	}
	const endpoint = runtimeEnv.LAB_BUNDLES_S3_ENDPOINT?.trim();
	const bucket = runtimeEnv.LAB_BUNDLES_S3_BUCKET?.trim();
	if (endpoint && bucket) {
		return {
			store: createS3LabBundleStore(
				{
					endpoint,
					bucket,
					region: runtimeEnv.LAB_BUNDLES_S3_REGION?.trim() || DEFAULT_S3_REGION,
					accessKeyId: runtimeEnv.LAB_BUNDLES_S3_ACCESS_KEY_ID?.trim() || undefined,
					secretAccessKey: runtimeEnv.LAB_BUNDLES_S3_SECRET_ACCESS_KEY?.trim() || undefined,
				},
				fetchImpl,
			),
			prefix,
		};
	}
	return null;
}

export async function discoverActiveLabApps(
	runtimeEnv: LabBundleEnv,
	options: { fetchImpl?: typeof fetch; fallbackLastmod?: string } = {},
): Promise<LabDiscoveredApp[]> {
	const bySlug = new Map<string, LabDiscoveredApp>();
	const resolved = resolveLabBundleStore(runtimeEnv, options.fetchImpl);
	if (resolved?.store.listApps) {
		try {
			const discovered = await resolved.store.listApps(resolved.prefix);
			for (const app of discovered) {
				if (isValidLabSlug(app.slug)) {
					bySlug.set(app.slug, app);
				}
			}
		} catch (error) {
			console.error("[lab-bundles] failed to list active lab apps:", error);
		}
	}

	const rawExplicit = runtimeEnv.LAB_PUBLIC_SLUGS?.trim();
	if (rawExplicit) {
		const fallback = options.fallbackLastmod ?? new Date().toISOString();
		for (const part of rawExplicit.split(",")) {
			const slug = part.trim().toLowerCase();
			if (isValidLabSlug(slug) && !bySlug.has(slug)) {
				bySlug.set(slug, { slug, lastmod: fallback, public: true });
			}
		}
	}

	return [...bySlug.values()].sort((a, b) => a.slug.localeCompare(b.slug));
}

export async function handleLabBundleRequest(params: {
	request: Request;
	slug: string | undefined;
	rawPath: string | undefined;
	store: LabBundleStore | null;
	prefix?: string;
	adminOverlay?: AdminOverlayConfig | null;
}): Promise<Response> {
	const { request, slug, rawPath, store, adminOverlay = null } = params;
	const method = request.method.toUpperCase();
	if (method !== "GET" && method !== "HEAD") {
		return new Response("Method Not Allowed", {
			status: 405,
			headers: { Allow: "GET, HEAD", "Cache-Control": "no-store" },
		});
	}

	if (!isValidLabSlug(slug)) {
		return new Response("Not found", {
			status: 404,
			headers: { "Cache-Control": "no-store" },
		});
	}

	const url = new URL(request.url);
	const canonicalRoot = `/lab/${slug}/`;
	if (url.pathname === `/lab/${slug}`) {
		url.pathname = canonicalRoot;
		return new Response(null, {
			status: 301,
			headers: {
				Location: `${canonicalRoot}${url.search}`,
				"Cache-Control": "public, max-age=3600",
			},
		});
	}

	const sanitizedPath = sanitizeLabRelativePath(rawPath ?? "");
	if (sanitizedPath === null) {
		return new Response("Invalid asset path", {
			status: 400,
			headers: { "Cache-Control": "no-store" },
		});
	}

	if (!store) {
		return new Response("Lab bundle storage is not configured.", {
			status: 503,
			headers: { "Cache-Control": "no-store" },
		});
	}

	const prefix = normalizeLabPrefix(params.prefix);
	const candidates = resolveLabCandidateKeys(prefix, slug, sanitizedPath);

	let matchedKey: string | null = null;
	let matchedObject: LabBundleObject | null = null;
	try {
		for (const candidate of candidates) {
			const obj = await store.get(candidate, method === "HEAD" ? "HEAD" : "GET");
			if (obj) {
				matchedKey = candidate;
				matchedObject = obj;
				break;
			}
		}
	} catch (error) {
		console.error("[lab-bundles] upstream fetch failed:", { slug, error });
		return new Response("Lab bundle upstream unavailable.", {
			status: 502,
			headers: { "Cache-Control": "no-store" },
		});
	}

	if (!matchedKey || !matchedObject) {
		return new Response("Not found", {
			status: 404,
			headers: { "Cache-Control": "no-store" },
		});
	}

	const keyPrefix = joinObjectKey(prefix, slug);
	const relKey = matchedKey.startsWith(`${keyPrefix}/`)
		? matchedKey.slice(keyPrefix.length + 1)
		: matchedKey;

	const mimeType = resolveLabMimeType(relKey, matchedObject.contentType);
	const injectOverlay = Boolean(adminOverlay && mimeType.startsWith("text/html"));

	const headers = new Headers();
	headers.set("Content-Type", mimeType);
	headers.set("Cache-Control", injectOverlay ? "private, no-store" : resolveLabCacheControl(relKey));
	headers.set("X-Content-Type-Options", "nosniff");
	headers.set("X-Lab-Bundle-Store", store.kind);
	if (injectOverlay) {
		headers.set("Vary", "Cookie");
	}

	if (isServiceWorkerKey(relKey)) {
		headers.set("Service-Worker-Allowed", canonicalRoot);
	}

	if (injectOverlay && adminOverlay) {
		if (method === "HEAD") {
			if (matchedObject.body && typeof (matchedObject.body as ReadableStream).cancel === "function") {
				await (matchedObject.body as ReadableStream).cancel();
			}
			return new Response(null, { status: 200, headers });
		}
		const html = await new Response(matchedObject.body as BodyInit | null).text();
		return new Response(injectAdminOverlayHtml(html, adminOverlay), {
			status: 200,
			headers,
		});
	}

	const etag = normalizeEtag(matchedObject.etag);
	if (etag) {
		headers.set("ETag", etag);
	}
	if (matchedObject.lastModified) {
		headers.set("Last-Modified", matchedObject.lastModified.toUTCString());
	}
	if (typeof matchedObject.size === "number" && Number.isFinite(matchedObject.size)) {
		headers.set("Content-Length", String(matchedObject.size));
	}

	if (matchesIfNoneMatch(request.headers.get("if-none-match"), etag)) {
		if (matchedObject.body && typeof (matchedObject.body as ReadableStream).cancel === "function") {
			await (matchedObject.body as ReadableStream).cancel();
		}
		return new Response(null, { status: 304, headers });
	}

	return new Response(method === "HEAD" ? null : (matchedObject.body as BodyInit | null), {
		status: 200,
		headers,
	});
}

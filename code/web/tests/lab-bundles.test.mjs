import assert from "node:assert/strict";
import { describe, test } from "node:test";
import {
	buildSignedS3Request,
	createR2LabBundleStore,
	createS3LabBundleStore,
	discoverActiveLabApps,
	handleLabBundleRequest,
	isValidLabSlug,
	resolveLabCacheControl,
	resolveLabCandidateKeys,
	resolveLabMimeType,
	sanitizeLabRelativePath,
} from "../src/lib/lab-bundles.ts";

function makeMemoryR2(files) {
	const entries = new Map(Object.entries(files));
	return {
		async head(key) {
			const item = entries.get(key);
			if (!item) return null;
			const bytes = new TextEncoder().encode(item.body);
			return {
				key,
				etag: item.etag ?? "etag-1",
				httpEtag: `"${item.etag ?? "etag-1"}"`,
				uploaded: item.uploaded ?? new Date("2026-12-29T12:00:00.000Z"),
				size: bytes.byteLength,
				httpMetadata: item.contentType ? { contentType: item.contentType } : {},
			};
		},
		async get(key) {
			const item = entries.get(key);
			if (!item) return null;
			const bytes = new TextEncoder().encode(item.body);
			return {
				key,
				etag: item.etag ?? "etag-1",
				httpEtag: `"${item.etag ?? "etag-1"}"`,
				uploaded: item.uploaded ?? new Date("2026-12-29T12:00:00.000Z"),
				size: bytes.byteLength,
				httpMetadata: item.contentType ? { contentType: item.contentType } : {},
				body: item.body,
				async json() {
					return JSON.parse(item.body);
				},
			};
		},
		async list(options = {}) {
			const prefix = options.prefix ?? "";
			const delimiter = options.delimiter ?? "";
			const delimitedPrefixes = new Set();
			const objects = [];
			for (const [key] of entries) {
				if (!key.startsWith(prefix)) continue;
				const rest = key.slice(prefix.length);
				if (delimiter && rest.includes(delimiter)) {
					const head = rest.slice(0, rest.indexOf(delimiter) + delimiter.length);
					delimitedPrefixes.add(`${prefix}${head}`);
				} else {
					objects.push({ key });
				}
			}
			return {
				objects,
				delimitedPrefixes: [...delimitedPrefixes].sort(),
				truncated: false,
			};
		},
	};
}

describe("lab S3/R2 static bundle proxy", () => {
	test("validates slugs, reserved slugs, and rejects traversal paths", () => {
		assert.equal(isValidLabSlug("photo-trips"), true);
		assert.equal(isValidLabSlug("workshop-studio"), true);
		assert.equal(isValidLabSlug("aiaa"), false);
		assert.equal(isValidLabSlug("preview"), false);
		assert.equal(isValidLabSlug("../etc"), false);
		assert.equal(isValidLabSlug("-bad"), false);

		assert.equal(sanitizeLabRelativePath(""), "");
		assert.equal(sanitizeLabRelativePath("vendor/libheif-bundle.mjs"), "vendor/libheif-bundle.mjs");
		assert.equal(sanitizeLabRelativePath("about/"), "about/");
		assert.equal(sanitizeLabRelativePath("../secret"), null);
		assert.equal(sanitizeLabRelativePath("a/%2e%2e/b"), null);
		assert.equal(sanitizeLabRelativePath("%E0%A4%A"), null);
		assert.equal(sanitizeLabRelativePath("foo\\bar"), null);
	});

	test("resolves directory indexes, extensionless pages, and exact asset keys", () => {
		assert.deepEqual(resolveLabCandidateKeys("lab", "photo-trips", ""), [
			"lab/photo-trips/index.html",
		]);
		assert.deepEqual(resolveLabCandidateKeys("lab", "photo-trips", "about/"), [
			"lab/photo-trips/about/index.html",
			"lab/photo-trips/about.html",
		]);
		assert.deepEqual(resolveLabCandidateKeys("lab", "photo-trips", "about"), [
			"lab/photo-trips/about/index.html",
			"lab/photo-trips/about.html",
			"lab/photo-trips/about",
		]);
		assert.deepEqual(resolveLabCandidateKeys("lab", "photo-trips", "_astro/app.abc123.js"), [
			"lab/photo-trips/_astro/app.abc123.js",
		]);
	});

	test("maps MIME types and cache headers for .mjs, .wasm, .json, .webmanifest, sw.js, index.html, and _astro/*", () => {
		assert.equal(resolveLabMimeType("vendor/libheif-bundle.mjs", "application/octet-stream"), "application/javascript; charset=utf-8");
		assert.equal(resolveLabMimeType("pkg/solver.wasm", "application/octet-stream"), "application/wasm");
		assert.equal(resolveLabMimeType("data/trips.json", "application/octet-stream"), "application/json; charset=utf-8");
		assert.equal(resolveLabMimeType("site.webmanifest", "application/octet-stream"), "application/manifest+json; charset=utf-8");
		assert.equal(resolveLabMimeType("sw.js"), "application/javascript; charset=utf-8");
		assert.equal(resolveLabMimeType("models/enclosure.stl"), "model/stl");

		assert.equal(resolveLabCacheControl("sw.js"), "public, max-age=0, must-revalidate");
		assert.equal(resolveLabCacheControl("index.html"), "public, max-age=0, must-revalidate");
		assert.equal(resolveLabCacheControl("site.webmanifest"), "public, max-age=0, must-revalidate");
		assert.equal(resolveLabCacheControl("_astro/entry.9f2a1b.js"), "public, max-age=31536000, immutable");
		assert.equal(resolveLabCacheControl("vendor/libheif-bundle.mjs"), "public, max-age=3600, stale-while-revalidate=86400");
	});

	test("redirects /lab/<slug> to /lab/<slug>/ preserving query string and serves R2 bundle files", async () => {
		const bucket = makeMemoryR2({
			"lab/photo-trips/index.html": { body: "<!doctype html><h1>Photo Trips</h1>", etag: "v1" },
			"lab/photo-trips/about.html": { body: "<!doctype html><h1>About</h1>", etag: "v2" },
			"lab/photo-trips/sw.js": { body: "self.addEventListener('fetch', () => {});", etag: "v3" },
			"lab/photo-trips/_astro/app.B3x9f1.js": { body: "console.log('ok');", etag: "v4" },
			"lab/photo-trips/vendor/libheif-bundle.mjs": {
				body: "export default 42;",
				contentType: "application/octet-stream",
				etag: "v5",
			},
			"lab/photo-trips/pkg/decoder.wasm": {
				body: "\0asm",
				contentType: "application/octet-stream",
				etag: "v6",
			},
		});
		const store = createR2LabBundleStore(bucket);

		// 301 redirect without trailing slash
		const redirectRes = await handleLabBundleRequest({
			request: new Request("https://ncrmro.com/lab/photo-trips?trip=2026"),
			slug: "photo-trips",
			rawPath: undefined,
			store,
		});
		assert.equal(redirectRes.status, 301);
		assert.equal(redirectRes.headers.get("location"), "/lab/photo-trips/?trip=2026");

		// Directory index resolution
		const indexRes = await handleLabBundleRequest({
			request: new Request("https://ncrmro.com/lab/photo-trips/"),
			slug: "photo-trips",
			rawPath: undefined,
			store,
		});
		assert.equal(indexRes.status, 200);
		assert.equal(indexRes.headers.get("content-type"), "text/html; charset=utf-8");
		assert.equal(indexRes.headers.get("cache-control"), "public, max-age=0, must-revalidate");
		assert.equal(indexRes.headers.get("x-lab-bundle-store"), "r2");
		assert.match(await indexRes.text(), /Photo Trips/);

		// Extensionless route resolves to about.html
		const aboutRes = await handleLabBundleRequest({
			request: new Request("https://ncrmro.com/lab/photo-trips/about"),
			slug: "photo-trips",
			rawPath: "about",
			store,
		});
		assert.equal(aboutRes.status, 200);
		assert.match(await aboutRes.text(), /About/);

		// Service worker headers
		const swRes = await handleLabBundleRequest({
			request: new Request("https://ncrmro.com/lab/photo-trips/sw.js"),
			slug: "photo-trips",
			rawPath: "sw.js",
			store,
		});
		assert.equal(swRes.status, 200);
		assert.equal(swRes.headers.get("content-type"), "application/javascript; charset=utf-8");
		assert.equal(swRes.headers.get("cache-control"), "public, max-age=0, must-revalidate");
		assert.equal(swRes.headers.get("service-worker-allowed"), "/lab/photo-trips/");

		// Hashed _astro/* immutable cache + conditional 304
		const astroRes = await handleLabBundleRequest({
			request: new Request("https://ncrmro.com/lab/photo-trips/_astro/app.B3x9f1.js"),
			slug: "photo-trips",
			rawPath: "_astro/app.B3x9f1.js",
			store,
		});
		assert.equal(astroRes.status, 200);
		assert.equal(astroRes.headers.get("cache-control"), "public, max-age=31536000, immutable");
		assert.equal(astroRes.headers.get("etag"), '"v4"');

		const notModifiedRes = await handleLabBundleRequest({
			request: new Request("https://ncrmro.com/lab/photo-trips/_astro/app.B3x9f1.js", {
				headers: { "If-None-Match": '"v4"' },
			}),
			slug: "photo-trips",
			rawPath: "_astro/app.B3x9f1.js",
			store,
		});
		assert.equal(notModifiedRes.status, 304);

		// .mjs and .wasm MIME override
		const mjsRes = await handleLabBundleRequest({
			request: new Request("https://ncrmro.com/lab/photo-trips/vendor/libheif-bundle.mjs"),
			slug: "photo-trips",
			rawPath: "vendor/libheif-bundle.mjs",
			store,
		});
		assert.equal(mjsRes.headers.get("content-type"), "application/javascript; charset=utf-8");

		const wasmRes = await handleLabBundleRequest({
			request: new Request("https://ncrmro.com/lab/photo-trips/pkg/decoder.wasm"),
			slug: "photo-trips",
			rawPath: "pkg/decoder.wasm",
			store,
		});
		assert.equal(wasmRes.headers.get("content-type"), "application/wasm");

		// HEAD returns 200 with empty body
		const headRes = await handleLabBundleRequest({
			request: new Request("https://ncrmro.com/lab/photo-trips/", { method: "HEAD" }),
			slug: "photo-trips",
			rawPath: undefined,
			store,
		});
		assert.equal(headRes.status, 200);
		assert.equal(await headRes.text(), "");
	});

	test("returns 503 when store is unconfigured (decoupled local dev), 400 on traversal, 405 on POST", async () => {
		const unconfigured = await handleLabBundleRequest({
			request: new Request("https://ncrmro.com/lab/workshop-studio/"),
			slug: "workshop-studio",
			rawPath: undefined,
			store: null,
		});
		assert.equal(unconfigured.status, 503);

		const traversal = await handleLabBundleRequest({
			request: new Request("https://ncrmro.com/lab/workshop-studio/../../etc/passwd"),
			slug: "workshop-studio",
			rawPath: "../../etc/passwd",
			store: null,
		});
		assert.equal(traversal.status, 400);

		const methodNotAllowed = await handleLabBundleRequest({
			request: new Request("https://ncrmro.com/lab/workshop-studio/", { method: "POST" }),
			slug: "workshop-studio",
			rawPath: undefined,
			store: null,
		});
		assert.equal(methodNotAllowed.status, 405);
	});

	test("serves and discovers active lab apps from S3-compatible RustFS/MinIO backend with SigV4 signing", async () => {
		const seenRequests = [];
		const fakeFetch = async (url, init = {}) => {
			const parsed = new URL(url);
			seenRequests.push({
				method: init.method ?? "GET",
				url,
				auth: new Headers(init.headers).get("authorization"),
			});

			if (parsed.searchParams.get("list-type") === "2") {
				return new Response(
					`<?xml version="1.0" encoding="UTF-8"?>
					<ListBucketResult>
						<CommonPrefixes><Prefix>lab/photo-trips/</Prefix></CommonPrefixes>
						<CommonPrefixes><Prefix>lab/workshop-studio/</Prefix></CommonPrefixes>
						<CommonPrefixes><Prefix>lab/aiaa/</Prefix></CommonPrefixes>
					</ListBucketResult>`,
					{ status: 200, headers: { "Content-Type": "application/xml" } },
				);
			}
			if (parsed.pathname === "/ncrmro-lab-bundles/lab/manifest.json") {
				return new Response(
					JSON.stringify({
						apps: [
							{
								slug: "workshop-studio",
								title: "Workshop Studio",
								description: "Browser GPU raytraced STL previewer",
								lastmod: "2026-12-29T18:00:00Z",
							},
						],
					}),
					{ status: 200, headers: { "Content-Type": "application/json" } },
				);
			}
			if (parsed.pathname === "/ncrmro-lab-bundles/lab/photo-trips/index.html") {
				return new Response(init.method === "HEAD" ? null : "<!doctype html><h1>Trips</h1>", {
					status: 200,
					headers: {
						"Content-Type": "text/html",
						ETag: '"s3-etag-1"',
						"Last-Modified": "Mon, 29 Dec 2026 16:00:00 GMT",
					},
				});
			}
			if (parsed.pathname === "/ncrmro-lab-bundles/lab/workshop-studio/index.html") {
				return new Response(init.method === "HEAD" ? null : "<!doctype html><h1>Workshop</h1>", {
					status: 200,
					headers: {
						"Content-Type": "text/html",
						ETag: '"s3-etag-2"',
						"Last-Modified": "Mon, 29 Dec 2026 17:00:00 GMT",
					},
				});
			}
			return new Response("Not Found", { status: 404 });
		};

		const signed = await buildSignedS3Request({
			method: "GET",
			endpoint: "https://s3.ncrmro.com",
			bucket: "ncrmro-lab-bundles",
			key: "lab/workshop-studio/index.html",
			region: "us-east-1",
			accessKeyId: "AKIAEXAMPLE",
			secretAccessKey: "secret-key",
			now: new Date("2026-12-29T12:00:00Z"),
		});
		assert.equal(signed.url, "https://s3.ncrmro.com/ncrmro-lab-bundles/lab/workshop-studio/index.html");
		assert.match(
			signed.headers.get("authorization") ?? "",
			/^AWS4-HMAC-SHA256 Credential=AKIAEXAMPLE\/20261229\/us-east-1\/s3\/aws4_request, SignedHeaders=host;x-amz-content-sha256;x-amz-date, Signature=[0-9a-f]{64}$/,
		);

		const store = createS3LabBundleStore(
			{
				endpoint: "https://s3.ncrmro.com",
				bucket: "ncrmro-lab-bundles",
				region: "us-east-1",
				accessKeyId: "AKIAEXAMPLE",
				secretAccessKey: "secret-key",
			},
			fakeFetch,
		);

		const res = await handleLabBundleRequest({
			request: new Request("https://ncrmro.com/lab/workshop-studio/"),
			slug: "workshop-studio",
			rawPath: undefined,
			store,
		});
		assert.equal(res.status, 200);
		assert.equal(res.headers.get("x-lab-bundle-store"), "s3");
		assert.match(await res.text(), /Workshop/);

		const apps = await discoverActiveLabApps(
			{
				LAB_BUNDLES_S3_ENDPOINT: "https://s3.ncrmro.com",
				LAB_BUNDLES_S3_BUCKET: "ncrmro-lab-bundles",
				LAB_BUNDLES_S3_REGION: "us-east-1",
				LAB_BUNDLES_S3_ACCESS_KEY_ID: "AKIAEXAMPLE",
				LAB_BUNDLES_S3_SECRET_ACCESS_KEY: "secret-key",
				LAB_PUBLIC_SLUGS: "extra-demo,aiaa",
			},
			{ fetchImpl: fakeFetch, fallbackLastmod: "2026-12-29T10:00:00.000Z" },
		);

		assert.deepEqual(
			apps.map((a) => a.slug),
			["extra-demo", "photo-trips", "workshop-studio"],
		);
		const workshop = apps.find((a) => a.slug === "workshop-studio");
		assert.equal(workshop?.title, "Workshop Studio");
		assert.equal(workshop?.lastmod, "2026-12-29T18:00:00.000Z");
		assert.ok(seenRequests.every((req) => req.auth?.startsWith("AWS4-HMAC-SHA256 ")));
	});
});

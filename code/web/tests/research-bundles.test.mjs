import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import {
	parseByteRangeHeader,
	researchBundleKey,
	researchBundleMime,
	serveResearchBundleAsset,
} from '../src/lib/research-bundles.ts';

function makeFakeBucket(files) {
	return {
		async head(key) {
			const entry = files[key];
			if (!entry) return null;
			return {
				size: entry.data.byteLength,
				httpEtag: `"etag-${key.length}"`,
				httpMetadata: entry.contentType ? { contentType: entry.contentType } : undefined,
			};
		},
		async get(key, options) {
			const entry = files[key];
			if (!entry) return null;
			let slice = entry.data;
			if (options?.range) {
				const offset = options.range.offset ?? 0;
				const length = options.range.length ?? slice.byteLength - offset;
				slice = slice.subarray(offset, offset + length);
			}
			return {
				body: slice,
				size: slice.byteLength,
				httpEtag: `"etag-${key.length}"`,
				httpMetadata: entry.contentType ? { contentType: entry.contentType } : undefined,
			};
		},
	};
}

describe('research-bundles R2 static proxy', () => {
	const bucket = makeFakeBucket({
		'research-bundles/img-9283-video-research/index.html': {
			data: Buffer.from('<!doctype html><h1>Egg RO</h1>'),
			contentType: 'text/html; charset=utf-8',
		},
		'research-bundles/img-9283-video-research/cuts/cut-3min.mp4': {
			data: Buffer.from('0123456789abcdefghij'),
			contentType: 'video/mp4',
		},
		'research-bundles/img-9283-video-research/data/claims.parquet': {
			data: Buffer.from('PAR1-fake-parquet-PAR1'),
		},
		'research-bundles/img-9283-video-research/charts/rsi.vl.json': {
			data: Buffer.from('{"$schema":"https://vega.github.io/schema/vega-lite/v6.json"}'),
		},
		'research-bundles/img-9283-video-research/cad/holder.stl': {
			data: Buffer.from('solid holder\nendsolid'),
		},
		'research-bundles/img-9283-video-research/sites/untrusted.html': {
			data: Buffer.from('<html><script>alert(1)</script></html>'),
			contentType: 'text/html; charset=utf-8',
		},
		'research-bundles/img-9283-video-research/cuts/cut-3min-a1b2c3d4.mp4': {
			data: Buffer.from('0123456789'),
			contentType: 'video/mp4',
		},
	});

	it('serves only the inventory selected by the active Worker', async () => {
		const slug = 'approved-fixture';
		const before = 'a'.repeat(64);
		const after = 'b'.repeat(64);
		const route = new Request(`https://ncrmro.com/research/bundles/${slug}/`);
		const versions = makeFakeBucket({
			[researchBundleKey(slug, 'index.html', before)]: { data: Buffer.from('previous') },
			[researchBundleKey(slug, 'index.html', after)]: { data: Buffer.from('new') },
		});
		const res = await serveResearchBundleAsset(versions, slug, 'index.html', route, { inventory: before });
		assert.equal(await res.text(), 'previous');
		const hidden = await serveResearchBundleAsset(versions, slug, 'index.html', route, {
			inventory: after, allowSlug: () => false,
		});
		assert.equal(hidden.status, 404);
	});

	it('rejects path traversal and invalid slugs', async () => {
		assert.equal(researchBundleKey('../evil', 'index.html'), null);
		assert.equal(researchBundleKey('img-9283-video-research', '../secret.txt'), null);
		assert.equal(researchBundleKey('img-9283-video-research', 'a//b.png'), null);

		const badRes = await serveResearchBundleAsset(
			bucket,
			'img-9283-video-research',
			'../secret.txt',
			new Request('https://ncrmro.com/research/bundles/img-9283-video-research/../secret.txt')
		);
		assert.equal(badRes.status, 400);
	});

	it('serves mixed artifact MIME types (HTML, MP4, Parquet, Vega-Lite JSON, STL) with safe headers', async () => {
		assert.equal(researchBundleMime('cuts/cut-3min.mp4'), 'video/mp4');
		assert.equal(researchBundleMime('data/claims.parquet'), 'application/vnd.apache.parquet');
		assert.equal(researchBundleMime('charts/rsi.vl.json'), 'application/json; charset=utf-8');
		assert.equal(researchBundleMime('cad/holder.stl'), 'model/stl');

		const htmlRes = await serveResearchBundleAsset(
			bucket,
			'img-9283-video-research',
			'index.html',
			new Request('https://ncrmro.com/research/bundles/img-9283-video-research/')
		);
		assert.equal(htmlRes.status, 200);
		assert.equal(htmlRes.headers.get('content-type'), 'text/html; charset=utf-8');
		assert.equal(htmlRes.headers.get('x-content-type-options'), 'nosniff');
		const viewerCsp = htmlRes.headers.get('content-security-policy') ?? '';
		assert.ok(viewerCsp.includes("script-src 'self' https://cdn.jsdelivr.net"));
		assert.ok(!viewerCsp.includes("script-src 'self' 'unsafe-inline'"));

		// Non-index.html crate HTML must be strictly sandboxed
		const untrustedHtml = await serveResearchBundleAsset(
			bucket,
			'img-9283-video-research',
			'sites/untrusted.html',
			new Request('https://ncrmro.com/research/bundles/img-9283-video-research/sites/untrusted.html')
		);
		assert.equal(untrustedHtml.status, 200);
		assert.ok(untrustedHtml.headers.get('content-security-policy')?.includes('sandbox'));

		// Unpublished draft gate returns 404
		const blockedRes = await serveResearchBundleAsset(
			bucket,
			'img-9283-video-research',
			'index.html',
			new Request('https://ncrmro.com/research/bundles/img-9283-video-research/'),
			{ allowSlug: () => false }
		);
		assert.equal(blockedRes.status, 404);

		// CAS slug+sha8 filename receives immutable Cache-Control
		const casRes = await serveResearchBundleAsset(
			bucket,
			'img-9283-video-research',
			'cuts/cut-3min-a1b2c3d4.mp4',
			new Request('https://ncrmro.com/research/bundles/img-9283-video-research/cuts/cut-3min-a1b2c3d4.mp4')
		);
		assert.equal(casRes.status, 200);
		assert.ok(casRes.headers.get('cache-control')?.includes('immutable'));

		const pqRes = await serveResearchBundleAsset(
			bucket,
			'img-9283-video-research',
			'data/claims.parquet',
			new Request('https://ncrmro.com/research/bundles/img-9283-video-research/data/claims.parquet')
		);
		assert.equal(pqRes.status, 200);
		assert.equal(pqRes.headers.get('content-type'), 'application/vnd.apache.parquet');
	});

	it('supports HTTP Range 206 Partial Content for MP4 video seeking and Parquet reads, plus HEAD', async () => {
		assert.deepEqual(parseByteRangeHeader('bytes=0-9', 20), { start: 0, end: 9, length: 10 });
		assert.deepEqual(parseByteRangeHeader('bytes=-5', 20), { start: 15, end: 19, length: 5 });
		assert.equal(parseByteRangeHeader('bytes=50-60', 20), 'unsatisfiable');

		const rangeRes = await serveResearchBundleAsset(
			bucket,
			'img-9283-video-research',
			'cuts/cut-3min.mp4',
			new Request('https://ncrmro.com/research/bundles/img-9283-video-research/cuts/cut-3min.mp4', {
				headers: { range: 'bytes=4-9' },
			})
		);
		assert.equal(rangeRes.status, 206);
		assert.equal(rangeRes.headers.get('content-range'), 'bytes 4-9/20');
		assert.equal(rangeRes.headers.get('content-length'), '6');
		assert.equal(await rangeRes.text(), '456789');

		const headRes = await serveResearchBundleAsset(
			bucket,
			'img-9283-video-research',
			'cuts/cut-3min.mp4',
			new Request('https://ncrmro.com/research/bundles/img-9283-video-research/cuts/cut-3min.mp4', {
				method: 'HEAD',
			})
		);
		assert.equal(headRes.status, 200);
		assert.equal(headRes.headers.get('content-length'), '20');
		assert.equal(headRes.headers.get('accept-ranges'), 'bytes');

		// If-None-Match returns 304
		const etag = headRes.headers.get('etag');
		const notModifiedRes = await serveResearchBundleAsset(
			bucket,
			'img-9283-video-research',
			'cuts/cut-3min.mp4',
			new Request('https://ncrmro.com/research/bundles/img-9283-video-research/cuts/cut-3min.mp4', {
				headers: { 'if-none-match': etag },
			})
		);
		assert.equal(notModifiedRes.status, 304);

		// Mismatched If-Range falls back to full 200 response
		const fullFallbackRes = await serveResearchBundleAsset(
			bucket,
			'img-9283-video-research',
			'cuts/cut-3min.mp4',
			new Request('https://ncrmro.com/research/bundles/img-9283-video-research/cuts/cut-3min.mp4', {
				headers: { range: 'bytes=0-3', 'if-range': '"stale-etag"' },
			})
		);
		assert.equal(fullFallbackRes.status, 200);
	});
});

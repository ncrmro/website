import test from 'node:test';
import assert from 'node:assert/strict';
import {
	buildLabRecordingKeys,
	buildWorkerUploadUrl,
	isValidLabUploadKey,
	MAX_RECORDING_BYTES,
	signS3PutUrl,
	validatePresignRequest,
} from '../src/lib/lab-presign.ts';

test('validatePresignRequest accepts valid video/webm with codecs suffix', () => {
	const res = validatePresignRequest({
		contentType: 'video/webm;codecs=vp9,opus',
		sizeBytes: 12_345_678,
		sessionId: 'mov-2026-test',
	});
	assert.equal(res.ok, true);
	if (res.ok) {
		assert.equal(res.value.contentType, 'video/webm');
		assert.equal(res.value.ext, 'webm');
		assert.equal(res.value.sessionId, 'mov-2026-test');
	}
});

test('validatePresignRequest rejects unsupported MIME types and oversized files', () => {
	const badMime = validatePresignRequest({
		contentType: 'application/octet-stream',
		sizeBytes: 1024,
	});
	assert.equal(badMime.ok, false);
	if (!badMime.ok) assert.equal(badMime.status, 415);

	const tooBig = validatePresignRequest({
		contentType: 'video/mp4',
		sizeBytes: MAX_RECORDING_BYTES + 1,
	});
	assert.equal(tooBig.ok, false);
	if (!tooBig.ok) assert.equal(tooBig.status, 413);

	const badSession = validatePresignRequest({
		contentType: 'video/mp4',
		sizeBytes: 2048,
		sessionId: '../escape',
	});
	assert.equal(badSession.ok, false);
	if (!badSession.ok) assert.equal(badSession.status, 400);
});

test('buildLabRecordingKeys builds date-partitioned movement keys', () => {
	const now = new Date('2026-12-27T05:00:00.000Z');
	const keys = buildLabRecordingKeys('mov-abc123', 'webm', now);
	assert.equal(keys.videoKey, 'lab/movement/2026-12-27/mov-abc123/video.webm');
	assert.equal(keys.metadataKey, 'lab/movement/2026-12-27/mov-abc123/session.json');
});

test('signS3PutUrl produces deterministic AWS SigV4 presigned PUT URL', async () => {
	const now = new Date('2026-12-27T05:00:00.000Z');
	const signed = await signS3PutUrl({
		endpoint: 'https://s3.ncrmro.com',
		bucket: 'ncrmro-lab-private',
		region: 'auto',
		accessKeyId: 'AKIAIOSFODNN7EXAMPLE',
		secretAccessKey: 'wJalrXUtnFEMI/K7MDENG/bPxRfiCYEXAMPLEKEY',
		key: 'lab/movement/2026-12-27/mov-abc123/video.webm',
		contentType: 'video/webm',
		expiresSeconds: 900,
		now,
	});

	const url = new URL(signed);
	assert.equal(url.origin, 'https://s3.ncrmro.com');
	assert.equal(url.pathname, '/ncrmro-lab-private/lab/movement/2026-12-27/mov-abc123/video.webm');
	assert.equal(url.searchParams.get('X-Amz-Algorithm'), 'AWS4-HMAC-SHA256');
	assert.equal(
		url.searchParams.get('X-Amz-Credential'),
		'AKIAIOSFODNN7EXAMPLE/20261227/auto/s3/aws4_request',
	);
	assert.equal(url.searchParams.get('X-Amz-Date'), '20261227T050000Z');
	assert.equal(url.searchParams.get('X-Amz-Expires'), '900');
	assert.equal(url.searchParams.get('X-Amz-SignedHeaders'), 'content-type;host');
	const sig = url.searchParams.get('X-Amz-Signature');
	assert.ok(sig && /^[0-9a-f]{64}$/.test(sig), 'signature must be 64-char lowercase hex');

	// Deterministic across repeated calls
	const signed2 = await signS3PutUrl({
		endpoint: 'https://s3.ncrmro.com',
		bucket: 'ncrmro-lab-private',
		region: 'auto',
		accessKeyId: 'AKIAIOSFODNN7EXAMPLE',
		secretAccessKey: 'wJalrXUtnFEMI/K7MDENG/bPxRfiCYEXAMPLEKEY',
		key: 'lab/movement/2026-12-27/mov-abc123/video.webm',
		contentType: 'video/webm',
		expiresSeconds: 900,
		now,
	});
	assert.equal(signed, signed2);
});

test('isValidLabUploadKey strictly enforces private/lab/movement/ key namespace', () => {
	assert.equal(
		isValidLabUploadKey('private/lab/movement/2026-12-27/mov-abc123/video.webm'),
		true,
	);
	assert.equal(
		isValidLabUploadKey('private/lab/movement/2026-12-27/mov-abc123/session.json'),
		true,
	);
	assert.equal(isValidLabUploadKey('private/aiaa/deck.html'), false);
	assert.equal(isValidLabUploadKey('private/lab/movement/2026-12-27/../escape/video.webm'), false);
	assert.equal(isValidLabUploadKey('lab/movement/2026-12-27/mov-abc123/video.webm'), false);
});

test('buildWorkerUploadUrl builds same-origin upload URL and rejects invalid keys or types', () => {
	const key = 'private/lab/movement/2026-12-27/mov-abc123/video.webm';
	const built = new URL(buildWorkerUploadUrl('https://ncrmro.com', key, 'video/webm;codecs=vp9'));
	assert.equal(built.origin, 'https://ncrmro.com');
	assert.equal(built.pathname, '/api/lab/upload');
	assert.equal(built.searchParams.get('key'), key);
	assert.equal(built.searchParams.get('ct'), 'video/webm');

	assert.throws(() => buildWorkerUploadUrl('https://ncrmro.com', 'private/aiaa/deck.html', 'video/webm'));
	assert.throws(() => buildWorkerUploadUrl('https://ncrmro.com', key, 'application/octet-stream'));
});

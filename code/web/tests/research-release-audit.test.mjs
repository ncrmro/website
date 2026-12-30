import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import test from 'node:test';
import { parseChecksums, verify, verifyAfterActivation } from '../scripts/verify-research-releases.mjs';

const required = ['index.html', 'ro-crate-metadata.json', 'bundle-manifest.json'];
const hash = 'a'.repeat(64);
const checksums = required.map(member => `${hash}  ${member}`).join('\n');

test('requires a unique, contained inventory for every RO export', () => {
	assert.deepEqual([...parseChecksums(checksums).keys()], required);
	assert.throws(() => parseChecksums(checksums + `\n${hash}  ../private.txt`), /Invalid/);
	assert.throws(() => parseChecksums(checksums + `\n${hash}  index.html`), /Duplicate/);
	assert.throws(() => parseChecksums(`${hash}  index.html`), /Missing required/);
});

test('automatically verifies a newly discovered public bundle without deploying the egg draft', async t => {
	const commit = 'b'.repeat(40);
	const bundleRoot = '/research/bundles/approved-fixture/';
	const sha256 = value => createHash('sha256').update(value).digest('hex');
	const manifest = JSON.stringify({
		slug: 'approved-fixture', public_redacted: true,
		artifacts: [{ rel_path: 'proof.pdf', sha256: sha256('%PDF-mock') }],
	});
	const members = new Map([
		['index.html', '<p>fixture</p>'],
		['ro-crate-metadata.json', '{}'],
		['bundle-manifest.json', manifest],
		['proof.pdf', '%PDF-mock'],
	]);
	const inventory = () => [...members].map(([name, value]) => `${sha256(value)}  ${name}`).join('\n');
	const pin = sha256(inventory());
	const pins = { 'approved-fixture': pin };
	const probes = [];
	const credentials = {
		CLOUDFLARE_API_BASE_URL: 'https://storage.example.test/client/v4',
		CLOUDFLARE_ACCOUNT_ID: '0'.repeat(32),
		CLOUDFLARE_API_TOKEN: 'fixture-token',
	};
	for (const [key, value] of Object.entries(credentials)) {
		const previous = process.env[key];
		process.env[key] = value;
		t.after(() => previous === undefined ? delete process.env[key] : (process.env[key] = previous));
	}
	let corrupt = false;
	let versionReads = 0;
	let edgePending = false;
	let inventoryReads = 0;
	t.mock.method(globalThis, 'fetch', async (rawUrl, options) => {
		const url = new URL(rawUrl);
		if (url.hostname === 'ncrmro.com') assert.ok(url.searchParams.has('release-audit'));
		url.searchParams.delete('release-audit');
		const route = url.pathname + url.search;
		if (url.hostname === 'storage.example.test') {
			assert.equal(options.headers.authorization, 'Bearer fixture-token');
			if (route.endsWith('/private/aiaa/paper.pdf')) return new Response('%PDF-private-fixture');
			return new Response(null, { status: 404 });
		}
		const paper = '/research/aiaa-2026/';
		const egg = '/research/soft-boiled-egg-peeling-taste-video-ro/';
		if (route === '/index.json') return Response.json({ items: [
			{ section: 'research', path: paper },
			{ section: 'research', path: '/research/approved/', ro_bundle: 'approved-fixture' },
		] });
		if (route === '/version.json') {
			const active = !edgePending || ++versionReads > 1;
			return Response.json({ commit_sha: active ? commit : 'f'.repeat(40) });
		}
		if (route === '/sitemap.xml') return new Response(`<loc>${url.origin}${paper}</loc>`);
		if (route === egg + '?preview=1') return new Response(null, { status: 302 });
		if (route === '/lab/aiaa/assets/paper.pdf' || route === '/preview/rq-0003/') return new Response(null, { status: 401 });
		if (route === paper || route === bundleRoot) return new Response('ok');
		if (route.startsWith(bundleRoot)) {
			const member = route.slice(bundleRoot.length);
			probes.push([options.method, member]);
			if (member === 'SHA256SUMS') {
				return new Response(edgePending && ++inventoryReads === 1 ? checksums : inventory());
			}
			if (corrupt && member === 'proof.pdf') return new Response('tampered');
			if (members.has(member)) return new Response(options.method === 'HEAD' ? null : members.get(member));
		}
		return new Response(null, { status: 404 });
	});
	edgePending = true;
	const receipt = await verifyAfterActivation({ expectedCommit: commit, pins });
	assert.equal(versionReads, 3);
	assert.equal(inventoryReads, 2);
	edgePending = false;
	assert.deepEqual(receipt.egg, { status: 'draft', bundle: 'img-9283-video-research' });
	assert.deepEqual(receipt.bundles, [{ slug: 'approved-fixture', inventorySha256: pin, members: 4, verification: 'availability' }]);
	assert.ok(probes.some(([method, member]) => method === 'HEAD' && member === 'proof.pdf'));
	await assert.rejects(verify({ expectedCommit: 'c'.repeat(40) }), /Deployed website/);
	await assert.rejects(verify({ expectedCommit: commit, pins: {} }), /no reviewed inventory pin/);
	const release = await verify({ expectedCommit: commit, storage: true, pins });
	assert.equal(release.egg.storage, 'missing');
	assert.equal(release.paper.sha256, sha256('%PDF-private-fixture'));
	assert.equal(release.bundles[0].verification, 'sha256');
	corrupt = true;
	await assert.rejects(verify({ storage: true, pins }), /checksum mismatch/);
	corrupt = false;
	members.set('proof.pdf', 'stale but listed');
	await assert.rejects(verify({ pins }), /differs from the reviewed pin/);
	const stalePins = { 'approved-fixture': sha256(inventory()) };
	await assert.rejects(verify({ pins: stalePins }), /Manifest digest disagrees/);
});

test('stages only verified bundle members under the immutable inventory key', async t => {
	const { mkdtemp, mkdir, rm, writeFile } = await import('node:fs/promises');
	const { tmpdir } = await import('node:os');
	const { join } = await import('node:path');
	const { prepare, stage } = await import('../scripts/stage-research-releases.mjs');
	const root = await mkdtemp(join(tmpdir(), 'research-stage-test-'));
	t.after(() => rm(root, { recursive: true, force: true }));
	const slug = 'approved-fixture';
	const source = join(root, slug);
	await mkdir(source);
	const sha256 = value => createHash('sha256').update(value).digest('hex');
	const members = {
		'index.html': '<p>reviewed fixture</p>',
		'ro-crate-metadata.json': '{}',
		'bundle-manifest.json': JSON.stringify({ slug, public_redacted: true, artifacts: [] }),
	};
	const inventory = Object.entries(members).map(([name, value]) => `${sha256(value)}  ${name}`).join('\n');
	for (const [name, value] of Object.entries({ ...members, SHA256SUMS: inventory, 'private.txt': 'not approved' })) {
		await writeFile(join(source, name), value);
	}
	const pin = sha256(inventory);
	const bundle = await prepare(root, slug, pin);
	const uploaded = new Map();
	t.mock.method(globalThis, 'fetch', async (url, options) => {
		const key = url.split('/objects/')[1];
		assert.ok(key.startsWith(`research-releases/${slug}/${pin}/`));
		if (options.method !== 'PUT') {
			return uploaded.has(key) ? new Response(uploaded.get(key)) : new Response(null, { status: 404 });
		}
		const chunks = [];
		for await (const chunk of options.body) chunks.push(chunk);
		uploaded.set(key, Buffer.concat(chunks).toString());
		return new Response(null, { status: 201 });
	});
	const credentials = {
		CLOUDFLARE_API_BASE_URL: 'https://storage.example.test/client/v4',
		CLOUDFLARE_ACCOUNT_ID: '0'.repeat(32),
		CLOUDFLARE_API_TOKEN: 'fixture-token',
	};
	for (const [key, value] of Object.entries(credentials)) {
		const previous = process.env[key];
		process.env[key] = value;
		t.after(() => previous === undefined ? delete process.env[key] : (process.env[key] = previous));
	}
	await stage(bundle);
	assert.equal(uploaded.size, 4);
	assert.equal([...uploaded.keys()].at(-1), bundle.inventory.key);
	assert.ok([...uploaded.keys()].every(key => !key.endsWith('/private.txt')));
	const stagedIndex = bundle.files.find(file => file.member === 'index.html');
	uploaded.delete(stagedIndex.key);
	await stage(bundle);
	assert.equal(uploaded.get(stagedIndex.key), members['index.html']);
	await writeFile(join(source, 'index.html'), 'changed after review');
	await assert.rejects(prepare(root, slug, pin), /checksum mismatch/);
});

test('rejects a publicly declared static bundle with no reviewed inventory before deployment', async () => {
	const { verifyPublicBundleDeclaration } = await import('../scripts/stage-research-releases.mjs');
	const report = '---\npublished: true\ndata_boundary: sanitized-external-ok\nro_bundle: fixture\n---\nbody';
	assert.throws(() => verifyPublicBundleDeclaration(report, {}, 'fixture.md'), /no reviewed inventory/);
	assert.doesNotThrow(() => verifyPublicBundleDeclaration(report, { fixture: hash }, 'fixture.md'));
	assert.doesNotThrow(() => verifyPublicBundleDeclaration(report.replace('true', 'false'), {}, 'draft.md'));
});

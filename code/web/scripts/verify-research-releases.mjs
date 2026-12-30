#!/usr/bin/env node
import { createHash, randomUUID } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { pathToFileURL } from 'node:url';
import { setTimeout as delay } from 'node:timers/promises';

const site = 'https://ncrmro.com';
const paper = '/research/aiaa-2026/';
const egg = '/research/soft-boiled-egg-peeling-taste-video-ro/';
const eggBundle = 'img-9283-video-research';
const privatePaper = '/lab/aiaa/assets/paper.pdf';
const lineagePreview = 'https://lineage.ncrmro.com/preview/rq-0003/';
const bundleSlug = /^[a-z0-9][a-z0-9._-]{0,79}$/;
const sha256 = value => createHash('sha256').update(value).digest('hex');
const releasePins = JSON.parse(readFileSync(new URL('../research-release-pins.json', import.meta.url), 'utf8'));

export function parseChecksums(text) {
	const entries = new Map();
	for (const line of text.split(/\r?\n/).filter(Boolean)) {
		const entry = /^([a-f0-9]{64})  ([a-zA-Z0-9_.-]+(?:\/[a-zA-Z0-9_.-]+)*)$/.exec(line);
		if (!entry || entry[2].split('/').some(segment => segment === '.' || segment === '..')) {
			throw new Error('Invalid RO bundle checksum entry');
		}
		const [, digest, member] = entry;
		if (entries.has(member)) throw new Error(`Duplicate RO bundle member: ${member}`);
		entries.set(member, digest);
	}
	for (const member of ['index.html', 'ro-crate-metadata.json', 'bundle-manifest.json']) {
		if (!entries.has(member)) throw new Error(`Missing required RO bundle member: ${member}`);
	}
	return entries;
}

export function validateBundleManifest(slug, manifestBytes, entries) {
	const manifest = JSON.parse(manifestBytes.toString('utf8'));
	if (manifest.public_redacted !== true || manifest.slug !== slug || !Array.isArray(manifest.artifacts)) {
		throw new Error(`Published bundle ${slug} has invalid disclosure metadata`);
	}
	for (const artifact of manifest.artifacts) {
		if (!entries.has(artifact.rel_path) || entries.get(artifact.rel_path) !== artifact.sha256) {
			throw new Error(`Manifest digest disagrees with the inventory: ${slug}/${artifact.rel_path}`);
		}
	}
}

class PropagationError extends Error {}

async function request(url, { method = 'GET', headers, status = 200 } = {}) {
	const response = await fetch(url, { method, headers, redirect: 'manual', signal: AbortSignal.timeout(45_000) });
	if (response.status !== status) {
		await response.body?.cancel();
		const RequestError = [404, 429, 502, 503, 504].includes(response.status) ? PropagationError : Error;
		throw new RequestError(`${method} ${url} returned ${response.status}; expected ${status}`);
	}
	return response;
}

async function checkStatus(url, status, method = 'GET') {
	const response = await request(url, { status, method });
	await response.body?.cancel();
}

async function hashResponse(response) {
	const hash = createHash('sha256');
	let bytes = 0;
	for await (const chunk of response.body) {
		hash.update(chunk);
		bytes += chunk.byteLength;
	}
	return { sha256: hash.digest('hex'), bytes };
}

async function verifyBundle(slug, expectedInventory, full, urlFor) {
	const base = `/research/bundles/${slug}/`;
	const inventory = Buffer.from(await (await request(urlFor(base + 'SHA256SUMS'))).arrayBuffer());
	if (sha256(inventory) !== expectedInventory) {
		throw new PropagationError(`Live RO inventory differs from the reviewed pin: ${slug}`);
	}
	const entries = parseChecksums(inventory.toString('utf8'));
	const manifestBytes = Buffer.from(await (await request(urlFor(base + 'bundle-manifest.json'))).arrayBuffer());
	if (sha256(manifestBytes) !== entries.get('bundle-manifest.json')) {
		throw new Error(`Published RO manifest checksum mismatch: ${slug}`);
	}
	validateBundleManifest(slug, manifestBytes, entries);
	await checkStatus(urlFor(base), 200);
	const members = [...entries];
	for (let offset = 0; offset < members.length; offset += 4) {
		await Promise.all(members.slice(offset, offset + 4).map(async ([member, expected]) => {
			if (member === 'bundle-manifest.json') return;
			const url = urlFor(base + member);
			if (!full) return checkStatus(url, 200, 'HEAD');
			const { sha256 } = await hashResponse(await request(url));
			if (sha256 !== expected) throw new Error(`Published RO bundle checksum mismatch: ${url}`);
		}));
	}
	return { slug, inventorySha256: expectedInventory, members: entries.size, verification: full ? 'sha256' : 'availability' };
}

function storageReader() {
	const { CLOUDFLARE_API_BASE_URL: base, CLOUDFLARE_ACCOUNT_ID: account, CLOUDFLARE_API_TOKEN: token } = process.env;
	if (!base || !/^[a-f0-9]{32}$/.test(account ?? '') || !token) {
		throw new Error('The release audit needs its existing Cloudflare OIDC environment');
	}
	return (bucket, key) => fetch(`${base}/accounts/${account}/r2/buckets/${bucket}/objects/${key}`, {
		headers: { authorization: `Bearer ${token}` },
		redirect: 'manual',
		signal: AbortSignal.timeout(45_000),
	});
}

async function verifyPrivatePaper(readObject) {
	const response = await readObject('ncrmro-trips-private', 'private/aiaa/paper.pdf');
	if (!response.ok) {
		await response.body?.cancel();
		throw new Error(`Existing private paper storage returned ${response.status}`);
	}
	const bytes = Buffer.from(await response.arrayBuffer());
	if (bytes.subarray(0, 5).toString() !== '%PDF-') throw new Error('The signed-in paper is not a PDF');
	return { bytes: bytes.length, sha256: createHash('sha256').update(bytes).digest('hex') };
}

async function draftInventory(readObject, slug) {
	const response = await readObject('ncrmro-website-quiescent-media', `research-bundles/${slug}/SHA256SUMS`);
	if (response.status === 404) return { storage: 'missing' };
	if (!response.ok) {
		await response.body?.cancel();
		throw new Error(`Draft RO checksum storage returned ${response.status}`);
	}
	return { storage: 'checksum-listed', members: parseChecksums(await response.text()).size };
}

export async function verify({ expectedCommit, storage = false, pins = releasePins } = {}) {
	if (expectedCommit && !/^[a-f0-9]{40}$/.test(expectedCommit)) throw new Error('Invalid release commit');
	const audit = randomUUID();
	const urlFor = path => {
		const url = new URL(path, site);
		url.searchParams.set('release-audit', audit);
		return url.href;
	};
	const version = await request(urlFor('/version.json')).then(response => response.json());
	if (expectedCommit && version.commit_sha !== expectedCommit) {
		throw new PropagationError(`Deployed website is at ${version.commit_sha}; expected ${expectedCommit}`);
	}
	const [discovery, sitemap] = await Promise.all([
		request(urlFor('/index.json')).then(response => response.json()),
		request(urlFor('/sitemap.xml')).then(response => response.text()),
	]);
	const entries = discovery.items.filter(item => item.section === 'research');
	const listed = slug => entries.some(item => item.path === slug);
	const inSitemap = slug => sitemap.includes(`<loc>${site}${slug}</loc>`);
	if (!listed(paper) || !inSitemap(paper)) throw new Error('AIAA research preview is missing from discovery');
	await Promise.all([
		checkStatus(urlFor(paper), 200),
		checkStatus(urlFor(privatePaper), 401),
		checkStatus(lineagePreview, 401),
	]);

	const eggPublished = listed(egg);
	if (eggPublished !== inSitemap(egg)) {
		throw new PropagationError('Egg research discovery and sitemap disagree');
	}
	if (!eggPublished) {
		await Promise.all([
			checkStatus(urlFor(egg), 404),
			checkStatus(urlFor(egg + '?preview=1'), 302),
			checkStatus(urlFor(`/research/bundles/${eggBundle}/`), 404),
			checkStatus(urlFor(`/lab/preview/bundles/${eggBundle}/ro-crate-metadata.json`), 404),
		]);
	} else {
		if (!entries.some(item => item.path === egg && item.ro_bundle?.toLowerCase() === eggBundle)) {
			throw new Error('Published egg research is missing its RO bundle declaration');
		}
		await checkStatus(urlFor(egg), 200);
	}

	const bundles = [...new Set(entries.map(item => item.ro_bundle?.toLowerCase()).filter(Boolean))];
	if (!pins || typeof pins !== 'object' || Array.isArray(pins)) throw new Error('Invalid RO release pins');
	const approved = new Map(Object.entries(pins));
	for (const [slug, inventory] of approved) {
		if (!bundleSlug.test(slug) || typeof inventory !== 'string' || !/^[a-f0-9]{64}$/.test(inventory)) {
			throw new Error(`Invalid RO release pin: ${slug}`);
		}
		if (!bundles.includes(slug)) {
			throw new PropagationError(`Pinned RO bundle is missing from discovery: ${slug}`);
		}
	}
	const verified = [];
	for (const slug of bundles) {
		if (!approved.has(slug)) throw new Error(`Published RO bundle has no reviewed inventory pin: ${slug}`);
		verified.push(await verifyBundle(slug, approved.get(slug), storage, urlFor));
	}
	const paperEvidence = { publicPreview: paper, signedOutStatus: 401 };
	const eggEvidence = { status: eggPublished ? 'published' : 'draft', bundle: eggBundle };
	if (storage) {
		const readObject = storageReader();
		Object.assign(paperEvidence, await verifyPrivatePaper(readObject));
		if (!eggPublished) Object.assign(eggEvidence, await draftInventory(readObject, eggBundle));
	}
	return { commit: version.commit_sha, paper: paperEvidence, egg: eggEvidence, bundles: verified };
}

export async function verifyAfterActivation(options) {
	for (let attempt = 0; ; attempt++) {
		try {
			return await verify(options);
		} catch (error) {
			if (!options.expectedCommit || !(error instanceof PropagationError) || attempt === 9) throw error;
			console.error(`Waiting for deployment propagation: ${error.message}`);
			await delay(3000);
		}
	}
}

if (process.argv[1] && pathToFileURL(process.argv[1]).href === import.meta.url) {
	const args = process.argv.slice(2);
	const commit = args.find(arg => arg.startsWith('--commit='))?.slice(9);
	verifyAfterActivation({ expectedCommit: commit, storage: args.includes('--storage') })
		.then(result => console.log(JSON.stringify(result, null, 2)))
		.catch(error => {
			console.error(error.message);
			process.exitCode = 1;
		});
}

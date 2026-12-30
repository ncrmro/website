#!/usr/bin/env node
import { createHash } from 'node:crypto';
import { createReadStream } from 'node:fs';
import { readFile, readdir, realpath, stat } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { researchBundleKey, researchBundleMime } from '../src/lib/research-bundles.ts';
import { isPubliclyDisclosableResearch, parseHistoricalMarkdownDocument } from '../src/lib/research-history.ts';
import { parseChecksums, validateBundleManifest } from './verify-research-releases.mjs';

const webRoot = fileURLToPath(new URL('..', import.meta.url));
const bucket = 'ncrmro-website-quiescent-media';
const digest = bytes => createHash('sha256').update(bytes).digest('hex');

export function verifyPublicBundleDeclaration(markdown, pins, filename) {
	const data = parseHistoricalMarkdownDocument(markdown)?.frontmatter;
	if (data?.published !== true || !isPubliclyDisclosableResearch(data) || !data.ro_bundle) return;
	if (typeof data.ro_bundle !== 'string' || !Object.hasOwn(pins, data.ro_bundle.toLowerCase())) {
		throw new Error(`Published RO bundle has no reviewed inventory pin: ${filename}`);
	}
}

async function checkedFile(root, member) {
	const candidate = path.join(root, member);
	const resolved = await realpath(candidate);
	const info = await stat(resolved);
	if (candidate !== resolved || !info.isFile()) throw new Error(`Invalid release input: ${candidate}`);
	return { resolved, size: info.size };
}

async function hashFile(file) {
	const hash = createHash('sha256');
	for await (const bytes of createReadStream(file)) hash.update(bytes);
	return hash.digest('hex');
}

export async function prepare(root, slug, pin) {
	if (typeof pin !== 'string' || !/^[a-z0-9][a-z0-9._-]{0,79}$/.test(slug) || !researchBundleKey(slug, 'SHA256SUMS', pin)) {
		throw new Error(`Invalid release pin: ${slug}`);
	}
	const input = path.join(root, slug);
	const inventory = await checkedFile(input, 'SHA256SUMS');
	const sums = await readFile(inventory.resolved);
	if (digest(sums) !== pin) throw new Error(`Release input differs from the reviewed inventory: ${slug}`);

	const entries = parseChecksums(sums.toString('utf8'));
	const files = [];
	for (const [member, expected] of entries) {
		const key = researchBundleKey(slug, member, pin);
		if (!key || member === 'SHA256SUMS') throw new Error(`Invalid release bundle member: ${member}`);
		const file = await checkedFile(input, member);
		if (await hashFile(file.resolved) !== expected) throw new Error(`Release member checksum mismatch: ${slug}/${member}`);
		if (member === 'bundle-manifest.json') validateBundleManifest(slug, await readFile(file.resolved), entries);
		files.push({ ...file, key, member, expected });
	}
	return {
		files,
		inventory: { ...inventory, key: researchBundleKey(slug, 'SHA256SUMS', pin), member: 'SHA256SUMS' },
	};
}

export async function stage(bundle) {
	const { CLOUDFLARE_API_BASE_URL: base, CLOUDFLARE_ACCOUNT_ID: account, CLOUDFLARE_API_TOKEN: token } = process.env;
	if (!base || !/^[a-f0-9]{32}$/.test(account ?? '') || !token) {
		throw new Error('Staging research bundles requires the Release OIDC environment');
	}
	const objectUrl = key => `${base}/accounts/${account}/r2/buckets/${bucket}/objects/${key}`;
	const authorization = `Bearer ${token}`;
	async function read({ key }) {
		return fetch(objectUrl(key), {
			headers: { authorization }, redirect: 'manual', signal: AbortSignal.timeout(180_000),
		});
	}
	const marker = await read(bundle.inventory);
	const reuse = marker.ok && digest(Buffer.from(await marker.arrayBuffer())) === digest(await readFile(bundle.inventory.resolved));
	if (!marker.ok && marker.status !== 404) throw new Error(`R2 inventory check returned ${marker.status}`);

	async function intact(file) {
		const stored = await read(file);
		if (stored.status === 404) return false;
		if (!stored.ok) throw new Error(`R2 read for ${file.key} returned ${stored.status}`);
		const hash = createHash('sha256');
		for await (const chunk of stored.body) hash.update(chunk);
		return hash.digest('hex') === file.expected;
	}

	async function put({ resolved, size, key, member }) {
		const response = await fetch(objectUrl(key), {
			method: 'PUT',
			redirect: 'manual',
			headers: { authorization, 'content-type': researchBundleMime(member), 'content-length': String(size) },
			body: createReadStream(resolved),
			duplex: 'half',
			signal: AbortSignal.timeout(180_000),
		});
		await response.body?.cancel();
		if (!response.ok) throw new Error(`R2 upload for ${key} returned ${response.status}`);
	}
	for (let index = 0; index < bundle.files.length; index += 4) {
		await Promise.all(bundle.files.slice(index, index + 4).map(async file => {
			if (!reuse || !(await intact(file))) await put(file);
		}));
	}
	if (!reuse) await put(bundle.inventory);
}

if (process.argv[1] && pathToFileURL(process.argv[1]).href === import.meta.url) {
	try {
		const pins = JSON.parse(await readFile(path.join(webRoot, 'research-release-pins.json'), 'utf8'));
		if (!pins || typeof pins !== 'object' || Array.isArray(pins)) throw new Error('Invalid release pin file');
		const researchDir = path.join(webRoot, 'src/content/research');
		for (const file of await readdir(researchDir)) {
			if (!file.endsWith('.md')) continue;
			const markdown = await readFile(path.join(researchDir, file), 'utf8');
			verifyPublicBundleDeclaration(markdown, pins, file);
		}
		const bundles = [];
		for (const [slug, pin] of Object.entries(pins)) {
			bundles.push(await prepare(path.join(webRoot, 'research-release-inputs'), slug, pin));
		}
		if (!process.argv.includes('--check')) {
			for (const bundle of bundles) await stage(bundle);
		}
		console.log(`Validated ${bundles.length} reviewed research bundle(s)`);
	} catch (error) {
		console.error(error.message);
		process.exitCode = 1;
	}
}

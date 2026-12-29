#!/usr/bin/env node
import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { existsSync, lstatSync, readFileSync, realpathSync } from 'node:fs';
import path from 'node:path';
import {
	isValidBundleRelPath,
	isValidBundleSlug,
	researchBundleMime,
} from '../src/lib/research-bundles.ts';

function parseArgs(argv) {
	const args = { dir: '', slug: '', bucket: 'ncrmro-website-quiescent-media', dryRun: false };
	for (let i = 0; i < argv.length; i++) {
		const a = argv[i];
		if (a === '--dir' && argv[i + 1]) args.dir = argv[++i];
		else if (a === '--slug' && argv[i + 1]) args.slug = argv[++i];
		else if (a === '--bucket' && argv[i + 1]) args.bucket = argv[++i];
		else if (a === '--dry-run') args.dryRun = true;
	}
	return args;
}

function sha256File(filePath) {
	return createHash('sha256').update(readFileSync(filePath)).digest('hex');
}

const args = parseArgs(process.argv.slice(2));
if (!args.dir) {
	console.error(
		'Usage: node --experimental-strip-types scripts/publish-research-bundle.mjs --dir <exported-ro-dir> [--slug <slug>] [--bucket <r2-bucket>] [--dry-run]'
	);
	process.exit(1);
}

const bundleDir = realpathSync(path.resolve(args.dir));
const manifestPath = path.join(bundleDir, 'bundle-manifest.json');
const sumsPath = path.join(bundleDir, 'SHA256SUMS');
if (!(existsSync(manifestPath) && existsSync(sumsPath))) {
	console.error('Exported RO directory must contain bundle-manifest.json and SHA256SUMS.');
	process.exit(1);
}

const manifest = JSON.parse(readFileSync(manifestPath, 'utf8'));
if (manifest.public_redacted !== true) {
	console.error('Refusing to publish bundle without public_redacted === true.');
	process.exit(1);
}
const slug = (args.slug || manifest.slug || '').trim().toLowerCase();
if (!isValidBundleSlug(slug)) {
	console.error(`Invalid bundle slug: ${slug}`);
	process.exit(1);
}

// Verify every SHA-256 digest and path containment BEFORE any upload (including dry-run)
const entries = readFileSync(sumsPath, 'utf8')
	.split('\n')
	.map((line) => line.trim())
	.filter(Boolean)
	.map((line) => {
		const m = /^([a-f0-9]{64})\s{2}(.+)$/i.exec(line);
		if (!m) throw new Error(`Malformed SHA256SUMS line: ${line}`);
		return { expectedSha: m[1].toLowerCase(), rel: m[2] };
	});

for (const { expectedSha, rel } of entries) {
	if (!isValidBundleRelPath(rel)) throw new Error(`Invalid relative path in SHA256SUMS: ${rel}`);
	const localFile = path.join(bundleDir, rel);
	if (lstatSync(localFile).isSymbolicLink()) throw new Error(`Symlink rejected: ${rel}`);
	const resolved = realpathSync(localFile);
	if (!resolved.startsWith(`${bundleDir}${path.sep}`)) {
		throw new Error(`Path escapes bundle root: ${rel}`);
	}
	const actualSha = sha256File(resolved);
	if (actualSha !== expectedSha) {
		throw new Error(`SHA-256 mismatch for ${rel}: expected ${expectedSha}, got ${actualSha}`);
	}
}

const uploadPaths = [...entries.map((e) => e.rel), 'SHA256SUMS'];
const uploaded = [];
for (const rel of uploadPaths) {
	const localFile = path.join(bundleDir, rel);
	const key = `research-bundles/${slug}/${rel}`;
	const contentType = researchBundleMime(rel);
	if (args.dryRun) {
		uploaded.push({ key, contentType, localFile, dryRun: true });
		continue;
	}
	execFileSync(
		'pnpm',
		['exec', 'wrangler', 'r2', 'object', 'put', `${args.bucket}/${key}`, '--file', localFile, '--content-type', contentType, '--remote'],
		{ stdio: 'inherit' }
	);
	uploaded.push({ key, contentType, localFile, dryRun: false });
}

console.log(
	JSON.stringify(
		{
			ok: true,
			verifiedChecksums: entries.length,
			slug,
			bucket: args.bucket,
			dryRun: args.dryRun,
			url: `https://ncrmro.com/research/bundles/${slug}/`,
			fileCount: uploaded.length,
		},
		null,
		2
	)
);

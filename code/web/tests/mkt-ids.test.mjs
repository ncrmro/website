import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import test from 'node:test';

const WEB_ROOT = path.resolve(import.meta.dirname, '..');
const REPO_ROOT = path.resolve(WEB_ROOT, '..', '..');
const POSTS_DIR = path.join(REPO_ROOT, 'content', 'posts');
const MKT_ID_RE = /^MKT-(\d{3,4})$/;

// Authoritative USC-0012 marketing-post registry (append-only, strictly increasing IDs).
// Existing entries are immutable; new mkt_id posts must be appended with a strictly higher ID.
const REGISTERED_POST_MKT_IDS = Object.freeze([
	['2027-01-01-keystone-personal-alpha-invite', 86],
	['2025-09-01-announcing-keystone', 93],
]);

test('quiescent posts schema accepts optional monotonic mkt_id', () => {
	const cfg = JSON.parse(fs.readFileSync(path.join(WEB_ROOT, 'quiescent.config.json'), 'utf8'));
	const prop = cfg.collections?.posts?.schema?.properties?.mkt_id;
	assert.ok(prop, 'posts schema must define mkt_id property');
	assert.equal(prop.pattern, '^MKT-[0-9]{3,4}$');
});

test('all declared mkt_id frontmatter values match the append-only monotonic registry', () => {
	const expectedByDir = new Map();
	let prevId = 0;
	for (const [dirName, idNum] of REGISTERED_POST_MKT_IDS) {
		assert.ok(
			Number.isInteger(idNum) && idNum > prevId,
			`registry entry ${dirName} (${idNum}) must be strictly greater than previous ID (${prevId})`,
		);
		assert.ok(!expectedByDir.has(dirName), `duplicate registry directory: ${dirName}`);
		expectedByDir.set(dirName, idNum);
		prevId = idNum;
	}

	const foundRegistered = new Set();
	for (const entry of fs.readdirSync(POSTS_DIR, { withFileTypes: true })) {
		if (!entry.isDirectory() || entry.name.startsWith('.')) continue;
		const mdPath = path.join(POSTS_DIR, entry.name, 'index.md');
		if (!fs.existsSync(mdPath)) continue;
		const text = fs.readFileSync(mdPath, 'utf8');
		const fmMatch = /^---\r?\n([\s\S]*?)\r?\n---/.exec(text);
		if (!fmMatch) continue;
		const idMatch = /^mkt_id:\s*["']?([^"'\r\n]+)["']?\s*$/m.exec(fmMatch[1]);
		if (!idMatch) continue;

		assert.ok(
			expectedByDir.has(entry.name),
			`post ${entry.name} declares mkt_id but is not in REGISTERED_POST_MKT_IDS; append a new issue-anchored MKT-NNN (> ${prevId})`,
		);
		foundRegistered.add(entry.name);

		const mktId = idMatch[1].trim();
		const m = MKT_ID_RE.exec(mktId);
		assert.ok(m, `invalid mkt_id ${mktId} in ${entry.name}`);
		const mktNum = Number.parseInt(m[1], 10);
		const expectedNum = expectedByDir.get(entry.name);
		assert.equal(
			mktNum,
			expectedNum,
			`post ${entry.name} has ${mktId}, expected immutable MKT-${String(expectedNum).padStart(3, '0')}`,
		);
	}

	for (const dirName of expectedByDir.keys()) {
		assert.ok(foundRegistered.has(dirName), `registered marketing post ${dirName} is missing its mkt_id`);
	}
});

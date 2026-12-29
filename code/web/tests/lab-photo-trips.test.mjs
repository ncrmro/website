import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const WEB_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");

test("Trip Explorer links point to canonical /lab/photo-trips/ worker and no stale vendored demo exists", () => {
	const staleDemoDir = path.join(WEB_ROOT, "public/projects/chronograph/demo");
	assert.equal(
		fs.existsSync(staleDemoDir),
		false,
		"public/projects/chronograph/demo must not exist; /lab/photo-trips/ is served by the standalone photo-trips-lab Worker"
	);

	const checkedFiles = [
		"src/pages/lab/index.astro",
		"src/pages/projects/chronograph.astro",
		"src/data/projects.ts",
		"src/content/research/offline-semantic-photo-indexes.md",
	];
	for (const relPath of checkedFiles) {
		const content = fs.readFileSync(path.join(WEB_ROOT, relPath), "utf8");
		assert.match(
			content,
			/\/lab\/photo-trips\//,
			`${relPath} should link to /lab/photo-trips/`
		);
		assert.doesNotMatch(
			content,
			/\/projects\/chronograph\/demo/,
			`${relPath} must not link to stale /projects/chronograph/demo/`
		);
	}

	const astroConfig = fs.readFileSync(path.join(WEB_ROOT, "astro.config.mjs"), "utf8");
	assert.match(
		astroConfig,
		/['"]\/projects\/chronograph\/demo\/['"]\s*:\s*['"]\/lab\/photo-trips\/['"]/,
		"astro.config.mjs should redirect /projects/chronograph/demo/ to /lab/photo-trips/"
	);
});

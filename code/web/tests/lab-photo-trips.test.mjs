import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const WEB_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");

test("trip-fotos links point to canonical /lab/trip-fotos/ worker and no stale vendored demo exists", () => {
	const staleDemoDir = path.join(WEB_ROOT, "public/projects/chronograph/demo");
	assert.equal(
		fs.existsSync(staleDemoDir),
		false,
		"public/projects/chronograph/demo must not exist; /lab/trip-fotos/ is served by the standalone photo-trips-lab Worker"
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
			/\/lab\/trip-fotos\//,
			`${relPath} should link to /lab/trip-fotos/`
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
		/['"]\/projects\/chronograph\/demo\/['"]\s*:\s*['"]\/lab\/trip-fotos\/['"]/,
		"astro.config.mjs should redirect /projects/chronograph/demo/ to /lab/trip-fotos/"
	);
	assert.match(
		astroConfig,
		/['"]\/lab\/photo-trips\/['"]\s*:\s*['"]\/lab\/trip-fotos\/['"]/,
		"astro.config.mjs should redirect /lab/photo-trips/ to /lab/trip-fotos/"
	);
});

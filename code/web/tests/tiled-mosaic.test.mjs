import assert from 'node:assert/strict';
import { describe, test } from 'node:test';
import { layoutTiledMosaic } from '../src/lib/tiled-mosaic.ts';

describe('Jetpack-style tiled mosaic layout engine', () => {
	test('preserves exact chronological order across all items and rows', () => {
		const items = Array.from({ length: 23 }, (_, idx) => ({
			id: idx,
			priority: idx === 0 || idx === 7 || idx === 14 ? 'hero' : 'normal',
		}));

		const rows = layoutTiledMosaic(items, { mode: 'gallery' });
		const flattened = rows.flatMap((row) => row.columns.flatMap((col) => col.items.map((x) => x.id)));

		assert.deepEqual(flattened, items.map((x) => x.id));
		assert.ok(rows.length > 3);
	});

	test('gives hero (liked) items a full-height single-item column', () => {
		const items = [
			{ id: 0, priority: 'normal' },
			{ id: 1, priority: 'normal' },
			{ id: 2, priority: 'hero' },
			{ id: 3, priority: 'normal' },
			{ id: 4, priority: 'normal' },
		];

		const rows = layoutTiledMosaic(items, { mode: 'gallery' });
		const heroCols = rows.flatMap((r) => r.columns).filter((c) => c.items.some((x) => x.id === 2));

		assert.equal(heroCols.length, 1);
		assert.equal(heroCols[0].isHero, true);
		assert.equal(heroCols[0].items.length, 1);
		assert.ok(heroCols[0].weight >= 1.8);
	});

	test('packs card mode into a single flush row for 1..5 images', () => {
		for (const count of [1, 2, 3, 4, 5, 8]) {
			const items = Array.from({ length: count }, (_, id) => ({ id }));
			const rows = layoutTiledMosaic(items, { mode: 'card' });
			assert.equal(rows.length, 1);
			const placed = rows[0].columns.flatMap((c) => c.items);
			assert.equal(placed.length, Math.min(count, 5));
			assert.deepEqual(placed.map((x) => x.id), Array.from({ length: Math.min(count, 5) }, (_, i) => i));
		}
	});
});
